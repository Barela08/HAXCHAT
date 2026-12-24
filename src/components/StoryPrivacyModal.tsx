import { doc, getDoc } from 'firebase/firestore';
import {
  Check,
  Globe,
  Loader2,
  Lock,
  Search,
  UserCheck,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useContactAliases } from '../lib/contactAliases';
import { db } from '../lib/firebase';
import type { StoryAudience, UsernameReservation } from '../lib/types';
import { Avatar } from './Avatar';

export interface StoryAudienceContact {
  uid: string;
  username: string;
  displayName: string;
  photoURL?: string;
}

export interface StoryPrivacySelection {
  audience: StoryAudience;
  allowedUids: string[];
  excludedUids: string[];
}

interface StoryPrivacyModalProps {
  open: boolean;
  ownerUid: string;
  title?: string;
  contacts: StoryAudienceContact[];
  value: StoryPrivacySelection;
  onClose: () => void;
  onSave: (next: StoryPrivacySelection) => Promise<void> | void;
}

const AUDIENCE_OPTIONS: Array<{
  id: StoryAudience;
  label: string;
  description: string;
  icon: typeof Globe;
}> = [
  {
    id: 'everyone',
    label: 'Everyone',
    description: 'Anyone on HAXCHAT can view this update.',
    icon: Globe,
  },
  {
    id: 'except',
    label: 'Hide from…',
    description: 'Show to everyone except selected people.',
    icon: UserMinus,
  },
  {
    id: 'only',
    label: 'Only share with…',
    description: 'Only selected people can view this update.',
    icon: UserCheck,
  },
  {
    id: 'private',
    label: 'Only me',
    description: 'Keep this update visible only to you.',
    icon: Lock,
  },
];

