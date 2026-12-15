/**
 * Automated tests for the live `/sitemap.xml` handler (`api/sitemap.ts`).
 *
 * Current policy: TMDB-derived URLs (/film-database, /people, /person/*,
 * /franchise/*) never enter the sitemap. A /film/* URL is only emitted when
 * `hasFilmEditorialValue()` sees real vote evidence.
 *
 * Covers URL policy, Firestore failure mode, XML validity and key leakage.
 *
 * Usage:
 *   npx tsx scripts/test-sitemap-live-people.ts
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { handleSitemapRequest } from '../api/sitemap.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const snapshotPath = path.join(repoRoot, 'data', 'sitemap-snapshot.xml');

const BASE_URL = 'https://www.sotoyfilm.my.id';
const TMDB_KEY = 'v3-live-sitemap-test-key';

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

const assertEquals = (actual: any, expected: any, message: string) => {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  assert(
    same,
    `${message}${same ? '' : ` — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`}`
  );
};

/* -------------------------------------------------------------------------- */
/* Fixtures                                                                    */
/* -------------------------------------------------------------------------- */

const ARTICLE_DOCS = [
  {
    id: 'live-article-one',
    fields: {
      id: 'live-article-one',
      slug: 'live-article-one',
      title: 'Live Article One',
      status: 'published',
      category: 'movies',
      updatedAt: '2026-10-20T00:00:00.000Z',
    },
  },
  {
    id: 'live-article-two',
    fields: {
      id: 'live-article-two',
      slug: 'live-article-two',
      title: 'Live Article Two',
      status: 'published',
      category: 'movies',
      updatedAt: '2026-10-21T00:00:00.000Z',
    },
  },
  {
    id: 'live-article-three',
    fields: {
      id: 'live-article-three',
      slug: 'live-article-three',
      title: 'Live Article Three',
      status: 'published',
      category: 'movies',
      subCategory: 'reviews',
      updatedAt: '2026-10-22T00:00:00.000Z',
    },
  },
  {
    id: 'live-article-draft',
    fields: {
      id: 'live-article-draft',
      slug: 'live-article-draft',
      title: 'Live Article Draft',
      status: 'draft',
      category: 'movies',
      updatedAt: '2026-10-22T00:00:00.000Z',
    },
  },
];

const FILM_DOCS = [
  {
    id: 'live-film-one',
    fields: {
      id: 'live-film-one',
      slug: 'live-film-one',
      title: 'Live Film One',
      updatedAt: '2026-10-23T00:00:00.000Z',
      totalVotes: '3',
    },
  },
  {
    id: 'live-film-two',
    fields: {
      id: 'live-film-two',
      slug: 'live-film-two',
      title: 'Live Film Two',
      updatedAt: '2026-10-24T00:00:00.000Z',
      criticVotes: '1',
    },
  },
  {
    id: 'live-film-no-evidence',
    fields: {
      id: 'live-film-no-evidence',
      slug: 'live-film-no-evidence',
      title: 'Live Film Without Evidence',
      updatedAt: '2026-10-25T00:00:00.000Z',
      totalVotes: '1',
    },
  },
];

const expectedContentLocs = [
  `${BASE_URL}/artikel/live-article-one`,
  `${BASE_URL}/artikel/live-article-two`,
  `${BASE_URL}/artikel/live-article-three`,
  `${BASE_URL}/film/live-film-one`,
  `${BASE_URL}/film/live-film-two`,
];

/**
 * 10 base static routes (no /film-database, no /people, no /panduan, no
 * /panduan-leaderboard), plus the only indexable category hub: movies has 3
 * published articles. Every other hub has 0, and movies/reviews has 1 < 3, so
 * they stay out.
 */
const STATIC_COUNT = 10;
const EXPECTED_CATEGORY_COUNT = 1;
const EXPECTED_COUNT =
  STATIC_COUNT + EXPECTED_CATEGORY_COUNT + expectedContentLocs.length; // 17

const encodeFields = (fields: Record<string, string>) =>
  Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, { stringValue: value }])
  );

function firestoreResults(init?: RequestInit): any[] {
  const body = init?.body ? JSON.parse(String(init.body)) : {};
  const collection = body?.structuredQuery?.from?.[0]?.collectionId;
  const docs =
    collection === 'articles'
      ? ARTICLE_DOCS
      : collection === 'films'
        ? FILM_DOCS
        : [];

  return docs.map(doc => ({
    document: {
      name: `projects/test/databases/(default)/documents/${collection}/${doc.id}`,
      fields: encodeFields(doc.fields),
    },
  }));
}

