import { useId } from 'react';

export type BrandMarkVariant = 'gradient' | 'white' | 'black' | 'cyan';

interface BrandMarkSvgProps {
  size?: number;
  variant?: BrandMarkVariant;
  cutoutColor?: string;
  glow?: boolean;
  className?: string;
}

/**
 * Flat 2D orthographic geometric chat-bubble 'H' mark matching the official
 * HAXCHAT 7-Part Logo Identity Suite by HackifyPro.
 */
export function BrandMarkSvg({
  size = 64,
  variant = 'gradient',
  cutoutColor,
  glow = false,
  className = '',
}: BrandMarkSvgProps) {
  const uid = useId().replace(/:/g, '');
  const gradId = `hx-mark-${uid}`;
  const maskId = `hx-cutout-${uid}`;

  const fillRef =
    variant === 'white'
      ? '#FFFFFF'
      : variant === 'black'
        ? '#080C0B'
        : variant === 'cyan'
          ? '#00C8D7'
          : `url(#${gradId})`;

  const glowFilter =
    glow && variant === 'gradient'
      ? 'drop-shadow(0 0 10px rgba(57,232,121,0.32)) drop-shadow(0 0 14px rgba(0,200,215,0.22))'
      : glow && variant === 'cyan'
        ? 'drop-shadow(0 0 8px rgba(0,200,215,0.55))'
        : undefined;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      style={glowFilter ? { filter: glowFilter } : undefined}
    >
      <defs>
        {variant === 'gradient' && (
          <linearGradient id={gradId} x1="14" y1="12" x2="86" y2="82" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#39E879" />
            <stop offset="52%" stopColor="#14D9B0" />
            <stop offset="100%" stopColor="#00C8D7" />
          </linearGradient>
        )}
        {!cutoutColor && (
          <mask id={maskId}>
            <rect width="100" height="100" fill="white" />
            {/* Bold rounded geometric 'H' negative cutout */}
            <rect x="29" y="26" width="15" height="40" rx="4.5" fill="black" />
            <rect x="56" y="26" width="15" height="40" rx="4.5" fill="black" />
            <rect x="38" y="40.5" width="24" height="11" rx="2.5" fill="black" />
          </mask>
        )}
      </defs>

      {/* Rounded squircle speech bubble with bottom-left tail */}
      <path
        d="M32 10H68C80.1503 10 90 19.8497 90 32V60C90 72.1503 80.1503 82 68 82H43.5L26.5 93.5C24.5 94.85 21.8 93.4 21.8 91V79.8C14.8 76.2 10 68.7 10 60V32C10 19.8497 19.8497 10 32 10Z"
        fill={fillRef}
        mask={!cutoutColor ? `url(#${maskId})` : undefined}
      />

      {cutoutColor && (
        <g fill={cutoutColor}>
          <rect x="29" y="26" width="15" height="40" rx="4.5" />
          <rect x="56" y="26" width="15" height="40" rx="4.5" />
          <rect x="38" y="40.5" width="24" height="11" rx="2.5" />
        </g>
      )}
    </svg>
  );
}

/**
 * Standalone HAXCHAT active notification bell crafted in the brand's
 * geometric language: electric cyan bell body, embedded geometric 'H'
 * chat-bubble, electric green active indicator dot at upper-right shoulder,
 * and balanced electric green clapper at bottom.
 */
