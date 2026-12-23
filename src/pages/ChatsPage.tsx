import {
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Archive,
  ArrowLeft,
  Ban,
  Check,
  Copy,
  Download,
  Edit3,
  FileText,
  Film,
  Flag,
  Forward,
  Image as ImageIcon,
  Lock,
  MessageSquarePlus,
  Mic,
  MoreVertical,
  Music,
  Paperclip,
  Phone,
  Pin,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Smile,
  Trash2,
  UserPlus,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { ChatAttachmentMenu, VoiceRecorderModal } from '../components/ChatAttachmentMenu';
import {
  DeletedMessageBubble,
  UserBlockedBanner,
  UserUnblockedBanner,
} from '../components/ChatEventIndicators';
import { MessageStatusIcon, type MessageDeliveryStatus } from '../components/MessageStatusIcon';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  formatDurationSeconds,
  formatStorageError,
  MEDIA_RULES,
  sanitizeFileName,
  validateAttachmentBatch,
  validateAttachmentFile,
  verifyFileMagicBytes,
  type MediaCategory,
} from '../lib/mediaValidation';
import { dispatchNotification } from '../lib/notifications';
import { checkClientRateLimit } from '../lib/rateLimit';
import { uploadConversationAttachment, type ActiveUploadHandle } from '../lib/storageUpload';
import type {
  AttachmentMeta,
  Conversation,
  Message,
  MessageType,
  ParticipantState,
  ReplyRef,
  UserChatMeta,
  UsernameReservation,
  UserPublicProfile,
} from '../lib/types';
import {
  formatBytes,
  formatMessageTime,
  formatRelativeTime,
  generateSafeId,
  getConversationId,
  MESSAGE_TEXT_MAX,
  normalizeUsername,
} from '../lib/validation';

interface StagedAttachment {
  id: string;
  category: MediaCategory;
  file: Blob;
  name: string;
  mimeType: string;
  size: number;
  previewUrl?: string;
  durationSeconds?: number;
  progress: number;
  status: 'pending' | 'uploading' | 'done' | 'error';
  error?: string;
}

const QUICK_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '✅'];
const PICKER_EMOJIS = [
  '😀', '😂', '🥹', '😊', '😍', '🤝', '👍', '👎',
  '❤️', '🔥', '🎉', '✅', '🙏', '💡', '🚀', '⚡',
  '😎', '🤔', '😅', '😢', '😮', '👏', '✨', '🔒',
];

