/**
 * Firebase Admin SDK implementation of `SyncStore`.
 *
 * Uses the project's named Firestore database (the same database configured in
 * firebase.json / firebase-applet-config.json). All queries are single-field
 * queries so no composite Firestore indexes are required.
 */

import type { DocumentSnapshot, Firestore, QueryDocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import type { DocRecord, SyncStore, SyncTransaction } from './store.js';

const snapshotData = (snapshot: DocumentSnapshot): Record<string, any> | null => {
  if (!snapshot.exists) return null;
  const data = snapshot.data();
  return data ? { ...(data as Record<string, any>) } : null;
};

const toDocRecords = (docs: QueryDocumentSnapshot[]): DocRecord[] =>
  docs.map(doc => ({ id: doc.id, data: { ...(doc.data() as Record<string, any>) } }));

export const createAdminSyncStore = (db: Firestore): SyncStore => {
  const transactionAdapter = (tx: Transaction): SyncTransaction => ({
    async getRating(ratingId) {
      return snapshotData(await tx.get(db.collection('ratings').doc(ratingId)));
    },
    setRating(ratingId, data) {
      tx.set(db.collection('ratings').doc(ratingId), data);
    },
    deleteRating(ratingId) {
      tx.delete(db.collection('ratings').doc(ratingId));
    },
    setLink(articleId, data) {
      tx.set(db.collection('articleReviewLinks').doc(articleId), data);
    },
    deleteLink(articleId) {
      tx.delete(db.collection('articleReviewLinks').doc(articleId));
    },
    async getFilm(filmId) {
      return snapshotData(await tx.get(db.collection('films').doc(filmId)));
    },
    async queryRatingsByFilm(filmId) {
      const snap = await tx.get(db.collection('ratings').where('filmId', '==', filmId));
      return toDocRecords(snap.docs);
    },
    updateFilm(filmId, data) {
      tx.set(db.collection('films').doc(filmId), data, { merge: true });
    },
  });

  return {
    async getLink(articleId) {
      return snapshotData(await db.collection('articleReviewLinks').doc(articleId).get());
    },
    async getUser(userId) {
      return snapshotData(await db.collection('users').doc(userId).get());
    },
    async getFilm(filmId) {
      return snapshotData(await db.collection('films').doc(filmId).get());
    },
    async queryRatingsForPair(filmId, userId) {
      const snap = await db.collection('ratings').where('userId', '==', userId).get();
      return toDocRecords(snap.docs).filter(doc => doc.data.filmId === filmId);
    },
    async queryRatingsBySourceArticle(articleId) {
      const snap = await db.collection('ratings').where('sourceArticleId', '==', articleId).get();
      return toDocRecords(snap.docs);
    },
    async queryArticlesByFilm(filmId) {
      const snap = await db.collection('articles').where('relatedFilmId', '==', filmId).get();
      return toDocRecords(snap.docs);
    },
    async queryScheduledArticles() {
      const snap = await db.collection('articles').where('status', '==', 'scheduled').get();
      return toDocRecords(snap.docs);
    },
    async queryRatingsByFilm(filmId) {
      const snap = await db.collection('ratings').where('filmId', '==', filmId).get();
      return toDocRecords(snap.docs);
    },
    runTransaction(fn) {
      return db.runTransaction(tx => fn(transactionAdapter(tx)));
    },
  };
};
