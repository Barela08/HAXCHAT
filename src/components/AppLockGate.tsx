import { Delete, Eye, EyeOff, KeyRound, Lock, LogOut, ShieldCheck, X } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAppLock } from '../contexts/AppLockContext';
import { useAuth } from '../contexts/AuthContext';
import { getLockoutRemainingSeconds, validatePasscodeFormat, type LockMode } from '../lib/appLock';
import { Avatar } from './Avatar';
import { HaxchatLogo } from './HaxchatLogo';

const KEYPAD_KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'del'] as const;

function PinKeypad({
  value,
  maxLength = 6,
  disabled,
  onChange,
  onSubmit,
}: {
  value: string;
  maxLength?: number;
  disabled?: boolean;
  onChange: (next: string) => void;
  onSubmit: () => void;
}) {
  const pushDigit = (d: string) => {
    if (disabled || value.length >= maxLength) return;
    onChange(value + d);
  };

  const popDigit = () => {
    if (disabled || value.length === 0) return;
    onChange(value.slice(0, -1));
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-center gap-3 py-2" aria-label="PIN digits entered">
        {Array.from({ length: Math.max(4, Math.min(maxLength, Math.max(4, value.length))) }).map((_, idx) => {
          const filled = idx < value.length;
          return (
            <span
              key={idx}
              className={`h-3.5 w-3.5 rounded-full border-2 transition ${
                filled
                  ? 'scale-110 border-[var(--accent)] bg-[var(--accent)]'
                  : 'border-[var(--border)] bg-transparent'
              }`}
            />
          );
        })}
      </div>

      <div className="mx-auto grid max-w-[260px] grid-cols-3 gap-2.5">
        {KEYPAD_KEYS.map((key, idx) => {
          if (key === '') {
            return <div key={`empty-${idx}`} />;
          }
          if (key === 'del') {
            return (
              <button
                key="del"
                type="button"
                disabled={disabled || value.length === 0}
                onClick={popDigit}
                aria-label="Delete digit"
                className="flex h-14 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text)] transition active:scale-95 hover:border-[var(--accent)] disabled:opacity-40"
              >
                <Delete className="h-5 w-5" />
              </button>
            );
          }
          return (
            <button
              key={key}
              type="button"
              disabled={disabled}
              onClick={() => pushDigit(key)}
              className="flex h-14 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface-2)] font-display text-xl font-bold text-[var(--text)] transition active:scale-95 hover:border-[var(--accent)] hover:bg-[var(--accent)]/10 disabled:opacity-40"
            >
              {key}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        disabled={disabled || value.length < 4}
        onClick={onSubmit}
        className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-45"
      >
        Unlock
      </button>
    </div>
  );
}

/**
 * Renders the full-screen App Lock overlay and the global Setup / Verify modals.
 */
export function AppLockGate() {
  const {
    config,
    isAppLocked,
    markAppUnlocked,
    verifyAttempt,
    savePasscode,
    activeModal,
    closeModal,
    forgotResetAndSignOut,
  } = useAppLock();
  const { user, profile } = useAuth();

  const [unlockInput, setUnlockInput] = useState('');
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [showPass, setShowPass] = useState(false);
  const [cooldownSecs, setCooldownSecs] = useState(0);
  const [confirmForgot, setConfirmForgot] = useState(false);

  // Setup modal state
  const [setupMode, setSetupMode] = useState<LockMode>('pin');
  const [setupStep, setSetupStep] = useState<'enter' | 'confirm'>('enter');
  const [setupFirst, setSetupFirst] = useState('');
  const [setupSecond, setSetupSecond] = useState('');
  const [setupError, setSetupError] = useState<string | null>(null);
  const [setupBusy, setSetupBusy] = useState(false);

  // Countdown timer when locked out
  useEffect(() => {
    const secs = getLockoutRemainingSeconds(config);
    setCooldownSecs(secs);
    if (secs <= 0) return;
    const id = window.setInterval(() => {
      const next = getLockoutRemainingSeconds(config);
      setCooldownSecs(next);
      if (next <= 0) window.clearInterval(id);
    }, 500);
    return () => window.clearInterval(id);
  }, [config.lockedUntilMs, config]);

  // Reset form state whenever lock overlay or modal switches
  useEffect(() => {
    setUnlockInput('');
    setUnlockError(null);
    setShowPass(false);
    setConfirmForgot(false);
  }, [isAppLocked, activeModal]);

  useEffect(() => {
    if (activeModal?.type === 'setup') {
      setSetupMode(config.mode || 'pin');
      setSetupStep('enter');
      setSetupFirst('');
      setSetupSecond('');
      setSetupError(null);
      setShowPass(false);
    }
  }, [activeModal, config.mode]);

  // Keyboard support for PIN lock screen
  useEffect(() => {
    if (!isAppLocked || config.mode !== 'pin') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key >= '0' && e.key <= '9') {
        setUnlockInput((prev) => (prev.length < 6 ? prev + e.key : prev));
        setUnlockError(null);
      } else if (e.key === 'Backspace') {
        setUnlockInput((prev) => prev.slice(0, -1));
      } else if (e.key === 'Enter' && unlockInput.length >= 4) {
        void submitAppUnlock();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const submitAppUnlock = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!unlockInput.trim() || unlockBusy || cooldownSecs > 0) return;
    setUnlockBusy(true);
    setUnlockError(null);
    const res = await verifyAttempt(unlockInput);
    setUnlockBusy(false);
    if (res.ok) {
      setUnlockInput('');
      markAppUnlocked();
    } else {
      setUnlockInput('');
      setUnlockError(res.error || 'Incorrect passcode.');
      if (res.lockoutSeconds) setCooldownSecs(res.lockoutSeconds);
    }
  };

  const submitModalVerify = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!activeModal || activeModal.type !== 'verify' || !unlockInput.trim() || unlockBusy || cooldownSecs > 0) return;
    setUnlockBusy(true);
    setUnlockError(null);
    const res = await verifyAttempt(unlockInput);
    setUnlockBusy(false);
    if (res.ok) {
      const cb = activeModal.options.onSuccess;
      setUnlockInput('');
      closeModal(false);
      cb();
    } else {
      setUnlockInput('');
      setUnlockError(res.error || 'Incorrect passcode.');
      if (res.lockoutSeconds) setCooldownSecs(res.lockoutSeconds);
    }
  };

  const handleSetupNext = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!activeModal || activeModal.type !== 'setup' || setupBusy) return;
    setSetupError(null);

    if (setupStep === 'enter') {
      const err = validatePasscodeFormat(setupMode, setupFirst);
      if (err) {
        setSetupError(err);
        return;
      }
      setSetupStep('confirm');
      setSetupSecond('');
      return;
    }

    if (setupFirst.trim() !== setupSecond.trim()) {
      setSetupError(`Both ${setupMode === 'pin' ? 'PINs' : 'passwords'} must match. Try again.`);
      setSetupSecond('');
      return;
    }

    setSetupBusy(true);
    try {
      const opts = activeModal.options;
      await savePasscode(setupMode, setupFirst, {
        enableAppLock: opts.purpose === 'app_lock' ? true : undefined,
        lockChatId: opts.chatIdToLock,
      });
      closeModal(false);
      opts.onSuccess?.();
    } catch (err) {
      setSetupError(err instanceof Error ? err.message : 'Could not save passcode.');
    } finally {
      setSetupBusy(false);
    }
  };

  const handleForgotReset = async () => {
    await forgotResetAndSignOut();
  };

  return (
    <>
      {/* Full-screen App Lock gate */}
      {isAppLocked && user && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="App locked"
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]"
        >
          <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl">
            <div className="flex flex-col items-center text-center">
              <HaxchatLogo size={38} />
              <div className="mt-4 flex items-center gap-2 rounded-full bg-[var(--accent)]/12 px-3 py-1 text-xs font-semibold text-[var(--accent)]">
                <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                HAXCHAT Locked
              </div>
              <div className="mt-3">
                <Avatar
                  name={profile?.displayName || user.displayName || 'User'}
                  photoURL={profile?.photoURL}
                  size="md"
                />
              </div>
              <p className="mt-2 text-sm font-semibold">{profile?.displayName || 'Your Account'}</p>
              <p className="text-xs text-[var(--text-muted)]">
                Enter your {config.mode === 'pin' ? 'PIN' : 'password'} to continue
              </p>
            </div>

            {unlockError && (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3 py-2 text-center text-xs font-medium text-[var(--danger)]"
              >
                {unlockError}
              </p>
            )}

            {cooldownSecs > 0 && !unlockError && (
              <p className="mt-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3 py-2 text-center text-xs font-medium text-[var(--danger)]">
                Locked temporarily. Try again in {cooldownSecs}s.
              </p>
            )}

            <div className="mt-5">
              {config.mode === 'pin' ? (
                <PinKeypad
                  value={unlockInput}
                  disabled={unlockBusy || cooldownSecs > 0}
                  onChange={(v) => {
                    setUnlockInput(v);
                    setUnlockError(null);
                  }}
                  onSubmit={() => void submitAppUnlock()}
                />
              ) : (
                <form onSubmit={(e) => void submitAppUnlock(e)} className="space-y-3">
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      autoFocus
                      disabled={unlockBusy || cooldownSecs > 0}
                      value={unlockInput}
                      onChange={(e) => {
                        setUnlockInput(e.target.value);
                        setUnlockError(null);
                      }}
                      placeholder="Enter your app password"
                      aria-label="App password"
                      className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-4 pr-11 text-sm focus:border-[var(--accent)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={!unlockInput.trim() || unlockBusy || cooldownSecs > 0}
                    className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-45"
                  >
                    {unlockBusy ? 'Checking…' : 'Unlock HAXCHAT'}
                  </button>
                </form>
              )}
            </div>

            <div className="mt-5 border-t border-[var(--border-subtle)] pt-3 text-center">
              {!confirmForgot ? (
                <button
                  type="button"
                  onClick={() => setConfirmForgot(true)}
                  className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--accent)]"
                >
                  Forgot {config.mode === 'pin' ? 'PIN' : 'password'}?
                </button>
              ) : (
                <div className="space-y-2 rounded-xl bg-[var(--bg)] p-3 text-left text-xs">
                  <p className="text-[var(--text-muted)]">
                    To reset this device&apos;s lock, you&apos;ll be signed out. Sign back in anytime to access your chats.
                  </p>
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => void handleForgotReset()}
                      className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[var(--danger-bg)] px-3 font-semibold text-[var(--danger)]"
                    >
                      <LogOut className="h-3.5 w-3.5" />
                      Reset &amp; Sign Out
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmForgot(false)}
                      className="min-h-[36px] rounded-lg border border-[var(--border)] px-3 font-medium"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Verify modal (for Locked Chats vault, single locked chat, disabling or changing lock) */}
      {!isAppLocked && activeModal?.type === 'verify' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={activeModal.options.title}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
        >
          <div className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/14 text-[var(--accent)]">
                  <Lock className="h-5 w-5" />
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text)]">
                    {activeModal.options.title}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    {activeModal.options.subtitle ||
                      `Enter your ${config.mode === 'pin' ? 'PIN' : 'password'} to continue`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => closeModal(true)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {unlockError && (
              <p
                role="alert"
                className="mt-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3 py-2 text-center text-xs font-medium text-[var(--danger)]"
              >
                {unlockError}
              </p>
            )}

            <div className="mt-4">
              {config.mode === 'pin' ? (
                <PinKeypad
                  value={unlockInput}
                  disabled={unlockBusy || cooldownSecs > 0}
                  onChange={(v) => {
                    setUnlockInput(v);
                    setUnlockError(null);
                  }}
                  onSubmit={() => void submitModalVerify()}
                />
              ) : (
                <form onSubmit={(e) => void submitModalVerify(e)} className="space-y-3">
                  <div className="relative">
                    <input
                      type={showPass ? 'text' : 'password'}
                      autoFocus
                      disabled={unlockBusy || cooldownSecs > 0}
                      value={unlockInput}
                      onChange={(e) => {
                        setUnlockInput(e.target.value);
                        setUnlockError(null);
                      }}
                      placeholder="Enter password"
                      aria-label="Passcode"
                      className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-4 pr-11 text-sm focus:border-[var(--accent)] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPass((v) => !v)}
                      aria-label={showPass ? 'Hide password' : 'Show password'}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  <button
                    type="submit"
                    disabled={!unlockInput.trim() || unlockBusy || cooldownSecs > 0}
                    className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-45"
                  >
                    {unlockBusy ? 'Checking…' : activeModal.options.confirmLabel || 'Unlock'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Setup / Change passcode modal */}
      {!isAppLocked && activeModal?.type === 'setup' && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Set up lock passcode"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
        >
          <form
            onSubmit={(e) => void handleSetupNext(e)}
            className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/14 text-[var(--accent)]">
                  {activeModal.options.purpose === 'change' ? (
                    <KeyRound className="h-5 w-5" />
                  ) : (
                    <ShieldCheck className="h-5 w-5" />
                  )}
                </span>
                <div>
                  <h2 className="font-display text-base font-bold text-[var(--text)]">
                    {activeModal.options.purpose === 'change'
                      ? 'Change Lock Passcode'
                      : activeModal.options.purpose === 'chat_lock'
                        ? 'Set Passcode to Lock Chat'
                        : 'Set Up App Lock'}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    {setupStep === 'enter'
                      ? activeModal.options.chatName
                        ? `Locks ${activeModal.options.chatName} on this device.`
                        : 'Protects your app and locked chats on this device.'
                      : `Re-enter your ${setupMode === 'pin' ? 'PIN' : 'password'} to confirm.`}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => closeModal(true)}
                aria-label="Close"
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {setupStep === 'enter' && (
              <div className="mt-4 grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--surface-2)] p-1">
                {(['pin', 'password'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      setSetupMode(m);
                      setSetupFirst('');
                      setSetupSecond('');
                      setSetupError(null);
                    }}
                    className={`min-h-[36px] rounded-lg text-xs font-semibold transition ${
                      setupMode === m
                        ? 'bg-[var(--surface)] text-[var(--text)] shadow-xs'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    {m === 'pin' ? '4–6 Digit PIN (Easy)' : 'Password'}
                  </button>
                ))}
              </div>
            )}

            <div className="mt-4 space-y-3">
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  inputMode={setupMode === 'pin' ? 'numeric' : 'text'}
                  autoFocus
                  maxLength={setupMode === 'pin' ? 6 : 32}
                  value={setupStep === 'enter' ? setupFirst : setupSecond}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const cleaned = setupMode === 'pin' ? raw.replace(/\D/g, '').slice(0, 6) : raw;
                    if (setupStep === 'enter') setSetupFirst(cleaned);
                    else setSetupSecond(cleaned);
                    setSetupError(null);
                  }}
                  placeholder={
                    setupStep === 'enter'
                      ? setupMode === 'pin'
                        ? 'Enter 4–6 digit PIN'
                        : 'Enter password (4+ chars)'
                      : setupMode === 'pin'
                        ? 'Confirm PIN'
                        : 'Confirm password'
                  }
                  aria-label={setupStep === 'enter' ? 'New passcode' : 'Confirm passcode'}
                  className="min-h-[48px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-4 pr-11 text-center font-mono-tabular text-lg tracking-widest focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Hide passcode' : 'Show passcode'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              {setupError && (
                <p
                  role="alert"
                  className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]"
                >
                  {setupError}
                </p>
              )}

              <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                Stored securely as a salted hash on this device only. Your chats stay safe even if you forget — you can sign out and reset.
              </p>
            </div>

            <div className="mt-5 flex gap-2">
              {setupStep === 'confirm' && (
                <button
                  type="button"
                  onClick={() => {
                    setSetupStep('enter');
                    setSetupSecond('');
                    setSetupError(null);
                  }}
                  className="min-h-[44px] rounded-xl border border-[var(--border)] px-4 text-sm font-semibold hover:bg-[var(--surface-2)]"
                >
                  Back
                </button>
              )}
              <button
                type="submit"
                disabled={setupBusy}
                className="min-h-[44px] flex-1 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {setupBusy
                  ? 'Saving…'
                  : setupStep === 'enter'
                    ? 'Next'
                    : activeModal.options.purpose === 'chat_lock'
                      ? 'Save & Lock Chat'
                      : 'Save Passcode'}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
