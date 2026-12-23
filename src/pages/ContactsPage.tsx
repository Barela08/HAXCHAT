import { collection, onSnapshot, query } from 'firebase/firestore';
import { Ban, MessageSquare, Phone, Search, User } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import type { UserChatMeta } from '../lib/types';

export function ContactsPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [recentChats, setRecentChats] = useState<UserChatMeta[]>([]);
  const [handleInput, setHandleInput] = useState('');
  const uid = user?.uid || '';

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

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <h1 className="font-display text-lg font-bold tracking-tight">Contacts</h1>
        <Link
          to="/app/blocked"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <Ban className="h-3.5 w-3.5" /> Blocked Users
        </Link>
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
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
              placeholder="Jump to @username profile…"
              className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-10 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)]"
          >
            Find
          </button>
        </form>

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
              {recentChats.map((c) => (
                <li key={c.conversationId} className="flex items-center justify-between gap-3 py-3">
                  <Link to={`/app/profile/${c.peerUsername}`} className="flex min-w-0 flex-1 items-center gap-3">
                    <Avatar name={c.peerDisplayName} photoURL={c.peerPhotoURL} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold">{c.peerDisplayName}</p>
                      <p className="truncate text-xs text-[var(--text-muted)]">@{c.peerUsername}</p>
                    </div>
                  </Link>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => navigate(`/app/chats/${c.conversationId}`)}
                      aria-label={`Message ${c.peerDisplayName}`}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:border-[var(--accent)]"
                    >
                      <MessageSquare className="h-4 w-4 text-[var(--accent)]" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigate(`/app/calls?target=${encodeURIComponent(c.peerUsername)}&type=voice`)}
                      aria-label={`Call ${c.peerDisplayName}`}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:border-[var(--accent)]"
                    >
                      <Phone className="h-4 w-4" />
                    </button>
                    <Link
                      to={`/app/profile/${c.peerUsername}`}
                      aria-label={`View ${c.peerDisplayName} profile`}
                      className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:border-[var(--accent)]"
                    >
                      <User className="h-4 w-4" />
                    </Link>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
