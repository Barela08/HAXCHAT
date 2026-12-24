import { doc, getDoc } from 'firebase/firestore';
import { MessageSquare, UserX } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { LinkifiedText } from '../components/LinkifiedText';
import { PublicLayout } from '../components/PublicLayout';
import { useAuth } from '../contexts/AuthContext';
import { db } from '../lib/firebase';
import type { UsernameReservation } from '../lib/types';
import { normalizeUsername } from '../lib/validation';

export function PublicProfilePage() {
  const { username = '' } = useParams();
  const { user } = useAuth();
  const navigate = useNavigate();
  const [profile, setProfile] = useState<UsernameReservation | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    const clean = normalizeUsername(username);
    if (!clean) {
      setNotFound(true);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setNotFound(false);
    getDoc(doc(db, 'usernames', clean))
      .then((snap) => {
        if (!active) return;
        if (!snap.exists()) {
          setNotFound(true);
        } else {
          setProfile(snap.data() as UsernameReservation);
        }
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [username]);

  return (
    <PublicLayout>
      <section className="mx-auto flex max-w-md flex-col items-center px-4 py-16 text-center">
        {loading ? (
          <div className="w-full animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8">
            <div className="mx-auto h-20 w-20 rounded-full bg-[var(--surface-2)]" />
            <div className="mx-auto mt-4 h-5 w-40 rounded bg-[var(--surface-2)]" />
            <div className="mx-auto mt-2 h-4 w-28 rounded bg-[var(--surface-2)]" />
          </div>
        ) : notFound || !profile ? (
          <div className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8">
            <UserX className="mx-auto h-10 w-10 text-[var(--text-muted)]" aria-hidden="true" />
            <h1 className="mt-4 font-display text-xl font-bold">Profile not found</h1>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              No HAXCHAT account exists with the handle @{normalizeUsername(username)}.
            </p>
            <Link
              to="/"
              className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]"
            >
              Back to Home
            </Link>
          </div>
        ) : (
          <div className="w-full rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8">
            <Avatar name={profile.displayName} photoURL={profile.photoURL} size="xl" />
            <h1 className="mt-4 font-display text-2xl font-bold">{profile.displayName}</h1>
            <p className="mt-0.5 text-sm text-[var(--accent)]">@{profile.username}</p>
            {profile.bio && (
              <p className="mt-4 text-sm leading-relaxed text-[var(--text-muted)]">
                <LinkifiedText text={profile.bio} />
              </p>
            )}
            <button
              type="button"
              onClick={() =>
                navigate(user ? `/app/chats?start=${encodeURIComponent(profile.username)}` : '/login')
              }
              className="mt-6 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
            >
              <MessageSquare className="h-4 w-4" aria-hidden="true" />
              {user ? 'Start Conversation' : 'Login to Message'}
            </button>
            <p className="mt-4 text-xs text-[var(--text-muted)]">
              Public handle only — private email addresses are never displayed.
            </p>
          </div>
        )}
      </section>
    </PublicLayout>
  );
}
