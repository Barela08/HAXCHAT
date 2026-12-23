import { CheckCircle2, Clock, Laptop, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { checkClientRateLimit, parseDeviceLabel } from '../lib/rateLimit';

interface PairSessionState {
  pairId: string;
  pairingCode: string;
  qrPayload: string;
  deviceName: string;
  expiresAt: number;
  status: 'pending' | 'approved' | 'expired';
  approvedDeviceId?: string | null;
}

export function LinkDeviceWebPage() {
  const [session, setSession] = useState<PairSessionState | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const createSession = useCallback(async () => {
    setError(null);
    const rl = checkClientRateLimit('device_link', 'pair_create');
    if (!rl.allowed) {
      setError(rl.message || 'Too many pairing refreshes. Please wait.');
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const label = parseDeviceLabel(navigator.userAgent);
      const res = await fetch('/api/devices/pair/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userAgent: navigator.userAgent,
          deviceName: label.deviceName,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Unable to start a device pairing session.');
        return;
      }

      const next: PairSessionState = {
        pairId: data.pairId,
        pairingCode: data.pairingCode,
        qrPayload: data.qrPayload,
        deviceName: data.deviceName,
        expiresAt: data.expiresAt,
        status: 'pending',
      };
      setSession(next);
      setSecondsLeft(Math.max(0, Math.round((data.expiresAt - Date.now()) / 1000)));
      const url = await QRCode.toDataURL(data.qrPayload, {
        width: 280,
        margin: 2,
        color: { dark: '#04120A', light: '#FFFFFF' },
      });
      setQrDataUrl(url);
    } catch {
      setError('Network error while generating pairing QR code.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void createSession();
  }, [createSession]);

  // Countdown + server status polling
  useEffect(() => {
    if (!session || session.status !== 'pending') return;

    const timer = setInterval(() => {
      const left = Math.max(0, Math.round((session.expiresAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) {
        setSession((cur) => (cur ? { ...cur, status: 'expired' } : cur));
      }
    }, 1000);

    const poll = setInterval(async () => {
      try {
        const res = await fetch(`/api/devices/pair/status/${encodeURIComponent(session.pairId)}`);
        if (!res.ok) {
          if (res.status === 404) {
            setSession((cur) => (cur ? { ...cur, status: 'expired' } : cur));
          }
          return;
        }
        const data = await res.json();
        if (data.status === 'approved') {
          try {
            localStorage.setItem('haxchat_web_linked', '1');
            if (data.approvedDeviceId) {
              localStorage.setItem('haxchat_linked_device_id', String(data.approvedDeviceId));
            }
          } catch {
            // ignore storage errors
          }
          setSession((cur) =>
            cur
              ? {
                  ...cur,
                  status: 'approved',
                  approvedDeviceId: data.approvedDeviceId ?? null,
                }
              : cur,
          );
        } else if (data.status === 'expired') {
          setSession((cur) => (cur ? { ...cur, status: 'expired' } : cur));
        }
      } catch {
        // Ignore transient polling blips
      }
    }, 2500);

    return () => {
      clearInterval(timer);
      clearInterval(poll);
    };
  }, [session]);

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
      <header className="border-b border-[var(--border-subtle)] bg-[var(--bg)]/95">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <div className="flex items-center gap-3">
            <HaxchatLogo size={30} showWordmark showCredit />
          </div>
          <ThemeToggle />
        </div>
      </header>

      <main className="flex flex-1 items-center">
        <section className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 lg:px-8">
          <div className="grid gap-8 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-10 lg:grid-cols-12 lg:items-center">
            <div className="space-y-5 lg:col-span-7">
              <div className="inline-flex items-center gap-2 text-xs font-semibold text-[var(--accent)]">
                <Laptop className="h-4 w-4" aria-hidden="true" />
                HAXCHAT Web · Linked Devices
              </div>
            <h1 className="font-display text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
              Link this browser to your HAXCHAT account
            </h1>
            <ol className="space-y-3 text-sm text-[var(--text-muted)]">
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] font-mono-tabular text-xs font-bold text-[var(--text)]">1</span>
                <span>Open HAXCHAT on your already signed-in phone or device.</span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] font-mono-tabular text-xs font-bold text-[var(--text)]">2</span>
                <span>Open <strong className="text-[var(--text)]">Profile Menu → Linked Devices</strong>.</span>
              </li>
              <li className="flex gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--surface-2)] font-mono-tabular text-xs font-bold text-[var(--text)]">3</span>
                <span>Tap <strong className="text-[var(--text)]">Scan QR Code</strong> and point your camera here — or enter the 8-character pairing code manually.</span>
              </li>
            </ol>

            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4 text-xs leading-relaxed text-[var(--text-muted)]">
              <p className="flex items-center gap-1.5 font-semibold text-[var(--text)]">
                <ShieldCheck className="h-4 w-4 text-[var(--accent)]" />
                Zero raw tokens shared across browsers
              </p>
              <p className="mt-1">
                Pairing registers this browser in your Linked Devices list using a short-lived single-use code. After approving from your phone, sign in on this browser with Google or Email.
              </p>
            </div>

            <div className="flex flex-wrap gap-3">
              <Link
                to="/login"
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
              >
                Sign In Directly
              </Link>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-6 text-center lg:col-span-5">
            {loading ? (
              <div className="flex h-64 flex-col items-center justify-center gap-3 text-sm text-[var(--text-muted)]">
                <Loader2 className="h-8 w-8 animate-spin text-[var(--accent)]" />
                <span>Generating secure pairing QR…</span>
              </div>
            ) : error ? (
              <div className="space-y-4 py-8">
                <p className="text-sm text-[var(--danger)]">{error}</p>
                <button
                  type="button"
                  onClick={() => void createSession()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
                >
                  <RefreshCw className="h-4 w-4" />
                  Retry
                </button>
              </div>
            ) : session?.status === 'approved' ? (
              <div className="space-y-4 py-6">
                <CheckCircle2 className="mx-auto h-14 w-14 text-[var(--accent)]" />
                <h2 className="font-display text-xl font-bold text-[var(--text)]">Device Linked!</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  <strong>{session.deviceName}</strong> has been approved and added to your HAXCHAT Linked Devices list.
                </p>
                <Link
                  to="/login"
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]"
                >
                  Continue to Sign In
                </Link>
              </div>
            ) : session?.status === 'expired' ? (
              <div className="space-y-4 py-8">
                <Clock className="mx-auto h-12 w-12 text-[var(--text-muted)]" />
                <h2 className="font-display text-lg font-bold text-[var(--text)]">QR Code Expired</h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Pairing codes expire after 2 minutes for your security.
                </p>
                <button
                  type="button"
                  onClick={() => void createSession()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]"
                >
                  <RefreshCw className="h-4 w-4" />
                  Generate New QR
                </button>
              </div>
            ) : (
              <>
                {qrDataUrl && (
                  <img
                    src={qrDataUrl}
                    alt="HAXCHAT linked device pairing QR code"
                    className="h-60 w-60 rounded-2xl border border-[var(--border)] bg-white p-2.5"
                  />
                )}
                <p className="mt-4 text-xs text-[var(--text-muted)]">Or enter pairing code manually</p>
                <p className="mt-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-mono-tabular text-lg font-bold tracking-[0.18em] text-[var(--text)]">
                  {session?.pairingCode}
                </p>
                <div className="mt-3 flex items-center gap-2 text-xs text-[var(--text-muted)]">
                  <Clock className="h-3.5 w-3.5 text-[var(--accent)]" />
                  <span>Expires in <strong className="font-mono-tabular text-[var(--text)]">{mm}:{ss}</strong></span>
                </div>
                <p className="mt-1 text-[11px] text-[var(--text-muted)]">Requesting browser: {session?.deviceName}</p>
                <button
                  type="button"
                  onClick={() => void createSession()}
                  className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh Code
                </button>
              </>
            )}
          </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[var(--border-subtle)] bg-[var(--surface)]/60 py-5 text-center text-xs text-[var(--text-muted)]">
        © {new Date().getFullYear()} HAXCHAT · A product of HackifyPro
      </footer>
    </div>
  );
}
