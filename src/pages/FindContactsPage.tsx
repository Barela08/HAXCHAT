import { doc, getDoc } from 'firebase/firestore';
import {
  ArrowLeft,
  Copy,
  Edit3,
  MessageSquare,
  Phone,
  Search,
  Share2,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { recordConsentEvent } from '../lib/consentService';
import { useContactAliases } from '../lib/contactAliases';
import { db } from '../lib/firebase';
import { getBrowserPermissionRecoveryGuide } from '../lib/permissions';
import {
  SUPPORTED_COUNTRY_CODES,
  hashPhoneSha256,
  normalizePickedPhone,
  sanitizeLocalPhoneDigits,
  supportsContactPickerApi,
  validatePhoneNumber,
} from '../lib/privacy';
import type { PhoneIndexEntry } from '../lib/types';

interface MatchedContact {
  name: string;
  e164: string;
  matchedUser?: PhoneIndexEntry;
}

interface NavigatorWithContacts extends Navigator {
  contacts?: {
    select: (
      properties: string[],
      options?: { multiple?: boolean },
    ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
  };
}

export function FindContactsPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const uid = user?.uid || '';
  const { resolveName, saveAlias, clearAlias, aliases } = useContactAliases(uid);

  const [contactConsent, setContactConsent] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchedContact[]>([]);
  const [handleInput, setHandleInput] = useState('');

  // Direct Phone Number Lookup (works on desktop & mobile)
  const [phoneCountryCode, setPhoneCountryCode] = useState('+91');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [checkingPhone, setCheckingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneResult, setPhoneResult] = useState<MatchedContact | null>(null);

  // Rename Contact modal
  const [renaming, setRenaming] = useState<{ peerUid: string; originalName: string; username: string } | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');

  const apiSupported = supportsContactPickerApi();

  const lookupByE164 = async (display: string, e164: string): Promise<MatchedContact> => {
    const phoneHash = await hashPhoneSha256(e164);
    try {
      const snap = await getDoc(doc(db, 'phoneIndex', phoneHash));
      if (snap.exists()) {
        const entry = snap.data() as PhoneIndexEntry;
        if (entry.uid !== uid) {
          return { name: display, e164, matchedUser: entry };
        }
      }
    } catch {
      // Skip unreadable lookup silently
    }
    return { name: display, e164 };
  };

  const handleCheckSinglePhone = async (e: FormEvent) => {
    e.preventDefault();
    setPhoneError(null);
    setPhoneResult(null);
    const digits = sanitizeLocalPhoneDigits(phoneDigits);
    const vErr = validatePhoneNumber(phoneCountryCode, digits);
    if (vErr) {
      setPhoneError(vErr);
      return;
    }
    const e164 = `${phoneCountryCode}${digits}`;
    setCheckingPhone(true);
    try {
      const res = await lookupByE164(e164, e164);
      setPhoneResult(res);
      if (res.matchedUser) {
        showToast('Account found! You can message them directly.', 'success');
      } else {
        showToast('No opted-in HAXCHAT account found for this number.', 'info');
      }
    } catch {
      setPhoneError('Could not check that phone number right now.');
    } finally {
      setCheckingPhone(false);
    }
  };

  const handlePickContacts = async () => {
    setPickerError(null);
    if (!contactConsent) {
      setPickerError('Please tick the consent box above before accessing device contacts.');
      return;
    }
    const nav = navigator as NavigatorWithContacts;
    if (!apiSupported || !nav.contacts) {
      setPickerError(
        'Device Contact Picker is supported on Android Chrome/Edge. Use the Check Phone Number box above on this device.',
      );
      return;
    }
    setPickerLoading(true);
    try {
      const picked = await nav.contacts.select(['name', 'tel'], { multiple: true });
      if (uid) {
        await recordConsentEvent({
          uid,
          purposeId: 'contact_discovery',
          status: 'granted',
          action: 'grant',
          method: 'contacts_prompt',
        });
      }
      const results: MatchedContact[] = [];
      const seen = new Set<string>();
      for (const item of picked.slice(0, 50)) {
        const display = item.name?.[0] || 'Contact';
        for (const rawTel of item.tel || []) {
          const e164 = normalizePickedPhone(rawTel, phoneCountryCode);
          if (!e164 || seen.has(e164)) continue;
          seen.add(e164);
          results.push(await lookupByE164(display, e164));
        }
      }
      setMatches(results);
      if (results.length === 0) {
        showToast('No phone numbers were returned by the selector.', 'info');
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setPickerError(getBrowserPermissionRecoveryGuide('contacts'));
      } else {
        setPickerError('Contact selection was cancelled or unavailable on this device.');
      }
    } finally {
      setPickerLoading(false);
    }
  };

  const handleMessageMatched = (m: MatchedContact) => {
    if (!m.matchedUser) return;
    // Save their phonebook name locally if user hasn't already set a custom alias
    if (
      m.name &&
      m.name !== m.e164 &&
      m.name !== 'Contact' &&
      !aliases[m.matchedUser.uid]
    ) {
      saveAlias(m.matchedUser.uid, m.name);
    }
    navigate(`/app/chats?start=${encodeURIComponent(m.matchedUser.username)}`);
  };

  const openRename = (entry: PhoneIndexEntry, fallbackLocal?: string) => {
    setRenaming({
      peerUid: entry.uid,
      originalName: entry.displayName,
      username: entry.username,
    });
    setAliasDraft(aliases[entry.uid] || fallbackLocal || entry.displayName);
  };

  const handleSaveRename = (e: FormEvent) => {
    e.preventDefault();
    if (!renaming) return;
    saveAlias(renaming.peerUid, aliasDraft);
    showToast(`Name saved locally for @${renaming.username}.`, 'success');
    setRenaming(null);
  };

  const handleInvite = async (name: string) => {
    const url = `https://haxchat.nileshbarela.site/u/${profile?.username || ''}`;
    const text = `Join me on HAXCHAT by HackifyPro: ${url}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Invite to HAXCHAT', text, url });
      } else {
        await navigator.clipboard.writeText(text);
        showToast(`Invite message for ${name} copied.`, 'success');
      }
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        showToast(`Invite message for ${name} copied.`, 'success');
      } catch {
        showToast('Could not copy invite link.', 'error');
      }
    }
  };

  const renderMatchRow = (m: MatchedContact) => {
    const entry = m.matchedUser;
    const shownName = entry
      ? resolveName(entry.uid, m.name && m.name !== m.e164 ? m.name : entry.displayName)
      : m.name;

    return (
      <li key={m.e164} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          {entry && <Avatar name={shownName} photoURL={entry.photoURL} size="sm" />}
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-[var(--text)]">{shownName}</p>
            <p className="truncate text-xs text-[var(--text-muted)]">
              {entry ? (
                <>
                  On HAXCHAT · @{entry.username}
                  {aliases[entry.uid] && aliases[entry.uid] !== entry.displayName
                    ? ` (Account: ${entry.displayName})`
                    : ''}
                </>
              ) : (
                'Not on HAXCHAT yet'
              )}
            </p>
          </div>
        </div>
        {entry ? (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => openRename(entry, m.name !== m.e164 ? m.name : undefined)}
              aria-label={`Rename ${shownName}`}
              title="Rename contact locally"
              className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <Edit3 className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleMessageMatched(m)}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)]"
            >
              <MessageSquare className="h-3.5 w-3.5" /> Message Now
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => void handleInvite(m.name)}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
          >
            <Copy className="h-3.5 w-3.5" /> Invite
          </button>
        )}
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => navigate('/app/contacts')}
          aria-label="Back to Contacts"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight">Find Contacts</h1>
          <p className="text-xs text-[var(--text-muted)]">Message directly by phone number &amp; save custom names</p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-2xl space-y-6 p-4 sm:p-6">
        {/* Direct Phone Number Check — works on desktop & mobile */}
        <section className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex items-center gap-2">
            <Phone className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold">Check by Phone Number</h2>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Enter a mobile number to find their HAXCHAT account and send a direct message right away. Raw numbers are hashed in your browser and never stored.
          </p>
          <form onSubmit={handleCheckSinglePhone} className="flex flex-col gap-2 sm:flex-row">
            <div className="flex flex-1 gap-2">
              <select
                aria-label="Country code"
                value={phoneCountryCode}
                onChange={(e) => setPhoneCountryCode(e.target.value)}
                className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 text-sm"
              >
                {SUPPORTED_COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>{c.code}</option>
                ))}
              </select>
              <input
                type="tel"
                inputMode="numeric"
                value={phoneDigits}
                onChange={(e) => setPhoneDigits(sanitizeLocalPhoneDigits(e.target.value))}
                placeholder={phoneCountryCode === '+91' ? '10-digit mobile number' : 'Phone number'}
                className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 font-mono-tabular text-sm focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={checkingPhone}
              className="min-h-[44px] shrink-0 rounded-xl bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              {checkingPhone ? 'Checking…' : 'Check Number'}
            </button>
          </form>
          {phoneError && (
            <p role="alert" className="rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">
              {phoneError}
            </p>
          )}
          {phoneResult && (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3.5">
              {renderMatchRow(phoneResult)}
            </ul>
          )}
        </section>

        {/* Manual @username lookup */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = handleInput.trim().replace(/^@+/, '');
            if (clean) navigate(`/app/profile/${encodeURIComponent(clean)}`);
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              placeholder="Or search directly by @username…"
              className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-10 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <button type="submit" className="min-h-[44px] rounded-xl bg-[var(--surface-2)] px-4 text-sm font-semibold hover:border-[var(--accent)]">
            Find
          </button>
        </form>

        {/* Privacy-first Device Contact Picker */}
        <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <div className="text-xs leading-relaxed text-[var(--text-muted)]">
              <h2 className="font-display text-base font-bold text-[var(--text)]">Select from Device Contacts</h2>
              <p className="mt-1">
                Only phone numbers you explicitly pick are hashed in your browser and matched against opted-in HAXCHAT accounts. Your full address book is <strong className="text-[var(--text)]">never uploaded</strong> and non-user numbers are <strong className="text-[var(--text)]">never stored</strong>.
              </p>
            </div>
          </div>

          {!apiSupported && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-[var(--text)]">
              <strong>Browser notice:</strong> Contact Picker API is available on Android Chrome &amp; Edge. On this browser, use <strong>Check by Phone Number</strong> above.
            </div>
          )}

          <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3 text-xs leading-relaxed text-[var(--text-muted)]">
            <input
              type="checkbox"
              checked={contactConsent}
              onChange={(e) => setContactConsent(e.target.checked)}
              className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)]"
            />
            <span>
              I allow HAXCHAT to match only the phone numbers I select to find opted-in accounts. Manage anytime in{' '}
              <Link to="/app/settings/permissions" className="text-[var(--accent)] hover:underline">Settings → Permissions</Link>.
            </span>
          </label>

          {pickerError && (
            <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
              {pickerError}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handlePickContacts()}
              disabled={pickerLoading || !apiSupported}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              {pickerLoading ? 'Checking…' : 'Select Device Contacts'}
            </button>
            <button
              type="button"
              onClick={() => void handleInvite('your friend')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" /> Invite via Link
            </button>
          </div>

          {matches.length > 0 && (
            <div className="border-t border-[var(--border-subtle)] pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Matches ({matches.length})
              </h3>
              <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                {matches.map((m) => renderMatchRow(m))}
              </ul>
            </div>
          )}
        </section>
      </div>

      {/* Rename Contact Modal */}
      {renaming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleSaveRename} role="dialog" aria-modal="true" className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div>
              <h2 className="font-display text-lg font-bold">Rename Contact</h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Only visible to you on your HAXCHAT account. Original: {renaming.originalName} (@{renaming.username})
              </p>
            </div>
            <input
              type="text"
              autoFocus
              maxLength={60}
              value={aliasDraft}
              onChange={(e) => setAliasDraft(e.target.value)}
              placeholder="Enter custom name…"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex flex-wrap justify-end gap-2">
              {aliases[renaming.peerUid] && (
                <button
                  type="button"
                  onClick={() => {
                    clearAlias(renaming.peerUid);
                    showToast('Reset to original account name.', 'info');
                    setRenaming(null);
                  }}
                  className="mr-auto min-h-[38px] rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => setRenaming(null)}
                className="min-h-[38px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
