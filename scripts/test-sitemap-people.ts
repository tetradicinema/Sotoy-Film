/**
 * Policy test for TMDB-derived sitemap URLs.
 *
 * TMDB people and franchises must never be emitted by either sitemap builder,
 * and the legacy builder must apply the same editorial-evidence filter to
 * films. The `/person/*` URL helper may still exist, but nothing may import it
 * into the sitemap graph.
 *
 * Usage:
 *   npx tsx scripts/test-sitemap-people.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

let passed = 0;
let failed = 0;

const assert = (condition: boolean, message: string) => {
  if (condition) {
    passed++;
    console.log(`✓ ${message}`);
  } else {
    failed++;
    console.error(`✗ ${message}`);
  }
};

const read = (relativePath: string) =>
  fs.readFileSync(path.join(repoRoot, relativePath), 'utf-8');

const apiSitemap = read('api/sitemap.ts');
const buildSitemap = read('scripts/generate-sitemap.ts');
const legacySitemap = read('src/utils/generateSitemap.ts');

/* -------------------------------------------------------------------------- */
/* Live and build-time sitemaps                                               */
/* -------------------------------------------------------------------------- */

assert(
  !apiSitemap.includes('fetchPopularPeopleForSitemap'),
  'api sitemap: does not use the TMDB people helper'
);
assert(
  !apiSitemap.includes('buildFranchiseSitemapEntries'),
  'api sitemap: does not use the franchise helper'
);
assert(
  !apiSitemap.includes("`${BASE_URL}/people`") &&
    !apiSitemap.includes("`${BASE_URL}/film-database`"),
  'api sitemap: static list excludes /people and /film-database'
);
assert(
  !apiSitemap.includes("`${BASE_URL}/person/") &&
    !apiSitemap.includes("`${BASE_URL}/franchise/"),
  'api sitemap: emits no /person/ or /franchise/ URLs'
);
assert(
  apiSitemap.includes("import { hasFilmEditorialValue }") &&
    apiSitemap.includes('if (!hasFilmEditorialValue(film)) continue;'),
  'api sitemap: filters films with hasFilmEditorialValue'
);

assert(
  !buildSitemap.includes('fetchPopularPeopleSitemapEntries') &&
    !buildSitemap.includes('buildFranchiseSitemapEntries'),
  'build sitemap: no TMDB people or franchise helpers'
);
assert(
  !buildSitemap.includes('`${baseUrl}/people`') &&
    !buildSitemap.includes('`${baseUrl}/film-database`'),
  'build sitemap: static list excludes /people and /film-database'
);
assert(
  !buildSitemap.includes("`${baseUrl}/person/") &&
    !buildSitemap.includes("`${baseUrl}/franchise/"),
  'build sitemap: emits no /person/ or /franchise/ URLs'
);
assert(
  buildSitemap.includes("import { hasFilmEditorialValue }") &&
    buildSitemap.includes('if (!hasFilmEditorialValue(film)) return;'),
  'build sitemap: filters films with hasFilmEditorialValue'
);

/* -------------------------------------------------------------------------- */
/* Legacy builder                                                             */
/* -------------------------------------------------------------------------- */

assert(
  legacySitemap.includes("import { hasFilmEditorialValue }") &&
    legacySitemap.includes('if (!hasFilmEditorialValue(data)) return;'),
  'legacy sitemap: filters films with hasFilmEditorialValue'
);
assert(
  !legacySitemap.includes('`${baseUrl}/film-database`'),
  'legacy sitemap: excludes /film-database'
);

/* -------------------------------------------------------------------------- */
/* The person helper is no longer part of the sitemap graph                   */
/* -------------------------------------------------------------------------- */

const sitemapFiles = ['api/sitemap.ts', 'scripts/generate-sitemap.ts', 'src/utils/generateSitemap.ts'];
assert(
  sitemapFiles.every(file => !read(file).includes('sitemap-people')),
  'sitemap graph: never imports scripts/sitemap-people'
);

console.log(`\nSummary: ${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
