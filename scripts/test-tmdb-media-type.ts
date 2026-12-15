import { resolveFilmTmdbMediaType, tmdbMediaType } from '../src/utils/tmdbSync';
import { resolveAmbiguousAnimationMediaType } from '../src/utils/tmdbMediaMatch';

let passed = 0;
let failed = 0;

const assert = (condition: boolean, message: string) => {
  if (condition) {
    passed++;
    console.log(`V ${message}`);
  } else {
    failed++;
    console.error(`X ${message}`);
  }
};

const assertEquals = (actual: any, expected: any, message: string) => {
  const same = JSON.stringify(actual) === JSON.stringify(expected);
  assert(same, `${message} (expected: ${JSON.stringify(expected)}, got: ${JSON.stringify(actual)})`);
};

const run = () => {
  console.log('Running TMDB media type resolver tests...\n');

  // Stored field wins over heuristics
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'animation', duration: '24m', tmdbMediaType: 'tv' }),
    'tv',
    'stored tmdbMediaType tv wins for animation'
  );
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'series', duration: '', tmdbMediaType: 'movie' }),
    'movie',
    'stored tmdbMediaType movie wins even when type is series'
  );
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'movie', duration: '', tmdbMediaType: 'movie' }),
    'movie',
    'movie with stored movie stays movie'
  );

  // Series gives tv when no stored field
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'series', duration: '45m' }),
    'tv',
    'series gives tv when no stored field'
  );
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'series' }),
    'tv',
    'series gives tv even with missing duration'
  );

  // Animation fallback uses legacy duration heuristic when no stored field
  // "24m" has no "episode" keyword, so the old heuristic resolves to 'movie'.
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'animation', duration: '24m' }),
    tmdbMediaType({ type: 'animation', duration: '24m' }),
    'animation with no stored field and duration "24m" falls back to old heuristic'
  );
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'animation', duration: '24m' }),
    'movie',
    'animation with no stored field and duration "24m" resolves to movie via old heuristic (no episode keyword)'
  );
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'animation', duration: '2 Episodes' }),
    'tv',
    'animation with no stored field and episode duration falls back to tv via old heuristic'
  );
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'animation', duration: '1h 52m' }),
    'movie',
    'animation with no stored field and movie-like duration falls back to movie'
  );
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'animation', duration: '' }),
    'movie',
    'animation with no stored field and empty duration falls back to movie'
  );

  // Plain movie
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'movie', duration: '2h' }),
    'movie',
    'movie without stored field resolves to movie'
  );

  // Legacy heuristic remains unchanged for direct callers
  assertEquals(tmdbMediaType({ type: 'animation', duration: '2 Episodes' }), 'tv', 'tmdbMediaType heuristic still treats episode durations as tv');
  assertEquals(tmdbMediaType({ type: 'series', duration: '' }), 'tv', 'tmdbMediaType heuristic still treats series as tv');
  assertEquals(tmdbMediaType({ type: 'movie', duration: '' }), 'movie', 'tmdbMediaType heuristic still treats movie as movie');

  // Unknown/missing stored value is ignored (backward compat)
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'animation', duration: '2 Episodes', tmdbMediaType: undefined }),
    'tv',
    'undefined stored field falls back to heuristic'
  );
  assertEquals(
    resolveFilmTmdbMediaType({ type: 'animation', duration: '2 Episodes', tmdbMediaType: 'bogus' as any }),
    'tv',
    'invalid stored field falls back to heuristic'
  );

  console.log('\nAmbiguous animation (legacy, no tmdbMediaType) matching tests...\n');

  const onePunchFilm = { title: 'One-Punch Man', originalTitle: 'One Punch Man', year: 2015, duration: '24m' };

  // matching tv title and year picks tv
  assertEquals(
    resolveAmbiguousAnimationMediaType(onePunchFilm, [
      { mediaType: 'movie', title: 'One-Punch Man', originalTitle: 'One-Punch Man', releaseDate: '2015-12-05' },
      { mediaType: 'tv', title: 'One-Punch Man', originalTitle: 'ワンパンマン', releaseDate: '2015-10-05' },
    ]),
    'tv',
    'matching tv title and year picks tv (One-Punch Man case)'
  );

  // movie-only title match picks movie
  assertEquals(
    resolveAmbiguousAnimationMediaType(
      { title: 'Spirited Away', originalTitle: 'Sen to Chihiro no Kamikakushi', year: 2001, duration: '2h 5m' },
      [
        { mediaType: 'movie', title: 'Spirited Away', originalTitle: '千と千尋の神隠し', releaseDate: '2001-07-20' },
        { mediaType: 'tv', title: 'Some Other Show', originalTitle: 'Other', releaseDate: '2001-01-01' },
      ]
    ),
    'movie',
    'movie-only title+year match picks movie'
  );

  // both match with a short duration picks tv
  assertEquals(
    resolveAmbiguousAnimationMediaType(
      { title: 'Example Anime', originalTitle: 'Example Anime', year: 2020, duration: '24m' },
      [
        { mediaType: 'movie', title: 'Example Anime', originalTitle: 'Example Anime', releaseDate: '2020-01-01' },
        { mediaType: 'tv', title: 'Example Anime', originalTitle: 'Example Anime', releaseDate: '2020-04-01' },
      ]
    ),
    'tv',
    'both match with a short duration picks tv'
  );

  // neither matches and no clue returns none
  assertEquals(
    resolveAmbiguousAnimationMediaType(
      { title: 'Completely Different', originalTitle: 'Unrelated', year: 1999, duration: '' },
      [
        { mediaType: 'movie', title: 'Another Movie', originalTitle: 'Another Movie', releaseDate: '2010-01-01' },
        { mediaType: 'tv', title: 'Another Show', originalTitle: 'Another Show', releaseDate: '2012-01-01' },
      ]
    ),
    'none',
    'neither matches and no clue returns none'
  );

  // punctuation and case differences still match
  assertEquals(
    resolveAmbiguousAnimationMediaType(
      { title: 'One Punch Man!', originalTitle: 'ONE-PUNCH  MAN', year: 2015, duration: '24m' },
      [
        { mediaType: 'movie', title: 'Totally Different', originalTitle: 'Nope', releaseDate: '2015-01-01' },
        { mediaType: 'tv', title: 'one-punch man', originalTitle: 'ワンパンマン', releaseDate: '2015-10-05' },
      ]
    ),
    'tv',
    'punctuation and case differences still match (picks tv)'
  );

  // extra safety: both match but duration indicates movie-length => movie
  assertEquals(
    resolveAmbiguousAnimationMediaType(
      { title: 'Example Anime', originalTitle: 'Example Anime', year: 2020, duration: '1h 45m' },
      [
        { mediaType: 'movie', title: 'Example Anime', originalTitle: 'Example Anime', releaseDate: '2020-01-01' },
        { mediaType: 'tv', title: 'Example Anime', originalTitle: 'Example Anime', releaseDate: '2020-04-01' },
      ]
    ),
    'movie',
    'both match but movie-length duration picks movie'
  );

  // neither matches but duration contains "episode" => tv
  assertEquals(
    resolveAmbiguousAnimationMediaType(
      { title: 'No Match', originalTitle: '', year: 2020, duration: '12 Episodes' },
      [
        { mediaType: 'movie', title: 'Other', originalTitle: 'Other', releaseDate: '2011-01-01' },
        { mediaType: 'tv', title: 'Different', originalTitle: 'Different', releaseDate: '2012-01-01' },
      ]
    ),
    'tv',
    'neither matches but duration contains "episode" prefers tv'
  );

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
};

run();
