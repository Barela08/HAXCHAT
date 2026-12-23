import { Clock, Search, Smile, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  ALL_EMOJIS,
  EMOJI_CATEGORIES,
  EMOJI_KEYWORDS,
  getGifAnimationClass,
  GIF_CATEGORIES,
  QUICK_GIF_CARDS,
  type GifCategory,
  type QuickGifCard,
} from '../lib/emojis';
import { getRecentEmojis, pushRecentEmoji } from '../lib/preferences';
import { GifLogoIcon } from './GifLogoIcon';

interface EmojiGifPickerProps {
  open: boolean;
  initialTab?: 'emoji' | 'gif';
  onClose: () => void;
  onSelectEmoji: (emoji: string) => void;
  onUploadGif: () => void;
  onSendQuickGif: (card: QuickGifCard) => void;
}

export function EmojiGifPicker({
  open,
  initialTab = 'emoji',
  onClose,
  onSelectEmoji,
  onUploadGif,
  onSendQuickGif,
}: EmojiGifPickerProps) {
  const [tab, setTab] = useState<'emoji' | 'gif'>(initialTab);
  const [activeCat, setActiveCat] = useState<string>('smileys');
  const [gifCat, setGifCat] = useState<GifCategory>('All');
  const [search, setSearch] = useState('');
  const [gifSearch, setGifSearch] = useState('');
  const [recents, setRecents] = useState<string[]>(() => getRecentEmojis());

  useEffect(() => {
    if (open) setTab(initialTab);
  }, [open, initialTab]);

  const displayedEmojis = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q) {
      return ALL_EMOJIS.filter((em) => {
        const kw = EMOJI_KEYWORDS[em] || '';
        return kw.toLowerCase().includes(q) || em.includes(q);
      });
    }
    if (activeCat === 'recent') return recents;
    return EMOJI_CATEGORIES.find((c) => c.id === activeCat)?.emojis || [];
  }, [activeCat, recents, search]);

  const displayedGifs = useMemo(() => {
    const q = gifSearch.trim().toLowerCase();
    return QUICK_GIF_CARDS.filter((card) => {
      const catOk = gifCat === 'All' || card.category === gifCat;
      if (!catOk) return false;
      if (!q) return true;
      return (
        card.label.toLowerCase().includes(q) ||
        card.caption.toLowerCase().includes(q) ||
        card.category.toLowerCase().includes(q) ||
        card.keywords.toLowerCase().includes(q) ||
        card.emoji.includes(q)
      );
    });
  }, [gifCat, gifSearch]);

  if (!open) return null;

  const handlePickEmoji = (emoji: string) => {
    pushRecentEmoji(emoji);
    setRecents(getRecentEmojis());
    onSelectEmoji(emoji);
  };

  return (
    <div
      role="region"
      aria-label={tab === 'emoji' ? 'Emoji picker' : 'GIF picker'}
      className="mb-2 flex h-[44dvh] min-h-[270px] max-h-[380px] w-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl sm:h-[360px] sm:max-h-[400px]"
    >
      {/* Top Mode Tabs: Emoji vs GIF */}
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-2 py-2 sm:px-3">
        <div className="flex min-w-0 items-center gap-1 rounded-xl bg-[var(--surface-2)] p-1">
          <button
            type="button"
            onClick={() => setTab('emoji')}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold transition sm:px-3 sm:text-xs ${
              tab === 'emoji'
                ? 'bg-[var(--surface)] text-[var(--accent)] shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <Smile className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">Emojis ({ALL_EMOJIS.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('gif')}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-2.5 text-[11px] font-semibold transition sm:px-3 sm:text-xs ${
              tab === 'gif'
                ? 'bg-[var(--surface)] text-[var(--accent)] shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <GifLogoIcon size={18} active={tab === 'gif'} />
            <span className="truncate">GIFs ({QUICK_GIF_CARDS.length})</span>
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close picker"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {tab === 'emoji' ? (
        <>
          {/* Search + Category strip */}
          <div className="shrink-0 space-y-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search emojis (love, pyar, hasna, fire, cricket…)"
                aria-label="Search emojis"
                className="min-h-[34px] w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] pl-8 pr-3 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            {!search.trim() && (
              <div className="flex gap-1 overflow-x-auto pb-0.5">
                {recents.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveCat('recent')}
                    title="Recent"
                    aria-label="Recent emojis"
                    className={`flex h-8 min-w-[34px] shrink-0 items-center justify-center rounded-lg transition ${
                      activeCat === 'recent'
                        ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <Clock className="h-4 w-4" />
                  </button>
                )}
                {EMOJI_CATEGORIES.map((cat) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setActiveCat(cat.id)}
                    title={cat.label}
                    aria-label={cat.label}
                    className={`flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-medium transition ${
                      activeCat === cat.id
                        ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <span className="text-base leading-none">{cat.icon}</span>
                    <span className="hidden sm:inline">{cat.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Emoji Grid */}
          <div className="flex-1 overflow-y-auto p-1.5 sm:p-2">
            {displayedEmojis.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                No matching emojis found. Try &quot;love&quot;, &quot;laugh&quot;, &quot;fire&quot;, or &quot;india&quot;.
              </p>
            ) : (
              <div className="grid grid-cols-7 gap-0.5 min-[380px]:grid-cols-8 sm:grid-cols-10 md:grid-cols-12">
                {displayedEmojis.map((em, idx) => (
                  <button
                    key={`${em}-${idx}`}
                    type="button"
                    onClick={() => handlePickEmoji(em)}
                    aria-label={`Insert ${em}`}
                    className="flex h-9 w-full items-center justify-center rounded-lg text-[21px] leading-none transition hover:scale-110 hover:bg-[var(--surface-2)] active:scale-95 sm:h-10"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          {/* GIF Search + Category Filter Strip */}
          <div className="shrink-0 space-y-1.5 border-b border-[var(--border-subtle)] px-2.5 py-2">
            <div className="flex items-center gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="search"
                  value={gifSearch}
                  onChange={(e) => setGifSearch(e.target.value)}
                  placeholder="Search GIFs (hi, love, chai, cricket, gm…)"
                  aria-label="Search GIFs"
                  className="min-h-[34px] w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] pl-8 pr-3 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onUploadGif();
                }}
                title="Upload GIF from device"
                className="inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-lg border border-[var(--accent)]/50 bg-[var(--accent)]/12 px-2.5 text-[11px] font-bold text-[var(--accent)] transition hover:bg-[var(--accent)]/20"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span className="hidden sm:inline">Upload GIF</span>
                <span className="sm:hidden">Upload</span>
              </button>
            </div>
            <div className="flex gap-1 overflow-x-auto pb-0.5">
              {GIF_CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setGifCat(cat)}
                  className={`h-7 shrink-0 rounded-full px-2.5 text-[11px] font-semibold transition ${
                    gifCat === cat
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'bg-[var(--surface-2)] text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>

          {/* Animated GIF Card Grid */}
          <div className="flex-1 overflow-y-auto p-2 sm:p-2.5">
            {displayedGifs.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                No GIFs match &quot;{gifSearch}&quot;. Try another mood or upload your own .gif file!
              </p>
            ) : (
              <div className="grid grid-cols-2 gap-2 min-[420px]:grid-cols-3 sm:grid-cols-4">
                {displayedGifs.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => {
                      onSendQuickGif(card);
                      onClose();
                    }}
                    className={`hax-gif-shine group relative flex h-[78px] flex-col items-center justify-center gap-0.5 overflow-hidden rounded-xl bg-gradient-to-br ${card.gradient} p-2 text-white shadow-md transition hover:scale-[1.03] active:scale-95 sm:h-[86px]`}
                  >
                    <span className="relative flex items-center justify-center">
                      <span className={`inline-block text-2xl leading-none sm:text-[26px] ${getGifAnimationClass(card.animation)}`}>
                        {card.emoji}
                      </span>
                      {card.subEmoji && (
                        <span className="absolute -right-3 -top-1 text-xs opacity-90">
                          {card.subEmoji}
                        </span>
                      )}
                    </span>
                    <span className="mt-1 truncate max-w-full font-display text-[10px] font-extrabold tracking-wide drop-shadow">
                      {card.label}
                    </span>
                    <span className="absolute right-1.5 top-1 rounded bg-black/30 px-1 py-[1px] text-[8px] font-bold uppercase tracking-wider text-white/90">
                      GIF
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