/* -------------------------------------------------------------------------- */
/* Harness helpers                                                             */
/* -------------------------------------------------------------------------- */

const realFetch = globalThis.fetch;
const realWarn = console.warn;
const realLog = console.log;
const realError = console.error;

function restoreGlobals(): void {
  globalThis.fetch = realFetch;
  console.warn = realWarn;
  console.log = realLog;
  console.error = realError;
}

function jsonResponse(body: unknown, ok = true, status = 200): Response {
  return {
    ok,
    status,
    json: async () => body,
  } as unknown as Response;
}

type FirestoreMode = 'ok' | 'fail';

function createFetchMock(
  options: { firestore: FirestoreMode },
  onRequest: (url: string) => void
): typeof fetch {
  return (async (input: any, init?: RequestInit) => {
    const url = String(input);
    onRequest(url);

    if (url.includes('firestore.googleapis.com')) {
      if (options.firestore === 'fail') {
        return jsonResponse({}, false, 500);
      }
      return jsonResponse(firestoreResults(init));
    }

    return jsonResponse({});
  }) as typeof fetch;
}

function createResponse(): any {
  const headers: Record<string, string> = {};
  let status = 0;
  let body = '';

  const res: any = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    removeHeader(name: string) {
      delete headers[name.toLowerCase()];
    },
    status(code: number) {
      status = code;
      return res;
    },
    send(payload: string) {
      body = String(payload);
      return res;
    },
    writeHead(code: number) {
      status = code;
    },
    end(payload?: string) {
      if (payload !== undefined) body = String(payload);
    },
    getHeaders: () => headers,
    getBody: () => body,
    getStatus: () => status,
  };

  return res;
}

interface SitemapCaseResult {
  xml: string;
  status: number;
  headers: Record<string, string>;
  output: string[];
  requests: string[];
  threw: boolean;
}

async function runSitemapCase(options: {
  firestore: FirestoreMode;
  url?: string;
}): Promise<SitemapCaseResult> {
  const requests: string[] = [];
  globalThis.fetch = createFetchMock(options, url => requests.push(url));

  const previousKey = process.env.TMDB_API_KEY;
  process.env.TMDB_API_KEY = TMDB_KEY;

  const output: string[] = [];
  const record = (...args: any[]) => {
    output.push(args.map(String).join(' '));
  };
  console.warn = record;
  console.log = record;
  console.error = record;

  const res = createResponse();
  let threw = false;

  try {
    await handleSitemapRequest({ url: options.url || '/sitemap.xml', query: {} }, res);
  } catch {
    threw = true;
  } finally {
    if (previousKey === undefined) {
      delete process.env.TMDB_API_KEY;
    } else {
      process.env.TMDB_API_KEY = previousKey;
    }
    restoreGlobals();
  }

  return {
    xml: res.getBody(),
    status: res.getStatus(),
    headers: res.getHeaders(),
    output,
    requests,
    threw,
  };
}

function extractLocs(xml: string): string[] {
  const locs: string[] = [];
  const pattern = /<loc>([^<]*)<\/loc>/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(xml)) !== null) {
    locs.push(match[1]);
  }
  return locs;
}

