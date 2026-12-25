import { doc, getDoc } from 'firebase/firestore';
import { AtSign, Check, Loader2, Lock, Search, UserPlus, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useContactAliases } from '../lib/contactAliases';
import { db } from '../lib/firebase';
import type { StoryAudience, UsernameReservation } from '../lib/types';
import { Avatar } from './Avatar';
import type { StoryAudienceContact } from './StoryPrivacyModal';

export const MAX_STORY_MENTIONS = 20;

export interface StoryMentionSelection {
  uids: string[];
  usernames: string[];
}

interface StoryMentionModalProps {
  open: boolean;
  ownerUid: string;
  title?: string;
  subtitle?: string;
  audience: StoryAudience;
  contacts: StoryAudienceContact[];
  value: StoryMentionSelection;
  onClose: () => void;
  onSave: (next: StoryMentionSelection) => Promise<void> | void;
}

export function StoryMentionModal({
  open,
  ownerUid,
  title = 'Mention People',
  subtitle = 'Only you can see who you mention. Tagged people can mention you back.',
  audience,
  contacts,
  value,
  onClose,
  onSave,
}: StoryMentionModalProps) {
  const { resolveName } = useContactAliases(ownerUid);
  const [selectedMap, setSelectedMap] = useState<Map<string, string>>(new Map());
  const [extraUsers, setExtraUsers] = useState<StoryAudienceContact[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchingUsername, setSearchingUsername] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const map = new Map<string, string>();
    const contactByUid = new Map<string, StoryAudienceContact>();
    contacts.forEach((c) => contactByUid.set(c.uid, c));

    value.uids.forEach((id, idx) => {
      if (!id || id === ownerUid) return;
      const fromValue = value.usernames[idx];
      const fromContact = contactByUid.get(id)?.username;
      const username = (fromValue || fromContact || '').trim();
      if (/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
        map.set(id, username);
      }
    });
    setSelectedMap(map);
    setSearchQuery('');
    setLookupError(null);
    setSaveError(null);
  }, [open, ownerUid, contacts, value.uids, value.usernames]);

  const allPeople = useMemo(() => {
    const map = new Map<string, StoryAudienceContact>();
    for (const c of contacts) {
      if (c.uid && c.uid !== ownerUid) map.set(c.uid, c);
    }
    for (const c of extraUsers) {
      if (c.uid && c.uid !== ownerUid && !map.has(c.uid)) map.set(c.uid, c);
    }
    // Ensure already-mentioned people outside contacts still appear as removable chips/rows
    selectedMap.forEach((username, uid) => {
      if (uid && uid !== ownerUid && !map.has(uid)) {
        map.set(uid, { uid, username, displayName: username });
      }
    });
    return Array.from(map.values());
  }, [contacts, extraUsers, ownerUid, selectedMap]);

  const filteredPeople = useMemo(() => {
    const q = searchQuery.trim().replace(/^@/, '').toLowerCase();
    if (!q) return allPeople;
    return allPeople.filter((p) => {
      const display = resolveName(p.uid, p.displayName).toLowerCase();
      return display.includes(q) || p.username.toLowerCase().includes(q);
    });
  }, [allPeople, searchQuery, resolveName]);

  const togglePerson = (person: StoryAudienceContact) => {
    setSaveError(null);
    if (!/^[a-zA-Z0-9_]{3,24}$/.test(person.username)) return;
    setSelectedMap((prev) => {
      const next = new Map(prev);
      if (next.has(person.uid)) {
        next.delete(person.uid);
      } else {
        if (next.size >= MAX_STORY_MENTIONS) {
          setSaveError(`You can mention up to ${MAX_STORY_MENTIONS} people per update.`);
          return prev;
        }
        next.set(person.uid, person.username);
      }
      return next;
    });
  };

  const removeUid = (targetUid: string) => {
    setSaveError(null);
    setSelectedMap((prev) => {
      const next = new Map(prev);
      next.delete(targetUid);
      return next;
    });
  };

  const handleLookupByUsername = async () => {
    const clean = searchQuery.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(clean)) {
      setLookupError('Enter a valid username (3–24 letters, numbers, or _).');
      return;
    }
    setLookupError(null);
    setSearchingUsername(true);
    try {
      const snap = await getDoc(doc(db, 'usernames', clean));
      if (!snap.exists()) {
        setLookupError(`No HAXCHAT user found for @${clean}.`);
        return;
      }
      const data = snap.data() as UsernameReservation;
      if (data.uid === ownerUid) {
        setLookupError("You can't mention yourself.");
        return;
      }
      if (!/^[a-zA-Z0-9_]{3,24}$/.test(data.username)) {
        setLookupError('Invalid username record.');
        return;
      }
      const contact: StoryAudienceContact = {
        uid: data.uid,
        username: data.username,
        displayName: data.displayName,
        photoURL: data.photoURL,
      };
      setExtraUsers((prev) =>
        prev.some((p) => p.uid === data.uid) ? prev : [contact, ...prev],
      );
      setSelectedMap((prev) => {
        if (prev.has(data.uid)) return prev;
        if (prev.size >= MAX_STORY_MENTIONS) {
          setSaveError(`You can mention up to ${MAX_STORY_MENTIONS} people per update.`);
          return prev;
        }
        const next = new Map(prev);
        next.set(data.uid, data.username);
        return next;
      });
      setSearchQuery('');
    } catch {
      setLookupError('Could not look up that username right now.');
    } finally {
      setSearchingUsername(false);
    }
  };

  const handleSubmit = async () => {
    setSaveError(null);
    const uids: string[] = [];
    const usernames: string[] = [];
    selectedMap.forEach((username, uid) => {
      if (uid && uid !== ownerUid && /^[a-zA-Z0-9_]{3,24}$/.test(username) && uids.length < MAX_STORY_MENTIONS) {
        uids.push(uid);
        usernames.push(username);
      }
    });

    setSaving(true);
    try {
      await onSave({ uids, usernames });
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save mentions.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const selectedEntries = Array.from(selectedMap.entries());

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-display text-base font-bold">
              <AtSign className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              <span className="truncate">{title}</span>
            </h2>
            <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">{subtitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3.5 overflow-y-auto p-5">
          {audience === 'private' && (
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-[11px] text-amber-200">
              <Lock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
              <span>
                This update is set to <strong>Only me</strong>. Change privacy if you want mentioned people to view it.
              </span>
            </div>
          )}
          {(audience === 'only' || audience === 'except') && (
            <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
              Mentioned people will automatically be allowed to view this update.
            </p>
          )}

          {selectedEntries.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                  Mentioned ({selectedEntries.length}/{MAX_STORY_MENTIONS})
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedMap(new Map());
                    setSaveError(null);
                  }}
                  className="text-[11px] font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  Clear all
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {selectedEntries.map(([uid, username]) => (
                  <button
                    key={uid}
                    type="button"
                    onClick={() => removeUid(uid)}
                    className="inline-flex items-center gap-1 rounded-full border border-[var(--accent)]/40 bg-[var(--accent)]/15 px-2.5 py-1 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/25"
                    title="Remove mention"
                  >
                    <span>@{username}</span>
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5">
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value);
                    setLookupError(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleLookupByUsername();
                    }
                  }}
                  placeholder="Search contact or @username…"
                  className="min-h-[38px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-xs text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
              <button
                type="button"
                disabled={searchingUsername || !searchQuery.trim()}
                onClick={() => void handleLookupByUsername()}
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-45"
              >
                {searchingUsername ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <UserPlus className="h-3.5 w-3.5" />
                )}
                Tag
              </button>
            </div>

            {lookupError && (
              <p className="text-[11px] text-[var(--danger)]">{lookupError}</p>
            )}

            {filteredPeople.length === 0 ? (
              <p className="py-4 text-center text-xs text-[var(--text-muted)]">
                {allPeople.length === 0
                  ? 'No contacts yet. Type any @username above and tap Tag.'
                  : 'No matching contacts. Tap Tag to find by @username.'}
              </p>
            ) : (
              <ul className="max-h-56 divide-y divide-[var(--border-subtle)] overflow-y-auto pr-0.5">
                {filteredPeople.map((person) => {
                  const checked = selectedMap.has(person.uid);
                  const name = resolveName(person.uid, person.displayName);
                  return (
                    <li key={person.uid}>
                      <button
                        type="button"
                        onClick={() => togglePerson(person)}
                        className="flex w-full items-center gap-2.5 py-2 text-left transition hover:bg-[var(--surface-2)]/60"
                      >
                        <Avatar name={name} photoURL={person.photoURL} size="xs" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-semibold text-[var(--text)]">
                            {name}
                          </p>
                          <p className="truncate text-[10px] text-[var(--text-muted)]">
                            @{person.username}
                          </p>
                        </div>
                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition ${
                            checked
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'border-[var(--border)] bg-[var(--surface)]'
                          }`}
                        >
                          {checked && <Check className="h-3 w-3" />}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {saveError && (
            <p role="alert" className="rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">
              {saveError}
            </p>
          )}
        </div>

        <div className="flex items-center gap-2 border-t border-[var(--border-subtle)] px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[42px] flex-1 rounded-xl border border-[var(--border)] text-sm font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSubmit()}
            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save Mentions
          </button>
        </div>
      </div>
    </div>
  );
}
