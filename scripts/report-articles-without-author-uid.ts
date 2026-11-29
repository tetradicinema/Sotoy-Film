/**
 * Report Articles Without Author UID (read-only)
 *
 * Reads all `articles` and `users` documents and reports articles whose author
 * uid is missing or points at no user document, plus articles that previously
 * matched a user only by display name.
 *
 * Safety rules:
 * - DRY-RUN ONLY. There is no --apply flag and no Firestore writes.
 * - The full JSON report is written to data/articles-author-report.json.
 * - Requires GOOGLE_APPLICATION_CREDENTIALS pointing at a service account JSON.
 *
 * Usage:
 *   npx tsx scripts/report-articles-without-author-uid.ts
 */

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { initializeApp, getApps, getApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import firebaseConfig from '../firebase-applet-config.json';
import { getArticleAuthorName, getArticleAuthorUid } from '../src/utils/articleHelpers.js';

const REPORT_PATH = resolve(process.cwd(), 'data', 'articles-author-report.json');
const SAMPLE_LIMIT = 20;

export type AuthorIssueReason = 'missing_author_uid' | 'author_uid_not_found' | 'name_only_match';

export interface ArticleAuthorReportEntry {
  articleId: string;
  title: string;
  slug: string | null;
  authorUid: string | null;
  authorName: string | null;
  /** User uids whose display name equals the article's embedded author name. */
  matchedUserIds: string[];
  reasons: AuthorIssueReason[];
}

export interface ArticleAuthorReport {
  generatedAt: string;
  mode: 'dry-run';
  counts: {
    articlesScanned: number;
    usersScanned: number;
    articlesMissingAuthorUid: number;
    articlesWithUnknownAuthorUid: number;
    articlesWithNameOnlyMatch: number;
  };
  entries: ArticleAuthorReportEntry[];
}

const nameKey = (value: string | null): string => value?.trim().toLowerCase() || '';

/**
 * Pure classifier so the report logic can be unit tested without Firestore.
 * `knownUserUids` are user document ids; `userIdsByName` maps normalized
 * display names to every user document id that uses that name.
 */
export function classifyArticleAuthor(
  article: unknown,
  knownUserUids: ReadonlySet<string>,
  userIdsByName: ReadonlyMap<string, readonly string[]>
): Omit<ArticleAuthorReportEntry, 'articleId' | 'title' | 'slug'> | null {
  const source = (article && typeof article === 'object' ? article : {}) as Record<string, unknown>;
  const authorUid = getArticleAuthorUid(source);
  const authorName = getArticleAuthorName(source);
  const matchedUserIds = [...(userIdsByName.get(nameKey(authorName)) || [])];
  const reasons: AuthorIssueReason[] = [];

  if (!authorUid) reasons.push('missing_author_uid');
  else if (!knownUserUids.has(authorUid)) reasons.push('author_uid_not_found');

  if (matchedUserIds.length > 0 && (!authorUid || !matchedUserIds.includes(authorUid))) {
    reasons.push('name_only_match');
  }

  if (reasons.length === 0) return null;
  return { authorUid, authorName, matchedUserIds, reasons };
}

async function writeReport(report: ArticleAuthorReport): Promise<void> {
  await mkdir(dirname(REPORT_PATH), { recursive: true });
  await writeFile(REPORT_PATH, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(`\nReport written to: ${REPORT_PATH}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    console.error(`[Fatal] Unexpected argument: ${args[0]}`);
    console.error('This report is read-only; there is no --apply flag.');
    console.error('Usage: npx tsx scripts/report-articles-without-author-uid.ts');
    process.exit(1);
  }

  if (!process.env.GOOGLE_APPLICATION_CREDENTIALS?.trim()) {
    console.error('[Fatal] GOOGLE_APPLICATION_CREDENTIALS is not set.');
    console.error('Point it at a valid Firebase service account JSON key file.');
    process.exit(1);
  }

  console.log('=====================================================');
  console.log('Article Author UID Report (DRY-RUN / READ-ONLY)');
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

  console.log('Loading documents from "users" collection...');
  const usersSnap = await db.collection('users').get();
  const knownUserUids = new Set<string>();
  const userIdsByName = new Map<string, string[]>();
  usersSnap.docs.forEach((docSnap) => {
    const uid = docSnap.id.trim();
    if (!uid) return;
    knownUserUids.add(uid);
    const name = typeof docSnap.get('name') === 'string' ? String(docSnap.get('name')) : null;
    const key = nameKey(name);
    if (!key) return;
    const ids = userIdsByName.get(key) || [];
    if (!ids.includes(uid)) ids.push(uid);
    userIdsByName.set(key, ids);
  });
  console.log(`Loaded ${usersSnap.size} user document(s).`);

  console.log('Loading documents from "articles" collection...');
  const articlesSnap = await db.collection('articles').get();
  console.log(`Loaded ${articlesSnap.size} article document(s).\n`);

  const entries: ArticleAuthorReportEntry[] = [];
  for (const docSnap of articlesSnap.docs) {
    const article = docSnap.data();
    const classified = classifyArticleAuthor(article, knownUserUids, userIdsByName);
    if (!classified) continue;
    entries.push({
      articleId: docSnap.id,
      title: typeof article.title === 'string' ? article.title : '(untitled)',
      slug: typeof article.slug === 'string' ? article.slug : null,
      ...classified,
    });
  }

  const countReason = (reason: AuthorIssueReason): number =>
    entries.filter((entry) => entry.reasons.includes(reason)).length;

  console.log('=====================================================');
  console.log('SUMMARY');
  console.log('=====================================================');
  console.log(`Articles scanned:                       ${articlesSnap.size}`);
  console.log(`Users scanned:                          ${usersSnap.size}`);
  console.log(`Missing author uid:                     ${countReason('missing_author_uid')}`);
  console.log(`Author uid matches no user:             ${countReason('author_uid_not_found')}`);
  console.log(`Previously name-only matches:           ${countReason('name_only_match')}`);
  if (entries.length > 0) {
    console.table(
      entries.slice(0, SAMPLE_LIMIT).map((entry) => ({
        ID: entry.articleId,
        Title: entry.title,
        'Author UID': entry.authorUid || '(missing)',
        'Author name': entry.authorName || '(missing)',
        'Name-matched users': entry.matchedUserIds.join(', ') || '-',
        Reasons: entry.reasons.join(', '),
      }))
    );
    if (entries.length > SAMPLE_LIMIT) {
      console.log(`... and ${entries.length - SAMPLE_LIMIT} more (full list in the report file).`);
    }
  }

  const report: ArticleAuthorReport = {
    generatedAt: new Date().toISOString(),
    mode: 'dry-run',
    counts: {
      articlesScanned: articlesSnap.size,
      usersScanned: usersSnap.size,
      articlesMissingAuthorUid: countReason('missing_author_uid'),
      articlesWithUnknownAuthorUid: countReason('author_uid_not_found'),
      articlesWithNameOnlyMatch: countReason('name_only_match'),
    },
    entries,
  };
  await writeReport(report);
  console.log('\nRead-only complete. No Firestore documents were modified.');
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
