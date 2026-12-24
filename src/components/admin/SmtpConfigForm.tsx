import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Database,
  Eye,
  EyeOff,
  Loader2,
  Mail,
  PlugZap,
  Save,
  Send,
  Server,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { db } from '../../lib/firebase';

export interface SmtpConfigStatus {
  configured: boolean;
  source: 'database' | 'env' | 'none';
  dbConfigured?: boolean;
  envConfigured?: boolean;
  dbStorageReady: boolean;
  encryptionReady: boolean;
  host: string;
  port: number;
  user: string;
  from: string;
  envHost?: string;
  envPort?: number;
  envUser?: string;
  envFrom?: string;
  hasPassword: boolean;
  hasDbPassword?: boolean;
  hasEnvPassword?: boolean;
  envMissing?: string[];
  updatedBy: string | null;
  updatedAt: string | null;
  missing: string[];
}

interface SmtpConfigFormProps {
  onStatusChange?: (status: SmtpConfigStatus | null) => void;
  title?: string;
  subtitle?: string;
}

const ENV_TEMPLATE = `SMTP_HOST=smtp.gmail.com
SMTP_PORT=465
SMTP_USER=your-email@gmail.com
SMTP_PASS=your-16-char-google-app-password
SMTP_FROM="HackifyPro Alert" <your-email@gmail.com>`;

