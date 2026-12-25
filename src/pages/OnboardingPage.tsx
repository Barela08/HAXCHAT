import { ArrowLeft, ArrowRight, Check, Monitor, Moon, Sparkles, Sun } from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AvatarUpload } from '../components/AvatarUpload';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { useToast } from '../contexts/ToastContext';
import { recordConsentEvent } from '../lib/consentService';
import { sendAndLogEmail } from '../lib/emailService';
import {
  SUPPORTED_COUNTRY_CODES,
  sanitizeLocalPhoneDigits,
  validatePhoneNumber,
} from '../lib/privacy';
import {
  DEFAULT_PRIVACY_SETTINGS,
  type PrivacySettings,
  type ThemePreference,
  type VisibilityOption,
} from '../lib/types';
import { validateDisplayName, validateUsername } from '../lib/validation';

const TOTAL_STEPS = 8;

export function OnboardingPage() {
  const { user, profile, privateInfo, updateProfileData, updatePhoneInfo, changeUsername } = useAuth();
  const { preference, setPreference } = useTheme();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [step, setStep] = useState(0);
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [username, setUsername] = useState(profile?.username || '');
  const [phoneCountryCode, setPhoneCountryCode] = useState(privateInfo?.phoneCountryCode || '+91');
  const [phoneLocal, setPhoneLocal] = useState(privateInfo?.phoneNumber || '');
  const [allowPhoneDiscovery, setAllowPhoneDiscovery] = useState(false); // Zero preselected consent
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [searchable, setSearchable] = useState(profile?.searchable ?? true);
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
        privacySettings: {
          ...privacy,
          phoneVisibility: 'nobody',
        },
        onboardingCompleted: true,
      });
      const digits = sanitizeLocalPhoneDigits(phoneLocal);
      if (digits && !validatePhoneNumber(phoneCountryCode, digits)) {
        await updatePhoneInfo({
          countryCode: phoneCountryCode,
          phoneNumber: digits,
          phoneVisibility: 'nobody',
          indexForDiscovery: allowPhoneDiscovery,
        });
        if (user?.uid && allowPhoneDiscovery) {
          await recordConsentEvent({
            uid: user.uid,
            purposeId: 'contact_discovery',
            status: 'granted',
            action: 'grant',
            method: 'contacts_prompt',
          });
        }
      }
      if (user?.email) {
        void sendAndLogEmail(user, {
          category: 'welcome',
          toEmail: user.email,
          recipientName: displayName.trim() || username.trim() || 'there',
          subject: 'Welcome to HAXCHAT!',
        }).catch(() => {
          // Best-effort welcome email; never block onboarding completion
        });
      }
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
    if (step === 3 && phoneLocal.trim()) {
      const pErr = validatePhoneNumber(phoneCountryCode, phoneLocal);
      if (pErr) return setError(pErr);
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
              <h2 className="font-display text-xl font-bold">Connect with your contacts (optional)</h2>
              <p className="text-sm text-[var(--text-muted)]">
                Optionally add your mobile number so you can manage contact matching later. Your number is kept private and <strong className="text-[var(--text)]">never shown publicly</strong>. No SMS verification is required.
              </p>
              <div className="flex gap-2">
                <select
                  aria-label="Country code"
                  value={phoneCountryCode}
                  onChange={(e) => setPhoneCountryCode(e.target.value)}
                  className="min-h-[46px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 text-sm"
                >
                  {SUPPORTED_COUNTRY_CODES.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.code}
                    </option>
                  ))}
                </select>
                <input
                  type="tel"
                  inputMode="numeric"
                  value={phoneLocal}
                  onChange={(e) => setPhoneLocal(sanitizeLocalPhoneDigits(e.target.value))}
                  placeholder={phoneCountryCode === '+91' ? '10-digit mobile number' : 'Phone number'}
                  maxLength={15}
                  className="min-h-[46px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 font-mono-tabular text-sm focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3 text-xs leading-relaxed text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={allowPhoneDiscovery}
                  onChange={(e) => setAllowPhoneDiscovery(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
                />
                <span>
                  <strong className="text-[var(--text)]">Optional:</strong> Store a one-way SHA-256 hash of this number so opted-in contacts can find my @username. Leaving this unchecked keeps your number completely unsearchable.
                </span>
              </label>
              <button
                type="button"
                onClick={() => {
                  setPhoneLocal('');
                  setAllowPhoneDiscovery(false);
                  setError(null);
                  setStep(4);
                }}
                className="text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
              >
                Skip for now
              </button>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold">Profile photo (optional)</h2>
              <p className="text-sm text-[var(--text-muted)]">
                Upload a picture from your device, or skip to use your clean initials avatar.
              </p>
              <AvatarUpload
                name={displayName || 'User'}
                value={photoURL}
                onChange={setPhotoURL}
                size="lg"
              />
            </div>
          )}

          {step === 5 && (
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

          {step === 6 && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold">Basic privacy preferences</h2>
              <label className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5 text-sm">
                <span>Allow others to find me by @username search</span>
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
                  <option value="contacts">Contacts (default)</option>
                  <option value="nobody">Nobody</option>
                  <option value="everyone">Everyone</option>
                </select>
              </div>
              <div className="flex items-center justify-between gap-4 text-sm">
                <span>Last seen visibility</span>
                <select
                  value={privacy.lastSeenVisibility}
                  onChange={(e) => setPrivacy({ ...privacy, lastSeenVisibility: e.target.value as VisibilityOption })}
                  className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                >
                  <option value="nobody">Nobody (default)</option>
                  <option value="contacts">Contacts</option>
                  <option value="everyone">Everyone</option>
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

          {step === 7 && (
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
            {step >= 4 && step <= 6 && (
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
