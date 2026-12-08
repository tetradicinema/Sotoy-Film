/**
 * Guards the phase-1 article JSON-LD type mapping.
 *
 * Usage:
 *   npm run test:article-schema
 */

import type { Article } from '../src/types/index.js';
import {
  createArticleSchemaFromArticle,
  PUBLISHER_LOGO_HEIGHT,
  PUBLISHER_LOGO_URL,
  PUBLISHER_LOGO_WIDTH,
} from '../src/utils/schemaHelpers.js';
import {
  resolveArticleSchemaType,
  DEFAULT_BASE_URL,
} from '../src/utils/seoMetadata.js';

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

const NEWS_SUBCATEGORIES = ['news', 'gear-news'];
const ARTICLE_SUBCATEGORIES = [
  'lists',
  'reviews',
  'gear-reviews',
  'producing',
  'directing',
  'cinematography',
  'lighting',
  'post-production',
  'unknown-value',
];

function makeArticle(overrides: Partial<Article> = {}): Article {
  return {
    id: 'article-1',
    title: 'Judul Artikel Uji',
    slug: 'judul-artikel-uji',
    excerpt: 'Ringkasan <b>artikel</b> untuk pengujian schema.',
    content: 'Isi artikel yang cukup panjang untuk pengujian schema.',
    coverImage: '/cover-depan.jpg',
    category: 'movies',
    subCategory: 'news',
    authorId: 'author-1',
    author: {
      id: 'author-1',
      name: 'Raka Pratama',
      avatar: '/raka.jpg',
      role: 'penulis_sotoy' as Article['author']['role'],
    },
    publishedAt: '2026-10-20T09:30:00.000Z',
    readTime: '5 menit',
    views: 0,
    likes: 0,
    commentsCount: 0,
    tags: ['dune', 'review'],
    ...overrides,
  };
}

// 1. Classifier mapping
for (const subCategory of NEWS_SUBCATEGORIES) {
  check(
    `subCategory "${subCategory}" resolves to NewsArticle`,
    resolveArticleSchemaType({ subCategory }) === 'NewsArticle'
  );
}
for (const subCategory of ARTICLE_SUBCATEGORIES) {
  check(
    `subCategory "${subCategory}" resolves to Article`,
    resolveArticleSchemaType({ subCategory }) === 'Article'
  );
}
check(
  'missing subCategory resolves to Article',
  resolveArticleSchemaType({}) === 'Article' &&
    resolveArticleSchemaType(null) === 'Article' &&
    resolveArticleSchemaType(undefined) === 'Article'
);
check(
  'classifier normalizes case and whitespace',
  resolveArticleSchemaType({ subCategory: '  NEWS ' }) === 'NewsArticle' &&
    resolveArticleSchemaType({ subCategory: ' Gear-News ' }) === 'NewsArticle'
);
check(
  'classifier never returns Review',
  [...NEWS_SUBCATEGORIES, ...ARTICLE_SUBCATEGORIES].every(
    subCategory => resolveArticleSchemaType({ subCategory }) !== ('Review' as any)
  )
);

// 2. Adapter uses the classifier for @type
for (const subCategory of NEWS_SUBCATEGORIES) {
  const schema = createArticleSchemaFromArticle(makeArticle({ subCategory: subCategory as any }));
  check(
    `createArticleSchemaFromArticle "${subCategory}" emits NewsArticle`,
    schema['@type'] === 'NewsArticle'
  );
}
for (const subCategory of ARTICLE_SUBCATEGORIES) {
  const schema = createArticleSchemaFromArticle(makeArticle({ subCategory: subCategory as any }));
  check(
    `createArticleSchemaFromArticle "${subCategory}" emits Article`,
    schema['@type'] === 'Article'
  );
}

// 3. Required fields and shared shape
const schema = createArticleSchemaFromArticle(makeArticle(), {
  currentUrl: 'https://www.sotoyfilm.my.id/artikel/judul-artikel-uji',
  authorName: 'Raka Pratama',
});
const json = JSON.stringify(schema);

check('schema has headline', typeof schema.headline === 'string' && schema.headline.length > 0);
check(
  'schema image is absolute',
  typeof schema.image === 'string' &&
    schema.image === `${DEFAULT_BASE_URL}/cover-depan.jpg`
);
check(
  'schema has stored datePublished',
  schema.datePublished === '2026-10-20T09:30:00.000Z'
);
check(
  'schema dateModified falls back to datePublished',
  schema.dateModified === schema.datePublished
);
check(
  'schema author name/url are the real byline',
  schema.author.name === 'Raka Pratama' &&
    schema.author.url === `${DEFAULT_BASE_URL}/user/author-1`
);
check(
  'schema author image is absolute',
  schema.author.image === `${DEFAULT_BASE_URL}/raka.jpg`
);
check(
  'schema publisher logo keeps 512x512',
  schema.publisher.logo.url === PUBLISHER_LOGO_URL &&
    schema.publisher.logo.width === PUBLISHER_LOGO_WIDTH &&
    schema.publisher.logo.height === PUBLISHER_LOGO_HEIGHT &&
    PUBLISHER_LOGO_WIDTH === 512 &&
    PUBLISHER_LOGO_HEIGHT === 512
);
check('schema articleSection is the category', schema.articleSection === 'movies');
check('schema keywords use the comma format', schema.keywords === 'dune, review');
check('schema inLanguage is id', schema.inLanguage === 'id');
check(
  'schema description strips HTML and caps at 250 characters',
  !schema.description.includes('<') && schema.description.length <= 250
);
check(
  'schema headline is capped at 110 characters',
  createArticleSchemaFromArticle(makeArticle({ title: 'X'.repeat(200) })).headline.length === 110
);
check(
  'schema falls back to Movies when category is missing',
  createArticleSchemaFromArticle(makeArticle({ category: undefined as any })).articleSection ===
    'Movies'
);
check(
  'schema never contains Review, aggregateRating or itemReviewed',
  !json.includes('"Review"') &&
    !json.includes('aggregateRating') &&
    !json.includes('itemReviewed')
);

console.log(`\n📊 Summary: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
