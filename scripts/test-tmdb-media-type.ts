import { resolveFilmTmdbMediaType, tmdbMediaType } from '../src/utils/tmdbSync';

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

  console.log(`\n${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
};

run();
