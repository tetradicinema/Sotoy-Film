/**
 * Focused regression tests for bot-facing resilience:
 *
 * - Empty/partial live sitemaps never receive the 1-hour header and fall back
 *   to the validated build-time snapshot (short cache) or 503 + Retry-After.
 * - A transient Firestore failure returns 503 + Retry-After + no-store for
 *   search crawlers (Googlebot/Google-InspectionTool/bingbot) instead of the
 *   empty SPA shell.
 * - A genuinely missing slug keeps the existing pass-through behavior.
 * - An expired cached entity is served when the refresh fails (stale-if-error).
 * - Stale-if-error is bounded to 6 hours and never renews freshness.
 * - Only 5xx/408/429/network failures are transient; other 4xx continue to the
 *   collection scan and resolve as not-found.
 * - Entity lookup order is runQuery -> direct GET (only on empty) -> scan.
 * - Concurrent scan fallbacks share one in-flight scan per isolate.
 *
 * Usage:
 *   npx tsx scripts/test-bot-resilience.ts
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import middleware, { clearBotResilienceCaches, forceNextBotRenderError } from '../middleware.js';
import {
  clearEntityResilienceCaches,
  clearSeoListsCache,
  fetchEntityDataResult,
} from '../src/lib/edge/firestoreRest.js';
import { handleSitemapRequest } from '../api/sitemap.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');
const snapshotPath = path.join(repoRoot, 'data', 'sitemap-snapshot.xml');

process.env.TMDB_API_KEY = 'bot-resilience-test-key';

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

const realFetch = globalThis.fetch;
const realDateNow = Date.now;
const realWarn = console.warn;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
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

async function runSitemap(
  fetchImpl: typeof fetch,
  url: string,
  query: Record<string, string> = {}
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  globalThis.fetch = fetchImpl;
  const res = createResponse();
  try {
    await handleSitemapRequest({ url, query }, res);
  } finally {
    globalThis.fetch = realFetch;
  }
  return { status: res.getStatus(), headers: res.getHeaders(), body: res.getBody() };
}

const countLocs = (xml: string) => (xml.match(/<loc>/g) || []).length;

const emptyLiveFetch = (async (input: any) => {
  const url = String(input);
  if (url.includes('firestore.googleapis.com')) {
    // OK-but-empty arrays for both collections: a degraded live result.
    return jsonResponse([]);
  }
  return jsonResponse({ error: 'unavailable' }, 503);
}) as typeof fetch;

const nonArrayLiveFetch = (async (input: any) => {
  const url = String(input);
  if (url.includes('firestore.googleapis.com')) {
    // OK response without a runQuery array: must be degraded, not cached 1h.
    return jsonResponse({ documents: [] });
  }
  return jsonResponse({ error: 'unavailable' }, 503);
}) as typeof fetch;

const shellHtml =
  '<!doctype html><html><head><title>Sotoy Film</title></head><body><div id="root"></div></body></html>';

const failAllFetch = (async (input: any) => {
  const url = String(input);
  if (url.includes('/index.html')) {
    return new Response(shellHtml, {
      status: 200,
      headers: { 'content-type': 'text/html' },
    });
  }
  return jsonResponse({ error: { code: 503, message: 'Unavailable' } }, 503);
}) as typeof fetch;

function botRequest(pathname: string, userAgent: string): Request {
  return new Request(`https://www.sotoyfilm.my.id${pathname}`, {
    method: 'GET',
    headers: { 'user-agent': userAgent },
  });
}

const GOOGLEBOT =
  'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)';
const TWITTERBOT = 'Twitterbot/1.0';

function filmDoc(slug: string, title: string, extraFields: Record<string, any> = {}) {
  return {
    name: `projects/test/databases/(default)/documents/films/${slug}`,
    fields: {
      id: { stringValue: slug },
      slug: { stringValue: slug },
      title: { stringValue: title },
      year: { integerValue: '2026' },
      synopsis: { stringValue: 'Resilience test synopsis.' },
      ...extraFields,
    },
  };
}

function articleDoc(slug: string, title: string, extraFields: Record<string, any> = {}) {
  return {
    name: `projects/test/databases/(default)/documents/articles/${slug}`,
    fields: {
      id: { stringValue: slug },
      slug: { stringValue: slug },
      title: { stringValue: title },
      status: { stringValue: 'published' },
      category: { stringValue: 'movies' },
      excerpt: { stringValue: 'Resilience test excerpt.' },
      content: { stringValue: 'Resilience test article body.' },
      ...extraFields,
    },
  };
}

async function runSitemapTests(): Promise<void> {
  console.log('\n--- Sitemap degraded-result tests ---\n');

  console.warn = () => {};
  const snapshotXml = fs.readFileSync(snapshotPath, 'utf-8');

  // The committed snapshot carries the durable content (articles, static pages,
  // categories) and is above the 100-URL validity floor, so a degraded live
  // result must fall back to it with the short cache header.
  assert(
    countLocs(snapshotXml) >= 100,
    'snapshot: stays above the 100-URL validity floor'
  );

  for (const [name, fetcher] of [
    ['empty live XML', emptyLiveFetch],
    ['non-array live XML', nonArrayLiveFetch],
  ] as const) {
    const response = await runSitemap(fetcher, '/sitemap.xml', {});
    assert(response.status === 200, `${name}: falls back to the snapshot with HTTP 200`);
    assertEquals(
      response.headers['cache-control'],
      'public, s-maxage=300, stale-while-revalidate=600',
      `${name}: uses the short degraded cache header`
    );
    assert(
      response.headers['cache-control'] !==
        'public, s-maxage=3600, stale-while-revalidate=86400',
      `${name}: never receives the 1-hour healthy header`
    );
    assertEquals(response.body, snapshotXml, `${name}: serves the snapshot unchanged`);
    assert(
      !response.body.includes('/person/') && !response.body.includes('/franchise/'),
      `${name}: never resurrects removed TMDB URLs`
    );
  }

  const emptyCsv = await runSitemap(emptyLiveFetch, '/sitemap.csv', { format: 'csv' });
  assert(
    emptyCsv.status === 200,
    'empty live CSV: falls back to a snapshot-derived CSV'
  );
  assertEquals(
    emptyCsv.headers['cache-control'],
    'public, s-maxage=300, stale-while-revalidate=600',
    'empty live CSV: uses the short degraded cache header'
  );
  assert(
    !(emptyCsv.headers['cache-control'] || '').includes('s-maxage=3600'),
    'empty live CSV: never receives the 1-hour healthy header'
  );
  assert(
    emptyCsv.body.split('\r\n').length >= 100,
    'empty live CSV: is not the 19-row static-only output'
  );

  // A snapshot below the new floor is still rejected: the handler must answer
  // 503 rather than cache a truncated sitemap.
  const belowFloorXml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `  <url><loc>https://www.sotoyfilm.my.id/</loc></url>\n` +
    `  <url><loc>https://www.sotoyfilm.my.id/tentang</loc></url>\n` +
    '</urlset>\n';

  try {
    fs.writeFileSync(snapshotPath, belowFloorXml, 'utf-8');
    assert(countLocs(belowFloorXml) < 100, 'below-floor fixture: has fewer than 100 URLs');

    const belowFloor = await runSitemap(emptyLiveFetch, '/sitemap.xml', {});
    assert(belowFloor.status === 503, 'below-floor snapshot: responds 503');
    assertEquals(
      belowFloor.headers['cache-control'],
      'no-store',
      'below-floor snapshot: uses no-store'
    );
    assertEquals(
      belowFloor.headers['retry-after'],
      '300',
      'below-floor snapshot: asks crawlers to retry later'
    );
    assertEquals(
      belowFloor.body,
      'Service Unavailable',
      'below-floor snapshot: is not served'
    );
  } finally {
    fs.writeFileSync(snapshotPath, snapshotXml, 'utf-8');
  }

  // Repeated 503s must never be cached. Run from an empty working directory so
  // no snapshot is reachable, then call the handler twice: both responses must
  // keep 503 + no-store + Retry-After, so a crawler cannot pin an empty read.
  const emptyCwd = fs.mkdtempSync(path.join(os.tmpdir(), 'sitemap-503-'));
  const realCwd = process.cwd();
  try {
    process.chdir(emptyCwd);
    const first = await runSitemap(failAllFetch, '/sitemap.xml', {});
    const second = await runSitemap(failAllFetch, '/sitemap.xml', {});

    for (const [label, response] of [
      ['first', first],
      ['second', second],
    ] as const) {
      assert(response.status === 503, `${label} 503: keeps responding 503`);
      assertEquals(
        response.headers['cache-control'],
        'no-store',
        `${label} 503: is never cached`
      );
      assertEquals(
        response.headers['retry-after'],
        '300',
        `${label} 503: keeps Retry-After 300`
      );
      assertEquals(
        response.body,
        'Service Unavailable',
        `${label} 503: serves no cached body`
      );
    }
  } finally {
    process.chdir(realCwd);
    fs.rmSync(emptyCwd, { recursive: true, force: true });
  }

  console.warn = realWarn;
}

async function runMiddlewareTransientTests(): Promise<void> {
  console.log('\n--- Middleware transient-failure tests ---\n');

  clearBotResilienceCaches();
  clearEntityResilienceCaches();
  globalThis.fetch = failAllFetch;

  const googleResponse = await middleware(botRequest('/film/no-cache-transient', GOOGLEBOT));
  const googleBody = await googleResponse.text();
  assert(googleResponse.status === 503, 'Googlebot transient failure: responds 503');
  assertEquals(
    googleResponse.headers.get('retry-after'),
    '120',
    'Googlebot transient failure: sets Retry-After: 120'
  );
  assertEquals(
    googleResponse.headers.get('cache-control'),
    'no-store',
    'Googlebot transient failure: sets Cache-Control: no-store'
  );
  assertEquals(
    googleResponse.headers.get('x-robots-tag'),
    'noindex, nofollow',
    'Googlebot transient failure: 503 is noindex'
  );
  assert(
    !googleBody.includes('<div id="root">') &&
      !googleBody.includes('<title>Sotoy Film</title>'),
    'Googlebot transient failure: never serves the SPA shell'
  );

  clearBotResilienceCaches();
  clearEntityResilienceCaches();
  const inspectionResponse = await middleware(
    botRequest(
      '/film/no-cache-inspection',
      'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)'
    )
  );
  assert(
    inspectionResponse.status === 503 &&
      inspectionResponse.headers.get('retry-after') === '120',
    'Google-InspectionTool transient failure: responds 503 + Retry-After: 120'
  );

  clearBotResilienceCaches();
  clearEntityResilienceCaches();
  const bingResponse = await middleware(
    botRequest('/film/no-cache-bing', 'Mozilla/5.0 (compatible; bingbot/2.0)')
  );
  assert(
    bingResponse.status === 503 && bingResponse.headers.get('retry-after') === '120',
    'bingbot transient failure: responds 503 + Retry-After: 120'
  );

  // Social/link-preview crawlers are now fail-closed too: a transient failure
  // must never hand them the raw SPA shell.
  clearBotResilienceCaches();
  clearEntityResilienceCaches();
  const socialResponse = await middleware(
    botRequest('/film/no-cache-social', TWITTERBOT)
  );
  const socialBody = await socialResponse.text();
  assert(
    socialResponse.status === 503 &&
      socialResponse.headers.get('cache-control') === 'no-store' &&
      !socialBody.includes('id="root"'),
    'social crawler transient failure: responds 503 + no-store, never the SPA shell'
  );
  assertEquals(
    socialResponse.headers.get('x-sotoy-prerender'),
    'error',
    'social crawler transient failure: marks the response as an error'
  );

  globalThis.fetch = realFetch;
}

async function runMissingSlugTests(): Promise<void> {
  console.log('\n--- Missing slug behavior ---\n');

  clearBotResilienceCaches();
  clearEntityResilienceCaches();

  const calls: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (url.includes('/index.html')) {
      return new Response(shellHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.includes(':runQuery')) {
      calls.push('query');
      return jsonResponse([]);
    }
    if (/\/documents\/(?:films|articles)\?/.test(url)) {
      calls.push('scan');
      return jsonResponse({ documents: [] });
    }
    if (/\/documents\/(?:films|articles)\/[^?]+/.test(url)) {
      calls.push('direct');
      return jsonResponse({ error: { code: 404, message: 'Not found' } }, 404);
    }
    return jsonResponse({});
  }) as typeof fetch;

  const response = await middleware(botRequest('/film/definitely-missing-slug', GOOGLEBOT));
  const body = await response.text();
  assert(
    response.status === 404,
    'missing slug: returns a real 404 instead of the SPA shell'
  );
  assertEquals(
    response.headers.get('cache-control'),
    'no-store',
    'missing slug: 404 is never cached'
  );
  assertEquals(
    response.headers.get('x-robots-tag'),
    'noindex, follow',
    'missing slug: 404 is noindex, follow'
  );
  assertEquals(
    response.headers.get('x-sotoy-prerender'),
    'not-found',
    'missing slug: marks the response as not-found'
  );
  assert(
    body.includes('noindex'),
    'missing slug: 404 body carries a noindex meta tag'
  );
  assert(
    calls.includes('query') && calls.includes('direct') && calls.includes('scan'),
    'missing slug: completes query -> direct GET -> scan before declaring it missing'
  );

  globalThis.fetch = realFetch;
}

async function runLookupOrderTests(): Promise<void> {
  console.log('\n--- Entity lookup order ---\n');

  const doc = filmDoc('order-slug', 'Order Film');

  // 1. runQuery hit: direct GET and scan must not run.
  {
    clearEntityResilienceCaches();
    const calls: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes(':runQuery')) {
        calls.push('query');
        return jsonResponse([{ document: doc }]);
      }
      if (/\/documents\/films\/[^?]+/.test(url)) {
        calls.push('direct');
        return jsonResponse(doc);
      }
      if (/\/documents\/films\?/.test(url)) {
        calls.push('scan');
        return jsonResponse({ documents: [doc] });
      }
      return jsonResponse({});
    }) as typeof fetch;

    const result = await fetchEntityDataResult('films', 'order-slug');
    assert(result.status === 'ok', 'lookup order: runQuery hit resolves the entity');
    assertEquals(calls, ['query'], 'lookup order: direct GET and scan are skipped on a hit');
  }

  // 2. runQuery OK-but-empty: direct GET runs next.
  {
    clearEntityResilienceCaches();
    const calls: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes(':runQuery')) {
        calls.push('query');
        return jsonResponse([]);
      }
      if (/\/documents\/films\/[^?]+/.test(url)) {
        calls.push('direct');
        return jsonResponse(doc);
      }
      if (/\/documents\/films\?/.test(url)) {
        calls.push('scan');
        return jsonResponse({ documents: [doc] });
      }
      return jsonResponse({});
    }) as typeof fetch;

    const result = await fetchEntityDataResult('films', 'order-slug');
    assert(result.status === 'ok', 'lookup order: direct GET resolves when the query is empty');
    assertEquals(
      calls,
      ['query', 'direct'],
      'lookup order: direct GET runs only after an OK-but-empty query'
    );
  }

  // 3. query empty + direct 404: the scan fallback runs last.
  {
    clearEntityResilienceCaches();
    const calls: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes(':runQuery')) {
        calls.push('query');
        return jsonResponse([]);
      }
      if (/\/documents\/films\/[^?]+/.test(url)) {
        calls.push('direct');
        return jsonResponse({ error: { code: 404 } }, 404);
      }
      if (/\/documents\/films\?/.test(url)) {
        calls.push('scan');
        return jsonResponse({ documents: [doc] });
      }
      return jsonResponse({});
    }) as typeof fetch;

    const result = await fetchEntityDataResult('films', 'order-slug');
    assert(result.status === 'ok', 'lookup order: scan fallback resolves when both are empty');
    assertEquals(
      calls,
      ['query', 'direct', 'scan'],
      'lookup order: scan runs only after query and direct GET are both empty'
    );
  }

  globalThis.fetch = realFetch;
}

async function runStaleIfErrorTests(): Promise<void> {
  console.log('\n--- Stale-if-error ---\n');

  clearBotResilienceCaches();
  clearEntityResilienceCaches();

  let fakeNow = realDateNow();
  Date.now = () => fakeNow;

  const slug = 'stale-resilience-film';
  const doc = filmDoc(slug, 'Stale Resilience Film');

  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (url.includes('/index.html')) {
      return new Response(shellHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.includes(':runQuery')) {
      return jsonResponse([{ document: doc }]);
    }
    if (/\/documents\/films\/[^?]+/.test(url)) {
      return jsonResponse(doc);
    }
    return jsonResponse({});
  }) as typeof fetch;

  const firstResponse = await middleware(botRequest(`/film/${slug}`, GOOGLEBOT));
  const firstHtml = await firstResponse.text();
  assert(
    firstResponse.status === 200 && firstHtml.includes('Stale Resilience Film'),
    'stale-if-error: first request caches a successful entity response'
  );

  // Move past both the 10-minute entity TTL and the 5-minute shell TTL, then
  // make every refresh fail.
  fakeNow += 11 * 60 * 1000;
  globalThis.fetch = (async () => {
    return jsonResponse({ error: { code: 503, message: 'Unavailable' } }, 503);
  }) as typeof fetch;

  const staleResponse = await middleware(botRequest(`/film/${slug}`, GOOGLEBOT));
  const staleHtml = await staleResponse.text();

  assert(
    staleResponse.status === 200,
    'stale-if-error: expired cache serves the stale entity instead of failing'
  );
  assert(
    staleHtml.includes('Stale Resilience Film'),
    'stale-if-error: stale entity content is still rendered'
  );
  assert(
    (staleResponse.headers.get('cache-control') || '').includes('s-maxage=60'),
    'stale-if-error: response keeps the existing 60-second HTML cache header'
  );
  assertEquals(
    staleResponse.headers.get('x-sotoy-prerender'),
    'stale',
    'stale-if-error: marks the response as stale'
  );

  Date.now = realDateNow;
  globalThis.fetch = realFetch;
}

async function runDirectGetStatusTests(): Promise<void> {
  console.log('\n--- Direct GET status classification ---\n');

  for (const status of [400, 403]) {
    clearBotResilienceCaches();
    clearEntityResilienceCaches();

    const calls: string[] = [];
    globalThis.fetch = (async (input: any) => {
      const url = String(input);
      if (url.includes('/index.html')) {
        return new Response(shellHtml, {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (url.includes(':runQuery')) {
        calls.push('query');
        return jsonResponse([]);
      }
      if (/\/documents\/films\?/.test(url)) {
        calls.push('scan');
        return jsonResponse({ documents: [] });
      }
      if (/\/documents\/films\/[^?]+/.test(url)) {
        calls.push('direct');
        return jsonResponse({ error: { code: status } }, status);
      }
      return jsonResponse({});
    }) as typeof fetch;

    const slug = `direct-status-${status}-film`;
    const response = await middleware(botRequest(`/film/${slug}`, GOOGLEBOT));
    const body = await response.text();

    assert(
      response.status === 503 && response.headers.get('cache-control') === 'no-store',
      `direct GET ${status}: a non-404 4xx is degraded, so the miss is 503 + no-store`
    );
    assert(
      calls.includes('direct') && calls.includes('scan'),
      `direct GET ${status}: the collection scan still runs`
    );
    assert(
      !body.includes('<div id="root">'),
      `direct GET ${status}: never falls back to the SPA shell`
    );
  }

  // A 5xx on the direct GET step is a real outage and must stop the lookup.
  clearBotResilienceCaches();
  clearEntityResilienceCaches();

  const serverErrorCalls: string[] = [];
  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (url.includes('/index.html')) {
      return new Response(shellHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.includes(':runQuery')) {
      serverErrorCalls.push('query');
      return jsonResponse([]);
    }
    if (/\/documents\/films\?/.test(url)) {
      serverErrorCalls.push('scan');
      return jsonResponse({ documents: [] });
    }
    if (/\/documents\/films\/[^?]+/.test(url)) {
      serverErrorCalls.push('direct');
      return jsonResponse({ error: { code: 500 } }, 500);
    }
    return jsonResponse({});
  }) as typeof fetch;

  const serverErrorResponse = await middleware(
    botRequest('/film/direct-status-500-film', GOOGLEBOT)
  );

  assert(
    serverErrorResponse.status === 503 &&
      serverErrorResponse.headers.get('retry-after') === '120',
    'direct GET 500: returns 503 + Retry-After: 120 for Googlebot'
  );
  assert(
    !serverErrorCalls.includes('scan'),
    'direct GET 500: stops before the collection scan'
  );

  globalThis.fetch = realFetch;
}

async function runStaleAgeLimitTests(): Promise<void> {
  console.log('\n--- Stale age limit ---\n');

  clearBotResilienceCaches();
  clearEntityResilienceCaches();

  let fakeNow = realDateNow();
  Date.now = () => fakeNow;

  const slug = 'too-old-stale-film';
  const doc = filmDoc(slug, 'Too Old Stale Film');

  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (url.includes('/index.html')) {
      return new Response(shellHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.includes(':runQuery')) {
      return jsonResponse([{ document: doc }]);
    }
    if (/\/documents\/films\/[^?]+/.test(url)) {
      return jsonResponse(doc);
    }
    return jsonResponse({});
  }) as typeof fetch;

  const firstResponse = await middleware(botRequest(`/film/${slug}`, GOOGLEBOT));
  assert(
    firstResponse.status === 200,
    'stale age limit: first request caches the entity'
  );

  // Move past the 6-hour stale ceiling; every refresh now fails.
  fakeNow += 6 * 60 * 60 * 1000 + 60 * 1000;
  globalThis.fetch = failAllFetch;

  const cacheResult = await fetchEntityDataResult('films', slug);
  assertEquals(
    cacheResult.status,
    'error',
    'stale age limit: the Firestore entity cache older than 6h is not served'
  );

  const response = await middleware(botRequest(`/film/${slug}`, GOOGLEBOT));
  assertEquals(
    response.status,
    503,
    'stale age limit: the middleware cache older than 6h returns 503 for Googlebot'
  );

  globalThis.fetch = realFetch;
}

async function runStaleNoRenewalTests(): Promise<void> {
  console.log('\n--- Stale does not renew freshness ---\n');

  clearBotResilienceCaches();
  clearEntityResilienceCaches();

  let fakeNow = realDateNow();
  Date.now = () => fakeNow;

  const slug = 'stale-renewal-film';
  let currentDoc = filmDoc(slug, 'Original Cache Title');

  const successFetch = (async (input: any) => {
    const url = String(input);
    if (url.includes('/index.html')) {
      return new Response(shellHtml, {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    if (url.includes(':runQuery')) {
      return jsonResponse([{ document: currentDoc }]);
    }
    if (/\/documents\/films\/[^?]+/.test(url)) {
      return jsonResponse(currentDoc);
    }
    return jsonResponse({});
  }) as typeof fetch;

  globalThis.fetch = successFetch;
  const firstResponse = await middleware(botRequest(`/film/${slug}`, GOOGLEBOT));
  assert(
    firstResponse.status === 200 &&
      (await firstResponse.text()).includes('Original Cache Title'),
    'stale renewal: first request caches the original title'
  );

  // Past the 10-minute TTL but inside the 6-hour ceiling: serve stale.
  fakeNow += 11 * 60 * 1000;
  globalThis.fetch = failAllFetch;

  const staleResponse = await middleware(botRequest(`/film/${slug}`, GOOGLEBOT));
  assert(
    staleResponse.status === 200 &&
      (await staleResponse.text()).includes('Original Cache Title'),
    'stale renewal: the expired entry is served inside the 6h ceiling'
  );

  // One minute later Firestore recovers with new data. If the stale response
  // had renewed the cache timestamp, the old title would still be considered
  // fresh (1 minute into a new 10-minute TTL) and would win here.
  fakeNow += 60 * 1000;
  currentDoc = filmDoc(slug, 'Recovered Fresh Title');
  globalThis.fetch = successFetch;

  const recoveredResponse = await middleware(botRequest(`/film/${slug}`, GOOGLEBOT));
  const recoveredHtml = await recoveredResponse.text();

  assert(
    recoveredHtml.includes('Recovered Fresh Title'),
    'stale renewal: the next request refreshes instead of using a renewed timestamp'
  );
  assert(
    !recoveredHtml.includes('Original Cache Title'),
    'stale renewal: the stale title is not served once Firestore recovers'
  );

  globalThis.fetch = realFetch;
}

function shellResponse(): Response {
  return new Response(shellHtml, {
    status: 200,
    headers: { 'content-type': 'text/html' },
  });
}

interface MatrixRoute {
  label: string;
  collection: 'films' | 'articles';
  pathPrefix: string;
  makeDoc: (slug: string, title: string) => any;
}

const MATRIX_ROUTES: MatrixRoute[] = [
  {
    label: 'film',
    collection: 'films',
    pathPrefix: '/film/',
    makeDoc: filmDoc,
  },
  {
    label: 'article',
    collection: 'articles',
    pathPrefix: '/artikel/',
    makeDoc: articleDoc,
  },
];

const MATRIX_UAS: Array<[string, string]> = [
  ['googlebot', GOOGLEBOT],
  ['google-inspectiontool', 'Mozilla/5.0 (compatible; Google-InspectionTool/1.0)'],
  ['bingbot', 'Mozilla/5.0 (compatible; bingbot/2.0)'],
  ['twitterbot', TWITTERBOT],
  ['whatsapp', 'WhatsApp/2.23.20.0'],
  ['facebookexternalhit', 'facebookexternalhit/1.1'],
  ['generic-foobot', 'FooBot/1.0'],
];

interface MatrixMock {
  targeted: () => Response;
  listQuery?: (structuredQuery: any) => Response;
  scanPage?: (url: string) => Response;
  direct?: (url: string) => Response;
}

function makeMatrixFetch(mock: MatrixMock): typeof fetch {
  return (async (input: any, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('/index.html')) return shellResponse();
    if (url.includes(':runQuery')) {
      let sq: any = null;
      try {
        sq = JSON.parse(String(init?.body || '{}')).structuredQuery;
      } catch {
        sq = null;
      }
      // Only the targeted lookup carries a `where`; list/scan queries don't.
      if (sq && sq.where) return mock.targeted();
      return mock.listQuery ? mock.listQuery(sq) : jsonResponse([]);
    }
    if (/\/documents\/(?:films|articles)\?/.test(url)) {
      return mock.scanPage ? mock.scanPage(url) : jsonResponse({ documents: [] });
    }
    if (/\/documents\/(?:films|articles)\/[^?]+/.test(url)) {
      return mock.direct
        ? mock.direct(url)
        : jsonResponse({ error: { code: 404 } }, 404);
    }
    return jsonResponse({});
  }) as typeof fetch;
}

function resetMatrixCaches(): void {
  clearBotResilienceCaches();
  clearEntityResilienceCaches();
  clearSeoListsCache();
}

/**
 * Asserts the fail-closed invariants every bot entity response must satisfy:
 * never a middleware pass-through, always a correct diagnostic header, and a
 * 200 that actually contains the entity H1 plus a self-canonical.
 */
