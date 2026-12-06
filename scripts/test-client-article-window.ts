/**
 * Guards the client-wide article window.
 *
 * Usage:
 *   npm run test:client-article-window
 */

import { readFileSync } from 'node:fs';
import { CLIENT_ARTICLE_WINDOW } from '../src/utils/articleWindow.js';
import { normalizeRestArticle } from '../src/utils/firestoreRestClient.js';
import {
  ARTICLE_BODY_ROUTE_PREFIXES,
  routeNeedsFullArticleBodies,
} from '../src/utils/articleLoadMode.js';
import { articleMatchesSearch } from '../src/utils/articleSearchMatch.js';
import {
  getRestFallbackTargets,
  mergeArticleCollections,
} from '../src/hooks/useRestDataFallback.js';

let passed = 0;
let failed = 0;

function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed++;
    console.log(`✓ ${name}`);
  } else {
    failed++;
    console.error(`✗ ${name}${detail ? ` — ${detail}` : ''}`);
  }
}

const baseTime = Date.UTC(2026, 0, 1);

function articleDoc(index: number, featured = false): Record<string, any> {
  return {
    id: `article-${index + 1}`,
    title: `Article ${index + 1}`,
    slug: `article-${index + 1}`,
    excerpt: 'Ringkasan artikel untuk pengujian jendela artikel.',
    coverImage: 'https://images.example.com/cover.jpg',
    category: 'movies',
    subCategory: 'news',
    status: 'published',
    featured,
    authorId: 'author-1',
    author: {
      id: 'author-1',
      name: 'Author Satu',
      avatar: 'https://images.example.com/avatar.jpg',
      role: 'penulis_sotoy',
    },
    publishedAt: new Date(baseTime - index * 86_400_000).toISOString(),
    publishedAtTimestamp: new Date(baseTime - index * 86_400_000).toISOString(),
    readTime: '5 menit',
    views: 100,
    likes: 10,
    commentsCount: 2,
    tags: ['film', 'review'],
  };
}

function testSharedConstant(): void {
  check(
    'CLIENT_ARTICLE_WINDOW is 200',
    CLIENT_ARTICLE_WINDOW === 200,
    String(CLIENT_ARTICLE_WINDOW)
  );

  const appSource = readFileSync(
    new URL('../src/context/AppContext.tsx', import.meta.url),
    'utf8'
  );
  const restSource = readFileSync(
    new URL('../src/utils/firestoreRestClient.ts', import.meta.url),
    'utf8'
  );

  check(
    'AppContext imports the shared window constant',
    appSource.includes("from '../utils/articleWindow'")
  );
  check(
    'SDK query uses the shared window constant',
    /limit\(CLIENT_ARTICLE_WINDOW\)/.test(appSource)
  );
  check(
    'REST client imports the shared window constant',
    restSource.includes("from './articleWindow'")
  );
  check(
    'REST MAX_REST_ARTICLES is the shared window constant',
    /const MAX_REST_ARTICLES = CLIENT_ARTICLE_WINDOW;/.test(restSource)
  );
  check(
    'REST query limit uses MAX_REST_ARTICLES',
    /limit: MAX_REST_ARTICLES/.test(restSource)
  );
  check(
    'normalizeRestArticle caps with MAX_REST_ARTICLES',
    /slice\(0, MAX_REST_ARTICLES\)/.test(restSource)
  );
}

function testWindowSize(): void {
  const docs116 = Array.from({ length: 116 }, (_, index) => articleDoc(index));
  const kept116 = normalizeRestArticle(docs116) as any[];
  check(
    'all 116 published articles are kept (not truncated at 50 or 70)',
    kept116.length === 116,
    `kept=${kept116.length}`
  );
  check(
    'the 116-article window stays newest-first',
    kept116[0]?.id === 'article-1' && kept116[115]?.id === 'article-116'
  );

  const docs250 = Array.from({ length: 250 }, (_, index) =>
    articleDoc(index, index >= CLIENT_ARTICLE_WINDOW)
  );
  const kept250 = normalizeRestArticle(docs250) as any[];
  check(
    'the main window is 200 articles plus older featured extras',
    kept250.length === 250 &&
      kept250.slice(0, CLIENT_ARTICLE_WINDOW).every(article => !article.featured) &&
      kept250.slice(CLIENT_ARTICLE_WINDOW).every(article => article.featured),
    `kept=${kept250.length}`
  );
  check(
    'featured extras are deduplicated',
    new Set(kept250.map(article => article.id)).size === kept250.length
  );
}