export function SmtpConfigForm({
  onStatusChange,
  title = 'SMTP Email Configuration',
  subtitle = 'Enter your email ID and App Password here (encrypted in database), or let deployment environment variables connect automatically.',
}: SmtpConfigFormProps) {
  const { user, logAdminAudit } = useAuth();
  const { showToast } = useToast();

  const [status, setStatus] = useState<SmtpConfigStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [apiError, setApiError] = useState<string | null>(null);

  const [host, setHost] = useState('smtp.gmail.com');
  const [port, setPort] = useState('465');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [fromName, setFromName] = useState('HackifyPro Alert');
  const [fromEmail, setFromEmail] = useState('');
  const [showPass, setShowPass] = useState(false);

  const [verifying, setVerifying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState('');
  const [copiedEnv, setCopiedEnv] = useState(false);

  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const parseFrom = (rawFrom: string, fallbackUser: string) => {
    const trimmed = rawFrom.trim();
    const match = trimmed.match(/^"?([^"<]*?)"?\s*<([^<>]+)>$/);
    if (match) {
      return {
        name: match[1].trim(),
        email: match[2].trim(),
      };
    }
    return {
      name: '',
      email: trimmed || fallbackUser,
    };
  };

  const buildFromHeader = () => {
    const email = (fromEmail || smtpUser).trim();
    const name = fromName.replace(/["\r\n]/g, '').trim();
    if (!email) return '';
    return name ? `"${name}" <${email}>` : email;
  };

  const loadConfig = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setApiError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/smtp-config', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        if (res.status === 404) {
          setApiError(
            'SMTP API route (/api/admin/smtp-config) is not deployed on this host yet. Redeploy the latest build so serverless functions run.',
          );
        } else {
          const body = await res.json().catch(() => ({}));
          setApiError(body.error || 'Could not load SMTP configuration.');
        }
        setStatus(null);
        onStatusChange?.(null);
        return;
      }
      const cfg = (await res.json()) as SmtpConfigStatus;
      setStatus(cfg);
      onStatusChange?.(cfg);
      if (cfg.host) setHost(cfg.host);
      if (cfg.port) setPort(String(cfg.port));
      if (cfg.user) setSmtpUser(cfg.user);
      if (cfg.from) {
        const parsed = parseFrom(cfg.from, cfg.user || '');
        if (parsed.name) setFromName(parsed.name);
        if (parsed.email) setFromEmail(parsed.email);
      } else if (cfg.user) {
        setFromEmail(cfg.user);
      }
    } catch (err) {
      setApiError(err instanceof Error ? err.message : 'Unable to reach SMTP settings API.');
      setStatus(null);
      onStatusChange?.(null);
    } finally {
      setLoading(false);
    }
  }, [user, onStatusChange]);

  useEffect(() => {
    if (user?.email) {
      setTestEmailTo((prev) => prev || user.email || '');
    }
    void loadConfig();
  }, [user?.email, loadConfig]);

  const applyPreset = (preset: 'gmail465' | 'gmail587' | 'custom') => {
    setError(null);
    if (preset === 'gmail465') {
      setHost('smtp.gmail.com');
      setPort('465');
    } else if (preset === 'gmail587') {
      setHost('smtp.gmail.com');
      setPort('587');
    } else {
      setHost('');
      setPort('587');
    }
  };

  const hasTypedCredentials = Boolean(smtpUser.trim() || smtpPass.trim());

  const handleVerifyConnection = async () => {
    if (!user) return;
    setVerifying(true);
    setNotice(null);
    setError(null);
    try {
      const token = await user.getIdToken();
      const payload: Record<string, unknown> = { action: 'verify' };
      if (hasTypedCredentials) {
        payload.host = host.trim();
        payload.port = Number(port);
        payload.user = smtpUser.trim();
        payload.pass = smtpPass;
        payload.from = buildFromHeader();
      }
      const res = await fetch('/api/admin/smtp-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || `Connection check failed (HTTP ${res.status}).`);
        return;
      }
      const msg = `${data.message || 'SMTP connected successfully!'} (${data.sourceLabel || 'Active'})`;
      setNotice(msg);
      showToast('SMTP connection verified!', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to verify SMTP connection.');
    } finally {
      setVerifying(false);
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const token = await user.getIdToken();
      const composedFrom = buildFromHeader();
      const res = await fetch('/api/admin/smtp-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          host: host.trim(),
          port: Number(port),
          user: smtpUser.trim(),
          pass: smtpPass,
          from: composedFrom,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || `Failed to save SMTP configuration (HTTP ${res.status}).`);
        return;
      }

      if (data.meta) {
        await setDoc(doc(db, 'appConfig', 'smtpMeta'), {
          configured: Boolean(data.meta.configured),
          host: String(data.meta.host || ''),
          port: Number(data.meta.port || 465),
          user: String(data.meta.user || ''),
          from: String(data.meta.from || ''),
          hasPassword: Boolean(data.meta.hasPassword),
          updatedBy: user.uid,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      }

      setSmtpPass('');
      await logAdminAudit(
        'smtp_config_updated',
        'email',
        'smtp',
        `Updated encrypted SMTP settings (${host.trim()}:${port})`,
      );
      setNotice('SMTP credentials encrypted (AES-256-GCM) and saved securely. Ready to send emails!');
      showToast('SMTP credentials saved securely.', 'success');
      await loadConfig();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save SMTP settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleTestEmail = async () => {
    if (!user) return;
    setTesting(true);
    setNotice(null);
    setError(null);
    try {
      const token = await user.getIdToken();
      const payload: Record<string, unknown> = {
        action: 'test',
        toEmail: testEmailTo.trim() || user.email,
      };
      if (hasTypedCredentials) {
        payload.host = host.trim();
        payload.port = Number(port);
        payload.user = smtpUser.trim();
        payload.pass = smtpPass;
        payload.from = buildFromHeader();
      }
      const res = await fetch('/api/admin/smtp-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not send test email.');
        return;
      }
      if (data.sent) {
        setNotice(`Test email sent to ${data.toEmail} via ${data.smtpHost} (${data.sourceLabel || 'Active'}).`);
        showToast('Test email delivered!', 'success');
      } else {
        setError(data.errorMessage || 'Test email could not be delivered.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test email request failed.');
    } finally {
      setTesting(false);
    }
  };

  const handleUseEnvVars = async () => {
    if (!user) return;
    setClearing(true);
    setNotice(null);
    setError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/smtp-config', {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not clear saved database SMTP config.');
        return;
      }
      setSmtpPass('');
      await logAdminAudit('smtp_config_cleared', 'email', 'smtp', 'Cleared encrypted database SMTP config');
      setNotice(
        status?.envConfigured
          ? 'Switched to deployment environment variables automatically.'
          : 'Saved database SMTP config cleared. Server will use environment variables once set.',
      );
      showToast('Database SMTP config cleared.', 'success');
      await loadConfig();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear SMTP config.');
    } finally {
      setClearing(false);
    }
  };

  const handleCopyEnv = async () => {
    try {
      await navigator.clipboard.writeText(ENV_TEMPLATE);
      setCopiedEnv(true);
      showToast('Environment variable template copied.', 'success');
      setTimeout(() => setCopiedEnv(false), 2000);
    } catch {
      showToast('Could not copy automatically.', 'error');
    }
  };

  const sourceBadge =
    status?.source === 'database'
      ? { label: 'Active: Admin DB (Encrypted)', cls: 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]' }
      : status?.source === 'env'
        ? { label: 'Active: Deployment Env Vars', cls: 'border-sky-500/40 bg-sky-500/12 text-sky-300' }
        : { label: 'Not Configured', cls: 'border-amber-500/40 bg-amber-500/12 text-amber-300' };

  const dbCardState = status?.dbConfigured
    ? status.source === 'database'
      ? { label: 'Active', cls: 'text-[var(--accent)]' }
      : { label: 'Saved', cls: 'text-sky-300' }
    : status && (!status.dbStorageReady || !status.encryptionReady)
      ? { label: 'Needs DB Setup', cls: 'text-amber-400' }
      : { label: 'Not Saved', cls: 'text-[var(--text-muted)]' };

  const envCardState = status?.envConfigured
    ? status.source === 'env'
      ? { label: 'Active', cls: 'text-sky-300' }
      : { label: 'Ready (Fallback)', cls: 'text-[var(--accent)]' }
    : { label: 'Not Set', cls: 'text-[var(--text-muted)]' };

  const canReuseExistingPass = Boolean(
    status?.hasDbPassword &&
      status.host &&
      status.user &&
      host.trim().toLowerCase() === status.host.trim().toLowerCase() &&
      smtpUser.trim().toLowerCase() === status.user.trim().toLowerCase(),
  );

  const canTestWithoutPassword =
    hasTypedCredentials
      ? Boolean(
          smtpPass.trim() ||
            canReuseExistingPass ||
            (status?.hasEnvPassword &&
              status.envHost &&
              status.envUser &&
              host.trim().toLowerCase() === status.envHost.trim().toLowerCase() &&
              smtpUser.trim().toLowerCase() === status.envUser.trim().toLowerCase()),
        )
      : Boolean(status?.configured);

  return (
    <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="flex items-start gap-2.5">
          <Mail className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text)]">{title}</h2>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">{subtitle}</p>
          </div>
        </div>
        <span
          className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-lg border px-2.5 py-1 text-xs font-semibold ${sourceBadge.cls}`}
        >
          <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
          {loading ? 'Checking…' : sourceBadge.label}
        </span>
      </div>

      {/* Dual-Source Status Strip */}
      {status && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <div className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5">
            <Database className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text)]">1. Admin Panel (Encrypted DB)</span>
                <span className={`text-[11px] font-semibold ${dbCardState.cls}`}>{dbCardState.label}</span>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                {status.dbConfigured
                  ? `${status.host}:${status.port} · ${status.user}`
                  : 'Used first whenever you save credentials below.'}
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5">
            <Server className="mt-0.5 h-4 w-4 shrink-0 text-sky-400" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[var(--text)]">2. Deployment Env Variables</span>
                <span className={`text-[11px] font-semibold ${envCardState.cls}`}>{envCardState.label}</span>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                {status.envConfigured
                  ? `${status.envHost}:${status.envPort} · ${status.envUser}`
                  : status.envMissing && status.envMissing.length > 0
                    ? `Missing in env: ${status.envMissing.join(', ')}`
                    : 'Automatic fallback from Vercel / Render env vars.'}
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Alerts */}
      {apiError && (
        <p
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{apiError}</span>
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3.5 py-2.5 text-xs text-[var(--accent)]"
        >
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {status && (!status.dbStorageReady || !status.encryptionReady) && (
        <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-[var(--text)]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-amber-300">
              Database saving requires Supabase &amp; encryption key setup
            </p>
            <p className="text-[var(--text-muted)]">
              You can still click <strong>Test Connection</strong> or <strong>Send Test</strong> directly with the form below,
              or add <span className="font-mono text-[var(--text)]">SMTP_HOST</span>,{' '}
              <span className="font-mono text-[var(--text)]">SMTP_PORT</span>,{' '}
              <span className="font-mono text-[var(--text)]">SMTP_USER</span>,{' '}
              <span className="font-mono text-[var(--text)]">SMTP_PASS</span>, and{' '}
              <span className="font-mono text-[var(--text)]">SMTP_FROM</span> in your deployment environment variables.
              To persist credentials inside the database from Admin, set{' '}
              <span className="font-mono text-[var(--text)]">SUPABASE_URL</span>,{' '}
              <span className="font-mono text-[var(--text)]">SUPABASE_SECRET_KEY</span>, and{' '}
              <span className="font-mono text-[var(--text)]">CONFIG_ENCRYPTION_KEY</span> on the server.
            </p>
          </div>
        </div>
      )}

      {/* Quick Presets */}
      <div className="mt-5 flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Quick Preset:
        </span>
        <button
          type="button"
          onClick={() => applyPreset('gmail465')}
          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-medium text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          Gmail SSL (465)
        </button>
        <button
          type="button"
          onClick={() => applyPreset('gmail587')}
          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-medium text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          Gmail STARTTLS (587)
        </button>
        <button
          type="button"
          onClick={() => applyPreset('custom')}
          className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1 text-xs font-medium text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
        >
          Custom SMTP
        </button>
      </div>

      {/* Full Credentials Form */}
      <form onSubmit={handleSave} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div>
            <label htmlFor="smtp-cfg-host" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              SMTP Host
            </label>
            <input
              id="smtp-cfg-host"
              type="text"
              required
              value={host}
              onChange={(e) => setHost(e.target.value)}
              placeholder="smtp.gmail.com"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)]"
            />
          </div>

          <div>
            <label htmlFor="smtp-cfg-port" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              SMTP Port
            </label>
            <select
              id="smtp-cfg-port"
              value={port}
              onChange={(e) => setPort(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)]"
            >
              <option value="465">465 (SSL / Recommended for Gmail)</option>
              <option value="587">587 (STARTTLS / Use if 465 blocked)</option>
              <option value="2525">2525 (Alternative TLS)</option>
              <option value="25">25 (Standard)</option>
            </select>
          </div>

          <div>
            <label htmlFor="smtp-cfg-user" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Email ID / SMTP Username
            </label>
            <input
              id="smtp-cfg-user"
              type="email"
              required
              autoComplete="email"
              value={smtpUser}
              onChange={(e) => {
                const val = e.target.value;
                setSmtpUser(val);
                if (!fromEmail || fromEmail === smtpUser) {
                  setFromEmail(val);
                }
              }}
              placeholder="your-email@gmail.com"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)]"
            />
          </div>

          <div>
            <label htmlFor="smtp-cfg-from-name" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Sender Display Name
            </label>
            <input
              id="smtp-cfg-from-name"
              type="text"
              maxLength={80}
              value={fromName}
              onChange={(e) => setFromName(e.target.value)}
              placeholder="HackifyPro Alert"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)]"
            />
          </div>

          <div>
            <label htmlFor="smtp-cfg-from-email" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              Sender Email Address (From)
            </label>
            <input
              id="smtp-cfg-from-email"
              type="email"
              required
              value={fromEmail}
              onChange={(e) => setFromEmail(e.target.value)}
              placeholder="your-email@gmail.com"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)]"
            />
          </div>

          <div>
            <label htmlFor="smtp-cfg-pass" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
              App Password {canReuseExistingPass ? '(blank = keep saved)' : ''}
            </label>
            <div className="relative">
              <input
                id="smtp-cfg-pass"
                type={showPass ? 'text' : 'password'}
                autoComplete="new-password"
                value={smtpPass}
                onChange={(e) => setSmtpPass(e.target.value)}
                placeholder={
                  canReuseExistingPass ? '•••••••••••• (Saved)' : '16-char Google App Password'
                }
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-3.5 pr-10 text-sm text-[var(--text)]"
              />
              <button
                type="button"
                onClick={() => setShowPass((v) => !v)}
                aria-label={showPass ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                {showPass ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
              </button>
            </div>
          </div>
        </div>

        {/* Actions */}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <button
            type="submit"
            disabled={saving || loading}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />}
            Save Credentials
          </button>

          <button
            type="button"
            disabled={verifying || loading || !canTestWithoutPassword}
            onClick={() => void handleVerifyConnection()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
          >
            {verifying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <PlugZap className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            )}
            Test Connection
          </button>

          <div className="flex flex-1 flex-wrap items-center gap-2 sm:flex-none">
            <input
              type="email"
              aria-label="Test email recipient"
              value={testEmailTo}
              onChange={(e) => setTestEmailTo(e.target.value)}
              placeholder="Test email recipient"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text)] sm:w-52"
            />
            <button
              type="button"
              disabled={testing || loading || !canTestWithoutPassword}
              onClick={() => void handleTestEmail()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              {testing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              )}
              Send Test Email
            </button>
          </div>

          {status?.dbConfigured && (
            <button
              type="button"
              disabled={clearing}
              onClick={() => void handleUseEnvVars()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--danger)]/40 px-3.5 text-xs font-semibold text-[var(--danger)] transition hover:bg-[var(--danger-bg)] disabled:opacity-50"
            >
              {clearing ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
              {status.envConfigured ? 'Use Env Vars Instead' : 'Clear DB Config'}
            </button>
          )}
        </div>

        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          Security safeguard: App Passwords are encrypted with AES-256-GCM on the server, never sent back to the browser,
          and cleared from the form immediately after saving. For Gmail, enable 2-Step Verification and generate a
          16-character App Password (spaces are removed automatically).
        </p>

        {/* Deployment Environment Variables Reference */}
        <details className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5 text-xs">
          <summary className="cursor-pointer select-none font-semibold text-[var(--text)]">
            Deployment Environment Variables Format (Vercel / Render fallback)
          </summary>
          <p className="mt-2 text-[11px] text-[var(--text-muted)]">
            If you set these variables in your hosting dashboard, HAXCHAT automatically connects with them whenever no
            admin database config is saved (or after clicking <strong>Use Env Vars Instead</strong>).
          </p>
          <pre className="mt-2.5 overflow-x-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text)]">
            {ENV_TEMPLATE}
          </pre>
          <button
            type="button"
            onClick={() => void handleCopyEnv()}
            className="mt-2.5 inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text)] hover:border-[var(--accent)]"
          >
            {copiedEnv ? <Check className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" /> : <Copy className="h-3.5 w-3.5" aria-hidden="true" />}
            {copiedEnv ? 'Copied Template' : 'Copy Env Template'}
          </button>
        </details>
      </form>
    </section>
  );
}