function assertBotPrerenderInvariant(
  label: string,
  response: Response,
  body: string,
  expectedHeader: 'ok' | 'stale' | 'not-found' | 'error',
  entity: { title: string; canonicalPath: string }
): void {
  assert(
    response.headers.get('x-middleware-next') === null,
    `${label}: never carries x-middleware-next`
  );
  assertEquals(
    response.headers.get('x-sotoy-prerender'),
    expectedHeader,
    `${label}: x-sotoy-prerender is ${expectedHeader}`
  );

  if (response.status === 200) {
    assert(
      body.includes('<h1>') && body.includes(entity.title),
      `${label}: 200 contains the entity H1`
    );
    assert(
      body.includes(
        `<link rel="canonical" href="https://www.sotoyfilm.my.id${entity.canonicalPath}"`
      ),
      `${label}: 200 is self-canonical`
    );
    assert(
      (response.headers.get('cache-control') || '').includes('s-maxage=60'),
      `${label}: 200 keeps the 60-second success cache header`
    );
  }
}

async function runBotFailClosedMatrixTests(): Promise<void> {
  console.log('\n--- Bot fail-closed UA matrix ---\n');

  for (const route of MATRIX_ROUTES) {
    for (const [uaLabel, ua] of MATRIX_UAS) {
      const baseSlug = `matrix-${route.label}-${uaLabel.replace(/[^a-z0-9]+/g, '-')}`;
      const title = `Matrix ${route.label} ${uaLabel}`;
      const canonicalPath = `${route.pathPrefix}${baseSlug}`;
      const entityLabel = `${route.label}/${uaLabel}`;

      // 1. Every upstream fails -> 503, no-store, no shell.
      {
        resetMatrixCaches();
        globalThis.fetch = makeMatrixFetch({
          targeted: () => jsonResponse({}, 503),
          listQuery: () => jsonResponse({}, 503),
          scanPage: () => jsonResponse({}, 503),
          direct: () => jsonResponse({}, 503),
        });
        const response = await middleware(
          botRequest(`${route.pathPrefix}${baseSlug}-fail`, ua)
        );
        const body = await response.text();
        const label = `${entityLabel} all-upstream-fails`;
        assert(response.status === 503, `${label}: responds 503`);
        assertEquals(
          response.headers.get('cache-control'),
          'no-store',
          `${label}: uses no-store`
        );
        assertEquals(
          response.headers.get('retry-after'),
          '120',
          `${label}: sets Retry-After 120`
        );
        assert(
          !body.includes('<div id="root">'),
          `${label}: never serves the SPA shell`
        );
        assertBotPrerenderInvariant(label, response, body, 'error', {
          title,
          canonicalPath,
        });
      }

      // 2. Query 403 + partial scan -> uncertain, so 503 (not 404).
      {
        resetMatrixCaches();
        const otherDoc = route.makeDoc(`${baseSlug}-other`, `Other ${title}`);
        const partialSlug = `${baseSlug}-partial`;
        globalThis.fetch = makeMatrixFetch({
          targeted: () => jsonResponse({ error: { code: 403 } }, 403),
          direct: () => jsonResponse({ error: { code: 404 } }, 404),
          scanPage: (url: string) => {
            if (url.includes('pageToken=')) {
              return jsonResponse({ error: { code: 503 } }, 503);
            }
            return jsonResponse({ documents: [otherDoc], nextPageToken: 'page-2' });
          },
        });
        const response = await middleware(
          botRequest(`${route.pathPrefix}${partialSlug}`, ua)
        );
        const body = await response.text();
        const label = `${entityLabel} query-403-partial-scan`;
        assert(
          response.status === 503,
          `${label}: a degraded partial miss is 503, not a false 404`
        );
        assertEquals(
          response.headers.get('cache-control'),
          'no-store',
          `${label}: uses no-store`
        );
        assert(
          !body.includes('<div id="root">'),
          `${label}: never serves the SPA shell`
        );
        assertBotPrerenderInvariant(label, response, body, 'error', {
          title,
          canonicalPath,
        });
      }

      // 3. Complete, healthy empty scan -> real 404, no-store, noindex.
      {
        resetMatrixCaches();
        const emptySlug = `${baseSlug}-empty`;
        globalThis.fetch = makeMatrixFetch({
          targeted: () => jsonResponse([]),
          listQuery: () => jsonResponse([]),
          scanPage: () => jsonResponse({ documents: [] }),
          direct: () => jsonResponse({ error: { code: 404 } }, 404),
        });
        const response = await middleware(
          botRequest(`${route.pathPrefix}${emptySlug}`, ua)
        );
        const body = await response.text();
        const label = `${entityLabel} complete-empty-scan`;
        assert(response.status === 404, `${label}: responds 404`);
        assertEquals(
          response.headers.get('cache-control'),
          'no-store',
          `${label}: 404 uses no-store`
        );
        assertEquals(
          response.headers.get('x-robots-tag'),
          'noindex, follow',
          `${label}: 404 is noindex, follow`
        );
        assert(
          !body.includes(title),
          `${label}: 404 body has no entity content`
        );
        assertBotPrerenderInvariant(label, response, body, 'not-found', {
          title,
          canonicalPath,
        });
      }

      // 4. Healthy lookup -> 200 with entity H1 and self-canonical.
      {
        resetMatrixCaches();
        const healthySlug = `${baseSlug}-healthy`;
        const doc = route.makeDoc(healthySlug, title);
        globalThis.fetch = makeMatrixFetch({
          targeted: () => jsonResponse([{ document: doc }]),
          listQuery: () => jsonResponse([]),
          scanPage: () => jsonResponse({ documents: [doc] }),
          direct: () => jsonResponse(doc),
        });
        const response = await middleware(
          botRequest(`${route.pathPrefix}${healthySlug}`, ua)
        );
        const body = await response.text();
        const label = `${entityLabel} healthy`;
        assert(response.status === 200, `${label}: responds 200`);
        assertBotPrerenderInvariant(label, response, body, 'ok', {
          title,
          canonicalPath: `${route.pathPrefix}${healthySlug}`,
        });
      }

      // 5. Forced render exception -> 503, never the shell.
      {
        resetMatrixCaches();
        const errorSlug = `${baseSlug}-render-error`;
        const doc = route.makeDoc(errorSlug, title);
        globalThis.fetch = makeMatrixFetch({
          targeted: () => jsonResponse([{ document: doc }]),
          listQuery: () => jsonResponse([]),
          scanPage: () => jsonResponse({ documents: [doc] }),
          direct: () => jsonResponse(doc),
        });
        forceNextBotRenderError();
        const response = await middleware(
          botRequest(`${route.pathPrefix}${errorSlug}`, ua)
        );
        const body = await response.text();
        const label = `${entityLabel} render-exception`;
        assert(response.status === 503, `${label}: responds 503`);
        assertEquals(
          response.headers.get('cache-control'),
          'no-store',
          `${label}: uses no-store`
        );
        assert(
          !body.includes('<div id="root">'),
          `${label}: never serves the SPA shell`
        );
        assertBotPrerenderInvariant(label, response, body, 'error', {
          title,
          canonicalPath,
        });
      }

      // 6. An uncertain miss must not poison the negative cache: the next
      // healthy request for the same slug must still resolve.
      {
        resetMatrixCaches();
        const poisonSlug = `${baseSlug}-poison`;
        globalThis.fetch = makeMatrixFetch({
          targeted: () => jsonResponse({}, 503),
          listQuery: () => jsonResponse({}, 503),
          scanPage: () => jsonResponse({}, 503),
          direct: () => jsonResponse({}, 503),
        });
        const failed = await middleware(
          botRequest(`${route.pathPrefix}${poisonSlug}`, ua)
        );
        assert(failed.status === 503, `${entityLabel} no-poison: first read fails 503`);

        const doc = route.makeDoc(poisonSlug, title);
        globalThis.fetch = makeMatrixFetch({
          targeted: () => jsonResponse([{ document: doc }]),
          listQuery: () => jsonResponse([]),
          scanPage: () => jsonResponse({ documents: [doc] }),
          direct: () => jsonResponse(doc),
        });
        const recovered = await middleware(
          botRequest(`${route.pathPrefix}${poisonSlug}`, ua)
        );
        const recoveredBody = await recovered.text();
        const label = `${entityLabel} no-poisoned-negative-cache`;
        assert(
          recovered.status === 200,
          `${label}: a later healthy lookup still resolves (no poisoned negative cache)`
        );
        assertBotPrerenderInvariant(label, recovered, recoveredBody, 'ok', {
          title,
          canonicalPath: `${route.pathPrefix}${poisonSlug}`,
        });
      }

      // 7. Unpublished article -> 404 with no content leak. Films have no
      // publish gate, so this scenario is article-specific.
      if (route.collection === 'articles') {
        resetMatrixCaches();
        const draftSlug = `${baseSlug}-draft`;
        const draftTitle = `Draft leak ${uaLabel}`;
        const draftDoc = route.makeDoc(draftSlug, draftTitle);
        draftDoc.fields.status = { stringValue: 'draft' };
        globalThis.fetch = makeMatrixFetch({
          targeted: () => jsonResponse([{ document: draftDoc }]),
          listQuery: () => jsonResponse([]),
          scanPage: () => jsonResponse({ documents: [draftDoc] }),
          direct: () => jsonResponse(draftDoc),
        });
        const response = await middleware(
          botRequest(`${route.pathPrefix}${draftSlug}`, ua)
        );
        const body = await response.text();
        const label = `${entityLabel} unpublished`;
        assert(response.status === 404, `${label}: responds 404`);
        assertEquals(
          response.headers.get('cache-control'),
          'no-store',
          `${label}: 404 uses no-store`
        );
        assert(
          !body.includes(draftTitle) &&
            !body.includes('Resilience test excerpt.') &&
            !body.includes('Resilience test article body.'),
          `${label}: no draft title, excerpt or body leaks`
        );
        assertBotPrerenderInvariant(label, response, body, 'not-found', {
          title,
          canonicalPath,
        });
      }
    }
  }

  globalThis.fetch = realFetch;
}


