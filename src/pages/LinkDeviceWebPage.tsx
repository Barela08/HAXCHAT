import { signInWithCustomToken } from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { Check, CheckCircle2, Clock, Copy, Laptop, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../contexts/AuthContext';
import { auth, db } from '../lib/firebase';
import { parseDeviceLabel } from '../lib/rateLimit';

const PAIR_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PAIR_TTL_MS = 5 * 60 * 1000;

interface PairSessionState {
  pairId: string;
  pairingCode: string;
  qrPayload: string;
  deviceName: string;
  expiresAt: number;
  status: 'pending' | 'approved' | 'expired';
  approvedDeviceId?: string | null;
}

function generatePairingCode(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += PAIR_ALPHABET[bytes[i] % PAIR_ALPHABET.length];
  }
  return `${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function generatePairToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function generateQrImageUrl(payload: string): Promise<string> {
  // Primary: crisp high-contrast PNG data URL (renders reliably on every mobile browser & WebView)
  try {
    return await QRCode.toDataURL(payload, {
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#04120A', light: '#FFFFFF' },
    });
  } catch {
    // Fallback: inline vector SVG data URL
    const svg = await QRCode.toString(payload, {
      type: 'svg',
      width: 320,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: { dark: '#04120A', light: '#FFFFFF' },
    });
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  }
}

export function LinkDeviceWebPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [session, setSession] = useState<PairSessionState | null>(null);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const [sessionMode, setSessionMode] = useState<'firestore' | 'api'>('firestore');

  const createSession = useCallback(async (isRetry = false) => {
    if (inFlightRef.current && !isRetry) return;
    inFlightRef.current = true;
    setError(null);
    setLoading(true);

    try {
      const label = parseDeviceLabel(navigator.userAgent);
      const safeDeviceName = (label.deviceName || 'Web Browser').slice(0, 80);
      const safeBrowser = (label.browser || 'Browser').slice(0, 40);
      const safePlatform = (label.platform || 'Web').slice(0, 40);

      let codeStr = '';
      let pairIdStr = '';
      let mode: 'firestore' | 'api' = 'firestore';
      let expiresAtMs = Date.now() + PAIR_TTL_MS;
      let lastErr: unknown = null;

      // Primary: Built-in backend pairing API (enables WhatsApp Web-style one-tap automatic sign-in
      // when server signing credentials are active)
      try {
        const res = await fetch('/api/devices/pair/create', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userAgent: navigator.userAgent,
            deviceName: safeDeviceName,
          }),
        });
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as {
            pairId?: string;
            pairingCode?: string;
            expiresAt?: number;
          };
          if (data.pairId && data.pairingCode) {
            pairIdStr = data.pairId;
            codeStr = data.pairingCode;
            mode = 'api';
            if (typeof data.expiresAt === 'number' && Number.isFinite(data.expiresAt)) {
              expiresAtMs = data.expiresAt;
            }
          }
        }
      } catch {
        // Fallback to Firestore pairing session below (e.g., static Vercel host)
      }

      // Fallback: Firestore pairing session (works on static hosts & custom domains)
      if (!codeStr || !pairIdStr) {
        for (let attempt = 0; attempt < 3; attempt += 1) {
          const candidateCode = generatePairingCode();
          const candidateToken = generatePairToken();
          try {
            await Promise.race([
              setDoc(doc(db, 'devicePairingSessions', candidateCode), {
                code: candidateCode,
                pairToken: candidateToken,
                deviceName: safeDeviceName,
                browser: safeBrowser,
                platform: safePlatform,
                status: 'pending',
                createdAt: serverTimestamp(),
              }),
              new Promise<never>((_, reject) =>
                window.setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'unavailable' })), 8000),
              ),
            ]);
            codeStr = candidateCode;
            pairIdStr = candidateToken;
            mode = 'firestore';
            break;
          } catch (writeErr) {
            lastErr = writeErr;
            const errCode =
              typeof writeErr === 'object' && writeErr !== null && 'code' in writeErr
                ? String((writeErr as { code?: unknown }).code)
                : '';
            if (errCode === 'permission-denied' || errCode === 'unavailable') break;
          }
        }
      }

      if (!codeStr || !pairIdStr) {
        throw lastErr || new Error('Could not create pairing session. Please tap Retry.');
      }

      const payload = `${window.location.origin}/app/linked-devices?pair=${encodeURIComponent(pairIdStr)}&code=${encodeURIComponent(codeStr)}`;

      // Generate QR BEFORE clearing loading state so the image is always ready immediately
      const qrUrl = await generateQrImageUrl(payload);

      if (!mountedRef.current) return;
      setSessionMode(mode);
      setSession({
        pairId: pairIdStr,
        pairingCode: codeStr,
        qrPayload: payload,
        deviceName: safeDeviceName,
        expiresAt: expiresAtMs,
        status: 'pending',
      });
      setQrDataUrl(qrUrl);
      setSecondsLeft(Math.max(0, Math.round((expiresAtMs - Date.now()) / 1000)));
    } catch (err) {
      if (!mountedRef.current) return;
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'permission-denied') {
        setError('QR pairing needs the latest database security rules published to go live. You can sign in directly right now.');
      } else if (code === 'unavailable') {
        setError('Unable to reach the pairing service. Check your internet connection and tap Retry.');
      } else {
        setError('Could not generate pairing QR code. Check your connection and tap Retry.');
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    void createSession();
  }, [createSession]);

  // Countdown + real-time listener (Firestore primary, backend API polling fallback)
  useEffect(() => {
    if (!session || session.status !== 'pending') return;

    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.round((session.expiresAt - Date.now()) / 1000));
      setSecondsLeft(left);
      if (left <= 0) {
        setSession((cur) => (cur && cur.pairingCode === session.pairingCode ? { ...cur, status: 'expired' } : cur));
      }
    }, 1000);

    const markApproved = (approvedDeviceId?: string | null) => {
      try {
        localStorage.setItem('haxchat_web_linked', '1');
        if (approvedDeviceId) {
          localStorage.setItem('haxchat_linked_device_id', String(approvedDeviceId));
        }
      } catch {
        // ignore storage errors
      }
      setSession((cur) =>
        cur && cur.pairingCode === session.pairingCode
          ? {
              ...cur,
              status: 'approved',
              approvedDeviceId: approvedDeviceId ?? null,
            }
          : cur,
      );
    };

    if (sessionMode === 'api') {
      let stopped = false;
      const poll = window.setInterval(() => {
        if (stopped) return;
        void fetch(`/api/devices/pair/status/${encodeURIComponent(session.pairId)}`)
          .then(async (res) => {
            if (!res.ok || stopped) return;
            const data = (await res.json()) as {
              status?: string;
              approvedDeviceId?: string | null;
              customToken?: string | null;
            };
            if (data.status === 'approved') {
              stopped = true;
              if (data.customToken) {
                try {
                  localStorage.setItem('haxchat_web_linked', '1');
                  if (data.approvedDeviceId) {
                    localStorage.setItem('haxchat_linked_device_id', String(data.approvedDeviceId));
                  }
                } catch {
                  // ignore storage errors
                }
                try {
                  await signInWithCustomToken(auth, data.customToken);
                  if (mountedRef.current) {
                    navigate('/app/chats', { replace: true });
                  }
                  return;
                } catch {
                  // Fall through to standard approval redirect if custom token sign-in fails
                }
              }
              markApproved(data.approvedDeviceId);
            } else if (data.status === 'expired') {
              setSession((cur) => (cur && cur.pairingCode === session.pairingCode ? { ...cur, status: 'expired' } : cur));
            }
          })
          .catch(() => {});
      }, 2000);

      return () => {
        stopped = true;
        window.clearInterval(timer);
        window.clearInterval(poll);
      };
    }

    const unsub = onSnapshot(
      doc(db, 'devicePairingSessions', session.pairingCode),
      (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as {
          status?: string;
          approvedDeviceId?: string;
          pairToken?: string;
        };
        // Ignore updates from mismatched session tokens
        if (data.pairToken && data.pairToken !== session.pairId) return;

        if (data.status === 'approved') {
          markApproved(data.approvedDeviceId);
        }
      },
      () => {
        // Keep countdown alive on transient offline reconnects
      },
    );

    return () => {
      window.clearInterval(timer);
      unsub();
    };
  }, [session?.pairingCode, session?.pairId, session?.expiresAt, session?.status, sessionMode, navigate]);

  // Auto-open immediately after QR / pairing code approval (just like WhatsApp Web)
  useEffect(() => {
    if (session?.status !== 'approved') return;
    const target = user ? '/app/chats' : '/login?linked=1';
    const id = window.setTimeout(() => {
      navigate(target, { replace: true });
    }, 1200);
    return () => window.clearTimeout(id);
  }, [session?.status, user, navigate]);

  const handleCopyCode = async () => {
    if (!session?.pairingCode) return;
    try {
      await navigator.clipboard.writeText(session.pairingCode);
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleCopyDirectLink = async () => {
    if (!session) return;
    const directUrl = `${window.location.origin}/app/linked-devices?pair=${encodeURIComponent(session.pairId)}&code=${encodeURIComponent(session.pairingCode)}`;
    try {
      await navigator.clipboard.writeText(directUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
    } catch {
      // ignore
    }
  };

  const mm = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
  const ss = String(secondsLeft % 60).padStart(2, '0');

  return (
    <div className="flex min-h-[100dvh] flex-col bg-[var(--bg)] text-[var(--text)]">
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
                    onClick={() => void createSession(true)}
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
                  <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                    {user
                      ? <>Opening your chats on <strong>{session.deviceName}</strong>… Your phone stays logged in.</>
                      : <><strong>{session.deviceName}</strong> is approved! Opening sign in so your phone and this browser stay logged in together…</>}
                  </p>
                  <Link
                    to={user ? '/app/chats' : '/login?linked=1'}
                    className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]"
                  >
                    {user ? 'Open HAXCHAT Now' : 'Continue to Sign In'}
                  </Link>
                </div>
              ) : session?.status === 'expired' ? (
                <div className="space-y-4 py-8">
                  <Clock className="mx-auto h-12 w-12 text-[var(--text-muted)]" />
                  <h2 className="font-display text-lg font-bold text-[var(--text)]">QR Code Expired</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Pairing codes expire after 5 minutes for your security.
                  </p>
                  <button
                    type="button"
                    onClick={() => void createSession(true)}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]"
                  >
                    <RefreshCw className="h-4 w-4" />
                    Generate New QR
                  </button>
                </div>
              ) : (
                <>
                  {qrDataUrl && (
                    <div className="rounded-2xl border border-[var(--border)] bg-white p-3 shadow-sm">
                      <img
                        src={qrDataUrl}
                        alt="HAXCHAT linked device pairing QR code"
                        width={240}
                        height={240}
                        className="block h-56 w-56 [image-rendering:pixelated] sm:h-60 sm:w-60"
                      />
                    </div>
                  )}
                  <p className="mt-4 text-xs text-[var(--text-muted)]">Or enter pairing code manually</p>
                  <button
                    type="button"
                    onClick={() => void handleCopyCode()}
                    className="mt-1 inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 font-mono-tabular text-lg font-bold tracking-[0.18em] text-[var(--text)] transition hover:border-[var(--accent)]"
                  >
                    <span>{session?.pairingCode}</span>
                    {copiedCode ? (
                      <Check className="h-4 w-4 text-[var(--accent)]" aria-label="Copied" />
                    ) : (
                      <Copy className="h-4 w-4 text-[var(--text-muted)]" aria-label="Copy code" />
                    )}
                  </button>
                  <div className="mt-3 flex items-center gap-2 text-xs text-[var(--text-muted)]">
                    <Clock className="h-3.5 w-3.5 text-[var(--accent)]" />
                    <span>Expires in <strong className="font-mono-tabular text-[var(--text)]">{mm}:{ss}</strong></span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-muted)]">Requesting browser: {session?.deviceName}</p>
                  <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyDirectLink()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/18"
                    >
                      {copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedLink ? 'Link Copied' : 'Copy Link'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void createSession(true)}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-medium text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Refresh Code
                    </button>
                  </div>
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
