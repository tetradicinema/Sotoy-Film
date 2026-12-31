/**
 * Tests for the article editor review score (reviewRating) field:
 * validation, re-save preservation, explicit clearing and write sanitisation.
 * Run: npm run test:article-review-score
 */

import {
  REVIEW_SCORE_CLEAR_WARNING,
  REVIEW_SCORE_INVALID_MESSAGE,
  buildReviewRatingWrite,
  formatReviewRatingInput,
  getReviewSyncHints,
  isFilmSeriesReviewArticle,
  parseReviewRatingInput,
  sanitizeArticleWriteFields,
} from '../src/utils/articleReviewScore';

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
  assert(same, `${message} (expected: ${JSON.stringify(expected)}, got: ${JSON.stringify(actual)})`);
};

console.log('Running Article Review Score Tests...\n');

// ---------------------------------------------------------------------------
// Eligibility / visibility
// ---------------------------------------------------------------------------
assert(
  isFilmSeriesReviewArticle({ subCategory: 'reviews' }),
  'eligibility: film/series reviews show the score field'
);
assert(
  !isFilmSeriesReviewArticle({ subCategory: 'gear-reviews' }),
  'eligibility: gear reviews do not show the film score field'
);
assert(
  !isFilmSeriesReviewArticle({ subCategory: 'news' }),
  'eligibility: news articles do not show the score field'
);

// ---------------------------------------------------------------------------
// Validation: 1-10, one decimal, comma or dot accepted
// ---------------------------------------------------------------------------
const expectValid = (input: string, expected: number) => {
  const result = parseReviewRatingInput(input);
  assertEquals(result, { kind: 'valid', value: expected }, `validation: "${input}" -> ${expected}`);
};
expectValid('1', 1);
expectValid('10', 10);
expectValid('10.0', 10);
expectValid('1.0', 1);
expectValid('8.5', 8.5);
expectValid('8,5', 8.5);
expectValid(' 7,0 ', 7);

for (const invalid of ['0', '0.9', '10.1', '11', '-5', '8.55', '8,55', '8.', '.5', 'abc', '8,5,1', '1e1']) {
  const result = parseReviewRatingInput(invalid);
  assert(
    result.kind === 'invalid',
    `validation: "${invalid}" is rejected`
  );
}

assertEquals(parseReviewRatingInput(''), { kind: 'empty', value: null }, 'validation: empty is allowed');
assertEquals(parseReviewRatingInput('   '), { kind: 'empty', value: null }, 'validation: whitespace is empty');

// ---------------------------------------------------------------------------
// Formatting / loading existing value
// ---------------------------------------------------------------------------
assertEquals(formatReviewRatingInput(8.5), '8.5', 'format: 8.5 loads as "8.5"');
assertEquals(formatReviewRatingInput(8), '8', 'format: 8 loads as "8"');
assertEquals(formatReviewRatingInput(undefined), '', 'format: missing value loads empty');
assertEquals(formatReviewRatingInput(11), '', 'format: invalid stored value loads empty');

// ---------------------------------------------------------------------------
// Re-save preserves reviewRating (and never sends strings/null/undefined)
// ---------------------------------------------------------------------------
const resave = buildReviewRatingWrite({
  subCategory: 'reviews',
  input: '8',
  existingReviewRating: 8,
});
assertEquals(
  { status: resave.status, reviewRating: resave.reviewRating, deleteReviewRating: resave.deleteReviewRating },
  { status: 'valid', reviewRating: 8, deleteReviewRating: false },
  're-save: existing reviewRating 8 is preserved as a number'
);
assertEquals(typeof resave.reviewRating, 'number', 're-save: reviewRating payload is a number');

const resaveComma = buildReviewRatingWrite({
  subCategory: 'reviews',
  input: '8,5',
  existingReviewRating: 8,
});
assertEquals(resaveComma.reviewRating, 8.5, 're-save: comma decimal is stored as number 8.5');

const newEmpty = buildReviewRatingWrite({
  subCategory: 'reviews',
  input: '',
  existingReviewRating: undefined,
});
assertEquals(
  { status: newEmpty.status, hasRating: 'reviewRating' in newEmpty, deleteReviewRating: newEmpty.deleteReviewRating },
  { status: 'empty', hasRating: false, deleteReviewRating: false },
  're-save: empty new score omits reviewRating'
);

const notReview = buildReviewRatingWrite({
  subCategory: 'news',
  input: '8.5',
  existingReviewRating: 8,
});
assertEquals(
  { status: notReview.status, hasRating: 'reviewRating' in notReview, deleteReviewRating: notReview.deleteReviewRating },
  { status: 'not-applicable', hasRating: false, deleteReviewRating: false },
  're-save: non film/series review omits and preserves existing field'
);

