import { useId } from 'react';

export type MessageDeliveryStatus = 'offline' | 'sent' | 'delivered' | 'seen';

const STATUS_META: Record<MessageDeliveryStatus, { label: string; title: string; color: string }> = {
  offline: {
    label: 'Offline',
    title: 'Waiting for network…',
    color: '#FF8800',
  },
  sent: {
    label: 'Sent',
    title: 'Message transmitted to server',
    color: '#39E879',
  },
  delivered: {
    label: 'Delivered',
    title: 'Arrived on recipient device',
    color: '#00C8D7',
  },
  seen: {
    label: 'Seen',
    title: 'Recipient viewed message',
    color: '#00C8D7',
  },
};

export function MessageStatusIcon({
  status,
  size = 15,
  className = '',
}: {
  status: MessageDeliveryStatus;
  size?: number;
  className?: string;
}) {
  const uid = useId().replace(/:/g, '');
  const meta = STATUS_META[status];

  if (status === 'offline') {
    return (
      <span
        title={`${meta.label} · ${meta.title}`}
        aria-label={meta.label}
        className={`inline-flex shrink-0 items-center ${className}`}
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          style={{ filter: 'drop-shadow(0 0 3px rgba(255,136,0,0.45))' }}
        >
          <path
            d="M3.5 9.2a13.2 13.2 0 0 1 17 0"
            stroke="#FF8800"
            strokeWidth="2.1"
            strokeLinecap="round"
            opacity="0.72"
          />
          <path
            d="M6.8 12.8a8.6 8.6 0 0 1 10.4 0"
            stroke="#FF8800"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <path
            d="M10.1 16.3a4 4 0 0 1 3.8 0"
            stroke="#FF8800"
            strokeWidth="2.1"
            strokeLinecap="round"
          />
          <circle cx="12" cy="19.3" r="1.6" fill="#FF8800" />
          <line
            x1="4.5"
            y1="4.5"
            x2="19.5"
            y2="19.5"
            stroke="#FF8800"
            strokeWidth="2.3"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }

  if (status === 'sent') {
    return (
      <span
        title={`${meta.label} · ${meta.title}`}
        aria-label={meta.label}
        className={`inline-flex shrink-0 items-center ${className}`}
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          style={{ filter: 'drop-shadow(0 0 4px rgba(57,232,121,0.5))' }}
        >
          <circle cx="12" cy="12" r="3" fill="#39E879" />
          <path
            d="M8.1 8.1a5.5 5.5 0 0 0 0 7.8M15.9 8.1a5.5 5.5 0 0 1 0 7.8"
            stroke="#39E879"
            strokeWidth="2"
            strokeLinecap="round"
          />
          <path
            d="M5.2 5.2a9.6 9.6 0 0 0 0 13.6M18.8 5.2a9.6 9.6 0 0 1 0 13.6"
            stroke="#39E879"
            strokeWidth="1.9"
            strokeLinecap="round"
            opacity="0.82"
          />
        </svg>
      </span>
    );
  }

  if (status === 'delivered') {
    const gradId = `hx-del-${uid}`;
    return (
      <span
        title={`${meta.label} · ${meta.title}`}
        aria-label={meta.label}
        className={`inline-flex shrink-0 items-center ${className}`}
      >
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          aria-hidden="true"
          style={{ filter: 'drop-shadow(0 0 4px rgba(0,200,215,0.45))' }}
        >
          <defs>
            <linearGradient id={gradId} x1="4" y1="20" x2="20" y2="4" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#00C8D7" />
              <stop offset="100%" stopColor="#39E879" />
            </linearGradient>
          </defs>
          <rect
            x="3.5"
            y="12.5"
            width="8.5"
            height="5.5"
            rx="2.75"
            transform="rotate(-45 7.75 15.25)"
            stroke={`url(#${gradId})`}
            strokeWidth="2.1"
          />
          <rect
            x="12"
            y="6"
            width="8.5"
            height="5.5"
            rx="2.75"
            transform="rotate(-45 16.25 8.75)"
            stroke={`url(#${gradId})`}
            strokeWidth="2.1"
          />
          <line
            x1="9.6"
            y1="14.4"
            x2="14.4"
            y2="9.6"
            stroke={`url(#${gradId})`}
            strokeWidth="2.1"
            strokeLinecap="round"
          />
        </svg>
      </span>
    );
  }

  return (
    <span
      title={`${meta.label} · ${meta.title}`}
      aria-label={meta.label}
      className={`inline-flex shrink-0 items-center ${className}`}
    >
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        style={{ filter: 'drop-shadow(0 0 4px rgba(0,200,215,0.55))' }}
      >
        <path
          d="M2.5 12s3.8-6.2 9.5-6.2S21.5 12 21.5 12s-3.8 6.2-9.5 6.2S2.5 12 2.5 12Z"
          stroke="#00C8D7"
          strokeWidth="2.1"
          strokeLinejoin="round"
        />
        <circle cx="12" cy="12" r="3.4" stroke="#00C8D7" strokeWidth="1.9" />
        <circle cx="12" cy="12" r="1.4" fill="#00C8D7" />
        <circle cx="13.2" cy="10.8" r="0.65" fill="#E0FBFF" />
      </svg>
    </span>
  );
}

const LEGEND_ITEMS: { status: MessageDeliveryStatus; heading: string; desc: string; sample: string }[] = [
  { status: 'offline', heading: 'OFFLINE', desc: 'Waiting for network…', sample: 'Is the server ready?' },
  { status: 'sent', heading: 'SENT', desc: 'Transmitted to server', sample: 'Pushing updates now' },
  { status: 'delivered', heading: 'DELIVERED', desc: 'Arrived on recipient device', sample: 'Tests passed!' },
  { status: 'seen', heading: 'SEEN', desc: 'Recipient viewed message', sample: 'Everything is live!' },
];

export function MessageStatusLegend() {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {LEGEND_ITEMS.map(({ status, heading, desc, sample }) => (
        <div
          key={status}
          className="flex flex-col items-center rounded-2xl border border-[var(--border)] bg-[#080C0B] p-4 text-center text-white"
        >
          <div className="my-2 flex h-12 w-12 items-center justify-center rounded-xl bg-white/[0.03]">
            <MessageStatusIcon status={status} size={34} />
          </div>
          <p className="font-display text-sm font-extrabold tracking-wide">{heading}</p>
          <p className="mt-0.5 text-[11px] text-white/60">{desc}</p>
          <div className="mt-3 w-full rounded-xl border border-white/10 bg-[#141E1C] px-2.5 py-1.5 text-left">
            <p className="truncate text-[11px] text-white/90">{sample}</p>
            <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-white/50">
              <span className="font-mono-tabular">20:42</span>
              <MessageStatusIcon status={status} size={13} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
