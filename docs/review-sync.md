# Review Article -> Film Rating Sync (Phase 2)

Server-side sync that turns published editorial **film/series reviews** into
critic ratings on `films` and keeps film aggregates in sync. Gear reviews never
touch film ratings or aggregates.

- **Region:** `asia-southeast1` (matches the Firestore database).
- **Firestore database:** `ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3`
  in project `gen-lang-client-0523736875` (read from
  `firebase-applet-config.json`, not the `(default)` database).
- **Runtime:** Node 22 (`functions/package.json` `engines.node = "22"`),
  Firebase Functions v2 (`firebase-functions` 7.x), `firebase-admin` 14.x.

## Architecture

```
functions/
  src/store.ts           minimal injectable SyncStore / SyncTransaction types + mode parser
  src/adminStore.ts      Firebase Admin adapter for the named database
  src/articleSync.ts     article write -> rating + link handler (uses planReviewSync)
  src/ratingAggregate.ts rating write -> film aggregate handler
  src/reconcile.ts       reusable 5-minute scheduled reconcile entry point
  src/index.ts           Cloud Function triggers + REVIEW_SYNC_MODE param
  test/                  mocked-Firestore tests (node:test + in-memory FakeSyncStore)
  build                  esbuild bundle -> lib/index.js (CJS, deps external)
```

### Shared pure modules (no duplicated logic)

The functions import the same pure TypeScript modules the web app uses:

| Module | Used by |
| --- | --- |
| `src/utils/articleReview.ts` (`planReviewSync`, eligibility, link/action types) | Cloud Functions article sync, backfill script, tests |
| `src/utils/articleDates.ts` (`isArticleLive`) | planner, scheduled reconcile |
| `src/utils/filmRatings.ts` (`computeFilmAggregateUpdate`, `computeFilmAggregate`) | Cloud Functions aggregate trigger **and** `AppContext.recomputeFilmAggregate` |

How sharing works:

- Functions source imports them relatively as `../../src/utils/<name>.js`
  (TypeScript ESM-style `.js` specifiers resolved to the `.ts` sources).
- `functions/tsconfig.json` includes those three files for `tsc --noEmit`
  typechecking alongside the functions.
- `functions/package.json` `build` runs esbuild with `--bundle` (and
  `--packages=external`), so the shared modules are compiled into
  `functions/lib/index.js`; nothing from `src/` needs to be deployed separately.
- `AppContext.recomputeFilmAggregate` now delegates base resolution + aggregate
  math to `computeFilmAggregateUpdate`, so client and server produce identical
  fields for the same ratings and film document.

## Firestore model

### `articleReviewLinks/{articleId}` (server-only)

Written only by the Admin SDK (rules deny all client reads/writes):

```ts
{
  articleId: string,
  authorId: string,
  filmId: string,
  ratingId: string,
  active: true,
  appliedScore: number,        // planner's link.score
  articleUpdatedAt: string,
  previousManual: {             // null when no manual rating was replaced
    score: number,
    scoreScale?: number,
    headline: string,
    reviewText: string,
    userRole: string
  } | null,
  updatedAt: string
}
```

The link is what lets unpublish/delete restore the author's previous manual
rating exactly. Link docs for articles that no longer win a `(film, author)`
pair are removed.

### `ratings/{ratingId}` written by the server

- Reuses the author's existing rating doc for `(filmId, authorId)` when one
  exists (preserving `id`, `likes`, `views`, `createdAt`, and other fields).
