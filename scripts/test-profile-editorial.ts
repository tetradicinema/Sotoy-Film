import {
  getProfileArticlesByUid,
  shouldShowProfileEditorialTab,
} from '../src/utils/articleHelpers.js';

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

const assertEquals = (actual: unknown, expected: unknown, message: string) => {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message} (expected: ${JSON.stringify(expected)}, got: ${JSON.stringify(actual)})`
  );
};

const SAME_NAME = 'Sotoy Admin';

const articles = [
  {
    id: 'art-admin',
    authorId: 'admin-uid',
    author: { id: 'admin-uid', name: SAME_NAME },
    status: 'published',
  },
  {
    id: 'art-name-only',
    authorId: '',
    author: { id: '', name: SAME_NAME },
    status: 'published',
  },
  {
    id: 'art-critic',
    authorId: 'critic-uid',
    author: { id: 'critic-uid', name: SAME_NAME },
    status: 'published',
  },
  {
    id: 'art-writer-draft',
    authorId: 'writer-uid',
    author: { id: 'writer-uid', name: 'Penulis Sotoy' },
    status: 'draft',
  },
];

const tab = (targetRole: string, isOwnProfile = true, viewerCanManageEditorial = false) =>
  shouldShowProfileEditorialTab({ targetRole, isOwnProfile, viewerCanManageEditorial });

const runTests = () => {
  console.log('Running Profile Editorial Gating Tests...\n');

  assertEquals(
    getProfileArticlesByUid(articles, 'warga-uid', true).map(a => a.id),
    [],
    'warga with the admin display name gets no articles, even with owner draft visibility'
  );
  assert(
    !tab('warga_sotoy', true, false),
    'warga does not see the Editorial tab on their own profile'
  );
  assert(
    !tab('warga_sotoy', false, true),
    'warga profile never shows the Editorial tab, even when an admin is viewing'
  );

  assert(tab('penulis_sotoy'), 'penulis_sotoy sees the Editorial tab');
  assert(tab('admin'), 'admin sees the Editorial tab');
  assert(
    !tab('si_paling_sotoy', true, true),
    'critic does not see the Editorial tab even with a matching article and writer viewer'
  );
  assertEquals(
    getProfileArticlesByUid(articles, 'critic-uid', true).map(a => a.id),
    ['art-critic'],
    'critic articles are still matched by uid for data integrity, not by tab visibility'
  );

  assertEquals(
    getProfileArticlesByUid(articles, 'admin-uid', false).map(a => a.id),
    ['art-admin'],
    'admin profile matches articles by uid only; name-only article is excluded'
  );
  assertEquals(
    getProfileArticlesByUid(articles, 'writer-uid', true).map(a => a.id),
    ['art-writer-draft'],
    'profile owner/administrator keeps draft visibility for uid-matched articles'
  );
  assertEquals(
    getProfileArticlesByUid(articles, 'writer-uid', false).map(a => a.id),
    [],
    'regular visitor does not see drafts'
  );

  assert(
    tab('warga_sotoy', true, true) === false,
    'viewer writer/admin fallback cannot force the tab on a warga profile'
  );
  assert(
    shouldShowProfileEditorialTab({
      targetRole: undefined,
      isOwnProfile: true,
      viewerCanManageEditorial: true,
    }),
    'legacy own profile with writer/admin viewer keeps the Editorial tab'
  );
};

runTests();
console.log(`\n${passed} passed, ${failed} failed`);
if (failed > 0) process.exit(1);