// AppContext guard keeps valid reviewRating + reviewedProduct intact on re-save.
const sanitized = sanitizeArticleWriteFields({
  title: 'Judul',
  reviewRating: 8.5,
  reviewedProduct: { name: 'Kamera Uji', brand: 'Sony' },
});
assertEquals(sanitized.reviewRating, 8.5, 're-save: sanitizer keeps valid numeric reviewRating');
assertEquals(
  sanitized.reviewedProduct,
  { name: 'Kamera Uji', brand: 'Sony' },
  're-save: sanitizer never drops reviewedProduct'
);

for (const badValue of [undefined, null, '8', '8,5', NaN, Infinity, 0, 11, {}]) {
  const cleaned = sanitizeArticleWriteFields({
    reviewRating: badValue,
    reviewedProduct: { name: 'Kamera Uji' },
  });
  assert(!('reviewRating' in cleaned), `re-save: sanitizer omits invalid reviewRating ${String(badValue)}`);
  assertEquals(cleaned.reviewedProduct, { name: 'Kamera Uji' }, `re-save: reviewedProduct kept for invalid ${String(badValue)}`);
}

// ---------------------------------------------------------------------------
// Clearing an existing score: explicit delete + withdrawal warning
// ---------------------------------------------------------------------------
const cleared = buildReviewRatingWrite({
  subCategory: 'reviews',
  input: '',
  existingReviewRating: 8,
});
assertEquals(
  { status: cleared.status, hasRating: 'reviewRating' in cleared, delete: cleared.deleteReviewRating },
  { status: 'empty', hasRating: false, delete: true },
  'clear: clearing existing score requests explicit delete and sends no reviewRating'
);
assertEquals(cleared.warning, REVIEW_SCORE_CLEAR_WARNING, 'clear: withdrawal warning is returned');
assert(
  Boolean(cleared.warning?.includes('dicabut') && cleared.warning?.includes('rating film')),
  'clear: warning says the film rating will be withdrawn'
);

const clearedAgain = buildReviewRatingWrite({
  subCategory: 'reviews',
  input: '   ',
  existingReviewRating: null,
});
assertEquals(clearedAgain.deleteReviewRating, false, 'clear: empty without existing score does not delete');
assertEquals(clearedAgain.warning, undefined, 'clear: no warning when there was no existing score');

// ---------------------------------------------------------------------------
// Validation blocks invalid saves and never produces a write value
// ---------------------------------------------------------------------------
for (const invalid of ['0', '11', '8,55', 'abc']) {
  const result = buildReviewRatingWrite({
    subCategory: 'reviews',
    input: invalid,
    existingReviewRating: 8,
  });
  assertEquals(result.status, 'invalid', `validation: write rejected for "${invalid}"`);
  assert(!('reviewRating' in result), `validation: no reviewRating value built for "${invalid}"`);
  assertEquals(result.deleteReviewRating, false, `validation: invalid input never deletes "${invalid}"`);
  assertEquals(result.error, REVIEW_SCORE_INVALID_MESSAGE, `validation: error message for "${invalid}"`);
}

// ---------------------------------------------------------------------------
// Editor hints use shared eligibility logic
// ---------------------------------------------------------------------------
const critic = { id: 'user-1', role: 'penulis_sotoy', name: 'Kritikus' };
const warga = { id: 'user-1', role: 'warga_sotoy', name: 'Warga' };

const missingFilm = getReviewSyncHints({
  subCategory: 'reviews',
  score: 8.5,
  relatedFilmId: null,
  authorId: 'user-1',
  authorUser: critic,
});
assertEquals(missingFilm, { missingFilm: true, ineligibleRole: false }, 'hints: missing related film detected');

const badRole = getReviewSyncHints({
  subCategory: 'reviews',
  score: 8.5,
  relatedFilmId: 'film-1',
  authorId: 'user-1',
  authorUser: warga,
});
assertEquals(badRole, { missingFilm: false, ineligibleRole: true }, 'hints: ineligible author role detected');

const noScore = getReviewSyncHints({
  subCategory: 'reviews',
  score: null,
  relatedFilmId: null,
  authorId: 'user-1',
  authorUser: warga,
});
assertEquals(noScore, { missingFilm: false, ineligibleRole: false }, 'hints: no hints when score is empty');

const ready = getReviewSyncHints({
  subCategory: 'reviews',
  score: 8.5,
  relatedFilmId: 'film-1',
  authorId: 'user-1',
  authorUser: critic,
});
assertEquals(ready, { missingFilm: false, ineligibleRole: false }, 'hints: no hints when ready to sync');

console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
