/**
 * Backfill Film Aggregates (read-only by default)
 *
 * Rebuilds the persisted film aggregate from the top-level `ratings`
 * collection, using the SAME pure functions as the app (`computeFilmAggregate`)
 * so `skorSotoy`, `totalVotes`, `criticsSkorSotoy`, `criticVotes`, the lazy base
 * fields and `scoreScale` match what a fresh rating submit would write.
 *
 * Safety rules:
 * - Dry-run by default; `--apply` is required for any write.
 * - A film with zero matching rating documents is NEVER written.
 * - A full JSON report is always written to data/film-aggregates-report.json,
 *   including displayBefore/displayAfter and a displayChanged flag for every
 *   affected film plus a filmsWithDisplayChange count.
 * - Before --apply writes anything, a backup of all affected documents is
 *   written to data/film-aggregates-backup-<timestamp>.json.
 * - Updates use lastUpdateTime preconditions so a doc changed during the run
 *   fails instead of being overwritten.
 *
 * Usage:
 *   npx tsx scripts/backfill-film-aggregates.ts
 *   npx tsx scripts/backfill-film-aggregates.ts --apply
 *
 * Requires GOOGLE_APPLICATION_CREDENTIALS pointing at a service account JSON.
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import type { Timestamp } from 'firebase-admin/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import type { FilmItem } from '../src/types';
import {
  computeFilmAggregate,
  resolveFilmDisplayScore,
  type FilmDisplayScore,
  type RatingScoreInput,
} from '../src/utils/filmRatings.js';

export const BACKFILL_FIELDS = [
  'skorSotoy',
  'totalVotes',
  'criticsSkorSotoy',
  'criticVotes',
  'baseSkorSotoy',
  'baseCriticsSkorSotoy',
  'scoreScale',
] as const;

export type BackfillField = (typeof BACKFILL_FIELDS)[number];
export type AggregateSnapshot = Record<BackfillField, number | null>;

export interface BackfillResult {
  ratingsCount: number;
  before: AggregateSnapshot;
  changes: Partial<Record<BackfillField, number>>;
  after: AggregateSnapshot;
  /** What the app displays before/after this update, using the shared resolver. */
  displayBefore: FilmDisplayScore;
  displayAfter: FilmDisplayScore;
  displayChanged: boolean;
}

export interface CliOptions {
  apply: boolean;
}

export function parseCliOptions(argv: string[]): CliOptions {
  let apply = false;
  for (const arg of argv) {
    if (arg === '--apply') apply = true;
    else throw new Error(`Unknown flag: ${arg}`);
  }
  return { apply };
}

const toSnapshot = (film: Partial<FilmItem>): AggregateSnapshot => {
  const snapshot = {} as AggregateSnapshot;
  for (const field of BACKFILL_FIELDS) {
    const value = film[field];
    snapshot[field] = typeof value === 'number' && Number.isFinite(value) ? value : null;
  }
  return snapshot;
};

/**
 * Pure recompute for one film document. Exported so it can be unit tested
 * without Firestore. Mirrors AppContext `recomputeFilmAggregate` exactly.
 */
