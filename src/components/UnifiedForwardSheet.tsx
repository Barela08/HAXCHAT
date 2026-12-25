import {
  collection,
  doc,
  getDocs,
  increment,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  Check,
  Forward,
  Loader2,
  Megaphone,
  MessageSquare,
  Search,
  Send,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { db } from '../lib/firebase';
import type { CommunityChannel, CommunityRef, Message, UserChatMeta } from '../lib/types';
import { generateSafeId, MESSAGE_TEXT_MAX } from '../lib/validation';
import { Avatar } from './Avatar';

export type ForwardTab = 'users' | 'groups' | 'communities';

interface ForwardTargetSelection {
  users: Set<string>;
  groups: Set<string>;
  communities: Set<string>;
}

interface UnifiedForwardSheetProps {
  open: boolean;
  uid: string;
  senderUsername: string;
  senderDisplayName: string;
  message: Message | null;
  chats: UserChatMeta[];
  resolveName: (peerUid: string, fallbackName: string) => string;
  onClose: () => void;
  onSent: (summary: string) => void;
}

function formatForwardPreview(msg: Message): string {
  if (msg.text && msg.text.trim()) return msg.text.trim().slice(0, 180);
  if (msg.messageType === 'image') return '📷 Photo';
  if (msg.messageType === 'video') return '🎥 Video';
  if (msg.messageType === 'gif') return 'GIF';
  if (msg.messageType === 'voice') return '🎤 Voice message';
  if (msg.messageType === 'audio') return '🎵 Audio';
  if (msg.messageType === 'document') return msg.attachment?.name ? `📎 ${msg.attachment.name}` : '📎 Document';
  return 'Forwarded message';
}

export function UnifiedForwardSheet({
  open,
  uid,
  senderUsername,
  senderDisplayName,
  message,
  chats,
  resolveName,
  onClose,
  onSent,
}: UnifiedForwardSheetProps) {
  const [tab, setTab] = useState<ForwardTab>('users');
  const [search, setSearch] = useState('');
  const [spaces, setSpaces] = useState<CommunityRef[]>([]);
  const [loadingSpaces, setLoadingSpaces] = useState(false);
  const [sending, setSending] = useState(false);
  const [selected, setSelected] = useState<ForwardTargetSelection>({
    users: new Set(),
    groups: new Set(),
    communities: new Set(),
  });

  useEffect(() => {
    if (!open || !uid) return;
    setTab('users');
    setSearch('');
    setSelected({ users: new Set(), groups: new Set(), communities: new Set() });
    let active = true;
    setLoadingSpaces(true);
    getDocs(query(collection(db, 'users', uid, 'communityRefs'), limit(100)))
      .then((snap) => {
        if (!active) return;
        const rows = snap.docs
          .map((d) => d.data() as CommunityRef)
          .sort((a, b) => a.name.localeCompare(b.name));
        setSpaces(rows);
      })
      .catch(() => {
        if (active) setSpaces([]);
      })
      .finally(() => {
        if (active) setLoadingSpaces(false);
      });
    return () => {
      active = false;
    };
  }, [open, uid]);

  const groups = useMemo(
    () => spaces.filter((s) => (s.kind || 'community') === 'group'),
    [spaces],
  );
  const communities = useMemo(
    () => spaces.filter((s) => (s.kind || 'community') !== 'group'),
    [spaces],
  );

  const q = search.trim().toLowerCase();

  const filteredUsers = useMemo(() => {
    if (!q) return chats;
    return chats.filter((c) => {
      const display = resolveName(c.peerUid, c.peerDisplayName).toLowerCase();
      return display.includes(q) || c.peerUsername.toLowerCase().includes(q);
    });
  }, [chats, q, resolveName]);

  const filteredGroups = useMemo(() => {
    if (!q) return groups;
    return groups.filter((g) => g.name.toLowerCase().includes(q));
  }, [groups, q]);

  const filteredCommunities = useMemo(() => {
    if (!q) return communities;
    return communities.filter((c) => c.name.toLowerCase().includes(q));
  }, [communities, q]);

  const totalSelected =
    selected.users.size + selected.groups.size + selected.communities.size;

  const toggleSelection = (bucket: ForwardTab, id: string) => {
    setSelected((prev) => {
      const next = new Set(prev[bucket]);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return { ...prev, [bucket]: next };
    });
  };

  const handleBulkSend = async () => {
    if (!message || !uid || totalSelected === 0 || sending) return;
    setSending(true);
    const preview = formatForwardPreview(message);
    const cleanText = (message.text || preview).slice(0, MESSAGE_TEXT_MAX);
    const msgType = message.messageType || 'text';
    const attachmentPayload = message.attachment ? { ...message.attachment } : null;

    const tasks: Array<Promise<boolean>> = [];

    // 1. Direct individual chats
    for (const convId of selected.users) {
      const targetChat = chats.find((c) => c.conversationId === convId);
      if (!targetChat) continue;
      tasks.push(
        (async () => {
          const msgId = generateSafeId('msg');
          const batch = writeBatch(db);
          batch.set(doc(db, 'conversations', convId, 'messages', msgId), {
            messageId: msgId,
            conversationId: convId,
            senderId: uid,
            messageType: msgType,
            text: cleanText,
            replyTo: null,
            attachment: attachmentPayload,
            reactions: {},
            forwarded: true,
            edited: false,
            deleted: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'conversations', convId), {
            lastMessageText: preview,
            lastMessageSenderId: uid,
            lastMessageType: msgType,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'users', uid, 'chats', convId), {
            lastMessageText: preview,
            lastMessageSenderId: uid,
            lastMessageType: msgType,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'users', targetChat.peerUid, 'chats', convId), {
            lastMessageText: preview,
            lastMessageSenderId: uid,
            lastMessageType: msgType,
            unreadCount: increment(1),
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
          return true;
        })().catch(() => false),
      );
    }

    // 2. Groups & Communities (post into the primary chat / first writable channel)
    const spaceIds = [...selected.groups, ...selected.communities];
    for (const communityId of spaceIds) {
      tasks.push(
        (async () => {
          const chSnap = await getDocs(query(collection(db, 'communities', communityId, 'channels'), limit(10)));
          if (chSnap.empty) return false;
          const channels = chSnap.docs.map((d) => d.data() as CommunityChannel);
          const preferred =
            channels.find((ch) => ch.name === 'chat') ||
            channels.find((ch) => ch.name === 'general') ||
            channels.find((ch) => ch.type === 'subgroup') ||
            channels[0];
          const msgId = generateSafeId('cmsg');
          const batch = writeBatch(db);
          batch.set(
            doc(db, 'communities', communityId, 'channels', preferred.channelId, 'messages', msgId),
            {
              messageId: msgId,
              senderUid: uid,
              senderUsername,
              senderDisplayName: senderDisplayName || senderUsername,
              text: cleanText,
              ...(attachmentPayload ? { attachment: attachmentPayload } : {}),
              createdAt: serverTimestamp(),
            },
          );
          await batch.commit();
          return true;
        })().catch(() => false),
      );
    }

    const results = await Promise.allSettled(tasks);
    const okCount = results.filter((r) => r.status === 'fulfilled' && r.value).length;
    setSending(false);
    if (okCount > 0) {
      onSent(
        okCount === 1
          ? 'Forwarded to 1 destination'
          : `Forwarded to ${okCount} destinations`,
      );
      onClose();
    } else {
      onSent('Could not forward to the selected destinations (check permissions).');
    }
  };

  if (!open || !message) return null;

  const previewText = formatForwardPreview(message);

  return (
    <div
      className="fixed inset-0 z-[115] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Send to users, groups, or communities"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-[var(--border)] bg-[var(--surface)] shadow-2xl sm:rounded-3xl"
      >
        {/* Drag handle on mobile */}
        <div className="mx-auto mt-2.5 h-1.5 w-10 rounded-full bg-[var(--border)] sm:hidden" aria-hidden="true" />

        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 font-display text-base font-bold text-[var(--text)]">
              <Forward className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              Send To…
            </h2>
            <p className="mt-0.5 truncate text-xs text-[var(--text-muted)]">
              {previewText}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Search + Segmented Tabs */}
        <div className="space-y-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={`Search ${tab}…`}
              aria-label={`Search ${tab}`}
              className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--surface-2)] p-1" role="tablist">
            {(
              [
                ['users', 'Users', MessageSquare, selected.users.size],
                ['groups', 'Groups', Users, selected.groups.size],
                ['communities', 'Communities', Megaphone, selected.communities.size],
              ] as const
            ).map(([id, label, Icon, count]) => {
              const active = tab === id;
              return (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(id)}
                  className={`flex min-h-[36px] items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2 text-xs font-semibold transition ${
                    active
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span className="truncate">{label}</span>
                  {count > 0 && (
                    <span className="font-mono-tabular text-[10px] text-[var(--accent)]">
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Scrollable Target List */}
        <div className="min-h-[220px] flex-1 overflow-y-auto px-3 py-2">
          {tab === 'users' && (
            filteredUsers.length === 0 ? (
              <p className="py-12 text-center text-xs text-[var(--text-muted)]">
                No matching chats found.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]/60">
                {filteredUsers.map((c) => {
                  const name = resolveName(c.peerUid, c.peerDisplayName);
                  const checked = selected.users.has(c.conversationId);
                  return (
                    <li key={c.conversationId}>
                      <button
                        type="button"
                        onClick={() => toggleSelection('users', c.conversationId)}
                        className="flex min-h-[56px] w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-[var(--surface-2)]/60"
                      >
                        <Avatar name={name} photoURL={c.peerPhotoURL} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[var(--text)]">{name}</p>
                          <p className="truncate text-xs text-[var(--text-muted)]">@{c.peerUsername}</p>
                        </div>
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                            checked
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'border-[var(--border)] bg-[var(--bg)]'
                          }`}
                          aria-hidden="true"
                        >
                          {checked && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          )}

          {tab === 'groups' && (
            loadingSpaces ? (
              <div className="flex items-center justify-center py-12 text-xs text-[var(--text-muted)]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading groups…
              </div>
            ) : filteredGroups.length === 0 ? (
              <p className="py-12 text-center text-xs text-[var(--text-muted)]">
                No joined groups match your search.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]/60">
                {filteredGroups.map((g) => {
                  const checked = selected.groups.has(g.communityId);
                  return (
                    <li key={g.communityId}>
                      <button
                        type="button"
                        onClick={() => toggleSelection('groups', g.communityId)}
                        className="flex min-h-[56px] w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-[var(--surface-2)]/60"
                      >
                        <span
                          className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-bold text-[#080D0B]"
                          style={{ backgroundColor: g.iconColor || '#39E879' }}
                        >
                          {g.photoURL ? (
                            <img src={g.photoURL} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                          ) : (
                            g.name.slice(0, 1).toUpperCase()
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[var(--text)]">{g.name}</p>
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            Group · {g.role}
                          </p>
                        </div>
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                            checked
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'border-[var(--border)] bg-[var(--bg)]'
                          }`}
                          aria-hidden="true"
                        >
                          {checked && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          )}

          {tab === 'communities' && (
            loadingSpaces ? (
              <div className="flex items-center justify-center py-12 text-xs text-[var(--text-muted)]">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading communities…
              </div>
            ) : filteredCommunities.length === 0 ? (
              <p className="py-12 text-center text-xs text-[var(--text-muted)]">
                No joined communities or channels found.
              </p>
            ) : (
              <ul className="divide-y divide-[var(--border-subtle)]/60">
                {filteredCommunities.map((c) => {
                  const checked = selected.communities.has(c.communityId);
                  return (
                    <li key={c.communityId}>
                      <button
                        type="button"
                        onClick={() => toggleSelection('communities', c.communityId)}
                        className="flex min-h-[56px] w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-[var(--surface-2)]/60"
                      >
                        <span
                          className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-bold text-[#080D0B]"
                          style={{ backgroundColor: c.iconColor || '#00C8D7' }}
                        >
                          {c.photoURL ? (
                            <img src={c.photoURL} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
                          ) : (
                            c.name.slice(0, 1).toUpperCase()
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-semibold text-[var(--text)]">{c.name}</p>
                          <p className="truncate text-xs capitalize text-[var(--text-muted)]">
                            {c.kind || 'community'} · {c.role}
                          </p>
                        </div>
                        <span
                          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition ${
                            checked
                              ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                              : 'border-[var(--border)] bg-[var(--bg)]'
                          }`}
                          aria-hidden="true"
                        >
                          {checked && <Check className="h-3.5 w-3.5" />}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )
          )}
        </div>

        {/* Sticky Bottom Send Bar */}
        <div className="border-t border-[var(--border-subtle)] bg-[var(--surface)] p-4">
          <button
            type="button"
            disabled={totalSelected === 0 || sending}
            onClick={() => void handleBulkSend()}
            className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-bold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            {sending ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Sending…
              </>
            ) : (
              <>
                <Send className="h-4 w-4" aria-hidden="true" />
                {totalSelected === 0 ? 'Select recipients to send' : `Send (${totalSelected})`}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
