import { Reply } from 'lucide-react';
import { useRef, useState, type PointerEvent, type ReactNode } from 'react';

interface SwipeToReplyRowProps {
  disabled?: boolean;
  onReply: () => void;
  className?: string;
  children: ReactNode;
}

const TRIGGER_THRESHOLD = 52;
const MAX_OFFSET = 74;

/**
 * WhatsApp / Instagram-style swipe-right-to-reply wrapper for chat messages.
 * Preserves native vertical scrolling (touch-action: pan-y) and never intercepts normal taps.
 */
export function SwipeToReplyRow({
  disabled = false,
  onReply,
  className = '',
  children,
}: SwipeToReplyRowProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const pointerIdRef = useRef<number | null>(null);
  const lockedRef = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const triggeredHapticRef = useRef(false);
  const offsetXRef = useRef(0);

  const reset = () => {
    pointerIdRef.current = null;
    lockedRef.current = 'none';
    triggeredHapticRef.current = false;
    offsetXRef.current = 0;
    setDragging(false);
    setOffsetX(0);
  };

  const handlePointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    // Ignore secondary mouse buttons and interactive controls inside the bubble menu
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    startXRef.current = e.clientX;
    startYRef.current = e.clientY;
    pointerIdRef.current = e.pointerId;
    lockedRef.current = 'none';
    triggeredHapticRef.current = false;
  };

  const handlePointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (disabled || pointerIdRef.current !== e.pointerId) return;
    const dx = e.clientX - startXRef.current;
    const dy = e.clientY - startYRef.current;

    if (lockedRef.current === 'none') {
      if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
        lockedRef.current = 'vertical';
        return;
      }
      if (dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        lockedRef.current = 'horizontal';
        setDragging(true);
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore pointer capture issues on older WebViews
        }
      } else {
        return;
      }
    }

    if (lockedRef.current !== 'horizontal') return;

    const clamped = Math.max(0, Math.min(MAX_OFFSET, dx <= TRIGGER_THRESHOLD ? dx : TRIGGER_THRESHOLD + (dx - TRIGGER_THRESHOLD) * 0.35));
    offsetXRef.current = clamped;
    setOffsetX(clamped);

    if (clamped >= TRIGGER_THRESHOLD && !triggeredHapticRef.current) {
      triggeredHapticRef.current = true;
      try {
        navigator.vibrate?.(12);
      } catch {
        // ignore
      }
    } else if (clamped < TRIGGER_THRESHOLD) {
      triggeredHapticRef.current = false;
    }
  };

  const handlePointerEnd = (e: PointerEvent<HTMLDivElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    const didTrigger = lockedRef.current === 'horizontal' && offsetXRef.current >= TRIGGER_THRESHOLD;
    if (lockedRef.current === 'horizontal') {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
    reset();
    if (didTrigger) {
      onReply();
    }
  };

  const progress = Math.min(1, offsetX / TRIGGER_THRESHOLD);
  const ready = offsetX >= TRIGGER_THRESHOLD;

  return (
    <div
      className={`relative flex w-full flex-col touch-pan-y select-text ${className}`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
    >
      {offsetX > 2 && (
        <span
          aria-hidden="true"
          style={{
            opacity: Math.max(0.2, progress),
            transform: `translateY(-50%) scale(${0.65 + progress * 0.35})`,
          }}
          className={`pointer-events-none absolute left-1.5 top-1/2 z-0 flex h-8 w-8 items-center justify-center rounded-full shadow-md transition-colors ${
            ready
              ? 'bg-[#39E879] text-[#080D0B]'
              : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          <Reply className="h-4 w-4" />
        </span>
      )}
      <div
        style={{
          transform: offsetX > 0 ? `translate3d(${offsetX}px, 0, 0)` : undefined,
          transition: dragging ? 'none' : 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="flex w-full flex-col"
      >
        {children}
      </div>
    </div>
  );
}
