import {
  Database,
  Download,
  FileCheck2,
  Flag,
  LayoutDashboard,
  LifeBuoy,
  LogOut,
  Mail,
  Menu,
  MessageSquareHeart,
  ScrollText,
  Settings,
  ShieldCheck,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import { collection, onSnapshot } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import { HaxchatLogo } from './HaxchatLogo';
import { ThemeToggle } from './ThemeToggle';

const ADMIN_NAV = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/admin/users', label: 'Users', icon: Users },
  { to: '/admin/support', label: 'Support Chats', icon: LifeBuoy },
  { to: '/admin/feedback', label: 'Feedback & Complaints', icon: MessageSquareHeart },
  { to: '/admin/emails', label: 'Emails', icon: Mail },
  { to: '/admin/reports', label: 'Reports', icon: Flag },
  { to: '/admin/privacy', label: 'Privacy & Grievances', icon: FileCheck2 },
  { to: '/admin/communities', label: 'Communities', icon: UsersRound },
  { to: '/admin/verification', label: 'Verification', icon: ShieldCheck },
  { to: '/admin/pwa', label: 'PWA Center', icon: Download },
  { to: '/admin/database', label: 'Database & Sync', icon: Database },
  { to: '/admin/settings', label: 'Settings', icon: Settings },
  { to: '/admin/audit-logs', label: 'Audit Logs', icon: ScrollText },
] as const;

