import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MailCheck,
  RefreshCw,
  Send,
  ShieldCheck,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../contexts/AuthContext';
import { logEmailRecordOnly } from '../lib/emailService';

interface OtpStatusResponse {
  configured: boolean;
  host: string | null;
  ttlMinutes: number;
  resendCooldownSeconds: number;
}

function maskEmailLocal(email: string): string {
  const at = email.indexOf('@');
  if (at <= 0) return email;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length <= 2) return `${local[0] || '*'}***@${domain}`;
  return `${local.slice(0, 2)}${'*'.repeat(Math.min(4, Math.max(2, local.length - 2)))}${local.slice(-1)}@${domain}`;
}

export function VerifyOtpPage() {
  const { user, resendVerificationEmail, refreshUser, logout } = useAuth();
  const navigate = useNavigate();

  const [code, setCode] = useState('');
  const [smtpStatus, setSmtpStatus] = useState<OtpStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [linkBusy, setLinkBusy] = useState(false);
  const [otpVerifiedNote, setOtpVerifiedNote] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [resendAvailableAt, setResendAvailableAt] = useState<number>(0);
  const [expiresAt, setExpiresAt] = useState<number>(0);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());

  useEffect(() => {
    if (!user) {
      navigate('/login', { replace: true });
      return;
    }
    if (user.emailVerified) {
      navigate('/app/chats', { replace: true });
    }
  }, [user, navigate]);

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Automatically check verification claim every 5s so clicking the email link enters HAXCHAT seamlessly
  useEffect(() => {
    if (!user || user.emailVerified) return;
    const id = window.setInterval(() => {
      void refreshUser().then((verified) => {
        if (verified) navigate('/app/chats', { replace: true });
      }).catch(() => {});
    }, 5000);
    return () => window.clearInterval(id);
  }, [user, refreshUser, navigate]);

  useEffect(() => {
    let active = true;
    fetch('/api/otp/status')
      .then((res) => {
        const ct = res.headers.get('content-type') || '';
        return res.ok && ct.includes('application/json')
          ? res.json()
          : Promise.reject(new Error('Status check unavailable'));
      })
      .then((data: OtpStatusResponse) => {
        if (active) setSmtpStatus(data);
      })
      .catch(() => {
        if (active) setSmtpStatus({ configured: false, host: null, ttlMinutes: 5, resendCooldownSeconds: 60 });
      })
      .finally(() => {
        if (active) setStatusLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const cooldownLeft = Math.max(0, Math.ceil((resendAvailableAt - nowMs) / 1000));
  const expiryLeft = Math.max(0, Math.ceil((expiresAt - nowMs) / 1000));

  const formatMmSs = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const handleSendOtp = async () => {
    if (!user) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setSending(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/otp/send', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      });
      const data = await res.json();
      if (!res.ok) {
        if (data.retryAfterSeconds) {
          setResendAvailableAt(Date.now() + Number(data.retryAfterSeconds) * 1000);
        }
        setErrorMsg(data.error || 'Could not send verification code.');
        return;
      }
      setExpiresAt(Number(data.expiresAt) || Date.now() + 5 * 60 * 1000);
      setResendAvailableAt(Number(data.resendAvailableAt) || Date.now() + 60 * 1000);
      setInfoMsg(`A 6-digit verification code was sent to ${data.maskedEmail || 'your email'}.`);
      if (user.email) {
        void logEmailRecordOnly({
          triggeredByUid: user.uid,
          toEmail: user.email,
          category: 'otp',
          subject: 'HAXCHAT Email Verification Code',
          bodyPreview: 'One-time 6-digit verification code delivered (code redacted for security).',
          status: 'sent',
          smtpHost: typeof data.smtpHost === 'string' ? data.smtpHost : undefined,
          messageId: typeof data.messageId === 'string' ? data.messageId : undefined,
        });
      }
    } catch {
      setErrorMsg('Network error while requesting verification code.');
    } finally {
      setSending(false);
    }
  };

  const handleVerifyOtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const clean = code.replace(/\D/g, '');
    if (clean.length !== 6) {
      setErrorMsg('Enter the complete 6-digit numeric verification code.');
      return;
    }
    setErrorMsg(null);
    setInfoMsg(null);
    setVerifying(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/otp/verify', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ code: clean }),
      });
      const data = await res.json();
      if (!res.ok || !data.verified) {
        setErrorMsg(data.error || 'Verification failed. Please try again.');
        return;
      }
      setOtpVerifiedNote(
        data.note ||
          'OTP verified successfully. Click the verification link sent to your email to finish activating your account.',
      );
      setCode('');
    } catch {
      setErrorMsg('Network error while verifying code.');
    } finally {
      setVerifying(false);
    }
  };

  const handleSendVerificationLink = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setLinkBusy(true);
    try {
      await resendVerificationEmail();
      setInfoMsg('Verification link sent. Open your inbox (or Spam/Promotions) and click the link to continue.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not send verification email.');
    } finally {
      setLinkBusy(false);
    }
  };

  const handleRefreshClaim = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setLinkBusy(true);
    try {
      const verified = await refreshUser();
      if (verified) {
        navigate('/app/chats', { replace: true });
      } else {
        setInfoMsg('Email verification link has not been clicked yet. Open your email and click the link first.');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to refresh verification status.');
    } finally {
      setLinkBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-5 sm:px-6">
        <Link to="/" aria-label="HAXCHAT home">
          <HaxchatLogo size={30} showWordmark showCredit />
        </Link>
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-12 pt-4">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/14 text-[var(--accent)]">
              <MailCheck className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight">Verify Your Email</h1>
              <p className="text-xs text-[var(--text-muted)]">
                {user?.email ? maskEmailLocal(user.email) : 'Confirm your email to continue'}
              </p>
            </div>
          </div>

          <p className="mt-4 text-sm leading-relaxed text-[var(--text-muted)]">
            Enter the 6-digit verification code sent to your email, or confirm using the verification link in your inbox.
          </p>

          {!statusLoading && smtpStatus && !smtpStatus.configured && (
            <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs leading-relaxed text-amber-200">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
              <div>
                <p className="font-semibold text-[var(--text)]">6-digit OTP email is temporarily unavailable</p>
                <p className="mt-1 text-[var(--text-muted)]">
                  Please use the instant email verification link below to confirm your account.
                </p>
              </div>
            </div>
          )}

          {otpVerifiedNote && (
            <div role="status" className="mt-4 flex items-start gap-2.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 p-3.5 text-xs leading-relaxed text-[var(--text)]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>{otpVerifiedNote}</span>
            </div>
          )}

          {infoMsg && (
            <p role="status" className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs text-[var(--text)]">
              {infoMsg}
            </p>
          )}

          {errorMsg && (
            <p role="alert" className="mt-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
              {errorMsg}
            </p>
          )}

          {/* Instant Email Verification Link */}
          <div className="mt-5 rounded-xl border border-[var(--accent)]/35 bg-[var(--accent)]/6 p-4">
            <p className="text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              Instant Email Verification Link
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              Open the email sent to <strong>{user?.email ? maskEmailLocal(user.email) : 'your inbox'}</strong> (also check Spam / Junk / Promotions) and click the link. This page will automatically log you in once verified.
            </p>
            <div className="mt-3 space-y-2.5">
              <button
                type="button"
                onClick={() => void handleRefreshClaim()}
                disabled={linkBusy}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                <RefreshCw className={`h-4 w-4 ${linkBusy ? 'animate-spin' : ''}`} aria-hidden="true" />
                I&apos;ve Verified — Enter HAXCHAT
              </button>
              <button
                type="button"
                onClick={() => void handleSendVerificationLink()}
                disabled={linkBusy}
                className="flex min-h-[42px] w-full items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50"
              >
                {linkBusy ? 'Sending…' : 'Send / Resend Verification Link Email'}
              </button>
            </div>
          </div>

          {/* 6-Digit Email OTP Verification Form */}
          <form onSubmit={handleVerifyOtp} className="mt-5 space-y-4 border-t border-[var(--border-subtle)] pt-5">
            <div>
              <div className="mb-1.5 flex items-center justify-between">
                <label htmlFor="otp-code" className="text-sm font-medium">
                  6-Digit Email OTP Code
                </label>
                {expiryLeft > 0 && (
                  <span className="font-mono-tabular text-xs text-[var(--accent)]">
                    Expires in {formatMmSs(expiryLeft)}
                  </span>
                )}
              </div>
              <input
                id="otp-code"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="000000"
                disabled={!smtpStatus?.configured}
                className="min-h-[52px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-center font-mono-tabular text-2xl font-bold tracking-[0.35em] text-[var(--text)] placeholder:text-[var(--text-muted)]/40 focus:border-[var(--accent)] focus:outline-none disabled:opacity-50"
              />
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <button
                type="submit"
                disabled={verifying || code.length !== 6 || !smtpStatus?.configured}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[var(--accent)]/50 bg-[var(--accent)]/12 px-4 text-sm font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20 disabled:opacity-50"
              >
                {verifying ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />}
                Verify OTP
              </button>
              <button
                type="button"
                onClick={() => void handleSendOtp()}
                disabled={sending || cooldownLeft > 0 || !smtpStatus?.configured}
                className="flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-sm font-semibold text-[var(--text)] transition hover:border-[var(--accent)] disabled:opacity-50"
              >
                {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {cooldownLeft > 0 ? `Resend (${cooldownLeft}s)` : 'Send OTP'}
              </button>
            </div>
          </form>

          <div className="mt-5 flex items-center justify-between text-xs text-[var(--text-muted)]">
            <button
              type="button"
              onClick={() => void logout().then(() => navigate('/register'))}
              className="hover:text-[var(--text)] hover:underline"
            >
              Change email / Register
            </button>
            <button
              type="button"
              onClick={() => void logout().then(() => navigate('/login'))}
              className="hover:text-[var(--text)] hover:underline"
            >
              Sign out
            </button>
          </div>
        </div>
      </main>
    </div>
  );
}