export function ChatsPage() {
  const { user, profile } = useAuth();
  const { startCallByPeer } = useCall();
  const { conversationId: activeConvId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const [chats, setChats] = useState<UserChatMeta[]>([]);
  const [convMap, setConvMap] = useState<Record<string, Conversation>>({});
  const [loadingChats, setLoadingChats] = useState(true);
  const [filterMode, setFilterMode] = useState<'all' | 'unread' | 'archived'>('all');
  const [searchText, setSearchText] = useState('');
  const [rowRequestBusyId, setRowRequestBusyId] = useState<string | null>(null);
  const [showClearChatConfirm, setShowClearChatConfirm] = useState(false);
  const [clearingChat, setClearingChat] = useState(false);

  // New chat modal
  const [showNewChat, setShowNewChat] = useState(false);
  const [handleQuery, setHandleQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UsernameReservation[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [newChatError, setNewChatError] = useState<string | null>(null);

  // Active conversation state
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pendingWriteIds, setPendingWriteIds] = useState<Set<string>>(new Set());
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [peerProfile, setPeerProfile] = useState<UserPublicProfile | null>(null);
  const [peerState, setPeerState] = useState<ParticipantState | null>(null);
  const [isBlocked, setIsBlocked] = useState(false);
  const [showUnblockedBanner, setShowUnblockedBanner] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);

  // Composer state
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [stagedFiles, setStagedFiles] = useState<StagedAttachment[]>([]);
  const [lightboxMedia, setLightboxMedia] = useState<{ url: string; name: string } | null>(null);
  const uploadHandlesRef = useRef<Map<string, ActiveUploadHandle>>(new Map());

  // Menus & Modals
  const [showChatMenu, setShowChatMenu] = useState(false);
  const [activeMsgMenu, setActiveMsgMenu] = useState<string | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<Message | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('Harassment or spam');
  const [reportDetails, setReportDetails] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const gifInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingSentRef = useRef(false);

  const uid = user?.uid || '';
  const activeChat = useMemo(
    () => chats.find((c) => c.conversationId === activeConvId) || null,
    [chats, activeConvId],
  );

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  };

  // Subscribe to user's inbox list
  useEffect(() => {
    if (!uid) return;
    const path = `users/${uid}/chats`;
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as UserChatMeta);
        list.sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return (b.updatedAt?.toMillis() ?? 0) - (a.updatedAt?.toMillis() ?? 0);
        });
        setChats(list);
        setLoadingChats(false);
      },
      (err) => {
        setLoadingChats(false);
        handleFirestoreError(err, OperationType.LIST, path);
      },
    );
    return unsub;
  }, [uid]);

  // Subscribe to conversation request status so recipient sees requests directly on Chats list
  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'conversations'), where('participants', 'array-contains', uid));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const next: Record<string, Conversation> = {};
        snap.docs.forEach((d) => {
          const data = d.data() as Conversation;
          next[data.conversationId || d.id] = data;
        });
        setConvMap(next);
      },
      () => {},
    );
    return unsub;
  }, [uid]);

  // Open conversation from ?start=username link (e.g. QR public profile)
  const startConversationWith = useCallback(
    async (target: UsernameReservation) => {
      if (!uid || !profile) return;
      if (!user?.emailVerified) {
        setNewChatError('Please verify your email address before starting a new chat.');
        return;
      }
      if (target.uid === uid) {
        setNewChatError('You cannot start a direct chat with yourself.');
        return;
      }
      const convId = getConversationId(uid, target.uid);
      const participants: [string, string] = [uid, target.uid].sort() as [string, string];

      try {
        const convRef = doc(db, 'conversations', convId);
        const convSnap = await getDoc(convRef);
        const batch = writeBatch(db);
        const isBrandNew = !convSnap.exists();
        if (isBrandNew) {
          batch.set(convRef, {
            conversationId: convId,
            participants,
            createdBy: uid,
            requestStatus: 'pending',
            requestInitiatorUid: uid,
            initiatorMessageCount: 0,
            lastMessageText: '',
            lastMessageSenderId: '',
            lastMessageType: 'text',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }

        const myMetaRef = doc(db, 'users', uid, 'chats', convId);
        const myMetaSnap = await getDoc(myMetaRef);
        if (!myMetaSnap.exists()) {
          batch.set(myMetaRef, {
            ownerUid: uid,
            conversationId: convId,
            peerUid: target.uid,
            peerUsername: target.username,
            peerDisplayName: target.displayName,
            peerPhotoURL: (target.photoURL || '').slice(0, 120000),
            lastMessageText: '',
            lastMessageSenderId: '',
            lastMessageType: 'text',
            unreadCount: 0,
            pinned: false,
            archived: false,
            muted: false,
            updatedAt: serverTimestamp(),
          });
        }

        if (isBrandNew) {
          const peerMetaRef = doc(db, 'users', target.uid, 'chats', convId);
          batch.set(peerMetaRef, {
            ownerUid: target.uid,
            conversationId: convId,
            peerUid: uid,
            peerUsername: profile.username,
            peerDisplayName: profile.displayName,
            peerPhotoURL: (profile.photoURL || '').slice(0, 120000),
            lastMessageText: '',
            lastMessageSenderId: '',
            lastMessageType: 'text',
            unreadCount: 0,
            pinned: false,
            archived: false,
            muted: false,
            updatedAt: serverTimestamp(),
          });
        }

        await batch.commit();
        setShowNewChat(false);
        setHandleQuery('');
        setSearchResults([]);
        navigate(`/app/chats/${convId}`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/permission/i.test(msg)) {
          setNewChatError('Unable to start this chat right now. Verify your email and try again.');
        } else {
          setNewChatError(msg || 'Unable to start conversation.');
        }
      }
    },
    [uid, user?.emailVerified, profile, navigate],
  );

  useEffect(() => {
    if (searchParams.get('new') === '1') {
      setShowNewChat(true);
      setSearchParams({}, { replace: true });
      return;
    }
    const startHandle = searchParams.get('start');
    if (!startHandle || !uid || !profile) return;
    const clean = normalizeUsername(startHandle);
    setSearchParams({}, { replace: true });
    if (!clean) return;
    getDoc(doc(db, 'usernames', clean))
      .then((snap) => {
        if (snap.exists()) {
          void startConversationWith(snap.data() as UsernameReservation);
        } else {
          notify(`User @${clean} was not found.`);
        }
      })
      .catch(() => notify('Could not look up that username.'));
  }, [searchParams, uid, profile, setSearchParams, startConversationWith]);

  // Listen to conversation metadata + messages + metadata changes (for offline/sent/delivered/seen icons)
  useEffect(() => {
    if (!activeConvId || !uid) {
      setActiveConv(null);
      setMessages([]);
      setPendingWriteIds(new Set());
      setPeerProfile(null);
      setPeerState(null);
      setIsBlocked(false);
      return;
    }

    setLoadingMessages(true);
    const unsubConv = onSnapshot(
      doc(db, 'conversations', activeConvId),
      (snap) => {
        setActiveConv(snap.exists() ? (snap.data() as Conversation) : null);
      },
      () => {
        setActiveConv(null);
      },
    );

    const msgPath = `conversations/${activeConvId}/messages`;
    const msgQuery = query(collection(db, msgPath), orderBy('createdAt', 'asc'), limit(100));
    const unsubMsgs = onSnapshot(
      msgQuery,
      { includeMetadataChanges: true },
      (snap) => {
        const pending = new Set<string>();
        const list = snap.docs.map((d) => {
          const data = d.data() as Message;
          if (d.metadata.hasPendingWrites || !data.createdAt) {
            pending.add(data.messageId);
          }
          return data;
        });
        setPendingWriteIds(pending);
        setMessages(list);
        setLoadingMessages(false);
      },
      (err) => {
        setLoadingMessages(false);
        handleFirestoreError(err, OperationType.LIST, msgPath);
      },
    );

    // Clear unread count and mark read + delivered timestamps
    const myMetaRef = doc(db, 'users', uid, 'chats', activeConvId);
    void updateDoc(myMetaRef, { unreadCount: 0, updatedAt: serverTimestamp() }).catch(() => {});

    const myPartRef = doc(db, 'conversations', activeConvId, 'participants', uid);
    void setDoc(
      myPartRef,
      {
        uid,
        isTyping: false,
        lastReadAt: serverTimestamp(),
        lastDeliveredAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    ).catch(() => {});

    return () => {
      unsubConv();
      unsubMsgs();
    };
  }, [activeConvId, uid]);

  useEffect(() => {
    if (!activeConvId || !activeChat?.peerUid || !uid) return;
    const peerUid = activeChat.peerUid;

    const unsubPeer = onSnapshot(doc(db, 'users', peerUid), (snap) => {
      if (snap.exists()) setPeerProfile(snap.data() as UserPublicProfile);
    });

    const unsubState = onSnapshot(doc(db, 'conversations', activeConvId, 'participants', peerUid), (snap) => {
      if (snap.exists()) setPeerState(snap.data() as ParticipantState);
    });

    const unsubBlock = onSnapshot(doc(db, 'users', uid, 'blocks', peerUid), (snap) => {
      setIsBlocked(snap.exists());
    });

    return () => {
      unsubPeer();
      unsubState();
      unsubBlock();
    };
  }, [activeConvId, activeChat?.peerUid, uid]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, activeConvId]);

  const setTyping = useCallback(
    async (typing: boolean) => {
      if (!activeConvId || !uid || isTypingSentRef.current === typing) return;
      isTypingSentRef.current = typing;
      try {
        await setDoc(
          doc(db, 'conversations', activeConvId, 'participants', uid),
          { uid, isTyping: typing, updatedAt: serverTimestamp() },
          { merge: true },
        );
      } catch {
        // ignore transient typing failures
      }
    },
    [activeConvId, uid],
  );

  const handleDraftChange = (val: string) => {
    setDraft(val);
    if (!activeConvId) return;
    void setTyping(val.trim().length > 0);
    if (typingTimerRef.current) clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(() => {
      void setTyping(false);
    }, 2500);
  };

  const handleSearchUsers = async (e: FormEvent) => {
    e.preventDefault();
    setNewChatError(null);
    const rl = checkClientRateLimit('search_query', uid);
    if (!rl.allowed) {
      setNewChatError(rl.message || 'Searching too quickly. Please wait a moment.');
      return;
    }
    const clean = normalizeUsername(handleQuery);
    if (!clean) return;
    setSearchingUsers(true);
    try {
      const exactSnap = await getDoc(doc(db, 'usernames', clean));
      const found: UsernameReservation[] = [];
      if (exactSnap.exists()) {
        found.push(exactSnap.data() as UsernameReservation);
      }
      // Also run bounded prefix query for discoverability
      const prefixQ = query(
        collection(db, 'usernames'),
        where('searchable', '==', true),
        limit(20),
      );
      const listSnap = await getDocs(prefixQ);
      listSnap.docs.forEach((d) => {
        const u = d.data() as UsernameReservation;
        if (
          u.uid !== uid &&
          !found.some((f) => f.uid === u.uid) &&
          (u.username.toLowerCase().includes(clean) || u.displayName.toLowerCase().includes(clean))
        ) {
          found.push(u);
        }
      });
      setSearchResults(found.filter((u) => u.uid !== uid));
      if (found.filter((u) => u.uid !== uid).length === 0) {
        setNewChatError(`No user found matching "${clean}".`);
      }
    } catch (err) {
      setNewChatError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setSearchingUsers(false);
    }
  };

  // Derived request / lock state for active conversation
  const requestStatus = activeConv?.requestStatus ?? 'accepted';
  const isRequestInitiator =
    requestStatus === 'pending' && activeConv?.requestInitiatorUid === uid;
  const isRequestRecipient =
    requestStatus === 'pending' && Boolean(activeConv?.requestInitiatorUid) && activeConv?.requestInitiatorUid !== uid;
  const mySentCount = useMemo(
    () => messages.filter((m) => m.senderId === uid && !m.deleted).length,
    [messages, uid],
  );
  const initiatorLimitReached =
    isRequestInitiator && Math.max(activeConv?.initiatorMessageCount ?? 0, mySentCount) >= 1;
  const isDeclined = requestStatus === 'declined';
  const isChatAccepted = requestStatus === 'accepted';
  const composerLocked = isBlocked || isDeclined || isRequestRecipient || initiatorLimitReached;

  const handleAcceptRequest = async (target?: UserChatMeta) => {
    const convId = target?.conversationId || activeConvId;
    const peerUid = target?.peerUid || activeChat?.peerUid;
    const peerUsername = target?.peerUsername || activeChat?.peerUsername;
    if (!convId || !peerUid || !peerUsername) return;
    if (target) setRowRequestBusyId(convId);
    else setRequestBusy(true);
    setComposerError(null);
    try {
      await updateDoc(doc(db, 'conversations', convId), {
        requestStatus: 'accepted',
        updatedAt: serverTimestamp(),
      });
      void dispatchNotification({
        recipientUid: peerUid,
        actorUid: uid,
        actorUsername: profile?.username,
        type: 'message',
        eventType: 'accepted_contact',
        eventId: `req_accept_${convId}`,
        title: `${profile?.displayName || 'Someone'} accepted your request`,
        body: 'You can now chat, share media, and call each other.',
        targetType: 'conversation',
        targetId: convId,
        link: `/app/chats/${convId}`,
      }).catch(() => {});
      notify(`Request accepted! You can now chat and call @${peerUsername}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to accept request.';
      if (target) notify(msg);
      else setComposerError(msg);
    } finally {
      if (target) setRowRequestBusyId(null);
      else setRequestBusy(false);
    }
  };

  const handleDeclineAndBlock = async (target?: UserChatMeta) => {
    const convId = target?.conversationId || activeConvId;
    const peerUid = target?.peerUid || activeChat?.peerUid;
    const peerUsername = target?.peerUsername || activeChat?.peerUsername;
    if (!convId || !peerUid || !peerUsername || !uid) return;
    if (target) setRowRequestBusyId(convId);
    else setRequestBusy(true);
    setComposerError(null);
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'conversations', convId), {
        requestStatus: 'declined',
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', uid, 'blocks', peerUid), {
        blockerUid: uid,
        blockedUid: peerUid,
        blockedUsername: peerUsername,
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      notify(`Declined and blocked @${peerUsername}.`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to decline request.';
      if (target) notify(msg);
      else setComposerError(msg);
    } finally {
      if (target) setRowRequestBusyId(null);
      else setRequestBusy(false);
    }
  };

  const handleCallNavigation = (type: 'voice' | 'video') => {
    if (!activeChat) return;
    if (isBlocked) {
      notify('Unblock this user to start a call.');
      return;
    }
    if (!isChatAccepted) {
      notify('Calling unlocks once the message request is accepted.');
      return;
    }
    void startCallByPeer(
      {
        uid: activeChat.peerUid,
        username: activeChat.peerUsername,
        displayName: peerProfile?.displayName || activeChat.peerDisplayName,
        photoURL: peerProfile?.photoURL || activeChat.peerPhotoURL,
      },
      type,
    );
  };

  const handleSend = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeConvId || !activeChat || !uid || !profile) return;
    if (isBlocked) {
      setComposerError('You have blocked this user. Unblock them to send messages.');
      return;
    }
    if (isRequestRecipient) {
      setComposerError('Accept the message request above before replying.');
      return;
    }
    if (initiatorLimitReached) {
      setComposerError(`Wait for @${activeChat.peerUsername} to accept your request before sending another message.`);
      return;
    }
    if (isDeclined) {
      setComposerError('This message request was declined.');
      return;
    }
    const rl = checkClientRateLimit('chat_message', uid);
    if (!rl.allowed) {
      setComposerError(rl.message || 'Sending messages too fast. Please wait a moment.');
      return;
    }

    const text = draft.trim();
    if (editingMsg) {
      if (!text) return;
      setSending(true);
      setComposerError(null);
      try {
        await updateDoc(doc(db, 'conversations', activeConvId, 'messages', editingMsg.messageId), {
          text: text.slice(0, MESSAGE_TEXT_MAX),
          edited: true,
          updatedAt: serverTimestamp(),
        });
        setEditingMsg(null);
        setDraft('');
        notify('Message edited');
      } catch (err) {
        setComposerError(err instanceof Error ? err.message : 'Failed to edit message.');
      } finally {
        setSending(false);
      }
      return;
    }

    if (!text && stagedFiles.length === 0) return;
    setSending(true);
    setComposerError(null);

    const commitMessageDoc = async (
      msgType: MessageType,
      msgText: string,
      attachment: AttachmentMeta | null,
      previewLabel: string,
      isFirstInBatch = true,
    ) => {
      const msgId = generateSafeId('msg');
      const batch = writeBatch(db);
      const msgRef = doc(db, 'conversations', activeConvId, 'messages', msgId);
      batch.set(msgRef, {
        messageId: msgId,
        conversationId: activeConvId,
        senderId: uid,
        messageType: msgType,
        text: msgText.slice(0, MESSAGE_TEXT_MAX),
        replyTo: isFirstInBatch ? replyTo || null : null,
        attachment,
        reactions: {},
        forwarded: false,
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const shortPreview = previewLabel.slice(0, 180);
      const convUpdate: Record<string, unknown> = {
        lastMessageText: shortPreview,
        lastMessageSenderId: uid,
        lastMessageType: msgType,
        updatedAt: serverTimestamp(),
      };
      if (isRequestInitiator && isFirstInBatch) {
        convUpdate.initiatorMessageCount = Math.min(10, (activeConv?.initiatorMessageCount ?? 0) + 1);
      }
      batch.update(doc(db, 'conversations', activeConvId), convUpdate);
      batch.update(doc(db, 'users', uid, 'chats', activeConvId), {
        lastMessageText: shortPreview,
        lastMessageSenderId: uid,
        lastMessageType: msgType,
        unreadCount: 0,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', activeChat.peerUid, 'chats', activeConvId), {
        lastMessageText: shortPreview,
        lastMessageSenderId: uid,
        lastMessageType: msgType,
        unreadCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      // Dispatch idempotent real notification to recipient (no private message content leaked in body)
      if (isFirstInBatch) {
        void dispatchNotification({
          recipientUid: activeChat.peerUid,
          actorUid: uid,
          actorUsername: profile.username,
          type: 'message',
          eventType: isRequestInitiator ? 'contact_request' : replyTo ? 'reply' : 'new_message',
          eventId: `msg_${activeConvId}_${msgId}`,
          title: isRequestInitiator
            ? `Message request from @${profile.username}`
            : profile.displayName || `@${profile.username}`,
          body: msgType === 'text' ? 'Sent you a new message' : `Sent a ${msgType} attachment`,
          targetType: 'conversation',
          targetId: activeConvId,
          link: `/app/chats/${activeConvId}`,
        }).catch(() => {});
      }
    };

    try {
      if (stagedFiles.length === 0) {
        await commitMessageDoc('text', text, null, text, true);
        setDraft('');
        setReplyTo(null);
        setShowEmojiPicker(false);
        void setTyping(false);
        return;
      }

      // Upload each staged file directly to Firebase Storage on haxchat-855fb
      let sentCount = 0;
      const failedIds: string[] = [];
      for (let i = 0; i < stagedFiles.length; i++) {
        const item = stagedFiles[i];
        const msgIdForPath = generateSafeId('att');
        setStagedFiles((prev) =>
          prev.map((f) => (f.id === item.id ? { ...f, status: 'uploading', error: undefined, progress: 0 } : f)),
        );
        const handle = uploadConversationAttachment({
          conversationId: activeConvId,
          messageId: msgIdForPath,
          file: item.file,
          fileName: item.name,
          contentType: item.mimeType,
          onProgress: (pct) => {
            setStagedFiles((prev) => prev.map((f) => (f.id === item.id ? { ...f, progress: pct } : f)));
          },
        });
        uploadHandlesRef.current.set(item.id, handle);
        try {
          const { downloadUrl, dataUrl, storagePath } = await handle.promise;
          const mappedType: MessageType = item.category === 'photo' ? 'image' : item.category;
          const meta: AttachmentMeta = {
            name: sanitizeFileName(item.name),
            mimeType: item.category === 'photo' ? 'image/jpeg' : item.mimeType,
            size: item.size,
            category: item.category,
            ...(downloadUrl ? { downloadUrl } : {}),
            ...(dataUrl ? { dataUrl } : {}),
            ...(storagePath ? { storagePath } : {}),
            ...(item.durationSeconds ? { durationSeconds: item.durationSeconds } : {}),
          };
          const caption = i === 0 ? text : '';
          const previewLabel =
            item.category === 'photo'
              ? `Photo${caption ? `: ${caption}` : ''}`
              : item.category === 'video'
                ? `Video${caption ? `: ${caption}` : ''}`
                : item.category === 'gif'
                  ? `GIF${caption ? `: ${caption}` : ''}`
                  : item.category === 'voice'
                    ? `Voice message (${formatDurationSeconds(item.durationSeconds)})`
                    : item.category === 'audio'
                      ? `Audio: ${item.name}`
                      : `Document: ${item.name}`;
          await commitMessageDoc(mappedType, caption, meta, previewLabel, sentCount === 0);
          sentCount += 1;
          if (item.previewUrl) URL.revokeObjectURL(item.previewUrl);
          setStagedFiles((prev) => prev.filter((f) => f.id !== item.id));
        } catch (uploadErr) {
          failedIds.push(item.id);
          const friendly = formatStorageError(uploadErr);
          setStagedFiles((prev) =>
            prev.map((f) => (f.id === item.id ? { ...f, status: 'error', error: friendly } : f)),
          );
          setComposerError(friendly);
        } finally {
          uploadHandlesRef.current.delete(item.id);
        }
      }

      if (failedIds.length === 0) {
        setDraft('');
        setReplyTo(null);
        setShowEmojiPicker(false);
        void setTyping(false);
      } else if (sentCount > 0) {
        notify(`Sent ${sentCount} attachment(s). ${failedIds.length} failed — retry or remove them.`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (/permission/i.test(msg)) {
        setComposerError('Message could not be sent. This user may have blocked you or the request is still pending.');
      } else {
        setComposerError(msg || 'Could not send message. Please try again.');
      }
    } finally {
      setSending(false);
    }
  };

  const handleFilesSelected = async (fileList: FileList | null, category: Exclude<MediaCategory, 'voice'>) => {
    if (!fileList || fileList.length === 0) return;
    setComposerError(null);
    const arr = Array.from(fileList);
    const existingBytes = stagedFiles.reduce((sum, f) => sum + f.size, 0);
    const batchCheck = validateAttachmentBatch(arr, stagedFiles.length, existingBytes);
    if (!batchCheck.valid) {
      setComposerError(batchCheck.error || 'Too many attachments.');
      return;
    }

    const accepted: StagedAttachment[] = [];
    for (const file of arr) {
      const check = validateAttachmentFile(file, category);
      if (!check.valid) {
        setComposerError(check.error || 'Unsupported file.');
        continue;
      }
      const magic = await verifyFileMagicBytes(file, category);
      if (!magic.valid) {
        setComposerError(magic.error || 'File content verification failed.');
        continue;
      }
      const previewUrl =
        category === 'photo' || category === 'gif' || category === 'video' || category === 'audio'
          ? URL.createObjectURL(file)
          : undefined;
      accepted.push({
        id: generateSafeId('stg'),
        category,
        file,
        name: sanitizeFileName(file.name),
        mimeType: file.type || MEDIA_RULES[category].allowedMimeTypes[0] || 'application/octet-stream',
        size: file.size,
        previewUrl,
        progress: 0,
        status: 'pending',
      });
    }
    if (accepted.length > 0) {
      setStagedFiles((prev) => [...prev, ...accepted]);
    }
  };

  const handleStageVoiceBlob = (blob: Blob, durationSeconds: number, mimeType: string) => {
    const ext = mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm';
    const fileName = `voice_${Date.now()}.${ext}`;
    const previewUrl = URL.createObjectURL(blob);
    setStagedFiles((prev) => [
      ...prev,
      {
        id: generateSafeId('voice'),
        category: 'voice',
        file: blob,
        name: fileName,
        mimeType: mimeType || 'audio/webm',
        size: blob.size,
        previewUrl,
        durationSeconds,
        progress: 0,
        status: 'pending',
      },
    ]);
  };

  const removeStagedFile = (id: string) => {
    const active = uploadHandlesRef.current.get(id);
    if (active) {
      active.cancel();
      uploadHandlesRef.current.delete(id);
    }
    setStagedFiles((prev) => {
      const target = prev.find((f) => f.id === id);
      if (target?.previewUrl) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((f) => f.id !== id);
    });
  };

  const handleReaction = async (msg: Message, emoji: string) => {
    if (!activeConvId || !uid) return;
    const currentReactions = { ...(msg.reactions || {}) };
    if (currentReactions[uid] === emoji) {
      delete currentReactions[uid];
    } else {
      currentReactions[uid] = emoji;
    }
    setActiveMsgMenu(null);
    try {
      await updateDoc(doc(db, 'conversations', activeConvId, 'messages', msg.messageId), {
        reactions: currentReactions,
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `conversations/${activeConvId}/messages/${msg.messageId}`);
    }
  };

  const handleDeleteMessage = async (msg: Message) => {
    if (!activeConvId || msg.senderId !== uid) return;
    setActiveMsgMenu(null);
    try {
      await updateDoc(doc(db, 'conversations', activeConvId, 'messages', msg.messageId), {
        text: 'This message was deleted.',
        deleted: true,
        updatedAt: serverTimestamp(),
      });
      notify('Message deleted for everyone');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `conversations/${activeConvId}/messages/${msg.messageId}`);
    }
  };

  const handleHideMessageForMe = async (msg: Message) => {
    if (!activeConvId || !uid) return;
    setActiveMsgMenu(null);
    try {
      await updateDoc(doc(db, 'users', uid, 'chats', activeConvId), {
        hiddenMessageIds: arrayUnion(msg.messageId),
        updatedAt: serverTimestamp(),
      });
      notify('Deleted for you');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/chats/${activeConvId}`);
    }
  };

  const handleClearChat = async () => {
    if (!activeConvId || !uid) return;
    setClearingChat(true);
    try {
      // Only clears current user's view; never modifies conversations/{id} so requestStatus stays accepted
      await updateDoc(doc(db, 'users', uid, 'chats', activeConvId), {
        clearedAt: serverTimestamp(),
        hiddenMessageIds: [],
        lastMessageText: '',
        unreadCount: 0,
        updatedAt: serverTimestamp(),
      });
      setShowClearChatConfirm(false);
      notify('Chat cleared. No new request acceptance needed.');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/chats/${activeConvId}`);
    } finally {
      setClearingChat(false);
    }
  };

  const handleForwardTo = async (targetChat: UserChatMeta) => {
    if (!forwardingMsg || !uid) return;
    const msgId = generateSafeId('msg');
    const batch = writeBatch(db);
    const preview = forwardingMsg.text.slice(0, 180);
    batch.set(doc(db, 'conversations', targetChat.conversationId, 'messages', msgId), {
      messageId: msgId,
      conversationId: targetChat.conversationId,
      senderId: uid,
      messageType: 'text',
      text: forwardingMsg.text.slice(0, MESSAGE_TEXT_MAX),
      replyTo: null,
      attachment: null,
      reactions: {},
      forwarded: true,
      edited: false,
      deleted: false,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'conversations', targetChat.conversationId), {
      lastMessageText: preview,
      lastMessageSenderId: uid,
      lastMessageType: 'text',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', uid, 'chats', targetChat.conversationId), {
      lastMessageText: preview,
      lastMessageSenderId: uid,
      lastMessageType: 'text',
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'users', targetChat.peerUid, 'chats', targetChat.conversationId), {
      lastMessageText: preview,
      lastMessageSenderId: uid,
      lastMessageType: 'text',
      unreadCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      setForwardingMsg(null);
      notify(`Forwarded to ${targetChat.peerDisplayName}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `conversations/${targetChat.conversationId}/messages/${msgId}`);
    }
  };

  const toggleChatFlag = async (flag: 'pinned' | 'archived' | 'muted') => {
    if (!activeConvId || !activeChat || !uid) return;
    setShowChatMenu(false);
    try {
      await updateDoc(doc(db, 'users', uid, 'chats', activeConvId), {
        [flag]: !activeChat[flag],
        updatedAt: serverTimestamp(),
      });
      notify(`Conversation ${!activeChat[flag] ? flag : `un${flag}`}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/chats/${activeConvId}`);
    }
  };

  const toggleBlock = async () => {
    if (!activeChat || !uid) return;
    setShowChatMenu(false);
    const ref = doc(db, 'users', uid, 'blocks', activeChat.peerUid);
    try {
      if (isBlocked) {
        await deleteDoc(ref);
        setShowUnblockedBanner(true);
        notify(`Unblocked @${activeChat.peerUsername}`);
      } else {
        setShowUnblockedBanner(false);
        await setDoc(ref, {
          blockerUid: uid,
          blockedUid: activeChat.peerUid,
          blockedUsername: activeChat.peerUsername,
          createdAt: serverTimestamp(),
        });
        notify(`Blocked @${activeChat.peerUsername}`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/blocks/${activeChat.peerUid}`);
    }
  };

  const submitReport = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeChat || !uid) return;
    const reportId = generateSafeId('rep');
    try {
      await setDoc(doc(db, 'reports', reportId), {
        reportId,
        reporterUid: uid,
        targetType: 'user',
        targetId: activeChat.peerUid,
        reason: reportReason.slice(0, 80),
        details: reportDetails.trim().slice(0, 1000),
        status: 'open',
        createdAt: serverTimestamp(),
      });
      setShowReportModal(false);
      setReportDetails('');
      notify('Report submitted confidentially.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
    }
  };

  const visibleChats = useMemo(() => {
    return chats.filter((c) => {
      if (filterMode === 'archived' && !c.archived) return false;
      if (filterMode === 'all' && c.archived) return false;
      if (filterMode === 'unread' && (c.archived || c.unreadCount <= 0)) return false;
      if (!searchText.trim()) return true;
      const q = searchText.trim().toLowerCase();
      return (
        c.peerDisplayName.toLowerCase().includes(q) ||
        c.peerUsername.toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [chats, filterMode, searchText]);

  const clearedAtMs = activeChat?.clearedAt?.toMillis() ?? 0;
  const visibleMessages = useMemo(() => {
    const hiddenSet = new Set(activeChat?.hiddenMessageIds || []);
    return messages.filter((m) => {
      if (hiddenSet.has(m.messageId)) return false;
      const msgMs = m.createdAt?.toMillis() ?? 0;
      if (clearedAtMs > 0 && msgMs > 0 && msgMs <= clearedAtMs) return false;
      return true;
    });
  }, [messages, activeChat?.hiddenMessageIds, clearedAtMs]);

  const peerReadMs = peerState?.lastReadAt?.toMillis() ?? 0;
  const peerDeliveredMs = peerState?.lastDeliveredAt?.toMillis() ?? 0;

  const getMessageStatus = (m: Message): MessageDeliveryStatus => {
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    if (pendingWriteIds.has(m.messageId) || !m.createdAt || isOffline) return 'offline';
    const createdMs = m.createdAt.toMillis();
    if (peerReadMs >= createdMs) return 'seen';
    if (peerDeliveredMs >= createdMs || peerProfile?.isOnline) return 'delivered';
    return 'sent';
  };

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Left Conversation List Panel */}
      <section
        aria-label="Conversations"
        className={`${
          activeConvId ? 'hidden md:flex' : 'flex'
        } h-full w-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface)] md:w-80 lg:w-96`}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
          <h1 className="font-display text-xl font-bold tracking-tight">Chats</h1>
          <button
            type="button"
            onClick={() => {
              setShowNewChat(true);
              setNewChatError(null);
            }}
            aria-label="Start new chat"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
          >
            <MessageSquarePlus className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-2.5 border-b border-[var(--border-subtle)] p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder="Filter conversations…"
              aria-label="Filter conversations"
              className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <div className="flex gap-1 rounded-lg bg-[var(--surface-2)] p-1">
            {(['all', 'unread', 'archived'] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setFilterMode(tab)}
                className={`flex-1 rounded-md py-1.5 text-xs font-semibold capitalize transition ${
                  filterMode === tab
                    ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                    : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>
        </div>

        <div className="flex-1 overflow-y-auto">
          {loadingChats ? (
            <div className="space-y-3 p-4">
              {[1, 2, 3].map((n) => (
                <div key={n} className="flex animate-pulse items-center gap-3">
                  <div className="h-11 w-11 rounded-full bg-[var(--surface-2)]" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-2/5 rounded bg-[var(--surface-2)]" />
                    <div className="h-3 w-4/5 rounded bg-[var(--surface-2)]" />
                  </div>
                </div>
              ))}
            </div>
          ) : visibleChats.length === 0 ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <UserPlus className="h-9 w-9 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-3 font-display text-base font-semibold">
                {filterMode === 'archived'
                  ? 'No archived chats'
                  : filterMode === 'unread'
                    ? 'All caught up'
                    : 'Your conversations start here.'}
              </p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                {filterMode === 'archived'
                  ? 'Archived threads will appear here.'
                  : filterMode === 'unread'
                    ? 'No unread messages right now.'
                    : 'Search a friend by @username to start a real-time conversation.'}
              </p>
              {filterMode === 'all' && (
                <button
                  type="button"
                  onClick={() => setShowNewChat(true)}
                  className="mt-5 inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)]"
                >
                  <Search className="h-4 w-4" aria-hidden="true" />
                  Start New Chat
                </button>
              )}
            </div>
          ) : (
            <ul>
              {visibleChats.map((c) => {
                const isSelected = c.conversationId === activeConvId;
                const rowConv = convMap[c.conversationId];
                const isRowRecipientPending =
                  rowConv?.requestStatus === 'pending' &&
                  Boolean(rowConv.requestInitiatorUid) &&
                  rowConv.requestInitiatorUid !== uid;
                const isRowBusy = rowRequestBusyId === c.conversationId;
                return (
                  <li key={c.conversationId} className="border-b border-[var(--border-subtle)]">
                    <button
                      type="button"
                      onClick={() => navigate(`/app/chats/${c.conversationId}`)}
                      className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${
                        isSelected ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]/60'
                      }`}
                    >
                      <Avatar name={c.peerDisplayName} photoURL={c.peerPhotoURL} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-[var(--text)]">
                              {c.peerDisplayName}
                            </span>
                            {isRowRecipientPending && (
                              <span className="shrink-0 rounded-md bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                                Request
                              </span>
                            )}
                          </span>
                          <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                            {formatRelativeTime(c.updatedAt?.toMillis())}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          <p className="truncate text-xs text-[var(--text-muted)]">
                            {c.lastMessageText || `@${c.peerUsername}`}
                          </p>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {c.pinned && <Pin className="h-3 w-3 text-[var(--text-muted)]" aria-label="Pinned" />}
                            {c.muted && <VolumeX className="h-3 w-3 text-[var(--text-muted)]" aria-label="Muted" />}
                            {c.unreadCount > 0 && (
                              <span className="font-mono-tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-fg)]">
                                {c.unreadCount}
                              </span>
                            )}
                          </span>
                        </div>
                      </div>
                    </button>
                    {isRowRecipientPending && (
                      <div className="flex items-center gap-2 px-4 pb-3 pl-[68px]">
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleAcceptRequest(c);
                          }}
                          className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Accept
                        </button>
                        <button
                          type="button"
                          disabled={isRowBusy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleDeclineAndBlock(c);
                          }}
                          className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3 text-xs font-semibold text-[var(--danger)] disabled:opacity-50"
                        >
                          <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                          Decline
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>

      {/* Right Active Conversation Panel */}
      <section
        aria-label="Conversation screen"
        className={`${
          activeConvId ? 'flex' : 'hidden md:flex'
        } min-w-0 flex-1 flex-col bg-[var(--bg)]`}
      >
        {!activeConvId || !activeChat ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <Lock className="h-9 w-9 text-[var(--accent)]" aria-hidden="true" />
            <h2 className="mt-4 font-display text-xl font-bold">Select a conversation</h2>
            <p className="mt-1.5 max-w-sm text-sm text-[var(--text-muted)]">
              Direct conversations are strictly limited to you and the other participant.
            </p>
            <button
              type="button"
              onClick={() => setShowNewChat(true)}
              className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-5 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
            >
              <UserPlus className="h-4 w-4" aria-hidden="true" />
              New Chat
            </button>
          </div>
        ) : (
          <>
            {/* Chat Header */}
            <header className="relative flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-3 sm:px-5">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => navigate('/app/chats')}
                  aria-label="Back to chats"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text)] hover:bg-[var(--surface-2)] md:hidden"
                >
                  <ArrowLeft className="h-5 w-5" aria-hidden="true" />
                </button>
                <Avatar
                  name={peerProfile?.displayName || activeChat.peerDisplayName}
                  photoURL={peerProfile?.photoURL || activeChat.peerPhotoURL}
                  size="sm"
                  online={Boolean(peerProfile?.isOnline && peerProfile?.privacySettings?.onlineVisibility !== 'nobody')}
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[var(--text)]">
                    {peerProfile?.displayName || activeChat.peerDisplayName}
                  </p>
                  <p className="truncate text-xs text-[var(--text-muted)]">
                    {peerState?.isTyping
                      ? 'Typing…'
                      : peerProfile?.isOnline && peerProfile?.privacySettings?.onlineVisibility !== 'nobody'
                        ? 'Online'
                        : `@${activeChat.peerUsername}`}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleCallNavigation('voice')}
                  disabled={isBlocked || !isChatAccepted}
                  title={!isChatAccepted ? 'Calling unlocks once request is accepted' : isBlocked ? 'Unblock to call' : 'Start voice call'}
                  aria-label="Start voice call"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
                >
                  <Phone className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => handleCallNavigation('video')}
                  disabled={isBlocked || !isChatAccepted}
                  title={!isChatAccepted ? 'Calling unlocks once request is accepted' : isBlocked ? 'Unblock to call' : 'Start video call'}
                  aria-label="Start video call"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-40"
                >
                  <Video className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setShowChatMenu((v) => !v)}
                    aria-label="Conversation options"
                    aria-expanded={showChatMenu}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    <MoreVertical className="h-4 w-4" aria-hidden="true" />
                  </button>
                  {showChatMenu && (
                    <div className="absolute right-0 top-12 z-30 w-48 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-lg">
                      <button type="button" onClick={() => void toggleChatFlag('pinned')} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-[var(--surface-2)]">
                        <Pin className="h-3.5 w-3.5" /> {activeChat.pinned ? 'Unpin chat' : 'Pin chat'}
                      </button>
                      <button type="button" onClick={() => void toggleChatFlag('archived')} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-[var(--surface-2)]">
                        <Archive className="h-3.5 w-3.5" /> {activeChat.archived ? 'Unarchive' : 'Archive'}
                      </button>
                      <button type="button" onClick={() => void toggleChatFlag('muted')} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-[var(--surface-2)]">
                        {activeChat.muted ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                        {activeChat.muted ? 'Unmute' : 'Mute'}
                      </button>
                      <button type="button" onClick={() => { setShowChatMenu(false); setShowClearChatConfirm(true); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-[var(--surface-2)]">
                        <Trash2 className="h-3.5 w-3.5" /> Clear chat
                      </button>
                      <button type="button" onClick={() => void toggleBlock()} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)]">
                        <Ban className="h-3.5 w-3.5" /> {isBlocked ? 'Unblock user' : 'Block user'}
                      </button>
                      <button type="button" onClick={() => { setShowChatMenu(false); setShowReportModal(true); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)]">
                        <Flag className="h-3.5 w-3.5" /> Report user
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </header>

            {/* Messages Stream */}
            <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-6" onClick={() => { setShowChatMenu(false); setActiveMsgMenu(null); }}>
              <div className="mx-auto mb-5 max-w-md rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-3.5 py-2 text-center text-[11px] text-[var(--text-muted)]">
                Private 1:1 conversation between you and @{activeChat.peerUsername}.
              </div>

              {isBlocked && (
                <UserBlockedBanner username={activeChat.peerUsername} onUnblock={() => void toggleBlock()} />
              )}

              {!isBlocked && showUnblockedBanner && (
                <UserUnblockedBanner
                  username={activeChat.peerUsername}
                  onDismiss={() => setShowUnblockedBanner(false)}
                />
              )}

              {!isBlocked && isRequestRecipient && (
                <div className="mx-auto mb-4 max-w-lg rounded-2xl border border-[var(--accent)]/40 bg-[var(--surface)] p-4 text-center">
                  <ShieldCheck className="mx-auto h-6 w-6 text-[var(--accent)]" aria-hidden="true" />
                  <p className="mt-2 font-display text-sm font-bold text-[var(--text)]">
                    Message request from @{activeChat.peerUsername}
                  </p>
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Accept to unlock full two-way messaging, media sharing, and voice/video calls.
                  </p>
                  <div className="mt-3.5 flex items-center justify-center gap-2.5">
                    <button
                      type="button"
                      disabled={requestBusy}
                      onClick={() => void handleAcceptRequest()}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-50"
                    >
                      <Check className="h-4 w-4" aria-hidden="true" />
                      Accept
                    </button>
                    <button
                      type="button"
                      disabled={requestBusy}
                      onClick={() => void handleDeclineAndBlock()}
                      className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 text-xs font-semibold text-[var(--danger)] disabled:opacity-50"
                    >
                      <Ban className="h-4 w-4" aria-hidden="true" />
                      Decline &amp; Block
                    </button>
                  </div>
                </div>
              )}

              {!isBlocked && isRequestInitiator && (
                <div className="mx-auto mb-4 max-w-lg rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-center text-xs text-[var(--text-muted)]">
                  {initiatorLimitReached
                    ? `Message request sent. You can send more messages and start calls once @${activeChat.peerUsername} accepts.`
                    : `You can send 1 introductory message request to @${activeChat.peerUsername}. Full chat & calling unlock after they accept.`}
                </div>
              )}

              {!isBlocked && isDeclined && (
                <div className="mx-auto mb-4 max-w-lg rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2.5 text-center text-xs text-[var(--text-muted)]">
                  This message request was declined.
                </div>
              )}

              {loadingMessages ? (
                <p className="py-12 text-center text-sm text-[var(--text-muted)]">Loading messages…</p>
              ) : visibleMessages.length === 0 ? (
                <p className="py-12 text-center text-sm text-[var(--text-muted)]">
                  {clearedAtMs > 0
                    ? 'Chat cleared. You can continue messaging without re-accepting any request.'
                    : isRequestInitiator
                      ? `Send your introductory message to @${activeChat.peerUsername}.`
                      : 'Say hello to start your conversation.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {visibleMessages.map((m) => {
                    const isMine = m.senderId === uid;
                    const createdMs = m.createdAt?.toMillis() ?? 0;
                    const status = isMine ? getMessageStatus(m) : 'sent';
                    const reactions = Object.entries(m.reactions || {});
                    return (
                      <div key={m.messageId} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                        {m.deleted ? (
                          <DeletedMessageBubble timeLabel={createdMs ? formatMessageTime(createdMs) : 'now'} />
                        ) : (
                        <div className={`group relative flex max-w-[82%] items-start gap-1.5 sm:max-w-[68%] ${isMine ? 'flex-row-reverse' : 'flex-row'}`}>
                          <div
                            className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                              isMine
                                ? 'border border-[#39E879]/35 bg-[#10261D] text-[#F2F7F4]'
                                : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text)]'
                            }`}
                          >
                            {m.forwarded && (
                              <p className="mb-1 flex items-center gap-1 text-[10px] font-medium opacity-75">
                                <Forward className="h-3 w-3" /> Forwarded
                              </p>
                            )}
                            {m.replyTo && (
                              <div className={`mb-1.5 rounded-lg px-2.5 py-1.5 text-xs ${isMine ? 'bg-black/25' : 'bg-[var(--surface-2)]'}`}>
                                <p className="font-semibold text-[#39E879]">{m.replyTo.senderName}</p>
                                <p className="truncate opacity-80">{m.replyTo.snippet}</p>
                              </div>
                            )}
                            {m.attachment && (m.messageType === 'image' || m.messageType === 'gif') && (m.attachment.downloadUrl || m.attachment.dataUrl) && (
                              <button
                                type="button"
                                onClick={() =>
                                  setLightboxMedia({
                                    url: (m.attachment!.downloadUrl || m.attachment!.dataUrl)!,
                                    name: m.attachment!.name,
                                  })
                                }
                                className="mb-2 block overflow-hidden rounded-xl"
                                aria-label={`View ${m.messageType === 'gif' ? 'GIF' : 'photo'}: ${m.attachment.name}`}
                              >
                                <img
                                  src={m.attachment.downloadUrl || m.attachment.dataUrl}
                                  alt={m.attachment.name}
                                  className="max-h-64 w-auto rounded-xl object-cover"
                                />
                              </button>
                            )}
                            {m.attachment && m.messageType === 'video' && (m.attachment.downloadUrl || m.attachment.dataUrl) && (
                              <div className="mb-2 overflow-hidden rounded-xl bg-black">
                                <video
                                  src={m.attachment.downloadUrl || m.attachment.dataUrl}
                                  controls
                                  preload="metadata"
                                  className="max-h-64 w-full max-w-xs"
                                />
                              </div>
                            )}
                            {m.attachment && (m.messageType === 'audio' || m.messageType === 'voice') && (m.attachment.downloadUrl || m.attachment.dataUrl) && (
                              <div className={`mb-1.5 rounded-xl p-2 ${isMine ? 'bg-black/25' : 'bg-[var(--surface-2)]'}`}>
                                <div className="mb-1 flex items-center justify-between gap-2 text-[11px] opacity-85">
                                  <span className="inline-flex items-center gap-1 font-medium">
                                    {m.messageType === 'voice' ? <Mic className="h-3.5 w-3.5 text-[#39E879]" /> : <Music className="h-3.5 w-3.5 text-[#00C8D7]" />}
                                    {m.messageType === 'voice' ? 'Voice message' : m.attachment.name}
                                  </span>
                                  {m.attachment.durationSeconds ? (
                                    <span className="font-mono-tabular">{formatDurationSeconds(m.attachment.durationSeconds)}</span>
                                  ) : null}
                                </div>
                                <audio src={m.attachment.downloadUrl || m.attachment.dataUrl} controls preload="metadata" className="h-9 w-56 max-w-full" />
                              </div>
                            )}
                            {m.attachment && m.messageType === 'document' && (
                              <div className={`mb-1.5 flex items-center justify-between gap-2.5 rounded-lg px-2.5 py-2 text-xs ${isMine ? 'bg-black/25' : 'bg-[var(--surface-2)]'}`}>
                                <div className="flex min-w-0 items-center gap-2">
                                  <FileText className="h-4 w-4 shrink-0 text-[#00C8D7]" />
                                  <div className="min-w-0">
                                    <p className="truncate font-semibold">{m.attachment.name}</p>
                                    <p className="opacity-75">{formatBytes(m.attachment.size)}</p>
                                  </div>
                                </div>
                                {(m.attachment.downloadUrl || m.attachment.dataUrl) && (
                                  <a
                                    href={m.attachment.downloadUrl || m.attachment.dataUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    download={m.attachment.name}
                                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-current/20 hover:bg-white/10"
                                    aria-label={`Download ${m.attachment.name}`}
                                  >
                                    <Download className="h-3.5 w-3.5" />
                                  </a>
                                )}
                              </div>
                            )}
                            {m.text && <p className="whitespace-pre-wrap break-words">{m.text}</p>}
                            <div className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${isMine ? 'text-white/65' : 'text-[var(--text-muted)]'}`}>
                              {m.edited && <span>edited</span>}
                              <span className="font-mono-tabular">{createdMs ? formatMessageTime(createdMs) : 'now'}</span>
                              {isMine && <MessageStatusIcon status={status} size={14} />}
                            </div>
                          </div>

                          {!m.deleted && (
                            <div className="relative">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setActiveMsgMenu(activeMsgMenu === m.messageId ? null : m.messageId);
                                }}
                                aria-label="Message actions"
                                className="flex h-7 w-7 items-center justify-center rounded-lg text-[var(--text-muted)] opacity-60 transition hover:bg-[var(--surface-2)] hover:opacity-100 md:opacity-0 md:group-hover:opacity-100"
                              >
                                <MoreVertical className="h-3.5 w-3.5" />
                              </button>
                              {activeMsgMenu === m.messageId && (
                                <div
                                  onClick={(e) => e.stopPropagation()}
                                  className={`absolute top-8 z-30 w-44 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-lg ${
                                    isMine ? 'right-0' : 'left-0'
                                  }`}
                                >
                                  <div className="mb-1 flex flex-wrap gap-0.5 border-b border-[var(--border-subtle)] pb-1">
                                    {QUICK_EMOJIS.slice(0, 6).map((em) => (
                                      <button
                                        key={em}
                                        type="button"
                                        onClick={() => void handleReaction(m, em)}
                                        className="rounded-md p-1 text-sm hover:bg-[var(--surface-2)]"
                                      >
                                        {em}
                                      </button>
                                    ))}
                                  </div>
                                  <button type="button" onClick={() => { setReplyTo({ messageId: m.messageId, senderId: m.senderId, senderName: isMine ? 'You' : activeChat.peerDisplayName, snippet: m.text.slice(0, 80) || 'Attachment' }); setActiveMsgMenu(null); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-[var(--surface-2)]">
                                    <Reply className="h-3.5 w-3.5" /> Reply
                                  </button>
                                  <button type="button" onClick={() => { void navigator.clipboard?.writeText(m.text); notify('Copied to clipboard'); setActiveMsgMenu(null); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-[var(--surface-2)]">
                                    <Copy className="h-3.5 w-3.5" /> Copy
                                  </button>
                                  <button type="button" onClick={() => { setForwardingMsg(m); setActiveMsgMenu(null); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-[var(--surface-2)]">
                                    <Forward className="h-3.5 w-3.5" /> Forward
                                  </button>
                                  {isMine && m.messageType === 'text' && (
                                    <button type="button" onClick={() => { setEditingMsg(m); setDraft(m.text); setActiveMsgMenu(null); }} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-[var(--surface-2)]">
                                      <Edit3 className="h-3.5 w-3.5" /> Edit
                                    </button>
                                  )}
                                  <button type="button" onClick={() => void handleHideMessageForMe(m)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-[var(--surface-2)]">
                                    <Trash2 className="h-3.5 w-3.5" /> Delete for me
                                  </button>
                                  {isMine && (
                                    <button type="button" onClick={() => void handleDeleteMessage(m)} className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-[var(--danger)] hover:bg-[var(--danger-bg)]">
                                      <Trash2 className="h-3.5 w-3.5" /> Delete for everyone
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                        )}
                        {reactions.length > 0 && !m.deleted && (
                          <div className="mt-1 flex gap-1">
                            {reactions.map(([rUid, emoji]) => (
                              <span key={rUid} className="rounded-md border border-[var(--border)] bg-[var(--surface)] px-1.5 py-0.5 text-xs">
                                {emoji}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
              <div ref={messagesEndRef} />
            </div>

            {/* Composer */}
            <div className="shrink-0 border-t border-[var(--border-subtle)] bg-[var(--surface)] p-3 pb-safe">
              {composerError && (
                <p role="alert" className="mb-2 rounded-lg bg-[var(--danger-bg)] px-3 py-1.5 text-xs text-[var(--danger)]">
                  {composerError}
                </p>
              )}
              {(replyTo || editingMsg) && (
                <div className="mb-2 flex items-center justify-between gap-3 rounded-xl bg-[var(--surface-2)] px-3 py-2 text-xs">
                  <div className="min-w-0">
                    {editingMsg && <p className="font-semibold text-[var(--accent)]">Editing message</p>}
                    {replyTo && (
                      <>
                        <p className="font-semibold text-[var(--accent)]">Replying to {replyTo.senderName}</p>
                        <p className="truncate text-[var(--text-muted)]">{replyTo.snippet}</p>
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setReplyTo(null);
                      setEditingMsg(null);
                      if (editingMsg) setDraft('');
                    }}
                    aria-label="Cancel reply or edit"
                    className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--surface)]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              )}

              {/* Staged Multi-File Attachment Previews with Progress, Cancel & Retry */}
              {stagedFiles.length > 0 && (
                <div className="mb-2 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-2.5">
                  <div className="mb-2 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                    <span>
                      {stagedFiles.length} file{stagedFiles.length > 1 ? 's' : ''} selected ·{' '}
                      <span className="font-mono-tabular">
                        {formatBytes(stagedFiles.reduce((s, f) => s + f.size, 0))}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => stagedFiles.forEach((f) => removeStagedFile(f.id))}
                      className="text-[var(--danger)] hover:underline"
                    >
                      Clear all
                    </button>
                  </div>
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {stagedFiles.map((sf) => (
                      <div
                        key={sf.id}
                        className="relative flex w-44 shrink-0 flex-col gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-2 text-xs"
                      >
                        <button
                          type="button"
                          onClick={() => removeStagedFile(sf.id)}
                          aria-label={`Remove ${sf.name}`}
                          className="absolute right-1.5 top-1.5 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-black/70 text-white hover:bg-[#FF4A5A]"
                        >
                          <X className="h-3 w-3" />
                        </button>
                        {(sf.category === 'photo' || sf.category === 'gif') && sf.previewUrl ? (
                          <img src={sf.previewUrl} alt={sf.name} className="h-20 w-full rounded-lg object-cover" />
                        ) : sf.category === 'video' ? (
                          <div className="flex h-20 items-center justify-center rounded-lg bg-[var(--surface-2)] text-[#00C8D7]">
                            <Film className="h-7 w-7" />
                          </div>
                        ) : sf.category === 'voice' || sf.category === 'audio' ? (
                          <div className="flex h-12 items-center justify-center rounded-lg bg-[var(--surface-2)] text-[#39E879]">
                            {sf.category === 'voice' ? <Mic className="h-5 w-5" /> : <Music className="h-5 w-5" />}
                          </div>
                        ) : (
                          <div className="flex h-12 items-center justify-center rounded-lg bg-[var(--surface-2)] text-sky-400">
                            <FileText className="h-5 w-5" />
                          </div>
                        )}
                        <p className="truncate font-medium">{sf.name}</p>
                        <p className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                          {formatBytes(sf.size)}
                          {sf.durationSeconds ? ` · ${formatDurationSeconds(sf.durationSeconds)}` : ''}
                        </p>
                        {sf.status === 'uploading' && (
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                            <div
                              className="h-full bg-[var(--accent)] transition-all"
                              style={{ width: `${sf.progress}%` }}
                            />
                          </div>
                        )}
                        {sf.status === 'error' && (
                          <div className="flex items-center gap-1 text-[10px] text-[var(--danger)]">
                            <RotateCcw className="h-3 w-3 shrink-0" />
                            <span className="truncate">Failed — Send to retry</span>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <ChatAttachmentMenu
                open={showAttachMenu}
                onClose={() => setShowAttachMenu(false)}
                onSelectCategory={(cat) => {
                  if (cat === 'photo') photoInputRef.current?.click();
                  else if (cat === 'video') videoInputRef.current?.click();
                  else if (cat === 'gif') gifInputRef.current?.click();
                  else if (cat === 'audio') audioInputRef.current?.click();
                  else if (cat === 'document') docInputRef.current?.click();
                }}
                onStartVoice={() => setVoiceModalOpen(true)}
              />

              {showEmojiPicker && (
                <div className="mb-2 flex flex-wrap gap-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2">
                  {PICKER_EMOJIS.map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => handleDraftChange(draft + em)}
                      className="flex h-9 w-9 items-center justify-center rounded-lg text-lg hover:bg-[var(--surface-2)]"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              <form onSubmit={handleSend} className="flex items-end gap-1.5 sm:gap-2">
                <input ref={photoInputRef} type="file" accept={MEDIA_RULES.photo.accept} multiple className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'photo'); e.target.value = ''; }} />
                <input ref={videoInputRef} type="file" accept={MEDIA_RULES.video.accept} multiple className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'video'); e.target.value = ''; }} />
                <input ref={gifInputRef} type="file" accept={MEDIA_RULES.gif.accept} className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'gif'); e.target.value = ''; }} />
                <input ref={audioInputRef} type="file" accept={MEDIA_RULES.audio.accept} className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'audio'); e.target.value = ''; }} />
                <input ref={docInputRef} type="file" accept={MEDIA_RULES.document.accept} multiple className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'document'); e.target.value = ''; }} />

                <button
                  type="button"
                  onClick={() => { setShowEmojiPicker((v) => !v); setShowAttachMenu(false); }}
                  aria-label="Toggle emoji picker"
                  className="flex h-11 w-10 shrink-0 items-center justify-center rounded-xl text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                >
                  <Smile className="h-5 w-5" />
                </button>
                <button
                  type="button"
                  onClick={() => { setShowAttachMenu((v) => !v); setShowEmojiPicker(false); }}
                  disabled={composerLocked}
                  aria-label="Open attachment menu"
                  aria-expanded={showAttachMenu}
                  className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-xl transition disabled:opacity-40 ${
                    showAttachMenu ? 'bg-[var(--accent)]/15 text-[var(--accent)]' : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <Paperclip className="h-5 w-5" />
                </button>
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => handleDraftChange(e.target.value)}
                  disabled={composerLocked}
                  placeholder={
                    isBlocked
                      ? 'Unblock user to message'
                      : isRequestRecipient
                        ? 'Accept request above to reply…'
                        : initiatorLimitReached
                          ? 'Waiting for request acceptance…'
                          : isDeclined
                            ? 'Request declined'
                            : 'Write a message…'
                  }
                  aria-label="Message input"
                  maxLength={MESSAGE_TEXT_MAX}
                  className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={sending || composerLocked || (!draft.trim() && stagedFiles.length === 0)}
                  aria-label={editingMsg ? 'Save edited message' : 'Send message'}
                  className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-40"
                >
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            </div>
          </>
        )}
      </section>

      {/* New Chat Search Modal */}
      {showNewChat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-labelledby="new-chat-title" className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <h2 id="new-chat-title" className="font-display text-lg font-bold">Start New Chat</h2>
              <button type="button" onClick={() => setShowNewChat(false)} aria-label="Close modal" className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSearchUsers} className="mt-4 flex gap-2">
              <input
                type="text"
                value={handleQuery}
                onChange={(e) => setHandleQuery(e.target.value)}
                placeholder="Search @username or name…"
                className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
              />
              <button type="submit" disabled={searchingUsers} className="min-h-[44px] rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50">
                {searchingUsers ? '…' : 'Search'}
              </button>
            </form>
            {newChatError && <p className="mt-3 text-xs text-[var(--danger)]">{newChatError}</p>}
            <ul className="mt-4 max-h-60 space-y-1.5 overflow-y-auto">
              {searchResults.map((u) => (
                <li key={u.uid}>
                  <button
                    type="button"
                    onClick={() => void startConversationWith(u)}
                    className="flex w-full items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2.5 text-left transition hover:border-[var(--accent)]"
                  >
                    <Avatar name={u.displayName} photoURL={u.photoURL} size="sm" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{u.displayName}</p>
                      <p className="truncate text-xs text-[var(--text-muted)]">@{u.username}</p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Forward Message Modal */}
      {forwardingMsg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Forward message</h2>
              <button type="button" onClick={() => setForwardingMsg(null)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <ul className="mt-4 max-h-60 space-y-1.5 overflow-y-auto">
              {chats.map((c) => (
                <li key={c.conversationId}>
                  <button
                    type="button"
                    onClick={() => void handleForwardTo(c)}
                    className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left hover:bg-[var(--surface-2)]"
                  >
                    <Avatar name={c.peerDisplayName} photoURL={c.peerPhotoURL} size="sm" />
                    <span className="truncate text-sm font-medium">{c.peerDisplayName}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {showReportModal && activeChat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form onSubmit={submitReport} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Report @{activeChat.peerUsername}</h2>
              <button type="button" onClick={() => setShowReportModal(false)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label htmlFor="report-reason" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Reason</label>
              <select
                id="report-reason"
                value={reportReason}
                onChange={(e) => setReportReason(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              >
                <option>Harassment or spam</option>
                <option>Impersonation</option>
                <option>Scam or phishing attempt</option>
                <option>Inappropriate content</option>
              </select>
            </div>
            <div>
              <label htmlFor="report-details" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Details (optional)</label>
              <textarea
                id="report-details"
                value={reportDetails}
                onChange={(e) => setReportDetails(e.target.value)}
                rows={3}
                maxLength={1000}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowReportModal(false)} className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-sm font-medium">Cancel</button>
              <button type="submit" className="min-h-[40px] rounded-xl bg-[var(--danger)] px-4 text-sm font-semibold text-white">Submit Report</button>
            </div>
          </form>
        </div>
      )}

      <VoiceRecorderModal
        open={voiceModalOpen}
        onCancel={() => setVoiceModalOpen(false)}
        onSendVoice={handleStageVoiceBlob}
      />

      {lightboxMedia && (
        <div
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/90 p-4 backdrop-blur-sm"
          onClick={() => setLightboxMedia(null)}
        >
          <div className="mb-3 flex w-full max-w-4xl items-center justify-between text-white">
            <span className="truncate text-sm font-medium">{lightboxMedia.name}</span>
            <div className="flex items-center gap-2">
              <a
                href={lightboxMedia.url}
                download={lightboxMedia.name}
                onClick={(e) => e.stopPropagation()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-white/10 px-3 text-xs font-semibold hover:bg-white/20"
              >
                <Download className="h-3.5 w-3.5" /> Download
              </a>
              <button
                type="button"
                onClick={() => setLightboxMedia(null)}
                aria-label="Close image viewer"
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/10 hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
          <img
            src={lightboxMedia.url}
            alt={lightboxMedia.name}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[80dvh] max-w-full rounded-xl object-contain"
          />
        </div>
      )}

      {showClearChatConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-label="Clear chat" className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <h3 className="font-display text-lg font-bold text-[var(--text)]">Clear this chat?</h3>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Messages up to now will be cleared from your screen only. Your connection stays active — you will <strong>not</strong> need to accept any request again.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setShowClearChatConfirm(false)}
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border)] text-sm font-semibold hover:bg-[var(--surface-2)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingChat}
                onClick={() => void handleClearChat()}
                className="min-h-[42px] flex-1 rounded-xl bg-[var(--danger)] text-sm font-semibold text-white disabled:opacity-50"
              >
                {clearingChat ? 'Clearing…' : 'Clear chat'}
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div role="status" className="fixed left-1/2 top-4 z-50 -translate-x-1/2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 py-2 text-xs font-medium shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
