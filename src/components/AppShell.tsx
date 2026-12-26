import { collection, doc, limit, onSnapshot, orderBy, query, updateDoc, where } from 'firebase/firestore';
import {
  ArrowLeft,
  Ban,
  CircleDashed,
  Laptop,
  LifeBuoy,
  Lock,
  LogOut,
  Megaphone,
  MessageSquare,
  MessageSquareHeart,
  MessageSquarePlus,
  Phone,
  Search,
  Settings,
  ShieldAlert,
  User,
  Users,
  UsersRound,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAppLock } from '../contexts/AppLockContext';
import { useAuth } from '../contexts/AuthContext';
import { CallProvider } from '../contexts/CallContext';
import { isChatIdLocked } from '../lib/appLock';
import { db } from '../lib/firebase';
import {
  hasPermissionsPromptDismissedThisSession,
  hasPermissionsSetupCompleted,
  queryAllPermissions,
  type AppPermissionName,
} from '../lib/permissions';
import {
  closeSystemNotifications,
  isGlobalNotificationsEnabled,
  playMessageAlertChime,
  showSystemNotification,
} from '../lib/preferences';
import { syncWebPushSubscription } from '../lib/pushNotifications';
import type { NotificationRecord, SupportThread, UserChatMeta } from '../lib/types';
import { Avatar } from './Avatar';
import { HaxchatLogo } from './HaxchatLogo';
import { PendingDeletionScreen } from './PendingDeletionScreen';
import { PermissionsPromptModal } from './PermissionsPromptModal';
import { ThemeToggle } from './ThemeToggle';

const SIDEBAR_NAV_ITEMS = [
  { to: '/app/chats', label: 'Chats', icon: MessageSquare },
  { to: '/app/updates', label: 'Updates', icon: CircleDashed },
  { to: '/app/calls', label: 'Calls', icon: Phone },
  { to: '/app/groups', label: 'Groups', icon: UsersRound },
  { to: '/app/channels', label: 'Channels', icon: Megaphone },
  { to: '/app/communities', label: 'Communities', icon: Users },
  { to: '/app/settings', label: 'Settings', icon: Settings },
] as const;

const MOBILE_NAV_ITEMS = [
  { to: '/app/chats', label: 'Chats', icon: MessageSquare },
  { to: '/app/updates', label: 'Updates', icon: CircleDashed },
  { to: '/app/calls', label: 'Calls', icon: Phone },
  { to: '/app/communities', label: 'Communities', icon: Users },
  { to: '/app/settings', label: 'Settings', icon: Settings },
] as const;