function isWellFormedSitemap(xml: string): boolean {
  if (!xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n')) return false;
  if (!xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"')) {
    return false;
  }
  if (!xml.trimEnd().endsWith('</urlset>')) return false;

  const urlOpen = (xml.match(/<url>/g) || []).length;
  const urlClose = (xml.match(/<\/url>/g) || []).length;
  const locOpen = (xml.match(/<loc>/g) || []).length;
  const locClose = (xml.match(/<\/loc>/g) || []).length;
  if (urlOpen !== urlClose || locOpen !== locClose || locOpen !== urlOpen) {
    return false;
  }

  // No raw ampersand outside a valid XML entity.
  if (/&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/.test(xml)) {
    return false;
  }

  const blocks = xml.match(/<url>[\s\S]*?<\/url>/g) || [];
  return (
    blocks.length === urlOpen &&
    blocks.every(
      block =>
        /<loc>[^<]*<\/loc>/.test(block) &&
        /<changefreq>[^<]*<\/changefreq>/.test(block) &&
        /<priority>[^<]*<\/priority>/.test(block)
    )
  );
}

/* -------------------------------------------------------------------------- */
/* Tests                                                                       */
/* -------------------------------------------------------------------------- */

const runTests = async () => {
  console.log('Running Live Sitemap Policy Tests...\n');

  const success = await runSitemapCase({ firestore: 'ok' });
  const successLocs = extractLocs(success.xml);

  assert(success.status === 200, 'success: responds with HTTP 200');
  assert(
    success.headers['content-type'] === 'application/xml; charset=utf-8',
    'success: serves application/xml; charset=utf-8'
  );
  assertEquals(
    success.headers['cache-control'],
    'public, s-maxage=3600, stale-while-revalidate=86400',
    'success: handler cache-control header is unchanged'
  );
  assertEquals(
    success.headers['x-robots-tag'],
    'all',
    'success: sitemap remains indexable'
  );
  assert(isWellFormedSitemap(success.xml), 'success: XML is well-formed');

  assert(
    !successLocs.includes(`${BASE_URL}/people`),
    'success: /people is not emitted'
  );
  assert(
    !successLocs.includes(`${BASE_URL}/film-database`),
    'success: /film-database is not emitted'
  );
  assert(
    successLocs.filter(loc => loc.startsWith(`${BASE_URL}/person/`)).length === 0,
    'success: no /person/ URLs are emitted'
  );
  assert(
    successLocs.filter(loc => loc.startsWith(`${BASE_URL}/franchise/`)).length === 0,
    'success: no /franchise/ URLs are emitted'
  );

  for (const loc of expectedContentLocs) {
    assert(successLocs.includes(loc), `success: keeps ${loc}`);
  }
  assert(
    !successLocs.includes(`${BASE_URL}/film/live-film-no-evidence`),
    'success: films without editorial evidence are excluded'
  );
  assert(
    !successLocs.includes(`${BASE_URL}/artikel/live-article-draft`),
    'success: still excludes draft articles'
  );
  assert(
    successLocs.includes(`${BASE_URL}/pedoman-redaksi`),
    'success: includes /pedoman-redaksi'
  );
  assert(
    !successLocs.includes(`${BASE_URL}/panduan`),
    'success: excludes the noindex /panduan page'
  );
  assert(
    !successLocs.includes(`${BASE_URL}/panduan-leaderboard`),
    'success: excludes the noindex /panduan-leaderboard page'
  );
  assert(
    successLocs.includes(`${BASE_URL}/kategori/movies`),
    'success: includes a hub with 3 published articles'
  );
  assert(
    !successLocs.includes(`${BASE_URL}/kategori/series`),
    'success: excludes an empty hub'
  );
  assert(
    !successLocs.includes(`${BASE_URL}/kategori/movies/reviews`),
    'success: excludes a sub-category below 3 published articles'
  );
  assertEquals(
    successLocs.length,
    EXPECTED_COUNT,
    `success: total URL count is ${EXPECTED_COUNT}`
  );

  assert(
    success.requests.every(url => !url.includes('api.themoviedb.org')),
    'success: no TMDB request is made by the sitemap'
  );
  assert(success.output.length === 0, 'success: no console output');
  assert(!success.threw, 'success: handler does not throw');

  // -------------------------------------------------------------------------
  // /sitemap-all.xml is a second URL for the same sitemap. The handler output
  // must not depend on the requested path: same status, same headers, and a
  // byte-identical body (no scope parameter, no filtering or reordering).
  // -------------------------------------------------------------------------
  const alias = await runSitemapCase({
    firestore: 'ok',
    url: '/sitemap-all.xml',
  });

  assert(
    alias.status === success.status,
    'alias: /sitemap-all.xml returns the same status as /sitemap.xml'
  );
  assertEquals(
    alias.xml,
    success.xml,
    'alias: /sitemap-all.xml body is byte-identical to /sitemap.xml'
  );
  assertEquals(
    alias.headers,
    success.headers,
    'alias: /sitemap-all.xml headers are identical to /sitemap.xml'
  );

  // -------------------------------------------------------------------------
  // Firestore failure: the committed snapshot carries the durable content and
  // is above the 100-URL validity floor, so the handler serves it with the
  // short degraded cache header.
  // -------------------------------------------------------------------------
  const fallback = await runSitemapCase({ firestore: 'fail' });

  assert(fallback.status === 200, 'fallback: serves the snapshot with HTTP 200');
  assert(fallback.threw === false, 'fallback: handler does not throw');
  assert(fs.existsSync(snapshotPath), 'fallback: snapshot file still exists');

  const snapshot = fs.readFileSync(snapshotPath, 'utf-8');
  const snapshotLocs = extractLocs(snapshot);
  assert(
    snapshotLocs.length >= 100,
    'fallback: snapshot is above the 100-URL validity floor'
  );
  assert(
    snapshotLocs.every(
      loc =>
        !loc.startsWith(`${BASE_URL}/person/`) &&
        !loc.startsWith(`${BASE_URL}/franchise/`) &&
        loc !== `${BASE_URL}/people` &&
        loc !== `${BASE_URL}/film-database`
    ),
    'fallback: snapshot contains no removed TMDB pages'
  );
  assertEquals(
    fallback.xml,
    snapshot,
    'fallback: serves the committed snapshot unchanged'
  );
  assertEquals(
    fallback.headers['cache-control'],
    'public, s-maxage=300, stale-while-revalidate=600',
    'fallback: uses the short degraded cache header'
  );
  assert(
    fallback.headers['cache-control'] !==
      'public, s-maxage=3600, stale-while-revalidate=86400',
    'fallback: never receives the 1-hour healthy header'
  );
  assert(
    fallback.output.some(line => line.includes('[Live Sitemap]')),
    'fallback: logs the existing Firestore fallback warning'
  );

  // The degraded path must also be path-independent.
  const aliasFallback = await runSitemapCase({
    firestore: 'fail',
    url: '/sitemap-all.xml',
  });

  assert(
    aliasFallback.status === fallback.status,
    'alias fallback: /sitemap-all.xml returns the same degraded status'
  );
  assertEquals(
    aliasFallback.xml,
    fallback.xml,
    'alias fallback: /sitemap-all.xml serves the same snapshot body'
  );
  assertEquals(
    aliasFallback.headers,
    fallback.headers,
    'alias fallback: /sitemap-all.xml degraded headers are identical'
  );

  // -------------------------------------------------------------------------
  // A snapshot below the 100-URL floor is still rejected with 503.
  // -------------------------------------------------------------------------
  const belowFloorXml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `  <url><loc>${BASE_URL}/</loc></url>\n` +
    `  <url><loc>${BASE_URL}/tentang</loc></url>\n` +
    '</urlset>\n';

  let belowFloor: SitemapCaseResult | null = null;
  try {
    fs.writeFileSync(snapshotPath, belowFloorXml, 'utf-8');
    assert(
      extractLocs(belowFloorXml).length < 100,
      'below-floor: fixture has fewer than 100 URLs'
    );
    belowFloor = await runSitemapCase({ firestore: 'fail' });
  } finally {
    fs.writeFileSync(snapshotPath, snapshot, 'utf-8');
  }

  assert(belowFloor !== null, 'below-floor: handler returned a result');
  const belowFloorResult = belowFloor as SitemapCaseResult;

  assert(belowFloorResult.status === 503, 'below-floor: responds with HTTP 503');
  assertEquals(
    belowFloorResult.xml,
    'Service Unavailable',
    'below-floor: does not serve the truncated snapshot'
  );
  assertEquals(
    belowFloorResult.headers['cache-control'],
    'no-store',
    'below-floor: uses no-store'
  );
  assertEquals(
    belowFloorResult.headers['retry-after'],
    '300',
    'below-floor: asks crawlers to retry later'
  );

  // -------------------------------------------------------------------------
  // The API key never appears in any response body or console output
  // -------------------------------------------------------------------------
  const allBodies = [success.xml, fallback.xml].join('\n');
  const allOutput = [...success.output, ...fallback.output].join('\n');

  assert(!allBodies.includes(TMDB_KEY), 'key: never appears in the XML body');
  assert(!allOutput.includes(TMDB_KEY), 'key: never appears in console output');
  assert(
    allOutput.length > 0 && !/TMDB_API_KEY\s*[:=]\s*\S+/.test(allOutput),
    'key: warning text never echoes the TMDB_API_KEY value'
  );

  // -------------------------------------------------------------------------
  // Build-time sitemap static list
  // -------------------------------------------------------------------------
  {
    const buildScript = fs.readFileSync(
      path.join(repoRoot, 'scripts', 'generate-sitemap.ts'),
      'utf-8'
    );
    assert(
      buildScript.includes('/pedoman-redaksi'),
      'build sitemap: static list includes /pedoman-redaksi'
    );
    assert(
      !buildScript.includes("`${baseUrl}/film-database`") &&
        !buildScript.includes("`${baseUrl}/people`"),
      'build sitemap: static list excludes /film-database and /people'
    );
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
};

runTests().catch(error => {
  console.error('Test runner crashed:', error);
  process.exit(1);
});
