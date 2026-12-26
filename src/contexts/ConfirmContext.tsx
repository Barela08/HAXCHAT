import { AlertTriangle, Trash2 } from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';

export interface ConfirmOptions {
  title?: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
}

type ConfirmFn = (options?: ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn | null>(null);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [active, setActive] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const settle = useCallback((result: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setActive(null);
    resolve?.(result);
  }, []);

  const confirm = useCallback<ConfirmFn>((options) => {
    // If another confirm was somehow open, cancel it cleanly before opening the next one
    if (resolverRef.current) {
      resolverRef.current(false);
    }
    setActive({
      title: options?.title || 'Delete karein?',
      message:
        options?.message ||
        'Kya aap sach me ise delete karna chahte hain? Ye action wapas nahi liya ja sakta.',
      confirmLabel: options?.confirmLabel || 'Yes, Delete',
      cancelLabel: options?.cancelLabel || 'Cancel',
      danger: options?.danger !== false,
    });
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
    });
  }, []);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        settle(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, settle]);

  useEffect(() => {
    return () => {
      resolverRef.current?.(false);
      resolverRef.current = null;
    };
  }, []);

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {active && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="haxchat-confirm-title"
          aria-describedby="haxchat-confirm-message"
          onClick={() => settle(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center shadow-2xl"
          >
            <div
              className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full ${
                active.danger
                  ? 'bg-[var(--danger-bg)] text-[var(--danger)]'
                  : 'bg-[var(--accent)]/12 text-[var(--accent)]'
              }`}
            >
              {active.danger ? (
                <Trash2 className="h-5 w-5" aria-hidden="true" />
              ) : (
                <AlertTriangle className="h-5 w-5" aria-hidden="true" />
              )}
            </div>
            <h2
              id="haxchat-confirm-title"
              className="mt-4 font-display text-lg font-bold text-[var(--text)]"
            >
              {active.title}
            </h2>
            <p
              id="haxchat-confirm-message"
              className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]"
            >
              {active.message}
            </p>
            <div className="mt-6 flex items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => settle(false)}
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)]"
              >
                {active.cancelLabel}
              </button>
              <button
                type="button"
                autoFocus
                onClick={() => settle(true)}
                className={`min-h-[42px] flex-1 rounded-xl px-4 text-sm font-semibold transition ${
                  active.danger
                    ? 'bg-[var(--danger)] text-white hover:opacity-90'
                    : 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
                }`}
              >
                {active.confirmLabel}
              </button>
            </div>
          </div>
        </div>
      )}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  const ctx = useContext(ConfirmContext);
  if (!ctx) throw new Error('useConfirm must be used inside ConfirmProvider');
  return ctx;
}
