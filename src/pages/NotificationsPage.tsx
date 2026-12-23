import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  orderBy,
  query,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { Bell, CheckCheck, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { db } from '../lib/firebase';
import type { NotificationRecord } from '../lib/types';
import { formatRelativeTime } from '../lib/validation';

export function NotificationsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const uid = user?.uid || '';

  useEffect(() => {
    if (!uid) return;
    const q = query(
      collection(db, 'users', uid, 'notifications'),
      orderBy('createdAt', 'desc'),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setItems(snap.docs.map((d) => d.data() as NotificationRecord));
        setLoading(false);
      },
      () => setLoading(false),
    );
    return unsub;
  }, [uid]);

  const markRead = async (n: NotificationRecord) => {
    if (!uid || n.read) return;
    try {
      await updateDoc(doc(db, 'users', uid, 'notifications', n.notificationId), { read: true });
    } catch {
      showToast('Could not mark notification as read.', 'error');
    }
  };

  const markAllRead = async () => {
    if (!uid) return;
    const unread = items.filter((n) => !n.read);
    if (unread.length === 0) return;
    try {
      const batch = writeBatch(db);
      unread.forEach((n) => {
        batch.update(doc(db, 'users', uid, 'notifications', n.notificationId), { read: true });
      });
      await batch.commit();
      showToast('All notifications marked read.', 'success');
    } catch {
      showToast('Could not update notifications.', 'error');
    }
  };

  const clearAll = async () => {
    if (!uid || items.length === 0) return;
    try {
      const batch = writeBatch(db);
      items.forEach((n) => {
        batch.delete(doc(db, 'users', uid, 'notifications', n.notificationId));
      });
      await batch.commit();
      showToast('Notifications cleared.', 'success');
    } catch {
      showToast('Could not clear notifications.', 'error');
    }
  };

  const removeOne = async (id: string) => {
    if (!uid) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'notifications', id));
    } catch {
      showToast('Could not remove notification.', 'error');
    }
  };

  const unreadCount = items.filter((n) => !n.read).length;

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight">Notifications</h1>
          <p className="text-xs text-[var(--text-muted)]">
            {unreadCount > 0 ? `${unreadCount} unread` : 'All caught up'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={unreadCount === 0}
            onClick={() => void markAllRead()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:bg-[var(--surface-2)] disabled:opacity-40"
          >
            <CheckCheck className="h-3.5 w-3.5" /> Mark all read
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => void clearAll()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)] disabled:opacity-40"
          >
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </button>
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl p-4 sm:p-6">
        {loading ? (
          <p className="text-sm text-[var(--text-muted)]">Loading notifications…</p>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
            <Bell className="mx-auto h-10 w-10 text-[var(--text-muted)]" />
            <h2 className="mt-3 font-display text-base font-bold">No notifications yet</h2>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Real alerts for messages, calls, communities, and story activity will appear here.
            </p>
            <Link to="/app/settings/notifications" className="mt-4 inline-flex min-h-[40px] items-center rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]">
              Notification Preferences
            </Link>
          </div>
        ) : (
          <ul className="space-y-2.5">
            {items.map((n) => (
              <li
                key={n.notificationId}
                className={`flex items-start justify-between gap-3 rounded-2xl border p-4 transition ${
                  n.read
                    ? 'border-[var(--border-subtle)] bg-[var(--surface)]'
                    : 'border-[var(--accent)]/40 bg-[var(--accent)]/8'
                }`}
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="font-display text-sm font-semibold">{n.title}</span>
                    {!n.read && <span className="h-2 w-2 rounded-full bg-[var(--accent)]" aria-label="Unread" />}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">{n.body}</p>
                  <div className="mt-2 flex items-center gap-3 text-[11px] text-[var(--text-muted)]">
                    <span>{formatRelativeTime(n.createdAt?.toMillis?.() ?? null)}</span>
                    {n.link && (
                      <Link
                        to={n.link}
                        onClick={() => void markRead(n)}
                        className="font-semibold text-[var(--accent)] hover:underline"
                      >
                        Open
                      </Link>
                    )}
                    {!n.read && (
                      <button
                        type="button"
                        onClick={() => void markRead(n)}
                        className="hover:text-[var(--text)] hover:underline"
                      >
                        Mark read
                      </button>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void removeOne(n.notificationId)}
                  aria-label="Delete notification"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
