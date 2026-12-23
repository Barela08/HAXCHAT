import { Eye, EyeOff, Loader2, Shield } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthErrorAlert } from '../../components/AuthErrorAlert';
import { HaxchatLogo } from '../../components/HaxchatLogo';
import { ThemeToggle } from '../../components/ThemeToggle';
import { useAuth } from '../../contexts/AuthContext';
import { validateEmail } from '../../lib/validation';

export function AdminLoginPage() {
  const { user, isAdmin, adminChecking, loginWithEmail, loginWithGoogle, logAdminAudit } = useAuth();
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
    const eErr = validateEmail(email);
    if (eErr) return setError(eErr);
    if (!password) return setError('Enter your administrator password.');

    setSubmitting(true);
    try {
      await loginWithEmail(email, password);
      try {
        await logAdminAudit('admin_login', 'admin', 'session', `Email sign-in attempt for ${email.trim().toLowerCase()}`);
      } catch {
        // Non-admin attempts are intentionally rejected by Firestore rules
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await loginWithGoogle();
      try {
        await logAdminAudit('admin_login', 'admin', 'session', 'Google administrator sign-in');
      } catch {
        // Non-admin attempts are rejected by Firestore rules
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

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
            Access requires a verified Firebase account holding an authorized administrator identity. Non-admin accounts are denied by Firestore Security Rules.
          </p>

          <div className="mt-5">
            {error && <AuthErrorAlert message={error} />}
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
                  placeholder="admin@domain.com"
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

            <div className="my-5 flex items-center gap-3 text-xs text-[var(--text-muted)]">
              <span className="h-px flex-1 bg-[var(--border-subtle)]" />
              <span>or</span>
              <span className="h-px flex-1 bg-[var(--border-subtle)]" />
            </div>

            <button
              type="button"
              onClick={() => void handleGoogle()}
              disabled={submitting}
              className="flex min-h-[46px] w-full items-center justify-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-sm font-semibold text-[var(--text)] transition hover:border-[var(--accent)] disabled:opacity-50"
            >
              <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
              </svg>
              Continue with Google
            </button>

            <div className="mt-6 flex items-center justify-between text-xs text-[var(--text-muted)]">
              <Link to="/forgot-password" className="hover:text-[var(--text)] hover:underline">
                Reset password
              </Link>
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
