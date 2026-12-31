/**
 * Tests for the shared film info box model + bot plain HTML:
 * - show only for film/series review articles with exact related film
 * - score always comes from the article reviewRating, never the film aggregate
 * - every optional row hides cleanly when data is missing
 * - cast capped at 8, invalid trailer/platform placeholders dropped, HTML escaped
 *
 * Usage:
 *   npm run test:film-info-box
 */

import {
  buildReviewFilmInfoBox,
  formatFilmReleaseDateLabel,
  type FilmInfoBoxFilm,
} from '../src/utils/filmInfoBox.js';
import { buildArticleBodyHtml } from '../src/lib/edge/metaInjection.js';

let passed = 0;
let failed = 0;

const assert = (condition: boolean, message: string) => {
  if (condition) {
    passed++;
    console.log(`PASS ${message}`);
  } else {
    failed++;
    console.error(`FAIL ${message}`);
  }
};

const assertEquals = (actual: any, expected: any, message: string) => {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  assert(
    same,
    `${message} (expected: ${JSON.stringify(expected)}, got: ${JSON.stringify(actual)})`
  );
};

const fullArticle = {
  subCategory: 'reviews',
  relatedFilmId: 'film-1',
  reviewRating: 8.5,
};

const fullFilm: FilmInfoBoxFilm = {
  id: 'film-1',
  slug: 'film-uji',
  title: 'Film Uji',
  year: 2024,
  poster: '/film-uji.jpg',
  director: 'Sutradara Uji',
  writer: 'Penulis Uji',
  genres: ['Sci-Fi', 'Thriller', 'Sci-Fi'],
  duration: '2j 5m',
  releaseDate: '2024-07-12',
  studio: 'Studio Uji',
  whereToWatch: [
    { platform: 'Netflix', type: 'stream', badgeColor: '#e50914' },
    { platform: 'Bioskop XXI', type: 'cinema', badgeColor: '#000000' },
    { platform: 'TMDB Global', type: 'stream', badgeColor: '#000000' },
  ],
  cast: [
    'Pemeran 1',
    'Pemeran 2',
    'Pemeran 3',
    'Pemeran 4',
    'Pemeran 5',
    'Pemeran 6',
    'Pemeran 7',
    'Pemeran 8',
    'Pemeran 9',
    'Pemeran 10',
  ],
  trailerUrl: 'https://www.youtube.com/watch?v=abc123',
  trailerTitle: 'Trailer Resmi',
};

