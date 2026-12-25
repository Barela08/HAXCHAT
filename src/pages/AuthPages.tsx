import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  MailCheck,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { AuthErrorAlert } from '../components/AuthErrorAlert';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { useAuth } from '../contexts/AuthContext';
import {
  CONSENT_PURPOSES,
  PRIVACY_NOTICE_VERSION,
  createEmptyConsentSelection,
  type ConsentPurposeId,
} from '../lib/privacy';
import { checkClientRateLimit } from '../lib/rateLimit';
import {
  getPasswordStrength,
  normalizeUsername,
  validateDisplayName,
  validateEmail,
  validatePassword,
  validateUsername,
} from '../lib/validation';

function GoogleButton({ onClick, disabled, label }: { onClick: () => void; disabled: boolean; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="flex min-h-[46px] w-full items-center justify-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-sm font-semibold text-[var(--text)] transition hover:border-[var(--accent)] disabled:opacity-50"
    >
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
      </svg>
      <span>{label}</span>
    </button>
  );
}

function AuthShell({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-[100dvh] flex-col bg-[var(--bg)] text-[var(--text)]">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-5 sm:px-6">
        <Link to="/" aria-label="HAXCHAT home">
          <HaxchatLogo size={30} showWordmark showCredit />
        </Link>
        <ThemeToggle />
      </div>
      <main className="flex flex-1 items-center justify-center px-4 pb-12 pt-4">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
          <h1 className="font-display text-2xl font-bold tracking-tight">{title}</h1>
          <p className="mt-1.5 text-sm text-[var(--text-muted)]">{subtitle}</p>
          <div className="mt-6">{children}</div>
        </div>
      </main>
    </div>
  );
}

