import { ArrowLeft, Compass, Home } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { useAuth } from '../contexts/AuthContext';

export function NotFoundPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[var(--bg)] px-4 py-12 text-center text-[var(--text)]">
      <HaxchatLogo size={42} />
      <p className="mt-6 font-mono-tabular text-xs font-semibold uppercase tracking-widest text-[var(--accent)]">
        Error 404
      </p>
      <h1 className="mt-2 font-display text-3xl font-extrabold tracking-tight">
        Page not found
      </h1>
      <p className="mt-2 max-w-md text-sm leading-relaxed text-[var(--text-muted)]">
        The HAXCHAT link you opened does not exist or may have been moved.
      </p>

      <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => navigate(-1)}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-semibold hover:bg-[var(--surface-2)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Go Back
        </button>
        <Link
          to={user ? '/app/chats' : '/'}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]"
        >
          {user ? <Compass className="h-4 w-4" aria-hidden="true" /> : <Home className="h-4 w-4" aria-hidden="true" />}
          {user ? 'Open Chats' : 'Go Home'}
        </Link>
      </div>

      <p className="mt-10 text-xs text-[var(--text-muted)]">
        HAXCHAT is a product of HackifyPro
      </p>
    </div>
  );
}
