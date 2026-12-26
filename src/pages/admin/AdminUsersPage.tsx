import { collection, deleteDoc, doc, getDocs, serverTimestamp, updateDoc } from 'firebase/firestore';
import { CheckCircle2, Clock, RefreshCw, RotateCcw, Search, ShieldAlert, Trash2, UserCheck, UserX } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import type { AccountStatus, UserPublicProfile } from '../../lib/types';
import { toDateSafe, toMillisSafe } from '../../lib/validation';

const PAGE_SIZE = 12;

function isPendingDeletion(u: UserPublicProfile): boolean {
  return u.deletionStatus === 'pending' && Boolean(u.deletionScheduledFor);
}

function formatDeletionCountdown(u: UserPublicProfile, nowMs: number): string {
  const targetMs = toMillisSafe(u.deletionScheduledFor);
  if (!targetMs) return 'Pending';
  const diff = targetMs - nowMs;
  if (diff <= 0) return 'Due now';
  const totalMinutes = Math.floor(diff / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${hours}h ${minutes}m left`;
}

export function AdminUsersPage() {
  const { user, logAdminAudit } = useAuth();
  const [users, setUsers] = useState<UserPublicProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [queryText, setQueryText] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending_deletion' | AccountStatus>('all');
  const [page, setPage] = useState(1);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [pendingAction, setPendingAction] = useState<{
    user: UserPublicProfile;
    nextStatus?: AccountStatus;
    nextVerified?: boolean;
    cancelDeletion?: boolean;
    deleteAccount?: boolean;
    label: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError(null);
    const fetchList = async () => {
      const snap = await getDocs(collection(db, 'users'));
      return snap.docs
        .map((d) => d.data() as UserPublicProfile)
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    };

    try {
      setUsers(await fetchList());
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (code === 'permission-denied' && user) {
        try {
          await user.getIdToken(true);
          setUsers(await fetchList());
          return;
        } catch {
          setError(
            'Admin list access denied by live Firestore rules. Publish the latest firestore.rules in Firebase Console (database ai-studio-c4230425-3c8e-43a3-bf07-1a9a984fdd4b) so hackifypro@gmail.com has admin list access, then tap Refresh.',
          );
          return;
        }
      }
      setError(err instanceof Error ? err.message : 'Unable to fetch users.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadUsers();
  }, [loadUsers]);

  useEffect(() => {
    const t = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(t);
  }, []);

  const pendingDeletionCount = useMemo(
    () => users.filter(isPendingDeletion).length,
    [users],
  );

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return users.filter((u) => {
      if (statusFilter === 'pending_deletion') {
        if (!isPendingDeletion(u)) return false;
      } else if (statusFilter !== 'all' && u.accountStatus !== statusFilter) {
        return false;
      }
      if (!q) return true;
      return (
        u.displayName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        u.uid.toLowerCase().includes(q)
      );
    });
  }, [users, queryText, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  const confirmAction = async () => {
    if (!pendingAction) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (pendingAction.deleteAccount) {
        const target = pendingAction.user;
        if (target.uid === user?.uid) {
          setError('You cannot delete your own signed-in admin account from here.');
          return;
        }
        await deleteDoc(doc(db, 'users', target.uid));
        if (target.usernameLowercase) {
          await deleteDoc(doc(db, 'usernames', target.usernameLowercase)).catch(() => {});
        }
        await logAdminAudit(
          'user_deleted',
          'user',
          target.uid,
          `Deleted HAXCHAT account profile and username @${target.username}`,
        );
        setNotice(`Deleted account @${target.username} from User Management.`);
        setPendingAction(null);
        await loadUsers();
        return;
      }

      const updates: Record<string, unknown> = { updatedAt: serverTimestamp() };
      if (pendingAction.nextStatus) updates.accountStatus = pendingAction.nextStatus;
      if (typeof pendingAction.nextVerified === 'boolean') updates.adminVerified = pendingAction.nextVerified;
      if (pendingAction.cancelDeletion) {
        updates.deletionStatus = null;
        updates.deletionRequestedAt = null;
        updates.deletionScheduledFor = null;
      }

      await updateDoc(doc(db, 'users', pendingAction.user.uid), updates);
      await logAdminAudit(
        pendingAction.cancelDeletion
          ? 'user_deletion_cancelled'
          : pendingAction.nextStatus
            ? `user_status_${pendingAction.nextStatus}`
            : `user_verify_${String(pendingAction.nextVerified)}`,
        'user',
        pendingAction.user.uid,
        `${pendingAction.label} for @${pendingAction.user.username}`,
      );
      setNotice(`Updated @${pendingAction.user.username}: ${pendingAction.label}.`);
      setPendingAction(null);
      await loadUsers();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">User Management</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Manage account status and verification badges. Private user emails stay strictly isolated.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadUsers()}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {notice && <p role="status" className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-4 py-2.5 text-sm text-[var(--accent)]">{notice}</p>}
      {error && <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-2.5 text-sm text-[var(--danger)]">{error}</p>}

      {pendingDeletionCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-300">
          <span className="inline-flex items-center gap-2 font-medium">
            <Clock className="h-4 w-4 shrink-0" aria-hidden="true" />
            {pendingDeletionCount} account{pendingDeletionCount > 1 ? 's' : ''} scheduled for 24-hour deletion
          </span>
          <button
            type="button"
            onClick={() => { setStatusFilter('pending_deletion'); setPage(1); }}
            className="min-h-[34px] rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 text-xs font-semibold hover:bg-amber-500/25"
          >
            View Requests
          </button>
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
          <input
            type="search"
            value={queryText}
            onChange={(e) => { setQueryText(e.target.value); setPage(1); }}
            placeholder="Search by display name, @username, or UID…"
            className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-10 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
          />
        </div>
        <select
          aria-label="Filter users by status"
          value={statusFilter}
          onChange={(e) => { setStatusFilter(e.target.value as 'all' | 'pending_deletion' | AccountStatus); setPage(1); }}
          className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm"
        >
          <option value="all">All statuses</option>
          <option value="pending_deletion">Pending Deletion ({pendingDeletionCount})</option>
          <option value="active">Active</option>
          <option value="suspended">Suspended</option>
          <option value="banned">Banned</option>
          <option value="disabled">Disabled</option>
        </select>
      </div>

      <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[680px] text-left text-sm">
          <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-2)] text-xs uppercase tracking-wider text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3 font-semibold">User</th>
              <th className="px-4 py-3 font-semibold">Status</th>
              <th className="px-4 py-3 font-semibold">Verified</th>
              <th className="px-4 py-3 font-semibold">Joined</th>
              <th className="px-4 py-3 text-right font-semibold">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {paged.length === 0 ? (
              <tr>
                <td colSpan={5} className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">
                  {loading ? 'Loading users…' : 'No matching users found.'}
                </td>
              </tr>
            ) : (
              paged.map((u) => (
                <tr key={u.uid} className="hover:bg-[var(--surface-2)]/50">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={u.displayName} photoURL={u.photoURL} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate font-semibold text-[var(--text)]">{u.displayName}</p>
                        <p className="truncate text-xs text-[var(--text-muted)]">@{u.username}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-col items-start gap-1">
                      <span
                        className={`inline-block rounded-lg px-2.5 py-1 text-xs font-semibold capitalize ${
                          u.accountStatus === 'active'
                            ? 'bg-[var(--accent)]/12 text-[var(--accent)]'
                            : 'bg-[var(--danger-bg)] text-[var(--danger)]'
                        }`}
                      >
                        {u.accountStatus}
                      </span>
                      {isPendingDeletion(u) && (
                        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-500/12 px-2 py-0.5 text-[11px] font-semibold text-amber-400">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          Deleting · {formatDeletionCountdown(u, nowMs)}
                        </span>
                      )}
                    </div>
                  </td>
                  <td className="px-4 py-3">
                    {u.adminVerified ? (
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--accent-2)]">
                        <CheckCircle2 className="h-3.5 w-3.5" /> Verified
                      </span>
                    ) : (
                      <span className="text-xs text-[var(--text-muted)]">Standard</span>
                    )}
                  </td>
                  <td className="px-4 py-3 font-mono-tabular text-xs text-[var(--text-muted)]">
                    {toDateSafe(u.createdAt)?.toLocaleDateString() || '—'}
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex flex-wrap justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setPendingAction({
                            user: u,
                            nextVerified: !u.adminVerified,
                            label: u.adminVerified ? 'Remove verified badge' : 'Mark admin-verified',
                          })
                        }
                        className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--border)] px-2.5 text-xs font-medium hover:bg-[var(--surface-2)]"
                      >
                        <UserCheck className="h-3.5 w-3.5" />
                        {u.adminVerified ? 'Unverify' : 'Verify'}
                      </button>
                      {isPendingDeletion(u) && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAction({
                              user: u,
                              cancelDeletion: true,
                              label: 'Stop scheduled deletion',
                            })
                          }
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/12 px-2.5 text-xs font-semibold text-amber-300 hover:bg-amber-500/20"
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          Stop Deletion
                        </button>
                      )}
                      {u.accountStatus === 'active' ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingAction({ user: u, nextStatus: 'suspended', label: 'Suspend account' })
                            }
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-500/40 px-2.5 text-xs font-medium text-amber-400 hover:bg-amber-500/10"
                          >
                            <ShieldAlert className="h-3.5 w-3.5" />
                            Suspend
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setPendingAction({ user: u, nextStatus: 'banned', label: 'Ban account' })
                            }
                            className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--danger)]/40 px-2.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                          >
                            <UserX className="h-3.5 w-3.5" />
                            Ban
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAction({ user: u, nextStatus: 'active', label: 'Restore active status' })
                          }
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--accent)]/40 px-2.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent)]/10"
                        >
                          Restore
                        </button>
                      )}
                      {u.uid !== user?.uid && (
                        <button
                          type="button"
                          onClick={() =>
                            setPendingAction({
                              user: u,
                              deleteAccount: true,
                              label: 'Delete account permanently',
                            })
                          }
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-2.5 text-xs font-semibold text-[var(--danger)] hover:opacity-90"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>
            Page {page} of {totalPages} ({filtered.length} users)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="min-h-[36px] rounded-lg border border-[var(--border)] px-3 font-medium disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="min-h-[36px] rounded-lg border border-[var(--border)] px-3 font-medium disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Confirmation Modal */}
      {pendingAction && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <h2 className="font-display text-lg font-bold">
              {pendingAction.deleteAccount ? 'Confirm Account Deletion' : 'Confirm User Action'}
            </h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Are you sure you want to <strong className="text-[var(--text)]">{pendingAction.label}</strong> for{' '}
              <strong className="text-[var(--text)]">@{pendingAction.user.username}</strong>?{' '}
              {pendingAction.deleteAccount
                ? 'This immediately removes their HAXCHAT profile and releases their username. '
                : ''}
              This action will be recorded in the append-only audit log.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingAction(null)}
                disabled={busy}
                className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void confirmAction()}
                disabled={busy}
                className={`min-h-[40px] rounded-xl px-4 text-sm font-semibold disabled:opacity-50 ${
                  pendingAction.deleteAccount
                    ? 'bg-[var(--danger)] text-white'
                    : 'bg-[var(--accent)] text-[var(--accent-fg)]'
                }`}
              >
                {busy ? 'Working…' : pendingAction.deleteAccount ? 'Delete Account' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