export function LoginPage() {
  const { loginWithEmail, loginWithGoogle, user, needsProfileSetup } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const searchParams = new URLSearchParams(location.search);
  const isLinkedReturn = searchParams.get('linked') === '1';
  const rawFrom = (location.state as { from?: string } | null)?.from;
  const safeFrom = rawFrom && rawFrom.startsWith('/app/') ? rawFrom : '/app/chats';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user && !needsProfileSetup) {
      navigate(user.emailVerified ? safeFrom : '/verify-otp', { replace: true });
    }
  }, [user, needsProfileSetup, navigate, safeFrom]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const rl = checkClientRateLimit('auth_submit', 'login');
    if (!rl.allowed) return setError(rl.message || 'Too many login attempts.');
    const eErr = validateEmail(email);
    if (eErr) return setError(eErr);
    if (!password) return setError('Please enter your password.');

    setSubmitting(true);
    try {
      await loginWithEmail(email, password, { asLinkedDevice: isLinkedReturn });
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
      const res = await loginWithGoogle({ asLinkedDevice: isLinkedReturn });
      if (res.needsSetup) {
        navigate('/register?setup=google', { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Login to HAXCHAT"
      subtitle="Welcome back. Sign in to continue your conversations."
    >
      {isLinkedReturn && (
        <div className="mb-4 flex items-start gap-2.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 p-3 text-xs leading-relaxed text-[var(--text)]">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <span>
            <strong>Device approved as Linked Device.</strong> Sign in below — your phone and other linked browsers will stay logged in together.
          </span>
        </div>
      )}
      {error && <AuthErrorAlert message={error} />}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="login-email" className="mb-1.5 block text-sm font-medium">
            Email address
          </label>
          <input
            id="login-email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between">
            <label htmlFor="login-password" className="text-sm font-medium">
              Password
            </label>
            <Link to="/forgot-password" className="text-xs font-medium text-[var(--accent)] hover:underline">
              Forgot password?
            </Link>
          </div>
          <div className="relative">
            <input
              id="login-password"
              type={showPass ? 'text' : 'password'}
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Enter your password"
              className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-3.5 pr-11 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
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
          Login
        </button>
      </form>

      <div className="my-5 flex items-center gap-3 text-xs text-[var(--text-muted)]">
        <span className="h-px flex-1 bg-[var(--border-subtle)]" />
        <span>or</span>
        <span className="h-px flex-1 bg-[var(--border-subtle)]" />
      </div>

      <GoogleButton onClick={() => void handleGoogle()} disabled={submitting} label="Continue with Google" />

      <p className="mt-6 text-center text-sm text-[var(--text-muted)]">
        Don&apos;t have an account?{' '}
        <Link to="/register" className="font-semibold text-[var(--accent)] hover:underline">
          Create Account
        </Link>
      </p>
    </AuthShell>
  );
}

export function RegisterPage() {
  const {
    user,
    needsProfileSetup,
    checkUsernameAvailable,
    registerWithEmail,
    loginWithGoogle,
    completeGoogleProfile,
  } = useAuth();
  const navigate = useNavigate();

  const isGoogleSetup = Boolean(user && needsProfileSetup);

  const [displayName, setDisplayName] = useState(user?.displayName || '');
  const [username, setUsername] = useState('');
  const [usernameStatus, setUsernameStatus] = useState<'idle' | 'checking' | 'available' | 'taken' | 'invalid'>('idle');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [consents, setConsents] = useState<Record<ConsentPurposeId, boolean>>(() =>
    createEmptyConsentSelection(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const prefilledGoogleNameRef = useRef(false);

  useEffect(() => {
    if (user && !needsProfileSetup) {
      navigate(user.emailVerified ? '/app/chats' : '/verify-otp', { replace: true });
    }
  }, [user, needsProfileSetup, navigate]);

  useEffect(() => {
    if (isGoogleSetup && user?.displayName && !prefilledGoogleNameRef.current) {
      prefilledGoogleNameRef.current = true;
      setDisplayName((prev) => (prev ? prev : user.displayName || ''));
    }
  }, [isGoogleSetup, user?.displayName]);

  // Debounced username availability check (UI convenience; server tx guarantees uniqueness)
  useEffect(() => {
    const clean = normalizeUsername(username);
    if (!clean) {
      setUsernameStatus('idle');
      return;
    }
    if (validateUsername(clean)) {
      setUsernameStatus('invalid');
      return;
    }
    setUsernameStatus('checking');
    const timer = setTimeout(async () => {
      const ok = await checkUsernameAvailable(clean);
      setUsernameStatus(ok ? 'available' : 'taken');
    }, 350);
    return () => clearTimeout(timer);
  }, [username, checkUsernameAvailable]);

  const strength = getPasswordStrength(password);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const rl = checkClientRateLimit('auth_submit', 'register');
    if (!rl.allowed) return setError(rl.message || 'Too many registration attempts.');

    const nErr = validateDisplayName(displayName);
    if (nErr) return setError(nErr);
    const uErr = validateUsername(username);
    if (uErr) return setError(uErr);
    if (!consents.core_service_notice) {
      return setError('Please acknowledge the Privacy Notice and Terms of Service to continue.');
    }
    if (!consents.age_policy_ack) {
      return setError('Please confirm the Age & Children’s Data Policy statement to continue.');
    }

    if (isGoogleSetup) {
      setSubmitting(true);
      try {
        await completeGoogleProfile(displayName, username, consents);
        navigate(user?.emailVerified ? '/app/chats' : '/verify-email', { replace: true });
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to finish profile setup.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    const eErr = validateEmail(email);
    if (eErr) return setError(eErr);
    const pErr = validatePassword(password);
    if (pErr) return setError(pErr);
    if (password !== confirmPassword) return setError('Passwords do not match.');

    setSubmitting(true);
    try {
      await registerWithEmail({ displayName, username, email, password, consents });
      navigate('/verify-otp', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogle = async () => {
    setError(null);
    setSubmitting(true);
    try {
      const res = await loginWithGoogle();
      if (!res.needsSetup) {
        navigate('/app/chats', { replace: true });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title={isGoogleSetup ? 'Complete your profile' : 'Create your account'}
      subtitle={
        isGoogleSetup
          ? 'Pick a unique @username to finish setting up your HAXCHAT account.'
          : 'Join HAXCHAT and claim your unique @username.'
      }
    >
      {error && <AuthErrorAlert message={error} />}

      <form onSubmit={handleSubmit} className="space-y-4" noValidate>
        <div>
          <label htmlFor="reg-name" className="mb-1.5 block text-sm font-medium">
            Full Name
          </label>
          <input
            id="reg-name"
            type="text"
            autoComplete="name"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Your full name"
            className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
        </div>

        <div>
          <label htmlFor="reg-username" className="mb-1.5 block text-sm font-medium">
            Unique Username
          </label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[var(--text-muted)]">
              @
            </span>
            <input
              id="reg-username"
              type="text"
              autoComplete="username"
              value={username}
              onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
              placeholder="your_handle"
              maxLength={24}
              className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-8 pr-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          {usernameStatus === 'checking' && (
            <p className="mt-1 text-xs text-[var(--text-muted)]">Checking availability…</p>
          )}
          {usernameStatus === 'available' && (
            <p className="mt-1 text-xs text-[var(--accent)]">@{normalizeUsername(username)} is available</p>
          )}
          {usernameStatus === 'taken' && (
            <p className="mt-1 text-xs text-[var(--danger)]">That username is already taken.</p>
          )}
          {usernameStatus === 'invalid' && (
            <p className="mt-1 text-xs text-[var(--danger)]">{validateUsername(username)}</p>
          )}
        </div>

        {!isGoogleSetup && (
          <>
            <div>
              <label htmlFor="reg-email" className="mb-1.5 block text-sm font-medium">
                Email Address
              </label>
              <input
                id="reg-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="reg-password" className="mb-1.5 block text-sm font-medium">
                Password
              </label>
              <div className="relative">
                <input
                  id="reg-password"
                  type={showPass ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="At least 8 characters with numbers"
                  className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-3.5 pr-11 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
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
              {password && (
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex flex-1 gap-1" aria-hidden="true">
                    {[1, 2, 3, 4].map((level) => (
                      <span
                        key={level}
                        className={`h-1 flex-1 rounded-full ${
                          strength.score >= level ? 'bg-[var(--accent)]' : 'bg-[var(--border)]'
                        }`}
                      />
                    ))}
                  </div>
                  <span className="text-xs text-[var(--text-muted)]">{strength.label}</span>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="reg-confirm" className="mb-1.5 block text-sm font-medium">
                Confirm Password
              </label>
              <input
                id="reg-confirm"
                type={showPass ? 'text' : 'password'}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Re-enter your password"
                className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          </>
        )}

        {/* Compact DPDP Act 2023 Consent Section (zero-preselected, Select All option) */}
        <fieldset className="space-y-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5">
          <legend className="px-1 text-xs font-semibold uppercase tracking-wider text-[var(--text)]">
            Privacy &amp; Consent Choices
          </legend>

          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
            <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-[var(--text)]">
              <input
                type="checkbox"
                id="consent-select-all"
                checked={CONSENT_PURPOSES.every((p) => consents[p.id])}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setConsents(
                    CONSENT_PURPOSES.reduce(
                      (acc, p) => {
                        acc[p.id] = checked;
                        return acc;
                      },
                      {} as Record<ConsentPurposeId, boolean>,
                    ),
                  );
                }}
                className="h-4 w-4 shrink-0 rounded border-[var(--border)] accent-[var(--accent)]"
              />
              <span>Select all</span>
            </label>
            <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
              v{PRIVACY_NOTICE_VERSION}
            </span>
          </div>

          <div className="space-y-2 border-b border-[var(--border-subtle)] pb-3">
            <p className="text-[11px] font-semibold text-[var(--text-muted)]">Required</p>
            {CONSENT_PURPOSES.filter((p) => p.required).map((purpose) => (
              <label
                key={purpose.id}
                className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] px-2.5 py-2 text-xs transition hover:border-[var(--accent)]/40"
              >
                <input
                  type="checkbox"
                  id={`consent-${purpose.id}`}
                  checked={consents[purpose.id]}
                  onChange={(e) =>
                    setConsents((prev) => ({ ...prev, [purpose.id]: e.target.checked }))
                  }
                  className="h-4 w-4 shrink-0 rounded border-[var(--border)] accent-[var(--accent)]"
                />
                <span className="min-w-0 flex-1 font-medium text-[var(--text)]">
                  {purpose.title}
                </span>
                {purpose.id === 'core_service_notice' ? (
                  <span className="inline-flex shrink-0 items-center gap-2 text-[11px] font-semibold">
                    <Link
                      to="/privacy"
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-[var(--accent)] hover:underline whitespace-nowrap"
                    >
                      Privacy ↗
                    </Link>
                    <Link
                      to="/terms"
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="text-[var(--accent)] hover:underline whitespace-nowrap"
                    >
                      Terms ↗
                    </Link>
                  </span>
                ) : (
                  <Link
                    to="/privacy#children-policy"
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => e.stopPropagation()}
                    className="shrink-0 text-[11px] font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
                  >
                    Policy ↗
                  </Link>
                )}
              </label>
            ))}
          </div>

          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold text-[var(--text-muted)]">Optional</p>
            {CONSENT_PURPOSES.filter((p) => !p.required).map((purpose) => {
              const infoLinkMap: Record<string, { to: string; label: string }> = {
                promotional_comms: { to: '/privacy#withdrawal', label: 'Details' },
                contact_discovery: { to: '/privacy#contact-discovery', label: 'Details' },
                optional_analytics: { to: '/privacy#data-inventory', label: 'Details' },
                personalized_recommendations: { to: '/privacy#legal-basis', label: 'Details' },
              };
              const infoLink = infoLinkMap[purpose.id];
              return (
                <label
                  key={purpose.id}
                  className="flex cursor-pointer items-center gap-2.5 rounded-lg border border-transparent px-2 py-1.5 text-xs transition hover:border-[var(--border-subtle)] hover:bg-[var(--surface)]/60"
                >
                  <input
                    type="checkbox"
                    id={`consent-${purpose.id}`}
                    checked={consents[purpose.id]}
                    onChange={(e) =>
                      setConsents((prev) => ({ ...prev, [purpose.id]: e.target.checked }))
                    }
                    className="h-4 w-4 shrink-0 rounded border-[var(--border)] accent-[var(--accent)]"
                  />
                  <span className="min-w-0 flex-1 text-[var(--text)]">
                    {purpose.title.replace(/\s*\(Optional\)$/i, '')}
                  </span>
                  {infoLink && (
                    <Link
                      to={infoLink.to}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      className="shrink-0 text-[11px] font-semibold text-[var(--accent)] hover:underline whitespace-nowrap"
                    >
                      {infoLink.label} ↗
                    </Link>
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>

        <button
          type="submit"
          disabled={submitting}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {isGoogleSetup ? 'Save Profile & Continue' : 'Create Account'}
        </button>
      </form>

      {!isGoogleSetup && (
        <>
          <div className="my-5 flex items-center gap-3 text-xs text-[var(--text-muted)]">
            <span className="h-px flex-1 bg-[var(--border-subtle)]" />
            <span>or</span>
            <span className="h-px flex-1 bg-[var(--border-subtle)]" />
          </div>
          <GoogleButton onClick={() => void handleGoogle()} disabled={submitting} label="Continue with Google" />
          <p className="mt-6 text-center text-sm text-[var(--text-muted)]">
            Already have an account?{' '}
            <Link to="/login" className="font-semibold text-[var(--accent)] hover:underline">
              Login
            </Link>
          </p>
        </>
      )}
    </AuthShell>
  );
}

export function ForgotPasswordPage() {
  const { sendResetEmail } = useAuth();
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    const rl = checkClientRateLimit('auth_submit', 'reset');
    if (!rl.allowed) return setError(rl.message || 'Too many reset requests.');
    const eErr = validateEmail(email);
    if (eErr) return setError(eErr);

    setSubmitting(true);
    try {
      await sendResetEmail(email);
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShell
      title="Reset your password"
      subtitle="Enter your email address and we will send password reset instructions if an account matches."
    >
      {submitted ? (
        <div className="space-y-4">
          <div className="flex items-start gap-2.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--surface-2)] p-4 text-sm text-[var(--text)]">
            <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span>
              If an account exists for <strong>{email}</strong>, a password reset link has been sent. Please check your inbox and spam folder.
            </span>
          </div>
          <Link
            to="/login"
            className="flex min-h-[46px] w-full items-center justify-center rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)]"
          >
            Return to Login
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {error && (
            <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3 text-sm text-[var(--danger)]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
          )}
          <div>
            <label htmlFor="reset-email" className="mb-1.5 block text-sm font-medium">
              Email Address
            </label>
            <input
              id="reset-email"
              type="email"
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            disabled={submitting}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
          >
            {submitting && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            Send Reset Instructions
          </button>
          <p className="text-center text-sm text-[var(--text-muted)]">
            <Link to="/login" className="font-semibold text-[var(--accent)] hover:underline">
              Back to Login
            </Link>
          </p>
        </form>
      )}
    </AuthShell>
  );
}

export function VerifyEmailPage() {
  const { user, resendVerificationEmail, refreshUser, logout } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) {
      navigate('/login', { replace: true });
    } else if (user.emailVerified) {
      navigate('/app/chats', { replace: true });
    }
  }, [user, navigate]);

  const handleResend = async () => {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      await resendVerificationEmail();
      setMessage('Verification email sent. Check your inbox and spam folder.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification email.');
    } finally {
      setBusy(false);
    }
  };

  const handleRefresh = async () => {
    setError(null);
    setMessage(null);
    setBusy(true);
    try {
      const verified = await refreshUser();
      if (verified) {
        navigate('/app/chats', { replace: true });
      } else {
        setMessage('Your email is not verified yet. Open the verification link sent to your inbox first.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh verification status.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Verify your email address"
      subtitle={`We sent a verification link to ${user?.email || 'your email'}. Verification is required before messaging or calling.`}
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] p-4">
          <MailCheck className="h-6 w-6 shrink-0 text-[var(--accent)]" aria-hidden="true" />
          <div className="text-sm">
            <p className="font-semibold text-[var(--text)]">Status: Pending verification</p>
            <p className="text-xs text-[var(--text-muted)]">Click the link in your email, then refresh below.</p>
          </div>
        </div>

        {message && (
          <p role="status" className="rounded-xl bg-[var(--surface-2)] px-3.5 py-2.5 text-sm text-[var(--text)]">
            {message}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-xl bg-[var(--danger-bg)] px-3.5 py-2.5 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        <button
          type="button"
          onClick={() => void handleRefresh()}
          disabled={busy}
          className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-60"
        >
          <RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
          I&apos;ve Verified — Refresh Status
        </button>

        <button
          type="button"
          onClick={() => void handleResend()}
          disabled={busy}
          className="flex min-h-[46px] w-full items-center justify-center rounded-xl border border-[var(--border)] text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)] disabled:opacity-60"
        >
          Resend Verification Email
        </button>

        <button
          type="button"
          onClick={() => void logout().then(() => navigate('/login'))}
          className="w-full py-2 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
        >
          Sign out and use a different account
        </button>
      </div>
    </AuthShell>
  );
}
