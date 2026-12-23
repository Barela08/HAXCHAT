interface HaxchatLogoProps {
  size?: number;
  showWordmark?: boolean;
  showCredit?: boolean;
  className?: string;
}

export function HaxchatLogo({
  size = 32,
  showWordmark = false,
  showCredit = false,
  className = '',
}: HaxchatLogoProps) {
  return (
    <span className={`inline-flex items-center gap-2.5 ${className}`}>
      <svg
        width={size}
        height={size}
        viewBox="0 0 512 512"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <defs>
          <linearGradient id="haxchatBrandGrad" x1="88" y1="68" x2="424" y2="420" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#39E879" />
            <stop offset="52%" stopColor="#17D8AC" />
            <stop offset="100%" stopColor="#00C8D7" />
          </linearGradient>
        </defs>
        <path
          d="M174 84L94 164V352H148V428L226 352H260L214 312H138V182L194 126H276L318 84H174Z"
          fill="url(#haxchatBrandGrad)"
        />
        <path
          d="M348 92L306 134H372V298L318 352H248L204 396H334L418 312V92H348Z"
          fill="url(#haxchatBrandGrad)"
        />
        <path
          d="M188 168H228V232H284V168H324V308H284V268H228V308H188V168Z"
          fill="url(#haxchatBrandGrad)"
        />
      </svg>
      {showWordmark && (
        <span className="flex flex-col leading-none">
          <span className="font-display text-lg font-extrabold tracking-tight text-[var(--text)] whitespace-nowrap">
            HAXCHAT
          </span>
          {showCredit && (
            <span className="mt-1 text-[11px] font-medium text-[var(--text-muted)] whitespace-nowrap">
              by HackifyPro
            </span>
          )}
        </span>
      )}
    </span>
  );
}