export function buildAggregateUpdate(
  film: Partial<FilmItem>,
  ratings: RatingScoreInput[]
): BackfillResult {
  const isLegacyFilm = film.scoreScale === undefined;
  const toBase = (value: unknown): number => {
    const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    const doubled = isLegacyFilm && num > 0 && num <= 5.0 ? Number((num * 2).toFixed(1)) : num;
    return Math.min(10, Math.max(0, doubled));
  };

  // AppContext doubles legacy (scoreScale undefined) 5-scale values when it
  // loads films into the client. Mirror that before asking the display
  // resolver what the user currently sees; the recompute writes scoreScale 10,
  // so the "after" snapshot needs no doubling.
  const displayInput = (source: Partial<FilmItem>) => {
    const legacy = source.scoreScale === undefined;
    return {
      ...source,
      skorSotoy: legacy ? toBase(source.skorSotoy) : source.skorSotoy,
      criticsSkorSotoy: legacy ? toBase(source.criticsSkorSotoy) : source.criticsSkorSotoy,
    };
  };

  const storedSkor = toBase(film.skorSotoy);
  const storedCritics = toBase(film.criticsSkorSotoy || film.skorSotoy);
  const hasBaseSkor = typeof film.baseSkorSotoy === 'number';
  const hasBaseCritics = typeof film.baseCriticsSkorSotoy === 'number';
  const baseSkorSotoy = hasBaseSkor
    ? toBase(film.baseSkorSotoy)
    : ((film.totalVotes ?? 0) > 0 ? storedCritics : storedSkor);
  const baseCriticsSkorSotoy = hasBaseCritics ? toBase(film.baseCriticsSkorSotoy) : storedCritics;

  const aggregate = computeFilmAggregate(ratings, { baseSkorSotoy, baseCriticsSkorSotoy });
  const next: Record<BackfillField, number> = {
    skorSotoy: aggregate.skorSotoy,
    totalVotes: aggregate.totalVotes,
    criticsSkorSotoy: aggregate.criticsSkorSotoy,
    criticVotes: aggregate.criticVotes,
    baseSkorSotoy,
    baseCriticsSkorSotoy,
    scoreScale: aggregate.scoreScale,
  };

  const before = toSnapshot(film);
  const changes: Partial<Record<BackfillField, number>> = {};
  for (const field of BACKFILL_FIELDS) {
    if (before[field] !== next[field]) changes[field] = next[field];
  }
  const after = { ...before, ...changes };
  const displayBefore = resolveFilmDisplayScore(displayInput(film));
  const displayAfter = resolveFilmDisplayScore(displayInput({ ...film, ...next }));
  const displayChanged =
    displayBefore.overall !== displayAfter.overall ||
    displayBefore.critic !== displayAfter.critic ||
    displayBefore.community !== displayAfter.community ||
    displayBefore.hasScore !== displayAfter.hasScore;

  return {
    ratingsCount: ratings.length,
    before,
    changes,
    after,
    displayBefore,
    displayAfter,
    displayChanged,
  };
}

const REPORT_PATH = resolve(process.cwd(), 'data', 'film-aggregates-report.json');
const WRITE_CONCURRENCY = 10;
const SAMPLE_LIMIT = 20;

interface ReportEntry extends BackfillResult {
  id: string;
  title: string;
  type: string | null;
  dataId?: unknown;
}

interface BackfillReport {
  generatedAt: string;
  mode: 'dry-run' | 'apply';
  counts: {
    filmsScanned: number;
    ratingDocs: number;
    filmsWithRatings: number;
    filmsToChange: number;
    filmsWithDisplayChange: number;
    ratingsUnmatched: number;
  };
  ratingsUnmatchedSamples: string[];
  entries: ReportEntry[];
}

const ratingKey = (value: unknown): string => {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const key = String(value).trim();
  return key;
};

const isFailedPrecondition = (err: unknown): boolean => {
  const code = (err as { code?: unknown })?.code;
  const message = String((err as { message?: unknown })?.message || '');
  return (
    code === 9 ||
    code === 'failed-precondition' ||
    code === 'FAILED_PRECONDITION' ||
    message.includes('FAILED_PRECONDITION')
  );
};

async function runPool<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>
): Promise<void> {
  const queue = [...items];
  const size = Math.max(1, Math.min(limit, queue.length));
  await Promise.all(
    Array.from({ length: size }, async () => {
      for (;;) {
        const item = queue.shift();
        if (item === undefined) return;
        await worker(item);
      }
    })
  );
}

async function writeReport(report: BackfillReport): Promise<void> {
  await mkdir(dirname(REPORT_PATH), { recursive: true });
  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`\nReport written to: ${REPORT_PATH}`);
}

