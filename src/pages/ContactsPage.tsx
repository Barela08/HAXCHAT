import { collection, onSnapshot, query } from 'firebase/firestore';
import {
  BadgeCheck,
  Ban,
  BookUser,
  Edit3,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  User,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { getCached, setCached } from '../lib/appCache';
import { useContactAliases } from '../lib/contactAliases';
import { useDiscoveredContacts } from '../lib/contactDiscovery';
import { db } from '../lib/firebase';
import type { UserChatMeta } from '../lib/types';

interface RenameTarget {
  peerUid: string;
  originalName: string;
  username: string;
}

export function ContactsPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const uid = user?.uid || '';
  const [recentChats, setRecentChats] = useState<UserChatMeta[]>(() =>
    uid ? getCached<UserChatMeta[]>(`recent_chats:${uid}`, 1000 * 60 * 30) || [] : [],
  );
  const [handleInput, setHandleInput] = useState('');
  const [renaming, setRenaming] = useState<RenameTarget | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');

  const { aliases, resolveName, saveAlias, clearAlias } = useContactAliases(uid);
  const { discovered } = useDiscoveredContacts(uid);

  useEffect(() => {
    if (!uid) return;
    const cached = getCached<UserChatMeta[]>(`recent_chats:${uid}`, 1000 * 60 * 30);
    if (cached && cached.length > 0) {
      setRecentChats((prev) => (prev.length > 0 ? prev : cached));
    }
    const unsub = onSnapshot(query(collection(db, 'users', uid, 'chats')), (snap) => {
      const list = snap.docs
        .map((d) => d.data() as UserChatMeta)
        .sort((a, b) => (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0));
      setRecentChats(list);
      setCached(`recent_chats:${uid}`, list);
    });
    return unsub;
  }, [uid]);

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

        {/* Registered Contacts from Phone Sync (persisted locally — only matched HAXCHAT users) */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                On HAXCHAT From Your Contacts ({discovered.length})
              </h2>
            </div>
            <Link
              to="/app/contacts/find"
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
              {discovered.length > 0 ? 'Sync Again' : 'Sync Contacts'}
            </Link>
          </div>

          {discovered.length === 0 ? (
            <div className="mt-3 flex flex-col items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4 sm:flex-row sm:items-center">
              <div className="space-y-0.5 text-xs text-[var(--text-muted)]">
                <p className="font-semibold text-[var(--text)]">
                  See which saved contacts are registered on HAXCHAT
                </p>
                <p>
                  Sync once using &ldquo;Select All&rdquo; or a .vcf file — registered friends stay listed here so you can message them directly.
                </p>
              </div>
              <Link
                to="/app/contacts/find"
                className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
              >
                <BookUser className="h-3.5 w-3.5" aria-hidden="true" />
                Sync Now
              </Link>
            </div>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
              {discovered.map((c) => {
                const shownName = resolveName(c.uid, c.localName || c.displayName);
                const showOriginal =
                  c.displayName && shownName.toLowerCase() !== c.displayName.toLowerCase();
                return (
                  <li key={c.uid} className="flex items-center justify-between gap-3 py-3">
                    <Link to={`/app/profile/${c.username}`} className="flex min-w-0 flex-1 items-center gap-3">
                      <Avatar name={shownName} photoURL={c.photoURL} size="sm" />
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <p className="truncate text-sm font-semibold">{shownName}</p>
                          <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                            <BadgeCheck className="h-3 w-3" aria-hidden="true" />
                            On HAXCHAT
                          </span>
                        </div>
                        <p className="truncate text-xs text-[var(--text-muted)]">
                          @{c.username}
                          {showOriginal ? ` · ${c.displayName}` : ''}
                        </p>
                      </div>
                    </Link>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRenaming({
                            peerUid: c.uid,
                            originalName: c.displayName,
                            username: c.username,
                          });
                          setAliasDraft(aliases[c.uid] || c.localName || c.displayName);
                        }}
                        aria-label={`Rename ${shownName}`}
                        title="Rename contact locally"
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/app/chats?start=${encodeURIComponent(c.username)}`)
                        }
                        aria-label={`Message ${shownName}`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:border-[var(--accent)]"
                      >
                        <MessageSquare className="h-4 w-4 text-[var(--accent)]" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          navigate(`/app/calls?target=${encodeURIComponent(c.username)}&type=voice`)
                        }
                        aria-label={`Call ${shownName}`}
                        className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:border-[var(--accent)]"
                      >
                        <Phone className="h-4 w-4" />
                      </button>
                      <Link
                        to={`/app/profile/${c.username}`}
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

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
            Recent Conversations ({recentChats.length})
          </h2>
          {recentChats.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-sm text-[var(--text-muted)]">No conversations yet.</p>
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
                          setRenaming({
                            peerUid: c.peerUid,
                            originalName: c.peerDisplayName,
                            username: c.peerUsername,
                          });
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
              showToast(`Saved custom name for @${renaming.username}.`, 'success');
              setRenaming(null);
            }}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6"
          >
            <div>
              <h2 className="font-display text-lg font-bold">Rename Contact</h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Changes the name only on your side. Account name: {renaming.originalName} (@{renaming.username})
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
