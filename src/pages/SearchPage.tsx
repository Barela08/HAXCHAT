import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { Clock, Globe, MessageSquare, Search, Trash2, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import type { Community, UsernameReservation } from '../lib/types';
import { normalizeUsername } from '../lib/validation';

const RECENT_KEY = 'haxchat_recent_searches';

function readRecent(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function SearchPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [input, setInput] = useState('');
  const [recent, setRecent] = useState<string[]>(() => readRecent());
  const [people, setPeople] = useState<UsernameReservation[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [searching, setSearching] = useState(false);

  const saveRecent = (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    const next = [clean, ...recent.filter((r) => r.toLowerCase() !== clean.toLowerCase())].slice(0, 8);
    setRecent(next);
    try {
      localStorage.setItem(RECENT_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  };

  const clearRecent = () => {
    setRecent([]);
    try {
      localStorage.removeItem(RECENT_KEY);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    const raw = input.trim();
    if (raw.length < 2) {
      setPeople([]);
      setCommunities([]);
      return;
    }

    let active = true;
    const timer = window.setTimeout(async () => {
      setSearching(true);
      try {
        const lower = normalizeUsername(raw);
        const [uSnap, cSnap] = await Promise.all([
          getDocs(query(collection(db, 'usernames'), where('searchable', '==', true), limit(40))),
          getDocs(query(collection(db, 'communities'), where('isPublic', '==', true), limit(30))),
        ]);
        if (!active) return;

        const qLower = raw.toLowerCase();
        const matchedUsers = uSnap.docs
          .map((d) => d.data() as UsernameReservation)
          .filter(
            (u) =>
              u.uid !== user?.uid &&
              (u.username.toLowerCase().includes(lower) ||
                u.displayName.toLowerCase().includes(qLower)),
          )
          .slice(0, 12);

        const matchedCommunities = cSnap.docs
          .map((d) => d.data() as Community)
          .filter(
            (c) =>
              c.name.toLowerCase().includes(qLower) ||
              (c.description || '').toLowerCase().includes(qLower),
          )
          .slice(0, 10);

        setPeople(matchedUsers);
        setCommunities(matchedCommunities);
      } catch {
        // Ignore transient query errors
      } finally {
        if (active) setSearching(false);
      }
    }, 300);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [input, user?.uid]);

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div className="mx-auto max-w-3xl">
          <h1 className="font-display text-lg font-bold tracking-tight">Search &amp; Discovery</h1>
          <div className="relative mt-3">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="search"
              autoFocus
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Search @username, display name, or public community…"
              className="min-h-[46px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-10 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
        {input.trim().length < 2 ? (
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold">
                <Clock className="h-4 w-4 text-[var(--text-muted)]" />
                Recent Searches
              </div>
              {recent.length > 0 && (
                <button
                  type="button"
                  onClick={clearRecent}
                  className="inline-flex items-center gap-1 text-xs font-medium text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Clear
                </button>
              )}
            </div>
            {recent.length === 0 ? (
              <p className="mt-3 text-sm text-[var(--text-muted)]">
                Type at least 2 characters to search discoverable users and public communities.
              </p>
            ) : (
              <div className="mt-3 flex flex-wrap gap-2">
                {recent.map((term) => (
                  <button
                    key={term}
                    type="button"
                    onClick={() => setInput(term)}
                    className="rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 py-1.5 text-xs font-medium hover:border-[var(--accent)]"
                  >
                    {term}
                  </button>
                ))}
              </div>
            )}
          </section>
        ) : searching ? (
          <p className="text-sm text-[var(--text-muted)]">Searching…</p>
        ) : people.length === 0 && communities.length === 0 ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
            <p className="font-display text-base font-bold">No matching results</p>
            <p className="mt-1 text-sm text-[var(--text-muted)]">
              Users who disabled discovery are hidden from search results.
            </p>
          </div>
        ) : (
          <>
            {people.length > 0 && (
              <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Users className="h-3.5 w-3.5" /> People ({people.length})
                </h2>
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {people.map((p) => (
                    <li key={p.uid} className="flex items-center justify-between gap-3 py-3">
                      <Link
                        to={`/app/profile/${p.username}`}
                        onClick={() => saveRecent(p.username)}
                        className="flex min-w-0 flex-1 items-center gap-3"
                      >
                        <Avatar name={p.displayName} photoURL={p.photoURL} size="sm" />
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold">{p.displayName}</p>
                          <p className="truncate text-xs text-[var(--text-muted)]">@{p.username}</p>
                        </div>
                      </Link>
                      <button
                        type="button"
                        onClick={() => {
                          saveRecent(p.username);
                          navigate(`/app/chats?start=${encodeURIComponent(p.username)}`);
                        }}
                        className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl bg-[var(--accent)]/14 px-3 text-xs font-semibold text-[var(--accent)]"
                      >
                        <MessageSquare className="h-3.5 w-3.5" /> Chat
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {communities.length > 0 && (
              <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <h2 className="mb-3 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  <Globe className="h-3.5 w-3.5" /> Public Communities ({communities.length})
                </h2>
                <ul className="divide-y divide-[var(--border-subtle)]">
                  {communities.map((c) => (
                    <li key={c.communityId} className="flex items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{c.name}</p>
                        <p className="truncate text-xs text-[var(--text-muted)]">
                          {c.memberCount} members · {c.description || 'Public community'}
                        </p>
                      </div>
                      <Link
                        to={`/app/communities/${c.communityId}`}
                        onClick={() => saveRecent(c.name)}
                        className="inline-flex min-h-[36px] shrink-0 items-center rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                      >
                        Open
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}