async function main(): Promise<void> {
  let cli: CliOptions;
  try {
    cli = parseCliOptions(process.argv.slice(2));
  } catch (err: any) {
    console.error(`[Fatal] ${err?.message || String(err)}`);
    console.error('Usage: npx tsx scripts/backfill-film-aggregates.ts [--apply]');
    process.exit(1);
  }

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    console.error('[Fatal] GOOGLE_APPLICATION_CREDENTIALS is not set.');
    console.error('Point it at a valid Firebase service account JSON key file.');
    process.exit(1);
  }

  console.log('=====================================================');
  console.log(`Film Aggregate Backfill ${cli.apply ? '(APPLY MODE)' : '(DRY-RUN MODE)'}`);
  console.log('=====================================================\n');

  if (!getApps().length) {
    initializeApp({
      projectId: firebaseConfig.projectId,
      storageBucket: firebaseConfig.storageBucket || undefined,
    });
  }
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  console.log(`Target Firestore database: ${databaseId}`);
  const db = getFirestore(getApp(), databaseId);

  console.log('Loading documents from "films" collection...');
  const filmsSnap = await db.collection('films').get();
  if (filmsSnap.size === 0) {
    console.error('[ABORT GUARD ERROR] 0 documents found in "films". Aborting; no writes were performed.');
    process.exit(1);
  }
  console.log(`Loaded ${filmsSnap.size} film document(s).`);

  console.log('Loading documents from "ratings" collection...');
  const ratingsSnap = await db.collection('ratings').get();
  const ratingsByFilmId = new Map<string, Array<{ docId: string; data: RatingScoreInput }>>();
  ratingsSnap.docs.forEach((docSnap) => {
    const key = ratingKey(docSnap.get('filmId'));
    if (!key) return;
    const list = ratingsByFilmId.get(key) || [];
    list.push({ docId: docSnap.id, data: docSnap.data() as RatingScoreInput });
    ratingsByFilmId.set(key, list);
  });
  console.log(`Loaded ${ratingsSnap.size} rating document(s).\n`);

  const matchedKeys = new Set<string>();
  const entries: ReportEntry[] = [];
  const writable: Array<{ entry: ReportEntry; updateTime?: Timestamp }> = [];
  let filmsWithRatings = 0;
  let filmsWithDisplayChange = 0;

  for (const docSnap of filmsSnap.docs) {
    const film = docSnap.data() as Partial<FilmItem>;
    const keys = [ratingKey(docSnap.id), ratingKey(film.id)].filter(Boolean);
    keys.forEach((key) => matchedKeys.add(key));

    // De-duplicate by rating doc id: a film may be addressable by both its
    // document id and its data.id, but each rating must count only once.
    const seen = new Set<string>();
    const ratings: RatingScoreInput[] = [];
    for (const key of keys) {
      for (const item of ratingsByFilmId.get(key) || []) {
        if (seen.has(item.docId)) continue;
        seen.add(item.docId);
        ratings.push(item.data);
      }
    }

    // Hard guard: a film with no ratings is never overwritten.
    if (ratings.length === 0) continue;
    filmsWithRatings++;

    const result = buildAggregateUpdate(film, ratings);
    if (Object.keys(result.changes).length === 0) continue;

    const entry: ReportEntry = {
      id: docSnap.id,
      title: film.title || '(untitled)',
      type: typeof film.type === 'string' ? film.type : null,
      ...(ratingKey(film.id) ? { dataId: film.id } : {}),
      ...result,
    };
    entries.push(entry);
    if (result.displayChanged) filmsWithDisplayChange++;
    writable.push({ entry, updateTime: docSnap.updateTime });
  }

  let ratingsUnmatched = 0;
  const ratingsUnmatchedSamples: string[] = [];
  for (const [key, list] of ratingsByFilmId) {
    if (matchedKeys.has(key)) continue;
    ratingsUnmatched += list.length;
    if (ratingsUnmatchedSamples.length < SAMPLE_LIMIT) ratingsUnmatchedSamples.push(key);
  }

  console.log('=====================================================');
  console.log('SUMMARY');
  console.log('=====================================================');
  console.log(`Films scanned:                     ${filmsSnap.size}`);
  console.log(`Films with real ratings:           ${filmsWithRatings}`);
  console.log(`Films that would change:           ${entries.length}`);
  console.log(`Films with DISPLAY score change:   ${filmsWithDisplayChange}`);
  console.log(`Rating docs matching no film:      ${ratingsUnmatched}`);
  if (ratingsUnmatchedSamples.length > 0) {
    console.log(`  Sample unmatched filmIds:        ${ratingsUnmatchedSamples.join(', ')}`);
  }
  console.table(
    entries.slice(0, SAMPLE_LIMIT).map((entry) => ({
      ID: entry.id,
      Title: entry.title,
      Ratings: entry.ratingsCount,
      'Old skor': entry.before.skorSotoy,
      'New skor': entry.after.skorSotoy,
      'Old critics': entry.before.criticsSkorSotoy,
      'New critics': entry.after.criticsSkorSotoy,
      'Old votes': entry.before.totalVotes,
      'New votes': entry.after.totalVotes,
      'New critic votes': entry.after.criticVotes,
      'Display before': entry.displayBefore.overall,
      'Display after': entry.displayAfter.overall,
      'DISPLAY changed': entry.displayChanged ? 'YES' : 'no',
    }))
  );
  if (entries.length > SAMPLE_LIMIT) {
    console.log(`... and ${entries.length - SAMPLE_LIMIT} more (full list in the report file).`);
  }

  const report: BackfillReport = {
    generatedAt: new Date().toISOString(),
    mode: cli.apply ? 'apply' : 'dry-run',
    counts: {
      filmsScanned: filmsSnap.size,
      ratingDocs: ratingsSnap.size,
      filmsWithRatings,
      filmsToChange: entries.length,
      filmsWithDisplayChange,
      ratingsUnmatched,
    },
    ratingsUnmatchedSamples,
    entries,
  };
  await writeReport(report);

  if (!cli.apply) {
    console.log('\nDry-run complete. Re-run with --apply to write these changes.');
    console.log('=====================================================\n');
    return;
  }

  if (writable.length === 0) {
    console.log('\nNothing to write; no document needs changes.');
    console.log('=====================================================\n');
    return;
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupPath = resolve(process.cwd(), 'data', `film-aggregates-backup-${timestamp}.json`);
  await mkdir(dirname(backupPath), { recursive: true });
  await writeFile(
    backupPath,
    `${JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        mode: 'apply',
        entries: writable.map(({ entry }) => ({ docId: entry.id, old: entry.before, new: entry.after })),
      },
      null,
      2
    )}\n`,
    'utf8'
  );
  console.log(`\nBackup written to: ${backupPath}`);
  console.log(`Applying ${writable.length} document update(s) with concurrency ${WRITE_CONCURRENCY} and lastUpdateTime preconditions...`);

  let updated = 0;
  let skippedChanged = 0;
  const errors: string[] = [];
  await runPool(writable, WRITE_CONCURRENCY, async ({ entry, updateTime }) => {
    try {
      const ref = db.collection('films').doc(entry.id);
      const precondition = updateTime ? { lastUpdateTime: updateTime } : undefined;
      if (precondition) await ref.update(entry.changes, precondition);
      else await ref.update(entry.changes);
      updated++;
    } catch (err: any) {
      if (isFailedPrecondition(err)) skippedChanged++;
      else errors.push(`${entry.id}: ${err?.message || String(err)}`);
    }
  });

  console.log('\n=====================================================');
  console.log('APPLY SUMMARY');
  console.log('=====================================================');
  console.log(`Updated:                           ${updated}`);
  console.log(`Skipped (changed during run):      ${skippedChanged}`);
  console.log(`Errors:                            ${errors.length}`);
  errors.slice(0, 10).forEach((message) => console.error(`  - ${message}`));
  console.log(`Backup file:                       ${backupPath}`);
  console.log('=====================================================\n');
}

const invokedDirectly =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (invokedDirectly) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('Unhandled failure:', err);
      process.exit(1);
    });
}
