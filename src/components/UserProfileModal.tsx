import { doc, getDoc } from 'firebase/firestore';
import {
  BadgeCheck,
  Check,
  ExternalLink,
  Lock,
  MessageSquare,
  Phone,
  Send,
  Trash2,
  Unlock,
  Video,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { db } from '../lib/firebase';
import type { UserPublicProfile } from '../lib/types';
import { formatRelativeTime } from '../lib/validation';
import { Avatar } from './Avatar';

interface UserProfileModalProps {
  uid: string | null;
  fallbackName?: string;
  fallbackUsername?: string;
  fallbackPhotoURL?: string;
  requestState?: 'accepted' | 'pending_incoming' | 'pending_outgoing' | 'declined';
  isLocked?: boolean;
  onClose: () => void;
  onMessage?: (profile: { uid: string; username: string; displayName: string; photoURL?: string }) => void;
  onVoiceCall?: (profile: { uid: string; username: string; displayName: string; photoURL?: string }) => void;
  onVideoCall?: (profile: { uid: string; username: string; displayName: string; photoURL?: string }) => void;
  onAcceptRequest?: () => void;
  onResendRequest?: () => void;
  onToggleLock?: () => void;
  onDeleteChat?: () => void;
}

export function UserProfileModal({
  uid,
  fallbackName,
  fallbackUsername,
  fallbackPhotoURL,
  requestState,
  isLocked,
  onClose,
  onMessage,
  onVoiceCall,
  onVideoCall,
  onAcceptRequest,
  onResendRequest,
  onToggleLock,
  onDeleteChat,
}: UserProfileModalProps) {
  const [profile, setProfile] = useState<UserPublicProfile | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!uid) {
      setProfile(null);
      return;
    }
    let active = true;
    setLoading(true);
    getDoc(doc(db, 'users', uid))
      .then((snap) => {
        if (!active) return;
        setProfile(snap.exists() ? (snap.data() as UserPublicProfile) : null);
      })
      .catch(() => {
        if (active) setProfile(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [uid]);

  if (!uid) return null;

  const displayName = profile?.displayName || fallbackName || 'HAXCHAT User';
  const username = profile?.username || fallbackUsername || 'user';
  const photoURL =
    profile?.privacySettings?.photoVisibility === 'nobody'
      ? undefined
      : profile?.photoURL || fallbackPhotoURL;
  const bio =
    profile?.privacySettings?.bioVisibility === 'nobody'
      ? undefined
      : profile?.bio;
  const showOnline =
    profile?.privacySettings?.onlineVisibility !== 'nobody' && Boolean(profile?.isOnline);
  const showLastSeen =
    profile?.privacySettings?.lastSeenVisibility !== 'nobody' && profile?.lastSeenAt;

  const payload = { uid, username, displayName, photoURL };

  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${displayName} profile`}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm overflow-hidden rounded-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl"
      >
        {/* Top banner */}
        <div className="relative h-24 bg-gradient-to-br from-[#0F2A1E] via-[#0B1E18] to-[#061820]">
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile"
            className="absolute right-3 top-3 flex h-8 w-8 items-center justify-center rounded-full bg-black/45 text-white hover:bg-black/70"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="-mt-12 flex flex-col items-center px-6 pb-6 text-center">
          <div className="rounded-full bg-[var(--surface)] p-1 shadow-xl">
            <Avatar name={displayName} photoURL={photoURL} size="xl" online={showOnline} />
          </div>

          <h2 className="mt-3 flex items-center justify-center gap-1.5 font-display text-xl font-bold text-[var(--text)]">
            <span className="truncate">{displayName}</span>
            {profile?.adminVerified && (
              <BadgeCheck className="h-5 w-5 shrink-0 text-[var(--accent)]" aria-label="Verified" />
            )}
          </h2>
          <p className="text-sm text-[var(--text-muted)]">@{username}</p>

          <p className="mt-1 text-xs font-medium text-[var(--accent)]">
            {loading
              ? 'Loading profile…'
              : showOnline
                ? 'Online now'
                : showLastSeen
                  ? `Last seen ${formatRelativeTime(profile?.lastSeenAt?.toMillis())}`
                  : 'HAXCHAT member'}
          </p>

          {bio && (
            <div className="mt-4 w-full rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5 text-left">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                About
              </p>
              <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--text)]">
                {bio}
              </p>
            </div>
          )}

          {/* Quick Actions */}
          {(onMessage || onVoiceCall || onVideoCall) && (
            <div className="mt-5 grid w-full grid-cols-3 gap-2">
              {onMessage && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onMessage(payload);
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg)] py-3 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <MessageSquare className="h-4 w-4" />
                  Message
                </button>
              )}
              {onVoiceCall && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onVoiceCall(payload);
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg)] py-3 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <Phone className="h-4 w-4" />
                  Voice
                </button>
              )}
              {onVideoCall && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onVideoCall(payload);
                  }}
                  className="flex flex-col items-center gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--bg)] py-3 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  <Video className="h-4 w-4" />
                  Video
                </button>
              )}
            </div>
          )}

          {/* Chat Management Actions (Request, Lock/Unlock, Delete Chat) */}
          {(onAcceptRequest || onResendRequest || onToggleLock || onDeleteChat || requestState === 'pending_outgoing') && (
            <div className="mt-3 flex w-full flex-col gap-2">
              {requestState === 'pending_incoming' && onAcceptRequest && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onAcceptRequest();
                  }}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                  Accept Message Request
                </button>
              )}
              {requestState === 'declined' && onResendRequest && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onResendRequest();
                  }}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  Send Request Again
                </button>
              )}
              {requestState === 'pending_outgoing' && (
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs font-medium text-amber-300">
                  Request sent — waiting for @{username} to accept.
                </p>
              )}
              {(onToggleLock || onDeleteChat) && (
                <div className="grid grid-cols-2 gap-2">
                  {onToggleLock && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onToggleLock();
                      }}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                    >
                      {isLocked ? (
                        <>
                          <Unlock className="h-3.5 w-3.5" aria-hidden="true" />
                          Unlock Chat
                        </>
                      ) : (
                        <>
                          <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                          Lock Chat
                        </>
                      )}
                    </button>
                  )}
                  {onDeleteChat && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onDeleteChat();
                      }}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3 text-xs font-semibold text-[var(--danger)] transition hover:brightness-110"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      Delete Chat
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          <Link
            to={`/u/${username}`}
            onClick={onClose}
            className="mt-4 inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--accent)] hover:underline"
          >
            Open Full Profile Page <ExternalLink className="h-3.5 w-3.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}
