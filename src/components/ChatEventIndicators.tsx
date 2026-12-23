import { useId } from 'react';

export function DeletedMessageIcon({ size = 18, className = '' }: { size?: number; className?: string }) {
  const uid = useId().replace(/:/g, '');
  const gradId = `hx-del-msg-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      style={{ filter: 'drop-shadow(0 0 5px rgba(0,200,215,0.4))' }}
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="26" x2="28" y2="6" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#0095B6" />
          <stop offset="100%" stopColor="#00E5F5" />
        </linearGradient>
      </defs>
      {/* Disintegrating chat bubble shell */}
      <path
        d="M7 9.5C7 7.57 8.57 6 10.5 6H20L14 12H10.5v7.5L6.5 23v-4.5C6.5 18 7 10.5 7 9.5Z"
        stroke={`url(#${gradId})`}
        strokeWidth="1.9"
        strokeLinejoin="round"
        opacity="0.88"
      />
      <path
        d="M12.5 22H21.5C23.43 22 25 20.43 25 18.5V11"
        stroke={`url(#${gradId})`}
        strokeWidth="1.9"
        strokeLinecap="round"
        strokeDasharray="2.6 2.1"
        opacity="0.82"
      />
      {/* Diagonal erasure slice */}
      <line
        x1="5"
        y1="25"
        x2="25"
        y2="5"
        stroke="#00C8D7"
        strokeWidth="2.1"
        strokeLinecap="round"
      />
      {/* Inner mini empty bubble fragment */}
      <path
        d="M14.5 14.5H19.5V18H16.8L15 19.6V18H14.5V14.5Z"
        stroke="#00E5F5"
        strokeWidth="1.35"
        strokeLinejoin="round"
        opacity="0.9"
      />
      {/* Disintegrating pixels */}
      <rect x="23" y="4.5" width="2.5" height="2.5" rx="0.5" fill="#00E5F5" />
      <rect x="26.5" y="7" width="2.2" height="2.2" rx="0.4" fill="#00C8D7" opacity="0.85" />
      <rect x="25.5" y="10.8" width="2" height="2" rx="0.4" fill="#00E5F5" opacity="0.65" />
      <rect x="22" y="8" width="1.8" height="1.8" rx="0.3" fill="#00C8D7" opacity="0.7" />
      <rect x="3.5" y="13" width="1.8" height="1.8" rx="0.3" fill="#0095B6" opacity="0.65" />
      <rect x="5" y="16.5" width="1.5" height="1.5" rx="0.3" fill="#00C8D7" opacity="0.5" />
    </svg>
  );
}

export function BlockedShieldIcon({ size = 22, className = '' }: { size?: number; className?: string }) {
  const uid = useId().replace(/:/g, '');
  const gradId = `hx-blk-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      style={{ filter: 'drop-shadow(0 0 6px rgba(255,74,90,0.45))' }}
    >
      <defs>
        <linearGradient id={gradId} x1="4" y1="4" x2="28" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FF7235" />
          <stop offset="100%" stopColor="#FF4A5A" />
        </linearGradient>
      </defs>
      {/* Shield outline */}
      <path
        d="M15 3.5L5.5 7.2V14.5C5.5 21 9.6 25.8 15 28.2C17.4 27.1 19.6 25.5 21.2 23.4"
        stroke={`url(#${gradId})`}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M15 3.5L24.5 7.2V13"
        stroke={`url(#${gradId})`}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Padlock inside shield */}
      <rect x="11" y="13.5" width="7.5" height="6.2" rx="1.5" fill={`url(#${gradId})`} />
      <path
        d="M12.6 13.5V11.3C12.6 10 13.6 9 14.8 9C16 9 17 10 17 11.3V13.5"
        stroke={`url(#${gradId})`}
        strokeWidth="1.9"
        strokeLinecap="round"
      />
      <circle cx="14.75" cy="16.4" r="1" fill="#180D0E" />
      {/* Hexagonal barrier node */}
      <path
        d="M23.2 14.8L28 17.5V22.9L23.2 25.6L18.4 22.9V17.5L23.2 14.8Z"
        fill="#1D0F10"
        stroke={`url(#${gradId})`}
        strokeWidth="1.9"
        strokeLinejoin="round"
      />
      <line x1="20.6" y1="20.2" x2="25.8" y2="20.2" stroke="#FF5E47" strokeWidth="2.1" strokeLinecap="round" />
    </svg>
  );
}

export function UnblockedShieldIcon({ size = 22, className = '' }: { size?: number; className?: string }) {
  const uid = useId().replace(/:/g, '');
  const gradId = `hx-unblk-${uid}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
      style={{ filter: 'drop-shadow(0 0 6px rgba(57,232,121,0.45))' }}
    >
      <defs>
        <linearGradient id={gradId} x1="6" y1="4" x2="26" y2="28" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6BFF9F" />
          <stop offset="100%" stopColor="#1DB954" />
        </linearGradient>
      </defs>
      <path
        d="M16 3.5L6.5 7.2V14.8C6.5 21.3 10.6 26 16 28.4C21.4 26 25.5 21.3 25.5 14.8V7.2L16 3.5Z"
        stroke={`url(#${gradId})`}
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      {/* Unlocked padlock */}
      <rect x="11.5" y="14.2" width="9" height="7" rx="1.6" fill={`url(#${gradId})`} />
      <path
        d="M13.2 14.2V11.3C13.2 9.6 14.5 8.4 16.2 8.4C17.8 8.4 19 9.5 19 11"
        stroke={`url(#${gradId})`}
        strokeWidth="2"
        strokeLinecap="round"
      />
      <circle cx="16" cy="17.5" r="1.15" fill="#0B1910" />
    </svg>
  );
}

