import { ArrowLeft, ArrowRight, Check, Monitor, Moon, Sparkles, Sun } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import {
  DEFAULT_PRIVACY_SETTINGS,
  type PrivacySettings,
  type ThemePreference,
  type VisibilityOption,
} from '../lib/types';
import { validateDisplayName, validateUsername } from '../lib/validation';

const TOTAL_STEPS = 7;

export function OnboardingPage() {
  const { profile, updateProfileData, changeUsername } = useAuth();
  const { preference, setPreference } = useTheme();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [step, setStep] = useState(0);
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [username, setUsername] = useState(profile?.username || '');
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [searchable, setSearchable] = useState(profile?.searchable !== false);
  const [privacy, setPrivacy] = useState<PrivacySettings>(
    profile?.privacySettings || DEFAULT_PRIVACY_SETTINGS,
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleComplete = async () => {
    setError(null);
    const nameErr = validateDisplayName(displayName);
    if (nameErr) {
      setStep(1);
      return setError(nameErr);
    }
    const uErr = validateUsername(username);
    if (uErr) {
      setStep(2);
      return setError(uErr);
    }

    setSaving(true);
    try {
      if (profile && username.toLowerCase() !== profile.usernameLowercase) {
        await changeUsername(username);
      }
      await updateProfileData({
        displayName,
        photoURL,
        bio,
        searchable,
        privacySettings: privacy,
        onboardingCompleted: true,
      });
      showToast('Welcome to HAXCHAT! Your profile is ready.', 'success');
      navigate('/app/chats', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to finish setup.');
    } finally {
      setSaving(false);
    }
  };

  const next = () => {
    setError(null);
    if (step === 1) {
      const err = validateDisplayName(displayName);
      if (err) return setError(err);
    }
    if (step === 2) {
      const err = validateUsername(username);
      if (err) return setError(err);
    }
    setStep((s) => Math.min(TOTAL_STEPS - 1, s + 1));
  };

  const back = () => {
    setError(null);
    setStep((s) => Math.max(0, s - 1));
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]">
      <div className="w-full max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
        <div className="flex items-center justify-between">
          <HaxchatLogo size={28} showWordmark />
          <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
            Step {step + 1} of {TOTAL_STEPS}
          </span>
        </div>

        {/* Progress Bar */}
        <div className="mt-4 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg)]" aria-hidden="true">
          <div
            className="h-full rounded-full bg-[var(--accent)] transition-all duration-300"
            style={{ width: `${Math.round(((step + 1) / TOTAL_STEPS) * 100)}%` }}
          />
        </div>

        {error && (
          <p role="alert" className="mt-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-sm text-[var(--danger)]">
            {error}
          </p>
        )}

        <div className="mt-6 min-h-[220px]">
          {step === 0 && (
            <div className="space-y-4">
              <div className="inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent)]/14 text-[var(--accent)]">
                <Sparkles className="h-6 w-6" aria-hidden="true" />
              </div>
              <h1 className="font-display text-2xl font-bold tracking-tight">
                Welcome to HAXCHAT
              </h1>
              <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                Let&apos;s finish personalizing your profile in under a minute. Every optional step can be skipped and updated later in Settings.
              </p>
              <p className="text-xs text-[var(--text-muted)]">
                Connect Freely. Communicate Securely. · Powered by HackifyPro
              </p>
            </div>
          )}

          {step === 1 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold">Confirm your display name</h2>
              <p className="text-sm text-[var(--text-muted)]">
                This is the name contacts see in chats, calls, and communities.
              </p>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={60}
                placeholder="Your full name"
                className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-sm focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold">Confirm your @username</h2>
              <p className="text-sm text-[var(--text-muted)]">
                Your unique handle lets others find you without exposing your private email address.
              </p>
              <div className="relative">
                <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[var(--text-muted)]">@</span>
                <input
                  type="text"
                  value={username}
                  onChange={(e) => setUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
                  maxLength={24}
                  className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-8 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold">Profile picture (optional)</h2>
              <p className="text-sm text-[var(--text-muted)]">
                Paste an HTTPS image link, or leave empty to use your clean initials avatar.
              </p>
              <div className="flex items-center gap-4">
                <Avatar name={displayName || 'User'} photoURL={photoURL} size="lg" />
                <input
                  type="url"
                  value={photoURL}
                  onChange={(e) => setPhotoURL(e.target.value)}
                  placeholder="https://example.com/avatar.jpg"
                  className="min-h-[46px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold">Add a short bio (optional)</h2>
              <p className="text-sm text-[var(--text-muted)]">
                Share a sentence about yourself on your public handle card.
              </p>
              <textarea
                rows={4}
                maxLength={240}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Building, learning, and connecting on HAXCHAT…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
              />
              <p className="text-right text-xs text-[var(--text-muted)]">{bio.length}/240</p>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold">Basic privacy preferences</h2>
              <label className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5 text-sm">
                <span>Allow others to find me by search</span>
                <input
                  type="checkbox"
                  checked={searchable}
                  onChange={(e) => setSearchable(e.target.checked)}
                  className="h-4 w-4 accent-[var(--accent)]"
                />
              </label>
              <div className="flex items-center justify-between gap-4 text-sm">
                <span>Online status visibility</span>
                <select
                  value={privacy.onlineVisibility}
                  onChange={(e) => setPrivacy({ ...privacy, onlineVisibility: e.target.value as VisibilityOption })}
                  className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                >
                  <option value="everyone">Everyone</option>
                  <option value="contacts">Contacts</option>
                  <option value="nobody">Nobody</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-4 text-sm">
                <span>Story audience default</span>
                <select
                  value={privacy.storyAudience}
                  onChange={(e) => setPrivacy({ ...privacy, storyAudience: e.target.value as 'everyone' | 'private' })}
                  className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                >
                  <option value="everyone">Everyone</option>
                  <option value="private">Only me</option>
                </select>
              </div>
            </div>
          )}

          {step === 6 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold">Choose your theme</h2>
              <p className="text-sm text-[var(--text-muted)]">Pick how HAXCHAT looks on this device.</p>
              <div className="grid gap-3 sm:grid-cols-3">
                {(
                  [
                    ['dark', 'Dark', Moon],
                    ['light', 'Light', Sun],
                    ['system', 'System', Monitor],
                  ] as const
                ).map(([val, label, Icon]) => (
                  <button
                    key={val}
                    type="button"
                    onClick={() => setPreference(val as ThemePreference)}
                    className={`flex min-h-[80px] flex-col items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition ${
                      preference === val
                        ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                    {label}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="mt-6 flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-5">
          {step > 0 ? (
            <button
              type="button"
              onClick={back}
              disabled={saving}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-4 text-sm font-medium hover:bg-[var(--surface-2)]"
            >
              <ArrowLeft className="h-4 w-4" />
              Back
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void handleComplete()}
              disabled={saving}
              className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
            >
              Skip setup
            </button>
          )}

          <div className="flex items-center gap-2">
            {step >= 3 && step <= 5 && (
              <button
                type="button"
                onClick={next}
                className="min-h-[44px] rounded-xl px-4 text-sm font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                Skip
              </button>
            )}
            {step < TOTAL_STEPS - 1 ? (
              <button
                type="button"
                onClick={next}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]"
              >
                Next
                <ArrowRight className="h-4 w-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void handleComplete()}
                disabled={saving}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
              >
                <Check className="h-4 w-4" />
                {saving ? 'Saving…' : 'Enter HAXCHAT'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
