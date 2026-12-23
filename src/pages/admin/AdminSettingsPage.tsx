import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { CheckCircle2, Lock, Save, XCircle } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import { DEFAULT_PLATFORM_CONFIG, type PlatformConfig } from '../../lib/types';
import { validatePassword } from '../../lib/validation';

interface SmtpChecklistResponse {
  configured: boolean;
  checks: Record<string, boolean>;
  storageMode: string;
  adminBootstrapEmail: string;
  firebaseProjectId: string;
}

export function AdminSettingsPage() {
  const { user, changePassword, logAdminAudit } = useAuth();
  const [platform, setPlatform] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [smtpChecklist, setSmtpChecklist] = useState<SmtpChecklistResponse | null>(null);
  const [smtpError, setSmtpError] = useState<string | null>(null);
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hasPasswordProvider = Boolean(user?.providerData.some((p) => p.providerId === 'password'));

  useEffect(() => {
    getDoc(doc(db, 'appConfig', 'platform'))
      .then((snap) => {
        if (snap.exists()) {
          setPlatform({ ...DEFAULT_PLATFORM_CONFIG, ...(snap.data() as Partial<PlatformConfig>) });
        }
      })
      .catch(() => {});

    if (user) {
      user
        .getIdToken()
        .then((token) =>
          fetch('/api/admin/smtp-status', {
            headers: { Authorization: `Bearer ${token}` },
          }),
        )
        .then(async (res) => {
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error || 'Could not retrieve server checklist.');
          }
          return (await res.json()) as SmtpChecklistResponse;
        })
        .then(setSmtpChecklist)
        .catch((err) => setSmtpError(err instanceof Error ? err.message : 'Unavailable'));
    }
  }, [user]);

  const handleSavePlatform = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setNotice(null);
    setError(null);
    try {
      await setDoc(doc(db, 'appConfig', 'platform'), {
        maintenanceMode: Boolean(platform.maintenanceMode),
        maintenanceMessage: (platform.maintenanceMessage || '').trim().slice(0, 400),
        registrationsOpen: platform.registrationsOpen !== false,
        requireEmailVerification: platform.requireEmailVerification !== false,
        supportEmail: (platform.supportEmail || 'support@nileshbarela.site').trim().slice(0, 254),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await logAdminAudit('platform_config_updated', 'platform', 'platform', 'Updated platform maintenance/access toggles');
      setNotice('Platform settings saved.');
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
        <h1 className="font-display text-2xl font-bold tracking-tight">Admin Settings &amp; Environment</h1>
        <p className="text-sm text-[var(--text-muted)]">Manage platform toggles, server secret readiness, and your admin credentials.</p>
      </div>

      {notice && <p role="status" className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-4 py-2.5 text-sm text-[var(--accent)]">{notice}</p>}
      {error && <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-2.5 text-sm text-[var(--danger)]">{error}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        {/* Platform Config */}
        <form onSubmit={handleSavePlatform} className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="font-display text-base font-bold">Platform Controls</h2>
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
          <button
            type="submit"
            disabled={saving}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            Save Platform Controls
          </button>
        </form>

        {/* Server Environment Checklist */}
        <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="font-display text-base font-bold">Server Environment Checklist</h2>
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
