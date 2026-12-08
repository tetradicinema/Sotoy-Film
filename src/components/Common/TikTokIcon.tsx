import React from 'react';

export interface TikTokIconProps {
  className?: string;
  /** Intrinsic square size; CSS classes still control the rendered size. */
  size?: number;
}

/**
 * Official TikTok PNG supplied by the owner. Never recolor, crop or redraw it.
 * Decorative: the surrounding link carries the accessible name.
 */
const TikTokIcon: React.FC<TikTokIconProps> = ({ className, size = 16 }) => (
  <img
    src="/TikTok_Icon_Black_Circle.png"
    alt=""
    width={size}
    height={size}
    className={className}
    loading="lazy"
    decoding="async"
    aria-hidden="true"
    draggable={false}
  />
);

export default TikTokIcon;
