import { doc, getDoc } from 'firebase/firestore';
import { ExternalLink, Globe, Hash, Lock, Megaphone, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { db } from '../lib/firebase';
import { extractHaxchatInvites, parseLinkSegments, type HaxchatInviteTarget } from '../lib/linkify';
import type { Community, SpaceKind } from '../lib/types';

interface LinkifiedTextProps {
  text: string;
  /** Style preset tuned for dark green outgoing bubbles vs standard surfaces. */
  variant?: 'default' | 'outgoing' | 'story';
  /** Render WhatsApp-style preview cards below text when HAXCHAT invite links are present. */
  showInviteCards?: boolean;
  /** Optional className for link elements. */
  linkClassName?: string;
}

export function LinkifiedText({
  text,
  variant = 'default',
  showInviteCards = false,
  linkClassName,
}: LinkifiedTextProps) {
  const segments = parseLinkSegments(text);
  const invites = showInviteCards ? extractHaxchatInvites(text) : [];

  const defaultLinkCls =
    variant === 'outgoing'
      ? 'underline decoration-[#9ef7be]/80 underline-offset-2 text-[#9ef7be] hover:text-white break-all'
      : variant === 'story'
        ? 'pointer-events-auto underline decoration-[#9ef7be] underline-offset-2 text-[#9ef7be] hover:text-white break-all'
        : 'underline decoration-[var(--accent)]/80 underline-offset-2 text-[var(--accent)] hover:opacity-80 break-all';

  const cls = linkClassName || defaultLinkCls;

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.type !== 'link' || !seg.href) {
          return <span key={idx}>{seg.value}</span>;
        }
        if (seg.internalPath) {
          return (
            <Link
              key={idx}
              to={seg.invite?.internalPath || seg.internalPath}
              onClick={(e) => e.stopPropagation()}
              className={cls}
            >
              {seg.value}
            </Link>
          );
        }
        return (
          <a
            key={idx}
            href={seg.href}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className={cls}
          >
            {seg.value}
          </a>
        );
      })}
      {invites.length > 0 && (
        <div className="mt-2 space-y-2">
          {invites.map((inv) => (
            <InviteLinkCard
              key={`${inv.communityId || ''}_${inv.inviteCode || ''}`}
              invite={inv}
              outgoing={variant === 'outgoing'}
            />
          ))}
        </div>
      )}
    </>
  );
}

interface InvitePreviewData {
  communityId: string;
  name: string;
  kind: SpaceKind;
  description?: string;
  iconColor?: string;
  photoURL?: string;
  memberCount?: number;
  isPublic?: boolean;
}

function InviteLinkCard({ invite, outgoing }: { invite: HaxchatInviteTarget; outgoing?: boolean }) {
  const [preview, setPreview] = useState<InvitePreviewData | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const timeoutId = window.setTimeout(() => {
      if (!cancelled) setLoaded(true);
    }, 3500);
    const load = async () => {
      try {
        // 1. Try groupInvites/{code} first (works for private AND public groups!)
        if (invite.inviteCode) {
          const invSnap = await getDoc(doc(db, 'groupInvites', invite.inviteCode));
          if (!cancelled && invSnap.exists()) {
            const d = invSnap.data() as InvitePreviewData;
            setPreview({
              communityId: d.communityId,
              name: d.name,
              kind: d.kind || 'group',
              description: d.description,
              iconColor: d.iconColor,
              photoURL: d.photoURL,
              memberCount: d.memberCount,
              isPublic: d.isPublic,
            });
            setLoaded(true);
            return;
          }
        }
        // 2. Fallback to communities/{id} (works for public spaces or existing members)
        if (invite.communityId) {
          const snap = await getDoc(doc(db, 'communities', invite.communityId));
          if (!cancelled && snap.exists()) {
            const c = snap.data() as Community;
            setPreview({
              communityId: c.communityId,
              name: c.name,
              kind: c.kind || 'group',
              description: c.description,
              iconColor: c.iconColor,
              photoURL: c.photoURL,
              memberCount: c.memberCount,
              isPublic: c.isPublic,
            });
            setLoaded(true);
            return;
          }
        }
      } catch {
        // Keep generic WhatsApp-style invite card if rules restrict preview
      } finally {
        window.clearTimeout(timeoutId);
        if (!cancelled) setLoaded(true);
      }
    };
    void load();
    return () => {
      cancelled = true;
      window.clearTimeout(timeoutId);
    };
  }, [invite.communityId, invite.inviteCode]);

  const kindLabel =
    preview?.kind === 'channel'
      ? 'Channel'
      : preview?.kind === 'community'
        ? 'Community'
        : 'Group';
  const Icon =
    preview?.kind === 'channel' ? Megaphone : preview?.kind === 'community' ? Hash : Users;

  return (
    <Link
      to={invite.internalPath}
      onClick={(e) => e.stopPropagation()}
      className={`flex items-center gap-3 rounded-xl border p-2.5 text-left transition ${
        outgoing
          ? 'border-[#39E879]/35 bg-black/25 text-white hover:bg-black/35'
          : 'border-[var(--border)] bg-[var(--surface-2)]/80 text-[var(--text)] hover:border-[var(--accent)]'
      }`}
    >
      <div
        className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl text-white"
        style={{ backgroundColor: preview?.iconColor || '#1e6e43' }}
      >
        {preview?.photoURL ? (
          <img src={preview.photoURL} alt="" className="h-full w-full object-cover" />
        ) : (
          <Icon className="h-5 w-5" />
        )}
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-bold">
          {preview?.name || (loaded ? `${kindLabel} Invite` : 'Invite link')}
        </p>
        <p className={`mt-0.5 flex items-center gap-1 truncate text-[10px] ${outgoing ? 'text-white/70' : 'text-[var(--text-muted)]'}`}>
          {preview?.isPublic === false ? <Lock className="h-2.5 w-2.5 shrink-0" /> : <Globe className="h-2.5 w-2.5 shrink-0" />}
          <span>
            {preview?.memberCount
              ? `${kindLabel} · ${preview.memberCount} member${preview.memberCount === 1 ? '' : 's'}`
              : invite.inviteCode
                ? `Code: ${invite.inviteCode}`
                : 'Tap to view & join'}
          </span>
        </p>
      </div>
      <span
        className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold ${
          outgoing
            ? 'bg-[#39E879] text-[#080D0B]'
            : 'bg-[var(--accent)] text-[var(--accent-fg)]'
        }`}
      >
        Open
        <ExternalLink className="h-3 w-3" />
      </span>
    </Link>
  );
}