export function HaxchatNotificationBellSvg({
  size = 96,
  className = '',
}: {
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const bellGradId = `hx-bell-${uid}`;
  const dotGlowId = `hx-dot-glow-${uid}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 120 120"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-label="HAXCHAT Active Notification Bell"
      className={`shrink-0 ${className}`}
    >
      <defs>
        <linearGradient id={bellGradId} x1="22" y1="18" x2="98" y2="96" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#00E5F5" />
          <stop offset="55%" stopColor="#00C8D7" />
          <stop offset="100%" stopColor="#0095B6" />
        </linearGradient>
        <radialGradient id={dotGlowId} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#39E879" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#39E879" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Subtle acoustic wing lines */}
      <path d="M18 46C15.5 51.5 14.5 57.5 15.5 63.5" stroke="#00C8D7" strokeWidth="2.4" strokeLinecap="round" opacity="0.45" />
      <path d="M102 46C104.5 51.5 105.5 57.5 104.5 63.5" stroke="#00C8D7" strokeWidth="2.4" strokeLinecap="round" opacity="0.45" />

      {/* Top crown loop */}
      <path
        d="M52 21V17.5C52 13.3579 55.3579 10 59.5 10H60.5C64.6421 10 68 13.3579 68 17.5V21"
        stroke="#00C8D7"
        strokeWidth="4.2"
        strokeLinecap="round"
      />

      {/* Geometric bell body */}
      <path
        d="M60 20C40.67 20 26 34.4 26 53.5V67.5L17.5 80.5C15.9 82.9 17.6 86 20.5 86H99.5C102.4 86 104.1 82.9 102.5 80.5L94 67.5V53.5C94 34.4 79.33 20 60 20Z"
        fill="#0B1413"
        stroke={`url(#${bellGradId})`}
        strokeWidth="4.4"
        strokeLinejoin="round"
      />

      {/* Inner subtle bevel line */}
      <path
        d="M34 78H86"
        stroke="#00C8D7"
        strokeWidth="2"
        strokeLinecap="round"
        opacity="0.32"
      />

      {/* Embedded geometric H chat-bubble in core body */}
      <path
        d="M49 39H71C76.5228 39 81 43.4772 81 49V60C81 65.5228 76.5228 70 71 70H56L48 75.5V69.2C43.5 67.7 39 64.2 39 60V49C39 43.4772 43.4772 39 49 39Z"
        fill="#00C8D7"
        opacity="0.16"
        stroke="#00C8D7"
        strokeWidth="2.4"
      />
      {/* Crisp H inside core bubble */}
      <rect x="49.5" y="46.5" width="6.2" height="16.5" rx="2" fill="#00E5F5" />
      <rect x="64.3" y="46.5" width="6.2" height="16.5" rx="2" fill="#00E5F5" />
      <rect x="53.5" y="52.4" width="13" height="4.8" rx="1.4" fill="#00E5F5" />

      {/* Balanced electric green clapper at bottom */}
      <path
        d="M48 92C49.8 98.4 54.5 103 60 103C65.5 103 70.2 98.4 72 92H48Z"
        fill="#39E879"
        style={{ filter: 'drop-shadow(0 0 8px rgba(57,232,121,0.55))' }}
      />

      {/* Upper-right shoulder electric green active notification dot */}
      <circle cx="88" cy="27" r="18" fill={`url(#${dotGlowId})`} />
      <circle cx="88" cy="27" r="11" fill="#080C0B" />
      <circle
        cx="88"
        cy="27"
        r="8.2"
        fill="#39E879"
        style={{ filter: 'drop-shadow(0 0 6px rgba(57,232,121,0.75))' }}
      />
      <circle cx="85.8" cy="24.8" r="2" fill="#D9FFE6" opacity="0.85" />
    </svg>
  );
}

/**
 * Generates clean standalone SVG markup for downloading official vector logo assets.
 */
export function buildBrandLogoSvgFile(variant: 'icon' | 'white' | 'black' | 'horizontal-dark' | 'horizontal-light'): string {
  const bubblePath =
    'M32 10H68C80.1503 10 90 19.8497 90 32V60C90 72.1503 80.1503 82 68 82H43.5L26.5 93.5C24.5 94.85 21.8 93.4 21.8 91V79.8C14.8 76.2 10 68.7 10 60V32C10 19.8497 19.8497 10 32 10Z';

  if (variant === 'white' || variant === 'black') {
    const fill = variant === 'white' ? '#FFFFFF' : '#080C0B';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none">
  <defs>
    <mask id="cut">
      <rect width="100" height="100" fill="white"/>
      <rect x="29" y="26" width="15" height="40" rx="4.5" fill="black"/>
      <rect x="56" y="26" width="15" height="40" rx="4.5" fill="black"/>
      <rect x="38" y="40.5" width="24" height="11" rx="2.5" fill="black"/>
    </mask>
  </defs>
  <path d="${bubblePath}" fill="${fill}" mask="url(#cut)"/>
</svg>`;
  }

  if (variant === 'icon') {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" fill="none">
  <defs>
    <linearGradient id="g" x1="14" y1="12" x2="86" y2="82" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#39E879"/>
      <stop offset="52%" stop-color="#14D9B0"/>
      <stop offset="100%" stop-color="#00C8D7"/>
    </linearGradient>
    <mask id="cut">
      <rect width="100" height="100" fill="white"/>
      <rect x="29" y="26" width="15" height="40" rx="4.5" fill="black"/>
      <rect x="56" y="26" width="15" height="40" rx="4.5" fill="black"/>
      <rect x="38" y="40.5" width="24" height="11" rx="2.5" fill="black"/>
    </mask>
  </defs>
  <path d="${bubblePath}" fill="url(#g)" mask="url(#cut)"/>
</svg>`;
  }

  const textColor = variant === 'horizontal-dark' ? '#FFFFFF' : '#080C0B';
  const subColor = variant === 'horizontal-dark' ? '#9AB0AC' : '#3C4A47';

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 110" fill="none">
  <defs>
    <linearGradient id="g" x1="14" y1="12" x2="86" y2="82" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#39E879"/>
      <stop offset="52%" stop-color="#14D9B0"/>
      <stop offset="100%" stop-color="#00C8D7"/>
    </linearGradient>
    <mask id="cut">
      <rect width="100" height="100" fill="white"/>
      <rect x="29" y="26" width="15" height="40" rx="4.5" fill="black"/>
      <rect x="56" y="26" width="15" height="40" rx="4.5" fill="black"/>
      <rect x="38" y="40.5" width="24" height="11" rx="2.5" fill="black"/>
    </mask>
  </defs>
  <g transform="translate(8, 5)">
    <path d="${bubblePath}" fill="url(#g)" mask="url(#cut)"/>
  </g>
  <text x="122" y="59" font-family="Outfit, system-ui, sans-serif" font-weight="800" font-size="44" letter-spacing="-0.5" fill="${textColor}">HAXCHAT</text>
  <text x="124" y="83" font-family="DM Sans, system-ui, sans-serif" font-weight="500" font-size="18" fill="${subColor}">by HackifyPro</text>
</svg>`;
}
