import React from 'react';
import { Star } from 'lucide-react';

export interface ScoreBadgeProps {
  /** Film card score text ("8.5") or a number/10 label ("8.5/10"). */
  score?: string | number | null;
  /** Optional small label shown next to the badge, e.g. "Skor Sotoy". */
  label?: string;
  id?: string;
  className?: string;
}

const normalizeScoreText = (score: string | number | null | undefined): string | null => {
  if (typeof score === 'number') {
    return Number.isFinite(score) ? score.toFixed(1) : null;
  }
  if (typeof score === 'string') {
    const match = /^(\d+(?:\.\d+)?)(?:\s*\/\s*10)?$/.exec(score.trim());
    if (match) return Number(match[1]).toFixed(1);
  }
  return null;
};

/**
 * Shared black/yellow score badge used by film cards, review article headers,
 * and the review film info box. Keeps the film card styling in one place.
 */
export const ScoreBadge: React.FC<ScoreBadgeProps> = ({
  score,
  label,
  id,
  className,
}) => {
  const scoreText = normalizeScoreText(score);

  return (
    <div id={id} className={`inline-flex items-center gap-2 ${className || ''}`}>
      {label && (
        <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
          {label}
        </span>
      )}
      <span
        className={`inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-2 py-1 ${
          scoreText !== null
            ? 'bg-[#0A0A0A] border-[#FFD000]'
            : 'bg-[#0A0A0A] border-slate-600'
        }`}
      >
        {scoreText !== null ? (
          <>
            <Star className="w-3.5 h-3.5 shrink-0 text-[#FFD000] fill-current" />
            <span className="text-lg font-black text-white leading-none tabular-nums">
              {scoreText}
            </span>
            <span className="text-[10px] font-bold text-slate-400 leading-none">/10</span>
          </>
        ) : (
          <span className="text-[10px] font-bold text-slate-400">Belum ada skor</span>
        )}
      </span>
    </div>
  );
};
