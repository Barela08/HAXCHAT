import { Clock, Search, Smile, Upload, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import {
  ALL_EMOJIS,
  EMOJI_CATEGORIES,
  EMOJI_KEYWORDS,
  QUICK_GIF_CARDS,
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
  const [search, setSearch] = useState('');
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
      className="mb-2 flex h-72 w-full flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl sm:h-80"
    >
      {/* Top Mode Tabs: Emoji vs GIF */}
      <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-2.5 py-2">
        <div className="flex items-center gap-1 rounded-xl bg-[var(--surface-2)] p-1">
          <button
            type="button"
            onClick={() => setTab('emoji')}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
              tab === 'emoji'
                ? 'bg-[var(--surface)] text-[var(--accent)] shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <Smile className="h-3.5 w-3.5" aria-hidden="true" />
            Emojis ({ALL_EMOJIS.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('gif')}
            className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition ${
              tab === 'gif'
                ? 'bg-[var(--surface)] text-[var(--accent)] shadow-sm'
                : 'text-[var(--text-muted)] hover:text-[var(--text)]'
            }`}
          >
            <GifLogoIcon size={18} active={tab === 'gif'} />
            GIFs
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close picker"
          className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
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
                placeholder="Search emojis (love, laugh, fire, ok…)"
                aria-label="Search emojis"
                className="min-h-[32px] w-full rounded-lg border border-[var(--border)] bg-[var(--bg)] pl-8 pr-3 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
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
          <div className="flex-1 overflow-y-auto p-2">
            {displayedEmojis.length === 0 ? (
              <p className="py-8 text-center text-xs text-[var(--text-muted)]">
                No matching emojis found.
              </p>
            ) : (
              <div className="grid grid-cols-8 gap-0.5 sm:grid-cols-10 md:grid-cols-12">
                {displayedEmojis.map((em, idx) => (
                  <button
                    key={`${em}-${idx}`}
                    type="button"
                    onClick={() => handlePickEmoji(em)}
                    aria-label={`Insert ${em}`}
                    className="flex h-9 w-full items-center justify-center rounded-lg text-xl transition hover:scale-110 hover:bg-[var(--surface-2)] active:scale-95"
                  >
                    {em}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      ) : (
        <div className="flex flex-1 flex-col gap-3 overflow-y-auto p-3">
          {/* Upload GIF action with custom logo */}
          <button
            type="button"
            onClick={() => {
              onClose();
              onUploadGif();
            }}
            className="flex min-h-[48px] shrink-0 items-center justify-between gap-3 rounded-xl border border-dashed border-[var(--accent)]/50 bg-[var(--accent)]/8 px-4 py-2.5 text-left transition hover:bg-[var(--accent)]/14"
          >
            <span className="flex items-center gap-3">
              <GifLogoIcon size={28} active />
              <span>
                <span className="block text-xs font-bold text-[var(--text)]">
                  Upload GIF from device
                </span>
                <span className="block text-[10px] text-[var(--text-muted)]">
                  Send animated .gif files directly in chat
                </span>
              </span>
            </span>
            <Upload className="h-4 w-4 shrink-0 text-[var(--accent)]" />
          </button>

          {/* Animated reaction GIF cards */}
          <div>
            <p className="mb-2 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Quick Animated Mood Stickers
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {QUICK_GIF_CARDS.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => {
                    onSendQuickGif(card);
                    onClose();
                  }}
                  className={`group flex h-20 flex-col items-center justify-center gap-1 rounded-xl bg-gradient-to-br ${card.gradient} p-2 text-white shadow-md transition hover:scale-[1.03] active:scale-95`}
                >
                  <span className="text-2xl transition-transform group-hover:scale-125">
                    {card.emoji}
                  </span>
                  <span className="font-display text-[10px] font-extrabold tracking-wider">
                    {card.label}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
