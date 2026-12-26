import { collection, doc, getDoc, getDocs, limit, query } from 'firebase/firestore';
import {
  BadgeCheck,
  Ban,
  Check,
  Clock,
  ExternalLink,
  FileText,
  Flag,
  Image as ImageIcon,
  Link2,
  Lock,
  MessageSquare,
  Palette,
  Phone,
  Send,
  ShieldCheck,
  Trash2,
  Unlock,
  User as UserIcon,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useActiveStoryMap } from '../hooks/useActiveStoryMap';
import { db } from '../lib/firebase';
import { parseLinkSegments } from '../lib/linkify';
import type { CommunityRef, Message, UserPublicProfile } from '../lib/types';
import { formatRelativeTime, toMillisSafe } from '../lib/validation';
import { Avatar } from './Avatar';

export type DisappearingDuration = 'off' | '24h' | '7d' | '90d';

interface UserProfileModalProps {
  uid: string | null;
  currentUid?: string;
  fallbackName?: string;
  fallbackUsername?: string;
  fallbackPhotoURL?: string;
  phoneNumber?: string;
  requestState?: 'accepted' | 'pending_incoming' | 'pending_outgoing' | 'declined';
  isLocked?: boolean;
  isMuted?: boolean;
  isBlocked?: boolean;
  disappearingTimer?: DisappearingDuration;
  messages?: Message[];
  onClose: () => void;
  onMessage?: (profile: { uid: string; username: string; displayName: string; photoURL?: string }) => void;
  onVoiceCall?: (profile: { uid: string; username: string; displayName: string; photoURL?: string }) => void;
  onVideoCall?: (profile: { uid: string; username: string; displayName: string; photoURL?: string }) => void;
  onAcceptRequest?: () => void;
  onResendRequest?: () => void;
  onOpenWallpaper?: () => void;
  onToggleLock?: () => void;
  onToggleMute?: () => void;
  onToggleBlock?: () => void;
  onChangeDisappearing?: (duration: DisappearingDuration) => void;
  onReportUser?: () => void;
  onOpenGroup?: (communityId: string) => void;
  onDeleteChat?: () => void;
}

const DISAPPEARING_LABELS: Record<DisappearingDuration, string> = {
  off: 'Off',
  '24h': '24 hours',
  '7d': '7 days',
  '90d': '90 days',
};

