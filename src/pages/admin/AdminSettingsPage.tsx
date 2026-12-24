import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Save,
  Send,
  ShieldCheck,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { db } from '../../lib/firebase';
import { mirrorRecordToSupabase } from '../../lib/supabaseMirror';
import { DEFAULT_PLATFORM_CONFIG, type PlatformConfig } from '../../lib/types';
import { validatePassword } from '../../lib/validation';

interface SmtpChecklistResponse {
  configured: boolean;
  source?: 'database' | 'env' | 'none';
  checks: Record<string, boolean>;
  storageMode: string;
  adminBootstrapEmails?: string[];
  firebaseProjectId: string;
}

interface SmtpConfigStatus {
  configured: boolean;
  source: 'database' | 'env' | 'none';
  dbStorageReady: boolean;
  encryptionReady: boolean;
  host: string;
  port: number;
  user: string;
  from: string;
  hasPassword: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
  missing: string[];
}

export function AdminSettingsPage() {
  const { user, changePassword, logAdminAudit } = useAuth();
  const { showToast } = useToast();

  const [platform, setPlatform] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [smtpChecklist, setSmtpChecklist] = useState<SmtpChecklistResponse | null>(null);
  const [smtpError, setSmtpError] = useState<string | null>(null);

  // Encrypted SMTP DB Config Form
  const [smtpStatus, setSmtpStatus] = useState<SmtpConfigStatus | null>(null);
  const [smtpHost, setSmtpHost] = useState('smtp.gmail.com');
  const [smtpPort, setSmtpPort] = useState('465');
  const [smtpUser, setSmtpUser] = useState('');
  const [smtpPass, setSmtpPass] = useState('');
  const [smtpFrom, setSmtpFrom] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [smtpSaving, setSmtpSaving] = useState(false);
  const [smtpTesting, setSmtpTesting] = useState(false);
  const [smtpClearing, setSmtpClearing] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState('');

  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hasPasswordProvider = Boolean(user?.providerData.some((p) => p.providerId === 'password'));

  const loadServerSmtpState = useCallback(async () => {
    if (!user) return;
    setSmtpError(null);
    try {
      const token = await user.getIdToken();
      const [checkRes, cfgRes] = await Promise.all([
        fetch('/api/admin/smtp-status', { headers: { Authorization: `Bearer ${token}` } }),
        fetch('/api/admin/smtp-config', { headers: { Authorization: `Bearer ${token}` } }),
      ]);

      if (checkRes.ok) {
        const data = (await checkRes.json()) as SmtpChecklistResponse;
        setSmtpChecklist(data);
      } else if (checkRes.status === 404) {
        setSmtpError('SMTP API routes are not deployed on this host yet. Redeploy the latest build to Vercel.');
      }

      if (cfgRes.ok) {
        const cfg = (await cfgRes.json()) as SmtpConfigStatus;
        setSmtpStatus(cfg);
        if (cfg.host) setSmtpHost(cfg.host);
        if (cfg.port) setSmtpPort(String(cfg.port));
        if (cfg.user) setSmtpUser(cfg.user);
        if (cfg.from) setSmtpFrom(cfg.from);
      } else if (cfgRes.status !== 404) {
        const body = await cfgRes.json().catch(() => ({}));
        setSmtpError(body.error || 'Could not load SMTP configuration.');
      }
    } catch (err) {
      setSmtpError(err instanceof Error ? err.message : 'Unable to reach SMTP settings API.');
    }
  }, [user]);

  useEffect(() => {
    if (user?.email) {
      setTestEmailTo((prev) => prev || user.email || '');
    }
    getDoc(doc(db, 'appConfig', 'platform'))
      .then((snap) => {
        if (snap.exists()) {
          setPlatform({ ...DEFAULT_PLATFORM_CONFIG, ...(snap.data() as Partial<PlatformConfig>) });
        }
      })
      .catch(() => {});

    void loadServerSmtpState();
  }, [user, loadServerSmtpState]);

  const handleSavePlatform = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      const cleanSiteUrl = (platform.siteUrl || '').trim().slice(0, 200);
      if (cleanSiteUrl && !/^https:\/\/.+/i.test(cleanSiteUrl)) {
        setError('Site URL must start with https:// (or leave blank).');
        setSaving(false);
        return;
      }

      const payload = {
        appName: (platform.appName || 'HAXCHAT').trim().slice(0, 60),
        companyName: (platform.companyName || 'HackifyPro').trim().slice(0, 60),
        tagline: (platform.tagline || '').trim().slice(0, 140),
        alertSenderName: (platform.alertSenderName || 'HackifyPro Alert').trim().slice(0, 80),
        siteUrl: cleanSiteUrl,
        maintenanceMode: Boolean(platform.maintenanceMode),
        maintenanceMessage: (platform.maintenanceMessage || '').trim().slice(0, 400),
        registrationsOpen: platform.registrationsOpen !== false,
        requireEmailVerification: platform.requireEmailVerification !== false,
        supportEmail: (platform.supportEmail || 'hackifypro@gmail.com').trim().slice(0, 254),
      };

      await setDoc(doc(db, 'appConfig', 'platform'), {
        ...payload,
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });

      // Mirror non-secret branding & platform config to Supabase `app_config`
      void mirrorRecordToSupabase('app_config', {
        id: 'platform',
        payload,
        updated_by: user.uid,
        updated_at: new Date().toISOString(),
      });

      await logAdminAudit(
        'platform_config_updated',
        'platform',
        'platform',
        `Updated centralized branding & platform config (${payload.appName})`,
      );
      setNotice('Centralized application & branding configuration saved to database.');
      showToast('Branding & platform settings saved.', 'success');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveSmtp = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSmtpSaving(true);
    setNotice(null);
    setError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/smtp-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          host: smtpHost.trim(),
          port: Number(smtpPort),
          user: smtpUser.trim(),
          pass: smtpPass, // never trimmed beyond whitespace strip on server
          from: smtpFrom.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || `Failed to save SMTP configuration (HTTP ${res.status}).`);
        return;
      }

      // Store non-secret metadata ONLY in admin-only Firestore doc `appConfig/smtpMeta`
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

      setSmtpPass(''); // Clear password from browser memory immediately
      await logAdminAudit(
        'smtp_config_updated',
        'email',
        'smtp',
        `Updated encrypted SMTP settings (${smtpHost.trim()}:${smtpPort})`,
      );
      setNotice('SMTP settings encrypted (AES-256-GCM) and saved securely in database.');
      showToast('Encrypted SMTP config saved.', 'success');
      await loadServerSmtpState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save SMTP settings.');
    } finally {
      setSmtpSaving(false);
    }
  };

  const handleTestSmtp = async () => {
    if (!user) return;
    setSmtpTesting(true);
    setNotice(null);
    setError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/smtp-config', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ action: 'test', toEmail: testEmailTo.trim() || user.email }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Could not send test email.');
        return;
      }
      if (data.sent) {
        setNotice(`Test email sent successfully to ${data.toEmail} via ${data.smtpHost}.`);
        showToast('Test email delivered!', 'success');
      } else {
        setError(data.errorMessage || 'Test email could not be delivered.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Test email request failed.');
    } finally {
      setSmtpTesting(false);
    }
  };

  const handleClearSmtp = async () => {
    if (!user) return;
    setSmtpClearing(true);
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
        setError(data.error || 'Could not clear saved SMTP config.');
        return;
      }
      setSmtpPass('');
      await logAdminAudit('smtp_config_cleared', 'email', 'smtp', 'Cleared encrypted database SMTP config');
      setNotice('Saved database SMTP config cleared. Server will fall back to environment variables if set.');
      showToast('Database SMTP config cleared.', 'success');
      await loadServerSmtpState();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to clear SMTP config.');
    } finally {
      setSmtpClearing(false);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    const pErr = validatePassword(newPass);
    if (pErr) return setError(pErr);
    try {
      await changePassword(curPass, newPass);
      await logAdminAudit('admin_password_changed', 'admin', user?.uid || 'self', 'Administrator changed account password');
      setCurPass('');
      setNewPass('');
      setNotice('Administrator password updated.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Password update failed.');
    }
  };

  const sourceBadge =
    smtpStatus?.source === 'database'
      ? { label: 'Active: Encrypted Database', cls: 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]' }
      : smtpStatus?.source === 'env'
        ? { label: 'Active: Hosting Env Vars', cls: 'border-sky-500/40 bg-sky-500/12 text-sky-300' }
        : { label: 'Not Configured', cls: 'border-amber-500/40 bg-amber-500/12 text-amber-300' };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight">Admin Settings &amp; Configuration</h1>
        <p className="text-sm text-[var(--text-muted)]">
          Manage centralized application branding, encrypted SMTP email credentials, server readiness, and admin security.
        </p>
      </div>

      {notice && (
        <p role="status" className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-4 py-2.5 text-sm text-[var(--accent)]">
          {notice}
        </p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-2.5 text-sm text-[var(--danger)]">
          {error}
        </p>
      )}

      {/* Encrypted SMTP Email Configuration */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <Mail className="h-5 w-5 text-[var(--accent)]" />
            <div>
              <h2 className="font-display text-base font-bold">SMTP Email Configuration (Encrypted in Database)</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Passwords are encrypted with AES-256-GCM on the server and locked behind zero-client-access database rules.
              </p>
            </div>
          </div>
          <span className={`inline-flex items-center gap-1.5 self-start rounded-lg border px-2.5 py-1 text-xs font-semibold sm:self-auto ${sourceBadge.cls}`}>
            <ShieldCheck className="h-3.5 w-3.5" />
            {sourceBadge.label}
          </span>
        </div>

        {smtpStatus && (!smtpStatus.dbStorageReady || !smtpStatus.encryptionReady) && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-[var(--text)]">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
            <div className="space-y-1">
              <p className="font-semibold text-amber-300">Encrypted DB storage needs setup before saving</p>
              <p className="text-[var(--text-muted)]">
                Run the latest <span className="font-mono text-[var(--text)]">supabase/schema.sql</span> (includes{' '}
                <span className="font-mono text-[var(--text)]">server_secrets</span>) and set{' '}
                <span className="font-mono text-[var(--text)]">SUPABASE_URL</span>,{' '}
                <span className="font-mono text-[var(--text)]">SUPABASE_SECRET_KEY</span>, and{' '}
                <span className="font-mono text-[var(--text)]">CONFIG_ENCRYPTION_KEY</span> in Vercel.
                You can also set <span className="font-mono text-[var(--text)]">SMTP_HOST</span>,{' '}
                <span className="font-mono text-[var(--text)]">SMTP_PORT</span>,{' '}
                <span className="font-mono text-[var(--text)]">SMTP_USER</span>,{' '}
                <span className="font-mono text-[var(--text)]">SMTP_PASS</span>, and{' '}
                <span className="font-mono text-[var(--text)]">SMTP_FROM</span> in Vercel directly.
              </p>
            </div>
          </div>
        )}

        <form onSubmit={handleSaveSmtp} className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <div>
              <label htmlFor="smtp-host" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                SMTP Host
              </label>
              <input
                id="smtp-host"
                type="text"
                required
                value={smtpHost}
                onChange={(e) => setSmtpHost(e.target.value)}
                placeholder="smtp.gmail.com"
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            </div>

            <div>
              <label htmlFor="smtp-port" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                SMTP Port
              </label>
              <select
                id="smtp-port"
                value={smtpPort}
                onChange={(e) => setSmtpPort(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              >
                <option value="465">465 (SSL / Recommended for Gmail)</option>
                <option value="587">587 (STARTTLS)</option>
                <option value="2525">2525 (Alternative TLS)</option>
                <option value="25">25 (Standard)</option>
              </select>
            </div>

            <div>
              <label htmlFor="smtp-user" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                SMTP Username / Email
              </label>
              <input
                id="smtp-user"
                type="email"
                required
                value={smtpUser}
                onChange={(e) => setSmtpUser(e.target.value)}
                placeholder="hackifypro@gmail.com"
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="smtp-from" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Sender Display &amp; Email (SMTP_FROM)
              </label>
              <input
                id="smtp-from"
                type="text"
                required
                value={smtpFrom}
                onChange={(e) => setSmtpFrom(e.target.value)}
                placeholder='"HackifyPro Alert" <hackifypro@gmail.com>'
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            </div>

            <div>
              <label htmlFor="smtp-pass" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                App Password {smtpStatus?.hasPassword ? '(leave blank to keep current)' : ''}
              </label>
              <div className="relative">
                <input
                  id="smtp-pass"
                  type={showPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={smtpPass}
                  onChange={(e) => setSmtpPass(e.target.value)}
                  placeholder={smtpStatus?.hasPassword ? '•••••••••••• (Saved)' : '16-character Gmail App Password'}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-3.5 pr-10 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'Hide password' : 'Show password'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="submit"
              disabled={smtpSaving}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {smtpSaving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save Encrypted SMTP
            </button>

            <div className="flex flex-1 flex-wrap items-center gap-2 sm:flex-none">
              <input
                type="email"
                aria-label="Test email recipient"
                value={testEmailTo}
                onChange={(e) => setTestEmailTo(e.target.value)}
                placeholder="Test email recipient"
                className="min-h-[42px] w-56 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
              />
              <button
                type="button"
                disabled={smtpTesting || !smtpStatus?.configured}
                onClick={() => void handleTestSmtp()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)] disabled:opacity-50"
              >
                {smtpTesting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5 text-[var(--accent)]" />}
                Send Test
              </button>
            </div>

            {smtpStatus?.source === 'database' && (
              <button
                type="button"
                disabled={smtpClearing}
                onClick={() => void handleClearSmtp()}
                className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--danger)]/40 px-3.5 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)] disabled:opacity-50"
              >
                {smtpClearing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
                Clear DB Config
              </button>
            )}
          </div>

          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            Security note: Saved App Passwords are never sent back to the browser or stored in readable client collections.
            If an App Password was ever shared in chat or screenshots, revoke it in Google Account → App Passwords and save a new one here.
          </p>
        </form>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Centralized Application & Branding Config */}
        <form onSubmit={handleSavePlatform} className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div>
            <h2 className="font-display text-base font-bold">Centralized Application &amp; Branding</h2>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Saved in Firestore &amp; mirrored to Supabase. Admin-only write access enforced by security rules.
            </p>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="brand-app" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">App Name</label>
              <input
                id="brand-app"
                type="text"
                maxLength={60}
                value={platform.appName || ''}
                onChange={(e) => setPlatform({ ...platform, appName: e.target.value })}
                placeholder="HAXCHAT"
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="brand-company" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Company / Brand</label>
              <input
                id="brand-company"
                type="text"
                maxLength={60}
                value={platform.companyName || ''}
                onChange={(e) => setPlatform({ ...platform, companyName: e.target.value })}
                placeholder="HackifyPro"
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="brand-tagline" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Tagline</label>
            <input
              id="brand-tagline"
              type="text"
              maxLength={140}
              value={platform.tagline || ''}
              onChange={(e) => setPlatform({ ...platform, tagline: e.target.value })}
              placeholder="Connect Freely. Communicate Securely."
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="brand-alert" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Alert Sender Name</label>
              <input
                id="brand-alert"
                type="text"
                maxLength={80}
                value={platform.alertSenderName || ''}
                onChange={(e) => setPlatform({ ...platform, alertSenderName: e.target.value })}
                placeholder="HackifyPro Alert"
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="plat-support" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Support Email</label>
              <input
                id="plat-support"
                type="email"
                maxLength={254}
                value={platform.supportEmail || ''}
                onChange={(e) => setPlatform({ ...platform, supportEmail: e.target.value })}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            </div>
          </div>

          <div>
            <label htmlFor="brand-site" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Primary HTTPS Site URL</label>
            <input
              id="brand-site"
              type="url"
              maxLength={200}
              value={platform.siteUrl || ''}
              onChange={(e) => setPlatform({ ...platform, siteUrl: e.target.value })}
              placeholder="https://haxchat.nileshbarela.site"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
            />
          </div>

          <hr className="border-[var(--border-subtle)]" />

          <label className="flex items-center justify-between text-sm">
            <span>Maintenance Mode</span>
            <input
              type="checkbox"
              checked={platform.maintenanceMode}
              onChange={(e) => setPlatform({ ...platform, maintenanceMode: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
          <div>
            <label htmlFor="plat-msg" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Maintenance Notice</label>
            <input
              id="plat-msg"
              type="text"
              maxLength={400}
              value={platform.maintenanceMessage || ''}
              onChange={(e) => setPlatform({ ...platform, maintenanceMessage: e.target.value })}
              placeholder="Optional message shown during maintenance"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
            />
          </div>
          <label className="flex items-center justify-between text-sm">
            <span>Registrations Open</span>
            <input
              type="checkbox"
              checked={platform.registrationsOpen !== false}
              onChange={(e) => setPlatform({ ...platform, registrationsOpen: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>
          <label className="flex items-center justify-between text-sm">
            <span>Require Email Verification</span>
            <input
              type="checkbox"
              checked={platform.requireEmailVerification !== false}
              onChange={(e) => setPlatform({ ...platform, requireEmailVerification: e.target.checked })}
              className="h-4 w-4 accent-[var(--accent)]"
            />
          </label>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            Save Branding &amp; Platform Controls
          </button>
        </form>

        {/* Server Environment Checklist */}
        <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="font-display text-base font-bold">Server Environment &amp; Readiness</h2>
          <p className="text-xs text-[var(--text-muted)]">
            Boolean readiness only — secret values are never transmitted or rendered in the browser.
          </p>
          {smtpError && <p className="text-xs text-[var(--danger)]">{smtpError}</p>}
          {smtpChecklist ? (
            <ul className="space-y-2">
              {Object.entries(smtpChecklist.checks).map(([key, present]) => (
                <li key={key} className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3.5 py-2.5 text-xs">
                  <span className="font-mono-tabular font-medium text-[var(--text)]">{key}</span>
                  {present ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent)]">
                      <CheckCircle2 className="h-3.5 w-3.5" /> Set
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-semibold text-[var(--danger)]">
                      <XCircle className="h-3.5 w-3.5" /> Missing
                    </span>
                  )}
                </li>
              ))}
              <li className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3.5 py-2.5 text-xs">
                <span className="font-mono-tabular font-medium text-[var(--text)]">ENCRYPTED_DB_STORAGE</span>
                {smtpStatus?.dbStorageReady ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent)]">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Ready
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" /> Pending
                  </span>
                )}
              </li>
              <li className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3.5 py-2.5 text-xs">
                <span className="font-mono-tabular font-medium text-[var(--text)]">CONFIG_ENCRYPTION_KEY</span>
                {smtpStatus?.encryptionReady ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-[var(--accent)]">
                    <CheckCircle2 className="h-3.5 w-3.5" /> Active
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-400">
                    <AlertTriangle className="h-3.5 w-3.5" /> Set in Env
                  </span>
                )}
              </li>
            </ul>
          ) : (
            !smtpError && <p className="text-xs text-[var(--text-muted)]">Checking server environment…</p>
          )}
        </section>
      </div>

      {/* Admin Credential Security */}
      {hasPasswordProvider && (
        <form onSubmit={handleChangePassword} className="max-w-xl space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex items-center gap-2">
            <Lock className="h-4 w-4 text-[var(--accent)]" />
            <h2 className="font-display text-base font-bold">Change Administrator Password</h2>
          </div>
          <p className="text-xs text-[var(--text-muted)]">Requires reauthentication with your current password.</p>
          <input
            type="password"
            value={curPass}
            onChange={(e) => setCurPass(e.target.value)}
            placeholder="Current password"
            required
            className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
          />
          <input
            type="password"
            value={newPass}
            onChange={(e) => setNewPass(e.target.value)}
            placeholder="New strong password (8+ chars, letters & numbers)"
            required
            className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
          />
          <button type="submit" className="min-h-[42px] rounded-xl border border-[var(--border)] px-5 text-sm font-semibold hover:bg-[var(--surface-2)]">
            Update Password
          </button>
        </form>
      )}
    </div>
  );
}
