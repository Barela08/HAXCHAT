import {
  ArrowRight,
  CheckCircle2,
  CircleDashed,
  Clock,
  Copy,
  LifeBuoy,
  Mail,
  Phone,
  PhoneCall,
  Send,
  X,
} from 'lucide-react';
import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CharlieVoiceCallModal } from '../components/CharlieVoiceCallModal';
import { HaxAssistantBadge } from '../components/HaxAssistantBadge';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { LinkifiedText } from '../components/LinkifiedText';
import { Link } from 'react-router-dom';
import { PublicLayout } from '../components/PublicLayout';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { useActiveStoryMap } from '../hooks/useActiveStoryMap';
import { executeCharlieAction, type CharlieClientAction } from '../lib/charlieActions';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { checkClientRateLimit } from '../lib/rateLimit';
import { toDateSafe } from '../lib/validation';
import {
  SUPPORT_EMAILS,
  SUPPORT_PHONE,
  SUPPORT_PHONE_TEL,
  type SupportMessage,
  type SupportThread,
} from '../lib/types';

interface HelpSupportPageProps {
  publicMode?: boolean;
}

const QUICK_FAQ = [
  {
    q: 'How do I recover my account if I forgot my password?',
    a: 'Use the Forgot Password option on the login screen to receive a password reset link at your registered email address.',
  },
  {
    q: 'How do I link HAXCHAT on a second browser or laptop?',
    a: 'Open Link Device from your profile menu or visit the Link Device page on the new browser, then approve using the QR code or 8-character pairing code.',
  },
  {
    q: 'How do I report abuse or a suspicious community?',
    a: 'Open a chat or community, select Report, or message our team directly right here using Live Support Chat or call our helpline.',
  },
];

