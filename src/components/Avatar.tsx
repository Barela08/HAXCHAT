import { getInitials, sanitizeUrl } from '../lib/validation';

interface AvatarProps {
  name: string;
  photoURL?: string | null;
  size?: 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  online?: boolean;
  hasStory?: boolean;
  storySeen?: boolean;
  className?: string;
}

const SIZE_MAP = {
  xs: 'h-7 w-7 text-[10px]',
  sm: 'h-9 w-9 text-xs',
  md: 'h-11 w-11 text-sm',
  lg: 'h-14 w-14 text-base',
  xl: 'h-20 w-20 text-xl',
};

const BG_PALETTE = [
  'bg-[#133524] text-[#39E879]',
  'bg-[#103036] text-[#00C8D7]',
  'bg-[#1E2F23] text-[#8CEBB1]',
  'bg-[#182E2D] text-[#5EDCE4]',
];

function pickColor(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0;
  return BG_PALETTE[Math.abs(hash) % BG_PALETTE.length];
}

export function Avatar({
  name,
  photoURL,
  size = 'md',
  online,
  hasStory = false,
  storySeen = false,
  className = '',
}: AvatarProps) {
  const safeSrc = photoURL?.startsWith('data:image/')
    ? photoURL
    : sanitizeUrl(photoURL);

  const inner = (
    <>
      {safeSrc ? (
        <img
          src={safeSrc}
          alt={`${name} avatar`}
          referrerPolicy="no-referrer"
          className={`${SIZE_MAP[size]} rounded-full object-cover border border-[var(--border)]`}
        />
      ) : (
        <span
          aria-hidden="true"
          className={`${SIZE_MAP[size]} ${pickColor(name)} inline-flex items-center justify-center rounded-full font-display font-bold border border-[var(--border)]`}
        >
          {getInitials(name)}
        </span>
      )}
      {online && (
        <span
          aria-label="Online"
          className="absolute bottom-0 right-0 h-3 w-3 rounded-full border-2 border-[var(--surface)] bg-[var(--accent)]"
        />
      )}
    </>
  );

  if (hasStory) {
    return (
      <span
        className={`relative inline-flex shrink-0 rounded-full p-[2px] ${
          storySeen
            ? 'bg-gradient-to-tr from-[var(--text-muted)]/45 to-[var(--border)]'
            : 'bg-gradient-to-tr from-[#39E879] via-[#14D9B0] to-[#00C8D7]'
        } ${className}`}
      >
        <span className="relative inline-flex rounded-full bg-[var(--surface)] p-[1.5px]">
          {inner}
        </span>
      </span>
    );
  }

  return (
    <span className={`relative inline-flex shrink-0 ${className}`}>
      {inner}
    </span>
  );
}
