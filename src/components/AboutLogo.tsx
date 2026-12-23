interface AboutLogoProps {
  size?: 'sm' | 'lg';
  className?: string;
}

/**
 * Distinct geometric emblem displayed on the About page and Settings → About panel
 * for HAXCHAT by HackifyPro.
 */
export function AboutLogo({ size = 'lg', className = '' }: AboutLogoProps) {
  const iconSize = size === 'lg' ? 68 : 48;

  return (
    <div className={`inline-flex items-center gap-4 ${className}`}>
      <div
        className="relative flex shrink-0 items-center justify-center rounded-2xl border border-[#39E879]/30 bg-[#0B1410] shadow-[0_0_28px_rgba(57,232,121,0.18)]"
        style={{ width: iconSize, height: iconSize }}
      >
        <svg
          width={Math.round(iconSize * 0.72)}
          height={Math.round(iconSize * 0.72)}
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="haxAboutGrad" x1="8" y1="6" x2="56" y2="58" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#39E879" />
              <stop offset="55%" stopColor="#14D9B0" />
              <stop offset="100%" stopColor="#00C8D7" />
            </linearGradient>
          </defs>
          {/* Outer protective hexagon shield */}
          <path
            d="M32 4L55 16.5V35.5C55 46.5 45.2 55.2 32 60C18.8 55.2 9 46.5 9 35.5V16.5L32 4Z"
            stroke="url(#haxAboutGrad)"
            strokeWidth="3.2"
            strokeLinejoin="round"
            fill="rgba(57,232,121,0.08)"
          />
          {/* Inner pulse chat monogram (H + signal dot) */}
          <path
            d="M22 22V41M42 22V41M22 31.5H42"
            stroke="url(#haxAboutGrad)"
            strokeWidth="4.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          {/* Signal node spark */}
          <circle cx="32" cy="18.5" r="2.6" fill="#00C8D7" />
          <circle cx="32" cy="45" r="2.6" fill="#39E879" />
        </svg>
      </div>

      <div className="min-w-0 leading-tight">
        <p
          className={`font-display font-extrabold tracking-tight text-[var(--text)] ${
            size === 'lg' ? 'text-2xl sm:text-3xl' : 'text-xl'
          }`}
        >
          HAXCHAT
        </p>
        <p className="mt-1 text-xs font-medium text-[var(--accent)]">
          A product of HackifyPro
        </p>
        {size === 'lg' && (
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Connect Freely. Communicate Securely.
          </p>
        )}
      </div>
    </div>
  );
}
