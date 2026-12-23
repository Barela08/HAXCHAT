import { ExternalLink, MapPin, Navigation, Square } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { LocationPayload } from '../lib/preferences';

export function LocationMessageCard({
  location,
  isMine,
  onStopLive,
}: {
  location: LocationPayload;
  isMine: boolean;
  onStopLive?: () => void;
}) {
  const [now, setNow] = useState(Date.now());
  const isLiveActive = Boolean(location.live && (!location.until || location.until > now));

  useEffect(() => {
    if (!isLiveActive) return;
    const id = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(id);
  }, [isLiveActive]);

  const mapsUrl = `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${location.lat},${location.lng}`)}`;
  const pad = 0.008;
  const osmEmbedUrl = `https://www.openstreetmap.org/export/embed.html?bbox=${location.lng - pad}%2C${location.lat - pad}%2C${location.lng + pad}%2C${location.lat + pad}&layer=mapnik&marker=${location.lat}%2C${location.lng}`;

  const updatedLabel = new Date(location.ts).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });

  const remainingMin =
    location.live && location.until && location.until > now
      ? Math.max(1, Math.ceil((location.until - now) / 60_000))
      : 0;

  return (
    <div className="mb-1.5 w-64 max-w-full overflow-hidden rounded-xl border border-white/15 bg-black/25 sm:w-72">
      <div className="relative h-36 w-full overflow-hidden bg-[#0D1A15]">
        <iframe
          title="Shared location map preview"
          src={osmEmbedUrl}
          className="h-full w-full border-0"
          loading="lazy"
          referrerPolicy="no-referrer"
        />
        {isLiveActive && (
          <span className="absolute left-2 top-2 inline-flex items-center gap-1.5 rounded-full bg-[#080D0B]/90 px-2.5 py-1 text-[10px] font-bold text-[#39E879] shadow">
            <span className="h-2 w-2 animate-pulse rounded-full bg-[#39E879]" />
            LIVE · {remainingMin}m left
          </span>
        )}
      </div>

      <div className="space-y-2 p-2.5 text-xs">
        <div className="flex items-start gap-2">
          {location.live ? (
            <Navigation className="mt-0.5 h-4 w-4 shrink-0 text-[#39E879]" />
          ) : (
            <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-[#00C8D7]" />
          )}
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">
              {location.live
                ? isLiveActive
                  ? 'Live Location Sharing'
                  : 'Live Location Ended'
                : location.label || 'Shared Location'}
            </p>
            <p className="font-mono-tabular text-[10px] opacity-75">
              {location.lat.toFixed(5)}, {location.lng.toFixed(5)}
              {location.acc ? ` · ±${Math.round(location.acc)}m` : ''}
            </p>
            <p className="text-[10px] opacity-65">Updated {updatedLabel}</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <a
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-[32px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#39E879]/15 px-2.5 text-[11px] font-semibold text-[#39E879] transition hover:bg-[#39E879]/25"
          >
            <ExternalLink className="h-3 w-3" />
            Open Map
          </a>
          {isMine && isLiveActive && onStopLive && (
            <button
              type="button"
              onClick={onStopLive}
              className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-lg bg-[#E5484D]/20 px-2.5 text-[11px] font-semibold text-[#F27272] transition hover:bg-[#E5484D]/30"
            >
              <Square className="h-3 w-3 fill-current" />
              Stop
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
