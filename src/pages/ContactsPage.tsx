import { collection, doc, getDoc, onSnapshot, query } from 'firebase/firestore';
import {
  Ban,
  BookUser,
  Copy,
  Edit3,
  MessageSquare,
  Phone,
  Search,
  Share2,
  ShieldCheck,
  User,
  UserPlus,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { recordConsentEvent } from '../lib/consentService';
import { useContactAliases } from '../lib/contactAliases';
import { db } from '../lib/firebase';
import { getBrowserPermissionRecoveryGuide } from '../lib/permissions';
import {
  hashPhoneSha256,
  normalizePickedPhone,
  supportsContactPickerApi,
} from '../lib/privacy';
import type { PhoneIndexEntry, UserChatMeta } from '../lib/types';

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

export function ContactsPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [recentChats, setRecentChats] = useState<UserChatMeta[]>([]);
  const [handleInput, setHandleInput] = useState('');

  // Privacy-first Find Contacts flow
  const [showFindContacts, setShowFindContacts] = useState(false);
  const [contactConsent, setContactConsent] = useState(false); // Zero preselected consent
  const [pickerLoading, setPickerLoading] = useState(false);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [matches, setMatches] = useState<MatchedContact[]>([]);
  const [renaming, setRenaming] = useState<UserChatMeta | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');

  const uid = user?.uid || '';
  const { aliases, resolveName, saveAlias, clearAlias } = useContactAliases(uid);
  const apiSupported = supportsContactPickerApi();

  useEffect(() => {
    if (!uid) return;
    const unsub = onSnapshot(query(collection(db, 'users', uid, 'chats')), (snap) => {
      const list = snap.docs
        .map((d) => d.data() as UserChatMeta)
        .sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
      setRecentChats(list);
    });
    return unsub;
  }, [uid]);

  const handlePickContacts = async () => {
    setPickerError(null);
    if (!contactConsent) {
      setPickerError('Please tick the consent box above before accessing device contacts.');
      return;
    }
    const nav = navigator as NavigatorWithContacts;
    if (!apiSupported || !nav.contacts) {
      setPickerError(
        'Your current browser does not support the Contact Picker API (supported primarily on Android Chrome/Edge). Use @username search or Share Profile Link instead.',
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

  const handleInviteContact = async (name: string) => {
    const inviteUrl = `https://haxchat.nileshbarela.site/u/${profile?.username || ''}`;
    const text = `Join me on HAXCHAT by HackifyPro: ${inviteUrl}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Invite to HAXCHAT', text, url: inviteUrl });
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
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <h1 className="font-display text-lg font-bold tracking-tight">Contacts</h1>
        <div className="flex items-center gap-2">
          <Link
            to="/app/contacts/find"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)]"
          >
            <BookUser className="h-3.5 w-3.5" /> Find Contacts
          </Link>
          <Link
            to="/app/blocked"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <Ban className="h-3.5 w-3.5" /> Blocked
          </Link>
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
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
              placeholder="Find manually by @username…"
              className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-10 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-sm font-semibold hover:border-[var(--accent)]"
          >
            Find
          </button>
        </form>

        {/* Privacy-First Phone Contact Discovery */}
        {showFindContacts && (
          <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-start gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <div className="text-sm">
                <h2 className="font-display text-base font-bold">Find Contacts on HAXCHAT</h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  Only the contacts you explicitly pick are hashed in your browser with SHA-256 and checked one-by-one against opted-in HAXCHAT members. Your full address book is <strong className="text-[var(--text)]">never uploaded</strong>, and non-user phone numbers are <strong className="text-[var(--text)]">never stored</strong>.
                </p>
              </div>
            </div>

            {!apiSupported && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs leading-relaxed text-[var(--text)]">
                <strong>Browser notice:</strong> The device Contact Picker API is not supported on this browser/OS (typically available on Android Chrome &amp; Edge). You can still add friends anytime via the <strong>@username search</strong> above or share your profile link from your Profile page.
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
                I consent to HAXCHAT temporarily hashing only the phone numbers I select in my browser solely to check if they match opted-in HAXCHAT accounts. I can withdraw contact discovery consent anytime in{' '}
                <Link to="/app/settings/privacy" className="text-[var(--accent)] hover:underline">
                  Settings → Privacy
                </Link>
                .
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
                <UserPlus className="h-4 w-4" />
                {pickerLoading ? 'Checking…' : 'Select Device Contacts'}
              </button>
              <button
                type="button"
                onClick={() => void handleInviteContact('your friend')}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
              >
                <Share2 className="h-4 w-4" /> Invite via Link
              </button>
            </div>

            {matches.length > 0 && (
              <div className="border-t border-[var(--border-subtle)] pt-4">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Results ({matches.length}) — held only in memory for this view
                </h3>
                <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                  {matches.map((m) => (
                    <li key={m.e164} className="flex items-center justify-between gap-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {m.matchedUser ? m.matchedUser.displayName : m.name}
                        </p>
                        <p className="truncate text-xs text-[var(--text-muted)]">
                          {m.matchedUser
                            ? `On HAXCHAT as @${m.matchedUser.username}`
                            : 'Not on HAXCHAT (not stored)'}
                        </p>
                      </div>
                      {m.matchedUser ? (
                        <button
                          type="button"
                          onClick={() =>
                            navigate(`/app/chats?start=${encodeURIComponent(m.matchedUser!.username)}`)
                          }
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)]"
                        >
                          <MessageSquare className="h-3.5 w-3.5" /> Message
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void handleInviteContact(m.name)}
                          className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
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
        )}

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Recent Conversations ({recentChats.length})
          </h2>
          {recentChats.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-[var(--text-muted)]">No contacts yet.</p>
              <Link
                to="/app/search"
                className="mt-3 inline-flex min-h-[40px] items-center rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
              >
                Discover People
              </Link>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
              {recentChats.map((c) => {
                const shownName = resolveName(c.peerUid, c.peerDisplayName);
                const isRenamed = Boolean(aliases[c.peerUid] && aliases[c.peerUid] !== c.peerDisplayName);
                return (
                  <li key={c.conversationId} className="flex items-center justify-between gap-3 py-3">
                    <Link to={`/app/profile/${c.peerUsername}`} className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar name={shownName} photoURL={c.peerPhotoURL} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{shownName}</p>
                        <p className="truncate text-xs text-[var(--text-muted)]">
                          @{c.peerUsername}{isRenamed ? ` · ${c.peerDisplayName}` : ''}
                        </p>
                      </div>
                    </Link>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRenaming(c);
                          setAliasDraft(aliases[c.peerUid] || c.peerDisplayName);
                        }}
                        aria-label={`Rename ${shownName}`}
                        title="Rename contact locally"
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/app/chats/${c.conversationId}`)}
                        aria-label={`Message ${shownName}`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:border-[var(--accent)]"
                      >
                        <MessageSquare className="h-4 w-4 text-[var(--accent)]" />
                      </button>
                      <button
                        type="button"
                        onClick={() => navigate(`/app/calls?target=${encodeURIComponent(c.peerUsername)}&type=voice`)}
                        aria-label={`Call ${shownName}`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:border-[var(--accent)]"
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                      <Link
                        to={`/app/profile/${c.peerUsername}`}
                        aria-label={`View ${shownName} profile`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:border-[var(--accent)]"
                      >
                        <User className="h-4 w-4" />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>

      {/* Rename Contact Modal (local alias) */}
      {renaming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              saveAlias(renaming.peerUid, aliasDraft);
              showToast(`Saved custom name for @${renaming.peerUsername}.`, 'success');
              setRenaming(null);
            }}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6"
          >
            <div>
              <h2 className="font-display text-lg font-bold">Rename Contact</h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Changes the name only on your side. Account name: {renaming.peerDisplayName} (@{renaming.peerUsername})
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