const runTests = () => {
  console.log('Running Review Film Info Box Tests...\n');

  // Full model
  {
    const model = buildReviewFilmInfoBox(fullArticle, fullFilm);
    assert(Boolean(model), 'full review: model built');
    if (model) {
      assertEquals(model.title, 'Film Uji', 'full review: title');
      assertEquals(model.year, 2024, 'full review: year');
      assertEquals(model.score, '8.5/10', 'full review: score is article reviewRating x/10');
      assertEquals(model.director, 'Sutradara Uji', 'full review: director');
      assertEquals(model.writer, 'Penulis Uji', 'full review: writer');
      assertEquals(model.genres, ['Sci-Fi', 'Thriller'], 'full review: genres deduped');
      assertEquals(model.duration, '2j 5m', 'full review: duration');
      assertEquals(
        model.releaseDate,
        { iso: '2024-07-12', label: '12 Juli 2024' },
        'full review: release date formatted'
      );
      assertEquals(model.studio, 'Studio Uji', 'full review: studio');
      assertEquals(
        model.whereToWatch,
        [
          { platform: 'Netflix', type: 'stream' },
          { platform: 'Bioskop XXI', type: 'cinema' },
        ],
        'full review: placeholder whereToWatch dropped'
      );
      assertEquals(model.cast.length, 8, 'full review: cast capped at 8');
      assertEquals(model.cast[7], 'Pemeran 8', 'full review: keeps first 8 cast members');
      assert(!model.cast.includes('Pemeran 9'), 'full review: 9th cast member omitted');
      assertEquals(model.trailer?.url, fullFilm.trailerUrl, 'full review: trailer URL');
      assertEquals(model.trailer?.title, 'Trailer Resmi', 'full review: trailer title');
      assertEquals(model.filmPath, '/film/film-uji', 'full review: film page path');

      const html = buildArticleBodyHtml(
        { title: 'Review Film Uji', content: 'Isi artikel.' },
        null,
        null,
        model
      );
      assert(html.includes('id="review-film-info-box"'), 'bot html: info box section emitted');
      assert(html.includes('<h2>Info Film</h2>'), 'bot html: heading emitted');
      assert(html.includes('<h3>Film Uji</h3>'), 'bot html: title emitted');
      assert(
        html.includes('<img src="/film-uji.jpg" alt="Poster Film Uji"'),
        'bot html: poster emitted with alt'
      );
      assert(html.includes('<dt>Skor Sotoy</dt><dd>8.5/10</dd>'), 'bot html: article score row');
      assert(html.includes('<dt>Tahun</dt><dd>2024</dd>'), 'bot html: year row');
      assert(html.includes('<dt>Sutradara</dt><dd>Sutradara Uji</dd>'), 'bot html: director row');
      assert(html.includes('<dt>Penulis</dt><dd>Penulis Uji</dd>'), 'bot html: writer row');
      assert(html.includes('<dt>Genre</dt><dd>Sci-Fi, Thriller</dd>'), 'bot html: genres row');
      assert(html.includes('<dt>Durasi</dt><dd>2j 5m</dd>'), 'bot html: duration row');
      assert(
        html.includes(
          '<dt>Tanggal Rilis</dt><dd><time datetime="2024-07-12">12 Juli 2024</time></dd>'
        ),
        'bot html: release date row'
      );
      assert(html.includes('<dt>Studio</dt><dd>Studio Uji</dd>'), 'bot html: studio row');
      assert(
        html.includes(
          '<dt>Platform Nonton</dt><dd>Netflix (stream), Bioskop XXI (cinema)</dd>'
        ),
        'bot html: where to watch row'
      );
      assert(
        html.includes(
          '<dt>Pemeran</dt><dd>Pemeran 1, Pemeran 2, Pemeran 3, Pemeran 4, Pemeran 5, Pemeran 6, Pemeran 7, Pemeran 8</dd>'
        ),
        'bot html: cast row max 8'
      );
      assert(
        html.includes(
          '<dt>Trailer</dt><dd><a href="https://www.youtube.com/watch?v=abc123" rel="noopener nofollow">Trailer Resmi</a></dd>'
        ),
        'bot html: trailer link row'
      );
      assert(
        html.includes('<a href="/film/film-uji">Buka Halaman Film</a>'),
        'bot html: film page link emitted'
      );
    }
  }

  // Eligibility / show-hide cases
  {
    assertEquals(
      buildReviewFilmInfoBox({ ...fullArticle, subCategory: 'news' }, fullFilm),
      null,
      'omit: non-review article'
    );
    assertEquals(
      buildReviewFilmInfoBox({ ...fullArticle, subCategory: 'gear-reviews' }, fullFilm),
      null,
      'omit: gear review, even with relatedFilmId'
    );
    assertEquals(
      buildReviewFilmInfoBox({ ...fullArticle, relatedFilmId: undefined }, fullFilm),
      null,
      'omit: missing relatedFilmId'
    );
    assertEquals(
      buildReviewFilmInfoBox({ ...fullArticle, relatedFilmId: '  ' }, fullFilm),
      null,
      'omit: blank relatedFilmId'
    );
    assertEquals(
      buildReviewFilmInfoBox(fullArticle, { ...fullFilm, id: 'film-other' }),
      null,
      'omit: film id mismatches relatedFilmId'
    );
    assertEquals(
      buildReviewFilmInfoBox(fullArticle, { ...fullFilm, id: undefined }),
      null,
      'omit: film without id cannot be proven to match'
    );
    assertEquals(
      buildReviewFilmInfoBox(fullArticle, null),
      null,
      'omit: unresolved related film'
    );
  }

  // Minimal / missing fields: no invented values
  {
    const minimalFilm: FilmInfoBoxFilm = {
      id: 'film-2',
      title: 'Film Minimal',
      skorSotoy: 9.9,
    };
    const model = buildReviewFilmInfoBox(
      { subCategory: 'reviews', relatedFilmId: 'film-2' },
      minimalFilm
    );
    assert(Boolean(model), 'minimal: model still built from matching film');
    if (model) {
      assertEquals(model.score, null, 'minimal: no article rating means no score row');
      assertEquals(model.year, null, 'minimal: missing year is null');
      assertEquals(model.poster, null, 'minimal: missing poster is null');
      assertEquals(model.director, null, 'minimal: missing director is null');
      assertEquals(model.writer, null, 'minimal: missing writer is null');
      assertEquals(model.genres, [], 'minimal: missing genres is empty');
      assertEquals(model.duration, null, 'minimal: missing duration is null');
      assertEquals(model.releaseDate, null, 'minimal: missing release date is null');
      assertEquals(model.studio, null, 'minimal: missing studio is null');
      assertEquals(model.whereToWatch, [], 'minimal: missing whereToWatch is empty');
      assertEquals(model.cast, [], 'minimal: missing cast is empty');
      assertEquals(model.trailer, null, 'minimal: missing trailer is null');
      assertEquals(model.filmPath, '/film/film-minimal', 'minimal: film page path from title');
    }

    const html = buildArticleBodyHtml(
      { title: 'Review Minimal', content: 'Isi artikel.' },
      null,
      null,
      model
    );
    assert(html.includes('<h3>Film Minimal</h3>'), 'minimal html: title still shown');
    assert(!html.includes('<img'), 'minimal html: no poster img without poster');
    for (const label of [
      'Skor Sotoy',
      'Tahun',
      'Sutradara',
      'Penulis',
      'Genre',
      'Durasi',
      'Tanggal Rilis',
      'Studio',
      'Platform Nonton',
      'Pemeran',
      'Trailer',
    ]) {
      assert(!html.includes(`<dt>${label}</dt>`), `minimal html: hides empty ${label} row`);
    }
    assert(
      html.includes('<a href="/film/film-minimal">Buka Halaman Film</a>'),
      'minimal html: film page link still emitted'
    );

    const noBox = buildArticleBodyHtml(
      { title: 'Artikel Biasa', content: 'Isi artikel.' },
      null,
      null,
      null
    );
    assert(
      !noBox.includes('review-film-info-box'),
      'minimal html: no info box when model is absent'
    );
  }

  // Cast fallback + invalid values
  {
    const model = buildReviewFilmInfoBox(
      { subCategory: 'reviews', relatedFilmId: 'film-3', reviewRating: 7 },
      {
        id: 'film-3',
        title: 'Film Fallback',
        cast: ['  ', ''],
        castDetails: [
          { name: 'Aktor 1' },
          { name: 'Aktor 2' },
          { name: 'Aktor 3' },
          { name: 'Aktor 4' },
          { name: 'Aktor 5' },
          { name: 'Aktor 6' },
          { name: 'Aktor 7' },
          { name: 'Aktor 8' },
          { name: 'Aktor 9' },
        ],
        whereToWatch: [
          { platform: '   ', type: 'stream' },
          { platform: 'Bioskop / Cinema', type: 'cinema' },
        ],
        trailerUrl: 'javascript:alert(1)',
      }
    );
    assert(Boolean(model), 'fallback: model built');
    if (model) {
      assertEquals(model.score, '7.0/10', 'fallback: whole score uses one decimal');
      assertEquals(model.cast.length, 8, 'fallback: castDetails fallback capped at 8');
      assertEquals(model.cast[0], 'Aktor 1', 'fallback: castDetails names used');
      assertEquals(model.whereToWatch, [], 'fallback: invalid/placeholder platforms dropped');
      assertEquals(model.trailer, null, 'fallback: javascript trailer rejected');
      assertEquals(formatFilmReleaseDateLabel('2024-02-30'), '2024-02-30', 'date: invalid date kept as raw data');
      assertEquals(formatFilmReleaseDateLabel('  '), null, 'date: blank date hidden');
    }
  }

  // Escaping
  {
    const model = buildReviewFilmInfoBox(
      { subCategory: 'reviews', relatedFilmId: 'film-x', reviewRating: 6.5 },
      {
        id: 'film-x',
        title: '<script>alert(1)</script>',
        director: 'A & B "C"',
        poster: '/p.jpg',
        trailerUrl: 'https://example.com/trailer?a=1&b=2',
      }
    );
    const html = buildArticleBodyHtml(
      { title: 'Escaped Review', content: 'Isi.' },
      null,
      null,
      model
    );
    assert(!html.includes('<script>alert(1)</script>'), 'escape: raw script never emitted');
    assert(
      html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'),
      'escape: title escaped in bot html'
    );
    assert(html.includes('A &amp; B &quot;C&quot;'), 'escape: director escaped');
    assert(
      html.includes('href="https://example.com/trailer?a=1&amp;b=2"'),
      'escape: trailer URL attribute escaped'
    );
  }

  // Cap still holds when the info box is included
  {
    const model = buildReviewFilmInfoBox(fullArticle, fullFilm);
    const html = buildArticleBodyHtml(
      {
        title: 'Long Review',
        content: Array(5000).fill('kata').join(' '),
      },
      null,
      null,
      model
    );
    assert(html.length <= 20000, 'cap: body with info box stays under 20,000 characters');
    assert(html.includes('review-film-info-box'), 'cap: info box still present');
    assert(html.endsWith('</article>'), 'cap: body still closes with </article>');
  }

  console.log(`\nSummary: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
};

runTests();
