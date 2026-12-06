/**
 * Guards the "Explore Categories & Archives" load-more visibility rules.
 *
 * Usage:
 *   npm run test:home-explore-visibility
 */

import {
  HOME_EXPLORE_INITIAL_VISIBLE,
  HOME_EXPLORE_LOAD_MORE_STEP,
  hasMoreArticles,
  nextVisibleCount,
  remainingArticleCount,
  visibleArticleCount,
  visibleCountAfterTabChange,
} from '../src/utils/homeExploreVisibility.js';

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

function testInitialCount(): void {
  check(
    'the block starts with 7 visible articles',
    HOME_EXPLORE_INITIAL_VISIBLE === 7,
    String(HOME_EXPLORE_INITIAL_VISIBLE)
  );
  check(
    'each click adds 7 articles',
    HOME_EXPLORE_LOAD_MORE_STEP === 7 &&
      nextVisibleCount(HOME_EXPLORE_INITIAL_VISIBLE) === 14 &&
      nextVisibleCount(14) === 21
  );
}

function testTabReset(): void {
  check(
    'switching tabs resets the visible count to 7',
    visibleCountAfterTabChange('all', 'movies', 21) === 7
  );
  check(
    'selecting the same tab keeps the expanded count',
    visibleCountAfterTabChange('movies', 'movies', 21) === 21
  );
}

function testButtonVisibility(): void {
  check(
    'a 117-article tab shows the button at 7 and 14',
    hasMoreArticles(117, 7) && hasMoreArticles(117, 14)
  );
  check(
    'the button hides once the last step passes the total',
    hasMoreArticles(117, 112) === true &&
      hasMoreArticles(117, 119) === false
  );
  check(
    'a tab with exactly 7 articles shows no button',
    hasMoreArticles(7, 7) === false
  );
  check(
    'tabs with fewer than 7 articles show no button',
    hasMoreArticles(4, 7) === false && hasMoreArticles(0, 7) === false
  );
  check(
    'the label counts only the remaining hidden articles',
    remainingArticleCount(117, 7) === 110 &&
      remainingArticleCount(117, 14) === 103 &&
      remainingArticleCount(7, 7) === 0 &&
      remainingArticleCount(4, 7) === 0
  );
}

function testVisibleArticles(): void {
  check(
    'a short tab never renders more rows than it has',
    visibleArticleCount(4, 7) === 4 && visibleArticleCount(0, 7) === 0
  );
  check(
    'a long tab renders exactly the visible count',
    visibleArticleCount(117, 7) === 7 &&
      visibleArticleCount(117, 14) === 14
  );
  check(
    'the visible count is clamped to the total',
    visibleArticleCount(117, 999) === 117
  );

  let visible = HOME_EXPLORE_INITIAL_VISIBLE;
  let clicks = 0;
  while (hasMoreArticles(117, visible)) {
    visible = nextVisibleCount(visible);
    clicks++;
  }
  check(
    'clicking to the end exhausts the list without overshooting the rows shown',
    clicks === 16 &&
      visible === 119 &&
      visibleArticleCount(117, visible) === 117 &&
      remainingArticleCount(117, visible) === 0,
    `clicks=${clicks} visible=${visible}`
  );
}

console.log('\n============================================================');
console.log('🧪 Sotoy Film - Home Explore Visibility Test Suite');
console.log('============================================================\n');

testInitialCount();
testTabReset();
testButtonVisibility();
testVisibleArticles();

console.log(`\n${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);
