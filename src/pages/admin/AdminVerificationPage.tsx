import { CheckCircle2, ExternalLink, MailCheck, RefreshCw, XCircle } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

interface OtpStatus {
  configured: boolean;
  host: string | null;
  ttlMinutes: number;
  resendCooldownSeconds: number;
  storageMode: string;
  hasPersistentHmacSecret: boolean;
}

export function AdminVerificationPage() {
  const [status, setStatus] = useState<OtpStatus | null>(null);
  const [loading, setLoading] = useState(true);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/otp/status');
      if (res.ok) {
        setStatus((await res.json()) as OtpStatus);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Verification &amp; OTP Center</h1>
          <p className="text-sm text-[var(--text-muted)]">Inspect live email OTP backend readiness and verification requirements.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadStatus()}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Recheck Status
        </button>
      </div>

      <section className="grid gap-4 md:grid-cols-2">
        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex items-center gap-2.5">
            {status?.configured ? (
              <CheckCircle2 className="h-5 w-5 text-[var(--accent)]" />
            ) : (
              <XCircle className="h-5 w-5 text-[var(--danger)]" />
            )}
            <h2 className="font-display text-base font-bold">SMTP OTP Delivery</h2>
          </div>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            {status?.configured
              ? `Configured and ready via ${status.host}.`
              : 'Not configured yet. Add Gmail App Password environment secrets to enable live 6-digit email OTP sending.'}
          </p>
          {status && (
            <dl className="mt-4 space-y-1.5 border-t border-[var(--border-subtle)] pt-3 text-xs text-[var(--text-muted)]">
              <div className="flex justify-between">
                <dt>OTP Expiry</dt>
                <dd className="font-mono-tabular text-[var(--text)]">{status.ttlMinutes} minutes</dd>
              </div>
              <div className="flex justify-between">
                <dt>Resend Cooldown</dt>
                <dd className="font-mono-tabular text-[var(--text)]">{status.resendCooldownSeconds} seconds</dd>
              </div>
              <div className="flex justify-between">
                <dt>Challenge Store</dt>
                <dd className="font-mono-tabular text-[var(--text)]">{status.storageMode}</dd>
              </div>
              <div className="flex justify-between">
                <dt>Persistent HMAC Secret</dt>
                <dd className="font-mono-tabular text-[var(--text)]">
                  {status.hasPersistentHmacSecret ? 'Configured' : 'Ephemeral per restart'}
                </dd>
              </div>
            </dl>
          )}
        </div>

        <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex items-center gap-2.5">
            <MailCheck className="h-5 w-5 text-[var(--accent-2)]" />
            <h2 className="font-display text-base font-bold">Firebase Auth Policy</h2>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
            All protected messaging, calling, community writes, and admin operations require <code className="font-mono-tabular text-[var(--text)]">email_verified == true</code> in Firestore Security Rules.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
            Google Sign-In accounts arrive pre-verified and bypass the OTP screen. Because this project runs on the Firebase Starter Tier without Admin SDK IAM permissions, Email/Password accounts must still click the Firebase verification link to update their Auth token claim.
          </p>
          <a
            href="https://console.firebase.google.com/project/haxchat-855fb/authentication/providers"
            target="_blank"
            rel="noopener noreferrer"
            className="mt-4 inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] px-3.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--surface-2)]"
          >
            Open Firebase Auth Providers
            <ExternalLink className="h-3.5 w-3.5" />
          </a>
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <h2 className="font-display text-base font-bold">Gmail App Password Setup (₹0 Free Tier)</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[var(--text-muted)]">
          <li>Enable 2-Step Verification on your Gmail account.</li>
          <li>Visit Google Account → Security → App passwords, and create a password for &quot;HAXCHAT SMTP&quot;.</li>
          <li>Add <code className="font-mono-tabular text-[var(--text)]">SMTP_HOST=smtp.gmail.com</code>, <code className="font-mono-tabular text-[var(--text)]">SMTP_PORT=465</code>, <code className="font-mono-tabular text-[var(--text)]">SMTP_USER</code>, <code className="font-mono-tabular text-[var(--text)]">SMTP_APP_PASSWORD</code>, <code className="font-mono-tabular text-[var(--text)]">EMAIL_FROM</code>, and a random <code className="font-mono-tabular text-[var(--text)]">OTP_HMAC_SECRET</code> to your server secrets.</li>
          <li>Restart the server and click Recheck Status above.</li>
        </ol>
      </section>
    </div>
  );
}