async function runConcurrentScanTests(): Promise<void> {
  console.log('\n--- Single concurrent scan ---\n');

  clearEntityResilienceCaches();

  let listCalls = 0;
  let releaseScan: () => void = () => {};
  const scanGate = new Promise<void>(resolve => {
    releaseScan = resolve;
  });

  globalThis.fetch = (async (input: any) => {
    const url = String(input);
    if (url.includes(':runQuery')) {
      return jsonResponse([]);
    }
    if (/\/documents\/films\?/.test(url)) {
      listCalls++;
      await scanGate;
      return jsonResponse({ documents: [] });
    }
    if (/\/documents\/films\/[^?]+/.test(url)) {
      return jsonResponse({ error: { code: 404 } }, 404);
    }
    return jsonResponse({});
  }) as typeof fetch;

  const first = fetchEntityDataResult('films', 'scan-one');
  const second = fetchEntityDataResult('films', 'scan-two');

  await new Promise(resolve => setTimeout(resolve, 20));
  releaseScan();

  const results = await Promise.all([first, second]);
  assert(
    results.every(result => result.status === 'not-found'),
    'concurrent scans: both callers receive a completed result'
  );
  assertEquals(listCalls, 1, 'concurrent scans: only one collection scan runs per isolate');

  globalThis.fetch = realFetch;
}

