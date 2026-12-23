import { collection, deleteDoc, doc, getDocs } from 'firebase/firestore';
import { Globe, Lock, RefreshCw, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import type { Community } from '../../lib/types';

export function AdminCommunitiesPage() {
  const { logAdminAudit } = useAuth();
  const [communities, setCommunities] = useState<Community[]>([]);
  const [loading, setLoading] = useState(true);
  const [target, setTarget] = useState<Community | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadCommunities = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const snap = await getDocs(collection(db, 'communities'));
      const list = snap.docs
        .map((d) => d.data() as Community)
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      setCommunities(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load communities.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadCommunities();
  }, [loadCommunities]);

  const handleDelete = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await deleteDoc(doc(db, 'communities', target.communityId));
      await logAdminAudit(
        'community_deleted',
        'community',
        target.communityId,
        `Removed community "${target.name}" during moderation`,
      );
      setNotice(`Deleted community "${target.name}".`);
      setTarget(null);
      await loadCommunities();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete community.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Community Moderation</h1>
          <p className="text-sm text-[var(--text-muted)]">Inspect public and private communities and remove abusive spaces.</p>
        </div>
        <button
          type="button"
          onClick={() => void loadCommunities()}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {notice && <p role="status" className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-4 py-2.5 text-sm text-[var(--accent)]">{notice}</p>}
      {error && <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-2.5 text-sm text-[var(--danger)]">{error}</p>}

      <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-2)] text-xs uppercase tracking-wider text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3 font-semibold">Community</th>
              <th className="px-4 py-3 font-semibold">Visibility</th>
              <th className="px-4 py-3 font-semibold">Members</th>
              <th className="px-4 py-3 font-semibold">Invite Code</th>
              <th className="px-4 py-3 text-right font-semibold">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {communities.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">
                  {loading ? 'Loading communities…' : 'No communities have been created yet.'}
                </td>
              </tr>
            ) : (
              communities.map((c) => (
                <tr key={c.communityId} className="hover:bg-[var(--surface-2)]/50">
                  <td className="px-4 py-3">
                    <p className="font-semibold text-[var(--text)]">{c.name}</p>
                    <p className="max-w-xs truncate text-xs text-[var(--text-muted)]">{c.description || 'No description'}</p>
                  </td>
                  <td className="px-4 py-3">
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[var(--text-muted)]">
                      {c.isPublic ? <Globe className="h-3.5 w-3.5 text-[var(--accent)]" /> : <Lock className="h-3.5 w-3.5" />}
                      {c.isPublic ? 'Public' : 'Private'}
                    </span>
                  </td>
                  <td className="px-4 py-3 font-mono-tabular text-xs">{c.memberCount}</td>
                  <td className="px-4 py-3 font-mono-tabular text-xs text-[var(--text-muted)]">{c.inviteCode}</td>
                  <td className="px-4 py-3 text-right">
                    <button
                      type="button"
                      onClick={() => setTarget(c)}
                      className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--danger)]/40 px-2.5 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {target && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-6">
            <h2 className="font-display text-lg font-bold text-[var(--danger)]">Remove Community</h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Permanently delete the community header <strong className="text-[var(--text)]">&quot;{target.name}&quot;</strong>? This action is recorded in the audit log.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setTarget(null)} disabled={busy} className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-sm font-medium">
                Cancel
              </button>
              <button type="button" onClick={() => void handleDelete()} disabled={busy} className="min-h-[40px] rounded-xl bg-[var(--danger)] px-4 text-sm font-semibold text-white disabled:opacity-50">
                {busy ? 'Removing…' : 'Confirm Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
