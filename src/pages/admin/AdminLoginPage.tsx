import { ExternalLink, Eye, EyeOff, Loader2, Shield } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthErrorAlert } from '../../components/AuthErrorAlert';
import { HaxchatLogo } from '../../components/HaxchatLogo';
import { ThemeToggle } from '../../components/ThemeToggle';
import { useAuth } from '../../contexts/AuthContext';
import { checkClientRateLimit } from '../../lib/rateLimit';
import { validateEmail } from '../../lib/validation';

const FIREBASE_USERS_URL =
  'https://console.firebase.google.com/project/haxchat-855fb/authentication/users';

export function AdminLoginPage() {
  const { user, isAdmin, adminChecking, loginWithEmail, logAdminAudit } = useAuth();
  const navigate = useNavigate();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user && !adminChecking && isAdmin && user.emailVerified) {
      navigate('/admin/dashboard', { replace: true });
    }
  }, [user, isAdmin, adminChecking, navigate]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const rl = checkClientRateLimit('auth_submit', 'admin_login');
    if (!rl.allowed) {
      return setError(rl.message || 'Too many login attempts. Please wait a moment.');
    }
    const eErr = validateEmail(email);
    if (eErr) return setError(eErr);
    if (!password) return setError('Enter your administrator password.');

    setSubmitting(true);
    try {
      await loginWithEmail(email, password);
      try {
        await logAdminAudit('admin_login', 'admin', 'session', `Email sign-in for ${email.trim().toLowerCase()}`);
      } catch {
        // Non-admin attempts are intentionally rejected by Firestore rules
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const isInvalidCred = Boolean(error && /invalid email or password|invalid-credential|user-not-found/i.test(error));

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg)] text-[var(--text)]">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-5 sm:px-6">
        <Link to="/" aria-label="HAXCHAT home">
          <HaxchatLogo size={30} showWordmark showCredit />
        </Link>
        <ThemeToggle />
      </header>

      <main className="flex flex-1 items-center justify-center px-4 pb-12 pt-4">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/14 text-[var(--accent)]">
              <Shield className="h-6 w-6" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-2xl font-bold tracking-tight">Admin Console</h1>
              <p className="text-xs text-[var(--text-muted)]">Authorized HackifyPro operators only</p>
            </div>
          </div>

          <p className="mt-4 text-xs leading-relaxed text-[var(--text-muted)]">
            Sign in with your verified administrator email and password.
          </p>

          <div className="mt-5">
            {error && <AuthErrorAlert message={error} showConsoleLink />}
            {isInvalidCred && (
              <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs leading-relaxed text-[var(--text-muted)]">
                Make sure this admin account exists inside Firebase Authentication with Email/Password sign-in enabled.{' '}
                <a
                  href={FIREBASE_USERS_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-semibold text-[var(--accent)] hover:underline"
                >
                  Open Firebase Users
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </div>
            )}
            {user && !adminChecking && !isAdmin && (
              <div role="alert" className="mb-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3 text-xs text-[var(--danger)]">
                Signed in as <strong>{user.email}</strong>, which is {!user.emailVerified ? 'not yet email-verified' : 'not authorized for admin access'}.
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div>
                <label htmlFor="admin-email" className="mb-1.5 block text-sm font-medium">
                  Administrator Email
                </label>
                <input
                  id="admin-email"
                  type="email"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="hackifypro@gmail.com"
                  className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="admin-password" className="mb-1.5 block text-sm font-medium">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="admin-password"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter administrator password"
                    className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-3.5 pr-11 text-sm focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPass((v) => !v)}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                  >
                    {showPass ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                Sign In to Console
              </button>
            </form>

            <div className="mt-6 flex justify-end text-xs text-[var(--text-muted)]">
              <Link to="/" className="hover:text-[var(--text)] hover:underline">
                Back to HAXCHAT
              </Link>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
