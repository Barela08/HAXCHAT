import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import {
  AlertTriangle,
  CheckCircle2,
  Lock,
  Save,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { SmtpConfigForm, type SmtpConfigStatus } from '../../components/admin/SmtpConfigForm';
import { GeminiAiStatusCard } from '../../components/admin/GeminiAiStatusCard';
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

export function AdminSettingsPage() {
  const { user, changePassword, logAdminAudit } = useAuth();
  const { showToast } = useToast();

  const [platform, setPlatform] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [smtpChecklist, setSmtpChecklist] = useState<SmtpChecklistResponse | null>(null);
  const [smtpStatus, setSmtpStatus] = useState<SmtpConfigStatus | null>(null);
  const [smtpError, setSmtpError] = useState<string | null>(null);

  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hasPasswordProvider = Boolean(user?.providerData.some((p) => p.providerId === 'password'));

  const loadSmtpChecklist = useCallback(async () => {
    if (!user) return;
    setSmtpError(null);
    try {
      const token = await user.getIdToken();
      const checkRes = await fetch('/api/admin/smtp-status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const contentType = checkRes.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        setSmtpError('Admin status API is not live on this host yet. Restart the server or redeploy.');
        return;
      }
      if (checkRes.ok) {
        const data = (await checkRes.json()) as SmtpChecklistResponse;
        setSmtpChecklist(data);
      } else if (checkRes.status === 404) {
        setSmtpError('SMTP API routes are not deployed on this host yet. Redeploy the latest build to Vercel.');
      } else {
        const errData = (await checkRes.json().catch(() => ({}))) as { error?: string };
        setSmtpError(errData.error || `Unable to verify server environment (HTTP ${checkRes.status}).`);
      }
    } catch (err) {
      setSmtpError(err instanceof Error ? err.message : 'Unable to reach SMTP settings API.');
    }
  }, [user]);

  const handleSmtpStatusChange = useCallback(
    (cfg: SmtpConfigStatus | null) => {
      setSmtpStatus(cfg);
      void loadSmtpChecklist();
    },
    [loadSmtpChecklist],
  );

  useEffect(() => {
    getDoc(doc(db, 'appConfig', 'platform'))
      .then((snap) => {
        if (snap.exists()) {
          setPlatform({ ...DEFAULT_PLATFORM_CONFIG, ...(snap.data() as Partial<PlatformConfig>) });
        }
      })
      .catch(() => {});

    void loadSmtpChecklist();
  }, [loadSmtpChecklist]);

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

      {/* Read-only Gemini AI Support Status & Live Test */}
      <GeminiAiStatusCard showSupportLink />

      {/* Full Reusable SMTP Configuration Form */}
      <SmtpConfigForm onStatusChange={handleSmtpStatusChange} />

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
