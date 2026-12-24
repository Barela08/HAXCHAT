import { Laptop, ShieldAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

type LogoutReason = 'other_device' | 'revoked' | null;

export function SessionLogoutModal() {
  const [reason, setReason] = useState<LogoutReason>(null);

  useEffect(() => {
    const readStoredReason = () => {
      try {
        const stored = sessionStorage.getItem('haxchat_logout_reason');
        if (stored === 'other_device' || stored === 'other_mobile_device') {
          setReason('other_device');
        } else if (stored === 'revoked') {
          setReason('revoked');
        }
      } catch {
        // ignore storage errors
      }
    };

    readStoredReason();

    const onForceLogout = (e: Event) => {
      const detail = (e as CustomEvent<{ reason?: string }>).detail;
      if (detail?.reason === 'revoked') {
        setReason('revoked');
      } else {
        setReason('other_device');
      }
    };

    window.addEventListener('haxchat:force_logout', onForceLogout);
    return () => {
      window.removeEventListener('haxchat:force_logout', onForceLogout);
    };
  }, []);

  const handleDismiss = () => {
    try {
      sessionStorage.removeItem('haxchat_logout_reason');
    } catch {
      // ignore storage errors
    }
    setReason(null);
  };

  if (!reason) return null;

  const isRevoked = reason === 'revoked';

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="session-logout-title"
      aria-describedby="session-logout-desc"
    >
      <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--danger)]/45 bg-[var(--surface)] p-6 shadow-2xl">
        <div className="flex items-start gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--danger-bg)] text-[var(--danger)]">
            <ShieldAlert className="h-6 w-6" aria-hidden="true" />
          </div>
          <div>
            <h2 id="session-logout-title" className="font-display text-lg font-bold text-[var(--text)]">
              {isRevoked ? 'Linked Device Disconnected' : 'Logged Out — New Login Detected'}
            </h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {isRevoked ? 'Access removed from your primary device' : 'Single-device session protection'}
            </p>
          </div>
        </div>

        <p id="session-logout-desc" className="text-sm leading-relaxed text-[var(--text-muted)]">
          {isRevoked
            ? 'This linked browser session was revoked or removed from your Linked Devices settings. Pair again anytime to reconnect.'
            : 'Your account was logged in on another device (laptop or mobile), so this session has been logged out. Only one active direct login is allowed at a time.'}
        </p>

        {!isRevoked && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#00C8D7]/30 bg-[#00C8D7]/8 p-3 text-xs text-[var(--text-muted)]">
            <Laptop className="mt-0.5 h-4 w-4 shrink-0 text-[#00C8D7]" aria-hidden="true" />
            <span>
              Want to stay logged in on multiple devices at the same time? Open{' '}
              <Link
                to="/webhaxchat"
                onClick={handleDismiss}
                className="font-semibold text-[var(--accent)] hover:underline"
              >
                /webhaxchat
              </Link>{' '}
              and link this browser via QR code or pairing code.
            </span>
          </div>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={handleDismiss}
            className="min-h-[42px] w-full rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
          >
            OK, Got It
          </button>
        </div>
      </div>
    </div>
  );
}
