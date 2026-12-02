import { hasFilmEditorialValue } from '../src/utils/filmIndexing';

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

// Fail-open: a missing document must never deindex a page.
assert(hasFilmEditorialValue(null), 'null film is treated as indexable (fail-open)');
assert(hasFilmEditorialValue(undefined), 'undefined film is treated as indexable (fail-open)');
assert(hasFilmEditorialValue('not-an-object'), 'non-object film is treated as indexable (fail-open)');

// Critic evidence alone is enough.
assert(
  hasFilmEditorialValue({ criticVotes: 1, totalVotes: 0 }),
  'criticVotes > 0 is indexable'
);
assert(
  hasFilmEditorialValue({ criticVotes: '2' }),
  'numeric-string criticVotes is indexable'
);

// Community threshold is exactly 3.
assert(
  hasFilmEditorialValue({ criticVotes: 0, totalVotes: 3 }),
  'totalVotes === 3 is indexable'
);
assert(
  !hasFilmEditorialValue({ criticVotes: 0, totalVotes: 2 }),
  'totalVotes === 2 is noindex'
);
assert(
  !hasFilmEditorialValue({ criticVotes: 0, totalVotes: 1 }),
  'totalVotes === 1 is noindex'
);
assert(
  hasFilmEditorialValue({ totalVotes: '3' }),
  'numeric-string totalVotes === 3 is indexable'
);

// Scores are not evidence, and garbage values must not accidentally match.
assert(
  !hasFilmEditorialValue({ skorSotoy: 9.5, criticsSkorSotoy: 9.1 }),
  'scores without vote counts are noindex'
);
assert(
  !hasFilmEditorialValue({ criticVotes: 0, totalVotes: 0 }),
  'zero vote counters are noindex'
);
assert(!hasFilmEditorialValue({}), 'missing vote counters are noindex');
assert(
  !hasFilmEditorialValue({ criticVotes: NaN, totalVotes: NaN }),
  'NaN vote counters are noindex'
);
assert(
  !hasFilmEditorialValue({ criticVotes: 'abc', totalVotes: 'abc' }),
  'non-numeric vote counters are noindex'
);

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) {
  process.exit(1);
}
