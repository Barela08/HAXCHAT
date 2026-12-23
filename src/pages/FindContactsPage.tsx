import { doc, getDoc } from 'firebase/firestore';
import {
  ArrowLeft,
  Copy,
  MessageSquare,
  Search,
  Share2,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { recordConsentEvent } from '../lib/consentService';
import { db } from '../lib/firebase';
import { getBrowserPermissionRecoveryGuide } from '../lib/permissions';
import {
  hashPhoneSha256,
  normalizePickedPhone,
  supportsContactPickerApi,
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

  const [contactConsent, setContactConsent] = useState(false); // Zero preselected consent
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchedContact[]>([]);
  const [handleInput, setHandleInput] = useState('');

  const uid = user?.uid || '';
  const apiSupported = supportsContactPickerApi();

  const handlePickContacts = async () => {
    setPickerError(null);
    if (!contactConsent) {
      setPickerError('Please tick the consent box above before accessing device contacts.');
      return;
    }
    const nav = navigator as NavigatorWithContacts;
    if (!apiSupported || !nav.contacts) {
      setPickerError(
        'Your current browser does not support the Contact Picker API (primarily Android Chrome/Edge). Use @username search or Share Profile Link instead.',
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
          const e164 = normalizePickedPhone(rawTel, '+91');
          if (!e164 || seen.has(e164)) continue;
          seen.add(e164);
          const phoneHash = await hashPhoneSha256(e164);
          try {
            const snap = await getDoc(doc(db, 'phoneIndex', phoneHash));
            if (snap.exists()) {
              const entry = snap.data() as PhoneIndexEntry;
              if (entry.uid !== uid) {
                results.push({ name: display, e164, matchedUser: entry });
                continue;
              }
            }
          } catch {
            // Skip unreadable lookup silently
          }
          results.push({ name: display, e164 });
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
          <p className="text-xs text-[var(--text-muted)]">Privacy-first SHA-256 discovery</p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-2xl space-y-6 p-4 sm:p-6">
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
              placeholder="Search directly by @username…"
              className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-10 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <button type="submit" className="min-h-[44px] rounded-xl bg-[var(--surface-2)] px-4 text-sm font-semibold hover:border-[var(--accent)]">
            Find
          </button>
        </form>

        <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <div className="text-xs leading-relaxed text-[var(--text-muted)]">
              <h2 className="font-display text-base font-bold text-[var(--text)]">Check Selected Device Contacts</h2>
              <p className="mt-1">
                Only phone numbers you explicitly pick are hashed in your browser using SHA-256 and checked one-by-one against opted-in HAXCHAT users. Your address book is <strong className="text-[var(--text)]">never uploaded</strong> and non-user numbers are <strong className="text-[var(--text)]">never stored</strong>.
              </p>
            </div>
          </div>

          {!apiSupported && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-[var(--text)]">
              <strong>Browser notice:</strong> Contact Picker API is not supported in this browser (typically Android Chrome/Edge). Use <strong>@username search</strong> above or share your profile link instead.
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
              I consent to HAXCHAT temporarily hashing only the contacts I select solely to check if they match opted-in HAXCHAT accounts. I can withdraw consent anytime in{' '}
              <Link to="/app/settings/privacy" className="text-[var(--accent)] hover:underline">Settings → Privacy</Link>.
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
                Matches ({matches.length}) — in-memory only
              </h3>
              <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                {matches.map((m) => (
                  <li key={m.e164} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">
                        {m.matchedUser ? m.matchedUser.displayName : m.name}
                      </p>
                      <p className="truncate text-xs text-[var(--text-muted)]">
                        {m.matchedUser ? `@${m.matchedUser.username}` : 'Not on HAXCHAT (not stored)'}
                      </p>
                    </div>
                    {m.matchedUser ? (
                      <button
                        type="button"
                        onClick={() => navigate(`/app/chats?start=${encodeURIComponent(m.matchedUser!.username)}`)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)]"
                      >
                        <MessageSquare className="h-3.5 w-3.5" /> Message
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleInvite(m.name)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                      >
                        <Copy className="h-3.5 w-3.5" /> Invite
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