export function DeletedMessageBubble({ timeLabel }: { timeLabel?: string }) {
  return (
    <div className="inline-flex items-center gap-2 rounded-2xl border border-dashed border-[#00C8D7]/45 bg-[#00C8D7]/[0.05] px-3 py-2 text-xs text-[var(--text-muted)]">
      <DeletedMessageIcon size={18} />
      <span className="italic">This message was deleted by the sender</span>
      {timeLabel && <span className="font-mono-tabular ml-1 text-[10px] opacity-70">{timeLabel}</span>}
    </div>
  );
}

export function UserBlockedBanner({
  username,
  onUnblock,
}: {
  username: string;
  onUnblock: () => void;
}) {
  return (
    <div
      role="status"
      className="mx-auto mb-4 flex max-w-lg flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#FF4A5A]/50 bg-[#FF4A5A]/12 px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-2.5 text-xs text-[#FF887C] dark:text-[#FFD6D2]">
        <BlockedShieldIcon size={24} />
        <div className="min-w-0">
          <p className="font-display font-bold tracking-wide text-[#FF5E47]">USER BLOCKED</p>
          <p className="text-[11px] opacity-90">
            You blocked @{username}. Messaging and calling are restricted.
          </p>
        </div>
      </div>
      <button
        type="button"
        onClick={onUnblock}
        className="min-h-[34px] shrink-0 rounded-xl border border-[#FF4A5A]/50 bg-[var(--surface)] px-3.5 text-xs font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)]"
      >
        Unblock
      </button>
    </div>
  );
}

export function UserUnblockedBanner({
  username,
  onDismiss,
}: {
  username: string;
  onDismiss?: () => void;
}) {
  return (
    <div
      role="status"
      className="mx-auto mb-4 flex max-w-lg items-center justify-between gap-3 rounded-2xl border border-[#39E879]/45 bg-[#39E879]/10 px-4 py-3"
    >
      <div className="flex min-w-0 items-center gap-2.5 text-xs text-[var(--text)]">
        <UnblockedShieldIcon size={24} />
        <div className="min-w-0">
          <p className="font-display font-bold tracking-wide text-[#39E879]">USER UNBLOCKED</p>
          <p className="text-[11px] text-[var(--text-muted)]">
            You unblocked @{username}. Chat access is now restored.
          </p>
        </div>
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          Dismiss
        </button>
      )}
    </div>
  );
}

export function ChatEventLegend() {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <div className="flex flex-col items-center rounded-2xl border border-[var(--border)] bg-[#080C0B] p-5 text-center text-white">
        <div className="my-2 flex h-14 w-14 items-center justify-center rounded-xl bg-[#00C8D7]/10">
          <DeletedMessageIcon size={40} />
        </div>
        <p className="font-display text-sm font-extrabold tracking-wide text-[#00E5F5]">DELETED MESSAGE</p>
        <p className="mt-0.5 text-[11px] text-white/60">Message revoked &amp; erased securely</p>
        <div className="mt-3 w-full rounded-xl border border-dashed border-[#00C8D7]/45 bg-white/[0.03] px-3 py-2 text-left text-[11px] italic text-white/75">
          This message was deleted by the sender
        </div>
      </div>

      <div className="flex flex-col items-center rounded-2xl border border-[var(--border)] bg-[#080C0B] p-5 text-center text-white">
        <div className="my-2 flex h-14 w-14 items-center justify-center rounded-xl bg-[#FF4A5A]/10">
          <BlockedShieldIcon size={40} />
        </div>
        <p className="font-display text-sm font-extrabold tracking-wide text-[#FF5E47]">USER BLOCKED</p>
        <p className="mt-0.5 text-[11px] text-white/60">Communication restricted</p>
        <div className="mt-3 w-full rounded-xl border border-[#FF4A5A]/45 bg-[#FF4A5A]/12 px-3 py-2 text-left text-[11px] text-[#FFD6D2]">
          You blocked this contact. Tap to unblock.
        </div>
      </div>

      <div className="flex flex-col items-center rounded-2xl border border-[var(--border)] bg-[#080C0B] p-5 text-center text-white">
        <div className="my-2 flex h-14 w-14 items-center justify-center rounded-xl bg-[#39E879]/10">
          <UnblockedShieldIcon size={40} />
        </div>
        <p className="font-display text-sm font-extrabold tracking-wide text-[#39E879]">USER UNBLOCKED</p>
        <p className="mt-0.5 text-[11px] text-white/60">Chat access restored</p>
        <div className="mt-3 w-full rounded-xl border border-[#39E879]/45 bg-[#39E879]/12 px-3 py-2 text-left text-[11px] text-[#D7FFE6]">
          You unblocked this contact. Chat is now open.
        </div>
      </div>
    </div>
  );
}
