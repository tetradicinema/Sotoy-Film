import type { FilmItem } from '../types';
import { resolveFilmDisplayScore } from './filmRatings';

export type CardRating =
  | { kind: 'score'; text: string }
  | { kind: 'none' };

/**
 * Decides what the poster card's rating box should show.
 *
 * Uses the shared display resolver so a critic-only film shows its critic
 * score immediately, a community-only film shows its community score, and a
 * film with both sides shows their mean. Legacy base-only films keep their
 * existing visible base score. A missing score is never fabricated.
 */
export function getCardRating(film: FilmItem): CardRating {
  const display = resolveFilmDisplayScore(film);
  if (!display.hasScore || display.overall === null) return { kind: 'none' };

  return { kind: 'score', text: display.overall.toFixed(1) };
}
