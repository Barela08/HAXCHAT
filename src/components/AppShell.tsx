import { collection, doc, onSnapshot, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import {
  Ban,
  Bell,
  CircleDashed,
  Laptop,
  LifeBuoy,
  LogOut,
  MessageSquare,
  MessageSquarePlus,
  Phone,
  Search,
  Settings,
  ShieldAlert,
  User,
  Users,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { formatUnreadBadge } from '../lib/notifications';
import type { CallRecord, UserChatMeta } from '../lib/types';
import { getConversationId } from '../lib/validation';
import { Avatar } from './Avatar';
import { HaxchatLogo } from './HaxchatLogo';
import { IncomingCallOverlay } from './IncomingCallOverlay';
import { ThemeToggle } from './ThemeToggle';

const NAV_ITEMS = [
  { to: '/app/chats', label: 'Chats', icon: MessageSquare },
  { to: '/app/updates', label: 'Updates', icon: CircleDashed },
  { to: '/app/calls', label: 'Calls', icon: Phone },
  { to: '/app/communities', label: 'Communities', icon: Users },
  { to: '/app/settings', label: 'Settings', icon: Settings },
] as const;

export function AppShell() {
  const { user, profile, privateInfo, authReady, needsProfileSetup, logout } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [unreadNotifs, setUnreadNotifs] = useState(0);
  const [incomingCall, setIncomingCall] = useState<CallRecord | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const seenNotifEventsRef = useRef<Set<string>>(new Set());
  const handledCallIdsRef = useRef<Set<string>>(new Set());
  const initialChatsLoadedRef = useRef(false);
  const initialCallsLoadedRef = useRef(false);

  const uid = user?.uid || '';

  useEffect(() => {
    if (!uid || !user?.emailVerified) {
      setUnreadNotifs(0);
      return;
    }
    const q = query(
      collection(db, 'users', uid, 'notifications'),
      where('read', '==', false),
    );
    const unsub = onSnapshot(
      q,
      (snap) => setUnreadNotifs(snap.size),
      () => setUnreadNotifs(0),
    );
    return unsub;
  }, [uid, user?.emailVerified]);

  // Low-latency foreground notification dispatch (never requests permission automatically)
  useEffect(() => {
    if (!uid || !user?.emailVerified) return;
    initialChatsLoadedRef.current = false;
    initialCallsLoadedRef.current = false;
    seenNotifEventsRef.current.clear();

    const messageAlertsEnabled = privateInfo?.notificationSettings?.messages !== false;
    const callAlertsEnabled = privateInfo?.notificationSettings?.calls !== false;
    const showPreview = privateInfo?.notificationSettings?.messagePreview === true;
    const vibrationEnabled = privateInfo?.notificationSettings?.vibration !== false;

    const dispatchBrowserAlert = (dedupeKey: string, title: string, body: string, targetPath: string, isMessage = false) => {
      if (seenNotifEventsRef.current.has(dedupeKey)) return;
      seenNotifEventsRef.current.add(dedupeKey);
      if (seenNotifEventsRef.current.size > 200) {
        const first = seenNotifEventsRef.current.values().next().value;
        if (first) seenNotifEventsRef.current.delete(first);
      }
      if (vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(120);
        } catch {
          // ignore blocked vibration API
        }
      }
      const safeBody = isMessage && !showPreview ? 'New message on HAXCHAT' : body.slice(0, 120);
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try {
          const n = new Notification(title, {
            body: safeBody,
            tag: dedupeKey,
            icon: '/pwa-192x192.png',
          });
          n.onclick = () => {
            window.focus();
            navigate(targetPath);
            n.close();
          };
        } catch {
          // Ignore environments blocking Notification constructor directly
        }
      }
    };

    const unsubChats = onSnapshot(
      collection(db, 'users', uid, 'chats'),
      (snap) => {
        if (!initialChatsLoadedRef.current) {
          initialChatsLoadedRef.current = true;
          return;
        }
        if (!messageAlertsEnabled) return;
        for (const change of snap.docChanges()) {
          if (change.type !== 'added' && change.type !== 'modified') continue;
          const chat = change.doc.data() as UserChatMeta;
          if (chat.muted) continue;
          if (!chat.lastMessageSenderId || chat.lastMessageSenderId === uid) continue;
          if (location.pathname === `/app/chats/${chat.conversationId}` && document.visibilityState === 'visible') {
            continue;
          }
          const tsKey = chat.updatedAt?.toMillis?.() ?? 0;
          dispatchBrowserAlert(
            `msg_${chat.conversationId}_${tsKey}`,
            chat.peerDisplayName || `@${chat.peerUsername}`,
            chat.lastMessageText || 'New message',
            `/app/chats/${chat.conversationId}`,
            true,
          );
        }
      },
      () => {},
    );

    const unsubCalls = onSnapshot(
      query(collection(db, 'calls'), where('calleeUid', '==', uid), where('status', '==', 'ringing')),
      (snap) => {
        const ringingDocs = snap.docs
          .map((d) => d.data() as CallRecord)
          .filter((c) => !handledCallIdsRef.current.has(c.callId))
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setIncomingCall(ringingDocs[0] ?? null);

        if (!initialCallsLoadedRef.current) {
          initialCallsLoadedRef.current = true;
          return;
        }
        if (!callAlertsEnabled) return;
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          const call = change.doc.data() as CallRecord;
          dispatchBrowserAlert(
            `call_${call.callId}`,
            `Incoming ${call.callType} call`,
            `${call.callerDisplayName || `@${call.callerUsername}`} is calling you…`,
            '/app/calls',
          );
        }
      },
      () => {},
    );

    return () => {
      unsubChats();
      unsubCalls();
    };
  }, [
    uid,
    user?.emailVerified,
    privateInfo?.notificationSettings?.messages,
    privateInfo?.notificationSettings?.calls,
    privateInfo?.notificationSettings?.messagePreview,
    privateInfo?.notificationSettings?.vibration,
    location.pathname,
    navigate,
  ]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  if (!authReady) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-[var(--text)]">
        <div className="flex flex-col items-center gap-3">
          <HaxchatLogo size={40} />
          <p className="text-sm text-[var(--text-muted)]">Loading HAXCHAT…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: location.pathname }} replace />;
  }

  if (needsProfileSetup) {
    return <Navigate to="/register?setup=google" replace />;
  }

  if (!user.emailVerified) {
    return <Navigate to="/verify-otp" replace />;
  }

  if (profile && profile.accountStatus !== 'active') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-6 text-center">
          <ShieldAlert className="mx-auto h-10 w-10 text-[var(--danger)]" aria-hidden="true" />
          <h1 className="mt-3 font-display text-xl font-bold">
            Account {profile.accountStatus === 'banned' ? 'Banned' : 'Suspended'}
          </h1>
          <p className="mt-2 text-sm text-[var(--text-muted)]">
            Your HAXCHAT account (@{profile.username}) is currently <strong>{profile.accountStatus}</strong>. Contact{' '}
            <a href="mailto:hackifypro@gmail.com" className="text-[var(--accent)] hover:underline">
              hackifypro@gmail.com
            </a>{' '}
            or call <a href="tel:+917414935405" className="font-mono-tabular text-[var(--accent)] hover:underline">+91 7414935405</a>{' '}
            if you believe this is an error.
          </p>
          <button
            type="button"
            onClick={() => void logout()}
            className="mt-5 min-h-[44px] w-full rounded-xl border border-[var(--border)] text-sm font-semibold hover:bg-[var(--surface-2)]"
          >
            Sign Out
          </button>
        </div>
      </div>
    );
  }

  // First-time onboarding redirect (only runs when explicitly marked false)
  if (
    profile &&
    profile.onboardingCompleted === false &&
    location.pathname !== '/app/onboarding'
  ) {
    return <Navigate to="/app/onboarding" replace />;
  }

  // Dedicated full-screen onboarding view without sidebar/tabs
  if (location.pathname === '/app/onboarding') {
    return <Outlet />;
  }

  const isInsideChatRoom = /^\/app\/chats\/[^/]+/.test(location.pathname);

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Desktop sidebar rail — EXACTLY 5 primary items */}
      <aside className="hidden w-20 shrink-0 flex-col items-center justify-between border-r border-[var(--border-subtle)] bg-[var(--surface)] py-5 md:flex lg:w-56 lg:items-stretch lg:px-3">
        <div className="flex flex-col gap-6">
          <NavLink
            to="/app/chats"
            className="flex items-center justify-center lg:justify-start lg:px-2"
            aria-label="HAXCHAT dashboard"
          >
            <HaxchatLogo size={32} />
            <span className="ml-2.5 hidden font-display text-lg font-extrabold tracking-tight lg:inline">
              HAXCHAT
            </span>
          </NavLink>

          <nav aria-label="Application navigation" className="flex flex-col gap-1.5">
            {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
              <NavLink
                key={to}
                to={to}
                className={({ isActive }) =>
                  `flex min-h-[44px] items-center justify-center gap-3 rounded-xl px-3 text-sm font-medium transition lg:justify-start ${
                    isActive
                      ? 'bg-[var(--accent)]/14 text-[var(--accent)]'
                      : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                  }`
                }
              >
                <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span className="hidden truncate lg:inline">{label}</span>
              </NavLink>
            ))}
          </nav>
        </div>

        <div className="flex flex-col items-center gap-3 border-t border-[var(--border-subtle)] pt-4 lg:items-stretch">
          <Link
            to="/app/profile"
            className="flex items-center justify-center gap-2.5 rounded-xl p-1.5 transition hover:bg-[var(--surface-2)] lg:justify-start lg:px-2"
          >
            <Avatar name={profile?.displayName || user.displayName || 'User'} photoURL={profile?.photoURL} size="sm" />
            <div className="hidden min-w-0 lg:block">
              <p className="truncate text-sm font-semibold text-[var(--text)]">
                {profile?.displayName || 'User'}
              </p>
              <p className="truncate text-xs text-[var(--text-muted)]">
                @{profile?.username || 'account'}
              </p>
            </div>
          </Link>

          <div className="hidden items-center justify-between px-2 lg:flex">
            <span className="text-[11px] text-[var(--text-muted)]">Powered by HackifyPro</span>
            <ThemeToggle className="h-8 w-8 shrink-0" />
          </div>
        </div>
      </aside>

      {/* Main area with compact utility header */}
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        {!isInsideChatRoom && (
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-3 sm:px-5">
            <div className="flex items-center gap-2.5">
              <Link to="/app/chats" className="flex items-center gap-2 md:hidden" aria-label="HAXCHAT">
                <HaxchatLogo size={26} />
                <span className="font-display text-sm font-extrabold tracking-tight">HAXCHAT</span>
              </Link>
              <Link
                to="/app/search"
                className="inline-flex min-h-[36px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
                aria-label="Search users and communities"
              >
                <Search className="h-3.5 w-3.5 shrink-0" />
                <span className="hidden sm:inline">Search @username or communities…</span>
              </Link>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => navigate('/app/chats?new=1')}
                aria-label="Start new chat"
                className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
              >
                <MessageSquarePlus className="h-4 w-4" />
              </button>

              <Link
                to="/app/notifications"
                aria-label={`Notifications${unreadNotifs > 0 ? ` (${unreadNotifs} unread)` : ''}`}
                className="relative flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] transition hover:border-[var(--accent)] hover:text-[var(--text)]"
              >
                <Bell className="h-4 w-4" aria-hidden="true" />
                {formatUnreadBadge(unreadNotifs) && (
                  <span
                    aria-hidden="true"
                    className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[var(--accent)] px-1 font-mono-tabular text-[10px] font-bold text-[var(--accent-fg)]"
                  >
                    {formatUnreadBadge(unreadNotifs)}
                  </span>
                )}
              </Link>

              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setMenuOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-label="Account menu"
                  className="flex h-9 items-center gap-2 rounded-xl border border-[var(--border)] px-1.5 transition hover:border-[var(--accent)]"
                >
                  <Avatar name={profile?.displayName || user.displayName || 'User'} photoURL={profile?.photoURL} size="sm" />
                </button>

                {menuOpen && (
                  <div
                    role="menu"
                    className="absolute right-0 top-11 z-50 w-56 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-xl"
                  >
                    <div className="border-b border-[var(--border-subtle)] px-3 py-2">
                      <p className="truncate text-sm font-semibold">{profile?.displayName || 'User'}</p>
                      <p className="truncate text-xs text-[var(--text-muted)]">@{profile?.username || 'account'}</p>
                    </div>
                    <MenuLink to="/app/profile" icon={User} label="My Profile" onClick={() => setMenuOpen(false)} />
                    <MenuLink to="/app/contacts" icon={Users} label="Contacts" onClick={() => setMenuOpen(false)} />
                    <MenuLink to="/app/blocked" icon={Ban} label="Blocked Users" onClick={() => setMenuOpen(false)} />
                    <MenuLink to="/app/linked-devices" icon={Laptop} label="Linked Devices" onClick={() => setMenuOpen(false)} />
                    <MenuLink to="/app/help" icon={LifeBuoy} label="Help & Support" onClick={() => setMenuOpen(false)} />
                    <MenuLink to="/app/settings" icon={Settings} label="Settings" onClick={() => setMenuOpen(false)} />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMenuOpen(false);
                        void logout().then(() => navigate('/login'));
                      }}
                      className="mt-1 flex min-h-[40px] w-full items-center gap-2.5 rounded-xl border-t border-[var(--border-subtle)] px-3 pt-1.5 text-sm font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                    >
                      <LogOut className="h-4 w-4" />
                      Sign Out
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>
        )}

        <main className={`flex min-w-0 flex-1 flex-col overflow-hidden ${isInsideChatRoom ? '' : 'pb-16 md:pb-0'}`}>
          <Outlet />
        </main>
      </div>

      {/* Mobile Bottom Navigation: EXACTLY 5 tabs */}
      {!isInsideChatRoom && (
        <nav
          aria-label="Mobile bottom navigation"
          className="fixed bottom-0 left-0 right-0 z-40 grid h-16 grid-cols-5 items-center border-t border-[var(--border-subtle)] bg-[var(--surface)]/95 backdrop-blur-md pb-safe md:hidden"
        >
          {NAV_ITEMS.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `flex min-h-[44px] flex-col items-center justify-center gap-0.5 text-[10px] font-medium transition ${
                  isActive ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'
                }`
              }
            >
              <Icon className="h-5 w-5" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>
      )}
      {/* Global Real-Call Incoming Call Popup */}
      {incomingCall && (
        <IncomingCallOverlay
          call={incomingCall}
          soundEnabled={privateInfo?.notificationSettings?.sound !== false}
          vibrationEnabled={privateInfo?.notificationSettings?.vibration !== false}
          onAccept={(call) => {
            handledCallIdsRef.current.add(call.callId);
            setIncomingCall(null);
            navigate(`/app/calls?answer=${encodeURIComponent(call.callId)}`);
          }}
          onDecline={(call) => {
            handledCallIdsRef.current.add(call.callId);
            setIncomingCall(null);
            void updateDoc(doc(db, 'calls', call.callId), {
              status: 'rejected',
              endedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }}
          onMessage={(call) => {
            handledCallIdsRef.current.add(call.callId);
            setIncomingCall(null);
            void updateDoc(doc(db, 'calls', call.callId), {
              status: 'rejected',
              endedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            }).catch(() => {});
            navigate(`/app/chats/${getConversationId(uid, call.callerUid)}`);
          }}
        />
      )}
    </div>
  );
}

function MenuLink({
  to,
  icon: Icon,
  label,
  onClick,
}: {
  to: string;
  icon: typeof User;
  label: string;
  onClick: () => void;
}) {
  return (
    <Link
      to={to}
      role="menuitem"
      onClick={onClick}
      className="flex min-h-[38px] items-center gap-2.5 rounded-xl px-3 text-sm text-[var(--text)] hover:bg-[var(--surface-2)]"
    >
      <Icon className="h-4 w-4 text-[var(--text-muted)]" />
      {label}
    </Link>
  );
}