function formatMessageTime(ts: Timestamp | null | undefined): string {
  if (!ts) return 'Sending…';
  try {
    const d = toDateSafe(ts); if (!d) return 'Sending…'; return d.toLocaleString([], {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

function ContactCard({
  href,
  icon: Icon,
  label,
  value,
  actionLabel,
  onCopy,
}: {
  href: string;
  icon: typeof Phone;
  label: string;
  value: string;
  actionLabel: string;
  onCopy: () => void;
}) {
  return (
    <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
          <Icon className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-[var(--text-muted)]">{label}</p>
          <a
            href={href}
            className="mt-0.5 block break-all text-sm font-semibold text-[var(--text)] hover:text-[var(--accent)]"
          >
            {value}
          </a>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <a
          href={href}
          className="inline-flex min-h-[38px] flex-1 items-center justify-center rounded-xl bg-[var(--surface-2)] px-3 text-xs font-semibold text-[var(--text)] transition hover:bg-[var(--accent)] hover:text-[var(--accent-fg)]"
        >
          {actionLabel}
        </a>
        <button
          type="button"
          onClick={onCopy}
          aria-label={`Copy ${label}`}
          className="inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
        >
          <Copy className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

export function HelpSupportPage({ publicMode = false }: HelpSupportPageProps) {
  const { user, profile } = useAuth();
  const { showToast } = useToast();

  const [thread, setThread] = useState<SupportThread | null>(null);
  const [messages, setMessages] = useState<SupportMessage[]>([]);
  const [loadingChat, setLoadingChat] = useState(!publicMode);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [aiThinking, setAiThinking] = useState(false);
  const [aiConfigured, setAiConfigured] = useState<boolean | null>(null);
  const [globalAiEnabled, setGlobalAiEnabled] = useState<boolean>(true);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [quickNavAction, setQuickNavAction] = useState<{ route: string; label: string } | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [voiceCallOpen, setVoiceCallOpen] = useState(false);
  const [lightboxImage, setLightboxImage] = useState<{ url: string; name?: string } | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);
  const ownerUid = user?.uid ?? null;
  const activeStoryByUid = useActiveStoryMap(publicMode ? null : ownerUid);
  const myActiveStory = ownerUid ? activeStoryByUid.get(ownerUid) : undefined;
  const isPendingDeletion = profile?.deletionStatus === 'pending' && Boolean(profile?.deletionScheduledFor);
  const supportAvatarTarget = myActiveStory ? `/app/updates/${myActiveStory.storyId}` : '/app/updates/create';

  useEffect(() => {
    if (publicMode || !ownerUid) {
      setLoadingChat(false);
      return;
    }

    setLoadingChat(true);
    setChatError(null);

    const threadRef = doc(db, 'supportChats', ownerUid);
    const unsubThread = onSnapshot(
      threadRef,
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as SupportThread;
          setThread(data);
          if (data.userUnreadCount > 0) {
            void updateDoc(threadRef, {
              userUnreadCount: 0,
              updatedAt: serverTimestamp(),
            }).catch(() => {
              // Silent retry on next open
            });
          }
        } else {
          setThread(null);
        }
      },
      (err) => {
        setChatError('Unable to sync support chat status right now.');
        try {
          handleFirestoreError(err, OperationType.GET, `supportChats/${ownerUid}`);
        } catch {
          // Reported cleanly above
        }
      },
    );

    const msgsQuery = query(
      collection(db, 'supportChats', ownerUid, 'messages'),
      orderBy('createdAt', 'asc'),
      limit(120),
    );
    const unsubMessages = onSnapshot(
      msgsQuery,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as SupportMessage);
        setMessages(list);
        setLoadingChat(false);
      },
      (err) => {
        setChatError('Unable to load your support messages right now.');
        setLoadingChat(false);
        try {
          handleFirestoreError(err, OperationType.LIST, `supportChats/${ownerUid}/messages`);
        } catch {
          // Reported cleanly above
        }
      },
    );

    return () => {
      unsubThread();
      unsubMessages();
    };
  }, [publicMode, ownerUid]);

  useEffect(() => {
    if (publicMode || !user) {
      setAiConfigured(null);
      setGlobalAiEnabled(true);
      return;
    }
    let cancelled = false;
    void (async () => {
      try {
        const token = await user.getIdToken();
        const res = await fetch('/api/support/ai-status', {
          headers: { Authorization: `Bearer ${token}` },
        });
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) return;
        const data = (await res.json()) as { configured?: boolean; globalEnabled?: boolean };
        if (!cancelled) {
          setAiConfigured(Boolean(data.configured));
          if (typeof data.globalEnabled === 'boolean') {
            setGlobalAiEnabled(data.globalEnabled);
          }
        }
      } catch {
        // Keep defaults silently; user message always goes to human support
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [publicMode, user]);

  useEffect(() => {
    if (!publicMode && (messages.length > 0 || aiThinking)) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [publicMode, messages.length, aiThinking]);

  const handleCopy = async (value: string, label: string) => {
    try {
      await navigator.clipboard.writeText(value);
      showToast(`${label} copied.`, 'success');
    } catch {
      showToast(`Could not copy ${label}.`, 'error');
    }
  };

  const handleSendMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;

    const clean = draft.trim();
    if (!clean) return;
    if (clean.length > 2000) {
      showToast('Message must be 2,000 characters or fewer.', 'error');
      return;
    }

    const rate = checkClientRateLimit('chat_message', user.uid);
    if (!rate.allowed) {
      showToast(rate.message || 'Sending too fast. Please wait a moment.', 'error');
      return;
    }

    setSending(true);
    setChatError(null);
    setAiNotice(null);
    const msgId = `smsg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const threadRef = doc(db, 'supportChats', user.uid);
    const msgRef = doc(db, 'supportChats', user.uid, 'messages', msgId);
    const snippet = clean.slice(0, 200);
    const safeDisplayName = (profile.displayName || profile.username || 'User').slice(0, 60);
    const safePhoto = (profile.photoURL || '').slice(0, 120000);
    const historyForAi = messages.slice(-10).map((m) => ({
      role: m.senderRole,
      text: m.text.slice(0, 800),
    }));
    const currentAdminUnread = thread?.adminUnreadCount || 0;
    const shouldAskAi = globalAiEnabled && !thread?.aiPaused;

    try {
      const batch = writeBatch(db);
      if (!thread) {
        batch.set(threadRef, {
          ownerUid: user.uid,
          username: profile.username,
          displayName: safeDisplayName,
          photoURL: safePhoto,
          status: 'open',
          lastMessageText: snippet,
          lastSenderRole: 'user',
          adminUnreadCount: 1,
          userUnreadCount: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(threadRef, {
          displayName: safeDisplayName,
          photoURL: safePhoto,
          status: 'open',
          lastMessageText: snippet,
          lastSenderRole: 'user',
          adminUnreadCount: Math.min(9999, currentAdminUnread + 1),
          userUnreadCount: 0,
          updatedAt: serverTimestamp(),
        });
      }

      batch.set(msgRef, {
        messageId: msgId,
        senderUid: user.uid,
        senderRole: 'user',
        senderName: safeDisplayName,
        text: clean,
        createdAt: serverTimestamp(),
      });

      await batch.commit();
      setDraft('');
      setSending(false);

      if (shouldAskAi) {
        setAiThinking(true);
        const thinkingStartedAt = Date.now();
        try {
          const token = await user.getIdToken();
          const aiRes = await fetch('/api/support/ai-reply', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${token}`,
            },
            body: JSON.stringify({
              mode: 'user_auto',
              message: clean,
              history: historyForAi,
            }),
          });
          const contentType = aiRes.headers.get('content-type') || '';
          if (!contentType.includes('application/json')) {
            setAiConfigured(false);
            setAiNotice(
              'Charlie is temporarily offline — our HackifyPro Admin team received your message and will reply here shortly.',
            );
            return;
          }
          const aiData = (await aiRes.json().catch(() => ({}))) as {
            reply?: string | null;
            action?: CharlieClientAction;
            enabled?: boolean;
            assistantName?: string;
            source?: string;
            code?: string;
            error?: string;
          };

          if (aiRes.ok && aiData.code === 'disabled_by_admin') {
            setGlobalAiEnabled(false);
            setAiNotice(
              'Charlie AI is currently turned off by Admin — HackifyPro Admin received your message and will reply here shortly.',
            );
            return;
          }

          if (aiRes.ok && (aiData.reply || aiData.action)) {
            const isHi = /[\u0900-\u097f]|\b(hai|nahi|nhi|kaise|kya|mera|meri|mujhe|bhai|karo|kar|darj|shikayat|gaya|thik|theek|batao|kholo|khol|rakh)\b/i.test(clean);
            let finalText = (aiData.reply || '').trim();
            setQuickNavAction(null);

            if (aiData.action) {
              try {
                const outcome = await executeCharlieAction(aiData.action, user, profile, {
                  isHinglish: isHi,
                });
                finalText = outcome.summaryLine;
                if (outcome.navAction) {
                  setQuickNavAction(outcome.navAction);
                }
              } catch {
                finalText = isHi
                  ? 'Abhi ye action complete nahi ho paya — thodi der baad try karo ya neeche Complaints/Settings page se kar lo.'
                  : "Couldn't complete that action right now — please try again or use the relevant page directly.";
              }
            }

            const elapsed = Date.now() - thinkingStartedAt;
            if (elapsed < 450) {
              await new Promise((r) => setTimeout(r, 450 - elapsed));
            }
            const aiText = (finalText || 'Done!').trim().slice(0, 2000);
            const aiMsgId = `smsg_ai_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            const aiBatch = writeBatch(db);
            aiBatch.set(doc(db, 'supportChats', user.uid, 'messages', aiMsgId), {
              messageId: aiMsgId,
              senderUid: user.uid,
              senderRole: 'ai',
              senderName: aiData.assistantName || 'Charlie',
              text: aiText,
              createdAt: serverTimestamp(),
            });
            aiBatch.update(threadRef, {
              lastMessageText: aiText.slice(0, 200),
              lastSenderRole: 'ai',
              // Keep human admin unread count intact so the support team still sees the user's message.
              adminUnreadCount: Math.min(9999, currentAdminUnread + 1),
              userUnreadCount: 0,
              updatedAt: serverTimestamp(),
            });
            await aiBatch.commit();
            setGlobalAiEnabled(true);
            if (aiData.source === 'gemini') {
              setAiConfigured(true);
            }
          } else if (aiData.code === 'not_configured') {
            setAiConfigured(false);
            setAiNotice(
              'Charlie is temporarily offline — our HackifyPro Admin team received your message and will reply here shortly.',
            );
          } else if (aiData.error) {
            setAiNotice(`Charlie couldn't reply right now — our HackifyPro Admin team received your message and will reply soon. (${aiData.error})`);
          } else {
            setAiNotice("Charlie couldn't reply right now — our HackifyPro Admin team received your message.");
          }
        } catch {
          setAiNotice('Charlie is temporarily unreachable — our HackifyPro Admin team received your message.');
        } finally {
          setAiThinking(false);
        }
      }
    } catch (err) {
      setSending(false);
      setChatError('Could not send your message. Please try again.');
      try {
        handleFirestoreError(err, OperationType.WRITE, `supportChats/${user.uid}`);
      } catch {
        // Error surfaced cleanly in UI
      }
    }
  };

  const handleLogVoiceCallSummary = async (summaryText: string) => {
    if (!user || !profile) return;
    try {
      const threadRef = doc(db, 'supportChats', user.uid);
      const msgId = `smsg_call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const batch = writeBatch(db);
      if (!thread) {
        batch.set(threadRef, {
          ownerUid: user.uid,
          username: profile.username,
          displayName: profile.displayName || profile.username,
          ...(profile.photoURL ? { photoURL: profile.photoURL } : {}),
          ...(user.email ? { email: user.email } : {}),
          lastMessageText: summaryText.slice(0, 200),
          lastSenderRole: 'ai',
          adminUnreadCount: 0,
          userUnreadCount: 0,
          status: 'open',
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.update(threadRef, {
          lastMessageText: summaryText.slice(0, 200),
          lastSenderRole: 'ai',
          updatedAt: serverTimestamp(),
        });
      }
      batch.set(doc(db, 'supportChats', user.uid, 'messages', msgId), {
        messageId: msgId,
        senderUid: user.uid,
        senderRole: 'ai',
        senderName: 'Charlie',
        text: summaryText.slice(0, 400),
        createdAt: serverTimestamp(),
      });
      await batch.commit();
    } catch {
      // Non-blocking call log entry
    }
  };

  const contactGrid = (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
      <ContactCard
        href={`tel:${SUPPORT_PHONE_TEL}`}
        icon={Phone}
        label="Help Phone"
        value={SUPPORT_PHONE}
        actionLabel="Call Now"
        onCopy={() => void handleCopy(SUPPORT_PHONE, 'Phone number')}
      />
      <ContactCard
        href={`mailto:${SUPPORT_EMAILS[0]}`}
        icon={Mail}
        label="Primary Support Email"
        value={SUPPORT_EMAILS[0]}
        actionLabel="Send Email"
        onCopy={() => void handleCopy(SUPPORT_EMAILS[0], 'Email address')}
      />
      <ContactCard
        href={`mailto:${SUPPORT_EMAILS[1]}`}
        icon={Mail}
        label="Direct Contact Email"
        value={SUPPORT_EMAILS[1]}
        actionLabel="Send Email"
        onCopy={() => void handleCopy(SUPPORT_EMAILS[1], 'Email address')}
      />
    </div>
  );

  if (publicMode) {
    return (
      <PublicLayout>
        <section className="mx-auto max-w-5xl px-4 py-12 sm:px-6 lg:px-8 lg:py-16">
          <div className="max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--accent)]">
              <LifeBuoy className="h-4 w-4" aria-hidden="true" />
              <span>HackifyPro Support Center</span>
            </div>
            <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight text-[var(--text)] sm:text-4xl">
              Help &amp; Support
            </h1>
            <p className="mt-3 text-base leading-relaxed text-[var(--text-muted)]">
              Reach the HAXCHAT team by HackifyPro directly by phone, email, or real-time live chat inside your account.
            </p>
          </div>

          <div className="mt-8">{contactGrid}</div>

          {/* Live Chat CTA */}
          <div className="mt-8 flex flex-col justify-between gap-4 rounded-2xl border border-[var(--accent)]/35 bg-[var(--surface)] p-6 sm:flex-row sm:items-center">
            <div className="flex items-start gap-3">
              <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/40 bg-[#091815]">
                <HaxchatLogo size={26} />
              </span>
              <div>
                <h2 className="font-display text-lg font-bold text-[var(--text)]">
                  Chat Live with HackifyPro Support
                </h2>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                  Message our support team directly in HAXCHAT just like messaging another user — get replies in real time.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap gap-2.5">
              {user && profile ? (
                <Link
                  to="/app/help"
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                >
                  Open Live Chat
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              ) : (
                <>
                  <Link
                    to="/login"
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                  >
                    Sign in to Chat Live
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <Link
                    to="/register"
                    className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--border)] px-4 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
                  >
                    Create Account
                  </Link>
                </>
              )}
            </div>
          </div>

          {/* Quick Answers */}
          <div className="mt-12">
            <h2 className="font-display text-xl font-bold text-[var(--text)]">Common Questions</h2>
            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
              {QUICK_FAQ.map((item) => (
                <div key={item.q} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
                  <h3 className="text-sm font-semibold text-[var(--text)]">{item.q}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">{item.a}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      </PublicLayout>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg)]">
      {/* Header */}
      <header className="shrink-0 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {isPendingDeletion ? (
              <span
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/45 bg-[#091815] shadow-sm"
                aria-label="HackifyPro Support logo"
              >
                <HaxchatLogo size={24} />
              </span>
            ) : (
              <Link
                to={supportAvatarTarget}
                title={myActiveStory ? 'View your active story' : 'Post a story update'}
                aria-label={myActiveStory ? 'View active story' : 'Post a story update'}
                className={`relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full p-[2px] transition hover:scale-[1.03] ${
                  myActiveStory
                    ? 'bg-gradient-to-tr from-[#39E879] via-[#17D8AC] to-[#00C8D7]'
                    : 'bg-[var(--accent)]/35'
                }`}
              >
                <span className="flex h-full w-full items-center justify-center rounded-full bg-[#091815]">
                  <HaxchatLogo size={22} />
                </span>
                {!myActiveStory && (
                  <span
                    aria-hidden="true"
                    className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full border-2 border-[var(--surface)] bg-[#1CD8AD] text-[10px] font-bold leading-none text-[#051812]"
                  >
                    +
                  </span>
                )}
              </Link>
            )}
            <div>
              <h1 className="font-display text-base font-bold text-[var(--text)] sm:text-lg">
                HackifyPro Support
              </h1>
              <p className="text-xs text-[var(--text-muted)]">
                {aiThinking ? (
                  <span className="inline-flex items-center gap-1.5 font-medium text-[#1CD8AD]">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#1CD8AD]" />
                    Charlie is typing a reply…
                  </span>
                ) : !globalAiEnabled ? (
                  'Direct chat with HackifyPro Admin (Charlie AI is off)'
                ) : thread?.aiPaused ? (
                  'Direct chat with HackifyPro Admin (Charlie paused)'
                ) : aiConfigured ? (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
                    Charlie (Gemini AI) replies instantly · Admin can reply anytime
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#1CD8AD]" />
                    Charlie (AI) replies instantly · Admin can reply anytime
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!isPendingDeletion && (
              <Link
                to="/app/updates/create"
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20"
              >
                <CircleDashed className="h-3.5 w-3.5" aria-hidden="true" />
                Post Story
              </Link>
            )}
            {globalAiEnabled && !thread?.aiPaused && (
              <button
                type="button"
                onClick={() => setVoiceCallOpen(true)}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[#1CD8AD] px-3.5 text-xs font-bold text-[#051812] shadow-sm transition hover:opacity-90"
              >
                <PhoneCall className="h-3.5 w-3.5" aria-hidden="true" />
                Call AI
              </button>
            )}
            {thread && (
              <span
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                  thread.status === 'resolved'
                    ? 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]'
                    : 'border-[var(--accent)]/40 bg-[var(--accent)]/10 text-[var(--accent)]'
                }`}
              >
                {thread.status === 'resolved' ? (
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                {thread.status === 'resolved' ? 'Resolved' : 'Open'}
              </span>
            )}
            <a
              href={`tel:${SUPPORT_PHONE_TEL}`}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
            >
              <Phone className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              <span className="font-mono-tabular">{SUPPORT_PHONE}</span>
            </a>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="mx-auto flex min-h-0 w-full max-w-5xl flex-1 flex-col gap-4 overflow-hidden px-4 py-4 sm:px-6">
        {/* Compact Contact Strip */}
        <div className="hidden shrink-0 lg:block">{contactGrid}</div>
        <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--text-muted)] lg:hidden">
          {SUPPORT_EMAILS.map((email) => (
            <a key={email} href={`mailto:${email}`} className="inline-flex items-center gap-1 hover:text-[var(--text)]">
              <Mail className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              {email}
            </a>
          ))}
        </div>

        {/* Live Support Chat Card */}
        <section
          aria-label="Live support conversation"
          className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
        >
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 sm:p-5">
            {loadingChat ? (
              <div className="flex h-full items-center justify-center text-sm text-[var(--text-muted)]">
                Loading your support conversation…
              </div>
            ) : (
              <>
                <div className="flex flex-col items-start">
                  <span className="mb-1 px-1 text-[11px] font-medium text-[var(--text-muted)]">
                    HackifyPro Support
                  </span>
                  <div className="max-w-[88%] rounded-2xl rounded-tl-sm border border-[var(--accent)]/30 bg-[var(--accent)]/10 px-4 py-3 text-sm leading-relaxed text-[var(--text)]">
                    <p className="font-semibold text-[var(--accent)]">Welcome to HAXCHAT!</p>
                    <p className="mt-1 text-[var(--text-muted)]">
                      Thanks for joining HAXCHAT by HackifyPro. Search @username or sync your contacts to start chatting, making voice &amp; video calls, and joining communities. Reply here anytime if you need help!
                    </p>
                  </div>
                </div>
                {messages.length === 0 ? (
                  <div className="pt-4 text-center">
                    <p className="text-xs text-[var(--text-muted)]">
                      Have a question or issue? Send a message below — Charlie (AI) replies instantly and HackifyPro Admin can reply right here too.
                    </p>
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isMine = msg.senderRole === 'user';
                    const isAi = msg.senderRole === 'ai';
                    return (
                      <div
                        key={msg.messageId}
                        className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        <span className="mb-1 inline-flex items-center gap-1 px-1 text-[11px] font-medium text-[var(--text-muted)]">
                          {isMine ? (
                            'You'
                          ) : isAi ? (
                            <>
                              <HaxAssistantBadge size={16} />
                              <span className="font-semibold text-[#1CD8AD]">
                                {msg.senderName && msg.senderName !== 'HAXCHAT AI' ? msg.senderName : 'Charlie'}
                              </span>
                            </>
                          ) : (
                            <>
                              <HaxchatLogo size={14} />
                              <span>{msg.senderName || 'HackifyPro Support'}</span>
                            </>
                          )}
                        </span>
                        <div
                          className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                            isMine
                              ? 'rounded-tr-sm bg-[var(--accent)] text-[var(--accent-fg)]'
                              : isAi
                                ? 'rounded-tl-sm border border-[#1CD8AD]/30 bg-gradient-to-br from-[#0F241C]/90 to-[#081A1D]/90 text-[var(--text)]'
                                : 'rounded-tl-sm border border-[var(--accent)]/30 bg-[var(--surface-2)] text-[var(--text)]'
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
                                className="max-h-64 w-full rounded-xl object-cover"
                              />
                            </button>
                          )}
                          {msg.mediaUrl && msg.mediaType === 'video' && (
                            <video
                              src={msg.mediaUrl}
                              controls
                              playsInline
                              preload="metadata"
                              className="mb-2 max-h-64 w-full rounded-xl border border-black/20 bg-black"
                            />
                          )}
                          <LinkifiedText text={msg.text} variant={isMine ? 'outgoing' : 'default'} showInviteCards />
                        </div>
                        <span className="mt-1 px-1 text-[10px] text-[var(--text-muted)]">
                          {formatMessageTime(msg.createdAt)}
                        </span>
                      </div>
                    );
                  })
                )}
                {aiThinking && (
                  <div className="flex flex-col items-start" role="status" aria-live="polite">
                    <span className="mb-1 inline-flex items-center gap-1.5 px-1 text-[11px] font-semibold text-[#1CD8AD]">
                      <HaxAssistantBadge size={16} />
                      Charlie
                    </span>
                    <div className="inline-flex items-center gap-2.5 rounded-2xl rounded-tl-sm border border-[#1CD8AD]/35 bg-gradient-to-br from-[#0F241C]/90 to-[#081A1D]/90 px-4 py-3 text-xs text-[var(--text)]">
                      <span className="inline-flex items-center gap-1" aria-hidden="true">
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#1CD8AD] [animation-delay:-0.25s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#1CD8AD] [animation-delay:-0.1s]" />
                        <span className="h-1.5 w-1.5 animate-bounce rounded-full bg-[#1CD8AD]" />
                      </span>
                      <span className="font-medium text-[#1CD8AD]">Charlie is replying…</span>
                    </div>
                  </div>
                )}
              </>
            )}
            <div ref={bottomRef} />
          </div>

          {quickNavAction && (
            <div className="flex items-center justify-between gap-2 border-t border-[#1CD8AD]/30 bg-[#0F241C]/80 px-4 py-2">
              <span className="text-xs text-[#1CD8AD]">Charlie quick action</span>
              <Link
                to={quickNavAction.route}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-[#1CD8AD] px-3 text-xs font-bold text-[#061812] hover:opacity-90"
              >
                {quickNavAction.label}
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            </div>
          )}

          {aiNotice && (
            <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-2)] px-4 py-2 text-xs text-[var(--text-muted)]">
              {aiNotice}
            </div>
          )}

          {chatError && (
            <div
              role="alert"
              className="border-t border-[var(--danger)]/30 bg-[var(--danger)]/10 px-4 py-2 text-xs text-[var(--danger)]"
            >
              {chatError}
            </div>
          )}

          <form
            onSubmit={handleSendMessage}
            className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg)] p-3"
          >
            <label htmlFor="support-message-input" className="sr-only">
              Message HackifyPro Support
            </label>
            <input
              id="support-message-input"
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Write a message…"
              maxLength={2000}
              disabled={sending}
              className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={sending || !draft.trim()}
              aria-label="Send support message"
              className="inline-flex h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <Send className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </section>
      </div>

      <CharlieVoiceCallModal
        open={voiceCallOpen}
        user={user}
        profile={profile}
        recentMessages={messages}
        onClose={() => setVoiceCallOpen(false)}
        onLogSummary={(summary) => void handleLogVoiceCallSummary(summary)}
        onNavigateHint={(action) => setQuickNavAction(action)}
      />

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
