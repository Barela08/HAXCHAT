import { useId } from 'react';

/**
 * Distinct custom GIF logo emblem (clearly different from Photo/Emoji/Sticker icons).
 */
export function GifLogoIcon({
  size = 24,
  active = false,
  className = '',
}: {
  size?: number;
  active?: boolean;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const gradId = `hx-gif-grad-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={gradId} x1="2" y1="4" x2="30" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor={active ? '#39E879' : '#00C8D7'} />
          <stop offset="100%" stopColor={active ? '#00E5F5' : '#39E879'} />
        </linearGradient>
      </defs>
      {/* Film-frame outer badge with corner cut */}
      <rect
        x="2"
        y="6"
        width="28"
        height="20"
        rx="6"
        fill={active ? `url(#${gradId})` : 'none'}
        stroke={`url(#${gradId})`}
        strokeWidth="2.2"
      />
      {/* Sparkling motion dot */}
      <circle cx="26.5" cy="9.5" r="2.2" fill={active ? '#080D0B' : '#39E879'} />
      {/* Bold crisp GIF letters */}
      <text
        x="16"
        y="20.2"
        textAnchor="middle"
        fontSize="10.5"
        fontWeight="900"
        fontFamily="Outfit, system-ui, sans-serif"
        letterSpacing="0.04em"
        fill={active ? '#080D0B' : `url(#${gradId})`}
      >
        GIF
      </text>
    </svg>
  );
}
