import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { ExternalLink, Save } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import { DEFAULT_PWA_CONFIG, type PwaConfig } from '../../lib/types';

export function AdminPwaPage() {
  const { user, logAdminAudit } = useAuth();
  const [form, setForm] = useState<PwaConfig>(DEFAULT_PWA_CONFIG);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getDoc(doc(db, 'appConfig', 'pwa'))
      .then((snap) => {
        if (snap.exists()) {
          setForm({ ...DEFAULT_PWA_CONFIG, ...(snap.data() as Partial<PwaConfig>) });
        }
      })
      .catch(() => {})
      .finally(() => setLoading(false));
  }, []);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      const payload = {
        appName: form.appName.trim().slice(0, 60) || 'HAXCHAT',
        version: form.version.trim().slice(0, 24) || '1.1.0',
        description: form.description.trim().slice(0, 400),
        releaseNotes: (form.releaseNotes || '').trim().slice(0, 1500),
        maintenanceBanner: (form.maintenanceBanner || '').trim().slice(0, 400),
        androidInstructions: (form.androidInstructions || '').trim().slice(0, 1200),
        iosInstructions: (form.iosInstructions || '').trim().slice(0, 1200),
        desktopInstructions: (form.desktopInstructions || '').trim().slice(0, 1200),
        troubleshootingNotes: (form.troubleshootingNotes || '').trim().slice(0, 1200),
        installEnabled: Boolean(form.installEnabled),
        updatedBy: user.uid,
        updatedAt: serverTimestamp(),
      };
      await setDoc(doc(db, 'appConfig', 'pwa'), payload);
      await logAdminAudit('pwa_config_updated', 'pwa', 'pwa', `Updated PWA Installation Center to v${payload.version}`);
      setMessage(`PWA Installation Center updated to v${payload.version}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save PWA settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">PWA Installation Center</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Changes sync live to <code className="font-mono-tabular">/haxchatinstall</code> (standalone direct download page).
          </p>
        </div>
        <Link
          to="/haxchatinstall"
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
        >
          Preview Download Page
          <ExternalLink className="h-3.5 w-3.5" />
        </Link>
      </div>

      {message && <p role="status" className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-4 py-2.5 text-sm text-[var(--accent)]">{message}</p>}
      {error && <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-2.5 text-sm text-[var(--danger)]">{error}</p>}

      <form onSubmit={handleSave} className="space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        {loading && <p className="text-xs text-[var(--text-muted)]">Loading current configuration…</p>}

        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="pwa-name" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">App Name</label>
            <input
              id="pwa-name"
              type="text"
              required
              maxLength={60}
              value={form.appName}
              onChange={(e) => setForm({ ...form, appName: e.target.value })}
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
            />
          </div>
          <div>
            <label htmlFor="pwa-version" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Version Label</label>
            <input
              id="pwa-version"
              type="text"
              required
              maxLength={24}
              value={form.version}
              onChange={(e) => setForm({ ...form, version: e.target.value })}
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 font-mono-tabular text-sm"
            />
          </div>
        </div>

        <div>
          <label htmlFor="pwa-desc" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Description</label>
          <textarea
            id="pwa-desc"
            rows={2}
            required
            maxLength={400}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
          />
        </div>

        <div>
          <label htmlFor="pwa-banner" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
            Maintenance / Update Banner (optional)
          </label>
          <input
            id="pwa-banner"
            type="text"
            maxLength={400}
            value={form.maintenanceBanner || ''}
            onChange={(e) => setForm({ ...form, maintenanceBanner: e.target.value })}
            placeholder="Leave empty when no notice is needed"
            className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
          />
        </div>

        <div>
          <label htmlFor="pwa-notes" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Release Notes</label>
          <textarea
            id="pwa-notes"
            rows={4}
            maxLength={1500}
            value={form.releaseNotes || ''}
            onChange={(e) => setForm({ ...form, releaseNotes: e.target.value })}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
          />
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <label htmlFor="pwa-android" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Android Guide</label>
            <textarea
              id="pwa-android"
              rows={5}
              maxLength={1200}
              value={form.androidInstructions || ''}
              onChange={(e) => setForm({ ...form, androidInstructions: e.target.value })}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs"
            />
          </div>
          <div>
            <label htmlFor="pwa-ios" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">iPhone / iPad Guide</label>
            <textarea
              id="pwa-ios"
              rows={5}
              maxLength={1200}
              value={form.iosInstructions || ''}
              onChange={(e) => setForm({ ...form, iosInstructions: e.target.value })}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs"
            />
          </div>
          <div>
            <label htmlFor="pwa-desktop" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Desktop Guide</label>
            <textarea
              id="pwa-desktop"
              rows={5}
              maxLength={1200}
              value={form.desktopInstructions || ''}
              onChange={(e) => setForm({ ...form, desktopInstructions: e.target.value })}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs"
            />
          </div>
        </div>

        <div>
          <label htmlFor="pwa-trouble" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Troubleshooting Notes</label>
          <textarea
            id="pwa-trouble"
            rows={3}
            maxLength={1200}
            value={form.troubleshootingNotes || ''}
            onChange={(e) => setForm({ ...form, troubleshootingNotes: e.target.value })}
            className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs"
          />
        </div>

        <label className="flex items-center gap-3 text-sm">
          <input
            type="checkbox"
            checked={form.installEnabled !== false}
            onChange={(e) => setForm({ ...form, installEnabled: e.target.checked })}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          <span>Enable Install App button on the Installation Center</span>
        </label>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? 'Publishing…' : 'Publish PWA Settings'}
        </button>
      </form>
    </div>
  );
}
