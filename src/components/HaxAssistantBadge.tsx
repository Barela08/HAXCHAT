import { useId } from 'react';

interface HaxAssistantBadgeProps {
  size?: number;
  variant?: 'tile' | 'inline';
  active?: boolean;
  className?: string;
}

/**
 * Bespoke HAXCHAT Assistant emblem matching the official chamfered H speech-bubble
 * brand mark with emerald-to-cyan surface depth. Uses useId() so multiple badges
 * rendered inside a chat thread never collide on SVG gradient IDs.
 */
export function HaxAssistantBadge({
  size = 20,
  variant = 'inline',
  active = false,
  className = '',
}: HaxAssistantBadgeProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `hax_assist_g_${uid}`;
  const bgId = `hax_assist_bg_${uid}`;
  const glowId = `hax_assist_glow_${uid}`;

  if (variant === 'tile') {
    const iconSize = Math.round(size * 0.62);
    return (
      <span
        style={{ width: size, height: size }}
        className={`relative inline-flex shrink-0 items-center justify-center rounded-xl border border-[#39E879]/30 bg-gradient-to-br from-[#0F241C] via-[#091512] to-[#07191D] shadow-[inset_0_1px_0_rgba(57,232,121,0.25),0_4px_14px_rgba(0,0,0,0.35)] ${className}`}
        aria-hidden="true"
      >
        <svg
          width={iconSize}
          height={iconSize}
          viewBox="0 0 512 512"
          fill="none"
        >
          <defs>
            <linearGradient id={gradId} x1="88" y1="68" x2="424" y2="420" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#4AF28A" />
              <stop offset="52%" stopColor="#1CD8AD" />
              <stop offset="100%" stopColor="#0FD0E0" />
            </linearGradient>
            <radialGradient id={glowId} cx="50%" cy="35%" r="60%">
              <stop offset="0%" stopColor="#39E879" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#080D0B" stopOpacity="0" />
            </radialGradient>
          </defs>
          <circle cx="256" cy="256" r="240" fill={`url(#${glowId})`} />
          <path
            d="M174 84L94 164V352H148V428L226 352H260L214 312H138V182L194 126H276L318 84H174Z"
            fill={`url(#${gradId})`}
          />
          <path
            d="M348 92L306 134H372V298L318 352H248L204 396H334L418 312V92H348Z"
            fill={`url(#${gradId})`}
          />
          <path
            d="M188 168H228V232H284V168H324V308H284V268H228V308H188V168Z"
            fill={`url(#${gradId})`}
          />
        </svg>
        {active && (
          <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-[#080D0B] bg-[#39E879]" />
        )}
      </span>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={bgId} x1="0" y1="0" x2="512" y2="512" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#10281E" />
          <stop offset="100%" stopColor="#07191D" />
        </linearGradient>
        <linearGradient id={gradId} x1="88" y1="68" x2="424" y2="420" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#4AF28A" />
          <stop offset="52%" stopColor="#1CD8AD" />
          <stop offset="100%" stopColor="#0FD0E0" />
        </linearGradient>
      </defs>
      <rect width="512" height="512" rx="136" fill={`url(#${bgId})`} />
      <rect
        x="16"
        y="16"
        width="480"
        height="480"
        rx="122"
        stroke="#39E879"
        strokeOpacity="0.32"
        strokeWidth="20"
      />
      <g transform="translate(256 256) scale(0.76) translate(-256 -256)">
        <path
          d="M174 84L94 164V352H148V428L226 352H260L214 312H138V182L194 126H276L318 84H174Z"
          fill={`url(#${gradId})`}
        />
        <path
          d="M348 92L306 134H372V298L318 352H248L204 396H334L418 312V92H348Z"
          fill={`url(#${gradId})`}
        />
        <path
          d="M188 168H228V232H284V168H324V308H284V268H228V308H188V168Z"
          fill={`url(#${gradId})`}
        />
      </g>
    </svg>
  );
}
