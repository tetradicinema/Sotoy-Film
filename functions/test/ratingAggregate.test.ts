import test from 'node:test';
import assert from 'node:assert/strict';
import { syncRatingAggregate } from '../src/ratingAggregate.js';
import { createFakeLogger, FakeSyncStore } from './fakeStore.js';

const baseFilm = (overrides: Record<string, any> = {}): Record<string, any> => ({
  id: 'film-1',
  skorSotoy: 8,
  totalVotes: 0,
  criticsSkorSotoy: 7.5,
  criticVotes: 0,
  scoreScale: 10,
  ...overrides,
});

const rating = (overrides: Record<string, any> = {}): Record<string, any> => ({
  id: 'rate-1',
  filmId: 'film-1',
  userId: 'u1',
  userRole: 'warga_sotoy',
  score: 9,
  scoreScale: 10,
  ...overrides,
});

test('community and critic ratings recompute aggregate and preserve bases/fallbacks', async () => {
  const store = new FakeSyncStore();
  store.films.set('film-1', baseFilm());

  // Community rating r1 = 9
  const r1 = rating({ id: 'r1', userId: 'u1', userRole: 'warga_sotoy', score: 9 });
  store.ratings.set('r1', r1);
  let res = await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: null,
    after: r1,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  assert.equal(res.films[0].changedFields.includes('skorSotoy'), true);
  let film = store.films.get('film-1')!;
  assert.equal(film.skorSotoy, 9);
  assert.equal(film.totalVotes, 1);
  assert.equal(film.criticsSkorSotoy, 7.5);
  assert.equal(film.criticVotes, 0);
  assert.equal(film.baseSkorSotoy, 8);
  assert.equal(film.baseCriticsSkorSotoy, 7.5);
  assert.equal(film.scoreScale, 10);

  // Critic rating r2 = 6 (penulis_sotoy)
  const r2 = rating({ id: 'r2', userId: 'u2', userRole: 'penulis_sotoy', score: 6 });
  store.ratings.set('r2', r2);
  await syncRatingAggregate(store, {
    ratingId: 'r2',
    before: null,
    after: r2,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  film = store.films.get('film-1')!;
  assert.equal(film.skorSotoy, 9);
  assert.equal(film.totalVotes, 1);
  assert.equal(film.criticsSkorSotoy, 6);
  assert.equal(film.criticVotes, 1);

  // Second critic r3 = 8 (admin) -> critic mean 7
  const r3 = rating({ id: 'r3', userId: 'u3', userRole: 'admin', score: 8 });
  store.ratings.set('r3', r3);
  await syncRatingAggregate(store, {
    ratingId: 'r3',
    before: null,
    after: r3,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  film = store.films.get('film-1')!;
  assert.equal(film.criticsSkorSotoy, 7);
  assert.equal(film.criticVotes, 2);

  // Delete r1 (last community rating) -> community falls back to base 8
  store.ratings.delete('r1');
  await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: r1,
    after: null,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  film = store.films.get('film-1')!;
  assert.equal(film.skorSotoy, 8);
  assert.equal(film.totalVotes, 0);
  assert.equal(film.baseSkorSotoy, 8);
  assert.equal(film.criticsSkorSotoy, 7);
  assert.equal(film.criticVotes, 2);

  // Delete all critics -> critic falls back to base 7.5
  store.ratings.delete('r2');
  store.ratings.delete('r3');
  await syncRatingAggregate(store, {
    ratingId: 'r2',
    before: r2,
    after: null,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  film = store.films.get('film-1')!;
  assert.equal(film.criticsSkorSotoy, 7.5);
  assert.equal(film.criticVotes, 0);
  assert.equal(film.baseCriticsSkorSotoy, 7.5);
});

test('legacy 5-scale film bases are doubled once and scoreScale becomes 10', async () => {
  const store = new FakeSyncStore();
  store.films.set(
    'film-legacy',
    {
      id: 'film-legacy',
      skorSotoy: 4.0,
      totalVotes: 0,
      criticsSkorSotoy: 3.5,
      // no criticVotes, no scoreScale, no bases
    }
  );
  const r = rating({ id: 'r1', filmId: 'film-legacy', userId: 'u1', score: 9 });
  store.ratings.set('r1', r);
  await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: null,
    after: r,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  const film = store.films.get('film-legacy')!;
  assert.equal(film.skorSotoy, 9); // one community vote
  assert.equal(film.totalVotes, 1);
  assert.equal(film.criticsSkorSotoy, 7); // base 3.5 doubled
  assert.equal(film.criticVotes, 0);
  assert.equal(film.baseSkorSotoy, 8); // 4.0 doubled
  assert.equal(film.baseCriticsSkorSotoy, 7); // 3.5 doubled
  assert.equal(film.scoreScale, 10);

  // Delete last rating -> community base fallback still 8, not re-doubled.
  store.ratings.delete('r1');
  await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: r,
    after: null,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  const after = store.films.get('film-legacy')!;
  assert.equal(after.skorSotoy, 8);
  assert.equal(after.totalVotes, 0);
  assert.equal(after.baseSkorSotoy, 8);
  assert.equal(after.criticsSkorSotoy, 7);
  assert.equal(after.baseCriticsSkorSotoy, 7);
  assert.equal(after.scoreScale, 10);
});

test('shadow and off write nothing; shadow logs the planned update', async () => {
  const store = new FakeSyncStore();
  store.films.set('film-1', baseFilm());
  const r = rating({ id: 'r1' });
  store.ratings.set('r1', r);

  const logger = createFakeLogger();
  const shadow = await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: null,
    after: r,
    mode: 'shadow',
    logger,
  });
  assert.equal(shadow.films[0].filmId, 'film-1');
  assert.equal(shadow.films[0].changedFields.includes('skorSotoy'), true);
  assert.equal(store.writes.length, 0);
  assert.equal(store.transactionCount, 0);
  assert.equal(store.films.get('film-1')!.skorSotoy, 8);
  assert.ok(logger.infos.some(entry => entry.message.includes('shadow aggregate plan')));

  store.resetCounters();
  const off = await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: null,
    after: r,
    mode: 'off',
    logger,
  });
  assert.equal(off.skipped, true);
  assert.equal(store.readCount, 0);
  assert.equal(store.transactionCount, 0);
  assert.equal(store.writes.length, 0);
});

test('likes/metadata-only changes skip the aggregate and are idempotent on repeat', async () => {
  const store = new FakeSyncStore();
  store.films.set('film-1', baseFilm());
  const r = rating({ id: 'r1', likes: 0 });
  store.ratings.set('r1', r);
  await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: null,
    after: r,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  const writesAfterFirst = store.writes.length;
  assert.ok(writesAfterFirst > 0);

  // Repeat same event -> reads+transaction happen, but no write.
  const repeat = await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: null,
    after: r,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  assert.deepEqual(repeat.films[0].changedFields, []);
  assert.equal(store.writes.length, writesAfterFirst);

  // Likes-only change -> skipped before any read/write.
  store.resetCounters();
  const liked = { ...r, likes: 4 };
  store.ratings.set('r1', liked);
  const skipped = await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: r,
    after: liked,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  assert.equal(skipped.skipped, true);
  assert.equal(store.readCount, 0);
  assert.equal(store.transactionCount, 0);
  assert.equal(store.writes.length, 0);
});

test('rating filmId change recomputes both the old and new film', async () => {
  const store = new FakeSyncStore();
  store.films.set('film-1', baseFilm({ skorSotoy: 8, totalVotes: 0 }));
  store.films.set(
    'film-2',
    baseFilm({ id: 'film-2', skorSotoy: 6, totalVotes: 0, criticsSkorSotoy: 6, criticVotes: 0 })
  );
  const before = rating({ id: 'r1', filmId: 'film-1', score: 9 });
  const after = { ...before, filmId: 'film-2' };
  store.ratings.set('r1', after);

  const res = await syncRatingAggregate(store, {
    ratingId: 'r1',
    before,
    after,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  assert.deepEqual(res.films.map(f => f.filmId).sort(), ['film-1', 'film-2']);

  const film1 = store.films.get('film-1')!;
  assert.equal(film1.skorSotoy, 8); // base fallback
  assert.equal(film1.totalVotes, 0);
  assert.equal(film1.baseSkorSotoy, 8);

  const film2 = store.films.get('film-2')!;
  assert.equal(film2.skorSotoy, 9);
  assert.equal(film2.totalVotes, 1);
  assert.equal(film2.baseSkorSotoy, 6);
  assert.equal(film2.baseCriticsSkorSotoy, 6);
});

test('missing film document is skipped safely', async () => {
  const store = new FakeSyncStore();
  const logger = createFakeLogger();
  const r = rating({ id: 'r1', filmId: 'film-missing' });
  store.ratings.set('r1', r);
  const res = await syncRatingAggregate(store, {
    ratingId: 'r1',
    before: null,
    after: r,
    mode: 'apply',
    logger,
  });
  assert.equal(res.films.length, 0);
  assert.equal(store.writes.length, 0);
  assert.ok(logger.warns.some(entry => entry.message.includes('film missing')));
});

test('role change moves a rating between critic and community aggregate sides', async () => {
  const store = new FakeSyncStore();
  store.films.set(
    'film-1',
    baseFilm({ skorSotoy: 5, totalVotes: 0, criticsSkorSotoy: 5, criticVotes: 0 })
  );
  const before = rating({ id: 'r1', userRole: 'warga_sotoy', score: 9 });
  const after = { ...before, userRole: 'penulis_sotoy' };
  store.ratings.set('r1', after);
  await syncRatingAggregate(store, {
    ratingId: 'r1',
    before,
    after,
    mode: 'apply',
    logger: createFakeLogger(),
  });
  const film = store.films.get('film-1')!;
  assert.equal(film.skorSotoy, 5); // no community ratings -> base
  assert.equal(film.totalVotes, 0);
  assert.equal(film.criticsSkorSotoy, 9);
  assert.equal(film.criticVotes, 1);
  assert.equal(film.baseSkorSotoy, 5);
  assert.equal(film.baseCriticsSkorSotoy, 5);
});