function testHydration(): void {
  check(
    'a hydrated 50-item payload still requests the full window',
    getRestFallbackTargets({ filmsCount: 12, articlesCount: 50 }).includes('articles')
  );
  check(
    'a full 200-item payload does not request another article read',
    !getRestFallbackTargets({
      filmsCount: 12,
      articlesCount: CLIENT_ARTICLE_WINDOW,
    }).includes('articles')
  );

  const hydrated50 = normalizeRestArticle(
    Array.from({ length: 50 }, (_, index) => articleDoc(index))
  ) as any[];
  const fetched116 = normalizeRestArticle(
    Array.from({ length: 116 }, (_, index) => articleDoc(index))
  ) as any[];
  const merged = mergeArticleCollections(hydrated50, fetched116);

  check(
    'hydration merges 50 cached items with the 116-item fetch',
    merged.length === 116,
    `merged=${merged.length}`
  );
  check(
    'hydration merge has no duplicate ids',
    new Set(merged.map(article => article.id)).size === merged.length
  );
  check(
    'hydration merge remains newest-first',
    merged[0]?.id === 'article-1' && merged[115]?.id === 'article-116'
  );
}

function testSearchUsesLightArticles(): void {
  check(
    '/search no longer requests full article bodies',
    routeNeedsFullArticleBodies('/search') === false
  );
  check(
    '/search is absent from the full-body route prefixes',
    !(ARTICLE_BODY_ROUTE_PREFIXES as ReadonlyArray<string>).includes('/search')
  );

  for (const route of [
    '/admin',
    '/cms',
    '/workspace',
    '/writer',
    '/penulis',
    '/tulis-artikel',
    '/write-article',
  ]) {
    check(
      `${route} still requests full article bodies`,
      routeNeedsFullArticleBodies(route) === true
    );
  }
  check(
    'article detail stays on the light path',
    routeNeedsFullArticleBodies('/artikel/contoh-slug') === false
  );

  const appSource = readFileSync(
    new URL('../src/context/AppContext.tsx', import.meta.url),
    'utf8'
  );
  check(
    'AppContext gates the SDK refresh on routeNeedsFullArticleBodies',
    /if \(needsFullArticleBodies\) \{\s*refreshArticles\(\);/.test(appSource)
  );
  check(
    'AppContext sends /search through the light REST mode',
    /articlesMode: needsFullArticleBodies \? 'full' : 'light'/.test(appSource)
  );

  const light = normalizeRestArticle(
    Array.from({ length: 250 }, (_, index) => articleDoc(index))
  ) as any[];
  check(
    '/search ends with at most the light article window',
    light.length === CLIENT_ARTICLE_WINDOW,
    `length=${light.length}`
  );
  check(
    'light /search articles carry no body content',
    light.every(article => article.content === '')
  );

  const sample = light[0];
  check(
    'search still matches title with an empty content body',
    articleMatchesSearch(sample, 'article 1') === true
  );
  check(
    'search still matches excerpt',
    articleMatchesSearch(sample, 'ringkasan artikel') === true
  );
  check(
    'search still matches category and sub-category',
    articleMatchesSearch(sample, 'movies') === true &&
      articleMatchesSearch(sample, 'news') === true
  );
  check(
    'search still matches tags',
    articleMatchesSearch(sample, 'review') === true
  );
  check(
    'search still matches author name',
    articleMatchesSearch(sample, 'author satu') === true
  );
  check(
    'an empty content body cannot create a false match',
    articleMatchesSearch(sample, 'kata-yang-hanya-ada-di-body') === false
  );
  check(
    'missing/undefined article fields do not crash matching',
    articleMatchesSearch({ title: 'Judul' }, 'judul') === true &&
      articleMatchesSearch({}, 'apa-saja') === false
  );
}

console.log('\n============================================================');
console.log('🧪 Sotoy Film - Client Article Window Test Suite');
console.log('============================================================\n');

testSharedConstant();
testWindowSize();
testHydration();
testSearchUsesLightArticles();

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