async function runLargeFilmCollectionScanTests(): Promise<void> {
  console.log('\n--- Large film collection (runQuery offset pagination) ---\n');

  const targetSlug = 'missing-from-large-film-collection';
  const PAGE_SIZE = 300;

  const pageResults = (offset: number, count: number) =>
    Array.from({ length: count }, (_, index) =>
      ({ document: filmDoc(`filler-${offset + index}`, `Filler ${offset + index}`) })
    );

  const makeLargeScanFetch = (
    pageAtOffset: (offset: number) => Response
  ): typeof fetch =>
    makeMatrixFetch({
      targeted: () => jsonResponse([]),
      direct: () => jsonResponse({ error: { code: 404 } }, 404),
      // Force Strategy B: the GET collection scan fails on its first page.
      scanPage: () => jsonResponse({ error: { code: 503 } }, 503),
      listQuery: (sq: any) => pageAtOffset(Number(sq?.offset) || 0),
    });

  // 1. More than one page of films, then a short page: the scan is complete,
  // so the miss is a real 404.
  {
    resetMatrixCaches();
    globalThis.fetch = makeLargeScanFetch(offset => {
      if (offset === 0) return jsonResponse(pageResults(0, PAGE_SIZE));
      if (offset === PAGE_SIZE) return jsonResponse(pageResults(PAGE_SIZE, 25));
      return jsonResponse([]);
    });
    const response = await middleware(botRequest(`/film/${targetSlug}`, GOOGLEBOT));
    const body = await response.text();
    assert(
      response.status === 404,
      'large film collection: complete paginated miss responds 404'
    );
    assertEquals(
      response.headers.get('cache-control'),
      'no-store',
      'large film collection: complete-miss 404 uses no-store'
    );
    assertEquals(
      response.headers.get('x-robots-tag'),
      'noindex, follow',
      'large film collection: complete-miss 404 is noindex, follow'
    );
    assertEquals(
      response.headers.get('x-sotoy-prerender'),
      'not-found',
      'large film collection: complete-miss 404 is marked not-found'
    );
    assert(
      !body.includes('Tenet') && !body.includes('Filler 0'),
      'large film collection: complete-miss 404 does not leak collection content'
    );
  }

  // 2. A later page fails: the scan is incomplete, so the same miss must be an
  // uncertain 503 instead of a false 404.
  {
    resetMatrixCaches();
    globalThis.fetch = makeLargeScanFetch(offset => {
      if (offset === 0) return jsonResponse(pageResults(0, PAGE_SIZE));
      return jsonResponse({ error: { code: 503 } }, 503);
    });
    const response = await middleware(botRequest(`/film/${targetSlug}`, GOOGLEBOT));
    const body = await response.text();
    assert(
      response.status === 503,
      'large film collection: a failed later page returns 503'
    );
    assertEquals(
      response.headers.get('cache-control'),
      'no-store',
      'large film collection: page-failure 503 uses no-store'
    );
    assertEquals(
      response.headers.get('retry-after'),
      '120',
      'large film collection: page-failure 503 asks crawlers to retry'
    );
    assertEquals(
      response.headers.get('x-sotoy-prerender'),
      'error',
      'large film collection: page-failure 503 is marked error'
    );
    assert(
      !body.includes('<div id="root">'),
      'large film collection: page-failure 503 never serves the SPA shell'
    );
  }

  // 3. Every page is full up to the bounded cap: the scan is incomplete, so it
  // must not be treated as a confirmed miss.
  {
    resetMatrixCaches();
    globalThis.fetch = makeLargeScanFetch(offset =>
      jsonResponse(pageResults(offset, PAGE_SIZE))
    );
    const response = await middleware(botRequest(`/film/${targetSlug}`, GOOGLEBOT));
    const body = await response.text();
    assert(
      response.status === 503,
      'large film collection: hitting the page cap returns 503'
    );
    assertEquals(
      response.headers.get('cache-control'),
      'no-store',
      'large film collection: cap-hit 503 uses no-store'
    );
    assertEquals(
      response.headers.get('x-sotoy-prerender'),
      'error',
      'large film collection: cap-hit 503 is marked error'
    );
    assert(
      !body.includes('<div id="root">'),
      'large film collection: cap-hit 503 never serves the SPA shell'
    );
  }

  // 4. A real film that lives on a later page still resolves: pagination must
  // not turn existing entities into misses.
  {
    resetMatrixCaches();
    const foundSlug = 'tenet';
    const foundPage = pageResults(PAGE_SIZE, 25);
    foundPage[0] = {
      document: filmDoc(foundSlug, 'Tenet', { year: { integerValue: '2020' } }),
    };
    globalThis.fetch = makeLargeScanFetch(offset => {
      if (offset === 0) return jsonResponse(pageResults(0, PAGE_SIZE));
      if (offset === PAGE_SIZE) return jsonResponse(foundPage);
      return jsonResponse([]);
    });
    const response = await middleware(botRequest(`/film/${foundSlug}`, GOOGLEBOT));
    const body = await response.text();
    assert(
      response.status === 200,
      'large film collection: a film on a later page still responds 200'
    );
    assertEquals(
      response.headers.get('x-sotoy-prerender'),
      'ok',
      'large film collection: the later-page film is marked ok'
    );
    assert(
      body.includes('<h1>') && body.includes('Tenet'),
      'large film collection: the later-page film renders its title'
    );
  }

  globalThis.fetch = realFetch;
}

async function main(): Promise<void> {
  try {
    await runSitemapTests();
    await runMiddlewareTransientTests();
    await runMissingSlugTests();
    await runLookupOrderTests();
    await runDirectGetStatusTests();
    await runStaleIfErrorTests();
    await runStaleAgeLimitTests();
    await runStaleNoRenewalTests();
    await runConcurrentScanTests();
    await runBotFailClosedMatrixTests();
    await runLargeFilmCollectionScanTests();
  } finally {
    console.warn = realWarn;
    Date.now = realDateNow;
    globalThis.fetch = realFetch;
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

main().catch(error => {
  console.error('Test runner crashed:', error);
  process.exit(1);
});
