import {
  ArrowLeft,
  CheckCircle2,
  CircleDashed,
  Clock,
  Image as ImageIcon,
  LifeBuoy,
  Loader2,
  MessageSquare,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  Search,
  Send,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { LinkifiedText } from '../../components/LinkifiedText';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { Avatar } from '../../components/Avatar';
import { HaxAssistantBadge } from '../../components/HaxAssistantBadge';
import { HaxchatLogo } from '../../components/HaxchatLogo';
import { GeminiAiStatusCard } from '../../components/admin/GeminiAiStatusCard';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import {
  prepareAdminBroadcastMedia,
  type BroadcastMediaAttachment,
} from '../../lib/adminBroadcastMedia';
import { triggerWebPushNotification } from '../../lib/pushNotifications';
import { toDateSafe, personalizeMessageText } from '../../lib/validation';
import type { SupportMessage, SupportThread, UserPublicProfile } from '../../lib/types';

const DEFAULT_WELCOME_SUPPORT_MESSAGE =
  'Hi {name}! Welcome to HAXCHAT by HackifyPro 🎉 Thanks for being with us. Search @username or sync your contacts to chat, call, and share updates. Reply right here anytime you need support!';

function formatShortTime(ts: Timestamp | null | undefined): string {
  if (!ts) return '';
  try {
    const d = toDateSafe(ts); if (!d) return ''; return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function AdminSupportPage() {
  const { user, logAdminAudit } = useAuth();
  const { showToast } = useToast();

  const [threads, setThreads] = useState<SupportThread[]>([]);
  const [loadingThreads, setLoadingThreads] = useState(true);
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [search, setSearch] = useState('');

  const [selectedUid, setSelectedUid] = useState<string | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  const [reply, setReply] = useState('');
  const [sending, setSending] = useState(false);
  const [updatingStatus, setUpdatingStatus] = useState(false);
  const [togglingAi, setTogglingAi] = useState(false);
  const [draftingAi, setDraftingAi] = useState(false);

  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastLoading, setBroadcastLoading] = useState(false);
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastText, setBroadcastText] = useState('');
  const [broadcastMode, setBroadcastMode] = useState<'all' | 'selected'>('all');
  const [broadcastUserSearch, setBroadcastUserSearch] = useState('');
  const [selectedRecipientUids, setSelectedRecipientUids] = useState<string[]>([]);
  const [broadcastMedia, setBroadcastMedia] = useState<BroadcastMediaAttachment | null>(null);
  const [preparingMedia, setPreparingMedia] = useState(false);
  const [autoPersonalize, setAutoPersonalize] = useState(true);
  const [allUsers, setAllUsers] = useState<UserPublicProfile[]>([]);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name?: string } | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const mediaInputRef = useRef<HTMLInputElement | null>(null);

  const handleToggleAiPaused = async () => {
    if (!selectedThread) return;
    const nextPaused = !selectedThread.aiPaused;
    setTogglingAi(true);
    try {
      await updateDoc(doc(db, 'supportChats', selectedThread.ownerUid), {
        aiPaused: nextPaused,
        updatedAt: serverTimestamp(),
      });
      showToast(
        nextPaused
          ? 'Charlie paused for this chat. Only human Admin replies will go out.'
          : 'Charlie auto-reply resumed for this chat.',
        'success',
      );
      void logAdminAudit(
        'support_ai_toggle',
        'user',
        selectedThread.ownerUid,
        `${nextPaused ? 'Paused' : 'Resumed'} Charlie AI auto-reply for @${selectedThread.username}.`,
      ).catch(() => {});
    } catch (err) {
      showToast('Failed to toggle Charlie setting. Deploy updated firestore.rules if needed.', 'error');
      try {
        handleFirestoreError(err, OperationType.UPDATE, `supportChats/${selectedThread.ownerUid}`);
      } catch {
        // Handled via toast
      }
    } finally {
      setTogglingAi(false);
    }
  };

  const handleDraftWithAi = async () => {
    if (!user || !selectedThread) return;
    setDraftingAi(true);
    try {
      const token = await user.getIdToken();
      const history = messages.slice(-10).map((m) => ({
        role: m.senderRole,
        text: m.text.slice(0, 800),
      }));
      const res = await fetch('/api/support/ai-reply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          mode: 'admin_draft',
          message: reply.trim(),
          history,
        }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        showToast('Charlie reply API route is not live on this server yet. Restart or redeploy.', 'error');
        return;
      }
      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (res.ok && data.reply) {
        setReply(data.reply.slice(0, 2000));
        showToast("Charlie's draft added — edit if needed and click Send.", 'success');
      } else {
        showToast(data.error || `Could not get a draft from Charlie (HTTP ${res.status}).`, 'error');
      }
    } catch {
      showToast('Could not reach Charlie right now.', 'error');
    } finally {
      setDraftingAi(false);
    }
  };

  useEffect(() => {
    const q = query(collection(db, 'supportChats'), orderBy('updatedAt', 'desc'), limit(100));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as SupportThread);
        setThreads(list);
        setLoadingThreads(false);
      },
      (err) => {
        setLoadingThreads(false);
        showToast('Could not load support conversations.', 'error');
        try {
          handleFirestoreError(err, OperationType.LIST, 'supportChats');
        } catch {
          // Handled via toast
        }
      },
    );
    return unsub;
  }, [showToast]);

  const selectedThread = useMemo(
    () => threads.find((t) => t.ownerUid === selectedUid) ?? null,
    [threads, selectedUid],
  );

  useEffect(() => {
    if (!selectedUid) {
      setMessages([]);
      return;
    }

    setLoadingMessages(true);
    const msgsQuery = query(
      collection(db, 'supportChats', selectedUid, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(150),
    );
    const unsub = onSnapshot(
      msgsQuery,
      (snap) => {
        setMessages(snap.docs.map((d) => d.data() as SupportMessage));
        setLoadingMessages(false);
      },
      (err) => {
        setLoadingMessages(false);
        showToast('Could not load messages for this support chat.', 'error');
        try {
          handleFirestoreError(err, OperationType.LIST, `supportChats/${selectedUid}/messages`);
        } catch {
          // Handled via toast
        }
      },
    );

    return unsub;
  }, [selectedUid, showToast]);

  // Clear admin unread count whenever opening a thread with unread messages
  useEffect(() => {
    if (!selectedThread || selectedThread.adminUnreadCount <= 0) return;
    void updateDoc(doc(db, 'supportChats', selectedThread.ownerUid), {
      adminUnreadCount: 0,
      updatedAt: serverTimestamp(),
    }).catch(() => {
      // Ignore transient write errors
    });
  }, [selectedThread?.ownerUid, selectedThread?.adminUnreadCount]);

  useEffect(() => {
    if (messages.length > 0) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages.length, selectedUid]);

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threads.filter((t) => {
      if (filter !== 'all' && t.status !== filter) return false;
      if (!q) return true;
      return (
        t.displayName.toLowerCase().includes(q) ||
        t.username.toLowerCase().includes(q) ||
        (t.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [threads, filter, search]);

  const totalUnread = useMemo(
    () => threads.reduce((acc, t) => acc + (t.adminUnreadCount || 0), 0),
    [threads],
  );

  const openCount = useMemo(
    () => threads.filter((t) => t.status === 'open').length,
    [threads],
  );

  const handleSendReply = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !selectedThread) return;

    const clean = reply.trim();
    if (!clean) return;
    if (clean.length > 2000) {
      showToast('Reply must be 2,000 characters or fewer.', 'error');
      return;
    }

    setSending(true);
    const msgId = `smsg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const threadRef = doc(db, 'supportChats', selectedThread.ownerUid);
    const msgRef = doc(db, 'supportChats', selectedThread.ownerUid, 'messages', msgId);

    try {
      const batch = writeBatch(db);
      batch.set(msgRef, {
        messageId: msgId,
        senderUid: user.uid,
        senderRole: 'admin',
        senderName: 'HackifyPro Support',
        text: clean,
        createdAt: serverTimestamp(),
      });
      batch.update(threadRef, {
        lastMessageText: clean.slice(0, 200),
        lastSenderRole: 'admin',
        status: selectedThread.status,
        adminUnreadCount: 0,
        userUnreadCount: Math.min(9999, (selectedThread.userUnreadCount || 0) + 1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setReply('');
      void triggerWebPushNotification(user, {
        recipientUids: [selectedThread.ownerUid],
        title: 'HackifyPro Support',
        body: clean.slice(0, 140),
        url: '/app/help',
        tag: `support_${selectedThread.ownerUid}`,
        kind: 'support',
      });
      void logAdminAudit(
        'support_reply',
        'user',
        selectedThread.ownerUid,
        `Replied to support chat for @${selectedThread.username}.`,
      ).catch(() => {});
    } catch (err) {
      showToast('Could not send reply. Please retry.', 'error');
      try {
        handleFirestoreError(err, OperationType.WRITE, `supportChats/${selectedThread.ownerUid}`);
      } catch {
        // Handled via toast
      }
    } finally {
      setSending(false);
    }
  };

  const combinedRecipients = useMemo(() => {
    const existingMap = new Map(threads.map((t) => [t.ownerUid, t]));
    const targetMap = new Map<
      string,
      {
        uid: string;
        username: string;
        displayName: string;
        photoURL?: string;
        hasThread: boolean;
        currentUnread: number;
        currentStatus: 'open' | 'resolved';
      }
    >();

    for (const t of threads) {
      targetMap.set(t.ownerUid, {
        uid: t.ownerUid,
        username: t.username || 'user',
        displayName: t.displayName || 'HAXCHAT User',
        photoURL: t.photoURL,
        hasThread: true,
        currentUnread: t.userUnreadCount || 0,
        currentStatus: t.status || 'open',
      });
    }

    for (const u of allUsers) {
      if (!u.uid || targetMap.has(u.uid)) continue;
      const existing = existingMap.get(u.uid);
      targetMap.set(u.uid, {
        uid: u.uid,
        username: (u.username || 'user').slice(0, 30),
        displayName: (u.displayName || u.username || 'HAXCHAT User').slice(0, 60),
        photoURL: u.photoURL,
        hasThread: Boolean(existing),
        currentUnread: existing?.userUnreadCount || 0,
        currentStatus: existing?.status || 'open',
      });
    }

    return Array.from(targetMap.values()).sort((a, b) =>
      a.displayName.localeCompare(b.displayName),
    );
  }, [threads, allUsers]);

  const filteredBroadcastUsers = useMemo(() => {
    const q = broadcastUserSearch.trim().toLowerCase();
    if (!q) return combinedRecipients;
    return combinedRecipients.filter(
      (r) =>
        r.displayName.toLowerCase().includes(q) ||
        r.username.toLowerCase().includes(q) ||
        r.uid.toLowerCase().includes(q),
    );
  }, [combinedRecipients, broadcastUserSearch]);

  const handleOpenBroadcast = async (presetText?: string) => {
    if (typeof presetText === 'string') {
      setBroadcastText(presetText);
    } else {
      setBroadcastText('');
    }
    setBroadcastMedia(null);
    setBroadcastMode('all');
    setBroadcastUserSearch('');
    setSelectedRecipientUids([]);
    setBroadcastOpen(true);
    setBroadcastLoading(true);
    try {
      const snap = await getDocs(collection(db, 'users'));
      const list = snap.docs
        .map((d) => ({ ...(d.data() as UserPublicProfile), uid: (d.data() as UserPublicProfile).uid || d.id }))
        .filter((u) => Boolean(u.uid));
      setAllUsers(list);
    } catch {
      // Fallback to existing support threads if listing users fails
      setAllUsers([]);
      showToast('Could not load full user list; existing support threads will be used.', 'info');
    } finally {
      setBroadcastLoading(false);
    }
  };

  const handlePickBroadcastMedia = async (file: File | undefined) => {
    if (!file) return;
    setPreparingMedia(true);
    try {
      const prepared = await prepareAdminBroadcastMedia(file, 'support');
      setBroadcastMedia(prepared);
      showToast(`${prepared.mediaType === 'video' ? 'Video' : 'Photo'} ready to send.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to attach file.', 'error');
    } finally {
      setPreparingMedia(false);
      if (mediaInputRef.current) mediaInputRef.current.value = '';
    }
  };

  const toggleRecipientUid = (targetUid: string) => {
    setSelectedRecipientUids((prev) =>
      prev.includes(targetUid) ? prev.filter((id) => id !== targetUid) : [...prev, targetUid],
    );
  };

  const handleSendBroadcast = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const rawClean = broadcastText.trim();
    const mediaValue = broadcastMedia?.mediaUrl || broadcastMedia?.mediaDataUrl;
    const fallbackCaption =
      broadcastMedia?.mediaType === 'video'
        ? '🎥 Video'
        : broadcastMedia?.mediaType === 'image'
          ? '📷 Photo'
          : '';
    const clean = rawClean || fallbackCaption;
    if (!clean) {
      showToast('Message likhein ya photo/video attach karein.', 'error');
      return;
    }
    if (clean.length > 2000) {
      showToast('Message must be 2,000 characters or fewer.', 'error');
      return;
    }

    const targets =
      broadcastMode === 'all'
        ? combinedRecipients
        : combinedRecipients.filter((r) => selectedRecipientUids.includes(r.uid));
    if (targets.length === 0) {
      showToast(
        broadcastMode === 'selected'
          ? 'Kam se kam ek user select karein.'
          : 'No users found to message.',
        'error',
      );
      return;
    }

    setBroadcastSending(true);
    let sentCount = 0;
    let failedCount = 0;

    try {
      const BATCH_USERS = 100; // 2 writes per user = 200 ops (< 500 Firestore batch limit)
      for (let i = 0; i < targets.length; i += BATCH_USERS) {
        const chunk = targets.slice(i, i + BATCH_USERS);
        const batch = writeBatch(db);
        for (const target of chunk) {
          const personalizedText = personalizeMessageText(
            clean,
            { displayName: target.displayName, username: target.username },
            { autoPrependGreeting: autoPersonalize, maxLength: 2000 },
          );
          const msgId = `smsg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const threadRef = doc(db, 'supportChats', target.uid);
          const msgRef = doc(db, 'supportChats', target.uid, 'messages', msgId);

          const msgPayload: Record<string, unknown> = {
            messageId: msgId,
            senderUid: user.uid,
            senderRole: 'admin',
            senderName: 'HackifyPro Support',
            text: personalizedText,
            createdAt: serverTimestamp(),
          };
          if (broadcastMedia && mediaValue) {
            msgPayload.mediaType = broadcastMedia.mediaType;
            msgPayload.mediaUrl = mediaValue;
            msgPayload.mediaName = broadcastMedia.mediaName.slice(0, 160);
          }
          batch.set(msgRef, msgPayload);

          const snippet = (
            rawClean
              ? personalizedText
              : broadcastMedia?.mediaType === 'video'
                ? '🎥 Sent a video'
                : '📷 Sent a photo'
          ).slice(0, 200);

          if (target.hasThread) {
            batch.update(threadRef, {
              lastMessageText: snippet,
              lastSenderRole: 'admin',
              status: target.currentStatus,
              adminUnreadCount: 0,
              userUnreadCount: Math.min(9999, target.currentUnread + 1),
              updatedAt: serverTimestamp(),
            });
          } else {
            const safeThread: Record<string, unknown> = {
              ownerUid: target.uid,
              username: target.username,
              displayName: target.displayName,
              status: 'open',
              lastMessageText: snippet,
              lastSenderRole: 'admin',
              adminUnreadCount: 0,
              userUnreadCount: 1,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            };
            if (typeof target.photoURL === 'string' && /^https:\/\//i.test(target.photoURL)) {
              safeThread.photoURL = target.photoURL;
            }
            batch.set(threadRef, safeThread);
          }
        }
        try {
          await batch.commit();
          sentCount += chunk.length;
        } catch {
          failedCount += chunk.length;
        }
      }

      if (sentCount > 0) {
        const pushPreview = (
          rawClean
            ? rawClean
                .replace(/^(hi|hello|hey)\s+\{\{?\s*(name|first_?name|username)\s*\}?\}[,!.\s]*/i, '')
                .replace(/\{\{?\s*(name|first_?name|username)\s*\}?\}/gi, '')
                .replace(/\s+/g, ' ')
                .trim()
            : broadcastMedia?.mediaType === 'video'
              ? 'HackifyPro Support sent you a video.'
              : 'HackifyPro Support sent you a photo.'
        ).slice(0, 140);

        if (broadcastMode === 'all') {
          void triggerWebPushNotification(user, {
            broadcastAll: true,
            title: 'HackifyPro Support',
            body: pushPreview || clean.slice(0, 140),
            url: '/app/help',
            tag: 'haxchat_support_broadcast',
            kind: 'support',
          });
        } else {
          const uids = targets.map((t) => t.uid);
          for (let i = 0; i < uids.length; i += 50) {
            void triggerWebPushNotification(user, {
              recipientUids: uids.slice(i, i + 50),
              title: 'HackifyPro Support',
              body: pushPreview || clean.slice(0, 140),
              url: '/app/help',
              tag: 'haxchat_support_broadcast',
              kind: 'support',
            });
          }
        }
        void logAdminAudit(
          'support_broadcast',
          'user',
          broadcastMode === 'all' ? 'all_users' : `${targets.length}_selected`,
          `Sent Help & Support ${broadcastMedia ? broadcastMedia.mediaType : 'message'} to ${sentCount}/${targets.length} user(s).`,
        ).catch(() => {});
        showToast(
          `Support message sent to ${sentCount}/${targets.length} user(s)${failedCount ? ` (${failedCount} failed)` : ''}.`,
          'success',
        );
        setBroadcastOpen(false);
        setBroadcastText('');
        setBroadcastMedia(null);
        setSelectedRecipientUids([]);
      } else {
        showToast(
          'Broadcast failed due to Firestore permissions. Deploy the updated firestore.rules and try again.',
          'error',
        );
      }
    } finally {
      setBroadcastSending(false);
    }
  };

  const handleToggleStatus = async () => {
    if (!selectedThread) return;
    const nextStatus = selectedThread.status === 'open' ? 'resolved' : 'open';
    setUpdatingStatus(true);
    try {
      await updateDoc(doc(db, 'supportChats', selectedThread.ownerUid), {
        status: nextStatus,
        adminUnreadCount: 0,
        updatedAt: serverTimestamp(),
      });
      showToast(
        nextStatus === 'resolved' ? 'Conversation marked as resolved.' : 'Conversation reopened.',
        'success',
      );
      void logAdminAudit(
        'support_status',
        'user',
        selectedThread.ownerUid,
        `Marked support chat for @${selectedThread.username} as ${nextStatus}.`,
      ).catch(() => {});
    } catch (err) {
      showToast('Failed to update conversation status.', 'error');
      try {
        handleFirestoreError(err, OperationType.UPDATE, `supportChats/${selectedThread.ownerUid}`);
      } catch {
        // Handled via toast
      }
    } finally {
      setUpdatingStatus(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="flex items-center gap-3">
          <Link
            to="/app/updates/create"
            title="Post a story update"
            aria-label="Post a story update"
            className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-gradient-to-tr from-[#39E879] via-[#17D8AC] to-[#00C8D7] p-[2px] transition hover:scale-[1.03]"
          >
            <span className="flex h-full w-full items-center justify-center rounded-full bg-[#091815]">
              <HaxchatLogo size={24} />
            </span>
            <span
              aria-hidden="true"
              className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[var(--bg)] bg-[#1CD8AD] text-[10px] font-bold leading-none text-[#051812]"
            >
              +
            </span>
          </Link>
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text)]">
              Support Chats
            </h1>
            <p className="mt-0.5 text-sm text-[var(--text-muted)]">
              Respond live to user Help &amp; Support messages as HackifyPro Support.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
          <Link
            to="/app/updates/create"
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[#1CD8AD]/40 bg-[#0F241C] px-3.5 text-xs font-semibold text-[#1CD8AD] transition hover:bg-[#143026]"
          >
            <CircleDashed className="h-3.5 w-3.5" aria-hidden="true" />
            Post Story
          </Link>
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-[var(--text)]">
            <Clock className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            {openCount} Open
          </span>
          <span className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-3 py-2 text-[var(--accent)]">
            <MessageSquare className="h-3.5 w-3.5" aria-hidden="true" />
            {totalUnread} Unread
          </span>
          <button
            type="button"
            onClick={() => void handleOpenBroadcast(DEFAULT_WELCOME_SUPPORT_MESSAGE)}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/12 px-3.5 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20"
          >
            <Send className="h-3.5 w-3.5" aria-hidden="true" />
            Send Welcome to All
          </button>
          <button
            type="button"
            onClick={() => void handleOpenBroadcast()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            Send Message / Media
          </button>
        </div>
      </div>

      {/* Read-only Gemini AI Support Status Card (no API key input UI) */}
      <GeminiAiStatusCard />

      <div className="grid min-h-[500px] grid-cols-1 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] lg:h-[calc(100vh-280px)] lg:grid-cols-12">
        {/* Left Thread List */}
        <section
          aria-label="Support conversations"
          className={`flex min-h-0 flex-col border-r border-[var(--border-subtle)] lg:col-span-4 ${
            selectedUid ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="space-y-2.5 border-b border-[var(--border-subtle)] p-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search user or message…"
                className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-3 gap-1 rounded-xl bg-[var(--bg)] p-1">
              {(['all', 'open', 'resolved'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setFilter(tab)}
                  className={`min-h-[34px] rounded-lg text-xs font-semibold capitalize transition ${
                    filter === tab
                      ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {loadingThreads ? (
              <div className="p-6 text-center text-sm text-[var(--text-muted)]">
                Loading support threads…
              </div>
            ) : filteredThreads.length === 0 ? (
              <div className="flex flex-col items-center justify-center p-8 text-center">
                <LifeBuoy className="h-8 w-8 text-[var(--text-muted)]" aria-hidden="true" />
                <p className="mt-2 text-sm font-medium text-[var(--text)]">No support chats yet</p>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Messages sent from Help &amp; Support appear here automatically.
                </p>
              </div>
            ) : (
              filteredThreads.map((t) => {
                const active = t.ownerUid === selectedUid;
                return (
                  <button
                    key={t.ownerUid}
                    type="button"
                    onClick={() => setSelectedUid(t.ownerUid)}
                    className={`flex w-full items-start gap-3 border-b border-[var(--border-subtle)] px-3.5 py-3 text-left transition ${
                      active
                        ? 'bg-[var(--accent)]/12'
                        : 'hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    <Avatar name={t.displayName} photoURL={t.photoURL} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-semibold text-[var(--text)]">
                          {t.displayName}
                        </p>
                        <span className="shrink-0 text-[10px] text-[var(--text-muted)]">
                          {formatShortTime(t.updatedAt)}
                        </span>
                      </div>
                      <p className="truncate text-xs text-[var(--text-muted)]">@{t.username}</p>
                      <div className="mt-1 flex items-center justify-between gap-2">
                        <p className="truncate text-xs text-[var(--text-muted)]">
                          {t.lastSenderRole === 'admin'
                            ? 'You: '
                            : t.lastSenderRole === 'ai'
                              ? 'Charlie: '
                              : ''}
                          {t.lastMessageText || 'No messages yet'}
                        </p>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {t.aiPaused && (
                            <PauseCircle
                              className="h-3.5 w-3.5 text-amber-400"
                              aria-label="Charlie paused"
                            />
                          )}
                          {t.status === 'resolved' && (
                            <CheckCircle2
                              className="h-3.5 w-3.5 text-[var(--text-muted)]"
                              aria-label="Resolved"
                            />
                          )}
                          {t.adminUnreadCount > 0 && (
                            <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-md bg-[var(--accent)] px-1.5 text-[10px] font-bold text-[var(--accent-fg)]">
                              {t.adminUnreadCount}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        {/* Right Conversation View */}
        <section
          aria-label="Active support thread"
          className={`flex min-h-0 flex-col lg:col-span-8 ${
            selectedUid ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {!selectedThread ? (
            <div className="flex h-full flex-col items-center justify-center p-8 text-center">
              <MessageSquare className="h-10 w-10 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-3 font-display text-base font-bold text-[var(--text)]">
                Select a conversation
              </p>
              <p className="mt-1 max-w-xs text-sm text-[var(--text-muted)]">
                Choose a user thread from the left to read their question and reply live.
              </p>
            </div>
          ) : (
            <>
              <div className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
                <div className="flex min-w-0 items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedUid(null)}
                    aria-label="Back to conversations"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text)] lg:hidden"
                  >
                    <ArrowLeft className="h-4 w-4" />
                  </button>
                  <Avatar name={selectedThread.displayName} photoURL={selectedThread.photoURL} size="sm" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold text-[var(--text)]">
                      {selectedThread.displayName}
                    </p>
                    <p className="truncate text-xs text-[var(--text-muted)]">
                      @{selectedThread.username}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleToggleAiPaused()}
                    disabled={togglingAi}
                    title={selectedThread.aiPaused ? 'Resume Charlie auto-reply for this user' : 'Pause Charlie so only Admin replies'}
                    className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition disabled:opacity-50 ${
                      selectedThread.aiPaused
                        ? 'border-amber-500/40 bg-amber-500/12 text-amber-300 hover:bg-amber-500/20'
                        : 'border-[#1CD8AD]/40 bg-[#0F241C] text-[#1CD8AD] hover:bg-[#143026]'
                    }`}
                  >
                    {selectedThread.aiPaused ? (
                      <>
                        <PlayCircle className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="hidden sm:inline">Charlie Paused</span>
                      </>
                    ) : (
                      <>
                        <HaxAssistantBadge size={16} />
                        <span className="hidden sm:inline">Charlie On</span>
                        <PauseCircle className="hidden h-3 w-3 opacity-70 sm:inline" aria-hidden="true" />
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleStatus}
                    disabled={updatingStatus}
                    className="inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-50"
                  >
                    {selectedThread.status === 'open' ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                        <span className="hidden sm:inline">Mark Resolved</span>
                      </>
                    ) : (
                      <>
                        <RotateCcw className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                        <span className="hidden sm:inline">Reopen</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4">
                {loadingMessages ? (
                  <div className="flex h-full items-center justify-center text-sm text-[var(--text-muted)]">
                    Loading messages…
                  </div>
                ) : messages.length === 0 ? (
                  <div className="flex h-full items-center justify-center text-sm text-[var(--text-muted)]">
                    No messages in this conversation yet.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isAdminMsg = msg.senderRole === 'admin';
                    const isAiMsg = msg.senderRole === 'ai';
                    const isRight = isAdminMsg || isAiMsg;
                    return (
                      <div
                        key={msg.messageId}
                        className={`flex flex-col ${isRight ? 'items-end' : 'items-start'}`}
                      >
                        <span className="mb-1 inline-flex items-center gap-1 px-1 text-[11px] font-medium text-[var(--text-muted)]">
                          {isAdminMsg ? (
                            <>
                              <HaxchatLogo size={14} />
                              <span>{msg.senderName || 'HackifyPro Support'}</span>
                            </>
                          ) : isAiMsg ? (
                            <>
                              <HaxAssistantBadge size={16} />
                              <span className="font-semibold text-[#1CD8AD]">
                                {msg.senderName && msg.senderName !== 'HAXCHAT AI' ? msg.senderName : 'Charlie'}
                              </span>
                            </>
                          ) : (
                            selectedThread.displayName
                          )}
                        </span>
                        <div
                          className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                            isAdminMsg
                              ? 'rounded-tr-sm bg-[var(--accent)] text-[var(--accent-fg)]'
                              : isAiMsg
                                ? 'rounded-tr-sm border border-[#1CD8AD]/35 bg-gradient-to-br from-[#0F241C]/90 to-[#081A1D]/90 text-[var(--text)]'
                                : 'rounded-tl-sm border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]'
                          }`}
                        >
                          {msg.mediaUrl && msg.mediaType === 'image' && (
                            <button
                              type="button"
                              onClick={() => setLightboxImage({ url: msg.mediaUrl!, name: msg.mediaName })}
                              className="mb-2 block overflow-hidden rounded-xl border border-black/20 transition hover:opacity-95"
                              aria-label="Open attached photo"
                            >
                              <img
                                src={msg.mediaUrl}
                                alt={msg.mediaName || 'Support attachment'}
                                className="max-h-60 w-full rounded-xl object-cover"
                              />
                            </button>
                          )}
                          {msg.mediaUrl && msg.mediaType === 'video' && (
                            <video
                              src={msg.mediaUrl}
                              controls
                              playsInline
                              preload="metadata"
                              className="mb-2 max-h-60 w-full rounded-xl border border-black/20 bg-black"
                            />
                          )}
                          <LinkifiedText text={msg.text} variant={isAdminMsg ? 'outgoing' : 'default'} showInviteCards />
                        </div>
                        <span className="mt-1 px-1 text-[10px] text-[var(--text-muted)]">
                          {formatShortTime(msg.createdAt)}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={bottomRef} />
              </div>

              <form
                onSubmit={handleSendReply}
                className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg)] p-3"
              >
                <label htmlFor="admin-support-reply" className="sr-only">
                  Reply as HackifyPro Support
                </label>
                <button
                  type="button"
                  onClick={() => void handleDraftWithAi()}
                  disabled={draftingAi || sending}
                  title="Suggest a reply with Charlie (you can edit before sending)"
                  aria-label="Ask Charlie for a suggested reply"
                  className="inline-flex h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-[#1CD8AD]/40 bg-[#0F241C] px-3 text-xs font-semibold text-[#1CD8AD] transition hover:bg-[#143026] disabled:opacity-50"
                >
                  {draftingAi ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <HaxAssistantBadge size={18} />
                  )}
                  <span className="hidden sm:inline">Ask Charlie</span>
                </button>
                <input
                  id="admin-support-reply"
                  type="text"
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  placeholder="Reply as HackifyPro Support…"
                  maxLength={2000}
                  disabled={sending}
                  className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={sending || !reply.trim()}
                  aria-label="Send reply"
                  className="inline-flex h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Send</span>
                </button>
              </form>
            </>
          )}
        </section>
      </div>

      {/* Send Support Message / Photo / Video to All or Selected Users */}
      {broadcastOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Send support message or media"
          onClick={() => !broadcastSending && setBroadcastOpen(false)}
        >
          <form
            onSubmit={handleSendBroadcast}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[92dvh] w-full max-w-xl flex-col gap-4 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-xl sm:p-6"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-[var(--text)]">
                  Send Support Message / Media
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Koi bhi message, photo ya video bhejein — sabhi users ko ya select kiye gaye user(s) ko.
                </p>
              </div>
              <button
                type="button"
                disabled={broadcastSending}
                onClick={() => setBroadcastOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] hover:bg-[var(--surface-2)]"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Recipient Mode Selector */}
            <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setBroadcastMode('all')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      broadcastMode === 'all'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    All Users ({combinedRecipients.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBroadcastMode('selected')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      broadcastMode === 'selected'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    Select Users ({selectedRecipientUids.length})
                  </button>
                </div>
                {broadcastLoading && (
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
                  </span>
                )}
              </div>

              {broadcastMode === 'selected' && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        type="search"
                        value={broadcastUserSearch}
                        onChange={(e) => setBroadcastUserSearch(e.target.value)}
                        placeholder="Search user name or @username…"
                        className="min-h-[36px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-xs focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedRecipientUids(filteredBroadcastUsers.map((r) => r.uid))}
                      className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--surface-2)]"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedRecipientUids([])}
                      className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--surface-2)]"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-1.5">
                    {filteredBroadcastUsers.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[var(--text-muted)]">No matching users.</p>
                    ) : (
                      filteredBroadcastUsers.map((r) => {
                        const checked = selectedRecipientUids.includes(r.uid);
                        return (
                          <label
                            key={r.uid}
                            className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition ${
                              checked ? 'bg-[var(--accent)]/12' : 'hover:bg-[var(--surface-2)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleRecipientUid(r.uid)}
                              className="h-3.5 w-3.5 accent-[var(--accent)]"
                            />
                            <Avatar name={r.displayName} photoURL={r.photoURL} size="sm" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-[var(--text)]">{r.displayName}</p>
                              <p className="truncate text-[11px] text-[var(--text-muted)]">@{r.username}</p>
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Media Attachment Picker */}
            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-muted)]">Attach Photo or Video (Optional)</span>
                <input
                  ref={mediaInputRef}
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={(e) => void handlePickBroadcastMedia(e.target.files?.[0])}
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={preparingMedia || broadcastSending}
                    onClick={() => {
                      if (mediaInputRef.current) {
                        mediaInputRef.current.accept = 'image/*';
                        mediaInputRef.current.click();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 font-semibold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                    Photo
                  </button>
                  <button
                    type="button"
                    disabled={preparingMedia || broadcastSending}
                    onClick={() => {
                      if (mediaInputRef.current) {
                        mediaInputRef.current.accept = 'video/*';
                        mediaInputRef.current.click();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 font-semibold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    <Video className="h-3.5 w-3.5 text-[#1CD8AD]" aria-hidden="true" />
                    Video
                  </button>
                </div>
              </div>
              {preparingMedia && (
                <div className="inline-flex items-center gap-2 text-[var(--accent)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Preparing attachment…
                </div>
              )}
              {broadcastMedia && (
                <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2">
                  <button
                    type="button"
                    onClick={() => setBroadcastMedia(null)}
                    aria-label="Remove attachment"
                    className="absolute right-3 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-white hover:bg-black"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                  {broadcastMedia.mediaType === 'image' ? (
                    <img
                      src={broadcastMedia.previewUrl}
                      alt={broadcastMedia.mediaName}
                      className="max-h-44 w-full rounded-lg object-contain"
                    />
                  ) : (
                    <video
                      src={broadcastMedia.previewUrl}
                      controls
                      playsInline
                      className="max-h-44 w-full rounded-lg bg-black"
                    />
                  )}
                  <p className="mt-1.5 truncate px-1 text-[11px] text-[var(--text-muted)]">
                    {broadcastMedia.mediaName}
                  </p>
                </div>
              )}
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="admin-broadcast-msg" className="font-medium text-[var(--text-muted)]">
                  Support Message {broadcastMedia ? '(Optional caption)' : ''}
                </label>
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setBroadcastText((prev) => (prev ? `${prev} {name}` : 'Hi {name}, '))}
                    className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent)] hover:border-[var(--accent)]"
                  >
                    {'{name}'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBroadcastText((prev) => (prev ? `${prev} {username}` : '{username} '))}
                    className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent)] hover:border-[var(--accent)]"
                  >
                    {'{username}'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setBroadcastText(DEFAULT_WELCOME_SUPPORT_MESSAGE)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/20"
                  >
                    <MessageSquare className="h-3 w-3" aria-hidden="true" />
                    Welcome Template
                  </button>
                </div>
              </div>
              <textarea
                id="admin-broadcast-msg"
                rows={4}
                required={!broadcastMedia}
                maxLength={2000}
                value={broadcastText}
                onChange={(e) => setBroadcastText(e.target.value)}
                placeholder="Write any message, update, announcement, or caption… (use {name} anywhere)"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
              <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={autoPersonalize}
                  onChange={(e) => setAutoPersonalize(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--accent)]"
                />
                <span>
                  Auto-add each user&apos;s name (<span className="font-mono text-[var(--text)]">Hi Rahul, …</span>) if <span className="font-mono">{'{name}'}</span> isn&apos;t in the message
                </span>
              </label>
              {broadcastText.trim() && (
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3 py-2 text-[11px] text-[var(--text-muted)]">
                  <span className="font-semibold text-[var(--text)]">Preview: </span>
                  <span className="whitespace-pre-wrap">
                    {personalizeMessageText(
                      broadcastText,
                      {
                        displayName: allUsers[0]?.displayName || threads[0]?.displayName || 'Rahul',
                        username: allUsers[0]?.username || threads[0]?.username || 'rahul',
                      },
                      { autoPrependGreeting: autoPersonalize, maxLength: 220 },
                    )}
                  </span>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={broadcastSending}
                onClick={() => setBroadcastOpen(false)}
                className="min-h-[42px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={
                  broadcastSending ||
                  preparingMedia ||
                  (!broadcastText.trim() && !broadcastMedia) ||
                  (broadcastMode === 'selected' && selectedRecipientUids.length === 0)
                }
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {broadcastSending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {broadcastSending
                  ? 'Sending…'
                  : broadcastMode === 'all'
                    ? `Send to All (${combinedRecipients.length})`
                    : `Send to ${selectedRecipientUids.length} User${selectedRecipientUids.length === 1 ? '' : 's'}`}
              </button>
            </div>
          </form>
        </div>
      )}

      {lightboxImage && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Image preview"
          onClick={() => setLightboxImage(null)}
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            aria-label="Close image preview"
            className="absolute right-4 top-4 flex h-10 w-10 items-center justify-center rounded-full border border-white/20 bg-black/60 text-white hover:bg-black/80"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxImage.url}
            alt={lightboxImage.name || 'Support photo'}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88dvh] max-w-[92vw] rounded-xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