- Otherwise creates `critic_${filmId}__${authorId}`.
- Sets `source: 'article'`, `sourceArticleId`, `updatedAt`, `scoreScale: 10`,
  and refreshes `userRole` / `userName` / `userAvatar` from the live
  `users/{uid}` document (never from the article's embedded `author.role`).
- One critic vote per film per critic: if multiple live review articles exist
  for the same `(film, author)`, the latest published one wins.

### Decisions embedded in the planner

- Only `reviews` with category film/series (resolved by the shared planner)
  and a valid `reviewRating` (1-10) for an author whose live `users/{uid}.role`
  is an accepted critic role are eligible.
- Gear reviews (`gear-reviews`) are never synced to films; converting a film
  review to gear cleans up the old film rating/link.
- Create/update/publish/schedule-due -> upsert; unpublish/draft/trash/delete ->
  restore `previousManual` if present, else delete the article-created rating.
- Changing `relatedFilmId` restores/settles the old pair and syncs the new pair.
- Changing the author cleans up the old author's rating and creates/syncs the
  new author's rating.

## Modes: `REVIEW_SYNC_MODE`

Defined as a Firebase string param in `functions/src/index.ts` with validation
`^(off|shadow|apply)$`, default **`off`** (unknown/empty values also fall back
to `off` in code). The same gate covers the article trigger, scheduled
reconcile, and rating aggregate trigger.

| Mode | Behavior |
| --- | --- |
| `off` (default) | Handlers return immediately: no Firestore reads, no writes, no logs. |
| `shadow` | Runs all reads and the planner, logs the planned rating actions/links (`[review-sync] shadow article plan`, `[review-sync] shadow aggregate plan`), and **writes nothing** (no transactions). |
| `apply` | Applies planned rating + link writes and aggregate updates in Firestore transactions. No-op plans skip writes; repeated events/reconciles are idempotent. |

## Write flow (no trigger loops)

```
article write / scheduled due
        |
        v
onArticleReviewWritten  (or reconcileScheduledArticleReviews)
        |  planReviewSync -> transaction { ratings/*, articleReviewLinks/* }
        v
rating document written/changed/deleted
        |
        v
onRatingAggregateWritten
        |  computeFilmAggregateUpdate -> transaction { films/* aggregate fields }
        v
film aggregate updated  (terminal: no trigger listens to films)
```

- The article trigger reads `articles`, `users`, `ratings`, `articleReviewLinks`;
  it only **writes** `ratings/*` and `articleReviewLinks/*`.
- The rating trigger reads `ratings/*` and `films/*`; it only **writes** the
  aggregate fields on `films/*`.
- The scheduled function calls the same article sync entry point.
- Because `onRatingAggregateWritten` never writes articles or ratings, and
  `onArticleReviewWritten` never writes films, the chain terminates:
  `article -> rating -> film`. Client rating writes also trigger the rating
  aggregate function; the client's own `recomputeFilmAggregate` and the server
  use the same pure helper so they converge to the same values.
- Aggregate updates only include fields that actually changed, preserve
  `baseSkorSotoy` / `baseCriticsSkorSotoy` and legacy 5-scale doubling, and
  restore base fallbacks when a side has no ratings.

## Firestore rules changes (`firestore.rules`)

- **Article writes:** `create` and content `update` now require `isWriter()`
  (the same editor gate the web app uses): legacy writer UIDs
  `0PCmaBvJrzeaQgpf3sSTC4mnsh02` and `Jm0raI2h47TJG9ZtZAR1HLVcjSj2`, `isAdmin()`
  (admin UIDs `CsG2CY2TaIZmG7yuPfzAxmRYrlY2`, `QkNGf1ZfhsMyUEk90a6Iz8ZplZS2`,
  `I34eqzOmvsSdS2Rf7jpfxw1ZKeu1`, verified `eksposurmedia@gmail.com`, or
  `users.role == 'admin'`), or `users.role in ['penulis_sotoy', 'admin']`.
  Owner checks and existing admin/legacy-UID overrides inside the branch are
  kept. The separate `isValidArticleStatsUpdate()` branch (`views`, `likes`,
  `commentsCount` deltas) remains available to signed-in non-writers.
- **Review field validation:** `isValidArticleReviewFields` accepts optional
  `reviewRating` (number, `1 <= value <= 10`) and optional `reviewedProduct`
  (map with only `name` required non-empty string <= 200 and optional `brand`
  string <= 120). Both may be absent.
- **Ratings:** clients may never create or set `source` / `sourceArticleId`
  (`isValidUserRating` rejects them). Updates whose diff touches those keys are
  rejected, so an owner cannot add them, change them, or strip them by
  overwriting an article-managed rating. Likes-only updates still work on
  article-sourced ratings. Owners cannot delete article-sourced ratings;
  admins can. Deterministic ids are not enforced for client-created critic
  ratings yet.
- **`articleReviewLinks`:** `allow read, write: if false` for all clients
  (Admin SDK bypasses rules).

## Shadow-first rollout procedure

Never jump straight to `apply`.

1. **Install and verify locally**

   ```powershell
   npm --prefix functions install
   npm --prefix functions run typecheck
   npm --prefix functions test
   npm --prefix functions run build
   npx tsc --noEmit
   ```

   Run the rules tests in an environment with Java/JRE (see Testing below).

2. **Set shadow mode** — create `functions/.env` (ignored by git):

   ```env
   REVIEW_SYNC_MODE=shadow
   ```

   Deploy only the functions (no rules change needed yet):

   ```powershell
   npx --yes firebase-tools@16.0.1 deploy --only functions --project gen-lang-client-0523736875
   ```

3. **Observe** Cloud Logging for `[review-sync] shadow article plan` and
   `[review-sync] shadow aggregate plan` entries. Edit/save a test review
   article (or wait for a scheduled review to become due) and compare planned
   actions/links with the dry-run expectations in
   `data/review-articles-report.json` (30 published film reviews, 25 ready,
   etc.). Confirm no `ratings`, `articleReviewLinks`, or film aggregate fields
   changed in Firestore. Shadow still incurs read costs.

4. **Deploy rules** after the rules tests pass (can be done before or alongside
   apply; server sync uses the Admin SDK and is unaffected by rules):

   ```powershell
   npx --yes firebase-tools@16.0.1 deploy --only firestore:rules --project gen-lang-client-0523736875
   ```

5. **Switch to apply** — change `functions/.env` to
   `REVIEW_SYNC_MODE=apply` and redeploy functions. Watch logs for
   `[review-sync] applied article plan` and `[review-sync] aggregate updated`.

   Note: enabling `apply` does **not** automatically replay the existing
   published review articles. The scheduled reconciler only processes articles
   whose `status == 'scheduled'` and whose `scheduledAt <= now`. Existing
   published articles sync on their next content write, or require a one-time
   apply pass (not included in this phase; see Decisions below).

6. **Deploy only specific functions if needed:**

   ```powershell
   npx --yes firebase-tools@16.0.1 deploy --only functions:onArticleReviewWritten,functions:onRatingAggregateWritten,functions:reconcileScheduledArticleReviews --project gen-lang-client-0523736875
   ```

   `firebase.json` also has `predeploy` running the esbuild bundle.

## Rollback

To stop all server sync behavior immediately:

1. Set `REVIEW_SYNC_MODE=off` in `functions/.env` and redeploy functions.
   Every handler returns before reading or writing; scheduled runs and rating
   aggregate recomputation stop doing work.
2. Previously synced `ratings/*`, `articleReviewLinks/*`, and film aggregate
   values remain as they are (frozen). Client rating actions still recompute
   film aggregates from the browser as before.
3. If you also want to remove the server code entirely:

   ```powershell
   npx --yes firebase-tools@16.0.1 functions:delete onArticleReviewWritten onRatingAggregateWritten reconcileScheduledArticleReviews --region asia-southeast1 --project gen-lang-client-0523736875
   ```

   Data cleanup (restoring `previousManual`, deleting server-created ratings and
   links) is intentionally not automated by a rollback; use the link snapshots
   and the backfill reports if a data revert is ever required.

## Cost note

- **Event triggers:** billed per invocation. Non-review article writes return
  early without extra Firestore reads. Reaction-only changes on `ratings`
  (e.g. likes) skip the aggregate handler before any Firestore read.
- **Article sync reads:** each relevant article event reads the article's link
  (1 doc), author user doc(s) (1-2), article-sourced ratings query, one
  `ratings` query per affected `(film, author)` pair, sibling `articles` query
  per affected film (single-field `relatedFilmId`, no composite index), and
  sibling links. `apply` performs one transaction only when the plan contains
  actions/link writes; unchanged plans (including repeated scheduled
  reconciles) result in 0 writes.
- **Rating aggregate:** a create/delete/score/role/filmId change costs a
  transaction (film doc read + `ratings` query by single-field `filmId` per
  affected film) and writes only changed aggregate fields. Repeat deliveries
  are read-only.
- **Scheduled reconcile:** runs every 5 minutes in `asia-southeast1`, issuing
  one query for `articles where status == 'scheduled'`. Due scheduled review
  articles are re-evaluated each run until their status changes (nothing flips
  `scheduled -> published` server-side; the app treats scheduled-with-past-time
  as live). Once converged those runs do reads but zero writes. If many review
  articles remain in `scheduled` status for long periods, consider a follow-up
  that flips status or records a reconciled marker.
- **No extra indexes** are needed; all queries are single-field equality
  queries (`ratings.userId`, `ratings.sourceArticleId`, `ratings.filmId`,
  `articles.relatedFilmId`, `articles.status`) with in-memory filtering.
- **Parameters/region:** functions are pinned to `asia-southeast1` and
  `maxInstances: 10`; no minimum instances are reserved.

## Testing

### Functions handler tests (no emulator, no credentials)

```powershell
npm --prefix functions test
```

Uses `functions/test/fakeStore.ts` (in-memory `SyncStore`/transaction fake) and
covers 20 cases across `reviewSync.test.ts`, `ratingAggregate.test.ts`, and
`reconcile.test.ts`: off/shadow no-write guarantees, deterministic id and link
shape, live user role precedence, manual rating snapshot/restore, delete/trash,
film change, author change, gear isolation, sibling latest-published winner
promotion, aggregate bases/fallbacks/legacy scale, likes-only skip, filmId
change both-films recompute, missing film safety, and scheduled reconcile
due-time/idempotency.

### Firestore rules tests (requires Firestore emulator + Java/JRE)

The Firestore emulator needs Java, which is not installed in this environment,
so the rules tests could not be executed here. They are written and
typechecked; run them where Java is available:

```powershell
npm run test:rules
```

This runs `firebase emulators:exec --only firestore` against the isolated
`demo-sotoy-review-rules` project using `firebase.rules-test.json` (default
emulator database, because `@firebase/rules-unit-testing` v5 cannot target the
named production database) with the same `firestore.rules` file, then runs
`scripts/test-firestore-rules.ts`. To reuse an already running emulator:

```powershell
npx --yes firebase-tools@16.0.1 emulators:start --only firestore --project demo-sotoy-review-rules --config firebase.rules-test.json
npm run test:rules:run
```

The 11 rules tests cover: article create gate for writer/admin/warga/critic,
legacy writer UID + verified admin email, owner/admin update checks, stats-only
updates, `reviewRating` range and type, `reviewedProduct` shape, client
rejection of `source`/`sourceArticleId` on create/update/strip attempts,
likes-only updates on article-sourced ratings, delete restrictions, and
`articleReviewLinks` denial for every client including admin.

## Open decisions / follow-ups

- **Activating existing published review articles in apply mode:** the planner
  and dry-run reports are ready, but there is no apply backfill command yet.
  Decide whether to re-save the 25 ready articles manually, add a guarded
  apply-capable backfill script, or wait for natural edits.
- **Scheduled articles that stay `status: scheduled`:** nothing flips them to
  `published`, so reconcile re-checks them every 5 minutes (idempotent, zero
  writes, small read cost). Optionally add a status flip or reconciliation
  marker later.
- **Rules deployment:** run the emulator rules suite (`npm run test:rules`) in a
  Java-equipped environment before deploying `firestore.rules`.