export function AdminShell() {
  const { user, authReady, isAdmin, adminChecking, logout, resendVerificationEmail, refreshUser } = useAuth();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [supportUnread, setSupportUnread] = useState(0);
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState<string | null>(null);
  const [verifyErr, setVerifyErr] = useState<string | null>(null);

  useEffect(() => {
    if (!user?.emailVerified || !isAdmin) {
      setSupportUnread(0);
      return;
    }
    const unsub = onSnapshot(
      collection(db, 'supportChats'),
      (snap) => {
        let total = 0;
        snap.docs.forEach((d) => {
          const data = d.data() as { adminUnreadCount?: number };
          if (typeof data.adminUnreadCount === 'number' && data.adminUnreadCount > 0) {
            total += data.adminUnreadCount;
          }
        });
        setSupportUnread(total);
      },
      () => {},
    );
    return unsub;
  }, [user?.emailVerified, isAdmin]);

  if (!authReady || (user && adminChecking)) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-[var(--text)]">
        <div className="flex flex-col items-center gap-3">
          <HaxchatLogo size={38} />
          <p className="text-sm text-[var(--text-muted)]">Verifying administrator access…</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/admin/login" replace />;
  }

  if (!user.emailVerified || !isAdmin) {
    const handleSendVerify = async () => {
      setVerifyErr(null);
      setVerifyMsg(null);
      setVerifyBusy(true);
      try {
        await resendVerificationEmail();
        setVerifyMsg('Verification email sent. Check your inbox (and Spam/Promotions), click the link, then tap Check Again.');
      } catch (err) {
        setVerifyErr(err instanceof Error ? err.message : 'Could not send verification email.');
      } finally {
        setVerifyBusy(false);
      }
    };

    const handleRefreshVerify = async () => {
      setVerifyErr(null);
      setVerifyMsg(null);
      setVerifyBusy(true);
      try {
        const verified = await refreshUser();
        if (!verified) {
          setVerifyMsg('Still waiting for verification. Open the link in your email inbox first, then try again.');
        }
      } catch (err) {
        setVerifyErr(err instanceof Error ? err.message : 'Could not refresh verification status.');
      } finally {
        setVerifyBusy(false);
      }
    };

    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]">
        <div className="w-full max-w-md rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-6 text-center">
          <ShieldCheck className="mx-auto h-10 w-10 text-[var(--danger)]" aria-hidden="true" />
          <h1 className="mt-3 font-display text-xl font-bold">Access Restricted</h1>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
            {!user.emailVerified
              ? `Your administrator email (${user.email}) must be verified before opening the console.`
              : `The signed-in account (${user.email}) is not authorized to access the HAXCHAT Admin Panel.`}
          </p>
          {verifyMsg && (
            <p className="mt-3 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 py-2 text-xs text-[var(--text)]">
              {verifyMsg}
            </p>
          )}
          {verifyErr && (
            <p className="mt-3 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">
              {verifyErr}
            </p>
          )}
          <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
            {!user.emailVerified && (
              <>
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void handleSendVerify()}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
                >
                  {verifyBusy ? 'Please wait…' : 'Send Verification Email'}
                </button>
                <button
                  type="button"
                  disabled={verifyBusy}
                  onClick={() => void handleRefreshVerify()}
                  className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-[var(--accent)]/50 bg-[var(--accent)]/10 text-sm font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/15 disabled:opacity-60"
                >
                  I&apos;ve Verified — Check Again
                </button>
              </>
            )}
            <Link
              to="/app/chats"
              className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-[var(--border)] text-sm font-semibold hover:bg-[var(--surface-2)]"
            >
              Return to App
            </Link>
            <button
              type="button"
              onClick={() => void logout().then(() => navigate('/admin/login'))}
              className={`flex min-h-[44px] flex-1 items-center justify-center rounded-xl text-sm font-semibold ${
                !user.emailVerified
                  ? 'border border-[var(--border)] hover:bg-[var(--surface-2)]'
                  : 'bg-[var(--accent)] text-[var(--accent-fg)]'
              }`}
            >
              Switch Account
            </button>
          </div>
        </div>
      </div>
    );
  }

  const sidebarContent = (
    <div className="flex h-full flex-col justify-between">
      <div>
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-4">
          <Link to="/admin/dashboard" className="flex items-center gap-2.5" onClick={() => setDrawerOpen(false)}>
            <HaxchatLogo size={30} />
            <div>
              <p className="font-display text-sm font-extrabold tracking-tight text-[var(--text)]">
                HAXCHAT
              </p>
              <p className="text-[11px] font-medium text-[var(--accent)]">Admin Console</p>
            </div>
          </Link>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] lg:hidden"
            aria-label="Close navigation menu"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav aria-label="Admin navigation" className="space-y-1 p-3">
          {ADMIN_NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              onClick={() => setDrawerOpen(false)}
              className={({ isActive }) =>
                `flex min-h-[44px] items-center gap-3 rounded-xl px-3 text-sm font-medium transition ${
                  isActive
                    ? 'bg-[var(--accent)]/14 text-[var(--accent)]'
                    : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                }`
              }
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="flex-1 truncate">{label}</span>
              {to === '/admin/support' && supportUnread > 0 && (
                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-md bg-[var(--accent)] px-1.5 text-[10px] font-bold text-[var(--accent-fg)]">
                  {supportUnread > 99 ? '99+' : supportUnread}
                </span>
              )}
            </NavLink>
          ))}
        </nav>
      </div>

      <div className="space-y-3 border-t border-[var(--border-subtle)] p-4">
        <div className="min-w-0">
          <p className="truncate text-xs font-semibold text-[var(--text)]">{user.email}</p>
          <p className="text-[11px] text-[var(--text-muted)]">Verified Administrator</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void logout().then(() => navigate('/admin/login'))}
            className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Sign Out
          </button>
          <ThemeToggle className="h-10 w-10 shrink-0" />
        </div>
        <p className="text-[10px] text-[var(--text-muted)]">Powered by HackifyPro</p>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen w-full overflow-x-hidden bg-[var(--bg)] text-[var(--text)]">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 border-r border-[var(--border-subtle)] bg-[var(--surface)] lg:block">
        <div className="sticky top-0 h-screen overflow-y-auto">{sidebarContent}</div>
      </aside>

      {/* Mobile Drawer Backdrop */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/65 backdrop-blur-sm"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-64 max-w-[82vw] border-r border-[var(--border)] bg-[var(--surface)]">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)]/95 px-4 py-3 backdrop-blur-md lg:hidden">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text)]"
            aria-label="Open admin menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <span className="font-display text-sm font-bold tracking-tight">HAXCHAT Admin</span>
          <ThemeToggle className="h-10 w-10" />
        </header>

        <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
          <div className="mx-auto w-full max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