export function AppShell() {
  const { user, profile, privateInfo, authReady, needsProfileSetup, logout } = useAuth();
  const { appLockEnabled, isAppLocked, lockAppNow } = useAppLock();
  const location = useLocation();
  const navigate = useNavigate();

  const [menuOpen, setMenuOpen] = useState(false);
  const [permsModalOpen, setPermsModalOpen] = useState(false);
  const [permsModalList, setPermsModalList] = useState<AppPermissionName[] | undefined>(undefined);
  const menuRef = useRef<HTMLDivElement>(null);
  const seenNotifEventsRef = useRef<Set<string>>(new Set());
  const initialChatsLoadedRef = useRef(false);
  const initialCallsLoadedRef = useRef(false);
  const initialInboxLoadedRef = useRef(false);
  const pathnameRef = useRef(location.pathname);

  useEffect(() => {
    pathnameRef.current = location.pathname;
  }, [location.pathname]);

  const uid = user?.uid || '';

  const unreadBgCountRef = useRef(0);
  const baseTitleRef = useRef<string>(typeof document !== 'undefined' ? document.title : 'HAXCHAT');

  // Reset unread title badge & clear active chat notification when user returns or opens the chat
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        unreadBgCountRef.current = 0;
        document.title = baseTitleRef.current;
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    const match = location.pathname.match(/^\/app\/chats\/([^/]+)$/);
    if (match?.[1]) {
      void closeSystemNotifications(`chat_${match[1]}`);
    }
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [location.pathname]);

  // Bridge Service Worker notification actions (Reply, Mark read, Answer, Decline) back into the app
  useEffect(() => {
    if (!uid || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as {
        type?: string;
        action?: string;
        conversationId?: string;
        callId?: string;
        url?: string;
      } | null;
      if (!data || data.type !== 'haxchat:notification-action') return;

      if (data.action === 'mark_read' && data.conversationId) {
        void updateDoc(doc(db, 'users', uid, 'chats', data.conversationId), {
          unreadCount: 0,
        }).catch(() => {});
        return;
      }

      if ((data.action === 'accept_call' || data.action === 'decline_call') && data.callId) {
        window.dispatchEvent(
          new CustomEvent('haxchat:sw-call-action', {
            detail: { action: data.action === 'accept_call' ? 'accept' : 'decline', callId: data.callId },
          }),
        );
        return;
      }

      if (data.url) {
        navigate(data.url);
      }
    };
    navigator.serviceWorker.addEventListener('message', onSwMessage);
    return () => navigator.serviceWorker.removeEventListener('message', onSwMessage);
  }, [uid, navigate]);

  // Show permissions Allow popup on app open for first-time users and anyone who hasn't allowed Notifications yet
  useEffect(() => {
    if (!uid || !user?.emailVerified || needsProfileSetup) return;
    if (profile && profile.onboardingCompleted === false) return;
    if (location.pathname === '/app/onboarding') return;
    if (hasPermissionsPromptDismissedThisSession(uid)) return;

    const isFirstTime = !hasPermissionsSetupCompleted(uid);
    let cancelled = false;
    void queryAllPermissions(uid).then((states) => {
      if (cancelled) return;
      if (isFirstTime) {
        const needsAny =
          states.notifications !== 'granted' ||
          states.microphone === 'not_requested' ||
          states.camera === 'not_requested' ||
          states.contacts === 'not_requested';
        if (needsAny) {
          setPermsModalList(undefined);
          setPermsModalOpen(true);
        }
        return;
      }
      if (states.notifications !== 'granted' && states.notifications !== 'unsupported') {
        const pending: AppPermissionName[] = ['notifications'];
        if (states.contacts === 'not_requested') pending.push('contacts');
        setPermsModalList(pending);
        setPermsModalOpen(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [uid, user?.emailVerified, needsProfileSetup, profile?.onboardingCompleted, location.pathname]);

  // Keep Web Push subscription synced for closed-app mobile notification bar delivery
  useEffect(() => {
    if (!uid || !user?.emailVerified) return;
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
      void syncWebPushSubscription(user);
    }
  }, [uid, user]);

  // Low-latency OS / Mobile System Popup notification dispatch (respects master ON/OFF toggle)
  useEffect(() => {
    if (!uid || !user?.emailVerified) return;
    initialChatsLoadedRef.current = false;
    initialCallsLoadedRef.current = false;
    initialInboxLoadedRef.current = false;
    seenNotifEventsRef.current.clear();

    const messageAlertsEnabled = privateInfo?.notificationSettings?.messages !== false;
    const callAlertsEnabled = privateInfo?.notificationSettings?.calls !== false;
    const communityAlertsEnabled = privateInfo?.notificationSettings?.communities !== false;
    const showPreview = privateInfo?.notificationSettings?.messagePreview === true;
    const vibrationEnabled = privateInfo?.notificationSettings?.vibration !== false;
    const soundEnabled = privateInfo?.notificationSettings?.sound !== false;

    const dispatchAlert = (opts: {
      dedupeKey: string;
      tag: string;
      title: string;
      body: string;
      targetPath: string;
      photoURL?: string;
      conversationId?: string;
      callId?: string;
      isMessage?: boolean;
      isCall?: boolean;
    }) => {
      if (!isGlobalNotificationsEnabled()) return;
      if (seenNotifEventsRef.current.has(opts.dedupeKey)) return;
      seenNotifEventsRef.current.add(opts.dedupeKey);
      if (seenNotifEventsRef.current.size > 200) {
        const first = seenNotifEventsRef.current.values().next().value;
        if (first) seenNotifEventsRef.current.delete(first);
      }

      const safeBody =
        opts.isMessage && !showPreview ? 'New message on HAXCHAT' : opts.body.slice(0, 140);

      if (document.visibilityState === 'hidden') {
        unreadBgCountRef.current += 1;
        document.title = `(${unreadBgCountRef.current}) ${baseTitleRef.current}`;
      }

      if (vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        try {
          navigator.vibrate(opts.isCall ? [500, 250, 500, 250, 500] : [180, 80, 180]);
        } catch {
          // ignore
        }
      }

      if (opts.isMessage && soundEnabled) {
        playMessageAlertChime();
      }

      // Dispatch native Mobile / OS Service Worker popup notification (no in-page web banner)
      void showSystemNotification({
        title: opts.title,
        body: safeBody,
        tag: opts.tag,
        targetPath: opts.targetPath,
        icon: opts.photoURL,
        conversationId: opts.conversationId,
        callId: opts.callId,
        requireInteraction: Boolean(opts.isCall),
        isCall: Boolean(opts.isCall),
        vibrate: opts.isCall ? [500, 250, 500, 250, 500, 250, 500] : [180, 80, 180],
        onClick: () => navigate(opts.targetPath),
      });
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
          if (pathnameRef.current === `/app/chats/${chat.conversationId}` && document.visibilityState === 'visible') {
            continue;
          }
          const tsKey = chat.updatedAt?.toMillis?.() ?? 0;
          const chatIsLocked = isChatIdLocked(uid, chat.conversationId);
          dispatchAlert({
            dedupeKey: `msg_${chat.conversationId}_${tsKey}`,
            tag: `chat_${chat.conversationId}`,
            title: chatIsLocked || isAppLocked ? 'HAXCHAT' : chat.peerDisplayName || `@${chat.peerUsername}`,
            body: chatIsLocked || isAppLocked ? 'New locked message' : chat.lastMessageText || 'New message',
            targetPath: `/app/chats/${chat.conversationId}`,
            photoURL: chatIsLocked || isAppLocked ? undefined : chat.peerPhotoURL,
            conversationId: chat.conversationId,
            isMessage: true,
          });
        }
      },
      () => {},
    );

    const unsubCalls = onSnapshot(
      query(collection(db, 'calls'), where('calleeUid', '==', uid), where('status', '==', 'ringing')),
      (snap) => {
        if (!initialCallsLoadedRef.current) {
          initialCallsLoadedRef.current = true;
          return;
        }
        if (!callAlertsEnabled || !isGlobalNotificationsEnabled()) return;
        for (const change of snap.docChanges()) {
          if (change.type !== 'added') continue;
          if (document.visibilityState === 'hidden') {
            unreadBgCountRef.current += 1;
            document.title = `(${unreadBgCountRef.current}) Incoming call · ${baseTitleRef.current}`;
          }
          if (vibrationEnabled && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
            try {
              navigator.vibrate([500, 250, 500, 250, 500]);
            } catch {
              // ignore
            }
          }
        }
      },
      () => {},
    );

    let initialSupportLoaded = false;
    const unsubSupport = onSnapshot(
      doc(db, 'supportChats', uid),
      (snap) => {
        if (!initialSupportLoaded) {
          initialSupportLoaded = true;
          return;
        }
        if (!snap.exists() || !messageAlertsEnabled) return;
        const thread = snap.data() as SupportThread;
        if (thread.lastSenderRole !== 'admin' || !thread.lastMessageText) return;
        if (pathnameRef.current === '/app/help' && document.visibilityState === 'visible') return;
        const tsKey = thread.updatedAt?.toMillis?.() ?? 0;
        dispatchAlert({
          dedupeKey: `support_${uid}_${tsKey}`,
          tag: `support_${uid}`,
          title: 'HackifyPro Support',
          body: thread.lastMessageText,
          targetPath: '/app/help',
          isMessage: true,
        });
      },
      () => {},
    );

    // Real-time listener for mentions, mention-backs, group invites, and join requests
    const unsubInbox = onSnapshot(
      query(collection(db, 'users', uid, 'notifications'), orderBy('createdAt', 'desc'), limit(20)),
      (snap) => {
        if (!initialInboxLoadedRef.current) {
          initialInboxLoadedRef.current = true;
          return;
        }
        for (const change of snap.docChanges()) {
          if (change.type !== 'added' && change.type !== 'modified') continue;
          const item = change.doc.data() as NotificationRecord;
          if (item.read) continue;
          if (item.actorUid === uid) continue;
          if (item.type === 'community' && !communityAlertsEnabled) continue;
          if (item.type === 'story' && !communityAlertsEnabled && !messageAlertsEnabled) continue;
          const isMention = item.eventType === 'story_mention' || item.eventType === 'mention';
          if (item.type === 'story' && !isMention && !communityAlertsEnabled) continue;
          // Skip message/call inbox duplicates (already handled directly by chats/calls listeners)
          if (item.type === 'message' || item.type === 'call') continue;

          const targetPath = item.link && item.link.startsWith('/app/') ? item.link : '/app/updates';
          dispatchAlert({
            dedupeKey: `inbox_${item.notificationId}_${item.eventId || ''}`,
            tag: isMention ? `mention_${item.targetId || item.notificationId}` : `notif_${item.notificationId}`,
            title: item.title || 'HAXCHAT',
            body: item.body || 'New activity on HAXCHAT',
            targetPath,
            isMessage: true,
          });
        }
      },
      () => {},
    );

    return () => {
      unsubChats();
      unsubCalls();
      unsubSupport();
      unsubInbox();
    };
  }, [
    uid,
    user?.emailVerified,
    privateInfo?.notificationSettings?.messages,
    privateInfo?.notificationSettings?.calls,
    privateInfo?.notificationSettings?.communities,
    privateInfo?.notificationSettings?.messagePreview,
    privateInfo?.notificationSettings?.vibration,
    privateInfo?.notificationSettings?.sound,
    isAppLocked,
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
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] text-[var(--text)]">
        <div className="flex flex-col items-center gap-3">
          <HaxchatLogo size={40} />
          <p className="text-sm text-[var(--text-muted)]">Loading HAXCHAT…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" state={{ from: `${location.pathname}${location.search}` }} replace />;
  }

  if (needsProfileSetup) {
    return <Navigate to="/register?setup=google" replace />;
  }

  if (!user.emailVerified) {
    return <Navigate to="/verify-otp" replace />;
  }

  if (profile && profile.accountStatus !== 'active') {
    return (
      <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]">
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

  if (profile?.deletionStatus === 'pending' && profile?.deletionScheduledFor) {
    if (location.pathname === '/app/help') {
      return (
        <div className="flex h-[100dvh] w-full flex-col overflow-hidden bg-[var(--bg)] text-[var(--text)]">
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/10 px-4 py-2.5">
            <Link
              to="/app/chats"
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
            >
              <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              Back to Deletion Status
            </Link>
            <span className="truncate text-xs font-semibold text-amber-400">
              Account deletion scheduled (24h)
            </span>
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
            <Outlet />
          </div>
        </div>
      );
    }
    return <PendingDeletionScreen profile={profile} />;
  }

  if (
    profile &&
    profile.onboardingCompleted === false &&
    location.pathname !== '/app/onboarding'
  ) {
    return <Navigate to="/app/onboarding" replace />;
  }

  if (location.pathname === '/app/onboarding') {
    return <Outlet />;
  }

  const isInsideChatRoom = /^\/app\/chats\/[^/]+/.test(location.pathname);

  return (
    <CallProvider>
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
              {SIDEBAR_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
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

        {/* Main area with compact utility header (no separate Notifications page link) */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
          {!isInsideChatRoom && (
            <header className="flex h-14 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-3 sm:px-5 pt-safe">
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
                      <MenuLink to="/app/groups" icon={UsersRound} label="Groups" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/channels" icon={Megaphone} label="Channels" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/communities" icon={Users} label="Communities" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/contacts" icon={Users} label="Contacts" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/blocked" icon={Ban} label="Blocked Users" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/linked-devices" icon={Laptop} label="Linked Devices" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/feedback" icon={MessageSquareHeart} label="Feedback" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/help" icon={LifeBuoy} label="Help & Support" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/settings/security" icon={Lock} label="App Lock & Security" onClick={() => setMenuOpen(false)} />
                      <MenuLink to="/app/settings" icon={Settings} label="Settings" onClick={() => setMenuOpen(false)} />
                      {appLockEnabled && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMenuOpen(false);
                            lockAppNow();
                          }}
                          className="flex min-h-[38px] w-full items-center gap-2.5 rounded-xl px-3 text-sm font-medium text-[var(--accent)] hover:bg-[var(--accent)]/10"
                        >
                          <Lock className="h-4 w-4" />
                          Lock App Now
                        </button>
                      )}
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
            {MOBILE_NAV_ITEMS.map(({ to, label, icon: Icon }) => (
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

        <PermissionsPromptModal
          uid={uid}
          open={permsModalOpen}
          onlyPermissions={permsModalList}
          onUpdated={(nextStates) => {
            if (nextStates.notifications === 'granted' && user) {
              void syncWebPushSubscription(user);
            }
          }}
          onClose={() => setPermsModalOpen(false)}
        />
      </div>
    </CallProvider>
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
