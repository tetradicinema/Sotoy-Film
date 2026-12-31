import React from 'react';
import {
  Film,
  Clock,
  Calendar,
  Users,
  Tv,
  Play,
  ChevronRight,
  Clapperboard,
} from 'lucide-react';
import type { FilmInfoBoxModel } from '../../utils/filmInfoBox';
import { ScoreBadge } from './ScoreBadge';
import { SmartLink } from './SmartLink';

interface ReviewFilmInfoBoxProps {
  model: FilmInfoBoxModel;
}

const Row: React.FC<{ label: string; children: React.ReactNode }> = ({
  label,
  children,
}) => (
  <div className="min-w-0">
    <dt className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
      {label}
    </dt>
    <dd className="mt-0.5 text-xs sm:text-[13px] font-semibold text-slate-200 break-words">
      {children}
    </dd>
  </div>
);

/**
 * Bottom-of-article film info box for film/series reviews. Every row is
 * rendered only when the shared model has real data.
 */
export const ReviewFilmInfoBox: React.FC<ReviewFilmInfoBoxProps> = ({ model }) => {
  const hasDetailRows = Boolean(
    model.year !== null ||
      model.director ||
      model.writer ||
      model.duration ||
      model.releaseDate ||
      model.studio
  );
  const hasDetails =
    Boolean(model.score) ||
    hasDetailRows ||
    model.genres.length > 0 ||
    model.whereToWatch.length > 0 ||
    model.cast.length > 0 ||
    Boolean(model.trailer) ||
    Boolean(model.filmPath);

  if (!hasDetails && !model.poster && !model.title) return null;

  return (
    <section
      id="review-film-info-box"
      aria-labelledby="review-film-info-heading"
      className="rounded-3xl border border-slate-800 bg-[#171717] p-5 sm:p-7 shadow-2xl"
    >
      <div className="flex items-center gap-3 pb-4 mb-5 border-b border-slate-800">
        <div className="w-9 h-9 rounded-xl bg-[#FF2E7E]/15 border border-[#FF2E7E]/30 flex items-center justify-center text-[#FF2E7E] shrink-0">
          <Clapperboard className="w-4 h-4" />
        </div>
        <div className="min-w-0">
          <span
            id="review-film-info-heading"
            className="block text-[10px] font-black uppercase tracking-widest text-[#FF2E7E]"
          >
            Info Film
          </span>
          {model.title && (
            <h2 className="font-display font-black text-lg sm:text-xl text-white leading-tight break-words">
              {model.title}
            </h2>
          )}
        </div>
      </div>

      <div
        className={`grid grid-cols-1 ${
          model.poster ? 'sm:grid-cols-[150px_minmax(0,1fr)]' : ''
        } gap-5 sm:gap-7 items-start`}
      >
        {model.poster && (
          <div className="w-36 sm:w-full max-w-[150px] mx-auto sm:mx-0">
            <div className="aspect-[2/3] rounded-2xl overflow-hidden border border-white/10 bg-slate-900 shadow-xl">
              <img
                src={model.poster}
                alt={`Poster ${model.title || 'film'}`}
                className="w-full h-full object-cover"
                loading="lazy"
                decoding="async"
              />
            </div>
          </div>
        )}

        <div className="min-w-0 space-y-4">
          {model.score && <ScoreBadge score={model.score} label="Skor Sotoy" />}

          {hasDetailRows && (
            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-3 rounded-2xl border border-slate-800 bg-black/30 p-4">
              {model.year !== null && <Row label="Tahun">{model.year}</Row>}
              {model.director && <Row label="Sutradara">{model.director}</Row>}
              {model.writer && <Row label="Penulis">{model.writer}</Row>}
              {model.duration && (
                <Row label="Durasi">
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    {model.duration}
                  </span>
                </Row>
              )}
              {model.releaseDate && (
                <Row label="Tanggal Rilis">
                  <span className="inline-flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <time dateTime={model.releaseDate.iso}>{model.releaseDate.label}</time>
                  </span>
                </Row>
              )}
              {model.studio && (
                <Row label="Studio">
                  <span className="inline-flex items-center gap-1.5">
                    <Film className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    {model.studio}
                  </span>
                </Row>
              )}
            </dl>
          )}

          {model.genres.length > 0 && (
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Genre
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {model.genres.map(genre => (
                  <span
                    key={genre}
                    className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 text-[11px] font-semibold text-slate-200"
                  >
                    {genre}
                  </span>
                ))}
              </div>
            </div>
          )}

          {model.whereToWatch.length > 0 && (
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Platform Nonton
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {model.whereToWatch.map((entry, index) => (
                  <span
                    key={`${entry.platform}-${entry.type || ''}-${index}`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-bold text-slate-200"
                  >
                    <Tv className="w-3 h-3 text-[#FF2E7E] shrink-0" />
                    <span>{entry.platform}</span>
                    {entry.type && (
                      <span className="text-[9px] uppercase tracking-wider text-slate-500">
                        {entry.type}
                      </span>
                    )}
                  </span>
                ))}
              </div>
            </div>
          )}

          {model.cast.length > 0 && (
            <div>
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500">
                Pemeran
              </span>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {model.cast.map(actor => (
                  <span
                    key={actor}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/70 px-2 py-0.5 text-[11px] text-slate-300"
                  >
                    <Users className="w-3 h-3 text-slate-500 shrink-0" />
                    {actor}
                  </span>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 pt-1">
            {model.trailer && (
              <a
                id="review-film-info-trailer-link"
                href={model.trailer.url}
                target="_blank"
                rel="noopener noreferrer nofollow"
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-4 py-2.5 text-xs font-black text-cyan-300 hover:bg-cyan-500/20 transition-colors"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>{model.trailer.title || 'Tonton Trailer'}</span>
              </a>
            )}
            {model.filmPath && (
              <SmartLink
                id="review-film-info-page-link"
                to={model.filmPath}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-[#FF2E7E] to-[#e0266e] px-4 py-2.5 text-xs font-black text-white shadow-lg shadow-[#FF2E7E]/20 hover:brightness-110 transition-all"
              >
                <Film className="w-3.5 h-3.5" />
                <span>Buka Halaman Film</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </SmartLink>
            )}
          </div>
        </div>
      </div>
    </section>
  );
};
