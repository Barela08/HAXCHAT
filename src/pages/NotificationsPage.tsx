import {
  collection,
  deleteDoc,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCheck,
  Settings,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { NotificationIcon } from '../components/NotificationIcon';
import { useAuth } from '../contexts/AuthContext';
import { useConfirm } from '../contexts/ConfirmContext';
import { useToast } from '../contexts/ToastContext';
import { db } from '../lib/firebase';
import {
  buildSafeNotificationRoute,
  NOTIFICATION_TABS,
  notificationMatchesTab,
  type NotificationFilterTab,
} from '../lib/notifications';
import type { NotificationRecord } from '../lib/types';
import { formatRelativeTime } from '../lib/validation';

const PAGE_STEP = 25;

export function NotificationsPage() {
  const { user } = useAuth();
  const confirmAction = useConfirm();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [items, setItems] = useState<NotificationRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<NotificationFilterTab>('all');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_STEP);
  const [hasMore, setHasMore] = useState(false);

  const uid = user?.uid || '';

  useEffect(() => {
    if (!uid) {
      setLoading(false);
      return;
    }
    setLoadError(null);
    const q = query(
      collection(db, 'users', uid, 'notifications'),
      orderBy('createdAt', 'desc'),
      limit(visibleLimit + 1),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        const docs = snap.docs;
        setHasMore(docs.length > visibleLimit);
        setItems(docs.slice(0, visibleLimit).map((d) => d.data() as NotificationRecord));
        setLoading(false);
      },
      (err) => {
        setLoadError(err.message || 'Could not load notifications right now.');
        setLoading(false);
      },
    );
    return unsub;
  }, [uid, visibleLimit]);

  const unreadCount = useMemo(() => items.filter((n) => !n.read).length, [items]);
  const filteredItems = useMemo(
    () => items.filter((n) => notificationMatchesTab(n, activeTab)),
    [items, activeTab],
  );

  const markRead = async (n: NotificationRecord) => {
    if (!uid || n.read) return;
    try {
      await updateDoc(doc(db, 'users', uid, 'notifications', n.notificationId), {
        read: true,
        readAt: serverTimestamp(),
      });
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
        batch.update(doc(db, 'users', uid, 'notifications', n.notificationId), {
          read: true,
          readAt: serverTimestamp(),
        });
      });
      await batch.commit();
      showToast('All loaded notifications marked as read.', 'success');
    } catch {
      showToast('Could not mark notifications as read.', 'error');
    }
  };

  const removeOne = async (id: string) => {
    if (!uid) return;
    const ok = await confirmAction({
      title: 'Delete notification?',
      message: 'Kya aap is notification ko delete karna chahte hain?',
      confirmLabel: 'Yes, Delete',
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'notifications', id));
    } catch {
      showToast('Could not delete notification.', 'error');
    }
  };

  const handleOpenNotification = async (n: NotificationRecord) => {
    const dest = buildSafeNotificationRoute(n.link, n.targetType, n.targetId);
    if (!n.read) {
      void markRead(n);
    }
    if (dest) {
      navigate(dest);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      {/* Header */}
      <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 pt-3.5 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight sm:text-xl">
              Notifications
            </h1>
            <p className="font-mono-tabular text-xs text-[var(--text-muted)]">
              {unreadCount > 0 ? `${unreadCount > 99 ? '99+' : unreadCount} unread` : 'All caught up'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={unreadCount === 0}
              onClick={() => void markAllRead()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold transition hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
            >
              <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="hidden sm:inline">Mark all as read</span>
              <span className="sm:hidden">Read all</span>
            </button>
            <Link
              to="/app/settings/notifications"
              aria-label="Notification settings"
              className="inline-flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div
          role="tablist"
          aria-label="Notification categories"
          className="-mb-px flex gap-1 overflow-x-auto pb-0"
        >
          {NOTIFICATION_TABS.map((tab) => {
            const active = activeTab === tab.id;
            const tabCount =
              tab.id === 'unread'
                ? unreadCount
                : items.filter((n) => notificationMatchesTab(n, tab.id) && !n.read).length;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex min-h-[40px] shrink-0 items-center gap-1.5 border-b-2 px-3 text-xs font-semibold whitespace-nowrap transition ${
                  active
                    ? 'border-[var(--accent)] text-[var(--accent)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {tab.label}
                {tabCount > 0 && (
                  <span
                    className={`font-mono-tabular inline-flex min-w-[18px] items-center justify-center rounded-full px-1 text-[10px] font-bold ${
                      active
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                    }`}
                  >
                    {tabCount > 99 ? '99+' : tabCount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl flex-1 p-4 sm:p-6">
        {loading ? (
          <div className="space-y-2.5" aria-busy="true" aria-label="Loading notifications">
            {[1, 2, 3, 4].map((i) => (
              <div
                key={i}
                className="flex animate-pulse items-start gap-3 rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-4"
              >
                <div className="h-10 w-10 shrink-0 rounded-xl bg-[var(--surface-2)]" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-1/3 rounded bg-[var(--surface-2)]" />
                  <div className="h-3 w-4/5 rounded bg-[var(--surface-2)]" />
                  <div className="h-2.5 w-16 rounded bg-[var(--surface-2)]" />
                </div>
              </div>
            ))}
          </div>
        ) : loadError ? (
          <div role="alert" className="rounded-2xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-6 text-center">
            <AlertCircle className="mx-auto h-8 w-8 text-[var(--danger)]" aria-hidden="true" />
            <h2 className="mt-2 font-display text-base font-bold text-[var(--text)]">
              Unable to load notifications
            </h2>
            <p className="mt-1 text-xs text-[var(--text-muted)]">{loadError}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-4 min-h-[38px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
            >
              Retry
            </button>
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--surface-2)] text-[var(--text-muted)]">
              <Bell className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-3 font-display text-base font-bold">
              {activeTab === 'all' ? 'No notifications yet' : `No ${activeTab} notifications`}
            </h2>
            <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-[var(--text-muted)]">
              {activeTab === 'unread'
                ? 'You have read all notifications in your inbox.'
                : 'Genuine alerts for messages, calls, communities, contact activity, and account security will appear here automatically.'}
            </p>
            <Link
              to="/app/settings/notifications"
              className="mt-5 inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:border-[var(--accent)]"
            >
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              Notification Preferences
            </Link>
          </div>
        ) : (
          <>
            <ul className="space-y-2">
              {filteredItems.map((n) => {
                const dest = buildSafeNotificationRoute(n.link, n.targetType, n.targetId);
                return (
                  <li
                    key={n.notificationId}
                    className={`group flex items-start gap-3 rounded-2xl border p-3.5 transition sm:p-4 ${
                      n.read
                        ? 'border-[var(--border-subtle)] bg-[var(--surface)]'
                        : 'border-[var(--accent)]/35 bg-[var(--accent)]/[0.06]'
                    }`}
                  >
                    <NotificationIcon type={n.type} eventType={n.eventType} />

                    <div className="min-w-0 flex-1">
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => void handleOpenNotification(n)}
                          className={`text-left text-sm leading-snug ${
                            n.read
                              ? 'font-medium text-[var(--text)]'
                              : 'font-semibold text-[var(--text)]'
                          } ${dest ? 'hover:text-[var(--accent)]' : 'cursor-default'}`}
                        >
                          {n.title}
                        </button>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {!n.read && (
                            <span
                              className="h-2 w-2 rounded-full bg-[var(--accent)]"
                              aria-label="Unread notification"
                            />
                          )}
                          <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                            {formatRelativeTime(n.createdAt?.toMillis?.() ?? null)}
                          </span>
                        </div>
                      </div>

                      <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">
                        {n.body}
                      </p>

                      <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px]">
                        {dest && (
                          <button
                            type="button"
                            onClick={() => void handleOpenNotification(n)}
                            className="font-semibold text-[var(--accent)] hover:underline"
                          >
                            Open
                          </button>
                        )}
                        {!n.read && (
                          <button
                            type="button"
                            onClick={() => void markRead(n)}
                            className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
                          >
                            <Check className="h-3 w-3" aria-hidden="true" />
                            Mark read
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => void removeOne(n.notificationId)}
                          className="inline-flex items-center gap-1 text-[var(--text-muted)] hover:text-[var(--danger)] hover:underline"
                          aria-label={`Delete notification: ${n.title}`}
                        >
                          <Trash2 className="h-3 w-3" aria-hidden="true" />
                          Delete
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            {hasMore && (
              <div className="mt-5 text-center">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_STEP)}
                  className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 text-xs font-semibold hover:border-[var(--accent)]"
                >
                  Load more notifications
                </button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
