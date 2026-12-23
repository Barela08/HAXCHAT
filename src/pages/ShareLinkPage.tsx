import { ArrowLeft, Check, Copy, ExternalLink, Link2, QrCode, Share2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';

export function ShareLinkPage() {
  const { profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [copied, setCopied] = useState(false);

  const username = profile?.username || '';
  const profileUrl = username ? `https://haxchat.nileshbarela.site/u/${username}` : '';

  const copyLink = async () => {
    if (!profileUrl) return;
    try {
      await navigator.clipboard.writeText(profileUrl);
      setCopied(true);
      showToast('Profile link copied to clipboard.', 'success');
      setTimeout(() => setCopied(false), 2200);
    } catch {
      showToast('Unable to copy link on this device.', 'error');
    }
  };

  const shareLink = async () => {
    if (!profileUrl) return;
    try {
      if (navigator.share) {
        await navigator.share({
          title: `${profile?.displayName || `@${username}`} on HAXCHAT`,
          text: `Connect with me on HAXCHAT by HackifyPro:`,
          url: profileUrl,
        });
      } else {
        await copyLink();
      }
    } catch {
      // User dismissed native share sheet
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Go back"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight">Share Profile Link</h1>
          <p className="text-xs text-[var(--text-muted)]">Public handle link only — never exposes email or phone</p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-xl space-y-6 p-4 sm:p-6">
        {!profile ? (
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
            <p className="text-sm text-[var(--text-muted)]">Loading your profile link…</p>
          </div>
        ) : (
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center sm:p-8">
            <Avatar name={profile.displayName} photoURL={profile.photoURL} size="lg" />
            <h2 className="mt-4 font-display text-xl font-bold">{profile.displayName}</h2>
            <p className="font-mono-tabular text-sm text-[var(--accent)]">@{username}</p>

            <div className="mt-5 flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 py-2.5 text-left">
              <Link2 className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate font-mono-tabular text-xs text-[var(--text)]">
                {profileUrl}
              </span>
            </div>

            <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => void shareLink()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)]"
              >
                <Share2 className="h-4 w-4" aria-hidden="true" />
                Share Link
              </button>
              <button
                type="button"
                onClick={() => void copyLink()}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-sm font-semibold hover:border-[var(--accent)]"
              >
                {copied ? <Check className="h-4 w-4 text-[var(--accent)]" /> : <Copy className="h-4 w-4" />}
                {copied ? 'Copied!' : 'Copy Link'}
              </button>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-4 border-t border-[var(--border-subtle)] pt-4 text-xs">
              <Link
                to={`/u/${encodeURIComponent(username)}`}
                className="inline-flex items-center gap-1.5 font-medium text-[var(--text-muted)] hover:text-[var(--text)]"
              >
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Preview Public Page
              </Link>
              <Link
                to="/app/share/qr"
                className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)] hover:underline"
              >
                <QrCode className="h-3.5 w-3.5" aria-hidden="true" /> Share QR Code Instead
              </Link>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
