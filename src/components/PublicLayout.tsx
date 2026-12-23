import { Menu, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { HaxchatLogo } from './HaxchatLogo';
import { ThemeToggle } from './ThemeToggle';

export function PublicLayout({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const location = useLocation();
  const [mobileOpen, setMobileOpen] = useState(false);

  const navLinks = [
    { label: 'Features', to: '/#features' },
    { label: 'Security', to: '/#security' },
    { label: 'Communities', to: '/#communities' },
    { label: 'Install App', to: '/install' },
    { label: 'About', to: '/about' },
  ];

  const isHome = location.pathname === '/';

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
      {/* Strict 3-zone top bar */}
      <header className="sticky top-0 z-40 border-b border-[var(--border-subtle)] bg-[var(--bg)]/90 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6 lg:px-8">
          <Link
            to="/"
            className="flex items-center whitespace-nowrap shrink-0"
            aria-label="HAXCHAT home"
          >
            <HaxchatLogo size={30} showWordmark />
          </Link>

          <nav aria-label="Primary navigation" className="hidden items-center gap-7 md:flex">
            {navLinks.map((link) =>
              link.to.startsWith('/#') && isHome ? (
                <a
                  key={link.label}
                  href={link.to.slice(1)}
                  className="text-sm font-medium text-[var(--text-muted)] transition hover:text-[var(--text)] whitespace-nowrap shrink-0"
                >
                  {link.label}
                </a>
              ) : (
                <Link
                  key={link.label}
                  to={link.to}
                  className="text-sm font-medium text-[var(--text-muted)] transition hover:text-[var(--text)] whitespace-nowrap shrink-0"
                >
                  {link.label}
                </Link>
              ),
            )}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <Link
              to={user ? '/app/chats' : '/register'}
              className="hidden min-h-[40px] items-center justify-center rounded-xl bg-[var(--accent)] px-4 py-2 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0 sm:inline-flex"
            >
              {user ? 'Open HAXCHAT' : 'Get Started'}
            </Link>
            <button
              type="button"
              onClick={() => setMobileOpen((v) => !v)}
              aria-label={mobileOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileOpen}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text)] md:hidden"
            >
              {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {mobileOpen && (
          <div className="border-t border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-4 md:hidden">
            <nav className="flex flex-col gap-1" aria-label="Mobile navigation">
              {navLinks.map((link) => (
                <Link
                  key={link.label}
                  to={link.to}
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-[44px] items-center rounded-lg px-3 text-sm font-medium text-[var(--text)] hover:bg-[var(--surface-2)]"
                >
                  {link.label}
                </Link>
              ))}
              <div className="mt-3 flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-3">
                <Link
                  to="/login"
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--border)] text-sm font-semibold text-[var(--text)]"
                >
                  Login
                </Link>
                <Link
                  to={user ? '/app/chats' : '/register'}
                  onClick={() => setMobileOpen(false)}
                  className="flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)]"
                >
                  {user ? 'Open HAXCHAT' : 'Get Started'}
                </Link>
              </div>
            </nav>
          </div>
        )}
      </header>

      <main className="flex-1">{children}</main>

      <footer className="border-t border-[var(--border-subtle)] bg-[var(--surface)]">
        <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-8 md:flex-row md:items-start">
            <div className="max-w-xs">
              <HaxchatLogo size={32} showWordmark showCredit />
              <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
                Connect Freely. Communicate Securely. Built independently for direct messaging, communities, and calling.
              </p>
              <div className="mt-4 flex items-center gap-3">
                <ThemeToggle />
                <span className="text-xs text-[var(--text-muted)]">Switch theme</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-8 sm:grid-cols-3">
              <div>
                <h3 className="text-sm font-semibold text-[var(--text)]">Account</h3>
                <ul className="mt-3 space-y-2 text-sm text-[var(--text-muted)]">
                  <li><Link to="/login" className="hover:text-[var(--text)]">Login</Link></li>
                  <li><Link to="/register" className="hover:text-[var(--text)]">Create Account</Link></li>
                  <li><Link to="/forgot-password" className="hover:text-[var(--text)]">Forgot Password</Link></li>
                </ul>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[var(--text)]">Platform</h3>
                <ul className="mt-3 space-y-2 text-sm text-[var(--text-muted)]">
                  <li><Link to="/install" className="font-medium text-[var(--accent)] hover:underline">Install App</Link></li>
                  <li><Link to="/help" className="hover:text-[var(--text)]">Help &amp; Support</Link></li>
                  <li><Link to="/about" className="hover:text-[var(--text)]">About HAXCHAT</Link></li>
                  <li><Link to="/privacy" className="hover:text-[var(--text)]">Privacy Policy</Link></li>
                  <li><Link to="/terms" className="hover:text-[var(--text)]">Terms of Service</Link></li>
                </ul>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[var(--text)]">Contact</h3>
                <ul className="mt-3 space-y-2 text-sm text-[var(--text-muted)]">
                  <li>
                    <a href="mailto:hackifypro@gmail.com" className="hover:text-[var(--text)]">
                      hackifypro@gmail.com
                    </a>
                  </li>
                  <li>
                    <a href="mailto:barelanilesh483@gmail.com" className="hover:text-[var(--text)]">
                      barelanilesh483@gmail.com
                    </a>
                  </li>
                  <li>
                    <a href="tel:+917414935405" className="font-mono-tabular hover:text-[var(--text)]">
                      +91 7414935405
                    </a>
                  </li>
                  <li>
                    <a href="https://haxchat.nileshbarela.site" className="hover:text-[var(--text)]">
                      haxchat.nileshbarela.site
                    </a>
                  </li>
                </ul>
              </div>
            </div>
          </div>

          <div className="mt-10 flex flex-col items-start justify-between gap-2 border-t border-[var(--border-subtle)] pt-6 text-xs text-[var(--text-muted)] sm:flex-row sm:items-center">
            <span>© {new Date().getFullYear()} HAXCHAT. A product of HackifyPro.</span>
            <span>Powered by HackifyPro</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