export function UserProfileModal({
  uid,
  currentUid,
  fallbackName,
  fallbackUsername,
  fallbackPhotoURL,
  phoneNumber,
  requestState,
  isLocked,
  isMuted,
  isBlocked,
  disappearingTimer = 'off',
  messages,
  onClose,
  onMessage,
  onVoiceCall,
  onVideoCall,
  onAcceptRequest,
  onResendRequest,
  onOpenWallpaper,
  onToggleLock,
  onToggleMute,
  onToggleBlock,
  onChangeDisappearing,
  onReportUser,
  onOpenGroup,
  onDeleteChat,
}: UserProfileModalProps) {
  const navigate = useNavigate();
  const activeStoryByUid = useActiveStoryMap(currentUid);
  const activeStory = uid ? activeStoryByUid.get(uid) : undefined;
  const [profile, setProfile] = useState<UserPublicProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [mediaTab, setMediaTab] = useState<'media' | 'docs' | 'links'>('media');
  const [commonGroups, setCommonGroups] = useState<CommunityRef[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);

  useEffect(() => {
    if (!uid) {
      setProfile(null);
      setCommonGroups([]);
      return;
    }
    let active = true;
    setLoading(true);
    setMediaTab('media');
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

  // Load groups/communities in common when opened from a chat with currentUid
  useEffect(() => {
    if (!uid || !currentUid || uid === currentUid) {
      setCommonGroups([]);
      return;
    }
    let active = true;
    setLoadingGroups(true);
    getDocs(query(collection(db, 'users', currentUid, 'communityRefs'), limit(15)))
      .then(async (snap) => {
        if (!active || snap.empty) {
          if (active) setCommonGroups([]);
          return;
        }
        const mine = snap.docs.map((d) => d.data() as CommunityRef);
        const checks = await Promise.all(
          mine.map(async (g) => {
            try {
              const mSnap = await getDoc(doc(db, 'communities', g.communityId, 'members', uid));
              return mSnap.exists() ? g : null;
            } catch {
              return null;
            }
          }),
        );
        if (active) setCommonGroups(checks.filter((g): g is CommunityRef => g !== null));
      })
      .catch(() => {
        if (active) setCommonGroups([]);
      })
      .finally(() => {
        if (active) setLoadingGroups(false);
      });
    return () => {
      active = false;
    };
  }, [uid, currentUid]);

  const shared = useMemo(() => {
    const media: Array<{ id: string; url: string; type: 'image' | 'video' | 'gif'; name: string }> = [];
    const docs: Array<{ id: string; name: string; url?: string; size?: number }> = [];
    const links: Array<{ id: string; href: string; label: string }> = [];
    if (!messages) return { media, docs, links };
    const seenLinks = new Set<string>();

    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.deleted) continue;
      if (m.attachment) {
        const url = m.attachment.downloadUrl || m.attachment.dataUrl;
        if ((m.messageType === 'image' || m.messageType === 'gif' || m.messageType === 'video') && url) {
          media.push({
            id: m.messageId,
            url,
            type: m.messageType,
            name: m.attachment.name || 'Media',
          });
        } else if (m.messageType === 'document') {
          docs.push({
            id: m.messageId,
            name: m.attachment.name || 'Document',
            url,
            size: m.attachment.size,
          });
        }
      }
      if (m.text && m.messageType === 'text') {
        for (const seg of parseLinkSegments(m.text)) {
          if (seg.type === 'link' && seg.href && !seenLinks.has(seg.href)) {
            seenLinks.add(seg.href);
            links.push({ id: `${m.messageId}_${seg.href}`, href: seg.href, label: seg.value });
          }
        }
      }
    }
    return {
      media: media.slice(0, 12),
      docs: docs.slice(0, 12),
      links: links.slice(0, 12),
    };
  }, [messages]);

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
  const hasSharedPanel = Boolean(messages);

  return (
    <div
      className="fixed inset-0 z-[110] flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${displayName} profile`}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl sm:rounded-3xl"
      >
        <div className="flex-1 overflow-y-auto">
          {/* Top banner */}
          <div className="relative h-24 bg-gradient-to-br from-[#0F2A1E] via-[#0B1E18] to-[#061820]">
            <button
              type="button"
              onClick={onClose}
              aria-label="Close profile"
              className="absolute right-3 top-3 flex h-9 w-9 items-center justify-center rounded-full bg-black/45 text-white hover:bg-black/70"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="-mt-12 flex flex-col items-center px-5 pb-6 text-center">
            {activeStory ? (
              <button
                type="button"
                onClick={() => {
                  onClose();
                  navigate(`/app/updates/${activeStory.storyId}`);
                }}
                aria-label={`View ${displayName}'s update`}
                className="group relative rounded-full bg-[var(--surface)] p-1 shadow-xl transition hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              >
                <Avatar name={displayName} photoURL={photoURL} size="xl" online={showOnline} hasStory />
                <span className="mt-1 inline-block rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] font-bold text-[var(--accent)]">
                  View Update
                </span>
              </button>
            ) : (
              <div className="rounded-full bg-[var(--surface)] p-1 shadow-xl">
                <Avatar name={displayName} photoURL={photoURL} size="xl" online={showOnline} />
              </div>
            )}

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
                    ? `Last seen ${formatRelativeTime(toMillisSafe(profile?.lastSeenAt))}`
                    : 'HAXCHAT member'}
            </p>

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
                    className="flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-2xl border border-[var(--border)] bg-[var(--bg)] py-2.5 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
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
                    className="flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-2xl border border-[var(--border)] bg-[var(--bg)] py-2.5 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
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
                    className="flex min-h-[58px] flex-col items-center justify-center gap-1 rounded-2xl border border-[var(--border)] bg-[var(--bg)] py-2.5 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Video className="h-4 w-4" />
                    Video
                  </button>
                )}
              </div>
            )}

            {/* Contact Info (Name, Username, Phone) */}
            <div className="mt-4 w-full space-y-2.5 border-t border-[var(--border-subtle)] pt-4 text-left">
              <div className="flex items-center gap-3">
                <UserIcon className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[11px] text-[var(--text-muted)]">Name &amp; username</p>
                  <p className="truncate text-sm font-medium text-[var(--text)]">
                    {displayName} <span className="text-[var(--text-muted)]">@{username}</span>
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-3">
                <Phone className="h-4 w-4 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-[11px] text-[var(--text-muted)]">Phone number</p>
                  <p className="truncate text-sm font-medium text-[var(--text)]">
                    {phoneNumber || 'Private (hidden for safety)'}
                  </p>
                </div>
              </div>
              {bio && (
                <div className="pt-1">
                  <p className="text-[11px] font-semibold text-[var(--text-muted)]">About</p>
                  <p className="mt-0.5 whitespace-pre-wrap break-words text-sm leading-relaxed text-[var(--text)]">
                    {bio}
                  </p>
                </div>
              )}
            </div>

            {/* Request banner actions */}
            {(onAcceptRequest || onResendRequest || requestState === 'pending_outgoing') && (
              <div className="mt-4 w-full space-y-2">
                {requestState === 'pending_incoming' && onAcceptRequest && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onAcceptRequest();
                    }}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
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
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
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
              </div>
            )}

            {/* Media, Links & Docs */}
            {hasSharedPanel && (
              <div className="mt-4 w-full border-t border-[var(--border-subtle)] pt-4 text-left">
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[var(--text)]">Media, links &amp; docs</p>
                  <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    {shared.media.length + shared.docs.length + shared.links.length}
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-2)] p-1">
                  {(
                    [
                      ['media', 'Media', ImageIcon, shared.media.length],
                      ['docs', 'Docs', FileText, shared.docs.length],
                      ['links', 'Links', Link2, shared.links.length],
                    ] as const
                  ).map(([id, label, Icon, count]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setMediaTab(id)}
                      className={`flex min-h-[34px] items-center justify-center gap-1 rounded-lg px-2 text-xs font-semibold transition ${
                        mediaTab === id
                          ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                          : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{label}</span>
                      {count > 0 && <span className="font-mono-tabular text-[10px] opacity-75">{count}</span>}
                    </button>
                  ))}
                </div>

                <div className="mt-3">
                  {mediaTab === 'media' && (
                    shared.media.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[var(--text-muted)]">No shared photos or videos yet.</p>
                    ) : (
                      <div className="grid grid-cols-3 gap-1.5">
                        {shared.media.map((item) => (
                          <a
                            key={item.id}
                            href={item.url}
                            target="_blank"
                            rel="noreferrer"
                            className="relative aspect-square overflow-hidden rounded-lg bg-[var(--bg)]"
                          >
                            {item.type === 'video' ? (
                              <video src={item.url} muted className="h-full w-full object-cover" />
                            ) : (
                              <img src={item.url} alt={item.name} referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                            )}
                          </a>
                        ))}
                      </div>
                    )
                  )}
                  {mediaTab === 'docs' && (
                    shared.docs.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[var(--text-muted)]">No shared documents yet.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {shared.docs.map((d) => (
                          <li key={d.id}>
                            <a
                              href={d.url || '#'}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-2.5 rounded-xl bg-[var(--bg)] px-3 py-2 text-xs hover:bg-[var(--surface-2)]"
                            >
                              <FileText className="h-4 w-4 shrink-0 text-[var(--accent)]" />
                              <span className="min-w-0 flex-1 truncate font-medium text-[var(--text)]">{d.name}</span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    )
                  )}
                  {mediaTab === 'links' && (
                    shared.links.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[var(--text-muted)]">No shared links yet.</p>
                    ) : (
                      <ul className="space-y-1.5">
                        {shared.links.map((l) => (
                          <li key={l.id}>
                            <a
                              href={l.href}
                              target="_blank"
                              rel="noreferrer"
                              className="flex items-center gap-2.5 rounded-xl bg-[var(--bg)] px-3 py-2 text-xs text-[var(--accent)] hover:bg-[var(--surface-2)]"
                            >
                              <Link2 className="h-3.5 w-3.5 shrink-0" />
                              <span className="min-w-0 flex-1 truncate">{l.label}</span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    )
                  )}
                </div>
              </div>
            )}

            {/* Chat Controls (Wallpaper, Mute, Disappearing, Encryption, Lock) */}
            <div className="mt-4 w-full divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] text-left">
              {onOpenWallpaper && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenWallpaper();
                  }}
                  className="flex min-h-[48px] w-full items-center justify-between gap-3 py-2.5 text-sm font-medium text-[var(--text)] hover:text-[var(--accent)]"
                >
                  <span className="flex items-center gap-3">
                    <Palette className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                    Chat wallpaper
                  </span>
                  <span className="text-xs font-medium text-[var(--text-muted)]">Change</span>
                </button>
              )}

              {onToggleMute && (
                <button
                  type="button"
                  onClick={onToggleMute}
                  className="flex min-h-[48px] w-full items-center justify-between gap-3 py-2.5 text-sm font-medium text-[var(--text)] hover:text-[var(--accent)]"
                >
                  <span className="flex items-center gap-3">
                    {isMuted ? (
                      <VolumeX className="h-4 w-4 text-[var(--text-muted)]" />
                    ) : (
                      <Volume2 className="h-4 w-4 text-[var(--accent)]" />
                    )}
                    Mute notifications
                  </span>
                  <span className={`font-mono-tabular text-xs font-semibold ${isMuted ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}>
                    {isMuted ? 'Muted' : 'On'}
                  </span>
                </button>
              )}

              {onChangeDisappearing && (
                <div className="flex min-h-[48px] items-center justify-between gap-3 py-2.5">
                  <span className="flex items-center gap-3 text-sm font-medium text-[var(--text)]">
                    <Clock className="h-4 w-4 text-[var(--text-muted)]" />
                    Disappearing messages
                  </span>
                  <select
                    aria-label="Disappearing messages timer"
                    value={disappearingTimer}
                    onChange={(e) => onChangeDisappearing(e.target.value as DisappearingDuration)}
                    className="rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                  >
                    {(Object.keys(DISAPPEARING_LABELS) as DisappearingDuration[]).map((k) => (
                      <option key={k} value={k}>
                        {DISAPPEARING_LABELS[k]}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="flex items-start gap-3 py-3">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" />
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[var(--text)]">Encrypted &amp; private</p>
                  <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">
                    Protected transport and participant-only access rules keep this 1:1 chat private.
                  </p>
                </div>
              </div>

              {onToggleLock && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onToggleLock();
                  }}
                  className="flex min-h-[48px] w-full items-center gap-3 py-2.5 text-sm font-medium text-[var(--text)] hover:text-[var(--accent)]"
                >
                  {isLocked ? (
                    <>
                      <Unlock className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                      Unlock chat
                    </>
                  ) : (
                    <>
                      <Lock className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                      Lock chat
                    </>
                  )}
                </button>
              )}
            </div>

            {/* Groups in Common */}
            {currentUid && currentUid !== uid && (
              <div className="mt-2 w-full border-t border-[var(--border-subtle)] pt-4 text-left">
                <p className="mb-2 flex items-center gap-2 text-xs font-semibold text-[var(--text-muted)]">
                  <Users className="h-3.5 w-3.5" />
                  {loadingGroups
                    ? 'Checking groups in common…'
                    : `${commonGroups.length} group${commonGroups.length === 1 ? '' : 's'} in common`}
                </p>
                {commonGroups.length > 0 && (
                  <ul className="space-y-1.5">
                    {commonGroups.map((g) => (
                      <li key={g.communityId}>
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenGroup?.(g.communityId);
                          }}
                          className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl bg-[var(--bg)] px-3 py-2 text-left text-xs transition hover:bg-[var(--surface-2)]"
                        >
                          <span
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold text-[#080D0B]"
                            style={{ backgroundColor: g.iconColor || '#39E879' }}
                          >
                            {g.name.slice(0, 1).toUpperCase()}
                          </span>
                          <span className="min-w-0 flex-1 truncate font-semibold text-[var(--text)]">{g.name}</span>
                          <span className="capitalize text-[11px] text-[var(--text-muted)]">{g.kind || 'group'}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* Safety Actions (Block, Report, Delete) */}
            {(onToggleBlock || onReportUser || onDeleteChat) && (
              <div className="mt-4 w-full divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] pt-1 text-left">
                {onToggleBlock && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onToggleBlock();
                    }}
                    className="flex min-h-[46px] w-full items-center gap-3 py-2 text-sm font-semibold text-[var(--danger)] hover:brightness-110"
                  >
                    <Ban className="h-4 w-4" aria-hidden="true" />
                    {isBlocked ? `Unblock ${displayName}` : `Block ${displayName}`}
                  </button>
                )}
                {onReportUser && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onReportUser();
                    }}
                    className="flex min-h-[46px] w-full items-center gap-3 py-2 text-sm font-semibold text-[var(--danger)] hover:brightness-110"
                  >
                    <Flag className="h-4 w-4" aria-hidden="true" />
                    Report {displayName}
                  </button>
                )}
                {onDeleteChat && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onDeleteChat();
                    }}
                    className="flex min-h-[46px] w-full items-center gap-3 py-2 text-sm font-semibold text-[var(--danger)] hover:brightness-110"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Delete chat
                  </button>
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
    </div>
  );
}