export function StoryPrivacyModal({
  open,
  ownerUid,
  title = 'Update View Privacy',
  contacts,
  value,
  onClose,
  onSave,
}: StoryPrivacyModalProps) {
  const { resolveName } = useContactAliases(ownerUid);
  const [audience, setAudience] = useState<StoryAudience>(value.audience);
  const [selectedAllowed, setSelectedAllowed] = useState<string[]>(value.allowedUids);
  const [selectedExcluded, setSelectedExcluded] = useState<string[]>(value.excludedUids);
  const [extraUsers, setExtraUsers] = useState<StoryAudienceContact[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchingUsername, setSearchingUsername] = useState(false);
  const [lookupError, setLookupError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setAudience(value.audience);
    setSelectedAllowed(value.allowedUids);
    setSelectedExcluded(value.excludedUids);
    setSearchQuery('');
    setLookupError(null);
    setSaveError(null);
  }, [open, value.audience, value.allowedUids, value.excludedUids]);

  const allPeople = useMemo(() => {
    const map = new Map<string, StoryAudienceContact>();
    for (const c of contacts) {
      if (c.uid && c.uid !== ownerUid) map.set(c.uid, c);
    }
    for (const c of extraUsers) {
      if (c.uid && c.uid !== ownerUid && !map.has(c.uid)) map.set(c.uid, c);
    }
    return Array.from(map.values());
  }, [contacts, extraUsers, ownerUid]);

  const activeList = audience === 'only' ? selectedAllowed : selectedExcluded;
  const setActiveList = (updater: (prev: string[]) => string[]) => {
    if (audience === 'only') setSelectedAllowed(updater);
    else if (audience === 'except') setSelectedExcluded(updater);
  };

  const filteredPeople = useMemo(() => {
    const q = searchQuery.trim().replace(/^@/, '').toLowerCase();
    if (!q) return allPeople;
    return allPeople.filter((p) => {
      const display = resolveName(p.uid, p.displayName).toLowerCase();
      return display.includes(q) || p.username.toLowerCase().includes(q);
    });
  }, [allPeople, searchQuery, resolveName]);

  const toggleUid = (targetUid: string) => {
    setSaveError(null);
    setActiveList((prev) =>
      prev.includes(targetUid)
        ? prev.filter((id) => id !== targetUid)
        : prev.length >= 100
          ? prev
          : [...prev, targetUid],
    );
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
        setLookupError("You can't add yourself to this list.");
        return;
      }
      setExtraUsers((prev) =>
        prev.some((p) => p.uid === data.uid)
          ? prev
          : [
              {
                uid: data.uid,
                username: data.username,
                displayName: data.displayName,
                photoURL: data.photoURL,
              },
              ...prev,
            ],
      );
      setActiveList((prev) => (prev.includes(data.uid) || prev.length >= 100 ? prev : [...prev, data.uid]));
      setSearchQuery('');
    } catch {
      setLookupError('Could not look up that username right now.');
    } finally {
      setSearchingUsername(false);
    }
  };

  const handleSubmit = async () => {
    setSaveError(null);
    if (audience === 'only' && selectedAllowed.length === 0) {
      setSaveError('Select at least 1 person, or switch to "Only me".');
      return;
    }
    setSaving(true);
    try {
      await onSave({
        audience,
        allowedUids: audience === 'only' ? selectedAllowed.slice(0, 100) : [],
        excludedUids: audience === 'except' ? selectedExcluded.slice(0, 100) : [],
      });
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save privacy settings.');
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  const showPicker = audience === 'only' || audience === 'except';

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
          <h2 className="font-display text-base font-bold">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <div className="space-y-2">
            {AUDIENCE_OPTIONS.map((opt) => {
              const Icon = opt.icon;
              const selected = audience === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setAudience(opt.id);
                    setSaveError(null);
                  }}
                  className={`flex w-full items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition ${
                    selected
                      ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                      : 'border-[var(--border)] bg-[var(--bg)] hover:border-[var(--accent)]/50'
                  }`}
                >
                  <span
                    className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      selected
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[var(--text)]">{opt.label}</p>
                    <p className="text-[11px] text-[var(--text-muted)]">{opt.description}</p>
                  </div>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'border-[var(--border)]'
                    }`}
                  >
                    {selected && <Check className="h-3 w-3" />}
                  </span>
                </button>
              );
            })}
          </div>

          {showPicker && (
            <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[var(--text)]">
                  {audience === 'only' ? 'Who can see' : 'Who cannot see'}{' '}
                  <span className="font-mono-tabular text-[var(--accent)]">
                    ({activeList.length})
                  </span>
                </p>
                {allPeople.length > 0 && (
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setActiveList(() => allPeople.slice(0, 100).map((p) => p.uid))
                      }
                      className="font-medium text-[var(--accent)] hover:underline"
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveList(() => [])}
                      className="font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
                    >
                      Clear
                    </button>
                  </div>
                )}
              </div>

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
                  Add
                </button>
              </div>

              {lookupError && (
                <p className="text-[11px] text-[var(--danger)]">{lookupError}</p>
              )}

              {filteredPeople.length === 0 ? (
                <p className="py-4 text-center text-xs text-[var(--text-muted)]">
                  {allPeople.length === 0
                    ? 'No contacts yet. Type any @username above and tap Add.'
                    : 'No matching contacts. Tap Add to find by @username.'}
                </p>
              ) : (
                <ul className="max-h-52 divide-y divide-[var(--border-subtle)] overflow-y-auto pr-0.5">
                  {filteredPeople.map((person) => {
                    const checked = activeList.includes(person.uid);
                    const name = resolveName(person.uid, person.displayName);
                    return (
                      <li key={person.uid}>
                        <button
                          type="button"
                          onClick={() => toggleUid(person.uid)}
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
                                ? audience === 'except'
                                  ? 'border-rose-400 bg-rose-500 text-white'
                                  : 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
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
          )}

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
            Save Privacy
          </button>
        </div>
      </div>
    </div>
  );
}
