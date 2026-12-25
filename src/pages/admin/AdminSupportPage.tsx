import {
  ArrowLeft,
  Bot,
  BotOff,
  CheckCircle2,
  Clock,
  LifeBuoy,
  Loader2,
  MessageSquare,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Users,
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
import { Avatar } from '../../components/Avatar';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { db, handleFirestoreError, OperationType } from '../../lib/firebase';
import { triggerWebPushNotification } from '../../lib/pushNotifications';
import type { SupportMessage, SupportThread, UserPublicProfile } from '../../lib/types';

const DEFAULT_WELCOME_SUPPORT_MESSAGE =
  'Welcome to HAXCHAT by HackifyPro! 🎉 Thanks for being with us. Search @username or sync your contacts to chat, call, and share updates. Reply right here anytime you need support!';

function formatShortTime(ts: Timestamp | null | undefined): string {
  if (!ts) return '';
  try {
    return ts.toDate().toLocaleString([], {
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

  const [aiStatusLoading, setAiStatusLoading] = useState(true);
  const [aiStatus, setAiStatus] = useState<{
    configured: boolean;
    keyPresent?: boolean;
    model: string;
    defaultModel?: string;
    isCustomModel?: boolean;
    source?: 'env' | 'none';
    modelWarning?: string | null;
  } | null>(null);
  const [aiTesting, setAiTesting] = useState(false);
  const [aiTestResult, setAiTestResult] = useState<{ ok: boolean; text: string; durationMs?: number } | null>(null);

  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastLoading, setBroadcastLoading] = useState(false);
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastText, setBroadcastText] = useState('');
  const [allUsers, setAllUsers] = useState<UserPublicProfile[]>([]);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  const fetchAiStatus = async () => {
    if (!user) return;
    setAiStatusLoading(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/support/ai-status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setAiStatus(null);
        return;
      }
      const data = (await res.json()) as {
        configured: boolean;
        keyPresent?: boolean;
        model: string;
        defaultModel?: string;
        isCustomModel?: boolean;
        source?: 'env' | 'none';
        modelWarning?: string | null;
      };
      setAiStatus(data);
    } catch {
      setAiStatus(null);
    } finally {
      setAiStatusLoading(false);
    }
  };

  useEffect(() => {
    void fetchAiStatus();
  }, [user]);

  const handleTestAi = async () => {
    if (!user) return;
    setAiTesting(true);
    setAiTestResult(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/support/ai-reply', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ mode: 'admin_test' }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        reply?: string;
        error?: string;
        durationMs?: number;
      };
      if (res.ok && data.reply) {
        setAiTestResult({ ok: true, text: data.reply, durationMs: data.durationMs });
        showToast('Gemini AI Support responded successfully.', 'success');
      } else {
        setAiTestResult({ ok: false, text: data.error || 'Gemini AI test failed.' });
        showToast(data.error || 'Gemini AI test failed.', 'error');
      }
    } catch {
      setAiTestResult({ ok: false, text: 'Could not reach the AI endpoint.' });
      showToast('Could not reach the AI endpoint.', 'error');
    } finally {
      setAiTesting(false);
    }
  };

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
          ? 'AI paused for this chat. Only human replies will go out.'
          : 'AI auto-reply resumed for this chat.',
        'success',
      );
      void logAdminAudit(
        'support_ai_toggle',
        'user',
        selectedThread.ownerUid,
        `${nextPaused ? 'Paused' : 'Resumed'} Gemini AI auto-reply for @${selectedThread.username}.`,
      ).catch(() => {});
    } catch (err) {
      showToast('Failed to toggle AI setting. Deploy updated firestore.rules if needed.', 'error');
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
      const data = (await res.json().catch(() => ({}))) as { reply?: string; error?: string };
      if (res.ok && data.reply) {
        setReply(data.reply.slice(0, 2000));
        showToast('AI draft added — edit if needed and click Send.', 'success');
      } else {
        showToast(data.error || 'Could not draft AI reply.', 'error');
      }
    } catch {
      showToast('Could not reach Gemini AI right now.', 'error');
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

  const handleOpenBroadcast = async (presetText?: string) => {
    if (typeof presetText === 'string') {
      setBroadcastText(presetText);
    }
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

  const handleSendBroadcast = async (e: FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const clean = broadcastText.trim();
    if (!clean) return;
    if (clean.length > 2000) {
      showToast('Message must be 2,000 characters or fewer.', 'error');
      return;
    }

    const existingMap = new Map(threads.map((t) => [t.ownerUid, t]));
    const targetMap = new Map<
      string,
      { uid: string; username: string; displayName: string; photoURL?: string; hasThread: boolean; currentUnread: number; currentStatus: 'open' | 'resolved' }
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

    const targets = Array.from(targetMap.values());
    if (targets.length === 0) {
      showToast('No users found to message.', 'error');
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
          const msgId = `smsg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
          const threadRef = doc(db, 'supportChats', target.uid);
          const msgRef = doc(db, 'supportChats', target.uid, 'messages', msgId);

          batch.set(msgRef, {
            messageId: msgId,
            senderUid: user.uid,
            senderRole: 'admin',
            senderName: 'HackifyPro Support',
            text: clean,
            createdAt: serverTimestamp(),
          });

          if (target.hasThread) {
            batch.update(threadRef, {
              lastMessageText: clean.slice(0, 200),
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
              lastMessageText: clean.slice(0, 200),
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
        void triggerWebPushNotification(user, {
          broadcastAll: true,
          title: 'HackifyPro Support',
          body: clean.slice(0, 140),
          url: '/app/help',
          tag: 'haxchat_support_broadcast',
          kind: 'support',
        });
        void logAdminAudit(
          'support_broadcast',
          'user',
          'all_users',
          `Broadcast Help & Support message to ${sentCount}/${targets.length} users.`,
        ).catch(() => {});
        showToast(
          `Support message sent to ${sentCount}/${targets.length} users${failedCount ? ` (${failedCount} failed — deploy updated firestore.rules for new threads)` : ''}.`,
          'success',
        );
        setBroadcastOpen(false);
        setBroadcastText('');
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
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text)]">
            Support Chats
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Respond live to user Help &amp; Support messages as HackifyPro Support.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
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
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            Send Welcome to All
          </button>
          <button
            type="button"
            onClick={() => void handleOpenBroadcast()}
            className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            Message All Users
          </button>
        </div>
      </div>

      {/* Read-only Gemini AI Support Status Card (no API key input UI) */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <span
            className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
              aiStatus?.configured
                ? 'bg-emerald-500/15 text-emerald-400'
                : 'bg-amber-500/15 text-amber-400'
            }`}
          >
            <Bot className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-sm font-bold text-[var(--text)]">Gemini AI Auto-Reply</p>
              {aiStatusLoading ? (
                <span className="text-xs text-[var(--text-muted)]">Checking…</span>
              ) : aiStatus?.configured ? (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                  Configured
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-400" />
                  Not Configured
                </span>
              )}
              {aiStatus?.model && (
                <span className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-muted)]">
                  Model: {aiStatus.model}
                </span>
              )}
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {aiStatus?.modelWarning
                ? aiStatus.modelWarning
                : aiStatus?.configured
                  ? 'Active via server secret GEMINI_API_KEY (optional GEMINI_MODEL overrides default). You can still reply manually or pause AI per chat.'
                  : 'Set GEMINI_API_KEY in Settings > Secrets (or server env). Support chats still reach you manually.'}
            </p>
            {aiTestResult && (
              <p
                className={`mt-1.5 text-xs ${
                  aiTestResult.ok ? 'text-emerald-300' : 'text-amber-300'
                }`}
              >
                {aiTestResult.ok ? 'Test OK' : 'Test failed'}
                {aiTestResult.durationMs ? ` (${aiTestResult.durationMs}ms)` : ''}: {aiTestResult.text}
              </p>
            )}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchAiStatus()}
            disabled={aiStatusLoading}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${aiStatusLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => void handleTestAi()}
            disabled={aiTesting}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/12 px-3 text-xs font-semibold text-cyan-300 hover:bg-cyan-500/20 disabled:opacity-50"
          >
            {aiTesting ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            Test AI
          </button>
        </div>
      </div>

      <div className="grid h-[calc(100vh-310px)] min-h-[500px] grid-cols-1 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] lg:grid-cols-12">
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
                              ? 'AI: '
                              : ''}
                          {t.lastMessageText || 'No messages yet'}
                        </p>
                        <div className="flex shrink-0 items-center gap-1.5">
                          {t.aiPaused && (
                            <BotOff
                              className="h-3.5 w-3.5 text-amber-400"
                              aria-label="AI paused"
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
                    title={selectedThread.aiPaused ? 'Resume AI auto-reply for this user' : 'Pause AI so only you reply'}
                    className={`inline-flex min-h-[38px] shrink-0 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition disabled:opacity-50 ${
                      selectedThread.aiPaused
                        ? 'border-amber-500/40 bg-amber-500/12 text-amber-300 hover:bg-amber-500/20'
                        : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300 hover:bg-cyan-500/20'
                    }`}
                  >
                    {selectedThread.aiPaused ? (
                      <>
                        <BotOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="hidden sm:inline">AI Paused</span>
                      </>
                    ) : (
                      <>
                        <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                        <span className="hidden sm:inline">AI Active</span>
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
                              <ShieldCheck className="h-3 w-3 text-[var(--accent)]" aria-hidden="true" />
                              <span>{msg.senderName || 'HackifyPro Support'}</span>
                            </>
                          ) : isAiMsg ? (
                            <>
                              <Sparkles className="h-3 w-3 text-cyan-400" aria-hidden="true" />
                              <span className="text-cyan-300">HAXCHAT AI</span>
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
                                ? 'rounded-tr-sm border border-cyan-500/35 bg-cyan-500/10 text-[var(--text)]'
                                : 'rounded-tl-sm border border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]'
                          }`}
                        >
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
                  title="Draft reply with Gemini AI (you can edit before sending)"
                  aria-label="Draft reply with Gemini AI"
                  className="inline-flex h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 text-xs font-semibold text-cyan-300 transition hover:bg-cyan-500/20 disabled:opacity-50"
                >
                  {draftingAi ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span className="hidden sm:inline">Draft AI</span>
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

      {/* Broadcast Help & Support Message to All Users */}
      {broadcastOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Broadcast support message to all users"
          onClick={() => !broadcastSending && setBroadcastOpen(false)}
        >
          <form
            onSubmit={handleSendBroadcast}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold text-[var(--text)]">
                  Message All Users (Help &amp; Support)
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Deliver one message into every user&apos;s Help &amp; Support chat and trigger a push alert.
                </p>
              </div>
              <button
                type="button"
                disabled={broadcastSending}
                onClick={() => setBroadcastOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] hover:bg-[var(--surface-2)]"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs text-[var(--text-muted)]">
              {broadcastLoading ? (
                <span className="inline-flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading users…
                </span>
              ) : (
                <span>
                  Target recipients:{' '}
                  <strong className="text-[var(--accent)]">
                    {new Set([...threads.map((t) => t.ownerUid), ...allUsers.map((u) => u.uid)]).size}
                  </strong>{' '}
                  users
                </span>
              )}
            </div>

            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="admin-broadcast-msg" className="font-medium text-[var(--text-muted)]">
                  Support Message
                </label>
                <button
                  type="button"
                  onClick={() => setBroadcastText(DEFAULT_WELCOME_SUPPORT_MESSAGE)}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/20"
                >
                  <Sparkles className="h-3 w-3" aria-hidden="true" />
                  Use Welcome Template
                </button>
              </div>
              <textarea
                id="admin-broadcast-msg"
                rows={5}
                required
                maxLength={2000}
                value={broadcastText}
                onChange={(e) => setBroadcastText(e.target.value)}
                placeholder="Write the Help & Support message to send to all users…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
              />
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
                disabled={broadcastSending || !broadcastText.trim()}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {broadcastSending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {broadcastSending ? 'Sending…' : 'Send to All Users'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
