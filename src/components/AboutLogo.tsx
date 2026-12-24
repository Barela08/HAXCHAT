interface AboutLogoProps {
  size?: 'sm' | 'lg';
  className?: string;
}

/**
 * Updated geometric emblem displayed on the About page and Settings → About panel
 * for HAXCHAT by HackifyPro.
 */
export function AboutLogo({ size = 'lg', className = '' }: AboutLogoProps) {
  const iconSize = size === 'lg' ? 68 : 48;

  return (
    <div className={`inline-flex items-center gap-4 ${className}`}>
      <div
        className="relative flex shrink-0 items-center justify-center rounded-full border border-[#00C8D7]/35 bg-gradient-to-br from-[#0F241A] via-[#0B1714] to-[#081920] shadow-[0_0_28px_rgba(0,200,215,0.2)]"
        style={{ width: iconSize, height: iconSize }}
      >
        <svg
          width={Math.round(iconSize * 0.7)}
          height={Math.round(iconSize * 0.7)}
          viewBox="0 0 64 64"
          fill="none"
          aria-hidden="true"
        >
          <defs>
            <linearGradient id="haxAboutGrad" x1="8" y1="8" x2="56" y2="56" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00C8D7" />
              <stop offset="50%" stopColor="#14D9B0" />
              <stop offset="100%" stopColor="#39E879" />
            </linearGradient>
          </defs>
          {/* Layered rounded chat emblem */}
          <rect
            x="9"
            y="10"
            width="46"
            height="36"
            rx="14"
            stroke="url(#haxAboutGrad)"
            strokeWidth="3.2"
            fill="rgba(0,200,215,0.08)"
          />
          {/* Subtle speech tail */}
          <path
            d="M21 46L15 54L30 46"
            stroke="url(#haxAboutGrad)"
            strokeWidth="3.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="rgba(57,232,121,0.12)"
          />
          {/* Clean geometric 'i' / info beacon fused with signal pulse */}
          <circle cx="32" cy="21" r="3.4" fill="#39E879" />
          <path
            d="M32 29V38"
            stroke="url(#haxAboutGrad)"
            strokeWidth="4.4"
            strokeLinecap="round"
          />
          <circle cx="21" cy="28" r="2.2" fill="#00C8D7" fillOpacity="0.85" />
          <circle cx="43" cy="28" r="2.2" fill="#39E879" fillOpacity="0.85" />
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
