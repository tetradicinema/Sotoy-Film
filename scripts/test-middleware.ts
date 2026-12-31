/**
 * Automated Mock Test Suite for Vercel Middleware (middleware.ts - Node.js Runtime)
 * 
 * Simulates various User-Agent headers (bots vs human visitors) and route requests
 * to validate that:
 * 1. Bots on /film/:slug and /artikel/:slug receive pre-rendered HTML with injected meta tags.
 * 2. Real humans pass through untouched with next() (zero latency penalty).
 * 3. Non-matching routes pass through directly.
 * 4. Missing/error documents fail gracefully without throwing a 500 error.
 * 
 * Usage:
 *   npx tsx scripts/test-middleware.ts
 */

import middleware, { isBotUserAgent, config } from '../middleware.js';
import {
  STATIC_ROUTE_METADATA_CONFIG,
  TWITTER_CREATOR,
  buildArticleMetadata,
  buildBuzzMetadata,
  buildFilmMetadata,
  buildUserMetadata,
  resolveOgImageDimensions,
} from '../src/utils/seoMetadata.js';
import { clearSeoListsCache } from '../src/lib/edge/firestoreRest.js';
import {
  clearEntityResilienceCaches,
  fetchEntityDataResult,
} from '../src/lib/edge/firestoreRest.js';
import {
  createArticleSchemaFromArticle,
  generateOrganizationSchema,
  generateWebSiteSchema,
} from '../src/utils/schemaHelpers.js';
import { normalizeSlugInput, sanitizeSlugTyping } from '../src/utils/slugify.js';
import { resolveAggregateRating } from '../src/utils/aggregateRating.js';
import type { Article } from '../src/types/index.js';
import { injectMetaTags, buildArticleBodyHtml, escapeHtml, injectSeoLists } from '../src/lib/edge/metaInjection.js';
import { SEO_LIST_FILM_TRIM } from '../src/lib/edge/seoListFilms.js';
import {
  SITE_FOOTER_LINKS,
  SITE_NAV_LINKS,
} from '../src/lib/edge/siteChrome.js';
import { readFileSync } from 'node:fs';
import {
  BUSINESS_COLLABORATION_FORMATS,
  BUSINESS_POLICY_SECTION,
  EDITORIAL_GUIDELINES_CONTENT,
} from '../src/content/aboutPages.js';
import {
  CRITIC_CRITERIA_CONTENT,
  CRITIC_SUBMISSION_AGREEMENT,
  CRITIC_SUBMISSION_CONTENT,
  CRITIC_SUBMISSION_FORM_LABELS,
  CRITIC_SUBMISSION_SUBMIT_LABEL,
} from '../src/content/criticPages.js';
import {
  CATEGORY_CONTENT,
  CATEGORY_SLUGS,
} from '../src/content/categoryPages.js';

/** Letterboxd-style fixture: ogImage and coverImage point at the same URL. */
const LETTERBOXD_IMAGE =
  'https://a.ltrbxd.com/resized/film-poster/5/1/6/9/1/51691-the-grand-budapest-hotel-0-1000-0-1500-crop.jpg';

// Setup Mock Fetch for Standalone, Deterministic Test Execution (Bypasses Google API Free Quota Limitations)
const originalFetch = globalThis.fetch;

// The middleware reads the TMDB key lazily on every request. TMDB itself is
// mocked below, so a dummy key is enough for the success paths.
process.env.TMDB_API_KEY = 'test-tmdb-key';

/** Counts per-document GETs so the first read can return meta fields only. */
const docFetchCounts: Record<string, number> = {};
/** Lets tests force a list REST failure for one or both collections. */
const listFetchFailure = { films: false, articles: false };
/**
 * Lets category tests supply a controlled published-article set. `null` keeps
 * the shared fixture list; the override is reset after each category block.
 */
const articleListOverride: { documents: any[] | null } = { documents: null };
/** Lets tests supply a large film list without changing the shared fixtures. */
const filmListOverride: { documents: any[] | null } = { documents: null };
/** Lets tests force a TMDB failure mode for the person and franchise routes. */
const tmdbMock: {
  person: 'ok' | 'not-found' | 'timeout';
  popular: 'ok' | 'not-found' | 'timeout';
  collection: 'ok' | 'not-found' | 'timeout';
} = {
  person: 'ok',
  popular: 'ok',
  collection: 'ok',
};

/** Deterministic TMDB person payloads used by the /person route tests. */
function tmdbPersonFixture(id: number): Record<string, any> {
  if (id === 287) {
    return {
      id: 287,
      name: 'Brad Pitt',
      adult: false,
      biography:
        'William Bradley Pitt is an American actor and film producer. He has received multiple awards, including an Academy Award.',
      known_for_department: 'Acting',
      profile_path: '/brad-pitt.jpg',
      birthday: '1963-12-18',
      deathday: '',
      place_of_birth: 'Shawnee, Oklahoma, USA',
      combined_credits: {
        cast: [
          {
            id: 550,
            media_type: 'movie',
            title: 'Fight Club',
            release_date: '1999-10-15',
            vote_count: 28000,
            adult: false,
          },
          {
            id: 680,
            media_type: 'movie',
            title: 'Pulp Fiction',
            release_date: '1994-09-10',
            vote_count: 26000,
            adult: false,
          },
          {
            id: 16869,
            media_type: 'movie',
            title: 'Inglourious Basterds',
            release_date: '2009-08-19',
            vote_count: 21000,
            adult: false,
          },
          {
            id: 4242,
            media_type: 'movie',
            title: 'Adult Credit',
            release_date: '2001-01-01',
            vote_count: 99000,
            adult: true,
          },
        ],
        crew: [
          {
            id: 123,
            media_type: 'movie',
            title: 'The Departed',
            release_date: '2006-10-05',
            vote_count: 15000,
            adult: false,
          },
        ],
      },
    };
  }

  if (id === 55555) {
    return {
      id: 55555,
      name: 'Adult Person',
      adult: true,
      biography: 'This profile must never be indexed.',
      known_for_department: 'Acting',
      profile_path: null,
      birthday: '',
      deathday: '',
      place_of_birth: '',
      combined_credits: { cast: [], crew: [] },
    };
  }

  // Script-breaking text with no profile image: the JSON-LD must stay valid
  // and must omit `image` (PersonPage.tsx parity).
  if (id === 31337) {
    return {
      id: 31337,
      name: '</script><b>x</b>',
      adult: false,
      biography: 'Bio </script><b>x</b> end',
      known_for_department: 'Acting',
      profile_path: null,
      birthday: '',
      deathday: '',
      place_of_birth: '',
      combined_credits: { cast: [], crew: [] },
    };
  }

  return {
    id,
    name: `Person ${id}`,
    adult: false,
    biography: '',
    known_for_department: 'Acting',
    profile_path: null,
    birthday: '',
    deathday: '',
    place_of_birth: '',
    combined_credits: { cast: [], crew: [] },
  };
}

/** Deterministic TMDB collection payloads used by the /franchise route tests. */
function tmdbCollectionFixture(id: number): Record<string, any> {
  if (id === 119) {
    return {
      id: 119,
      name: 'The Lord of the Rings Collection',
      parts: [
        {
          id: 122,
          title: 'The Lord of the Rings: The Fellowship of the Ring',
          release_date: '2001-12-19',
          adult: false,
        },
        {
          id: 121,
          title: 'The Lord of the Rings: The Two Towers',
          release_date: '2002-12-18',
          adult: false,
        },
        {
          id: 120,
          title: 'The Lord of the Rings: The Return of the King',
          release_date: '2003-12-01',
          adult: false,
        },
        // Must be dropped from the body and never count as a usable part.
        {
          id: 44444,
          title: 'Adult Part',
          release_date: '2004-01-01',
          adult: true,
        },
      ],
    };
  }

  // Every part is adult: zero usable parts must null out the franchise.
  if (id === 22222) {
    return {
      id: 22222,
      name: 'Adult Collection',
      parts: [
        {
          id: 1,
          title: 'Adult Film',
          release_date: '2020-01-01',
          adult: true,
        },
      ],
    };
  }

  if (id === 33333) {
    return {
      id: 33333,
      name: 'Empty Collection',
      parts: [],
    };
  }

  // Script-breaking text must be escaped in the crawler body.
  if (id === 31337) {
    return {
      id: 31337,
      name: '</script><b>x</b> Collection',
      parts: [
        {
          id: 1,
          title: 'Title </script><b>x</b>',
          release_date: '2020-01-01',
          adult: false,
        },
      ],
    };
  }

  return {
    id,
    name: `Collection ${id}`,
    parts: [
      {
        id: 1,
        title: `Part One of Collection ${id}`,
        release_date: '2020-01-01',
        adult: false,
      },
    ],
  };
}

const RATING_GUARD_DOC_PREFIX =
  'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/films';

function ratingGuardFilmDoc(
  slug: string,
  title: string,
  skorSotoy: number,
  totalVotes: number,
  legacy = false,
  criticsSkorSotoy?: number,
  criticVotes?: number
): Record<string, any> {
  const fields: Record<string, any> = {
    title: { stringValue: title },
    slug: { stringValue: slug },
    year: { integerValue: '2026' },
    synopsis: { stringValue: `${title} synopsis.` },
    skorSotoy: { doubleValue: skorSotoy },
    totalVotes: { integerValue: String(totalVotes) },
  };
  if (!legacy) fields.scoreScale = { integerValue: '10' };
  if (criticsSkorSotoy !== undefined) {
    fields.criticsSkorSotoy = { doubleValue: criticsSkorSotoy };
  }
  if (criticVotes !== undefined) {
    fields.criticVotes = { integerValue: String(criticVotes) };
  }
  return { name: `${RATING_GUARD_DOC_PREFIX}/${slug}`, fields };
}

const mockFetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const urlStr = url.toString();

  // 0a. Mock the TMDB API used by the bot-only person and franchise routes
  if (urlStr.startsWith('https://api.themoviedb.org/3/')) {
    const base = urlStr.split('?')[0];
    const isPopularList = /\/person\/popular$/.test(base);
    const isCollection = /\/collection\/\d+$/.test(base);
    const mode = isCollection
      ? tmdbMock.collection
      : isPopularList
        ? tmdbMock.popular
        : tmdbMock.person;

    if (mode === 'timeout') {
      // Never settles on its own; fetchWithTimeout aborts it after 2000 ms.
      const signal = init?.signal;
      return await new Promise<Response>((_resolve, reject) => {
        const abort = () => reject(new Error('The operation was aborted'));
        if (!signal) return;
        if (signal.aborted) {
          abort();
          return;
        }
        signal.addEventListener('abort', abort);
      });
    }

    if (mode === 'not-found') {
      return new Response(
        JSON.stringify({ status_code: 34, status_message: 'The resource you requested could not be found.' }),
        { status: 404, headers: { 'content-type': 'application/json' } }
      );
    }

    if (isPopularList) {
      return new Response(
        JSON.stringify({
          page: 1,
          results: [
            {
              id: 287,
              name: 'Brad Pitt',
              known_for_department: 'Acting',
              profile_path: '/brad-pitt.jpg',
              adult: false,
            },
            {
              id: 1245,
              name: 'Scarlett Johansson',
              known_for_department: 'Acting',
              profile_path: '/scarlett-johansson.jpg',
              adult: false,
            },
            {
              id: 500,
              name: 'Tom Cruise',
              known_for_department: 'Acting',
              profile_path: null,
              adult: false,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    const personIdMatch = /\/person\/(\d+)$/.exec(base);
    if (personIdMatch) {
      return new Response(JSON.stringify(tmdbPersonFixture(Number(personIdMatch[1]))), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    const collectionIdMatch = /\/collection\/(\d+)$/.exec(base);
    if (collectionIdMatch) {
      return new Response(JSON.stringify(tmdbCollectionFixture(Number(collectionIdMatch[1]))), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({}), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  // 0. Simulated list REST failures (collection queries only, not doc GETs)
  if (listFetchFailure.films && /\/documents\/films\?/.test(urlStr)) {
    return new Response(JSON.stringify({ error: { code: 503, message: 'Unavailable' } }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }
  if (listFetchFailure.articles && /\/documents\/articles\?/.test(urlStr)) {
    return new Response(JSON.stringify({ error: { code: 503, message: 'Unavailable' } }), {
      status: 503,
      headers: { 'content-type': 'application/json' },
    });
  }

  // 0b. One projected runQuery for public author profiles. The entity lookups
  // also use runQuery, but only this branch filters on authorId.
  let authorQueryBody: any = null;
  if (urlStr.includes('/documents:runQuery') && init?.body) {
    try {
      authorQueryBody = JSON.parse(String(init.body));
    } catch {
      authorQueryBody = null;
    }
  }
  if (
    authorQueryBody?.structuredQuery?.from?.[0]?.collectionId === 'articles' &&
    /authorId/.test(JSON.stringify(authorQueryBody.structuredQuery.where || ''))
  ) {
    const whereText = JSON.stringify(authorQueryBody.structuredQuery.where);
    const authorDocs =
      /"stringValue":"author-1"/.test(whereText)
        ? [
            {
              name: 'projects/test/databases/(default)/documents/articles/published-article',
              fields: {
                id: { stringValue: 'published-article' },
                slug: { stringValue: 'published-article' },
                title: { stringValue: 'Published Article Title' },
                status: { stringValue: 'published' },
                publishedAtTimestamp: { stringValue: '2026-10-20T09:30:00.000Z' },
              },
            },
            {
              name: 'projects/test/databases/(default)/documents/articles/author-1-second',
              fields: {
                id: { stringValue: 'author-1-second' },
                slug: { stringValue: 'author-1-second' },
                title: { stringValue: 'Second Author Article' },
                status: { stringValue: 'published' },
                publishedAtTimestamp: { stringValue: '2026-11-02T09:30:00.000Z' },
              },
            },
          ]
        : [];
    return new Response(JSON.stringify(authorDocs.map(document => ({ document }))), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  // 0c. Entity lookups use runQuery with a `slug` filter and limit 1. The
  // per-document fixtures below are served by the follow-up direct GET, so a
  // clean empty array here models a real miss (instead of the legacy fallback
  // object, which the middleware now correctly treats as degraded).
  if (
    authorQueryBody?.structuredQuery?.where &&
    /slug/.test(JSON.stringify(authorQueryBody.structuredQuery.where))
  ) {
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  // 1. Mock index.html subrequest
  if (urlStr.includes('/index.html')) {
    return new Response(`<!doctype html><html><head><title>Sotoy Film</title></head><body><div id="root"></div></body></html>`, {
      status: 200,
      headers: { 'content-type': 'text/html' }
    });
  }

  // 2a. Mock user documents. Private fields are present in the response on
  // purpose: the middleware must drop them via its explicit allowlist.
  const userDocMatch = /\/documents\/users\/([^/?]+)/.exec(urlStr);
  if (userDocMatch) {
    const userId = decodeURIComponent(userDocMatch[1]);
    const users: Record<string, any> = {
      'author-1': {
        name: 'projects/test/databases/(default)/documents/users/author-1',
        fields: {
          name: { stringValue: 'Raka Pratama' },
          bio: { stringValue: 'Penulis sinema dan budaya populer.' },
          avatar: { stringValue: '/raka.jpg' },
          email: { stringValue: 'private-author@example.com' },
          phone: { stringValue: '+62-812-3456-7890' },
          handle: { stringValue: '@raka-privat' },
          role: { stringValue: 'admin' },
          uid: { stringValue: 'auth-uid-abc' },
        },
      },
      'author-empty': {
        name: 'projects/test/databases/(default)/documents/users/author-empty',
        fields: {
          name: { stringValue: 'Tanpa Artikel' },
          bio: { stringValue: 'Belum pernah menulis artikel.' },
          avatar: { stringValue: '/kosong.jpg' },
          email: { stringValue: 'empty-author@example.com' },
          role: { stringValue: 'admin' },
        },
      },
    };
    const doc = users[userId];
    if (!doc) {
      return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response(JSON.stringify(doc), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  }

  // 2. Mock Firestore REST API individual document lookups
  if (urlStr.includes('/documents/films/breaking-bad')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/films/breaking-bad',
      fields: {
        title: { stringValue: 'Breaking Bad' },
        year: { integerValue: '2008' },
        synopsis: { stringValue: 'A high school chemistry teacher diagnosed with inoperable lung cancer turns to manufacturing and selling methamphetamine.' },
        poster: { stringValue: '/breaking-bad-poster.png' },
        backdrop: { stringValue: '/breaking-bad-backdrop.png' },
        director: { stringValue: 'Vince Gilligan' },
        duration: { stringValue: '49m' },
        skorSotoy: { doubleValue: 9.2 },
        totalVotes: { integerValue: '1250' },
        genres: {
          arrayValue: {
            values: [
              { stringValue: 'Drama' },
              { stringValue: 'Crime' }
            ]
          }
        },
        cast: {
          arrayValue: {
            values: [
              { stringValue: 'Bryan Cranston' },
              { stringValue: 'Aaron Paul' }
            ]
          }
        },
        email: { stringValue: 'private-film@example.com' },
        adminNotes: { stringValue: 'Internal film note' }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/films/boyhood')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/films/boyhood',
      fields: {
        title: { stringValue: 'Boyhood' },
        year: { integerValue: '2014' },
        synopsis: { stringValue: 'The life of Mason, from early childhood to his arrival at college.' },
        poster: { stringValue: '/boyhood-poster.png' },
        backdrop: { stringValue: '/boyhood-backdrop.png' },
        director: { stringValue: 'Richard Linklater' }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  // Related film fixture resolved by id for Review JSON-LD.
  if (urlStr.includes('/documents/films/film-review-1')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/films/film-review-1',
      fields: {
        title: { stringValue: 'Film Review Fixture' },
        slug: { stringValue: 'film-review-fixture' },
        type: { stringValue: 'movie' },
        year: { integerValue: '2026' },
        poster: { stringValue: '/film-review-poster.jpg' },
        backdrop: { stringValue: '/film-review-backdrop.jpg' },
        synopsis: { stringValue: 'Film fixture synopsis.' },
        director: { stringValue: 'Sutradara Fixture' },
        writer: { stringValue: 'Penulis Fixture' },
        duration: { stringValue: '2j 12m' },
        releaseDate: { stringValue: '2026-07-12' },
        studio: { stringValue: 'Studio Fixture' },
        genres: {
          arrayValue: {
            values: [{ stringValue: 'Sci-Fi' }, { stringValue: 'Thriller' }]
          }
        },
        whereToWatch: {
          arrayValue: {
            values: [
              {
                mapValue: {
                  fields: {
                    platform: { stringValue: 'Netflix' },
                    type: { stringValue: 'stream' },
                    badgeColor: { stringValue: '#e50914' }
                  }
                }
              },
              {
                mapValue: {
                  fields: {
                    platform: { stringValue: 'Bioskop XXI' },
                    type: { stringValue: 'cinema' },
                    badgeColor: { stringValue: '#000000' }
                  }
                }
              }
            ]
          }
        },
        cast: {
          arrayValue: {
            values: [
              { stringValue: 'Pemeran 1' },
              { stringValue: 'Pemeran 2' },
              { stringValue: 'Pemeran 3' },
              { stringValue: 'Pemeran 4' },
              { stringValue: 'Pemeran 5' },
              { stringValue: 'Pemeran 6' },
              { stringValue: 'Pemeran 7' },
              { stringValue: 'Pemeran 8' },
              { stringValue: 'Pemeran 9' }
            ]
          }
        },
        trailerUrl: { stringValue: 'https://www.youtube.com/watch?v=fixture123' },
        trailerTitle: { stringValue: 'Trailer Fixture' },
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  // Editorial-evidence fixtures for the /film/:slug robots policy.
  for (const fixture of [
    { slug: 'film-critic-votes', title: 'Critic Voted Film', totalVotes: 0, criticVotes: 1 },
    { slug: 'film-one-vote', title: 'One Vote Film', totalVotes: 1, criticVotes: 0 },
    { slug: 'film-three-votes', title: 'Three Vote Film', totalVotes: 3, criticVotes: 0 },
  ]) {
    if (urlStr.includes(`/documents/films/${fixture.slug}`)) {
      return new Response(JSON.stringify({
        name: `${RATING_GUARD_DOC_PREFIX}/${fixture.slug}`,
        fields: {
          title: { stringValue: fixture.title },
          slug: { stringValue: fixture.slug },
          year: { integerValue: '2026' },
          synopsis: { stringValue: `${fixture.title} synopsis.` },
          skorSotoy: { doubleValue: 7.5 },
          totalVotes: { integerValue: String(fixture.totalVotes) },
          criticVotes: { integerValue: String(fixture.criticVotes) },
          scoreScale: { integerValue: '10' },
        },
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
  }

  // aggregateRating guard fixtures: one legacy doubled score and the
  // insufficient-evidence cases that must never receive rich-result markup.
  const ratingGuardDocs = [
    { slug: 'legacy-rating-film', doc: ratingGuardFilmDoc('legacy-rating-film', 'Legacy Rating Film', 4.6, 3, true) },
    { slug: 'votes-zero-film', doc: ratingGuardFilmDoc('votes-zero-film', 'Votes Zero Film', 8, 0) },
    { slug: 'votes-one-film', doc: ratingGuardFilmDoc('votes-one-film', 'Votes One Film', 8, 1) },
    { slug: 'votes-two-film', doc: ratingGuardFilmDoc('votes-two-film', 'Votes Two Film', 8, 2) },
    { slug: 'zero-score-film', doc: ratingGuardFilmDoc('zero-score-film', 'Zero Score Film', 0, 3) },
    // Critic 7.6 x4 + citizen 7.0 x1: the bot JSON-LD must be the same combined
    // 7.3 display score the client emits, with 5 real votes.
    { slug: 'combined-rating-film', doc: ratingGuardFilmDoc('combined-rating-film', 'Combined Rating Film', 7.0, 1, false, 7.6, 4) },
    // Critics only: the body must print the critic group score, not the 0 base.
    { slug: 'critics-only-body-film', doc: ratingGuardFilmDoc('critics-only-body-film', 'Critics Only Body Film', 0, 0, false, 8.4, 3) },
  ];
  const ratingGuardDoc = ratingGuardDocs.find(item =>
    urlStr.includes(`/documents/films/${item.slug}`)
  )?.doc;
  if (ratingGuardDoc) {
    return new Response(JSON.stringify(ratingGuardDoc), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/draft-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/draft-article',
      fields: {
        title: { stringValue: 'Draft Article Title' },
        status: { stringValue: 'draft' },
        slug: { stringValue: 'draft-article' }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  // Canonical article fixture: doc id, slug, seoTitle and title all differ so
  // the redirect tests can prove the document slug wins and the variants fold.
  const canonicalArticleDoc = {
    name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/article-doc-id-1',
    fields: {
      id: { stringValue: 'article-doc-id-1' },
      slug: { stringValue: 'canonical-article-slug' },
      title: { stringValue: 'Canonical Article Title' },
      seoTitle: { stringValue: 'Canonical Article SEO Title' },
      status: { stringValue: 'published' },
      excerpt: { stringValue: 'Canonical article excerpt.' },
      publishedAt: { stringValue: '2026-10-23T09:30:00.000Z' },
      content: { stringValue: 'Canonical article body about a heist.' },
      author: {
        mapValue: {
          fields: {
            name: { stringValue: 'Raka Pratama' }
          }
        }
      }
    }
  };

  for (const articleSegment of [
    'article-doc-id-1',
    'canonical-article-slug',
    'canonical-article-title',
    'canonical-article-seo-title'
  ]) {
    if (urlStr.includes(`/documents/articles/${articleSegment}`)) {
      return new Response(JSON.stringify(canonicalArticleDoc), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  }

  if (urlStr.includes('/documents/articles/related-current')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/related-current',
      fields: {
        id: { stringValue: 'related-current' },
        title: { stringValue: 'Related Current Article' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'related-current' },
        excerpt: { stringValue: 'Current article excerpt.' },
        category: { stringValue: 'movies' },
        subCategory: { stringValue: 'reviews' },
        publishedAt: { stringValue: '2026-12-01T09:00:00.000Z' },
        content: { stringValue: 'Current article body.' },
        author: {
          mapValue: {
            fields: {
              name: { stringValue: 'Raka Pratama' }
            }
          }
        }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/published-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/published-article',
      fields: {
        title: { stringValue: 'Published Article Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'published-article' },
        excerpt: { stringValue: 'This is a published article excerpt.' },
        coverImage: { stringValue: '/published-cover.jpg' },
        coverImageAlt: { stringValue: '   ' },
        coverImageWidth: { integerValue: '1600' },
        coverImageHeight: { integerValue: '900' },
        authorId: { stringValue: 'author-1' },
        publishedAt: { stringValue: '2026-10-20T09:30:00.000Z' },
        content: { stringValue: 'Dune is a sweeping epic. <script>alert("xss")</script> The spice must flow & the sandworm rises.' },
        author: {
          mapValue: {
            fields: {
              name: { stringValue: 'Raka Pratama' },
              email: { stringValue: 'private-author@example.com' }
            }
          }
        }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/review-score-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/review-score-article',
      fields: {
        id: { stringValue: 'review-score-article' },
        title: { stringValue: 'Review Score Article Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'review-score-article' },
        excerpt: { stringValue: 'Review score article excerpt.' },
        coverImage: { stringValue: '/review-score-cover.jpg' },
        category: { stringValue: 'movies' },
        subCategory: { stringValue: 'reviews' },
        relatedFilmId: { stringValue: 'film-review-1' },
        reviewRating: { doubleValue: 8.5 },
        authorId: { stringValue: 'author-1' },
        publishedAt: { stringValue: '2026-10-22T09:30:00.000Z' },
        content: { stringValue: 'Review score article body.' },
        author: {
          mapValue: {
            fields: {
              name: { stringValue: 'Raka Pratama' }
            }
          }
        }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/review-missing-film')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/review-missing-film',
      fields: {
        id: { stringValue: 'review-missing-film' },
        title: { stringValue: 'Review Missing Film Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'review-missing-film' },
        excerpt: { stringValue: 'Review without a resolvable film.' },
        category: { stringValue: 'movies' },
        subCategory: { stringValue: 'reviews' },
        relatedFilmId: { stringValue: 'film-does-not-exist' },
        reviewRating: { doubleValue: 7.5 },
        authorId: { stringValue: 'author-1' },
        publishedAt: { stringValue: '2026-10-22T09:30:00.000Z' },
        content: { stringValue: 'Review missing film body.' },
        author: {
          mapValue: {
            fields: {
              name: { stringValue: 'Raka Pratama' }
            }
          }
        }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/news-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/news-article',
      fields: {
        id: { stringValue: 'news-article' },
        title: { stringValue: 'News Article Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'news-article' },
        excerpt: { stringValue: 'A news article excerpt for the phase one JSON-LD test.' },
        coverImage: { stringValue: '/news-cover.jpg' },
        coverImageAlt: { stringValue: 'Dune "spice" & sandworm' },
        category: { stringValue: 'movies' },
        subCategory: { stringValue: 'news' },
        authorId: { stringValue: 'author-1' },
        publishedAt: { stringValue: '2026-10-21T09:30:00.000Z' },
        updatedAt: { stringValue: '2026-10-22T09:30:00.000Z' },
        content: { stringValue: '<p>News article body about a new release.</p>' },
        tags: {
          arrayValue: { values: [{ stringValue: 'dune' }, { stringValue: 'berita' }] }
        },
        author: {
          mapValue: {
            fields: {
              name: { stringValue: 'Raka Pratama' },
              avatar: { stringValue: '/raka.jpg' }
            }
          }
        }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  // Image-dedupe fixtures: same article shape, only the image fields differ.
  const imageFixtureDoc = (
    slug: string,
    images: { coverImage?: string; ogImage?: string }
  ) => ({
    name: `projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/${slug}`,
    fields: {
      id: { stringValue: slug },
      title: { stringValue: `Image Fixture ${slug}` },
      status: { stringValue: 'published' },
      slug: { stringValue: slug },
      excerpt: { stringValue: 'Image dedupe fixture excerpt.' },
      category: { stringValue: 'movies' },
      subCategory: { stringValue: 'reviews' },
      authorId: { stringValue: 'author-1' },
      publishedAt: { stringValue: '2026-10-24T09:30:00.000Z' },
      content: { stringValue: 'Image dedupe fixture body.' },
      ...(images.coverImage !== undefined
        ? { coverImage: { stringValue: images.coverImage } }
        : {}),
      ...(images.ogImage !== undefined
        ? { ogImage: { stringValue: images.ogImage } }
        : {}),
      author: {
        mapValue: {
          fields: {
            name: { stringValue: 'Raka Pratama' }
          }
        }
      }
    }
  });

  const imageFixtures: Record<string, { coverImage?: string; ogImage?: string }> = {
    'letterboxd-image-article': {
      coverImage: LETTERBOXD_IMAGE,
      ogImage: LETTERBOXD_IMAGE
    },
    'two-image-article': {
      coverImage: 'https://cdn.example.com/cover.jpg',
      ogImage: 'https://cdn.example.com/share.jpg'
    },
    'cover-only-article': {
      coverImage: 'https://cdn.example.com/cover-only.jpg'
    },
    'og-only-article': {
      ogImage: 'https://cdn.example.com/og-only.jpg'
    },
    'blank-image-article': {
      coverImage: '   ',
      ogImage: ''
    }
  };

  for (const [imageSlug, images] of Object.entries(imageFixtures)) {
    if (urlStr.includes(`/documents/articles/${imageSlug}`)) {
      return new Response(JSON.stringify(imageFixtureDoc(imageSlug, images)), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
  }

  if (urlStr.includes('/documents/articles/dimension-mismatch-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/dimension-mismatch-article',
      fields: {
        id: { stringValue: 'dimension-mismatch-article' },
        title: { stringValue: 'Dimension Mismatch Article' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'dimension-mismatch-article' },
        excerpt: { stringValue: 'An article whose share image differs from its cover.' },
        publishedAt: { stringValue: '2026-10-23T09:30:00.000Z' },
        content: { stringValue: 'Body text for the dimension mismatch article.' },
        coverImage: { stringValue: '/dimension-cover.jpg' },
        coverImageWidth: { integerValue: '1600' },
        coverImageHeight: { integerValue: '900' },
        ogImage: { stringValue: '/dimension-share.jpg' }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/branded-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/branded-article',
      fields: {
        id: { stringValue: 'branded-article' },
        title: { stringValue: 'Branded Article Title' },
        seoTitle: { stringValue: 'Branded Article Title | Sotoy Film' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'branded-article' },
        excerpt: { stringValue: 'A branded article excerpt.' },
        publishedAt: { stringValue: '2026-10-21T09:30:00.000Z' },
        content: { stringValue: 'Branded article body about cinema.' },
        author: {
          mapValue: {
            fields: {
              name: { stringValue: 'Raka Pratama' }
            }
          }
        }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/tiptap-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/tiptap-article',
      fields: {
        title: { stringValue: 'Tiptap Article Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'tiptap-article' },
        excerpt: { stringValue: 'A Tiptap formatted excerpt.' },
        contentFormat: { stringValue: 'tiptap' },
        contentJson: {
          stringValue: JSON.stringify({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [{ type: 'text', text: 'First Tiptap paragraph about cinema.' }]
              },
              {
                type: 'heading',
                attrs: { level: 2 },
                content: [{ type: 'text', text: 'Second Tiptap heading' }]
              }
            ]
          })
        }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/structured-article')) {
    const markdown = [
      '## Mengapa sinema penting',
      '',
      'Baca [panduan film](/artikel/panduan-film) dan [ulasan luar](https://example.com/review).',
      '',
      '- Pendekatan pertama',
      '- Pendekatan kedua',
      '',
      '1. Langkah pertama',
      '2. Langkah kedua',
      '',
      '| Film | Skor |',
      '| --- | --- |',
      '| Dune | 9.2 |',
      '',
      '### Catatan editor',
      '',
      '> Kutipan penting dengan **tebal** dan *miring*.',
      '',
      '<script>alert("xss")</script><div onclick="alert(1)">Teks biasa</div>',
    ].join('\n');
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/structured-article',
      fields: {
        id: { stringValue: 'structured-article' },
        title: { stringValue: 'Structured Article Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'structured-article' },
        excerpt: { stringValue: 'Structured article excerpt.' },
        publishedAt: { stringValue: '2026-10-22T09:30:00.000Z' },
        category: { stringValue: 'movies' },
        relatedFilmId: { stringValue: 'breaking-bad' },
        relatedFilmIds: {
          arrayValue: { values: [{ stringValue: 'boyhood' }] }
        },
        relatedArticleIds: {
          arrayValue: { values: [{ stringValue: 'published-article' }] }
        },
        // Only these embedded details carry a real slug + human title.
        relatedFilms: {
          arrayValue: {
            values: [{
              mapValue: {
                fields: {
                  id: { stringValue: 'film-doc-boyhood' },
                  slug: { stringValue: 'boyhood' },
                  title: { stringValue: 'Boyhood' }
                }
              }
            }]
          }
        },
        relatedArticles: {
          arrayValue: {
            values: [{
              mapValue: {
                fields: {
                  id: { stringValue: 'article-doc-published' },
                  slug: { stringValue: 'published-article' },
                  title: { stringValue: 'Published Article Title' }
                }
              }
            }]
          }
        },
        content: { stringValue: markdown }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/unsafe-html-article')) {
    const html = [
      '<h2>Judul bagian</h2>',
      '<p>Taut <a href="/film/breaking-bad" onclick="alert(1)">film</a> dan <a href="https://example.com/ulasan">luar</a>.</p>',
      '<h3>Subbagian</h3>',
      '<ul><li>Satu</li><li>Dua</li></ul>',
      '<ol><li>Pertama</li><li>Kedua</li></ol>',
      '<table><thead><tr><th>Film</th></tr></thead><tbody><tr><td>Dune</td></tr></tbody></table>',
      '<div class="widget" data-x="1">Teks dari div</div>',
      '<img src="https://example.com/pixel.gif" onerror="alert(1)">',
      '<script>alert("xss")</script>',
      '<p><a href="javascript:alert(1)">taut berbahaya</a> tetap menjadi teks.</p>',
    ].join('');
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/unsafe-html-article',
      fields: {
        id: { stringValue: 'unsafe-html-article' },
        title: { stringValue: 'Unsafe HTML Article Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'unsafe-html-article' },
        excerpt: { stringValue: 'Legacy HTML article excerpt.' },
        publishedAt: { stringValue: '2026-10-24T09:30:00.000Z' },
        content: { stringValue: html }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/updated-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/updated-article',
      fields: {
        id: { stringValue: 'updated-article' },
        title: { stringValue: 'Updated Article Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'updated-article' },
        excerpt: { stringValue: 'An edited article excerpt.' },
        publishedAt: { stringValue: '2026-10-21T09:30:00.000Z' },
        publishedAtTimestamp: { stringValue: '2026-10-21T09:30:00.000Z' },
        updatedAt: { stringValue: '2026-11-21T09:30:00.000Z' },
        content: { stringValue: 'Article body updated long after publication.' }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/scheduled-future-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/scheduled-future-article',
      fields: {
        title: { stringValue: 'Scheduled Future Article Title' },
        status: { stringValue: 'scheduled' },
        scheduledAt: { stringValue: '2099-01-01T00:00:00Z' },
        slug: { stringValue: 'scheduled-future-article' }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/scheduled-past-article')) {
    return new Response(JSON.stringify({
      name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/scheduled-past-article',
      fields: {
        title: { stringValue: 'Scheduled Past Article Title' },
        status: { stringValue: 'scheduled' },
        scheduledAt: { stringValue: '2020-01-01T00:00:00Z' },
        slug: { stringValue: 'scheduled-past-article' },
        excerpt: { stringValue: 'This is a scheduled past article excerpt.' }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/meta-only-article')) {
    docFetchCounts['meta-only-article'] = (docFetchCounts['meta-only-article'] || 0) + 1;
    const docName =
      'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/meta-only-article';

    // First read mimics fetchEntityData(): meta fields only.
    if (docFetchCounts['meta-only-article'] === 1) {
      return new Response(JSON.stringify({
        name: docName,
        fields: {
          id: { stringValue: 'meta-only-article' },
          title: { stringValue: 'Meta Only Article Title' },
          status: { stringValue: 'published' },
          slug: { stringValue: 'meta-only-article' },
          excerpt: { stringValue: 'Meta-only lookup excerpt.' }
        }
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }

    // Second read mimics fetchFullEntityDoc(): full document, no field mask.
    return new Response(JSON.stringify({
      name: docName,
      fields: {
        id: { stringValue: 'meta-only-article' },
        title: { stringValue: 'Meta Only Article Title' },
        status: { stringValue: 'published' },
        slug: { stringValue: 'meta-only-article' },
        excerpt: { stringValue: 'Meta-only lookup excerpt.' },
        publishedAt: { stringValue: '2026-10-22T08:00:00.000Z' },
        content: { stringValue: 'Meta-only lookup body text about a slow-burn western.' },
        contentFormat: { stringValue: 'markdown' },
        author: {
          mapValue: {
            fields: {
              name: { stringValue: 'Nadia Prameswari' },
              email: { stringValue: 'private-full-author@example.com' }
            }
          }
        }
      }
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  if (urlStr.includes('/documents/articles/full-doc-fail-article')) {
    docFetchCounts['full-doc-fail-article'] = (docFetchCounts['full-doc-fail-article'] || 0) + 1;

    // Meta lookup succeeds; the follow-up full-document read fails.
    if (docFetchCounts['full-doc-fail-article'] === 1) {
      return new Response(JSON.stringify({
        name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/full-doc-fail-article',
        fields: {
          id: { stringValue: 'full-doc-fail-article' },
          title: { stringValue: 'Full Doc Fail Article' },
          status: { stringValue: 'published' },
          slug: { stringValue: 'full-doc-fail-article' },
          excerpt: { stringValue: 'Metadata-only excerpt survives.' }
        }
      }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }

    return new Response(JSON.stringify({ error: { code: 503, message: 'Unavailable' } }), {
      status: 503,
      headers: { 'content-type': 'application/json' }
    });
  }

  // 2z. Any other individual entity document GET is a real 404 (never the
  // list payload), so a complete lookup can resolve as not-found.
  if (/\/documents\/(?:films|articles)\/[^?]+/.test(urlStr)) {
    return new Response(JSON.stringify({ error: { code: 404, message: 'Not found' } }), {
      status: 404,
      headers: { 'content-type': 'application/json' },
    });
  }

  // 3. Mock general fallback collection requests (Strategic fallback list)
  if (urlStr.includes('/documents/films')) {
    if (filmListOverride.documents) {
      return new Response(JSON.stringify({ documents: filmListOverride.documents }), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      });
    }
    return new Response(JSON.stringify({
      documents: [
        {
          name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/films/breaking-bad',
          fields: {
            id: { stringValue: 'breaking-bad' },
            title: { stringValue: 'Breaking Bad' },
            year: { integerValue: '2008' },
            slug: { stringValue: 'breaking-bad' },
            type: { stringValue: 'series' },
            poster: { stringValue: '/breaking-bad-poster.png' },
            director: { stringValue: 'Vince Gilligan' },
            genres: {
              arrayValue: {
                values: [{ stringValue: 'Drama' }, { stringValue: 'Crime' }]
              }
            },
            skorSotoy: { doubleValue: 9.2 },
            totalVotes: { integerValue: '1250' },
            trendingRank: { integerValue: '1' },
            synopsis: { stringValue: 'Chemistry teacher turned meth lord.' },
            email: { stringValue: 'private-film@example.com' },
            adminNotes: { stringValue: 'Internal film note' }
          }
        },
        {
          name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/films/boyhood',
          fields: {
            id: { stringValue: 'boyhood' },
            title: { stringValue: 'Boyhood' },
            year: { integerValue: '2014' },
            slug: { stringValue: 'boyhood' },
            type: { stringValue: 'movie' },
            poster: { stringValue: '/boyhood-poster.png' },
            director: { stringValue: 'Richard Linklater' },
            genres: {
              arrayValue: { values: [{ stringValue: 'Drama' }] }
            },
            skorSotoy: { doubleValue: 8.6 },
            totalVotes: { integerValue: '420' },
            trendingRank: { integerValue: '2' },
            synopsis: { stringValue: 'Growing up over 12 years.' }
          }
        }
      ]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  // 3b. Mock the list payload collection for articles
  if (urlStr.includes('/documents/articles?pageSize=')) {
    if (articleListOverride.documents) {
      return new Response(
        JSON.stringify({ documents: articleListOverride.documents }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify({
      documents: [
        {
          name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/published-article',
          fields: {
            id: { stringValue: 'published-article' },
            title: { stringValue: 'Published Article Title' },
            status: { stringValue: 'published' },
            slug: { stringValue: 'published-article' },
            excerpt: { stringValue: 'This is a published article excerpt.' },
            coverImage: { stringValue: '/published-cover.jpg' },
            category: { stringValue: 'movies' },
            subCategory: { stringValue: 'reviews' },
            authorId: { stringValue: 'author-1' },
            publishedAt: { stringValue: '2026-10-20T09:30:00.000Z' },
            publishedAtTimestamp: { stringValue: '2026-10-20T09:30:00.000Z' },
            readTime: { stringValue: '5 menit' },
            views: { integerValue: '120' },
            likes: { integerValue: '34' },
            commentsCount: { integerValue: '7' },
            tags: {
              arrayValue: { values: [{ stringValue: 'Dune' }] }
            },
            author: {
              mapValue: {
                fields: {
                  id: { stringValue: 'author-1' },
                  name: { stringValue: 'Raka Pratama' },
                  avatar: { stringValue: '/raka.jpg' },
                  email: { stringValue: 'private-author@example.com' }
                }
              }
            },
            content: { stringValue: 'SECRET ARTICLE BODY' },
            contentJson: { stringValue: '{"type":"doc","content":[]}' },
            comments: {
              arrayValue: {
                values: [
                  { mapValue: { fields: { text: { stringValue: 'SECRET COMMENT' } } } }
                ]
              }
            },
            email: { stringValue: 'private-article@example.com' }
          }
        },
        {
          name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/draft-article',
          fields: {
            id: { stringValue: 'draft-article' },
            title: { stringValue: 'Draft Article Title' },
            status: { stringValue: 'draft' },
            slug: { stringValue: 'draft-article' },
            excerpt: { stringValue: 'Draft excerpt' }
          }
        },
        {
          name: 'projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/scheduled-future-article',
          fields: {
            id: { stringValue: 'scheduled-future-article' },
            title: { stringValue: 'Scheduled Future Article Title' },
            status: { stringValue: 'scheduled' },
            scheduledAt: { stringValue: '2099-01-01T00:00:00Z' },
            slug: { stringValue: 'scheduled-future-article' }
          }
        }
      ]
    }), {
      status: 200,
      headers: { 'content-type': 'application/json' }
    });
  }

  // Fallback response
  return new Response(JSON.stringify({ documents: [] }), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  });
};

globalThis.fetch = mockFetch;

interface TestCase {
  name: string;
  userAgent: string;
  path: string;
  /** Required unless expectedStatus is set (redirect cases). */
  expectedBranch?: 'BOT' | 'HUMAN';
  expectedStatus?: number;
  expectedLocation?: string;
  expectedMetaPatterns?: string[];
}

const TEST_CASES: TestCase[] = [
  // --- BOTS: Search Engine Crawlers ---
  {
    name: 'Googlebot on Film route (Breaking Bad)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/film/breaking-bad',
    expectedBranch: 'BOT',
    expectedMetaPatterns: [
      '<title>Breaking Bad',
      'og:title',
      'og:image',
      'twitter:card',
      'rel="canonical"',
    ],
  },
  {
    name: 'Bingbot on Film route (Boyhood)',
    userAgent: 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: [
      '<title>Boyhood',
      'og:title',
      'og:url',
      'summary_large_image',
    ],
  },
  {
    name: 'Google-InspectionTool on Film route (Search Console live test)',
    userAgent: 'Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36 (compatible; Google-InspectionTool/1.0)',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['<title>Boyhood', 'og:title', 'og:image', 'rel="canonical"'],
  },
  {
    name: 'GoogleOther crawler on Film route',
    userAgent: 'Mozilla/5.0 (compatible; GoogleOther)',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['<title>Boyhood', 'og:title', 'og:url'],
  },
  {
    name: 'Storebot-Google on Film route',
    userAgent: 'Storebot-Google/1.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['<title>Boyhood', 'og:title', 'og:image'],
  },

  // --- BOTS: Social Media & Messaging Previewers ---
  {
    name: 'Twitterbot on Film route (Breaking Bad)',
    userAgent: 'Twitterbot/1.0',
    path: '/film/breaking-bad',
    expectedBranch: 'BOT',
    expectedMetaPatterns: [
      'twitter:card',
      'twitter:title',
      'twitter:image',
      'og:type" content="video.movie"',
    ],
  },
  {
    name: 'Facebook External Hit on Film route',
    userAgent: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: [
      'og:title',
      'og:description',
      'og:image',
      'og:site_name',
    ],
  },
  {
    name: 'WhatsApp link preview on Film route',
    userAgent: 'WhatsApp/2.23.20.10 A',
    path: '/film/breaking-bad',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:description', 'og:image'],
  },
  {
    name: 'Telegram Bot on Film route',
    userAgent: 'TelegramBot (like TwitterBot)',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['<title>', 'og:title', 'twitter:image'],
  },
  {
    name: 'Slackbot on Film route',
    userAgent: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
    path: '/film/breaking-bad',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:image', 'og:title'],
  },
  {
    name: 'Discordbot on Film route',
    userAgent: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['twitter:card', 'og:description'],
  },
  {
    name: 'LinkedInBot on Film route',
    userAgent: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)',
    path: '/film/breaking-bad',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:url'],
  },
  {
    name: 'Generic Headless Crawler (Fallback pattern)',
    userAgent: 'CustomCrawlerBot/1.0 (web-scraper)',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['<title>', 'og:title'],
  },
  {
    name: 'Meta External Agent on Film route',
    userAgent: 'meta-externalagent/1.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },
  {
    name: 'Meta External Fetcher on Film route',
    userAgent: 'meta-externalfetcher/1.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },
  {
    name: 'Facebot on Film route',
    userAgent: 'facebot/1.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },
  {
    name: 'Skype URI Preview on Film route',
    userAgent: 'skypeuripreview/2.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },
  {
    name: 'Redditbot on Film route',
    userAgent: 'redditbot/1.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },
  {
    name: 'Mastodon bot on Film route',
    userAgent: 'mastodon/4.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },
  {
    name: 'Iframely on Film route',
    userAgent: 'iframely/1.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },
  {
    name: 'Signal Link Preview on Film route',
    userAgent: 'signal/1.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },
  {
    name: 'Line-Poker on Film route',
    userAgent: 'line-poker/1.0',
    path: '/film/boyhood',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['og:title', 'og:image'],
  },

  // --- HUMANS: Real Desktop & Mobile Browsers ---
  {
    name: 'macOS Google Chrome (Desktop Human)',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    path: '/film/breaking-bad',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'iPhone Safari (Mobile Human)',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    path: '/artikel/dune-part-two-review-villeneuve',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Windows 11 Firefox (Desktop Human)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:131.0) Gecko/20100101 Firefox/131.0',
    path: '/film/boyhood',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Windows Edge (Desktop Human)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36 Edg/130.0.0.0',
    path: '/artikel/dune-part-two-review-villeneuve',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Android Chrome (Mobile Human)',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8 Pro) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36',
    path: '/film/breaking-bad',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Windows Chrome on Film route (Desktop Human)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    path: '/film/boyhood',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'iPhone Safari on Film route (Mobile Human)',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    path: '/film/boyhood',
    expectedBranch: 'HUMAN',
  },

  // --- ROUTE & EDGE CASES ---
  {
    name: 'Bot on community list route (/komunitas)',
    userAgent: 'Googlebot/2.1 (+http://www.google.com/bot.html)',
    path: '/komunitas',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['rel="canonical"', 'seo-lists'],
  },
  {
    name: 'Bot on non-existent film slug (fail-closed 404, never the SPA shell)',
    userAgent: 'Twitterbot/1.0',
    path: '/film/completely-non-existent-film-slug-xyz-999',
    expectedBranch: 'BOT',
    expectedStatus: 404,
  },
  {
    name: 'Bot on invalid season number (/film/:slug/season/abc) falls through',
    userAgent: 'Googlebot/2.1',
    path: '/film/breaking-bad/season/abc',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Bot on unknown film subpath (/film/:slug/other) falls through',
    userAgent: 'Googlebot/2.1',
    path: '/film/breaking-bad/other',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Bot on draft article slug (draft -> fail-closed 404)',
    userAgent: 'Googlebot/2.1',
    path: '/artikel/draft-article',
    expectedBranch: 'BOT',
    expectedStatus: 404,
  },
  {
    name: 'Bot on published article slug (published -> meta injected)',
    userAgent: 'Googlebot/2.1',
    path: '/artikel/published-article',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['Published Article Title', 'og:title'],
  },
  {
    name: 'Bot on scheduled article in the future (future -> fail-closed 404)',
    userAgent: 'Googlebot/2.1',
    path: '/artikel/scheduled-future-article',
    expectedBranch: 'BOT',
    expectedStatus: 404,
  },
  {
    name: 'Bot on scheduled article in the past (past -> meta injected)',
    userAgent: 'Googlebot/2.1',
    path: '/artikel/scheduled-past-article',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['Scheduled Past Article Title', 'og:title'],
  },

  // --- BOTS: TMDB person routes ---
  {
    name: 'Googlebot on /people (popular people list)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/people',
    expectedBranch: 'BOT',
    expectedMetaPatterns: [
      '<title>Orang Populer - Aktor, Sutradara, dan Kru | Sotoy Film</title>',
      'rel="canonical"',
      'href="/person/287-brad-pitt"',
    ],
  },
  {
    name: 'Googlebot on /person/287-brad-pitt (TMDB profile)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/person/287-brad-pitt',
    expectedBranch: 'BOT',
    expectedMetaPatterns: [
      '<title>Brad Pitt - Biografi dan Filmografi | Sotoy Film</title>',
      'og:type" content="profile"',
      'application/ld+json',
    ],
  },

  // --- BOTS: TMDB franchise routes ---
  {
    name: 'Googlebot on /franchise/119-the-lord-of-the-rings (TMDB collection)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/franchise/119-the-lord-of-the-rings',
    expectedBranch: 'BOT',
    expectedMetaPatterns: [
      '<title>The Lord of the Rings Collection - Semua Film Franchise | Sotoy Film</title>',
      'rel="canonical"',
      'application/ld+json',
    ],
  },

  // --- CATEGORY TAXONOMY REDIRECTS ---
  {
    name: 'Googlebot on canonical Animation category (meta injected)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/kategori/animation',
    expectedBranch: 'BOT',
    expectedMetaPatterns: ['rel="canonical"', 'seo-lists'],
  },
  {
    name: 'Googlebot on legacy /kategori/anime (301 redirect)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/kategori/anime',
    expectedStatus: 301,
    expectedLocation: '/kategori/animation',
  },
  {
    name: 'Human on legacy /kategori/animasi/news (301 redirect, preserves subcategory)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    path: '/kategori/animasi/news',
    expectedStatus: 301,
    expectedLocation: '/kategori/animation/news',
  },
  {
    name: 'Googlebot on English /category/movies (301 to /kategori/movies)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/category/movies',
    expectedStatus: 301,
    expectedLocation: '/kategori/movies',
  },
  {
    name: 'Human on English /category/movies/reviews (301 to /kategori/movies/reviews)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    path: '/category/movies/reviews',
    expectedStatus: 301,
    expectedLocation: '/kategori/movies/reviews',
  },
  {
    name: 'Googlebot on legacy /category/anime (single-hop 301 to /kategori/animation)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/category/anime',
    expectedStatus: 301,
    expectedLocation: '/kategori/animation',
  },
  {
    name: 'Human on /business-inquiries (single-hop 301 to /kontak-bisnis)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    path: '/business-inquiries',
    expectedStatus: 301,
    expectedLocation: '/kontak-bisnis',
  },
  {
    name: 'Googlebot on /article/:slug alias (301 to /artikel/:slug)',
    userAgent: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    path: '/article/published-article',
    expectedStatus: 301,
    expectedLocation: '/artikel/published-article',
  },
  {
    name: 'Human on /article/:slug alias (301 to /artikel/:slug)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    path: '/article/canonical-article-slug',
    expectedStatus: 301,
    expectedLocation: '/artikel/canonical-article-slug',
  },
  {
    name: 'Windows Chrome on Franchise route (Desktop Human)',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    path: '/franchise/119-the-lord-of-the-rings',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Bot on non-numeric franchise id (/franchise/abc) falls through',
    userAgent: 'Googlebot/2.1',
    path: '/franchise/abc',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Bot on adult-only collection (/franchise/22222) falls through',
    userAgent: 'Googlebot/2.1',
    path: '/franchise/22222-adult-collection',
    expectedBranch: 'HUMAN',
  },
  {
    name: 'Bot on empty collection (/franchise/33333) falls through',
    userAgent: 'Googlebot/2.1',
    path: '/franchise/33333-empty',
    expectedBranch: 'HUMAN',
  },
];

/**
 * Extracts the contents of the #root element from the returned HTML.
 */
function getRootContent(html: string): string {
  const match = /<div\b[^>]*\bid=["']root["'][^>]*>([\s\S]*?)<\/div>/i.exec(html);
  return match ? match[1] : '';
}

function getMetaContent(html: string, name: string): string {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `<meta\\s+name=["']${escaped}["'][^>]*content=["']([^"']*)["']`,
    'i'
  ).exec(html);
  return match ? match[1] : '';
}

function getOgContent(html: string, property: string): string {
  const escaped = property.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(
    `<meta\\s+property=["']${escaped}["'][^>]*content=["']([^"']*)["']`,
    'i'
  ).exec(html);
  return match ? match[1] : '';
}

function getCanonicalHref(html: string): string {
  const match = /<link\s+rel=["']canonical["'][^>]*href=["']([^"']*)["']/i.exec(html);
  return match ? match[1] : '';
}

function countMatches(html: string, pattern: RegExp): number {
  return (html.match(pattern) || []).length;
}

/** True when every tag in a rendered bot body has a matching closing tag. */
function hasBalancedTags(html: string): boolean {
  const voids = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
  const stack: string[] = [];
  for (const match of html.matchAll(/<\/?([a-zA-Z][\w-]*)\b[^>]*>/g)) {
    const token = match[0];
    const name = match[1].toLowerCase();
    if (voids.has(name) || /\/\s*>$/.test(token)) continue;
    if (token.startsWith('</')) {
      if (stack.pop() !== name) return false;
    } else {
      stack.push(name);
    }
  }
  return stack.length === 0;
}

function countLdJson(html: string): number {
  return countMatches(html, /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>/gi);
}

function getLdJsonRaw(html: string): string {
  return (
    /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/i.exec(html)?.[1] ||
    ''
  );
}

/**
 * Counts BreadcrumbList entities across every ld+json block in the response.
 * Parses JSON instead of grepping for the type name so a block that merely
 * mentions "BreadcrumbList" in a description cannot produce a false positive.
 */
function countBreadcrumbLists(html: string): number {
  const pattern =
    /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let count = 0;
  let match: RegExpExecArray | null;

  while ((match = pattern.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      const nodes = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.['@graph'])
          ? parsed['@graph']
          : [parsed];
      if (nodes.some((node: any) => node && node['@type'] === 'BreadcrumbList')) {
        count++;
      }
    } catch {
      // Non-JSON payloads are covered by the surrounding ld+json tests.
    }
  }

  return count;
}

function countHelmetOwned(html: string): number {
  return countMatches(html, /data-rh="true"/g);
}

function extractSeoLists(html: string): { films: any[]; articles: any[] } | null {
  const raw = /<script id="seo-lists" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1];
  if (!raw) return null;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function expectSingleSeoTagSet(label: string, html: string, check: (name: string, ok: boolean) => void): void {
  const counts = {
    description: countMatches(html, /<meta\s+name=["']description["']/gi),
    canonical: countMatches(html, /<link\s+rel=["']canonical["']/gi),
    ogTitle: countMatches(html, /<meta\s+property=["']og:title["']/gi),
    ogDescription: countMatches(html, /<meta\s+property=["']og:description["']/gi),
    ogUrl: countMatches(html, /<meta\s+property=["']og:url["']/gi),
    twitterTitle: countMatches(html, /<meta\s+name=["']twitter:title["']/gi),
    twitterDescription: countMatches(html, /<meta\s+name=["']twitter:description["']/gi),
  };
  check(
    `${label} has exactly one description/canonical/OG/Twitter tag`,
    Object.values(counts).every(count => count === 1)
  );
}

async function runCrawlerBodyTests(): Promise<{ passed: number; failed: number }> {
  console.log('\n--- Crawler body content assertions ---\n');

  let passed = 0;
  let failed = 0;

  const check = (name: string, ok: boolean) => {
    if (ok) {
      passed++;
      console.log(`✅ ${name}`);
    } else {
      failed++;
      console.error(`❌ ${name}`);
    }
  };

  const botRequest = (path: string) =>
    new Request(`https://www.sotoyfilm.my.id${path}`, {
      method: 'GET',
      headers: {
        'user-agent': 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
      },
    });

  check(
    "'/search' route metadata has noindex true",
    STATIC_ROUTE_METADATA_CONFIG['/search']?.noindex === true
  );

  // Film body content for crawlers
  {
    const response = await middleware(botRequest('/film/breaking-bad'));
    const html = await response.text();
    const root = getRootContent(html);

    check('bot film response injects <article> inside #root', root.includes('<article>'));
    check(
      'indexable bot film body has site nav and footer chrome',
      root.includes('aria-label="Navigasi situs"') &&
        root.includes('aria-label="Footer situs"')
    );
    check(
      'indexable bot film body has exactly one h1',
      countMatches(root, /<h1\b/gi) === 1
    );
    check(
      'indexable bot film body stays indexable',
      getMetaContent(html, 'robots') === '' &&
        response.headers.get('x-robots-tag') === 'all'
    );
    check(
      'bot film body contains the h1 title and year',
      root.includes('<h1>Breaking Bad (2008)</h1>')
    );
    check('bot film body contains synopsis text', root.includes('chemistry teacher'));
    check(
      'bot film body contains director, cast, genres and duration',
      ['Vince Gilligan', 'Bryan Cranston', 'Drama', '49m'].every(value =>
        root.includes(value)
      )
    );
    check(
      'bot film body contains Skor Sotoy and vote count',
      root.includes('Skor Sotoy 9.2/10') && root.includes('1250 votes')
    );
    check(
      'bot film response uses the short HTML cache',
      (response.headers.get('cache-control') || '').includes('s-maxage=60')
    );

    const filmSchemaRaw = getLdJsonRaw(html);
    let filmSchema: any = null;
    try {
      filmSchema = filmSchemaRaw ? JSON.parse(filmSchemaRaw) : null;
    } catch {
      filmSchema = null;
    }
    check(
      'bot film JSON-LD still parses as a Movie',
      filmSchema?.['@type'] === 'Movie' && filmSchema?.name === 'Breaking Bad'
    );
  }

  // aggregateRating guard: the bot-visible score and JSON-LD must agree.
  {
    const response = await middleware(botRequest('/film/legacy-rating-film'));
    const html = await response.text();
    const root = getRootContent(html);
    const rawSchema = getLdJsonRaw(html);
    let schema: any = null;
    try {
      schema = rawSchema ? JSON.parse(rawSchema) : null;
    } catch {
      schema = null;
    }

    check(
      'legacy film body prints the doubled Skor Sotoy 9.2/10',
      root.includes('Skor Sotoy 9.2/10') && root.includes('3 votes')
    );
    check(
      'legacy film JSON-LD ratingValue equals the body score',
      schema?.aggregateRating?.ratingValue === 9.2
    );
    check(
      'legacy film JSON-LD uses numeric bounds and the real ratingCount',
      schema?.aggregateRating?.bestRating === 10 &&
        schema?.aggregateRating?.worstRating === 1 &&
        schema?.aggregateRating?.ratingCount === 3
    );
  }

  // Combined critic + citizen rating: the bot JSON-LD must match the shared
  // builder (the same one the client schema uses), not the raw base score.
  {
    const response = await middleware(botRequest('/film/combined-rating-film'));
    const html = await response.text();
    const rawSchema = getLdJsonRaw(html);
    let schema: any = null;
    try {
      schema = rawSchema ? JSON.parse(rawSchema) : null;
    } catch {
      schema = null;
    }

    const expected = resolveAggregateRating({
      skorSotoy: 7.0,
      criticsSkorSotoy: 7.6,
      criticVotes: 4,
      scoreScale: 10,
      totalVotes: 1,
    });
    check(
      'combined film bot JSON-LD equals the shared builder output',
      JSON.stringify(schema?.aggregateRating) === JSON.stringify(expected)
    );
    check(
      'combined film bot JSON-LD is 7.3 from 5 real votes',
      schema?.aggregateRating?.ratingValue === 7.3 &&
        schema?.aggregateRating?.ratingCount === 5
    );

    const root = getRootContent(html);
    check(
      'combined film body prints the combined 7.3/10 score',
      root.includes('Skor Sotoy 7.3/10')
    );
    check(
      'combined film body score equals the aggregateRating ratingValue',
      schema?.aggregateRating?.ratingValue === 7.3 &&
        root.includes(`Skor Sotoy ${schema.aggregateRating.ratingValue.toFixed(1)}/10`)
    );
  }

  // Critics only: the body prints the critic group score and the JSON-LD agrees.
  {
    const response = await middleware(botRequest('/film/critics-only-body-film'));
    const html = await response.text();
    const root = getRootContent(html);
    const rawSchema = getLdJsonRaw(html);
    let schema: any = null;
    try {
      schema = rawSchema ? JSON.parse(rawSchema) : null;
    } catch {
      schema = null;
    }

    check(
      'critics-only film body prints the critic score 8.4/10',
      root.includes('Skor Sotoy 8.4/10')
    );
    check(
      'critics-only film body score equals the aggregateRating ratingValue',
      schema?.aggregateRating?.ratingValue === 8.4 &&
        root.includes(`Skor Sotoy ${schema.aggregateRating.ratingValue.toFixed(1)}/10`)
    );
  }

  // No votes but a stored base score: the body keeps printing the base as today.
  {
    const response = await middleware(botRequest('/film/votes-zero-film'));
    const html = await response.text();
    const root = getRootContent(html);
    check(
      'base-only film body still prints the stored 8.0/10 score',
      root.includes('Skor Sotoy 8.0/10')
    );
  }

  for (const slug of [
    'votes-zero-film',
    'votes-one-film',
    'votes-two-film',
    'zero-score-film',
  ]) {
    const response = await middleware(botRequest(`/film/${slug}`));
    const html = await response.text();
    const rawSchema = getLdJsonRaw(html);
    let schema: any = null;
    try {
      schema = rawSchema ? JSON.parse(rawSchema) : null;
    } catch {
      schema = null;
    }
    check(`${slug}: no aggregateRating is emitted`, schema?.aggregateRating === undefined);
  }

  // Article body content for crawlers
  {
    const response = await middleware(botRequest('/artikel/published-article'));
    const html = await response.text();
    const root = getRootContent(html);

    check('bot article response injects <article> inside #root', root.includes('<article>'));
    check(
      'bot article body contains the h1 title',
      root.includes('<h1>Published Article Title</h1>')
    );
    check(
      'bot article byline links to the author profile when authorId exists',
      root.includes('<p>Oleh <a href="/user/author-1">Raka Pratama</a></p>')
    );
    check(
      'bot article body does not leak the author email',
      !root.includes('private-author@example.com')
    );
    check(
      'bot article body uses an ISO datetime and a readable Indonesian date',
      /<time datetime="2026-10-20T[^"]+">20 Oktober 2026<\/time>/.test(root)
    );
    check(
      'bot article emits article:modified_time',
      getOgContent(html, 'article:modified_time') === '2026-10-20T09:30:00.000Z'
    );
    check(
      'bot article body contains the excerpt and article text',
      root.includes('This is a published article excerpt.') && root.includes('sweeping epic')
    );

    const coverImg =
      /<img\b[^>]*\bsrc=["']\/published-cover\.jpg["'][^>]*>/i.exec(root)?.[0] || '';
    check(
      'bot article body emits the cover image once with the stored src',
      (root.match(/<img\b[^>]*\bsrc=["']\/published-cover\.jpg["']/gi) || []).length === 1
    );
    check(
      'bot article body cover alt falls back to the title when coverImageAlt is blank',
      coverImg.includes('alt="Published Article Title"')
    );

    const filmRoot = getRootContent(
      await (await middleware(botRequest('/film/breaking-bad'))).text()
    );
    check(
      'non-article bot bodies gain no article cover image',
      !/<img\b[^>]*\bsrc=["']\/(?:published|news)-cover\.jpg["']/i.test(filmRoot)
    );
    check(
      'bot article body strips injected <script> markup',
      !root.includes('<script>') && !root.includes('alert(') && root.includes('sweeping epic')
    );
    check(
      'bot article response uses the short HTML cache',
      (response.headers.get('cache-control') || '').includes('s-maxage=60')
    );

    const articleSchemaRaw = getLdJsonRaw(html);
    let articleSchema: any = null;
    try {
      articleSchema = articleSchemaRaw ? JSON.parse(articleSchemaRaw) : null;
    } catch {
      articleSchema = null;
    }
    check(
      'bot article JSON-LD parses as an Article when subCategory is missing',
      articleSchema?.['@type'] === 'Article' &&
        articleSchema?.headline === 'Published Article Title'
    );
    check(
      'bot JSON-LD dateModified falls back to datePublished when updatedAt is absent',
      articleSchema?.dateModified === articleSchema?.datePublished &&
        articleSchema?.datePublished === '2026-10-20T09:30:00.000Z'
    );
    check(
      'bot JSON-LD author.url points to the author profile',
      articleSchema?.author?.url === 'https://www.sotoyfilm.my.id/user/author-1'
    );
  }

  // Article JSON-LD type mapping and edge/client parity (phase 1)
  {
    const newsHtml = await (await middleware(botRequest('/artikel/news-article'))).text();
    const newsSchemaRaw = getLdJsonRaw(newsHtml);
    let newsSchema: any = null;
    try {
      newsSchema = newsSchemaRaw ? JSON.parse(newsSchemaRaw) : null;
    } catch {
      newsSchema = null;
    }

    const newsCoverImg =
      /<img\b[^>]*\bsrc=["']\/news-cover\.jpg["'][^>]*>/i.exec(
        getRootContent(newsHtml)
      )?.[0] || '';
    check(
      'bot article body cover alt uses the stored coverImageAlt with quotes and ampersands escaped',
      newsCoverImg.includes('alt="Dune &quot;spice&quot; &amp; sandworm"')
    );

    check(
      'news subCategory emits a NewsArticle',
      newsSchema?.['@type'] === 'NewsArticle'
    );
    check(
      'news JSON-LD has the required fields',
      typeof newsSchema?.headline === 'string' &&
        newsSchema.headline.length > 0 &&
        typeof newsSchema?.image === 'string' &&
        newsSchema.image.startsWith('https://') &&
        newsSchema?.datePublished === '2026-10-21T09:30:00.000Z' &&
        newsSchema?.dateModified === '2026-10-22T09:30:00.000Z' &&
        newsSchema?.author?.name === 'Raka Pratama' &&
        newsSchema?.publisher?.logo?.url ===
          'https://www.sotoyfilm.my.id/sotoy-search-logo-v3-padded.png'
    );
    check(
      'news JSON-LD keeps the 512x512 publisher logo',
      newsSchema?.publisher?.logo?.width === 512 &&
        newsSchema?.publisher?.logo?.height === 512
    );
    check(
      'news JSON-LD never emits Review, aggregateRating or itemReviewed',
      !JSON.stringify(newsSchema).includes('"Review"') &&
        !JSON.stringify(newsSchema).includes('aggregateRating') &&
        !JSON.stringify(newsSchema).includes('itemReviewed')
    );
    check('news article page emits exactly one ld+json block', countLdJson(newsHtml) === 1);

    const reviewsHtml = await (await middleware(botRequest('/artikel/related-current'))).text();
    let reviewsSchema: any = null;
    try {
      reviewsSchema = JSON.parse(getLdJsonRaw(reviewsHtml));
    } catch {
      reviewsSchema = null;
    }
    check(
      'reviews subCategory stays a generic Article in phase 1',
      reviewsSchema?.['@type'] === 'Article'
    );

    const clientArticle = {
      id: 'news-article',
      title: 'News Article Title',
      slug: 'news-article',
      excerpt: 'A news article excerpt for the phase one JSON-LD test.',
      content: '<p>News article body about a new release.</p>',
      coverImage: '/news-cover.jpg',
      category: 'movies',
      subCategory: 'news',
      authorId: 'author-1',
      author: {
        id: 'author-1',
        name: 'Raka Pratama',
        avatar: '/raka.jpg',
        role: 'penulis_sotoy',
      },
      publishedAt: '2026-10-21T09:30:00.000Z',
      updatedAt: '2026-10-22T09:30:00.000Z',
      readTime: '5 menit',
      views: 0,
      likes: 0,
      commentsCount: 0,
      tags: ['dune', 'berita'],
    } as Article;
    const clientSchema = createArticleSchemaFromArticle(clientArticle, {
      currentUrl: 'https://www.sotoyfilm.my.id/artikel/news-article',
      authorName: 'Raka Pratama',
    });

    check(
      'bot and client article JSON-LD agree on the shared fields',
      newsSchema?.['@type'] === clientSchema['@type'] &&
        newsSchema?.headline === clientSchema.headline &&
        newsSchema?.description === clientSchema.description &&
        newsSchema?.datePublished === clientSchema.datePublished &&
        newsSchema?.dateModified === clientSchema.dateModified &&
        newsSchema?.author?.name === clientSchema.author.name &&
        newsSchema?.author?.url === clientSchema.author.url &&
        newsSchema?.articleSection === clientSchema.articleSection &&
        newsSchema?.keywords === clientSchema.keywords &&
        newsSchema?.inLanguage === clientSchema.inLanguage &&
        newsSchema?.publisher?.logo?.url === clientSchema.publisher.logo.url &&
        newsSchema?.publisher?.logo?.width === clientSchema.publisher.logo.width &&
        newsSchema?.publisher?.logo?.height === clientSchema.publisher.logo.height
    );
  }

  // Review JSON-LD (shared builder) — emit only for live film/series reviews
  // with a valid score and a resolvable related film.
  {
    const response = await middleware(botRequest('/artikel/review-score-article'));
    const html = await response.text();
    const root = getRootContent(html);
    const raw = getLdJsonRaw(html);
    let parsed: any = null;
    try {
      parsed = raw ? JSON.parse(raw) : null;
    } catch {
      parsed = null;
    }
    const nodes: any[] = Array.isArray(parsed) ? parsed : parsed ? [parsed] : [];
    const articleNode = nodes.find(node => node?.['@type'] === 'Article');
    const reviewNode = nodes.find(node => node?.['@type'] === 'Review');

    check(
      'bot review article emits one ld+json block containing article + Review',
      countLdJson(html) === 1 && Boolean(articleNode) && Boolean(reviewNode)
    );
    check(
      'bot review article Review itemReviewed uses resolved film name, image and url',
      reviewNode?.itemReviewed?.['@type'] === 'Movie' &&
        reviewNode?.itemReviewed?.name === 'Film Review Fixture' &&
        reviewNode?.itemReviewed?.image ===
          'https://www.sotoyfilm.my.id/film-review-poster.jpg' &&
        reviewNode?.itemReviewed?.url ===
          'https://www.sotoyfilm.my.id/film/film-review-fixture'
    );
    check(
      'bot review article Review itemReviewed has director name from film',
      reviewNode?.itemReviewed?.director?.name === 'Sutradara Fixture'
    );
    check(
      'bot review article Review itemReviewed has dateCreated from film release date',
      reviewNode?.itemReviewed?.dateCreated === '2026-07-12'
    );
    check(
      'bot review article Review uses live author, article score and canonical URL',
      reviewNode?.author?.name === 'Raka Pratama' &&
        reviewNode?.author?.url === 'https://www.sotoyfilm.my.id/user/author-1' &&
        reviewNode?.reviewRating?.ratingValue === 8.5 &&
        reviewNode?.reviewRating?.bestRating === 10 &&
        reviewNode?.reviewRating?.worstRating === 1 &&
        reviewNode?.url ===
          'https://www.sotoyfilm.my.id/artikel/review-score-article'
    );
    check(
      'bot review article body visibly shows the same Skor Sotoy 8.5/10',
      root.includes('Skor Sotoy 8.5/10')
    );
    check(
      'bot review article keeps the review JSON-LD block Helmet-owned for hydration dedupe',
      /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*\bdata-rh=["']true["']/i.test(
        html
      )
    );

    const missingHtml = await (
      await middleware(botRequest('/artikel/review-missing-film'))
    ).text();
    const missingRoot = getRootContent(missingHtml);
    const missingRaw = getLdJsonRaw(missingHtml);
    let missingParsed: any = null;
    try {
      missingParsed = missingRaw ? JSON.parse(missingRaw) : null;
    } catch {
      missingParsed = null;
    }
    const missingNodes: any[] = Array.isArray(missingParsed)
      ? missingParsed
      : missingParsed
        ? [missingParsed]
        : [];
    check(
      'bot review with unresolved related film omits Review JSON-LD and visible score',
      !missingNodes.some(node => node?.['@type'] === 'Review') &&
        missingNodes.some(node => node?.['@type'] === 'Article') &&
        !missingRoot.includes('Skor Sotoy 7.5/10')
    );

    check(
      'bot review article body includes the bottom film info box with related film data',
      root.includes('id="review-film-info-box"') &&
        root.includes('<h2>Info Film</h2>') &&
        root.includes('<h3>Film Review Fixture</h3>') &&
        root.includes('<img src="/film-review-poster.jpg" alt="Poster Film Review Fixture"') &&
        root.includes('<dt>Skor Sotoy</dt><dd>8.5/10</dd>') &&
        root.includes('<dt>Tahun</dt><dd>2026</dd>') &&
        root.includes('<dt>Sutradara</dt><dd>Sutradara Fixture</dd>') &&
        root.includes('<dt>Penulis</dt><dd>Penulis Fixture</dd>') &&
        root.includes('<dt>Genre</dt><dd>Sci-Fi, Thriller</dd>') &&
        root.includes('<dt>Durasi</dt><dd>2j 12m</dd>') &&
        root.includes(
          '<dt>Tanggal Rilis</dt><dd><time datetime="2026-07-12">12 Juli 2026</time></dd>'
        ) &&
        root.includes('<dt>Studio</dt><dd>Studio Fixture</dd>') &&
        root.includes(
          '<dt>Platform Nonton</dt><dd>Netflix (stream), Bioskop XXI (cinema)</dd>'
        ) &&
        root.includes(
          '<dt>Pemeran</dt><dd>Pemeran 1, Pemeran 2, Pemeran 3, Pemeran 4, Pemeran 5, Pemeran 6, Pemeran 7, Pemeran 8</dd>'
        ) &&
        root.includes(
          '<dt>Trailer</dt><dd><a href="https://www.youtube.com/watch?v=fixture123" rel="noopener nofollow">Trailer Fixture</a></dd>'
        ) &&
        root.includes('<a href="/film/film-review-fixture">Buka Halaman Film</a>')
    );
    check(
      'bot review info box caps cast at 8 and omits the 9th member',
      !root.includes('Pemeran 9')
    );
    check(
      'bot review with unresolved related film omits the film info box',
      !missingRoot.includes('id="review-film-info-box"') &&
        !missingRoot.includes('Info Film')
    );
    const nonReviewHtml = await (
      await middleware(botRequest('/artikel/published-article'))
    ).text();
    check(
      'non-review bot article omits the film info box',
      !getRootContent(nonReviewHtml).includes('id="review-film-info-box"')
    );
  }

  // Article JSON-LD image dedupe (client + bot parity)
  {
    const fixtures: Array<{
      slug: string;
      coverImage: string;
      ogImage?: string;
      expected: string | string[];
    }> = [
      {
        slug: 'letterboxd-image-article',
        coverImage: LETTERBOXD_IMAGE,
        ogImage: LETTERBOXD_IMAGE,
        expected: LETTERBOXD_IMAGE
      },
      {
        slug: 'two-image-article',
        coverImage: 'https://cdn.example.com/cover.jpg',
        ogImage: 'https://cdn.example.com/share.jpg',
        expected: [
          'https://cdn.example.com/share.jpg',
          'https://cdn.example.com/cover.jpg'
        ]
      },
      {
        slug: 'cover-only-article',
        coverImage: 'https://cdn.example.com/cover-only.jpg',
        expected: 'https://cdn.example.com/cover-only.jpg'
      },
      {
        slug: 'og-only-article',
        coverImage: '',
        ogImage: 'https://cdn.example.com/og-only.jpg',
        expected: 'https://cdn.example.com/og-only.jpg'
      },
      {
        slug: 'blank-image-article',
        coverImage: '   ',
        ogImage: '',
        expected: 'https://www.sotoyfilm.my.id/og-default.png'
      }
    ];

    for (const fixture of fixtures) {
      const html = await (await middleware(botRequest(`/artikel/${fixture.slug}`))).text();
      let botSchema: any = null;
      try {
        botSchema = JSON.parse(getLdJsonRaw(html));
      } catch {
        botSchema = null;
      }

      const clientArticle = {
        id: fixture.slug,
        title: `Image Fixture ${fixture.slug}`,
        slug: fixture.slug,
        excerpt: 'Image dedupe fixture excerpt.',
        content: 'Image dedupe fixture body.',
        coverImage: fixture.coverImage,
        coverImageAlt: '',
        ogImage: fixture.ogImage,
        category: 'movies',
        subCategory: 'reviews',
        authorId: 'author-1',
        author: {
          id: 'author-1',
          name: 'Raka Pratama',
          role: 'penulis_sotoy'
        },
        publishedAt: '2026-10-24T09:30:00.000Z',
        tags: [],
        readTime: '5 menit',
        views: 0,
        likes: 0,
        commentsCount: 0
      } as Article;
      const clientSchema = createArticleSchemaFromArticle(clientArticle);

      check(
        `${fixture.slug}: bot JSON-LD image has the expected value`,
        JSON.stringify(botSchema?.image) === JSON.stringify(fixture.expected),
        `expected ${JSON.stringify(fixture.expected)}, got ${JSON.stringify(botSchema?.image)}`
      );
      check(
        `${fixture.slug}: client and bot JSON-LD image match`,
        JSON.stringify(clientSchema.image) === JSON.stringify(botSchema?.image),
        `client ${JSON.stringify(clientSchema.image)}, bot ${JSON.stringify(botSchema?.image)}`
      );
    }
  }

  // Articles without an authorId keep a plain byline and no author URL
  {
    const html = await (await middleware(botRequest('/artikel/canonical-article-slug'))).text();
    const root = getRootContent(html);
    const schema = JSON.parse(getLdJsonRaw(html));

    check(
      'article without authorId keeps a plain Oleh byline',
      root.includes('<p>Oleh Raka Pratama</p>') && !root.includes('/user/')
    );
    check('article without authorId has no author.url in JSON-LD', schema?.author?.url === undefined);
  }

  // Article "Baca juga" links come from the shared category scan
  {
    const relatedDoc = (
      id: string,
      publishedAt: string,
      status = 'published',
      scheduledAt?: string
    ) => ({
      name: `projects/test/databases/(default)/documents/articles/${id}`,
      fields: {
        id: { stringValue: id },
        title: { stringValue: `Article ${id}` },
        slug: { stringValue: id },
        status: { stringValue: status },
        category: { stringValue: 'movies' },
        subCategory: { stringValue: 'reviews' },
        publishedAt: { stringValue: publishedAt },
        publishedAtTimestamp: { stringValue: publishedAt },
        ...(scheduledAt ? { scheduledAt: { stringValue: scheduledAt } } : {}),
      },
    });

    articleListOverride.documents = [
      relatedDoc('related-current', '2026-12-01T09:00:00.000Z'),
      relatedDoc('related-newest', '2026-12-06T09:00:00.000Z'),
      relatedDoc('related-2', '2026-12-05T09:00:00.000Z'),
      relatedDoc('related-3', '2026-12-04T09:00:00.000Z'),
      relatedDoc('related-4', '2026-12-03T09:00:00.000Z'),
      relatedDoc('related-5', '2026-12-02T09:00:00.000Z'),
      relatedDoc('related-6', '2026-11-30T09:00:00.000Z'),
      relatedDoc('related-draft', '2026-12-07T09:00:00.000Z', 'draft'),
      relatedDoc('related-trash', '2026-12-07T08:00:00.000Z', 'trash'),
      relatedDoc(
        'related-future',
        '2026-12-07T07:00:00.000Z',
        'scheduled',
        '2099-01-01T00:00:00.000Z'
      ),
    ];
    clearSeoListsCache();

    const relatedHtml = await (await middleware(botRequest('/artikel/related-current'))).text();
    const relatedRoot = getRootContent(relatedHtml);
    const alsoReadBlock = /<h2>Baca juga<\/h2><ul>([\s\S]*?)<\/ul>/.exec(relatedRoot)?.[1] || '';
    const alsoReadHrefs = Array.from(
      alsoReadBlock.matchAll(/href="([^"]+)"/g),
      match => match[1]
    );

    check(
      'article bot body renders a Baca juga section',
      relatedRoot.includes('<h2>Baca juga</h2>')
    );
    check(
      'Baca juga lists at most five newest same-category links in order',
      JSON.stringify(alsoReadHrefs) ===
        JSON.stringify([
          '/artikel/related-newest',
          '/artikel/related-2',
          '/artikel/related-3',
          '/artikel/related-4',
          '/artikel/related-5',
        ])
    );
    check(
      'Baca juga never links the current article',
      !alsoReadHrefs.includes('/artikel/related-current')
    );
    check(
      'Baca juga excludes draft, trash, and future-scheduled articles',
      !alsoReadHrefs.some(href =>
        /related-(draft|trash|future)$/.test(href)
      )
    );

    // A failed/missing category scan omits the section without failing the page.
    articleListOverride.documents = null;
    listFetchFailure.articles = true;
    clearSeoListsCache();
    const noRelatedResponse = await middleware(botRequest('/artikel/related-current'));
    const noRelatedRoot = getRootContent(await noRelatedResponse.text());
    listFetchFailure.articles = false;
    articleListOverride.documents = null;
    clearSeoListsCache();

    check(
      'article bot body omits Baca juga when the category scan is unavailable',
      noRelatedResponse.status === 200 &&
        noRelatedRoot.includes('<h1>Related Current Article</h1>') &&
        !noRelatedRoot.includes('<h2>Baca juga</h2>')
    );
  }

  // Public author profiles (/user/:id)
  {
    check('middleware matcher includes the author profile route', config.matcher.includes('/user/:path*'));

    const response = await middleware(botRequest('/user/author-1'));
    const html = await response.text();
    const root = getRootContent(html);
    const schema = JSON.parse(getLdJsonRaw(html));

    check('bot author profile returns 200', response.status === 200);
    check('bot author profile title is the author byline title', html.includes('<title>Raka Pratama - Penulis di Sotoy Film</title>'));
    check(
      'bot author profile canonical is the real /user/<id> path',
      getCanonicalHref(html) === 'https://www.sotoyfilm.my.id/user/author-1'
    );
    check(
      'bot author profile keeps standard OpenGraph tags',
      getOgContent(html, 'og:title') === 'Raka Pratama - Penulis di Sotoy Film' &&
        getOgContent(html, 'og:url') === 'https://www.sotoyfilm.my.id/user/author-1' &&
        getOgContent(html, 'og:description') === 'Penulis sinema dan budaya populer.' &&
        getOgContent(html, 'og:type') === 'profile'
    );
    check(
      'bot author profile JSON-LD is a ProfilePage with the Person mainEntity',
      schema?.['@type'] === 'ProfilePage' &&
        schema?.mainEntity?.['@type'] === 'Person' &&
        schema?.mainEntity?.name === 'Raka Pratama' &&
        schema?.mainEntity?.url === 'https://www.sotoyfilm.my.id/user/author-1' &&
        schema?.mainEntity?.description === 'Penulis sinema dan budaya populer.' &&
        typeof schema?.mainEntity?.image === 'string'
    );
    check(
      'bot author profile body lists published articles by title with site paths',
      root.includes('<h1>Raka Pratama</h1>') &&
        root.includes('Penulis sinema dan budaya populer.') &&
        root.includes('<a href="/artikel/published-article">Published Article Title</a>') &&
        root.includes('<a href="/artikel/author-1-second">Second Author Article</a>')
    );
    check(
      'bot author profile emits at most 30 article links',
      countMatches(root, /<a href="\/artikel\//g) <= 30
    );
    check('bot author profile is indexable', response.headers.get('x-robots-tag') === 'all');
    check(
      'bot author profile never exposes private user fields',
      ![
        'private-author@example.com',
        '+62-812-3456-7890',
        '@raka-privat',
        'auth-uid-abc',
        'admin',
      ].some(secret => html.includes(secret))
    );
  }

  {
    const response = await middleware(botRequest('/user/author-empty'));
    const html = await response.text();
    const root = getRootContent(html);

    check('author without published articles stays a 200 page', response.status === 200);
    check(
      'author without published articles is noindex',
      getMetaContent(html, 'robots') === 'noindex, follow' &&
        response.headers.get('x-robots-tag') === 'noindex, follow'
    );
    check('author without published articles has no article list', !root.includes('/artikel/'));
  }

  {
    const response = await middleware(botRequest('/user/author-missing'));
    const html = await response.text();

    check('missing author returns 404', response.status === 404);
    check(
      'missing author is noindex with no article list',
      getMetaContent(html, 'robots') === 'noindex, follow' &&
        !getRootContent(html).includes('/artikel/')
    );
  }

  {
    const humanResponse = await middleware(
      new Request('https://www.sotoyfilm.my.id/user/author-1', {
        headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0' },
      })
    );
    check(
      'human visitor on /user/:id still passes through',
      humanResponse.headers.get('x-middleware-next') === '1' && (await humanResponse.text()) === ''
    );
  }

  // Modified dates: only a meaningful gap produces a second <time>
  {
    const response = await middleware(botRequest('/artikel/updated-article'));
    const html = await response.text();
    const root = getRootContent(html);

    check(
      'edited article keeps the original publish date',
      /<time datetime="2026-10-21T[^"]+">21 Oktober 2026<\/time>/.test(root)
    );
    check(
      'edited article shows Diperbarui when modified is over a day later',
      /<time datetime="2026-11-21T[^"]+">Diperbarui: 21 November 2026<\/time>/.test(root)
    );
    check(
      'edited article emits article:modified_time',
      getOgContent(html, 'article:modified_time') === '2026-11-21T09:30:00.000Z'
    );

    const rawSchema = getLdJsonRaw(html);
    let schema: any = null;
    try {
      schema = rawSchema ? JSON.parse(rawSchema) : null;
    } catch {
      schema = null;
    }
    check(
      'bot JSON-LD dateModified uses pickArticleIsoDate(modified)',
      schema?.datePublished === '2026-10-21T09:30:00.000Z' &&
        schema?.dateModified === '2026-11-21T09:30:00.000Z'
    );

    const noUpdate = buildArticleBodyHtml({
      title: 'No Updated At',
      publishedAtTimestamp: '2026-10-21T09:30:00.000Z',
      publishedAt: '21 Okt 2026',
    });
    check('missing updatedAt does not add a Diperbarui line', !noUpdate.includes('Diperbarui'));

    const smallGap = buildArticleBodyHtml({
      title: 'Small Gap',
      publishedAtTimestamp: '2026-10-21T09:30:00.000Z',
      updatedAt: '2026-10-22T00:30:00.000Z',
    });
    check('a modification within one day does not add Diperbarui', !smallGap.includes('Diperbarui'));
  }

  // Article canonicalization: every alias ends at the document slug in one hop.
  {
    const canonicalPath = '/artikel/canonical-article-slug';
    const canonicalBase = 'https://www.sotoyfilm.my.id';

    const slugResponse = await middleware(botRequest(canonicalPath));
    const slugHtml = await slugResponse.text();

    check('canonical article slug returns 200', slugResponse.status === 200);
    check(
      'canonical article slug emits exactly one canonical tag',
      countMatches(slugHtml, /<link\s+rel=["']canonical["']/gi) === 1
    );
    check(
      'canonical article slug canonical is the document slug',
      getCanonicalHref(slugHtml) === `${canonicalBase}${canonicalPath}`
    );

    for (const aliasPath of [
      '/artikel/canonical-article-title',
      '/artikel/canonical-article-seo-title',
      '/artikel/article-doc-id-1',
    ]) {
      const aliasResponse = await middleware(botRequest(aliasPath));

      check(
        `${aliasPath} 301s to the canonical slug in one hop`,
        aliasResponse.status === 301 &&
          aliasResponse.headers.get('location') === canonicalPath
      );
    }

    const aliasResponse = await middleware(botRequest('/article/canonical-article-slug'));
    check(
      '/article/:slug 301s to /artikel/:slug in one hop',
      aliasResponse.status === 301 &&
        aliasResponse.headers.get('location') === canonicalPath
    );
  }

  // Tiptap JSON keeps its heading structure
  {
    const response = await middleware(botRequest('/artikel/tiptap-article'));
    const root = getRootContent(await response.text());

    check(
      'bot article body renders Tiptap paragraphs and headings structurally',
      root.includes('<p>First Tiptap paragraph about cinema.</p>') &&
        root.includes('<h2>Second Tiptap heading</h2>')
    );
  }

  // Tiptap atom nodes: embeds and images keep a crawlable text fallback
  {
    const atomBody = (content: any[]) =>
      buildArticleBodyHtml({
        title: 'Atom Node Article',
        contentFormat: 'tiptap',
        contentJson: JSON.stringify({ type: 'doc', content }),
      });

    const embedUrl = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';
    const withAtoms = atomBody([
      { type: 'paragraph', content: [{ type: 'text', text: 'Sebelum embed.' }] },
      { type: 'socialEmbed', attrs: { provider: 'youtube', url: embedUrl, caption: 'Trailer Resmi' } },
      { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Setelah embed' }] },
      {
        type: 'figureImage',
        attrs: { src: 'https://img.example/foto.jpg', alt: 'Alt foto', caption: 'Keterangan foto' },
      },
      {
        type: 'figureImage',
        attrs: { src: 'https://img.example/alt-only.jpg', alt: 'Alt saja', caption: '' },
      },
      { type: 'figureImage', attrs: { src: 'https://img.example/no-text.jpg', alt: '', caption: '' } },
      { type: 'paragraph', content: [{ type: 'text', text: 'Penutup.' }] },
    ]);

    check(
      'socialEmbed emits one plain link with the embed URL and caption',
      withAtoms.includes(`<a href="${embedUrl}" rel="noopener nofollow">Trailer Resmi</a>`)
    );
    check(
      'socialEmbed fallback contains no iframe/script/raw embed markup',
      !/<iframe|<script|<blockquote/i.test(withAtoms)
    );
    check(
      'figureImage emits its caption and alt fallback without an img tag',
      withAtoms.includes('<p>Keterangan foto</p>') &&
        withAtoms.includes('<p>Alt saja</p>') &&
        !/<img\b/i.test(withAtoms)
    );
    check(
      'surrounding Tiptap paragraphs and headings are unchanged',
      withAtoms.includes('<p>Sebelum embed.</p>') &&
        withAtoms.includes('<h2>Setelah embed</h2>') &&
        withAtoms.includes('<p>Penutup.</p>')
    );

    const hostLabel = atomBody([
      { type: 'socialEmbed', attrs: { provider: 'youtube', url: 'https://youtu.be/abc12345678' } },
    ]);
    check(
      'socialEmbed without a caption uses the URL host as its label',
      hostLabel.includes('<a href="https://youtu.be/abc12345678" rel="noopener nofollow">youtu.be</a>')
    );

    const unsafeJs = atomBody([
      { type: 'socialEmbed', attrs: { provider: 'youtube', url: 'javascript:alert(1)', caption: 'x' } },
    ]);
    const unsafeData = atomBody([
      { type: 'socialEmbed', attrs: { provider: 'youtube', url: 'data:text/html,<script>alert(1)</script>', caption: 'x' } },
    ]);
    check(
      'socialEmbed javascript: and data: URLs yield no link or embed markup',
      countMatches(unsafeJs, /<a\b/gi) === 0 &&
        countMatches(unsafeData, /<a\b/gi) === 0 &&
        !/<iframe|<script/i.test(unsafeJs + unsafeData)
    );

    const emptyFigure = atomBody([{ type: 'figureImage', attrs: {} }]);
    check(
      'figureImage with neither caption nor alt yields nothing',
      countMatches(emptyFigure, /<p>/g) === 0 && !/<img\b/i.test(emptyFigure)
    );
  }

  // Structured markdown body: headings, lists, table and links survive
  {
    const response = await middleware(botRequest('/artikel/structured-article'));
    const root = getRootContent(await response.text());

    check('structured markdown: h2 and h3 are preserved', root.includes('<h2>Mengapa sinema penting</h2>') && root.includes('<h3>Catatan editor</h3>'));
    check(
      'structured markdown: unordered and ordered lists are preserved',
      root.includes('<ul><li>Pendekatan pertama</li><li>Pendekatan kedua</li></ul>') &&
        root.includes('<ol><li>Langkah pertama</li><li>Langkah kedua</li></ol>')
    );
    check(
      'structured markdown: table with thead/tbody/th/td is preserved',
      root.includes('<table><thead><tr><th>Film</th><th>Skor</th></tr></thead><tbody><tr><td>Dune</td><td>9.2</td></tr></tbody></table>')
    );
    check(
      'structured markdown: blockquote, strong and em are preserved',
      root.includes('<blockquote><p>Kutipan penting dengan <strong>tebal</strong> dan <em>miring</em>.</p></blockquote>')
    );
    check(
      'structured markdown: internal link keeps its site path and has no rel',
      /<a href="\/artikel\/panduan-film">panduan film<\/a>/.test(root)
    );
    check(
      'structured markdown: external link gets rel="noopener"',
      /<a href="https:\/\/example\.com\/review" rel="noopener">ulasan luar<\/a>/.test(root)
    );
    check(
      'structured markdown: related block uses real slugs and readable labels',
      root.includes('<a href="/kategori/movies">Kategori Movies</a>') &&
        root.includes('<a href="/film/boyhood">Boyhood</a>') &&
        root.includes('<a href="/artikel/published-article">Published Article Title</a>')
    );
    check(
      'structured markdown: ID-only related references are dropped',
      !root.includes('/film/breaking-bad') &&
        !root.includes('>breaking-bad<') &&
        !root.includes('>published-article<')
    );
    check('structured markdown: raw script markup is never a live tag', !root.includes('<script') && !root.includes('alert('));
    check('structured markdown: all tags are balanced', hasBalancedTags(root));
  }

  // Legacy HTML body is sanitized against the same allowlist
  {
    const response = await middleware(botRequest('/artikel/unsafe-html-article'));
    const root = getRootContent(await response.text());

    check(
      'legacy HTML: structural tags survive sanitization',
      root.includes('<h2>Judul bagian</h2>') &&
        root.includes('<h3>Subbagian</h3>') &&
        root.includes('<ul><li>Satu</li><li>Dua</li></ul>') &&
        root.includes('<ol><li>Pertama</li><li>Kedua</li></ol>') &&
        root.includes('<table><thead><tr><th>Film</th></tr></thead><tbody><tr><td>Dune</td></tr></tbody></table>')
    );
    check(
      'legacy HTML: script/style/iframe/unknown tags are stripped',
      !root.includes('<script') &&
        !root.includes('alert(') &&
        !root.includes('<div') &&
        !root.includes('<img') &&
        root.includes('Teks dari div')
    );
    check(
      'legacy HTML: on* attributes never survive',
      !/\son[a-z]+\s*=/i.test(root) && !root.includes('data-x=') && !root.includes('class=')
    );
    check(
      'legacy HTML: internal link is plain, external link has rel="noopener"',
      /<a href="\/film\/breaking-bad">film<\/a>/.test(root) &&
        /<a href="https:\/\/example\.com\/ulasan" rel="noopener">luar<\/a>/.test(root)
    );
    check(
      'legacy HTML: javascript: link becomes plain text',
      !root.includes('<a href="javascript:') && root.includes('taut berbahaya')
    );
    check('legacy HTML: all tags are balanced', hasBalancedTags(root));
  }

  // The cap is applied to complete elements, with every tag closed
  {
    const root = getRootContent(
      await (await middleware(botRequest('/artikel/structured-article'))).text()
    );
    check('bot article body stays below the 20,000 character cap', root.length <= 20000);

    const oversized = buildArticleBodyHtml({
      title: 'Oversized Structured Article',
      excerpt: 'A long article.',
      content: `## Bagian besar\n\n${Array(5000).fill('kata').join(' ')}\n\n- item\n\n| A | B |\n| --- | --- |\n| 1 | 2 |`,
    });
    check('oversized bot body never exceeds the cap', oversized.length <= 20000);
    check('oversized bot body closes every tag', hasBalancedTags(oversized));
    check('oversized bot body ends with </article>', oversized.endsWith('</article>'));
    check('oversized bot body never contains a cut tag', !/<[^>]*$/.test(oversized.slice(0, -10)));
  }

  // Meta-only lookup is enriched with the full article document
  {
    const response = await middleware(botRequest('/artikel/meta-only-article'));
    const html = await response.text();
    const root = getRootContent(html);

    check(
      'meta-only lookup still renders a bot response',
      response.status === 200 && response.headers.get('x-middleware-next') !== '1'
    );
    check(
      'full-document content reaches the crawler body',
      root.includes('Meta-only lookup body text about a slow-burn western.')
    );
    check(
      'full-document author reaches the crawler body',
      root.includes('Nadia Prameswari')
    );
    check(
      'full-document author email is not rendered in the body',
      !root.includes('private-full-author@example.com')
    );

    const prefetch = /<script id="seo-prefetch" type="application\/json">([\s\S]*?)<\/script>/.exec(
      html
    )?.[1] || '';
    let parsed: any = null;
    try {
      parsed = prefetch ? JSON.parse(prefetch) : null;
    } catch {
      parsed = null;
    }

    check(
      'prefetch payload includes full-document content',
      typeof parsed?.data?.content === 'string' &&
        parsed.data.content.includes('slow-burn western')
    );
    check(
      'prefetch payload includes the full-document author name',
      parsed?.data?.author?.name === 'Nadia Prameswari'
    );
    check(
      'prefetch payload drops the full-document author email',
      prefetch.length > 0 && !prefetch.includes('private-full-author@example.com')
    );
  }

  // Full-document fetch failure keeps the meta-only crawler block
  {
    const response = await middleware(botRequest('/artikel/full-doc-fail-article'));
    const html = await response.text();
    const root = getRootContent(html);

    check(
      'failed full-document fetch still renders a bot response',
      response.status === 200 && response.headers.get('x-middleware-next') !== '1'
    );
    check(
      'failed full-document fetch keeps the meta-only crawler block',
      root.includes('<h1>Full Doc Fail Article</h1>') &&
        root.includes('Metadata-only excerpt survives.')
    );
  }

  // Human visitors are untouched
  {
    const response = await middleware(
      new Request('https://www.sotoyfilm.my.id/film/breaking-bad', {
        method: 'GET',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        },
      })
    );
    const humanBody = await response.text();

    check(
      'normal browser UA still passes through untouched',
      response.headers.get('x-middleware-next') === '1' && humanBody === ''
    );
    check(
      'normal browser response does not include the seo-prefetch script',
      !humanBody.includes('seo-prefetch')
    );
  }

  // Season sub-routes reuse the film response with a noindex canonical
  {
    const canonicalBase = 'https://www.sotoyfilm.my.id/film/breaking-bad';

    const detailResponse = await middleware(botRequest('/film/breaking-bad'));
    const detailHtml = await detailResponse.text();
    check(
      '/film/:slug keeps its detail canonical',
      getCanonicalHref(detailHtml) === canonicalBase
    );
    check(
      '/film/:slug keeps the indexable x-robots-tag',
      detailResponse.headers.get('x-robots-tag') === 'all'
    );
    check(
      '/film/:slug detail title is unchanged',
      detailHtml.includes('<title>Breaking Bad (2008) — Skor Sotoy & Review Film') ||
        detailHtml.includes('Skor Sotoy &amp; Review Film')
    );

    const seasonsResponse = await middleware(botRequest('/film/breaking-bad/seasons'));
    const seasonsHtml = await seasonsResponse.text();
    check(
      '/film/:slug/seasons returns 200 HTML',
      seasonsResponse.status === 200 &&
        (seasonsResponse.headers.get('content-type') || '').includes('text/html')
    );
    check(
      '/film/:slug/seasons canonical points at the film page',
      getCanonicalHref(seasonsHtml) === canonicalBase
    );
    check(
      '/film/:slug/seasons has a noindex,follow robots meta',
      getMetaContent(seasonsHtml, 'robots') === 'noindex, follow'
    );
    check(
      '/film/:slug/seasons sets the noindex x-robots-tag',
      seasonsResponse.headers.get('x-robots-tag') === 'noindex, follow'
    );
    check('/film/:slug/seasons title mentions all seasons', seasonsHtml.includes('Semua Season'));
    const seasonsRoot = getRootContent(seasonsHtml);
    check(
      '/film/:slug/seasons stays without site chrome',
      !seasonsRoot.includes('aria-label="Navigasi situs"') &&
        !seasonsRoot.includes('aria-label="Footer situs"')
    );

    const seasonResponse = await middleware(botRequest('/film/breaking-bad/season/2'));
    const seasonHtml = await seasonResponse.text();
    check(
      '/film/:slug/season/:n returns 200 HTML',
      seasonResponse.status === 200 &&
        (seasonResponse.headers.get('content-type') || '').includes('text/html')
    );
    check(
      '/film/:slug/season/:n canonical points at the film page',
      getCanonicalHref(seasonHtml) === canonicalBase
    );
    check(
      '/film/:slug/season/:n has a noindex,follow robots meta',
      getMetaContent(seasonHtml, 'robots') === 'noindex, follow'
    );
    check(
      '/film/:slug/season/:n title mentions the season number',
      seasonHtml.includes('Season 2')
    );
    const seasonRoot = getRootContent(seasonHtml);
    check(
      '/film/:slug/season/:n stays without site chrome',
      !seasonRoot.includes('aria-label="Navigasi situs"') &&
        !seasonRoot.includes('aria-label="Footer situs"')
    );

    const invalidSeasonResponse = await middleware(botRequest('/film/breaking-bad/season/abc'));
    check(
      'invalid season number falls through to safeNext()',
      invalidSeasonResponse.headers.get('x-middleware-next') === '1' &&
        (await invalidSeasonResponse.text()) === ''
    );

    const unknownSubpathResponse = await middleware(botRequest('/film/breaking-bad/other'));
    check(
      'unknown film subpath falls through to safeNext()',
      unknownSubpathResponse.headers.get('x-middleware-next') === '1' &&
        (await unknownSubpathResponse.text()) === ''
    );
  }

  // /film/:slug editorial-evidence robots policy (meta and header must agree)
  {
    const criticResponse = await middleware(botRequest('/film/film-critic-votes'));
    const criticHtml = await criticResponse.text();
    check(
      'film with criticVotes > 0 is indexable',
      criticResponse.headers.get('x-robots-tag') === 'all' &&
        getMetaContent(criticHtml, 'robots') === ''
    );
    const criticPrefetchRaw = /<script id="seo-prefetch" type="application\/json">([\s\S]*?)<\/script>/.exec(
      criticHtml
    )?.[1];
    let criticPrefetch: any = null;
    try {
      criticPrefetch = criticPrefetchRaw ? JSON.parse(criticPrefetchRaw) : null;
    } catch {
      criticPrefetch = null;
    }
    check(
      'film with criticVotes > 0 prefetch keeps criticVotes and stays indexable',
      criticPrefetch?.data?.criticVotes === 1 &&
        criticPrefetch?.data?.totalVotes === 0 &&
        getMetaContent(criticHtml, 'robots') === '' &&
        criticResponse.headers.get('x-robots-tag') === 'all'
    );

    const oneVoteResponse = await middleware(botRequest('/film/film-one-vote'));
    const oneVoteHtml = await oneVoteResponse.text();
    check(
      'film with totalVotes 1 is noindex, follow',
      oneVoteResponse.headers.get('x-robots-tag') === 'noindex, follow' &&
        getMetaContent(oneVoteHtml, 'robots') === 'noindex, follow'
    );
    const oneVoteRoot = getRootContent(oneVoteHtml);
    check(
      'noindex film bot body stays without site chrome',
      !oneVoteRoot.includes('aria-label="Navigasi situs"') &&
        !oneVoteRoot.includes('aria-label="Footer situs"')
    );

    const threeVotesResponse = await middleware(botRequest('/film/film-three-votes'));
    const threeVotesHtml = await threeVotesResponse.text();
    check(
      'film with totalVotes 3 is indexable',
      threeVotesResponse.headers.get('x-robots-tag') === 'all' &&
        getMetaContent(threeVotesHtml, 'robots') === ''
    );

    const missingResponse = await middleware(botRequest('/film/no-such-film-document'));
    const missingBody = await missingResponse.text();
    check(
      'missing film document fails closed with a real 404',
      missingResponse.status === 404 &&
        missingResponse.headers.get('cache-control') === 'no-store' &&
        missingResponse.headers.get('x-robots-tag') === 'noindex, follow' &&
        missingResponse.headers.get('x-middleware-next') === null
    );
    check(
      'missing film 404 body does not leak entity content',
      !missingBody.includes('Breaking Bad') && missingBody.includes('noindex')
    );
  }

  // Strategy B runQuery offset pagination for a film collection above 300
  // documents. The GET scan is forced to fail so the offset pages decide the
  // outcome: a short page proves the miss, while a failed page or the cap must
  // keep the lookup uncertain instead of returning a false 404.
  {
    const sharedMockFetch = globalThis.fetch;
    const PAGE_SIZE = 300;
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const pageResults = (offset: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        document: {
          name: `projects/test/databases/(default)/documents/films/paged-film-${offset + index}`,
          fields: {
            id: { stringValue: `paged-film-${offset + index}` },
            slug: { stringValue: `paged-film-${offset + index}` },
            title: { stringValue: `Paged Film ${offset + index}` },
          },
        },
      }));
    const installPagedFetch = (pageAtOffset: (offset: number) => Response) => {
      globalThis.fetch = (async (input: any, init?: RequestInit) => {
        const urlStr = String(input);
        if (urlStr.includes(':runQuery')) {
          let structuredQuery: any = null;
          try {
            structuredQuery = JSON.parse(String(init?.body || '{}')).structuredQuery;
          } catch {
            structuredQuery = null;
          }
          if (structuredQuery?.where) return json([]);
          return pageAtOffset(Number(structuredQuery?.offset) || 0);
        }
        if (/\/documents\/films\?/.test(urlStr)) return json({ error: { code: 503 } }, 503);
        if (/\/documents\/films\/[^?]+/.test(urlStr)) return json({ error: { code: 404 } }, 404);
        return json({});
      }) as typeof fetch;
    };

    clearEntityResilienceCaches();
    installPagedFetch(offset => {
      if (offset === 0) return json(pageResults(0, PAGE_SIZE));
      if (offset === PAGE_SIZE) return json(pageResults(PAGE_SIZE, 25));
      return json([]);
    });
    const completeMiss = await fetchEntityDataResult('films', 'missing-large-paged-film');
    check(
      'large Strategy B scan: a short page proves a clean miss',
      completeMiss.status === 'not-found'
    );

    clearEntityResilienceCaches();
    installPagedFetch(offset =>
      offset === 0
        ? json(pageResults(0, PAGE_SIZE))
        : json({ error: { code: 503 } }, 503)
    );
    const failedPage = await fetchEntityDataResult('films', 'missing-large-paged-film');
    check(
      'large Strategy B scan: a failed later page stays uncertain',
      failedPage.status === 'error' && failedPage.degradedReason === 'incomplete'
    );

    clearEntityResilienceCaches();
    installPagedFetch(offset => json(pageResults(offset, PAGE_SIZE)));
    const cappedScan = await fetchEntityDataResult('films', 'missing-large-paged-film');
    check(
      'large Strategy B scan: hitting the page cap stays uncertain',
      cappedScan.status === 'error' && cappedScan.degradedReason === 'incomplete'
    );

    globalThis.fetch = sharedMockFetch;
    clearEntityResilienceCaches();
  }

  // Embedded prefetch payload for JS-rendering crawlers
  {
    const filmResponse = await middleware(botRequest('/film/breaking-bad'));
    const filmHtml = await filmResponse.text();
    check(
      'bot film response embeds <script id="seo-prefetch">',
      filmHtml.includes('<script id="seo-prefetch" type="application/json">')
    );
    const filmPrefetch = /<script id="seo-prefetch" type="application\/json">([\s\S]*?)<\/script>/.exec(
      filmHtml
    )?.[1];
    let filmParsed: any = null;
    try {
      filmParsed = filmPrefetch ? JSON.parse(filmPrefetch) : null;
    } catch {
      filmParsed = null;
    }
    check(
      'bot film prefetch payload is valid, kind=film and matches the URL slug',
      filmParsed?.kind === 'film' &&
        filmParsed?.slug === 'breaking-bad' &&
        filmParsed?.data?.title === 'Breaking Bad'
    );
    check(
      'bot film prefetch payload does not contain emails or admin fields',
      !!filmPrefetch &&
        !filmPrefetch.includes('private-film@example.com') &&
        !filmPrefetch.includes('Internal film note')
    );

    const articleResponse = await middleware(botRequest('/artikel/published-article'));
    const articleHtml = await articleResponse.text();
    check(
      'bot article response embeds <script id="seo-prefetch">',
      articleHtml.includes('<script id="seo-prefetch" type="application/json">')
    );
    const articlePrefetch = /<script id="seo-prefetch" type="application\/json">([\s\S]*?)<\/script>/.exec(
      articleHtml
    )?.[1] || '';
    let articleParsed: any = null;
    try {
      articleParsed = articlePrefetch ? JSON.parse(articlePrefetch) : null;
    } catch {
      articleParsed = null;
    }
    check(
      'bot article prefetch payload is valid, kind=article and matches the URL slug',
      articleParsed?.kind === 'article' &&
        articleParsed?.slug === 'published-article' &&
        articleParsed?.data?.title === 'Published Article Title'
    );
    check(
      'bot article prefetch payload does not contain the author email',
      articlePrefetch.length > 0 && !articlePrefetch.includes('private-author@example.com')
    );
    check(
      'bot prefetch payload escapes <script> content',
      articlePrefetch.length > 0 &&
        !articlePrefetch.includes('</script>') &&
        !articlePrefetch.includes('<script>')
    );
  }

  // --- Person & people routes (TMDB-backed) ---
  {
    const canonicalBase = 'https://www.sotoyfilm.my.id';

    const response = await middleware(botRequest('/person/287-brad-pitt'));
    const html = await response.text();
    const root = getRootContent(html);

    check(
      '/person/:id-slug returns 200 HTML for bots',
      response.status === 200 &&
        (response.headers.get('content-type') || '').includes('text/html')
    );
    check(
      '/person title matches the PersonPage SEOHead wording',
      html.includes('<title>Brad Pitt - Biografi dan Filmografi | Sotoy Film</title>')
    );
    check(
      '/person description comes from the TMDB biography',
      getMetaContent(html, 'description').includes('American actor and film producer')
    );
    check(
      '/person canonical is the canonical id-slug form',
      getCanonicalHref(html) === `${canonicalBase}/person/287-brad-pitt`
    );
    check(
      '/person og:image uses the w500 profile path',
      getOgContent(html, 'og:image') === 'https://image.tmdb.org/t/p/w500/brad-pitt.jpg'
    );
    check('/person og:type is profile', getOgContent(html, 'og:type') === 'profile');
    check(
      '/person sets the noindex, follow x-robots-tag',
      response.headers.get('x-robots-tag') === 'noindex, follow'
    );
    check(
      '/person has a noindex, follow robots meta',
      getMetaContent(html, 'robots') === 'noindex, follow'
    );
    check(
      '/person uses the short HTML cache',
      (response.headers.get('cache-control') || '').includes('s-maxage=60')
    );

    const schemaRaw = getLdJsonRaw(html);
    let schema: any = null;
    try {
      schema = schemaRaw ? JSON.parse(schemaRaw) : null;
    } catch {
      schema = null;
    }

    check(
      '/person JSON-LD is a Person with birth and job data',
      schema?.['@type'] === 'Person' &&
        schema?.name === 'Brad Pitt' &&
        schema?.birthDate === '1963-12-18' &&
        schema?.birthPlace?.name === 'Shawnee, Oklahoma, USA' &&
        schema?.jobTitle === 'Acting' &&
        schema?.url === `${canonicalBase}/person/287-brad-pitt`
    );

    check(
      '/person body has h1, department, biography and known-for credits',
      root.includes('<h1>Brad Pitt</h1>') &&
        root.includes('<p>Acting</p>') &&
        root.includes('American actor and film producer') &&
        root.includes('Fight Club (1999)')
    );
    check('/person body drops adult credits', !root.includes('Adult Credit'));
    check('/person body escapes biography text', !root.includes('<script>'));
  }

  // A mismatched requested slug never changes the canonical and never redirects
  {
    const response = await middleware(botRequest('/person/287-totally-wrong-slug'));
    const html = await response.text();

    check(
      'requested slug mismatch still yields the canonical URL',
      response.status === 200 &&
        response.headers.get('location') === null &&
        getCanonicalHref(html) === 'https://www.sotoyfilm.my.id/person/287-brad-pitt'
    );
  }

  // Script-breaking TMDB text must never escape the JSON-LD script tag
  {
    const response = await middleware(botRequest('/person/31337-xss-person'));
    const html = await response.text();

    const ldRaw = getLdJsonRaw(html);

    let ldSchema: any = null;
    try {
      ldSchema = ldRaw ? JSON.parse(ldRaw) : null;
    } catch {
      ldSchema = null;
    }

    check(
      'script-breaking person JSON-LD cannot close the script tag',
      ldRaw !== '' && !ldRaw.includes('<') && ldRaw.includes('\\u003c')
    );
    check(
      'script-breaking person JSON-LD round-trips to the original text',
      ldSchema?.['@type'] === 'Person' &&
        ldSchema?.name === '</script><b>x</b>' &&
        ldSchema?.description === 'Bio </script><b>x</b> end'
    );
    check(
      'person JSON-LD omits image when profile_path is empty',
      ldSchema !== null && !('image' in ldSchema)
    );
  }

  // /people gets its own metadata plus a linked crawler body
  {
    const response = await middleware(botRequest('/people'));
    const html = await response.text();
    const root = getRootContent(html);

    check(
      '/people returns 200 HTML for bots',
      response.status === 200 &&
        (response.headers.get('content-type') || '').includes('text/html')
    );
    check(
      '/people title matches the PeoplePage SEOHead wording',
      html.includes('<title>Orang Populer - Aktor, Sutradara, dan Kru | Sotoy Film</title>')
    );
    check(
      '/people description matches the PeoplePage SEOHead wording',
      getMetaContent(html, 'description') ===
        'Daftar aktor, sutradara, dan kru film serta series yang sedang ramai dibicarakan minggu ini, lengkap dengan biografi dan filmografi.'
    );
    check(
      '/people canonical points at /people',
      getCanonicalHref(html) === 'https://www.sotoyfilm.my.id/people'
    );
    check(
      '/people body lists popular people as canonical links',
      root.includes('<h1>Orang Populer</h1>') &&
        root.includes('<a href="/person/287-brad-pitt">Brad Pitt</a>') &&
        root.includes('<a href="/person/1245-scarlett-johansson">Scarlett Johansson</a>')
    );
    check(
      '/people does not receive the film/article list payload',
      !html.includes('id="seo-lists"')
    );
    check(
      '/people sets the noindex, follow x-robots-tag',
      response.headers.get('x-robots-tag') === 'noindex, follow'
    );
    check(
      '/people has a noindex, follow robots meta',
      getMetaContent(html, 'robots') === 'noindex, follow'
    );
  }

  // Fall-through cases: the SPA must still load for every failure mode
  {
    const invalidId = await middleware(botRequest('/person/abc'));
    check(
      'invalid person id falls through to safeNext()',
      invalidId.headers.get('x-middleware-next') === '1' && (await invalidId.text()) === ''
    );

    const adult = await middleware(botRequest('/person/55555-adult-person'));
    check(
      'adult person falls through to safeNext()',
      adult.headers.get('x-middleware-next') === '1' && (await adult.text()) === ''
    );

    tmdbMock.person = 'not-found';
    const notFound = await middleware(botRequest('/person/999999-missing-person'));
    tmdbMock.person = 'ok';
    check(
      'TMDB 404 falls through to safeNext()',
      notFound.headers.get('x-middleware-next') === '1' && (await notFound.text()) === ''
    );

    tmdbMock.person = 'timeout';
    const timedOut = await middleware(botRequest('/person/77777-timeout-person'));
    tmdbMock.person = 'ok';
    check(
      'TMDB timeout falls through to safeNext()',
      timedOut.headers.get('x-middleware-next') === '1' && (await timedOut.text()) === ''
    );

    const previousKey = process.env.TMDB_API_KEY;
    delete process.env.TMDB_API_KEY;
    const missingKey = await middleware(botRequest('/person/88888-no-key-person'));
    if (previousKey === undefined) {
      delete process.env.TMDB_API_KEY;
    } else {
      process.env.TMDB_API_KEY = previousKey;
    }
    check(
      'missing TMDB_API_KEY falls through to safeNext()',
      missingKey.headers.get('x-middleware-next') === '1' && (await missingKey.text()) === ''
    );

    const humanResponse = await middleware(
      new Request('https://www.sotoyfilm.my.id/person/287-brad-pitt', {
        method: 'GET',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        },
      })
    );
    check(
      'human UA on /person/:id passes through untouched',
      humanResponse.headers.get('x-middleware-next') === '1' &&
        (await humanResponse.text()) === ''
    );
  }

  // --- Franchise routes (TMDB collection-backed) ---
  {
    const canonicalBase = 'https://www.sotoyfilm.my.id';

    const response = await middleware(botRequest('/franchise/119-the-lord-of-the-rings'));
    const html = await response.text();
    const root = getRootContent(html);

    check(
      '/franchise/:id-slug returns 200 HTML for bots',
      response.status === 200 &&
        (response.headers.get('content-type') || '').includes('text/html')
    );
    check(
      '/franchise title matches the FranchisePage SEOHead wording',
      html.includes('<title>The Lord of the Rings Collection - Semua Film Franchise | Sotoy Film</title>')
    );
    check(
      '/franchise description matches the FranchisePage SEOHead wording',
      getMetaContent(html, 'description') ===
        'Daftar semua film dalam franchise The Lord of the Rings Collection di Sotoy Film, diurutkan berdasarkan tanggal rilis, lengkap dengan Skor Sotoy.'
    );
    check(
      '/franchise canonical is the canonical id-slug form',
      getCanonicalHref(html) === `${canonicalBase}/franchise/119-the-lord-of-the-rings-collection`
    );
    check(
      '/franchise og:image falls back to og-default.png',
      getOgContent(html, 'og:image') === `${canonicalBase}/og-default.png`
    );
    check('/franchise og:type is website', getOgContent(html, 'og:type') === 'website');
    check(
      '/franchise sets the noindex, follow x-robots-tag',
      response.headers.get('x-robots-tag') === 'noindex, follow'
    );
    check(
      '/franchise has a noindex, follow robots meta',
      getMetaContent(html, 'robots') === 'noindex, follow'
    );
    check(
      '/franchise uses the short HTML cache',
      (response.headers.get('cache-control') || '').includes('s-maxage=60')
    );

    const schemaRaw = getLdJsonRaw(html);
    let schema: any = null;
    try {
      schema = schemaRaw ? JSON.parse(schemaRaw) : null;
    } catch {
      schema = null;
    }

    check(
      '/franchise JSON-LD is a BreadcrumbList Home -> name',
      schema?.['@type'] === 'BreadcrumbList' &&
        schema?.itemListElement?.[0]?.name === 'Home' &&
        schema?.itemListElement?.[1]?.name === 'The Lord of the Rings Collection' &&
        schema?.itemListElement?.[1]?.item ===
          `${canonicalBase}/franchise/119-the-lord-of-the-rings-collection`
    );

    check(
      '/franchise body has h1 and an ordered list',
      root.includes('<h1>The Lord of the Rings Collection</h1>') &&
        root.includes('<ol>') &&
        root.includes('</ol>')
    );
    check(
      '/franchise body lists parts with titles and years',
      root.includes('The Fellowship of the Ring (2001)') &&
        root.includes('The Two Towers (2002)') &&
        root.includes('The Return of the King (2003)')
    );
    check(
      '/franchise body sorts parts by release date ascending',
      root.indexOf('Fellowship of the Ring (2001)') <
        root.indexOf('The Two Towers (2002)') &&
        root.indexOf('The Two Towers (2002)') <
          root.indexOf('The Return of the King (2003)')
    );
    check('/franchise body drops adult parts', !root.includes('Adult Part'));
    check(
      '/franchise body has no links to non-existent pages',
      !root.includes('<a ')
    );
    check('/franchise body escapes part titles', !root.includes('<script>'));
  }

  // A mismatched requested slug never changes the canonical and never redirects
  {
    const response = await middleware(botRequest('/franchise/119-totally-wrong-slug'));
    const html = await response.text();

    check(
      'requested franchise slug mismatch still yields the canonical URL',
      response.status === 200 &&
        response.headers.get('location') === null &&
        getCanonicalHref(html) ===
          'https://www.sotoyfilm.my.id/franchise/119-the-lord-of-the-rings-collection'
    );
  }

  // Script-breaking TMDB text must stay escaped in the crawler body
  {
    const response = await middleware(botRequest('/franchise/31337-xss-collection'));
    const html = await response.text();
    const root = getRootContent(html);

    check(
      'script-breaking franchise name and part titles are escaped',
      root.includes('&lt;/script&gt;&lt;b&gt;x&lt;/b&gt;') &&
        !root.includes('</script><b>') &&
        getCanonicalHref(html) ===
          'https://www.sotoyfilm.my.id/franchise/31337-scriptbxb-collection'
    );
  }

  // The matcher must cover /franchise/:path*
  {
    check(
      "middleware matcher includes '/franchise/:path*'",
      Array.isArray(config.matcher) && config.matcher.includes('/franchise/:path*')
    );
  }

  // Fall-through cases: the SPA must still load for every failure mode
  {
    const invalidId = await middleware(botRequest('/franchise/abc'));
    check(
      'invalid franchise id falls through to safeNext()',
      invalidId.headers.get('x-middleware-next') === '1' && (await invalidId.text()) === ''
    );

    const adultOnly = await middleware(botRequest('/franchise/22222-adult-collection'));
    check(
      'adult-only collection falls through to safeNext()',
      adultOnly.headers.get('x-middleware-next') === '1' && (await adultOnly.text()) === ''
    );

    const empty = await middleware(botRequest('/franchise/33333-empty'));
    check(
      'empty collection falls through to safeNext()',
      empty.headers.get('x-middleware-next') === '1' && (await empty.text()) === ''
    );

    tmdbMock.collection = 'not-found';
    const notFound = await middleware(botRequest('/franchise/999999-missing-collection'));
    tmdbMock.collection = 'ok';
    check(
      'TMDB 404 falls through to safeNext()',
      notFound.headers.get('x-middleware-next') === '1' && (await notFound.text()) === ''
    );

    tmdbMock.collection = 'timeout';
    const timedOut = await middleware(botRequest('/franchise/77777-timeout-collection'));
    tmdbMock.collection = 'ok';
    check(
      'TMDB timeout falls through to safeNext()',
      timedOut.headers.get('x-middleware-next') === '1' && (await timedOut.text()) === ''
    );

    const previousKey = process.env.TMDB_API_KEY;
    delete process.env.TMDB_API_KEY;
    const missingKey = await middleware(botRequest('/franchise/88888-no-key-collection'));
    if (previousKey === undefined) {
      delete process.env.TMDB_API_KEY;
    } else {
      process.env.TMDB_API_KEY = previousKey;
    }
    check(
      'missing TMDB_API_KEY falls through to safeNext()',
      missingKey.headers.get('x-middleware-next') === '1' && (await missingKey.text()) === ''
    );

    const humanResponse = await middleware(
      new Request('https://www.sotoyfilm.my.id/franchise/119-the-lord-of-the-rings', {
        method: 'GET',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        },
      })
    );
    check(
      'human UA on /franchise/:id passes through untouched',
      humanResponse.headers.get('x-middleware-next') === '1' &&
        (await humanResponse.text()) === ''
    );
  }

  // Unpublished articles fail closed with a noindex 404
  {
    const response = await middleware(botRequest('/artikel/draft-article'));
    const body = await response.text();

    check(
      'unpublished article returns a noindex 404',
      response.status === 404 &&
        response.headers.get('cache-control') === 'no-store' &&
        response.headers.get('x-robots-tag') === 'noindex, follow' &&
        response.headers.get('x-middleware-next') === null
    );
    check(
      'unpublished article body does not leak draft content',
      !body.includes('Draft Article Title') && !body.includes('Draft excerpt')
    );
  }

  // Static list routes expose exactly one tag set and one canonical URL
  {
    const canonicals: string[] = [];

    for (const path of ['/', '/film-database']) {
      const response = await middleware(botRequest(path));
      const html = await response.text();
      const expectedCanonical =
        path === '/' ? 'https://www.sotoyfilm.my.id' : `https://www.sotoyfilm.my.id${path}`;
      const canonical = getCanonicalHref(html);

      expectSingleSeoTagSet(path, html, check);
      check(`${path} canonical points at the clean route`, canonical === expectedCanonical);
      check(
        `${path} uses the short HTML cache`,
        response.headers.get('cache-control') ===
          'public, s-maxage=60, stale-while-revalidate=300'
      );
      if (path === '/film-database') {
        check(
          '/film-database sets the noindex, follow x-robots-tag',
          response.headers.get('x-robots-tag') === 'noindex, follow'
        );
        check(
          '/film-database has a noindex, follow robots meta',
          getMetaContent(html, 'robots') === 'noindex, follow'
        );
      } else {
        check(
          '/ keeps the indexable x-robots-tag',
          response.headers.get('x-robots-tag') === 'all' &&
            getMetaContent(html, 'robots') === ''
        );
      }
      canonicals.push(canonical);
    }

    check(
      '/ and /film-database have distinct canonicals',
      canonicals.length === 2 && canonicals[0] !== canonicals[1]
    );
  }

  // About + Editorial Guidelines crawler bodies and structured data
  {
    const aboutResponse = await middleware(botRequest('/tentang-kami'));
    const aboutHtml = await aboutResponse.text();
    const aboutRoot = getRootContent(aboutHtml);
    const aboutSchema = JSON.parse(getLdJsonRaw(aboutHtml));

    check('bot /tentang-kami returns 200', aboutResponse.status === 200);
    check(
      'bot /tentang-kami has exactly one h1',
      countMatches(aboutRoot, /<h1\b/gi) === 1 &&
        aboutRoot.includes('<h1>Media film dan pop-culture dari Indonesia</h1>')
    );
    check(
      'bot /tentang-kami renders every section heading',
      [
        'Siapa di balik Sotoy Film',
        'Kenapa namanya Sotoy Film',
        'Apa yang kami tulis',
        'Tim redaksi',
        'Komunitas',
        'Hubungi kami',
      ].every(heading => aboutRoot.includes(`<h2>${heading}</h2>`))
    );
    check(
      'bot /tentang-kami renders the exact editorial copy',
      aboutRoot.includes(
        '<p>Sotoy Film membahas film, serial, animasi, anime, dan peralatan sinema untuk penonton Indonesia. Kami menulis berita yang dicek ke sumbernya, review dengan skor yang bisa dipertanggungjawabkan, dan tulisan Film Studies tentang cara film dibuat.</p>'
      ) &&
        aboutRoot.includes(
          '<p>Di Indonesia, &quot;sotoy&quot; artinya sok tahu. Kami memakainya dengan sengaja: setiap penonton punya pendapat soal film yang ia tonton, dan pendapat itu layak didengar. Bedanya, di sini pendapat harus disertai alasan.</p>'
        ) &&
        aboutRoot.includes(
          '<p>Kamu bisa memberi Skor Sotoy, menulis buzz, dan menyimpan watchlist. Perannya: Warga Sotoy, Kritikus Sotoy, Penulis, dan Admin &amp; Moderasi.</p>'
        )
    );
    check(
      'bot /tentang-kami links all five redaksi profiles',
      [
        'CsG2CY2TaIZmG7yuPfzAxmRYrlY2',
        'QkNGf1ZfhsMyUEk90a6Iz8ZplZS2',
        '4kN1JktShRNalIa7mY5f17NcjhF2',
        'CFYzpNdVpFPc3tiqVR7o11Zx2he2',
        'T3SXkLrZRphyJiM2Ss92yReY1Dz1',
      ].every(id => aboutRoot.includes(`href="/user/${id}"`))
    );
    check(
      'bot /tentang-kami links to the editorial guidelines',
      aboutRoot.includes('href="/pedoman-redaksi"')
    );
    check(
      'bot /tentang-kami body keeps balanced tags',
      hasBalancedTags(aboutRoot)
    );
    check(
      'bot /tentang-kami title and description match the static config',
      aboutHtml.includes(
        '<title>Tentang Sotoy Film - Media Film dan Pop-Culture Indonesia</title>'
      ) &&
        getMetaContent(aboutHtml, 'description') ===
          'Sotoy Film adalah media film dan pop-culture dari Indonesia: berita, review, dan Film Studies, didirikan oleh Tony Tofani.'
    );
    check(
      'bot /tentang-kami canonical is /tentang-kami',
      getCanonicalHref(aboutHtml) === 'https://www.sotoyfilm.my.id/tentang-kami'
    );
    check(
      'bot /tentang-kami JSON-LD is an AboutPage with a NewsMediaOrganization',
      aboutSchema?.['@type'] === 'AboutPage' &&
        aboutSchema?.mainEntity?.['@type'] === 'NewsMediaOrganization' &&
        aboutSchema?.mainEntity?.name === 'Sotoy Film' &&
        aboutSchema?.mainEntity?.url === 'https://www.sotoyfilm.my.id' &&
        aboutSchema?.mainEntity?.logo?.url ===
          'https://www.sotoyfilm.my.id/sotoy-logo-full.webp' &&
        aboutSchema?.mainEntity?.founder?.name === 'Tony Tofani' &&
        aboutSchema?.mainEntity?.founder?.url ===
          'https://www.sotoyfilm.my.id/user/CsG2CY2TaIZmG7yuPfzAxmRYrlY2' &&
        aboutSchema?.mainEntity?.sameAs?.includes('https://www.instagram.com/sotoyfilm.id') &&
        aboutSchema?.mainEntity?.sameAs?.includes('https://www.tiktok.com/@sotoyfilmid') &&
        aboutSchema?.mainEntity?.contactPoint?.email === 'admin.sotoyfilm@gmail.com'
    );

    const aboutAliasResponse = await middleware(botRequest('/about-us'));
    const aboutAliasHtml = await aboutAliasResponse.text();
    check(
      '/about-us canonical points at /tentang-kami',
      getCanonicalHref(aboutAliasHtml) === 'https://www.sotoyfilm.my.id/tentang-kami'
    );

    const guidelinesResponse = await middleware(botRequest('/pedoman-redaksi'));
    const guidelinesHtml = await guidelinesResponse.text();
    const guidelinesRoot = getRootContent(guidelinesHtml);

    check('bot /pedoman-redaksi returns 200', guidelinesResponse.status === 200);
    check(
      'bot /pedoman-redaksi has exactly one h1',
      countMatches(guidelinesRoot, /<h1\b/gi) === 1 &&
        guidelinesRoot.includes('<h1>Pedoman Redaksi</h1>')
    );
    check(
      'bot /pedoman-redaksi renders every section heading',
      [
        'Berita',
        'Review',
        'Film Studies',
        'Opini',
        'Koreksi',
        'Sponsor, afiliasi, dan iklan',
      ].every(heading => guidelinesRoot.includes(`<h2>${heading}</h2>`))
    );
    check(
      'bot /pedoman-redaksi renders the exact editorial copy',
      guidelinesRoot.includes(
        '<li>Tanggal terbit selalu tampil. Pembaruan substansial diberi catatan &quot;Diperbarui&quot; beserta tanggalnya.</li>'
      ) &&
        guidelinesRoot.includes(
          '<li>Skor Sotoy 1 sampai 10: 1-2 Bencana Sinematik, 3-4 Kurang Matang, 5-6 Solid &amp; Layak Tonton, 7-8 Sangat Direkomendasikan, 9-10 Mahakarya Abadi. Sponsor tidak memengaruhi skor.</li>'
        ) &&
        guidelinesRoot.includes(
          '<p>Temukan kesalahan? Kirim ke admin.sotoyfilm@gmail.com dengan subjek &quot;Koreksi&quot;. Kesalahan substansial diperbaiki dan dicatat dengan tanggal.</p>'
        ) &&
        guidelinesRoot.includes(
          '<li>Saat ini Sotoy Film belum menayangkan iklan. Bila nanti ada, iklan dipisahkan dari konten redaksi dan dicatat di halaman ini.</li>'
        )
    );
    check(
      'bot /pedoman-redaksi keeps the updated note',
      guidelinesRoot.includes('Terakhir diperbarui: November 2026.')
    );
    check(
      'bot /pedoman-redaksi body keeps balanced tags',
      hasBalancedTags(guidelinesRoot)
    );
    check(
      'bot /pedoman-redaksi title and description match the static config',
      guidelinesHtml.includes(
        '<title>Pedoman Redaksi Sotoy Film - Cara Kami Menulis dan Menilai</title>'
      ) &&
        getMetaContent(guidelinesHtml, 'description') ===
          'Cara Sotoy Film memilih sumber, menulis berita, menilai review, mengoreksi kesalahan, dan mengungkap sponsor serta afiliasi.'
    );
    check(
      'bot /pedoman-redaksi canonical is /pedoman-redaksi',
      getCanonicalHref(guidelinesHtml) === 'https://www.sotoyfilm.my.id/pedoman-redaksi'
    );

    const forbidden = [
      'tonytofanii27',
      'eksposurmedia',
      'tetradicinema27',
      'next5.basketball',
      'gamail',
    ];
    check(
      'About and guidelines bot HTML never leak private strings',
      forbidden.every(
        value => !aboutHtml.includes(value) && !aboutAliasHtml.includes(value) && !guidelinesHtml.includes(value)
      )
    );

    // Privacy Policy crawler body uses the same shared-content pattern.
    const privacyResponse = await middleware(botRequest('/kebijakan-privasi'));
    const privacyHtml = await privacyResponse.text();
    const privacyRoot = getRootContent(privacyHtml);
    const privacyHeadings = [
      '1. Informasi yang Kami Kumpulkan',
      '2. Bagaimana Kami Menggunakan Informasi Anda',
      '3. Kontrol dan Hak Privasi Anda',
      '4. Penyimpanan Lokal Browser (Local Storage &amp; Cache)',
      '5. Cookie dan Pilihan Anda',
      '6. Iklan',
      '7. Afiliasi dan Konten Sponsor',
      '8. Penyimpanan dan Transfer Data',
      '9. Anak-anak',
      '10. Perubahan Kebijakan',
      '11. Hubungi Petugas Perlindungan Data',
    ];
    const renderedPrivacyHeadings = Array.from(
      privacyRoot.matchAll(/<h2>([\s\S]*?)<\/h2>/g),
      match => match[1]
    );

    check('bot /kebijakan-privasi returns 200', privacyResponse.status === 200);
    check(
      'bot /kebijakan-privasi has exactly one h1',
      countMatches(privacyRoot, /<h1\b/gi) === 1 &&
        privacyRoot.includes('<h1>Kebijakan Privasi (Privacy Policy)</h1>')
    );
    check(
      'bot /kebijakan-privasi renders all 11 section h2s in order',
      renderedPrivacyHeadings.length === privacyHeadings.length &&
        renderedPrivacyHeadings.every((heading, index) => heading === privacyHeadings[index])
    );
    check(
      'bot /kebijakan-privasi header uses the updated effective date and version',
      privacyRoot.includes('<p>Berlaku efektif sejak: 28 November 2026</p>') &&
        privacyRoot.includes('<p>Versi Dokumen: 2.5.1</p>') &&
        !privacyRoot.includes('3 November 2026') &&
        !privacyRoot.includes('2.4.0')
    );
    check(
      'bot /kebijakan-privasi renders the two new collection bullets',
      privacyRoot.includes(
        '<li><strong>Analitik Tambahan:</strong> Kami juga memakai Vercel Analytics dan Vercel Speed Insights untuk mengukur jumlah kunjungan dan kecepatan halaman secara agregat.</li>'
      ) &&
        privacyRoot.includes(
          '<li><strong>Video Tersemat:</strong> Trailer dan video dari YouTube dimuat dalam mode privasi-ditingkatkan (youtube-nocookie.com). Saat Anda memutarnya, YouTube dapat menerima data dari browser Anda sesuai kebijakannya.</li>'
        )
    );
    check(
      'bot /kebijakan-privasi renders the five new sections with their links',
      privacyRoot.includes(
        '<p>Cookie dan pengenal serupa dipakai untuk menjalankan situs (login, tema), mengukur kunjungan (Google Analytics), dan, bila nanti ada, menayangkan iklan. Anda dapat menghapus atau memblokir cookie lewat pengaturan browser, atau memakai Google Analytics Opt-out Browser Add-on. Sebagian fitur mungkin tidak berfungsi tanpa cookie esensial. Saat pertama kali berkunjung, Anda dapat menerima atau menolak cookie analitik lewat banner di bagian bawah layar. Pilihan itu dapat diubah kapan saja lewat tautan &quot;Pengaturan cookie&quot; di footer.</p>'
      ) &&
        privacyRoot.includes(
          '<p>Saat ini Sotoy Film belum menayangkan iklan. Bila kami menayangkan iklan lewat Google AdSense, Google dan mitra iklannya dapat memakai cookie untuk menampilkan iklan berdasarkan kunjungan Anda ke situs ini dan situs lain. Anda dapat mengelola atau menonaktifkan iklan yang dipersonalisasi di <a href="https://adssettings.google.com" rel="noopener">adssettings.google.com</a>. Kami akan memperbarui halaman ini sebelum iklan tayang.</p>'
        ) &&
        privacyRoot.includes(
          '<p>Sebagian tautan dapat berupa tautan afiliasi: bila Anda membeli lewat tautan itu, kami dapat menerima komisi tanpa biaya tambahan bagi Anda, dan mitra dapat memakai cookie untuk mencatat pembelian. Tautan afiliasi dan konten berbayar selalu diberi tanda (lihat <a href="/pedoman-redaksi">Pedoman Redaksi</a>).</p>'
        ) &&
        privacyRoot.includes(
          '<p>Layanan yang kami pakai (Firebase/Google, Vercel, Google Analytics) dapat memproses data di server di luar Indonesia. Data akun disimpan selama akun aktif. Setelah Anda meminta penghapusan akun, data akun dan konten Anda dihapus dalam waktu paling lama 30 hari, kecuali data yang wajib kami simpan menurut hukum.</p>'
        ) &&
        privacyRoot.includes(
          '<p>Sotoy Film tidak ditujukan bagi anak di bawah 13 tahun, dan kami tidak sengaja mengumpulkan data pribadi mereka. Bila Anda mengetahui anak di bawah usia itu memiliki akun, hubungi kami di admin.sotoyfilm@gmail.com agar akun tersebut kami hapus.</p>'
        ) &&
        privacyRoot.includes(
          '<p>Bila ada perubahan material, kami memperbarui tanggal di atas dan mencatatnya di halaman ini.</p>'
        )
    );
    check(
      'bot /kebijakan-privasi contact box is unchanged',
      privacyRoot.includes('<p><strong>Email:</strong> admin.sotoyfilm@gmail.com</p>') &&
        privacyRoot.includes(
          '<p><strong>Subjek:</strong> Permohonan Hak Privasi Pengguna Sotoy Film</p>'
        )
    );
    const privacyEmails = privacyRoot.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) || [];
    check(
      'bot /kebijakan-privasi only exposes the public email address',
      privacyEmails.length > 0 &&
        privacyEmails.every(email => email === 'admin.sotoyfilm@gmail.com')
    );
    check('bot /kebijakan-privasi body keeps balanced tags', hasBalancedTags(privacyRoot));
    check(
      'bot /kebijakan-privasi title, description and canonical match the static config',
      privacyHtml.includes('<title>Kebijakan Privasi - Sotoy Film</title>') &&
        getMetaContent(privacyHtml, 'description') ===
          'Komitmen kami dalam melindungi privasi, data pribadi, dan keamanan akun pengunjung Sotoy Film.' &&
        getCanonicalHref(privacyHtml) === 'https://www.sotoyfilm.my.id/kebijakan-privasi'
    );
    check(
      'privacy bot HTML never leaks private strings',
      forbidden.every(value => !privacyHtml.includes(value))
    );

    const privacyAliasResponse = await middleware(botRequest('/privacy-policy'));
    const privacyAliasHtml = await privacyAliasResponse.text();
    check(
      'bot /privacy-policy serves the same structured body',
      getRootContent(privacyAliasHtml) === privacyRoot
    );
    check(
      '/privacy-policy canonical points at /kebijakan-privasi',
      getCanonicalHref(privacyAliasHtml) === 'https://www.sotoyfilm.my.id/kebijakan-privasi'
    );

    // Business contact page reuses the shared content module for its crawler body.
    const businessResponse = await middleware(botRequest('/kontak-bisnis'));
    const businessHtml = await businessResponse.text();
    const businessRoot = getRootContent(businessHtml);
    const policyBullets = BUSINESS_POLICY_SECTION.bullets ?? [];

    check('bot /kontak-bisnis returns 200', businessResponse.status === 200);
    check(
      'bot /kontak-bisnis has exactly one h1',
      countMatches(businessRoot, /<h1\b/gi) === 1 &&
        businessRoot.includes('<h1>Kerja sama dengan Sotoy Film</h1>')
    );
    check(
      'bot /kontak-bisnis renders the collaboration formats and policy heading',
      BUSINESS_COLLABORATION_FORMATS.every(format =>
        businessRoot.includes(`<h2>${escapeHtml(format.heading)}</h2>`)
      ) && businessRoot.includes(`<h2>${escapeHtml(BUSINESS_POLICY_SECTION.heading)}</h2>`)
    );
    check(
      'bot /kontak-bisnis renders all six policy bullets',
      policyBullets.length === 6 &&
        policyBullets.every(bullet => businessRoot.includes(`<li>${escapeHtml(bullet)}</li>`))
    );
    check(
      'bot /kontak-bisnis links to /pedoman-redaksi from the policy section',
      businessRoot.includes('<a href="/pedoman-redaksi">Baca Pedoman Redaksi</a>')
    );
    check(
      'bot /kontak-bisnis mentions the public contact email',
      businessRoot.includes('admin.sotoyfilm@gmail.com')
    );
    check('bot /kontak-bisnis body keeps balanced tags', hasBalancedTags(businessRoot));
    check(
      'bot /kontak-bisnis title and description match the static config',
      businessHtml.includes('<title>Kontak &amp; Kemitraan Bisnis - Sotoy Film</title>') &&
        getMetaContent(businessHtml, 'description') ===
          'Kerja sama editorial, liputan festival, sponsorship, dan iklan di Sotoy Film. Label sponsor serta tautan afiliasi selalu diungkapkan kepada pembaca.'
    );
    expectSingleSeoTagSet('bot /kontak-bisnis', businessHtml, check);
    check(
      'bot /kontak-bisnis canonical is /kontak-bisnis',
      getCanonicalHref(businessHtml) === 'https://www.sotoyfilm.my.id/kontak-bisnis'
    );

    // The English alias now consolidates on /kontak-bisnis in a single hop for
    // both crawlers and humans, before any bot body is rendered.
    const businessAliasResponse = await middleware(botRequest('/business-inquiries'));
    check(
      'bot /business-inquiries is a single-hop 301 to /kontak-bisnis',
      businessAliasResponse.status === 301 &&
        businessAliasResponse.headers.get('location') === '/kontak-bisnis'
    );
    check(
      'bot /business-inquiries 301 has no body',
      (await businessAliasResponse.text()) === ''
    );

    const joinedPolicyText = policyBullets.join(' ').toLowerCase();
    const forbiddenSponsorClaims = ['memengaruhi skor', 'menentukan skor', 'mengubah skor'];
    check(
      'business policy bullets contain no forbidden sponsor claims',
      forbiddenSponsorClaims.every(claim => !joinedPolicyText.includes(claim))
    );
    const guidelinesSponsorBullets =
      EDITORIAL_GUIDELINES_CONTENT.sections.find(
        section => section.id === 'sponsor-afiliasi-dan-iklan'
      )?.bullets ?? [];
    check(
      'business policy keeps sponsor-score independence consistent with Pedoman Redaksi',
      guidelinesSponsorBullets.some(bullet =>
        bullet.includes('Sponsor tidak memengaruhi isi redaksi maupun skor')
      ) &&
        joinedPolicyText.includes('sponsor tidak menentukan isi redaksi') &&
        joinedPolicyText.includes('maupun skor')
    );

    const humanHeaders = {
      'user-agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    };
    for (const path of [
      '/tentang-kami',
      '/about-us',
      '/pedoman-redaksi',
      '/kebijakan-privasi',
      '/privacy-policy',
      '/kontak-bisnis',
    ]) {
      const response = await middleware(
        new Request(`https://www.sotoyfilm.my.id${path}`, { method: 'GET', headers: humanHeaders })
      );
      check(
        `human UA on ${path} passes through untouched`,
        response.headers.get('x-middleware-next') === '1' && (await response.text()) === ''
      );
    }

    const termsResponse = await middleware(botRequest('/syarat-ketentuan'));
    const termsHtml = await termsResponse.text();
    check(
      'bot /syarat-ketentuan keeps its metadata title',
      termsResponse.status === 200 &&
        termsHtml.includes('<title>Syarat &amp; Ketentuan Layanan - Sotoy Film</title>')
    );
  }

  // Static bot bodies for Terms, Community, and Watch Next
  {
    const pages = [
      {
        path: '/syarat-ketentuan',
        h1: 'Syarat & Ketentuan (Terms & Conditions)',
      },
      {
        path: '/komunitas',
        h1: 'Komunitas Film & Diskusi Buzz Sinema',
      },
      {
        path: '/rekomendasi-film',
        h1: 'Rekomendasi Film Sesuai Mood & Platform Streaming',
      },
      {
        path: '/kriteria-kritikus',
        h1: 'Kriteria & Panduan Penilaian Kurator Kritikus',
      },
      {
        path: '/gabung-kritikus',
        h1: 'Program Kurator Kritikus Film Terverifikasi',
      },
    ];

    const pageHtml: Record<string, string> = {};

    for (const page of pages) {
      const response = await middleware(botRequest(page.path));
      const html = await response.text();
      pageHtml[page.path] = html;
      const root = getRootContent(html);
      const robotsMeta = getMetaContent(html, 'robots');

      check(`${page.path} bot body returns 200`, response.status === 200);
      check(
        `${page.path} bot body has exactly one h1`,
        countMatches(root, /<h1\b/gi) === 1 &&
          root.includes(`<h1>${escapeHtml(page.h1)}</h1>`)
      );
      check(
        `${page.path} bot body has the site nav and footer chrome`,
        root.includes('aria-label="Navigasi situs"') &&
          root.includes('aria-label="Footer situs"')
      );
      check(
        `${page.path} chrome links every nav and footer target`,
        [...SITE_NAV_LINKS, ...SITE_FOOTER_LINKS].every(link =>
          root.includes(`href="${link.href}"`)
        )
      );
      check(
        `${page.path} has exactly one self canonical`,
        countMatches(html, /rel=["']canonical["']/gi) === 1 &&
          getCanonicalHref(html) === `https://www.sotoyfilm.my.id${page.path}`
      );
      check(
        `${page.path} is not noindex in the meta tag or X-Robots-Tag`,
        !robotsMeta.includes('noindex') &&
          response.headers.get('x-robots-tag') === 'all'
      );
    }

    const termsRoot = getRootContent(pageHtml['/syarat-ketentuan']);
    check(
      'terms body carries the component summary and all five section headings',
      termsRoot.includes('Kode Etik Komunitas Warga Sotoy') &&
        [
          '1. Hak Cipta & Kepemilikan Materi',
          '2. Aturan Spoiler & Tata Krama Ulasan',
          '3. Integritas Sistem Skor Sotoy & Anti-Review Bombing',
          '4. Kewenangan Moderasi & Penegakan Sanksi',
          '5. Hukum yang Berlaku',
        ].every(heading => termsRoot.includes(`<h2>${escapeHtml(heading)}</h2>`))
    );
    check(
      'terms body keeps the component effective date and governing-law sentence',
      termsRoot.includes('Terakhir Diperbarui: September 2026') &&
        termsRoot.includes('Undang-Undang Informasi dan Transaksi Elektronik (UU ITE)')
    );

    const communityRoot = getRootContent(pageHtml['/komunitas']);
    check(
      'community body describes Buzz, the leaderboard, and discussion etiquette',
      communityRoot.includes('Sotoy Buzz adalah ruang diskusi terbuka') &&
        communityRoot.includes('feed Untukmu, plus Mengikuti setelah masuk') &&
        communityRoot.includes('Sotoy Leaderboard') &&
        communityRoot.includes('#spoiler')
    );
    check(
      'community body links the newest published article already in the list payload',
      communityRoot.includes('href="/artikel/published-article"')
    );

    const recommendationsRoot = getRootContent(pageHtml['/rekomendasi-film']);
    check(
      'Watch Next body keeps the Indonesian intro, rows, and Surprise me copy',
      recommendationsRoot.includes(
        'Pilih mood, pilih platform, tekan play — dari tontonan santai sampai film yang bikin mikir.'
      ) &&
        recommendationsRoot.includes('Press Play Tonight') &&
        recommendationsRoot.includes('Surprise me') &&
        !recommendationsRoot.includes('Pick a mood, pick a platform, press play.')
    );
    check(
      'Watch Next body links the public category hubs',
      ['movies', 'series', 'animation', 'cinema-gear', 'film-studies'].every(
        slug => recommendationsRoot.includes(`href="/kategori/${slug}"`)
      )
    );

    const criteriaRoot = getRootContent(pageHtml['/kriteria-kritikus']);
    check(
      'critic criteria body carries the intro, section headings, and criteria list items',
      criteriaRoot.includes(`<p>${escapeHtml(CRITIC_CRITERIA_CONTENT.intro[0])}</p>`) &&
        CRITIC_CRITERIA_CONTENT.sections.every(section =>
          criteriaRoot.includes(`<h2>${escapeHtml(section.heading)}</h2>`)
        ) &&
        CRITIC_CRITERIA_CONTENT.sections.every(section =>
          (section.bullets ?? []).every(bullet =>
            criteriaRoot.includes(`<li>${escapeHtml(bullet)}</li>`)
          )
        )
    );
    check(
      'critic criteria body links to /gabung-kritikus',
      criteriaRoot.includes(
        `<a href="/gabung-kritikus">${escapeHtml('Siap Bergabung? Kembali ke Form Pengajuan')}</a>`
      )
    );
    check('critic criteria body keeps balanced tags', hasBalancedTags(criteriaRoot));

    const criticSubmissionRoot = getRootContent(pageHtml['/gabung-kritikus']);
    check(
      'critic submission body carries the intro, program description, and form fields',
      criticSubmissionRoot.includes(
        `<p>${escapeHtml(CRITIC_SUBMISSION_CONTENT.intro[0])}</p>`
      ) &&
        criticSubmissionRoot.includes('<h2>Tentang Kritikus Sotoy</h2>') &&
        CRITIC_SUBMISSION_CONTENT.sections
          .find(section => section.id === 'tentang-kritikus-sotoy')
          ?.paragraphs?.every(paragraph =>
            criticSubmissionRoot.includes(`<p>${escapeHtml(paragraph)}</p>`)
          ) &&
        criticSubmissionRoot.includes('<h2>Formulir Pendaftaran</h2>') &&
        Object.values(CRITIC_SUBMISSION_FORM_LABELS).every(label =>
          criticSubmissionRoot.includes(`<li>${escapeHtml(label)}</li>`)
        ) &&
        criticSubmissionRoot.includes(`<li>${escapeHtml(CRITIC_SUBMISSION_SUBMIT_LABEL)}</li>`) &&
        criticSubmissionRoot.includes(`<p>${escapeHtml(CRITIC_SUBMISSION_AGREEMENT)}</p>`)
    );
    check(
      'critic submission body links to /kriteria-kritikus',
      criticSubmissionRoot.includes(
        '<a href="/kriteria-kritikus">Baca Criteria Code Kami</a>'
      )
    );
    check(
      'critic submission body keeps balanced tags',
      hasBalancedTags(criticSubmissionRoot)
    );
  }

  // The four pre-existing legal/static bodies are unchanged
  {
    const unchangedPages = [
      {
        path: '/tentang-kami',
        h1: 'Media film dan pop-culture dari Indonesia',
        phrase: 'Sotoy Film membahas film, serial, animasi, anime',
      },
      {
        path: '/pedoman-redaksi',
        h1: 'Pedoman Redaksi',
        phrase: 'Kami mengutamakan sumber primer',
      },
      {
        path: '/kebijakan-privasi',
        h1: 'Kebijakan Privasi (Privacy Policy)',
        phrase: 'Sotoy Film menghargai privasi setiap pengguna',
      },
      {
        path: '/kontak-bisnis',
        h1: 'Kerja sama dengan Sotoy Film',
        phrase: 'Sotoy Film menerima kerja sama dengan rumah produksi',
      },
    ];

    for (const page of unchangedPages) {
      const root = getRootContent(
        await (await middleware(botRequest(page.path))).text()
      );
      check(
        `${page.path} keeps its existing h1 and body copy`,
        countMatches(root, /<h1\b/gi) === 1 &&
          root.includes(`<h1>${escapeHtml(page.h1)}</h1>`) &&
          root.includes(page.phrase)
      );
    }
  }

  // Every known category has a distinct description and canonical URL
  {
    const categoryNames = ['movies', 'series', 'animation', 'cinema-gear', 'film-studies'];
    const descriptions = new Set<string>();
    const canonicals = new Set<string>();

    for (const category of categoryNames) {
      const path = `/kategori/${category}`;
      const response = await middleware(botRequest(path));
      const html = await response.text();
      const description = getMetaContent(html, 'description');
      const canonical = getCanonicalHref(html);

      expectSingleSeoTagSet(path, html, check);
      check(`${path} has a non-empty description`, description.length > 0);
      check(
        `${path} canonical matches the category URL`,
        canonical === `https://www.sotoyfilm.my.id${path}`
      );

      descriptions.add(description);
      canonicals.add(canonical);
    }

    check(
      'category descriptions are all distinct',
      descriptions.size === categoryNames.length
    );
    check('category canonicals are all distinct', canonicals.size === categoryNames.length);
  }

  // Category crawler bodies + count-based indexability
  {
    const categoryArticle = (id: string, category: string, subCategory: string) => ({
      name: `projects/gen-lang-client-0523736875/databases/ai-studio-sotoyfilm-256095db-0c8b-47c2-a6bf-e7c4f8d7cfd3/documents/articles/${id}`,
      fields: {
        id: { stringValue: id },
        title: { stringValue: `Article ${id}` },
        slug: { stringValue: id },
        status: { stringValue: 'published' },
        category: { stringValue: category },
        subCategory: { stringValue: subCategory },
        publishedAt: { stringValue: '2026-10-20T09:30:00.000Z' },
        publishedAtTimestamp: { stringValue: '2026-10-20T09:30:00.000Z' },
      },
    });

    const robotsOf = (response: Response, html: string) => ({
      meta: getMetaContent(html, 'robots'),
      header: response.headers.get('x-robots-tag'),
    });

    // Default fixture: exactly one published movies/reviews article.
    clearSeoListsCache();
    articleListOverride.documents = null;

    const hubResponse = await middleware(botRequest('/kategori/movies'));
    const hubHtml = await hubResponse.text();
    const hubRoot = getRootContent(hubHtml);
    const movies = CATEGORY_CONTENT.movies;

    check('bot /kategori/movies returns 200', hubResponse.status === 200);
    check(
      'bot /kategori/movies has exactly one h1 with the display name',
      countMatches(hubRoot, /<h1\b/gi) === 1 && hubRoot.includes('<h1>Movies</h1>')
    );
    check(
      'bot /kategori/movies renders every shared intro paragraph',
      movies.intro.length > 0 &&
        movies.intro.every(paragraph =>
          hubRoot.includes(`<p>${escapeHtml(paragraph)}</p>`)
        )
    );
    check(
      'bot /kategori/movies links every sub-category',
      CATEGORY_SLUGS.movies.every(sub =>
        hubRoot.includes(`href="/kategori/movies/${sub}"`)
      )
    );
    check(
      'bot /kategori/movies lists the published article with the shared slug rule',
      hubRoot.includes('href="/artikel/published-article"')
    );
    check(
      'bot /kategori/movies has exactly one canonical',
      countMatches(hubHtml, /rel=["']canonical["']/gi) === 1 &&
        getCanonicalHref(hubHtml) === 'https://www.sotoyfilm.my.id/kategori/movies'
    );
    check(
      'bot category title comes from the shared content module',
      hubHtml.includes(`<title>${escapeHtml(movies.title)}</title>`)
    );
    check(
      'bot category description comes from the shared content module',
      getMetaContent(hubHtml, 'description') === movies.description
    );
    check('bot /kategori/movies body keeps balanced tags', hasBalancedTags(hubRoot));

    const hubOneRobots = robotsOf(hubResponse, hubHtml);
    check(
      'hub with 1 article is noindex in meta and X-Robots-Tag',
      hubOneRobots.meta === 'noindex, follow' &&
        hubOneRobots.header === 'noindex, follow'
    );

    // Three published articles in one sub-category: the sub count equals the
    // hub total, so the hub qualifies but the duplicate sub-page does not.
    articleListOverride.documents = [
      categoryArticle('eq-1', 'movies', 'reviews'),
      categoryArticle('eq-2', 'movies', 'reviews'),
      categoryArticle('eq-3', 'movies', 'reviews'),
    ];
    clearSeoListsCache();

    const hubThreeResponse = await middleware(botRequest('/kategori/movies'));
    const hubThreeHtml = await hubThreeResponse.text();
    const hubThreeRobots = robotsOf(hubThreeResponse, hubThreeHtml);
    check(
      'hub with 3 articles is indexable (meta and header agree)',
      hubThreeRobots.meta === '' && hubThreeRobots.header === 'all'
    );

    const subEqualResponse = await middleware(botRequest('/kategori/movies/reviews'));
    const subEqualHtml = await subEqualResponse.text();
    const subEqualRoot = getRootContent(subEqualHtml);
    const subEqualRobots = robotsOf(subEqualResponse, subEqualHtml);
    check(
      'sub-category whose count equals the hub total is noindex',
      subEqualRobots.meta === 'noindex, follow' &&
        subEqualRobots.header === 'noindex, follow'
    );
    check(
      'sub-category bot body has one h1 and no hub intro',
      countMatches(subEqualRoot, /<h1\b/gi) === 1 &&
        subEqualRoot.includes('<h1>Ulasan Movies</h1>') &&
        !movies.intro.some(paragraph => subEqualRoot.includes(paragraph))
    );

    // Four hub articles split 3 reviews + 1 news: both hub and sub qualify.
    articleListOverride.documents = [
      categoryArticle('ok-1', 'movies', 'reviews'),
      categoryArticle('ok-2', 'movies', 'reviews'),
      categoryArticle('ok-3', 'movies', 'reviews'),
      categoryArticle('ok-4', 'movies', 'news'),
    ];
    clearSeoListsCache();

    const hubFourResponse = await middleware(botRequest('/kategori/movies'));
    const hubFourHtml = await hubFourResponse.text();
    const hubFourRobots = robotsOf(hubFourResponse, hubFourHtml);
    check(
      'hub with 4 articles stays indexable',
      hubFourRobots.meta === '' && hubFourRobots.header === 'all'
    );

    const subQualifiedResponse = await middleware(botRequest('/kategori/movies/reviews'));
    const subQualifiedHtml = await subQualifiedResponse.text();
    const subQualifiedRobots = robotsOf(subQualifiedResponse, subQualifiedHtml);
    check(
      'sub-category with 3 of 4 hub articles is indexable',
      subQualifiedRobots.meta === '' && subQualifiedRobots.header === 'all'
    );

    // A known sub with zero published articles must be noindex once counts were
    // fetched successfully: the missing key means 0, not fail-open.
    articleListOverride.documents = [
      categoryArticle('gear-1', 'cinema-gear', 'gear-news'),
      categoryArticle('gear-2', 'cinema-gear', 'gear-news'),
      categoryArticle('gear-3', 'cinema-gear', 'gear-news'),
      categoryArticle('gear-4', 'cinema-gear', 'gear-news'),
    ];
    clearSeoListsCache();

    const gearHubResponse = await middleware(botRequest('/kategori/cinema-gear'));
    const gearHubHtml = await gearHubResponse.text();
    const gearHubRobots = robotsOf(gearHubResponse, gearHubHtml);
    check(
      'cinema-gear hub with 4 articles is indexable',
      gearHubRobots.meta === '' && gearHubRobots.header === 'all'
    );

    const emptySubResponse = await middleware(
      botRequest('/kategori/cinema-gear/gear-reviews')
    );
    const emptySubHtml = await emptySubResponse.text();
    const emptySubRobots = robotsOf(emptySubResponse, emptySubHtml);
    check(
      'known sub with zero articles is noindex in meta and X-Robots-Tag',
      emptySubRobots.meta === 'noindex, follow' &&
        emptySubRobots.header === 'noindex, follow'
    );

    // Unknown taxonomy is a real 404, not a silent fallback to Movies.
    for (const path of ['/kategori/unknown', '/kategori/movies/producing']) {
      const notFoundResponse = await middleware(botRequest(path));
      const notFoundHtml = await notFoundResponse.text();
      const notFoundRobots = robotsOf(notFoundResponse, notFoundHtml);
      check(
        `${path} returns HTTP 404 with the SPA shell`,
        notFoundResponse.status === 404 && notFoundHtml.includes('id="root"')
      );
      check(
        `${path} is noindex in meta and X-Robots-Tag`,
        notFoundRobots.meta === 'noindex, follow' &&
          notFoundRobots.header === 'noindex, follow'
      );
    }

    // /panduan stays reachable but leaves the index in both layers.
    const panduanResponse = await middleware(botRequest('/panduan'));
    const panduanHtml = await panduanResponse.text();
    const panduanRobots = robotsOf(panduanResponse, panduanHtml);
    check('/panduan remains reachable', panduanResponse.status === 200);
    check(
      '/panduan is noindex in meta and X-Robots-Tag',
      panduanRobots.meta === 'noindex, follow' &&
        panduanRobots.header === 'noindex, follow'
    );

    // /panduan-leaderboard follows the same noindex policy as /panduan so it
    // cannot be advertised by a sitemap while claiming to be indexable.
    const leaderboardResponse = await middleware(botRequest('/panduan-leaderboard'));
    const leaderboardHtml = await leaderboardResponse.text();
    const leaderboardRobots = robotsOf(leaderboardResponse, leaderboardHtml);
    check(
      '/panduan-leaderboard remains reachable',
      leaderboardResponse.status === 200
    );
    check(
      '/panduan-leaderboard is noindex in meta and X-Robots-Tag',
      leaderboardRobots.meta === 'noindex, follow' &&
        leaderboardRobots.header === 'noindex, follow'
    );

    articleListOverride.documents = null;
    clearSeoListsCache();
  }

  // Category crawler body uses the full-scan previews, not the 50-newest list
  {
    const articleDoc = (
      id: string,
      category: string,
      subCategory: string,
      publishedAt: string,
      status = 'published',
      scheduledAt?: string
    ) => ({
      name: `projects/test/databases/(default)/documents/articles/${id}`,
      fields: {
        id: { stringValue: id },
        title: { stringValue: `Article ${id}` },
        slug: { stringValue: id },
        status: { stringValue: status },
        category: { stringValue: category },
        subCategory: { stringValue: subCategory },
        publishedAt: { stringValue: publishedAt },
        publishedAtTimestamp: { stringValue: publishedAt },
        ...(scheduledAt ? { scheduledAt: { stringValue: scheduledAt } } : {}),
      },
    });

    const categoryArticleHrefs = (html: string): string[] => {
      const root = getRootContent(html);
      const list =
        /<h2>Artikel terbaru<\/h2><ul>([\s\S]*?)<\/ul>/.exec(root)?.[1] || '';
      return [...list.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
    };

    // 12 published series articles: 6 news, 3 lists, 3 reviews. Only the
    // newest news article is inside the 50-newest list; the other 11 are older
    // than the 49 movies that fill the rest of the list window.
    const seriesDocs = [
      articleDoc('series-news-newest', 'series', 'news', '2026-12-31T00:00:00.000Z'),
      articleDoc('series-news-2', 'series', 'news', '2025-02-05T00:00:00.000Z'),
      articleDoc('series-news-3', 'series', 'news', '2025-02-04T00:00:00.000Z'),
      articleDoc('series-news-4', 'series', 'news', '2025-02-03T00:00:00.000Z'),
      articleDoc('series-news-5', 'series', 'news', '2025-02-02T00:00:00.000Z'),
      articleDoc('series-news-6', 'series', 'news', '2025-02-01T00:00:00.000Z'),
      articleDoc('series-lists-1', 'series', 'lists', '2025-01-20T00:00:00.000Z'),
      articleDoc('series-lists-2', 'series', 'lists', '2025-01-19T00:00:00.000Z'),
      articleDoc('series-lists-3', 'series', 'lists', '2025-01-18T00:00:00.000Z'),
      articleDoc('series-reviews-1', 'series', 'reviews', '2025-01-10T00:00:00.000Z'),
      articleDoc('series-reviews-2', 'series', 'reviews', '2025-01-09T00:00:00.000Z'),
      articleDoc('series-reviews-3', 'series', 'reviews', '2025-01-08T00:00:00.000Z'),
    ];

    const movieDocs = Array.from({ length: 49 }, (_, index) =>
      articleDoc(
        `movie-${index + 1}`,
        'movies',
        'reviews',
        new Date(Date.UTC(2026, 11, 30) - index * 86400000).toISOString()
      )
    );

    const invalidSeriesDocs = [
      articleDoc('series-draft', 'series', 'news', '2026-12-31T00:00:00.000Z', 'draft'),
      articleDoc('series-trash', 'series', 'lists', '2026-12-31T00:00:00.000Z', 'trash'),
      articleDoc(
        'series-future',
        'series',
        'reviews',
        '2099-01-01T00:00:00.000Z',
        'scheduled',
        '2099-01-01T00:00:00.000Z'
      ),
    ];

    articleListOverride.documents = [
      ...movieDocs,
      ...seriesDocs,
      ...invalidSeriesDocs,
    ];
    clearSeoListsCache();

    const seriesResponse = await middleware(botRequest('/kategori/series'));
    const seriesHtml = await seriesResponse.text();
    const seriesHrefs = categoryArticleHrefs(seriesHtml);
    const seriesLists = extractSeoLists(seriesHtml);
    const seriesInLists =
      seriesLists?.articles.filter(article => article.category === 'series')
        .length ?? 0;

    check(
      'fixture: only 1 of the 50 newest #seo-lists cards is a series article',
      seriesInLists === 1
    );
    check(
      'bot /kategori/series lists all 12 published series articles',
      seriesHrefs.length === 12
    );
    check(
      'bot /kategori/series includes series articles older than the newest 50',
      seriesHrefs.includes('/artikel/series-news-2') &&
        seriesHrefs.includes('/artikel/series-reviews-1')
    );
    check(
      'draft/trash/future-scheduled articles never appear in the series body',
      !seriesHrefs.some(href =>
        /\/artikel\/series-(draft|trash|future)$/.test(href)
      )
    );

    const newsResponse = await middleware(botRequest('/kategori/series/news'));
    const newsHrefs = categoryArticleHrefs(await newsResponse.text());
    check(
      'bot /kategori/series/news lists its 6 articles',
      newsHrefs.length === 6 &&
        newsHrefs.every(href => href.startsWith('/artikel/series-news-'))
    );

    const moviesResponse = await middleware(botRequest('/kategori/movies'));
    const movieHrefs = categoryArticleHrefs(await moviesResponse.text());
    const expectedMovieHrefs = Array.from(
      { length: 20 },
      (_, index) => `/artikel/movie-${index + 1}`
    );
    check(
      'partial/legacy fallback hub with >20 articles lists exactly the 20 newest in date order',
      movieHrefs.length === 20 &&
        JSON.stringify(movieHrefs) === JSON.stringify(expectedMovieHrefs)
    );

    // A failed scan must fall back to the old list-based body without throwing.
    articleListOverride.documents = null;
    listFetchFailure.articles = true;
    clearSeoListsCache();
    const failureResponse = await middleware(botRequest('/kategori/series'));
    const failureHtml = await failureResponse.text();
    check(
      'scan failure still renders the category page without throwing',
      failureResponse.status === 200 &&
        getRootContent(failureHtml).includes('<h1>Series</h1>')
    );
    listFetchFailure.articles = false;
    articleListOverride.documents = null;
    clearSeoListsCache();
  }

  // Complete category scans expose all published article links (hard cap 300)
  // while failed/partial scans keep the legacy 20-link fallback.
  {
    const sharedMockFetch = globalThis.fetch;
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const shell = () =>
      new Response(
        '<!doctype html><html><head><title>Sotoy Film</title></head><body><div id="root"></div></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } }
      );
    const hubArticleDoc = (
      slug: string,
      category: string,
      subCategory: string,
      publishedAt: string
    ) => ({
      name: `projects/test/databases/(default)/documents/articles/${slug}`,
      fields: {
        id: { stringValue: slug },
        slug: { stringValue: slug },
        title: { stringValue: `Article ${slug}` },
        status: { stringValue: 'published' },
        category: { stringValue: category },
        subCategory: { stringValue: subCategory },
        publishedAt: { stringValue: publishedAt },
        publishedAtTimestamp: { stringValue: publishedAt },
      },
    });
    const chronologicalDocs = (
      prefix: string,
      count: number,
      category: string,
      subCategoryFor: (index: number) => string
    ) =>
      Array.from({ length: count }, (_, index) =>
        hubArticleDoc(
          `${prefix}-${index}`,
          category,
          subCategoryFor(index),
          new Date(Date.UTC(2026, 0, 1) + index * 3600000).toISOString()
        )
      );
    const articleHrefs = (html: string): string[] => {
      const root = getRootContent(html);
      const list =
        /<h2>Artikel terbaru<\/h2><ul>([\s\S]*?)<\/ul>/.exec(root)?.[1] || '';
      return [...list.matchAll(/href="([^"]+)"/g)].map(match => match[1]);
    };

    const runScenario = async (
      path: string,
      docs: any[],
      mode: 'complete' | 'partial' | 'failed'
    ) => {
      clearSeoListsCache();
      let articleQueries = 0;
      globalThis.fetch = (async (input: any, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/index.html')) return shell();
        if (url.includes(':runQuery')) {
          let structuredQuery: any = null;
          try {
            structuredQuery = JSON.parse(String(init?.body || '{}')).structuredQuery;
          } catch {
            structuredQuery = null;
          }
          if (structuredQuery?.where) return json([]);
          const collectionId = structuredQuery?.from?.[0]?.collectionId;
          if (collectionId === 'films') return json([]);
          if (collectionId === 'articles') {
            articleQueries++;
            const offset = Number(structuredQuery?.offset) || 0;
            if (mode === 'failed' && articleQueries > 1) {
              return json({ error: { code: 503 } }, 503);
            }
            if (mode === 'partial' && offset >= 300) {
              return json({ error: { code: 503 } }, 503);
            }
            const page = docs.slice(offset, offset + 300);
            return json(page.map(document => ({ document })));
          }
          return json([]);
        }
        if (/\/documents\/articles\/[^?]+/.test(url)) return json({}, 404);
        return json({});
      }) as typeof fetch;

      try {
        const response = await middleware(botRequest(path));
        const html = await response.text();
        return { response, html, hrefs: articleHrefs(html) };
      } finally {
        globalThis.fetch = sharedMockFetch;
        clearSeoListsCache();
      }
    };

    // 111 published movies (106 news + 6 reviews), supplied oldest-first so
    // the crawler body must sort newest-first.
    const movieDocs = chronologicalDocs('all-movie', 111, 'movies', index =>
      index >= 105 ? 'reviews' : 'news'
    );
    const expectedMovieHrefs = Array.from(
      { length: 111 },
      (_, index) => `/artikel/all-movie-${110 - index}`
    );
    const movieScenario = await runScenario('/kategori/movies', movieDocs, 'complete');
    check(
      'complete scan: /kategori/movies with 111 articles lists all 111 newest first',
      movieScenario.response.status === 200 &&
        movieScenario.hrefs.length === 111 &&
        JSON.stringify(movieScenario.hrefs) === JSON.stringify(expectedMovieHrefs)
    );
    check(
      '111-article hub keeps title, h1 and meta description unchanged',
      movieScenario.html.includes(
        `<title>${escapeHtml(CATEGORY_CONTENT.movies.title)}</title>`
      ) &&
        countMatches(getRootContent(movieScenario.html), /<h1\b/gi) === 1 &&
        getRootContent(movieScenario.html).includes('<h1>Movies</h1>') &&
        getMetaContent(movieScenario.html, 'description') ===
          CATEGORY_CONTENT.movies.description
    );
    check(
      '111-article hub keeps indexable robots decision and canonical unchanged',
      movieScenario.response.headers.get('x-robots-tag') === 'all' &&
        getMetaContent(movieScenario.html, 'robots') === '' &&
        countMatches(movieScenario.html, /rel=["']canonical["']/gi) === 1 &&
        getCanonicalHref(movieScenario.html) ===
          'https://www.sotoyfilm.my.id/kategori/movies' &&
        movieScenario.response.headers.get('cache-control') ===
          'public, s-maxage=60, stale-while-revalidate=300'
    );

    const expectedReviewHrefs = Array.from(
      { length: 6 },
      (_, index) => `/artikel/all-movie-${110 - index}`
    );
    const reviewScenario = await runScenario(
      '/kategori/movies/reviews',
      movieDocs,
      'complete'
    );
    check(
      'complete scan: sub-category with fewer than 20 lists all 6 newest first',
      reviewScenario.response.status === 200 &&
        reviewScenario.hrefs.length === 6 &&
        JSON.stringify(reviewScenario.hrefs) === JSON.stringify(expectedReviewHrefs) &&
        reviewScenario.response.headers.get('x-robots-tag') === 'all' &&
        getCanonicalHref(reviewScenario.html) ===
          'https://www.sotoyfilm.my.id/kategori/movies/reviews'
    );

    const smallHubDocs = chronologicalDocs('small-series', 5, 'series', () => 'news');
    const smallHubScenario = await runScenario(
      '/kategori/series',
      smallHubDocs,
      'complete'
    );
    const expectedSmallHubHrefs = Array.from(
      { length: 5 },
      (_, index) => `/artikel/small-series-${4 - index}`
    );
    check(
      'complete scan: hub with fewer than 20 stays unchanged (5 links, robots, canonical)',
      smallHubScenario.response.status === 200 &&
        smallHubScenario.hrefs.length === 5 &&
        JSON.stringify(smallHubScenario.hrefs) ===
          JSON.stringify(expectedSmallHubHrefs) &&
        smallHubScenario.response.headers.get('x-robots-tag') === 'all' &&
        getCanonicalHref(smallHubScenario.html) ===
          'https://www.sotoyfilm.my.id/kategori/series'
    );

    const capDocs = chronologicalDocs('cap-movie', 320, 'movies', () => 'news');
    const expectedCapHrefs = Array.from(
      { length: 300 },
      (_, index) => `/artikel/cap-movie-${319 - index}`
    );
    const capScenario = await runScenario('/kategori/movies', capDocs, 'complete');
    check(
      'complete scan: hub hard-caps at the 300 newest articles',
      capScenario.response.status === 200 &&
        capScenario.hrefs.length === 300 &&
        JSON.stringify(capScenario.hrefs) === JSON.stringify(expectedCapHrefs)
    );

    const partialDocs = chronologicalDocs('partial-movie', 300, 'movies', () => 'news');
    const expectedFallbackHrefs = (prefix: string, newestIndex: number) =>
      Array.from({ length: 20 }, (_, index) => `/artikel/${prefix}-${newestIndex - index}`);
    const partialScenario = await runScenario(
      '/kategori/movies',
      partialDocs,
      'partial'
    );
    check(
      'partial scan falls back to exactly 20 newest articles',
      partialScenario.response.status === 200 &&
        partialScenario.hrefs.length === 20 &&
        JSON.stringify(partialScenario.hrefs) ===
          JSON.stringify(expectedFallbackHrefs('partial-movie', 299)) &&
        partialScenario.response.headers.get('x-robots-tag') === 'all' &&
        getCanonicalHref(partialScenario.html) ===
          'https://www.sotoyfilm.my.id/kategori/movies' &&
        partialScenario.response.headers.get('cache-control') ===
          'public, s-maxage=60, stale-while-revalidate=300'
    );

    const failedDocs = chronologicalDocs('failed-movie', 40, 'movies', () => 'news');
    const failedScenario = await runScenario(
      '/kategori/movies',
      failedDocs,
      'failed'
    );
    check(
      'failed complete scan falls back to exactly 20 newest articles',
      failedScenario.response.status === 200 &&
        failedScenario.hrefs.length === 20 &&
        JSON.stringify(failedScenario.hrefs) ===
          JSON.stringify(expectedFallbackHrefs('failed-movie', 39)) &&
        failedScenario.response.headers.get('x-robots-tag') === 'all' &&
        getCanonicalHref(failedScenario.html) ===
          'https://www.sotoyfilm.my.id/kategori/movies'
    );

    clearSeoListsCache();
    articleListOverride.documents = null;
  }

  // Bot list payload on list routes
  {
    clearSeoListsCache();

    for (const path of ['/', '/film-database', '/kategori/movies']) {
      const response = await middleware(botRequest(path));
      const html = await response.text();
      const lists = extractSeoLists(html);
      const raw =
        /<script id="seo-lists" type="application\/json">([\s\S]*?)<\/script>/.exec(html)?.[1] ||
        '';

      check(`${path} embeds a valid #seo-lists payload`, lists !== null);
      if (!lists) continue;

      check(`${path} list payload contains films`, lists.films.length > 0);
      check(
        `${path} list payload contains the published article`,
        lists.articles.some(article => article.id === 'published-article')
      );
      check(
        `${path} list payload excludes draft and future-scheduled articles`,
        lists.articles.every(
          article =>
            article.id !== 'draft-article' &&
            article.id !== 'scheduled-future-article' &&
            article.status !== 'draft'
        )
      );
      check(
        `${path} #seo-lists has no content/contentJson fields`,
        !/"content"\s*:/.test(raw) && !/"contentJson"\s*:/.test(raw)
      );
      check(`${path} #seo-lists has no comments array`, !/"comments"\s*:/.test(raw));
      check(`${path} #seo-lists has no private emails`, !/private-[^"]+@example\.com/.test(raw));
      check(
        `${path} #seo-lists has no admin or token fields`,
        !/"adminNotes"\s*:/.test(raw) && !/"token"\s*:/.test(raw)
      );
      check(
        `${path} #seo-lists keeps public list fields`,
        lists.films.some(film => film.title === 'Breaking Bad' && film.year === 2008) &&
          lists.articles.some(article => article.title === 'Published Article Title')
      );
    }
  }

  // Home and category payloads trim films to 30; other list routes stay full.
  {
    const BULK_FILM_COUNT = 900;
    const BULK_ARTICLE_COUNT = 75;

    const toFirestoreValue = (value: any): any => {
      if (typeof value === 'string') return { stringValue: value };
      if (typeof value === 'boolean') return { booleanValue: value };
      if (typeof value === 'number') {
        return Number.isInteger(value)
          ? { integerValue: String(value) }
          : { doubleValue: value };
      }
      if (Array.isArray(value)) {
        return { arrayValue: { values: value.map(toFirestoreValue) } };
      }
      if (value && typeof value === 'object') {
        return {
          mapValue: {
            fields: Object.fromEntries(
              Object.entries(value).map(([key, entry]) => [key, toFirestoreValue(entry)])
            ),
          },
        };
      }
      return { nullValue: null };
    };

    const encodeDoc = (collection: string, id: string, data: Record<string, any>) => ({
      name: `projects/test/databases/(default)/documents/${collection}/${id}`,
      fields: Object.fromEntries(
        Object.entries(data).map(([key, value]) => [key, toFirestoreValue(value)])
      ),
    });

    /** Same shape the #seo-lists sanitizer keeps, so before/after bytes match. */
    const bulkFilmPayload = (rank: number): Record<string, any> => ({
      id: `bulk-film-${rank}`,
      slug: `bulk-film-${rank}`,
      title: `Bulk Film ${rank}`,
      year: 2026,
      type: 'movie',
      poster: `/bulk-${rank}.jpg`,
      backdrop: `/bulk-${rank}-backdrop.jpg`,
      director: 'Bulk Director',
      duration: '120 min',
      releaseDate: '2026-01-01',
      genres: ['Drama'],
      cast: ['Bulk Actor'],
      tags: ['bulk'],
      originCountry: ['US'],
      whereToWatch: [{ platform: 'BulkStream', type: 'stream' }],
      skorSotoy: Number(((rank * 7) % 100) / 10),
      totalVotes: rank * 10,
      scoreScale: 10,
      trendingRank: rank,
      status: 'published',
      ...(rank === 850 || rank === 900 ? { featuredRecommendation: true } : {}),
    });

    const bulkArticleDoc = (index: number) => {
      const day = String((index % 28) + 1).padStart(2, '0');
      return encodeDoc('articles', `bulk-article-${index}`, {
        id: `bulk-article-${index}`,
        slug: `bulk-article-${index}`,
        title: `Bulk Article ${index}`,
        status: 'published',
        category: 'movies',
        publishedAt: `2026-11-${day}T09:00:00.000Z`,
        publishedAtTimestamp: `2026-11-${day}T09:00:00.000Z`,
      });
    };

    const bulkFilmDocs = Array.from({ length: BULK_FILM_COUNT }, (_, index) =>
      encodeDoc('films', `bulk-film-${index + 1}`, bulkFilmPayload(index + 1))
    );
    const bulkFilmPayloads = Array.from({ length: BULK_FILM_COUNT }, (_, index) =>
      bulkFilmPayload(index + 1)
    );
    const bulkArticleDocs = Array.from({ length: BULK_ARTICLE_COUNT }, (_, index) =>
      bulkArticleDoc(index + 1)
    );

    filmListOverride.documents = bulkFilmDocs;
    articleListOverride.documents = bulkArticleDocs;
    clearSeoListsCache();

    const trimmedPaths = ['/', '/kategori/movies', '/kategori/movies/reviews'];
    const trimmedHtml: Record<string, string> = {};
    const trimmedLists: Record<string, { films: any[]; articles: any[] }> = {};

    for (const path of trimmedPaths) {
      const response = await middleware(botRequest(path));
      const html = await response.text();
      const lists = extractSeoLists(html);
      trimmedHtml[path] = html;
      if (lists) trimmedLists[path] = lists;

      check(`${path} embeds a valid #seo-lists payload`, lists !== null);
      if (!lists) continue;

      check(
        `${path} trims the film payload to ${SEO_LIST_FILM_TRIM}`,
        lists.films.length === SEO_LIST_FILM_TRIM
      );
      check(`${path} keeps exactly 50 article cards`, lists.articles.length === 50);
      check(
        `${path} keeps featured films below the trending cutoff`,
        lists.films.some(film => film.id === 'bulk-film-850') &&
          lists.films.some(film => film.id === 'bulk-film-900')
      );
      check(
        `${path} orders films by trendingRank ascending`,
        lists.films.every(
          (film, index, all) =>
            index === 0 ||
            (all[index - 1]?.trendingRank ?? 99) <= (film.trendingRank ?? 99)
        )
      );
    }

    // The full catalogue survives on /film-database (and the other list routes).
    const fullLists = extractSeoLists(
      await (await middleware(botRequest('/film-database'))).text()
    );
    check(
      '/film-database keeps the untrimmed 900-film list',
      fullLists !== null && fullLists.films.length === BULK_FILM_COUNT
    );

    // The home crawler body must not change when only the film list is trimmed.
    const homeRoot = getRootContent(trimmedHtml['/']);
    const homeBodyArticleLinks = Array.from(
      homeRoot.matchAll(/href=["']\/artikel\/[^"']+["']/gi)
    );
    const homeBodyHubLinks = new Set(
      Array.from(
        homeRoot.matchAll(/href=["'](\/kategori\/[^"']+)["']/gi),
        match => match[1]
      )
    );
    check(
      'bot / body still links exactly the 20 newest articles',
      homeBodyArticleLinks.length === 20
    );
    check(
      'bot / body still links exactly the five category hubs',
      homeBodyHubLinks.size === 5
    );

    // Byte measurement for the report: re-inject the untrimmed list into the
    // same responses. /kategori/movies is trimmed identically by design.
    const measure = (path: string) => {
      const html = trimmedHtml[path];
      const lists = trimmedLists[path];
      if (!html || !lists) return null;
      const beforeHtml = injectSeoLists(html, {
        films: bulkFilmPayloads,
        articles: lists.articles,
      });
      const encoder = new TextEncoder();
      const before = encoder.encode(beforeHtml).length;
      const after = encoder.encode(html).length;
      return { before, after, saved: before - after };
    };

    const homeBytes = measure('/');
    check(
      `home response bytes: ${homeBytes?.before} -> ${homeBytes?.after} (saved ${homeBytes?.saved})`,
      Boolean(homeBytes && homeBytes.saved > 0)
    );

    const categoryBytes = measure('/kategori/movies');
    check(
      `/kategori/movies response bytes: ${categoryBytes?.before} -> ${categoryBytes?.after} (saved ${categoryBytes?.saved})`,
      Boolean(categoryBytes && categoryBytes.saved > 0)
    );

    // A one-film scan still yields a valid, non-empty payload.
    filmListOverride.documents = [
      encodeDoc('films', 'bulk-film-1', bulkFilmPayload(1)),
    ];
    articleListOverride.documents = [bulkArticleDoc(1)];
    clearSeoListsCache();
    const oneFilmLists = extractSeoLists(
      await (await middleware(botRequest('/'))).text()
    );
    check(
      'a single film still produces a valid #seo-lists payload',
      oneFilmLists !== null &&
        oneFilmLists.films.length === 1 &&
        oneFilmLists.films[0].id === 'bulk-film-1'
    );

    // An empty film scan keeps the current behaviour: articles still inject,
    // and an entirely empty scan omits the script.
    filmListOverride.documents = [];
    articleListOverride.documents = [bulkArticleDoc(1)];
    clearSeoListsCache();
    const emptyFilmsLists = extractSeoLists(
      await (await middleware(botRequest('/'))).text()
    );
    check(
      'an empty film scan keeps the article-only #seo-lists payload',
      emptyFilmsLists !== null &&
        emptyFilmsLists.films.length === 0 &&
        emptyFilmsLists.articles.length === 1
    );

    articleListOverride.documents = [];
    clearSeoListsCache();
    const emptyAllHtml = await (await middleware(botRequest('/'))).text();
    check(
      'an entirely empty scan still omits #seo-lists',
      !emptyAllHtml.includes('id="seo-lists"')
    );

    filmListOverride.documents = null;
    articleListOverride.documents = null;
    clearSeoListsCache();
  }

  // Homepage crawler body: one h1, hub/legal links, newest 20 articles
  {
    clearSeoListsCache();
    articleListOverride.documents = null;

    const homeResponse = await middleware(botRequest('/'));
    const homeHtml = await homeResponse.text();
    const homeRoot = getRootContent(homeHtml);

    check('bot / returns 200', homeResponse.status === 200);
    check(
      'bot / has exactly one h1',
      countMatches(homeRoot, /<h1\b/gi) === 1 &&
        homeRoot.includes('<h1>Sotoy Film: Ulasan, Berita, dan Kritik Film</h1>')
    );
    check(
      'bot / intro matches the site description',
      homeRoot.includes(
        `<p>${escapeHtml(STATIC_ROUTE_METADATA_CONFIG['/'].description)}</p>`
      )
    );

    const homeHubHrefs = [
      '/kategori/movies',
      '/kategori/series',
      '/kategori/animation',
      '/kategori/cinema-gear',
      '/kategori/film-studies',
    ];
    // The homepage body and the injected nav both link the hubs, so count
    // unique targets: exactly the five hub URLs plus the home link.
    const homeUniqueHubHrefs = new Set(
      Array.from(homeRoot.matchAll(/href=["'](\/kategori\/[^"']+)["']/gi), match => match[1])
    );
    check(
      'bot / links exactly the five category hubs (unique targets)',
      homeUniqueHubHrefs.size === 5 &&
        homeHubHrefs.every(href => homeUniqueHubHrefs.has(href))
    );

    const homeLegalHrefs = [
      '/tentang-kami',
      '/pedoman-redaksi',
      '/kebijakan-privasi',
      '/kontak-bisnis',
    ];
    check(
      'bot / links the four about/legal pages',
      homeLegalHrefs.every(href => homeRoot.includes(`href="${href}"`))
    );
    check(
      'bot / has exactly one canonical equal to the current value',
      countMatches(homeHtml, /rel=["']canonical["']/gi) === 1 &&
        getCanonicalHref(homeHtml) === 'https://www.sotoyfilm.my.id'
    );
    check('bot / still embeds #seo-lists', extractSeoLists(homeHtml) !== null);
    check('bot / body keeps balanced tags', hasBalancedTags(homeRoot));

    // Default fixture: one published article plus a draft and a future
    // scheduled article that must never reach the body.
    check(
      'bot / article list excludes drafts and future-scheduled articles',
      homeRoot.includes('href="/artikel/published-article"') &&
        !homeRoot.includes('/artikel/draft-article') &&
        !homeRoot.includes('/artikel/scheduled-future-article')
    );

    // 25 published articles (plus excluded statuses) must render the 20 newest
    // in order. The override is shuffled so the edge sort is exercised.
    const homeArticleDoc = (
      id: string,
      publishedAt: string,
      status = 'published',
      scheduledAt?: string
    ) => ({
      name: `projects/test/databases/(default)/documents/articles/${id}`,
      fields: {
        id: { stringValue: id },
        title: { stringValue: `Article ${id}` },
        slug: { stringValue: id },
        status: { stringValue: status },
        category: { stringValue: 'movies' },
        publishedAt: { stringValue: publishedAt },
        publishedAtTimestamp: { stringValue: publishedAt },
        ...(scheduledAt ? { scheduledAt: { stringValue: scheduledAt } } : {}),
      },
    });

    const publishedDocs = Array.from({ length: 25 }, (_, index) => {
      const day = String(index + 1).padStart(2, '0');
      return homeArticleDoc(`home-${day}`, `2026-11-${day}T09:00:00.000Z`);
    });
    articleListOverride.documents = [
      publishedDocs[12],
      publishedDocs[3],
      homeArticleDoc('home-draft', '2026-12-05T09:00:00.000Z', 'draft'),
      ...publishedDocs.filter((_, index) => index !== 12 && index !== 3),
      homeArticleDoc('home-trash', '2026-12-05T09:00:00.000Z', 'trash'),
      homeArticleDoc(
        'home-future',
        '2026-12-05T09:00:00.000Z',
        'scheduled',
        '2099-01-01T00:00:00.000Z'
      ),
    ];
    clearSeoListsCache();

    const manyResponse = await middleware(botRequest('/'));
    const manyHtml = await manyResponse.text();
    const manyRoot = getRootContent(manyHtml);
    const articleHrefs = Array.from(
      manyRoot.matchAll(/href=["']\/artikel\/([^"']+)["']/gi),
      match => match[1]
    );
    const expectedHrefs = Array.from(
      { length: 20 },
      (_, index) => `home-${String(25 - index).padStart(2, '0')}`
    );

    check(
      'bot / lists exactly the 20 newest published articles in order',
      JSON.stringify(articleHrefs) === JSON.stringify(expectedHrefs)
    );
    check(
      'bot / omits draft, trash, and future-scheduled articles',
      !manyRoot.includes('/artikel/home-draft') &&
        !manyRoot.includes('/artikel/home-trash') &&
        !manyRoot.includes('/artikel/home-future')
    );

    // An empty articles list must still fail open: heading, intro, hub links,
    // and legal links render, and #seo-lists stays present with no articles.
    articleListOverride.documents = [];
    clearSeoListsCache();

    const emptyResponse = await middleware(botRequest('/'));
    const emptyHtml = await emptyResponse.text();
    const emptyRoot = getRootContent(emptyHtml);
    const emptyLists = extractSeoLists(emptyHtml);

    check(
      'bot / with an empty article list still renders h1, intro, hubs, and legal links',
      emptyResponse.status === 200 &&
        countMatches(emptyRoot, /<h1\b/gi) === 1 &&
        emptyRoot.includes(
          `<p>${escapeHtml(STATIC_ROUTE_METADATA_CONFIG['/'].description)}</p>`
        ) &&
        homeHubHrefs.every(href => emptyRoot.includes(`href="${href}"`)) &&
        homeLegalHrefs.every(href => emptyRoot.includes(`href="${href}"`))
    );
    check(
      'bot / with an empty article list renders no article links',
      !emptyRoot.includes('/artikel/')
    );
    check(
      'bot / with an empty article list still embeds #seo-lists',
      !!emptyLists && emptyLists.articles.length === 0
    );

    // A failed article fetch (null) must fail open the same way.
    articleListOverride.documents = null;
    listFetchFailure.articles = true;
    clearSeoListsCache();

    const failedResponse = await middleware(botRequest('/'));
    const failedHtml = await failedResponse.text();
    const failedRoot = getRootContent(failedHtml);
    const failedLists = extractSeoLists(failedHtml);
    listFetchFailure.articles = false;

    check(
      'bot / with a failed article fetch still renders h1, intro, hubs, and legal links',
      failedResponse.status === 200 &&
        countMatches(failedRoot, /<h1\b/gi) === 1 &&
        homeHubHrefs.every(href => failedRoot.includes(`href="${href}"`)) &&
        homeLegalHrefs.every(href => failedRoot.includes(`href="${href}"`))
    );
    check(
      'bot / with a failed article fetch renders no article links',
      !failedRoot.includes('/artikel/')
    );
    check(
      'bot / with a failed article fetch still embeds the film list',
      !!failedLists && failedLists.films.length > 0
    );

    articleListOverride.documents = null;
    clearSeoListsCache();
  }

  // Shared site chrome on every indexable crawler body
  {
    const chromePages = [
      '/',
      '/tentang-kami',
      '/pedoman-redaksi',
      '/kebijakan-privasi',
      '/kontak-bisnis',
      '/kategori/movies',
      '/artikel/published-article',
      '/film/breaking-bad',
      '/user/author-1',
    ];

    for (const path of chromePages) {
      const response = await middleware(botRequest(path));
      const root = getRootContent(await response.text());
      const navAt = root.indexOf('aria-label="Navigasi situs"');
      const footerAt = root.indexOf('aria-label="Footer situs"');
      const h1At = root.indexOf('<h1');
      const h1CloseAt = root.indexOf('</h1>');

      check(`${path} bot body has exactly one h1`, countMatches(root, /<h1\b/gi) === 1);
      check(
        `${path} bot body has site nav before the body`,
        navAt >= 0 && h1At > navAt
      );
      check(
        `${path} bot body has site footer after the body`,
        footerAt >= 0 && footerAt > h1CloseAt
      );
      check(
        `${path} chrome links every nav target`,
        SITE_NAV_LINKS.every(link => root.includes(`href="${link.href}"`))
      );
      check(
        `${path} chrome links every footer target`,
        SITE_FOOTER_LINKS.every(link => root.includes(`href="${link.href}"`))
      );
    }
  }

  // Noindex bodies stay chrome-free
  {
    const noindexPages = [
      '/film/votes-one-film',
      '/person/287-brad-pitt',
      '/franchise/119-the-lord-of-the-rings',
      '/people',
      '/user/author-empty',
      '/film-database',
      '/search',
      '/panduan',
    ];

    for (const path of noindexPages) {
      const response = await middleware(botRequest(path));
      const root = getRootContent(await response.text());
      const hasChrome =
        root.includes('aria-label="Navigasi situs"') ||
        root.includes('aria-label="Footer situs"');
      check(`${path} noindex body is left without site chrome`, !hasChrome);
    }
  }

  // The mirrored chrome list must match the real Footer.tsx links
  {
    const footerSource = readFileSync(
      new URL('../src/components/Navigation/Footer.tsx', import.meta.url),
      'utf8'
    );
    const footerHrefs = new Set<string>();
    for (const match of footerSource.matchAll(/\bto=["'](\/[^"']*)["']/g)) {
      footerHrefs.add(match[1]);
    }
    for (const match of footerSource.matchAll(/buildCategoryPath\(['"]([^'"]+)['"]\)/g)) {
      footerHrefs.add(`/kategori/${match[1]}`);
    }

    const chromeHrefs = new Set(
      [...SITE_NAV_LINKS, ...SITE_FOOTER_LINKS].map(link => link.href)
    );
    // Utility pages that stay in the human footer but are noindex.
    // /panduan-leaderboard is a noindex utility page kept in the human footer
    // (excluded from the sitemap by design), so it must not appear in the bot
    // site chrome.
    const excludedHrefs = new Set(['/film-database', '/panduan', '/panduan-leaderboard']);
    const missingFromFooter = [...chromeHrefs].filter(
      href => !footerHrefs.has(href)
    );
    const unclassifiedFooterHrefs = [...footerHrefs].filter(
      href => !chromeHrefs.has(href) && !excludedHrefs.has(href)
    );

    check(
      'site chrome links all still exist in Footer.tsx',
      missingFromFooter.length === 0
    );
    check(
      'Footer.tsx has no internal link missing from site chrome or the noindex exclusions',
      unclassifiedFooterHrefs.length === 0
    );
  }

  // One failed list fetch still injects the other; both failing inject nothing
  {
    clearSeoListsCache();
    listFetchFailure.films = true;
    const filmsFailedHtml = await (await middleware(botRequest('/'))).text();
    listFetchFailure.films = false;
    const filmsFailedLists = extractSeoLists(filmsFailedHtml);

    check(
      'failed film list still injects the article list',
      !!filmsFailedLists &&
        filmsFailedLists.films.length === 0 &&
        filmsFailedLists.articles.some(article => article.id === 'published-article')
    );

    clearSeoListsCache();
    listFetchFailure.articles = true;
    const articlesFailedHtml = await (await middleware(botRequest('/film-database'))).text();
    listFetchFailure.articles = false;
    const articlesFailedLists = extractSeoLists(articlesFailedHtml);

    check(
      'failed article list still injects the film list',
      !!articlesFailedLists &&
        articlesFailedLists.articles.length === 0 &&
        articlesFailedLists.films.length > 0
    );

    clearSeoListsCache();
    listFetchFailure.films = true;
    listFetchFailure.articles = true;
    const bothFailedResponse = await middleware(botRequest('/kategori/movies'));
    const bothFailedHtml = await bothFailedResponse.text();
    listFetchFailure.films = false;
    listFetchFailure.articles = false;

    check(
      'both list fetches failing leaves the page without #seo-lists',
      !bothFailedHtml.includes('id="seo-lists"')
    );
    check(
      'both list fetches failing still returns metadata HTML',
      bothFailedResponse.status === 200 && bothFailedHtml.includes('rel="canonical"')
    );

    clearSeoListsCache();
  }

  // Human browsers never receive the bot list payload
  {
    const response = await middleware(
      new Request('https://www.sotoyfilm.my.id/', {
        method: 'GET',
        headers: {
          'user-agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
        },
      })
    );
    const body = await response.text();

    check(
      'Chrome UA on a list route passes through untouched',
      response.headers.get('x-middleware-next') === '1' && body === ''
    );
    check('Chrome UA does not receive #seo-lists', !body.includes('seo-lists'));
  }

  // Detail routes keep their existing prefetch behavior only
  {
    const filmHtml = await (await middleware(botRequest('/film/breaking-bad'))).text();
    const articleHtml = await (await middleware(botRequest('/artikel/published-article'))).text();

    check(
      'film detail keeps #seo-prefetch and never gets #seo-lists',
      filmHtml.includes('id="seo-prefetch"') && !filmHtml.includes('id="seo-lists"')
    );
    check(
      'article detail keeps #seo-prefetch and never gets #seo-lists',
      articleHtml.includes('id="seo-prefetch"') && !articleHtml.includes('id="seo-lists"')
    );
  }

  // Head tag dedupe: one tag set per bot response, Helmet-owned markers
  {
    const entityPaths = [
      '/film/breaking-bad',
      '/artikel/published-article',
      '/person/287-brad-pitt',
      '/franchise/119-the-lord-of-the-rings',
    ];

    for (const path of entityPaths) {
      const html = await (await middleware(botRequest(path))).text();
      expectSingleSeoTagSet(path, html, check);
      check(`${path} emits exactly one ld+json block`, countLdJson(html) === 1);
      check(
        `${path} injects Helmet-owned tags`,
        countHelmetOwned(html) > 0 &&
          /<meta\s+name=["']description["'][^>]*data-rh="true"/i.test(html) &&
          /<link\s+rel=["']canonical["'][^>]*data-rh="true"/i.test(html)
      );
      check(
        `${path} never marks a robots tag as Helmet-owned`,
        !/<meta\s+name=["']robots["'][^>]*data-rh/i.test(html)
      );
    }

    for (const path of ['/film/breaking-bad/seasons', '/film/breaking-bad/season/2']) {
      const html = await (await middleware(botRequest(path))).text();
      const ldTag =
        /<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>/i.exec(html)?.[0] || '';
      const robotsTag = /<meta\s+name=["']robots["'][^>]*>/i.exec(html)?.[0] || '';
      check(`${path} still emits exactly one ld+json block`, countLdJson(html) === 1);
      check(
        `${path} keeps its Movie JSON-LD through hydration`,
        ldTag.length > 0 && !ldTag.includes('data-rh')
      );
      check(
        `${path} still marks meta tags as Helmet-owned`,
        /<meta\s+name=["']description["'][^>]*data-rh="true"/i.test(html)
      );
      check(
        `${path} has exactly one robots meta`,
        countMatches(html, /<meta\s+name=["']robots["']/gi) === 1
      );
      check(
        `${path} keeps its noindex robots meta out of Helmet's ownership`,
        getMetaContent(html, 'robots') === 'noindex, follow' &&
          robotsTag.length > 0 &&
          !robotsTag.includes('data-rh')
      );
    }
  }

  // BreadcrumbList parity: P0 keeps breadcrumbs client-rendered only. Bot HTML
  // must not regress into emitting a second block: franchise keeps its single
  // entity, and every other route family stays at zero.
  {
    const expectations: Array<[string, number]> = [
      ['/franchise/119-the-lord-of-the-rings', 1],
      ['/person/287-brad-pitt', 0],
      ['/people', 0],
      ['/', 0],
      ['/film/breaking-bad', 0],
      ['/artikel/published-article', 0],
    ];

    for (const [path, expected] of expectations) {
      const html = await (await middleware(botRequest(path))).text();
      check(
        `${path} emits ${expected} BreadcrumbList block(s)`,
        countBreadcrumbLists(html) === expected
      );
    }
  }

  // injectMetaTags replaces a pre-existing tag set and is idempotent
  {
    const baseHtml = `<!doctype html><html><head>
      <title>Sotoy Film</title>
      <meta name="description" content="old description" />
      <meta name="robots" content="index, follow" />
      <link rel="canonical" href="https://www.sotoyfilm.my.id/" />
      <meta property="og:title" content="old og title" />
      <meta name="twitter:title" content="old twitter title" />
      <script type="application/ld+json">{"@type":"Thing","name":"old"}</script>
    </head><body><div id="root"></div></body></html>`;
    const payload = {
      title: 'Idempotent Article | Sotoy Film',
      description: 'Idempotent description.',
      image: 'https://www.sotoyfilm.my.id/og-default.png',
      url: 'https://www.sotoyfilm.my.id/artikel/idempotent',
      type: 'article',
      robots: 'noindex, follow',
      schemaJson: {
        '@context': 'https://schema.org',
        '@type': 'NewsArticle',
        headline: 'Idempotent Article',
      },
    };

    const once = injectMetaTags(baseHtml, payload);
    const twice = injectMetaTags(once, payload);

    check(
      'injectMetaTags replaces the shell tag set',
      countMatches(once, /<meta\s+name=["']description["']/gi) === 1 &&
        countMatches(once, /<link\s+rel=["']canonical["']/gi) === 1 &&
        !once.includes('old description')
    );
    check(
      'injectMetaTags writes exactly one non-Helmet robots meta',
      countMatches(once, /<meta\s+name=["']robots["']/gi) === 1 &&
        getMetaContent(once, 'robots') === 'noindex, follow' &&
        !/<meta\s+name=["']robots["'][^>]*data-rh/i.test(once)
    );
    check(
      'injectMetaTags twice stays idempotent',
      countMatches(twice, /<meta\s+name=["']description["']/gi) === 1 &&
        countMatches(twice, /<link\s+rel=["']canonical["']/gi) === 1 &&
        countMatches(twice, /<meta\s+property=["']og:title["']/gi) === 1 &&
        countMatches(twice, /<meta\s+name=["']twitter:title["']/gi) === 1 &&
        countMatches(twice, /<meta\s+name=["']robots["']/gi) === 1 &&
        !/<meta\s+name=["']robots["'][^>]*data-rh/i.test(twice) &&
        countLdJson(twice) === 1 &&
        !twice.includes('"Thing"')
    );
  }

  // Article titles never double-brand, and twitter:creator is the site handle
  {
    const brandedHtml = await (await middleware(botRequest('/artikel/branded-article'))).text();
    const plainHtml = await (await middleware(botRequest('/artikel/published-article'))).text();

    check(
      'article seoTitle that already includes the brand is not double-branded',
      brandedHtml.includes('<title>Branded Article Title | Sotoy Film</title>') &&
        !brandedHtml.includes('Sotoy Film — Sotoy Film')
    );
    check(
      'article without its own brand keeps the — Sotoy Film suffix',
      plainHtml.includes('<title>Published Article Title — Sotoy Film</title>')
    );
    check(
      'bot twitter:creator is the site handle',
      getMetaContent(plainHtml, 'twitter:creator') === TWITTER_CREATOR
    );

    const clientMeta = buildArticleMetadata({
      title: 'Creator Check',
      slug: 'creator-check',
      author: { name: 'Raka Pratama' },
    } as any);
    check(
      'client article metadata twitter:creator is the site handle',
      clientMeta.twitter['twitter:creator'] === TWITTER_CREATOR
    );
  }

  // Stored cover alt flows into og:image:alt and twitter:image:alt
  {
    const storedAlt = 'Dune "spice" & sandworm';
    const escapedAlt = 'Dune &quot;spice&quot; &amp; sandworm';
    const newsHtml = await (await middleware(botRequest('/artikel/news-article'))).text();
    check(
      'bot article og:image:alt uses the stored cover alt',
      getOgContent(newsHtml, 'og:image:alt') === escapedAlt
    );
    check(
      'bot article twitter:image:alt uses the stored cover alt',
      getMetaContent(newsHtml, 'twitter:image:alt') === escapedAlt
    );

    const clientMeta = buildArticleMetadata({
      title: 'News Article Title',
      slug: 'news-article',
      coverImage: '/news-cover.jpg',
      coverImageAlt: storedAlt,
      author: { name: 'Raka Pratama' },
    } as any);
    check(
      'client article metadata uses the stored cover alt for OG and Twitter',
      clientMeta.imageAlt === storedAlt &&
        clientMeta.openGraph['og:image:alt'] === storedAlt &&
        clientMeta.twitter['twitter:image:alt'] === storedAlt
    );

    const fallbackHtml = await (await middleware(botRequest('/artikel/published-article'))).text();
    check(
      'blank stored alt keeps the bot title fallback',
      getOgContent(fallbackHtml, 'og:image:alt') === 'Published Article Title' &&
        getMetaContent(fallbackHtml, 'twitter:image:alt') === 'Published Article Title'
    );
    const fallbackMeta = buildArticleMetadata({
      title: 'Published Article Title',
      slug: 'published-article',
      coverImage: '/published-cover.jpg',
      coverImageAlt: '   ',
      author: { name: 'Raka Pratama' },
    } as any);
    check(
      'blank stored alt keeps the client title fallback',
      fallbackMeta.imageAlt === 'Published Article Title - Sotoy Film Pop Culture Media' &&
        fallbackMeta.openGraph['og:image:alt'] === fallbackMeta.imageAlt &&
        fallbackMeta.twitter['twitter:image:alt'] === fallbackMeta.imageAlt
    );

    const filmHtml = await (await middleware(botRequest('/film/breaking-bad'))).text();
    check(
      'non-article og:image:alt is unchanged',
      getOgContent(filmHtml, 'og:image:alt') === 'Breaking Bad' &&
        getMetaContent(filmHtml, 'twitter:image:alt') === 'Breaking Bad'
    );
  }

  // og:image dimensions are emitted only when the real size is known
  {
    const defaultPages = [
      '/',
      '/kategori/movies',
      '/tentang-kami',
      '/franchise/119-the-lord-of-the-rings',
    ];
    for (const path of defaultPages) {
      const html = await (await middleware(botRequest(path))).text();
      check(
        `${path} emits the real 1200x630 default image dimensions`,
        getOgContent(html, 'og:image:width') === '1200' &&
          getOgContent(html, 'og:image:height') === '630'
      );
    }

    const articleHtml = await (await middleware(botRequest('/artikel/published-article'))).text();
    const clientArticle = buildArticleMetadata({
      title: 'Dimension Article',
      slug: 'dimension-article',
      coverImage: '/published-cover.jpg',
      coverImageWidth: 1600,
      coverImageHeight: 900,
    });
    check(
      'article with stored cover dimensions emits those dimensions',
      getOgContent(articleHtml, 'og:image:width') === '1600' &&
        getOgContent(articleHtml, 'og:image:height') === '900'
    );
    check(
      'bot and client agree on the article cover dimensions',
      clientArticle.imageWidth === getOgContent(articleHtml, 'og:image:width') &&
        clientArticle.imageHeight === getOgContent(articleHtml, 'og:image:height')
    );

    const mismatchHtml = await (
      await middleware(botRequest('/artikel/dimension-mismatch-article'))
    ).text();
    const mismatchClient = buildArticleMetadata({
      title: 'Dimension Mismatch',
      slug: 'dimension-mismatch',
      coverImage: '/dimension-cover.jpg',
      coverImageWidth: 1600,
      coverImageHeight: 900,
      ogImage: '/dimension-share.jpg',
    });
    check(
      'article with an ogImage different from its cover emits no dimensions',
      getOgContent(mismatchHtml, 'og:image:width') === '' &&
        getOgContent(mismatchHtml, 'og:image:height') === '' &&
        mismatchClient.imageWidth === undefined &&
        mismatchClient.imageHeight === undefined
    );

    const unknownPages = [
      '/film/breaking-bad',
      '/person/287-brad-pitt',
      '/user/author-1',
    ];
    for (const path of unknownPages) {
      const html = await (await middleware(botRequest(path))).text();
      check(
        `${path} omits width/height for an image with unknown dimensions`,
        getOgContent(html, 'og:image:width') === '' &&
          getOgContent(html, 'og:image:height') === ''
      );
    }

    const buzzMeta = buildBuzzMetadata({ id: 'buzz-1', image: '/buzz-upload.jpg' });
    const filmMeta = buildFilmMetadata({
      title: 'Unknown Poster',
      poster: 'https://image.tmdb.org/t/p/w500/unknown.jpg',
    });
    const userMeta = buildUserMetadata({ id: 'user-1', avatar: '/avatar.jpg' });
    check(
      'client film/buzz/user metadata omits dimensions for unknown uploads',
      filmMeta.imageWidth === undefined &&
        buzzMeta.imageWidth === undefined &&
        userMeta.imageWidth === undefined
    );

    const defaultDims = resolveOgImageDimensions('/og-default.png');
    check(
      'resolveOgImageDimensions accepts a relative default image path',
      defaultDims?.width === '1200' && defaultDims?.height === '630'
    );
    check(
      'resolveOgImageDimensions rejects partial or invalid known dimensions',
      resolveOgImageDimensions('/upload.jpg', { width: 800 }) === null &&
        resolveOgImageDimensions('/upload.jpg', { width: 0, height: 0 }) === null
    );

    const injectedBoth = injectMetaTags('<html><head></head><body></body></html>', {
      title: 'Dims',
      description: 'Dims',
      image: '/og-default.png',
      imageWidth: '1200',
      imageHeight: '630',
      url: 'https://www.sotoyfilm.my.id/dims',
      type: 'website',
    });
    const injectedOne = injectMetaTags('<html><head></head><body></body></html>', {
      title: 'Dims',
      description: 'Dims',
      image: '/og-default.png',
      imageWidth: '1200',
      url: 'https://www.sotoyfilm.my.id/dims',
      type: 'website',
    });
    check(
      'injectMetaTags emits width/height only when both are present',
      getOgContent(injectedBoth, 'og:image:width') === '1200' &&
        getOgContent(injectedBoth, 'og:image:height') === '630' &&
        getOgContent(injectedOne, 'og:image:width') === '' &&
        getOgContent(injectedOne, 'og:image:height') === ''
    );
  }

  // Alt text: the shared app shell ships on every bot response, so a blank alt
  // there becomes an accessibility/SEO regression on all 148 sitemap URLs.
  {
    const indexHtml = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
    const shellImg = /<img\b[^>]*\bsrc=["']\/sotoy-logo-full\.webp["'][^>]*>/i.exec(indexHtml)?.[0] || '';
    check(
      'index.html app-shell logo has the shared meaningful alt text',
      /alt=["']Sotoy Film[^"']*["']/i.test(shellImg) && !/\balt=["']{2}/i.test(shellImg)
    );

    const emptyAltNonDecorative = (html: string): string[] =>
      [...html.matchAll(/<img\b[^>]*>/gi)]
        .map(match => match[0])
        .filter(
          tag =>
            /\balt=(["'])\1/i.test(tag) &&
            !/\baria-hidden=(["'])true\1/i.test(tag) &&
            !/\brole=(["'])presentation\1/i.test(tag)
        );

    for (const path of [
      '/',
      '/artikel/published-article',
      '/kategori/movies',
      '/tentang-kami',
    ]) {
      const html = await (await middleware(botRequest(path))).text();
      check(
        `${path} bot HTML has no non-decorative empty-alt <img>`,
        emptyAltNonDecorative(html).length === 0
      );
    }
  }

  // Homepage structured data: bot HTML must match the client's WebSite +
  // Organization pair, now without the SearchAction that pointed at a
  // noindex /search page.
  {
    const collectSchemaNodes = (html: string): any[] => {
      const nodes: any[] = [];
      for (const match of html.matchAll(
        /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
      )) {
        try {
          const parsed = JSON.parse(match[1]);
          if (Array.isArray(parsed)) nodes.push(...parsed);
          else nodes.push(parsed);
        } catch {
          // Invalid JSON is a failure of its own; count nothing here.
        }
      }
      return nodes;
    };

    const homeHtml = await (await middleware(botRequest('/'))).text();
    const homeSchemas = collectSchemaNodes(homeHtml);
    const websiteNodes = homeSchemas.filter(node => node?.['@type'] === 'WebSite');
    const organizationNodes = homeSchemas.filter(node => node?.['@type'] === 'Organization');
    check(
      'homepage bot HTML emits exactly one WebSite JSON-LD',
      websiteNodes.length === 1
    );
    check(
      'homepage bot HTML emits exactly one Organization JSON-LD',
      organizationNodes.length === 1
    );
    check(
      'homepage WebSite no longer advertises a noindex SearchAction',
      websiteNodes[0]?.potentialAction === undefined
    );

    const websiteSchema = generateWebSiteSchema('https://www.sotoyfilm.my.id');
    const organizationSchema = generateOrganizationSchema('https://www.sotoyfilm.my.id');
    check(
      'client WebSite schema matches the bot node and omits SearchAction',
      websiteSchema['@type'] === 'WebSite' && websiteSchema.potentialAction === undefined
    );
    check(
      'client Organization schema is a single Organization node',
      organizationSchema['@type'] === 'Organization' &&
        organizationSchema['@id'] === 'https://www.sotoyfilm.my.id/#organization'
    );
  }

  // Slug input helpers: lenient while typing, strict on blur/save.
  {
    check(
      'sanitizeSlugTyping keeps a trailing hyphen while typing',
      sanitizeSlugTyping('review-') === 'review-'
    );
    check(
      'sanitizeSlugTyping keeps leading and trailing hyphens',
      sanitizeSlugTyping('-review-film-') === '-review-film-'
    );
    check(
      'sanitizeSlugTyping lowercases, strips diacritics and collapses runs',
      sanitizeSlugTyping('Review  Film') === 'review-film'
    );
    check(
      'normalizeSlugInput trims a trailing hyphen after blur',
      normalizeSlugInput('review-') === 'review'
    );
    check(
      'normalizeSlugInput trims leading and trailing hyphens',
      normalizeSlugInput('-review-film-') === 'review-film'
    );
    check(
      'normalizeSlugInput strips accents and invalid punctuation',
      normalizeSlugInput('Café Noir!!') === 'cafe-noir'
    );
    check(
      'normalizeSlugInput trims leading hyphens',
      normalizeSlugInput('-review-film-la-bola-negra') === 'review-film-la-bola-negra'
    );
    check(
      'normalizeSlugInput trims trailing hyphens',
      normalizeSlugInput('review-film--') === 'review-film'
    );
    check(
      'normalizeSlugInput collapses repeated hyphens',
      normalizeSlugInput('review---film') === 'review-film'
    );
    check(
      'normalizeSlugInput lowercases and turns separators into one hyphen',
      normalizeSlugInput('Review Film: Part 2') === 'review-film-part-2'
    );
    check(
      'normalizeSlugInput removes invalid characters on both ends',
      normalizeSlugInput('--Film: Review!!--') === 'film-review'
    );
    check('normalizeSlugInput leaves a clean slug untouched', normalizeSlugInput('dune-part-two') === 'dune-part-two');
  }

  // Category counts must come from the complete article scan, not just the
  // first 300 documents: a hub that only reaches the 3-article threshold on
  // page 2 must be indexable on the bot category route.
  {
    const sharedMockFetch = globalThis.fetch;
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    const shell = () =>
      new Response(
        '<!doctype html><html><head><title>Sotoy Film</title></head><body><div id="root"></div></body></html>',
        { status: 200, headers: { 'content-type': 'text/html' } }
      );
    const articleDocument = (
      id: string,
      category: string,
      subCategory: string
    ) => ({
      name: `projects/test/databases/(default)/documents/articles/${id}`,
      fields: {
        id: { stringValue: id },
        slug: { stringValue: id },
        title: { stringValue: `Article ${id}` },
        status: { stringValue: 'published' },
        category: { stringValue: category },
        subCategory: { stringValue: subCategory },
        publishedAtTimestamp: { stringValue: '2026-11-01T00:00:00.000Z' },
      },
    });

    const firstPage = Array.from({ length: 300 }, (_, index) =>
      articleDocument(`movie-${index + 1}`, 'movies', 'news')
    );
    const secondPage = [
      ...Array.from({ length: 3 }, (_, index) =>
        articleDocument(`gear-${index + 1}`, 'cinema-gear', 'gear-news')
      ),
      ...Array.from({ length: 147 }, (_, index) =>
        articleDocument(`movie-${301 + index}`, 'movies', 'news')
      ),
    ];
    const pageFor = (offset: number) =>
      (offset === 0 ? firstPage : offset === 300 ? secondPage : []).map(
        document => ({ document })
      );

    let failCategoryScan = false;
    globalThis.fetch = (async (input: any, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/index.html')) return shell();
      if (url.includes(':runQuery')) {
        let structuredQuery: any = null;
        try {
          structuredQuery = JSON.parse(String(init?.body || '{}')).structuredQuery;
        } catch {
          structuredQuery = null;
        }
        if (structuredQuery?.where) return json([]);
        const collectionId = structuredQuery?.from?.[0]?.collectionId;
        if (collectionId === 'films') return json([]);
        if (collectionId === 'articles') {
          const offset = Number(structuredQuery?.offset) || 0;
          if (failCategoryScan && offset >= 300) {
            return json({ error: { code: 503 } }, 503);
          }
          return json(pageFor(offset));
        }
        return json([]);
      }
      if (/\/documents\/(?:films|articles)\/[^?]+/.test(url)) return json({}, 404);
      return json({});
    }) as typeof fetch;

    clearSeoListsCache();
    const hubResponse = await middleware(botRequest('/kategori/cinema-gear'));
    const hubHtml = await hubResponse.text();
    check(
      'bot category hub counts articles beyond the first 300',
      hubResponse.status === 200 &&
        hubResponse.headers.get('x-robots-tag') === 'all' &&
        getMetaContent(hubHtml, 'robots') === ''
    );

    // A failed later page keeps the legacy first-page counts: no new failure
    // mode and no different noindex decision than before this change.
    clearSeoListsCache();
    failCategoryScan = true;
    const realWarn = console.warn;
    console.warn = () => {};
    const fallbackResponse = await middleware(botRequest('/kategori/cinema-gear'));
    console.warn = realWarn;
    check(
      'incomplete category scan keeps the legacy noindex decision',
      fallbackResponse.status === 200 &&
        fallbackResponse.headers.get('x-robots-tag') === 'noindex, follow' &&
        getMetaContent(await fallbackResponse.text(), 'robots') === 'noindex, follow'
    );

    globalThis.fetch = sharedMockFetch;
    clearSeoListsCache();
  }

  // /sitemap-all.xml is a second URL for the same sitemap. Its routing must
  // mirror /sitemap.xml exactly: same rewrite destination, same response
  // headers, and no middleware involvement for either path. Vercel's
  // config.matcher is an allowlist, so both sitemap paths are excluded by not
  // being listed.
  {
    const vercelConfig = JSON.parse(
      readFileSync(new URL('../vercel.json', import.meta.url), 'utf8')
    ) as {
      rewrites?: Array<{ source: string; destination: string }>;
      headers?: Array<{
        source: string;
        headers: Array<{ key: string; value: string }>;
      }>;
    };

    /** Vercel matcher sources are exact paths or prefixes ending in /:path*. */
    const sourceMatchesPath = (source: string, pathname: string): boolean => {
      if (source === pathname) return true;
      if (source.endsWith('/:path*')) {
        const prefix = source.slice(0, -'/:path*'.length);
        return pathname === prefix || pathname.startsWith(`${prefix}/`);
      }
      return false;
    };

    const matcherCovers = (pathname: string): boolean =>
      config.matcher.some(source => sourceMatchesPath(source, pathname));

    check(
      'middleware matcher excludes /sitemap.xml',
      !matcherCovers('/sitemap.xml')
    );
    check(
      'middleware matcher excludes /sitemap-all.xml exactly like /sitemap.xml',
      !matcherCovers('/sitemap-all.xml') && !matcherCovers('/sitemap.xml')
    );

    const rewrites = vercelConfig.rewrites || [];
    const sitemapRewrite = rewrites.find(rule => rule.source === '/sitemap.xml');
    const sitemapAllRewrite = rewrites.find(
      rule => rule.source === '/sitemap-all.xml'
    );

    check(
      '/sitemap.xml rewrite still targets the sitemap handler',
      sitemapRewrite?.destination === '/api/sitemap'
    );
    check(
      '/sitemap-all.xml rewrite uses the same destination as /sitemap.xml',
      Boolean(sitemapAllRewrite) &&
        sitemapAllRewrite?.destination === sitemapRewrite?.destination
    );
    check(
      '/sitemap-all.xml rewrite is declared before the SPA catch-all',
      rewrites.findIndex(rule => rule.source === '/sitemap-all.xml') >= 0 &&
        rewrites.findIndex(rule => rule.source === '/sitemap-all.xml') <
          rewrites.findIndex(rule => rule.destination === '/index.html')
    );

    const headerRules = vercelConfig.headers || [];
    const sitemapHeaderRule = headerRules.find(
      rule => rule.source === '/(sitemap\\.xml)'
    );
    const sitemapAllHeaderRule = headerRules.find(
      rule => rule.source === '/(sitemap-all\\.xml)'
    );

    check(
      '/sitemap.xml header rule still sets the XML content type and robots tag',
      sitemapHeaderRule?.headers.some(
        header =>
          header.key === 'Content-Type' &&
          header.value === 'application/xml; charset=utf-8'
      ) === true &&
        sitemapHeaderRule?.headers.some(
          header => header.key === 'X-Robots-Tag' && header.value === 'all'
        ) === true
    );
    check(
      '/sitemap-all.xml header rule mirrors the /sitemap.xml headers',
      Boolean(sitemapHeaderRule) &&
        Boolean(sitemapAllHeaderRule) &&
        JSON.stringify(sitemapAllHeaderRule?.headers) ===
          JSON.stringify(sitemapHeaderRule?.headers)
    );
  }

  return { passed, failed };
}

async function runTests() {
  console.log('\n============================================================');
  console.log('🧪 Sotoy Film - Edge Middleware Bot Simulation Test Suite');
  console.log('============================================================\n');

  let passedCount = 0;
  let failedCount = 0;

  for (const [index, testCase] of TEST_CASES.entries()) {
    const num = `[${index + 1}/${TEST_CASES.length}]`.padEnd(8);
    const testUrl = `https://www.sotoyfilm.my.id${testCase.path}`;

    try {
      const request = new Request(testUrl, {
        method: 'GET',
        headers: {
          'user-agent': testCase.userAgent,
        },
      });

      // Execute middleware
      const response = await middleware(request);
      const isNextPassThrough = response.headers.get('x-middleware-next') === '1';
      const actualBranch = isNextPassThrough ? 'HUMAN' : 'BOT';

      // Redirect assertions (legacy category taxonomy)
      if (testCase.expectedStatus !== undefined) {
        const actualStatus = response.status;
        const actualLocation = response.headers.get('location');

        const statusMatches = actualStatus === testCase.expectedStatus;
        const locationMatches =
          testCase.expectedLocation === undefined ||
          actualLocation === testCase.expectedLocation;

        if (!statusMatches || !locationMatches) {
          console.error(`❌ ${num} ${testCase.name}`);
          console.error(
            `   Expected ${testCase.expectedStatus}${
              testCase.expectedLocation !== undefined
                ? ` -> ${testCase.expectedLocation}`
                : ''
            }, got ${actualStatus}${actualLocation !== null ? ` -> ${actualLocation}` : ''}`
          );
          failedCount++;
          continue;
        }

        console.log(`✅ ${num} ${testCase.name} → ${actualStatus} ${actualLocation} (${testCase.path})`);
        passedCount++;
        continue;
      }

      // 1. Verify branch detection
      if (actualBranch !== testCase.expectedBranch) {
        console.error(`❌ ${num} ${testCase.name}`);
        console.error(`   Expected branch: ${testCase.expectedBranch}, got: ${actualBranch}`);
        failedCount++;
        continue;
      }

      // 2. If BOT expected, verify HTTP 200, Content-Type, and Meta tags in HTML
      if (testCase.expectedBranch === 'BOT') {
        if (response.status !== 200) {
          console.error(`❌ ${num} ${testCase.name}`);
          console.error(`   Expected status 200, got: ${response.status}`);
          failedCount++;
          continue;
        }

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('text/html')) {
          console.error(`❌ ${num} ${testCase.name}`);
          console.error(`   Expected Content-Type text/html, got: ${contentType}`);
          failedCount++;
          continue;
        }

        const bodyHtml = await response.text();
        const missingPatterns: string[] = [];

        if (testCase.expectedMetaPatterns) {
          for (const pattern of testCase.expectedMetaPatterns) {
            if (!bodyHtml.includes(pattern)) {
              missingPatterns.push(pattern);
            }
          }
        }

        if (missingPatterns.length > 0) {
          console.error(`❌ ${num} ${testCase.name}`);
          console.error(`   HTML missing expected meta patterns:`, missingPatterns);
          failedCount++;
          continue;
        }
      }

      // Success
      console.log(`✅ ${num} ${testCase.name} → ${actualBranch} (${testCase.path})`);
      passedCount++;
    } catch (err) {
      console.error(`❌ ${num} ${testCase.name} - Threw unexpected error:`, err);
      failedCount++;
    }
  }

  const crawlerResults = await runCrawlerBodyTests();
  passedCount += crawlerResults.passed;
  failedCount += crawlerResults.failed;

  console.log('\n============================================================');
  console.log(`📊 Summary: ${passedCount} Passed, ${failedCount} Failed`);
  console.log('============================================================\n');

  if (failedCount > 0) {
    process.exit(1);
  }
}

runTests();
