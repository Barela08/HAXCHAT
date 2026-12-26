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
  Camera,
  Check,
  CheckCheck,
  Copy,
  Download,
  Edit3,
  FileText,
  Film,
  Flag,
  Forward,
  Image as ImageIcon,
  Lock,
  MapPin,
  Megaphone,
  MessageSquarePlus,
  Mic,
  MoreVertical,
  Music,
  Navigation,
  Palette,
  Paperclip,
  Phone,
  Pin,
  Plus,
  Reply,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Smile,
  Trash2,
  Unlock,
  User,
  UserPlus,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { ChatAttachmentMenu, VoiceRecorderModal } from '../components/ChatAttachmentMenu';
import { ChatCameraModal } from '../components/ChatCameraModal';
import { ChatCallTimelineCard } from '../components/ChatCallTimelineCard';
import { LinkifiedText } from '../components/LinkifiedText';
import {
  DeletedMessageBubble,
  UserBlockedBanner,
  UserUnblockedBanner,
} from '../components/ChatEventIndicators';
import { EmojiGifPicker } from '../components/EmojiGifPicker';
import { LocationMessageCard } from '../components/LocationMessageCard';
import { MessageStatusIcon, type MessageDeliveryStatus } from '../components/MessageStatusIcon';
import { SwipeToReplyRow } from '../components/SwipeToReplyRow';
import { UnifiedForwardSheet } from '../components/UnifiedForwardSheet';
import { UserProfileModal, type DisappearingDuration } from '../components/UserProfileModal';
import { WallpaperAdjustControls } from '../components/WallpaperAdjustControls';
import { useAppLock } from '../contexts/AppLockContext';
import { useAuth } from '../contexts/AuthContext';
import { useConfirm } from '../contexts/ConfirmContext';
import { useCall } from '../contexts/CallContext';
import { useActiveStoryMap } from '../hooks/useActiveStoryMap';
import {
  buildQuickGifText,
  getGifAnimationClass,
  parseQuickGifText,
  type QuickGifCard,
} from '../lib/emojis';
import { getCached, setCached } from '../lib/appCache';
import { useContactAliases } from '../lib/contactAliases';
import {
  fetchAllNativeContacts,
  hasNativeContactsBridge,
  isNativeContactsGranted,
  matchContactsAgainstPhoneIndex,
  useDiscoveredContacts,
  type DiscoveredContact,
} from '../lib/contactDiscovery';
import { supportsContactPickerApi } from '../lib/privacy';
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
import {
  buildLocationText,
  CHAT_WALLPAPERS,
  getChatWallpaper,
  getWallpaperLayerStyles,
  hasCustomChatWallpaper,
  parseCallLogText,
  parseLocationText,
  resetChatWallpaper,
  setChatWallpaper,
  type CallLogMeta,
  type ChatWallpaperSetting,
} from '../lib/preferences';
import { triggerWebPushNotification } from '../lib/pushNotifications';
import { checkClientRateLimit } from '../lib/rateLimit';
import { uploadConversationAttachment, type ActiveUploadHandle } from '../lib/storageUpload';
import type {
  AttachmentMeta,
  CallRecord,
  Conversation,
  Message,
  MessageType,
  ParticipantState,
  ReplyRef,
  SupportThread,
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
  toMillisSafe,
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

export function ChatsPage() {
  const { user, profile } = useAuth();
  const confirmAction = useConfirm();
  const { startCallByPeer } = useCall();
  const {
    hasPasscode,
    lockedChatIds,
    vaultUnlocked,
    isChatLocked,
    isChatUnlockedInSession,
    lockVaultNow,
    markVaultUnlocked,
    markChatUnlocked,
    addLockedChat,
    removeLockedChat,
    openSetupModal,
    openVerifyModal,
  } = useAppLock();
  const { conversationId: activeConvId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();

  const [chats, setChats] = useState<UserChatMeta[]>([]);
  const [convMap, setConvMap] = useState<Record<string, Conversation>>({});
  const [loadingChats, setLoadingChats] = useState(true);
  const [filterMode, setFilterMode] = useState<'all' | 'contacts' | 'requests' | 'unread' | 'archived'>('all');
  const [showLockedVault, setShowLockedVault] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [rowRequestBusyId, setRowRequestBusyId] = useState<string | null>(null);
  const [showClearChatConfirm, setShowClearChatConfirm] = useState(false);
  const [clearingChat, setClearingChat] = useState(false);
  const [rowProfileChat, setRowProfileChat] = useState<UserChatMeta | null>(null);
  const [rowActionChat, setRowActionChat] = useState<UserChatMeta | null>(null);
  const [deleteChatTarget, setDeleteChatTarget] = useState<UserChatMeta | null>(null);
  const [deletingChat, setDeletingChat] = useState(false);
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  // New chat / group / community menu & modal
  const [showNewMenu, setShowNewMenu] = useState(false);
  const [showNewChat, setShowNewChat] = useState(false);
  const [handleQuery, setHandleQuery] = useState('');
  const [searchResults, setSearchResults] = useState<UsernameReservation[]>([]);
  const [searchingUsers, setSearchingUsers] = useState(false);
  const [newChatError, setNewChatError] = useState<string | null>(null);
  const [disappearingMap, setDisappearingMap] = useState<Record<string, DisappearingDuration>>(() => {
    try {
      const raw = localStorage.getItem('haxchat_disappearing_map_v1');
      return raw ? (JSON.parse(raw) as Record<string, DisappearingDuration>) : {};
    } catch {
      return {};
    }
  });

  // Active conversation state
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [pendingWriteIds, setPendingWriteIds] = useState<Set<string>>(new Set());
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [peerProfile, setPeerProfile] = useState<UserPublicProfile | null>(null);
  const [peerState, setPeerState] = useState<ParticipantState | null>(null);
  const [isBlocked, setIsBlocked] = useState(false);
  const [blockedUidSet, setBlockedUidSet] = useState<Set<string>>(() => new Set());
  const [showUnblockedBanner, setShowUnblockedBanner] = useState(false);
  const [requestBusy, setRequestBusy] = useState(false);

  // Composer state
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(null);
  const composerInputRef = useRef<HTMLInputElement | null>(null);
  const [editingMsg, setEditingMsg] = useState<Message | null>(null);
  const [showEmojiPicker, setShowEmojiPicker] = useState(false);
  const [pickerInitialTab, setPickerInitialTab] = useState<'emoji' | 'gif'>('emoji');
  const [showAttachMenu, setShowAttachMenu] = useState(false);
  const [voiceModalOpen, setVoiceModalOpen] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceRecordSec, setVoiceRecordSec] = useState(0);
  const inlineRecorderRef = useRef<MediaRecorder | null>(null);
  const inlineVoiceStreamRef = useRef<MediaStream | null>(null);
  const inlineVoiceChunksRef = useRef<Blob[]>([]);
  const inlineVoiceTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const inlineVoiceSecRef = useRef(0);
  const inlineVoiceSendOnStopRef = useRef(false);
  const [stagedFiles, setStagedFiles] = useState<StagedAttachment[]>([]);
  const [lightboxMedia, setLightboxMedia] = useState<{ url: string; name: string } | null>(null);
  const uploadHandlesRef = useRef<Map<string, ActiveUploadHandle>>(new Map());
  const reconciledDeletedRef = useRef<Set<string>>(new Set());

  // Live Help & Support thread shown directly in Chats list
  const [supportThread, setSupportThread] = useState<SupportThread | null>(null);

  // Inline Call Logs, Profile View, Chat Wallpaper & Live Location
  const [peerCalls, setPeerCalls] = useState<CallRecord[]>([]);
  const [showPeerProfile, setShowPeerProfile] = useState(false);
  const [wallpaper, setWallpaper] = useState<ChatWallpaperSetting>(() => getChatWallpaper());
  const [hasPerChatWp, setHasPerChatWp] = useState(false);
  const [showWallpaperModal, setShowWallpaperModal] = useState(false);
  const [wallpaperTargetChat, setWallpaperTargetChat] = useState<UserChatMeta | null>(null);
  const wallpaperFileRef = useRef<HTMLInputElement>(null);
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [locBusy, setLocBusy] = useState(false);
  const [locError, setLocError] = useState<string | null>(null);
  const liveLocWatchRef = useRef<number | null>(null);
  const liveLocMetaRef = useRef<{ convId: string; msgId: string; until: number } | null>(null);

  // Menus & Modals
  const [showChatMenu, setShowChatMenu] = useState(false);
  const [activeMsgMenu, setActiveMsgMenu] = useState<string | null>(null);
  const [forwardingMsg, setForwardingMsg] = useState<Message | null>(null);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportTargetChat, setReportTargetChat] = useState<UserChatMeta | null>(null);
  const [reportReason, setReportReason] = useState('Harassment or spam');
  const [reportDetails, setReportDetails] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const gifInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const docInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const typingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isTypingSentRef = useRef(false);

  const [showRenameModal, setShowRenameModal] = useState(false);
  const [renameDraft, setRenameDraft] = useState('');

  const uid = user?.uid || '';
  const activeStoryByUid = useActiveStoryMap(uid);
  const { aliases, resolveName, saveAlias, clearAlias } = useContactAliases(uid);
  const { discovered: discoveredContacts, mergeMatches: mergeDiscoveredContacts } = useDiscoveredContacts(uid);
  const [syncingModalContacts, setSyncingModalContacts] = useState(false);
  const [modalSyncNote, setModalSyncNote] = useState<string | null>(null);
  const autoSyncedContactsRef = useRef(false);

  // Inside a native Capacitor app, auto-scan saved contacts once permission is granted
  useEffect(() => {
    if (!uid || autoSyncedContactsRef.current || !hasNativeContactsBridge()) return;
    let active = true;
    void isNativeContactsGranted().then(async (granted) => {
      if (!active || !granted || autoSyncedContactsRef.current) return;
      autoSyncedContactsRef.current = true;
      try {
        const res = await fetchAllNativeContacts();
        if (active && res.status === 'ok' && res.contacts.length > 0) {
          const matchedRes = await matchContactsAgainstPhoneIndex(res.contacts, uid);
          if (active && matchedRes.matched.length > 0) {
            mergeDiscoveredContacts(matchedRes.matched, true);
          }
        }
      } catch {
        // Silent background sync
      }
    });
    return () => {
      active = false;
    };
  }, [uid, mergeDiscoveredContacts]);

  const filteredDiscoveredContacts = useMemo<DiscoveredContact[]>(() => {
    const q = handleQuery.trim().toLowerCase().replace(/^@/, '');
    if (!q) return discoveredContacts;
    return discoveredContacts.filter(
      (c) =>
        (c.localName || '').toLowerCase().includes(q) ||
        c.displayName.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q),
    );
  }, [discoveredContacts, handleQuery]);

  const handleSyncContactsFromModal = async () => {
    if (!uid || syncingModalContacts) return;
    setModalSyncNote(null);
    // 1. Native Capacitor app: full bulk contacts permission in one shot
    if (hasNativeContactsBridge()) {
      setSyncingModalContacts(true);
      try {
        const res = await fetchAllNativeContacts();
        if (res.status === 'ok') {
          const matchedRes = await matchContactsAgainstPhoneIndex(res.contacts, uid);
          mergeDiscoveredContacts(matchedRes.matched, true);
          setModalSyncNote(
            matchedRes.matched.length > 0
              ? `Synced ${matchedRes.matched.length} contact${matchedRes.matched.length === 1 ? '' : 's'} on HAXCHAT.`
              : `Checked ${matchedRes.checkedCount} number${matchedRes.checkedCount === 1 ? '' : 's'}. None are on HAXCHAT yet.`,
          );
          return;
        }
        if (res.status === 'denied') {
          setModalSyncNote('Allow Contacts permission in phone settings to auto-sync everyone.');
          return;
        }
      } catch {
        setModalSyncNote('Could not sync contacts right now. Please try again.');
      } finally {
        setSyncingModalContacts(false);
      }
      return;
    }
    // 2. Android Chrome / Edge: Contact Picker API (tap "Select All" once)
    const nav = navigator as Navigator & {
      contacts?: {
        select: (
          props: string[],
          opts?: { multiple?: boolean },
        ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
      };
    };
    if (supportsContactPickerApi() && nav.contacts) {
      setSyncingModalContacts(true);
      try {
        const picked = await nav.contacts.select(['name', 'tel'], { multiple: true });
        if (Array.isArray(picked) && picked.length > 0) {
          const inputs = picked
            .map((p) => ({
              name: Array.isArray(p?.name) && typeof p.name[0] === 'string' ? p.name[0] : 'Contact',
              phones: Array.isArray(p?.tel) ? p.tel.filter((t): t is string => typeof t === 'string') : [],
            }))
            .filter((item) => item.phones.length > 0);
          const matchedRes = await matchContactsAgainstPhoneIndex(inputs, uid);
          mergeDiscoveredContacts(matchedRes.matched, true);
          setModalSyncNote(
            matchedRes.matched.length > 0
              ? `Synced ${matchedRes.matched.length} contact${matchedRes.matched.length === 1 ? '' : 's'} on HAXCHAT.`
              : `Checked ${matchedRes.checkedCount} number${matchedRes.checkedCount === 1 ? '' : 's'}. None are on HAXCHAT yet.`,
          );
        }
      } catch {
        setModalSyncNote('Contact sync cancelled.');
      } finally {
        setSyncingModalContacts(false);
      }
      return;
    }
    // 3. Desktop / iOS Safari: open bulk .vcf import page
    setShowNewChat(false);
    navigate('/app/contacts/find');
  };

  const activeChat = useMemo(
    () => chats.find((c) => c.conversationId === activeConvId) || null,
    [chats, activeConvId],
  );

  const notify = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2800);
  };

  // Subscribe to user's inbox list (with instant stale-while-revalidate cache paint)
  useEffect(() => {
    if (!uid) return;
    const cacheKey = `recent_chats:${uid}`;
    const cached = getCached<UserChatMeta[]>(cacheKey, 1000 * 60 * 30);
    if (cached && cached.length > 0) {
      setChats((prev) => (prev.length > 0 ? prev : cached));
      setLoadingChats(false);
    }
    const path = `users/${uid}/chats`;
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => d.data() as UserChatMeta);
        list.sort((a, b) => {
          if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
          return toMillisSafe(b.updatedAt) - toMillisSafe(a.updatedAt);
        });
        setChats(list);
        setCached(cacheKey, list);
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

  // Keep blocked users set synced so both active chat & row profile modals reflect accurate block state
  useEffect(() => {
    if (!uid) {
      setBlockedUidSet(new Set());
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'users', uid, 'blocks'), limit(200)),
      (snap) => {
        const next = new Set<string>();
        snap.docs.forEach((d) => next.add(d.id));
        setBlockedUidSet(next);
      },
      () => {},
    );
    return unsub;
  }, [uid]);

  // Subscribe to HAXCHAT Support thread so it behaves like a normal message thread in Chats
  useEffect(() => {
    if (!uid || !user?.emailVerified) {
      setSupportThread(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'supportChats', uid),
      (snap) => setSupportThread(snap.exists() ? (snap.data() as SupportThread) : null),
      () => {},
    );
    return unsub;
  }, [uid, user?.emailVerified]);

  // Sync per-chat wallpaper (with global fallback) and master notification state
  useEffect(() => {
    setWallpaper(getChatWallpaper(activeConvId));
    setHasPerChatWp(activeConvId ? hasCustomChatWallpaper(activeConvId) : false);
  }, [activeConvId]);

  useEffect(() => {
    const onPrefs = () => {
      setWallpaper(getChatWallpaper(activeConvId));
      setHasPerChatWp(activeConvId ? hasCustomChatWallpaper(activeConvId) : false);
    };
    window.addEventListener('haxchat:prefs-updated', onPrefs);
    return () => window.removeEventListener('haxchat:prefs-updated', onPrefs);
  }, [activeConvId]);

  // Stop active GPS watcher on unmount
  useEffect(() => {
    return () => {
      if (liveLocWatchRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
        navigator.geolocation.clearWatch(liveLocWatchRef.current);
      }
    };
  }, []);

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

    // Subscribe to calls between me and this peer so every call & cut time renders inline inside chat
    let outCalls: CallRecord[] = [];
    let inCalls: CallRecord[] = [];
    const mergeCalls = () => {
      const map = new Map<string, CallRecord>();
      [...outCalls, ...inCalls].forEach((c) => map.set(c.callId, c));
      setPeerCalls(Array.from(map.values()));
    };
    const unsubOutCalls = onSnapshot(
      query(collection(db, 'calls'), where('callerUid', '==', uid), where('calleeUid', '==', peerUid), limit(30)),
      (snap) => {
        outCalls = snap.docs.map((d) => d.data() as CallRecord);
        mergeCalls();
      },
      () => {},
    );
    const unsubInCalls = onSnapshot(
      query(collection(db, 'calls'), where('callerUid', '==', peerUid), where('calleeUid', '==', uid), limit(30)),
      (snap) => {
        inCalls = snap.docs.map((d) => d.data() as CallRecord);
        mergeCalls();
      },
      () => {},
    );

    return () => {
      unsubPeer();
      unsubState();
      unsubBlock();
      unsubOutCalls();
      unsubInCalls();
      setPeerCalls([]);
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

  const getRowRequestState = (
    convId: string,
  ): 'accepted' | 'pending_incoming' | 'pending_outgoing' | 'declined' => {
    const conv = convMap[convId] ?? (convId === activeConvId ? activeConv : null);
    const status = conv?.requestStatus ?? 'accepted';
    if (status === 'declined') return 'declined';
    if (status === 'pending') {
      if (conv?.requestInitiatorUid === uid) return 'pending_outgoing';
      if (conv?.requestInitiatorUid) return 'pending_incoming';
    }
    return 'accepted';
  };

  const handleResendRequest = async (target?: UserChatMeta) => {
    const chat = target || activeChat;
    if (!chat || !uid) return;
    const convId = chat.conversationId;
    if (target) setRowRequestBusyId(convId);
    else setRequestBusy(true);
    setComposerError(null);
    try {
      const myBlockSnap = await getDoc(doc(db, 'users', uid, 'blocks', chat.peerUid));
      if (myBlockSnap.exists()) {
        const msg = `Unblock @${chat.peerUsername} first to send a message request again.`;
        notify(msg);
        if (!target) setComposerError(msg);
        return;
      }
      await updateDoc(doc(db, 'conversations', convId), {
        requestStatus: 'pending',
        requestInitiatorUid: uid,
        initiatorMessageCount: 0,
        updatedAt: serverTimestamp(),
      });
      notify(`Message request sent again to @${chat.peerUsername}.`);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      const msg =
        code === 'permission-denied'
          ? `Unable to send request — you may be blocked by @${chat.peerUsername}.`
          : err instanceof Error
            ? err.message
            : 'Unable to send message request again.';
      notify(msg);
      if (!target) setComposerError(msg);
    } finally {
      if (target) setRowRequestBusyId(null);
      else setRequestBusy(false);
    }
  };

  const handleDeleteChat = async (target: UserChatMeta) => {
    if (!uid) return;
    setDeletingChat(true);
    try {
      await deleteDoc(doc(db, 'users', uid, 'chats', target.conversationId));
      if (isChatLocked(target.conversationId)) {
        removeLockedChat(target.conversationId);
      }
      if (activeConvId === target.conversationId) {
        navigate('/app/chats');
      }
      setDeleteChatTarget(null);
      setRowActionChat(null);
      setRowProfileChat(null);
      setShowPeerProfile(false);
      notify('Chat deleted.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete chat.');
    } finally {
      setDeletingChat(false);
    }
  };

  const handleToggleRowLock = (target: UserChatMeta) => {
    const convId = target.conversationId;
    const label = resolveName(target.peerUid, target.peerDisplayName);
    const locked = isChatLocked(convId);
    if (locked) {
      openVerifyModal({
        title: 'Unlock chat',
        subtitle: `Remove lock from ${label} and move it back to Chats.`,
        confirmLabel: 'Unlock Chat',
        onSuccess: () => {
          removeLockedChat(convId);
          notify('Chat unlocked and moved back to Chats.');
        },
      });
    } else if (!hasPasscode) {
      openSetupModal({
        purpose: 'chat_lock',
        chatIdToLock: convId,
        chatName: label,
        onSuccess: () => {
          if (activeConvId === convId) navigate('/app/chats');
          notify('Chat locked! Open "Locked chats" to view it.');
        },
      });
    } else {
      addLockedChat(convId);
      if (activeConvId === convId) navigate('/app/chats');
      notify('Chat locked! Open "Locked chats" to view it.');
    }
  };

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    longPressStartRef.current = null;
  }, []);

  useEffect(() => {
    return () => {
      if (longPressTimerRef.current) clearTimeout(longPressTimerRef.current);
    };
  }, []);

  const handleRowPointerDown = (chat: UserChatMeta, clientX: number, clientY: number) => {
    longPressFiredRef.current = false;
    clearLongPress();
    longPressStartRef.current = { x: clientX, y: clientY };
    longPressTimerRef.current = setTimeout(() => {
      longPressFiredRef.current = true;
      longPressTimerRef.current = null;
      setRowActionChat(chat);
    }, 500);
  };

  const handleRowPointerMove = (clientX: number, clientY: number) => {
    const start = longPressStartRef.current;
    if (!start) return;
    if (Math.hypot(clientX - start.x, clientY - start.y) > 10) {
      clearLongPress();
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
      try {
        await batch.commit();
      } catch (batchErr) {
        const code =
          typeof batchErr === 'object' && batchErr !== null && 'code' in batchErr
            ? String((batchErr as { code?: unknown }).code)
            : '';
        // If peer/own chat inbox doc was missing, still save the message cleanly
        if (code === 'not-found') {
          const fallbackBatch = writeBatch(db);
          fallbackBatch.set(msgRef, {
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
          fallbackBatch.update(doc(db, 'conversations', activeConvId), convUpdate);
          fallbackBatch.set(
            doc(db, 'users', uid, 'chats', activeConvId),
            {
              ownerUid: uid,
              conversationId: activeConvId,
              peerUid: activeChat.peerUid,
              peerUsername: activeChat.peerUsername,
              peerDisplayName: activeChat.peerDisplayName,
              ...(activeChat.peerPhotoURL ? { peerPhotoURL: activeChat.peerPhotoURL } : {}),
              lastMessageText: shortPreview,
              lastMessageSenderId: uid,
              lastMessageType: msgType,
              unreadCount: 0,
              pinned: activeChat.pinned ?? false,
              archived: activeChat.archived ?? false,
              muted: activeChat.muted ?? false,
              updatedAt: serverTimestamp(),
            },
            { merge: true },
          );
          await fallbackBatch.commit();
        } else {
          throw batchErr;
        }
      }
      void isFirstInBatch;
      if (user && activeChat.peerUid) {
        void triggerWebPushNotification(user, {
          recipientUids: [activeChat.peerUid],
          title: profile?.displayName || (profile?.username ? `@${profile.username}` : 'HAXCHAT'),
          body: shortPreview,
          url: `/app/chats/${activeConvId}`,
          tag: `chat_${activeConvId}`,
          kind: 'message',
          conversationId: activeConvId,
        });
      }
    };

    try {
      if (stagedFiles.length === 0) {
        const previousReply = replyTo;
        setDraft('');
        setReplyTo(null);
        setShowEmojiPicker(false);
        void setTyping(false);
        try {
          await commitMessageDoc('text', text, null, text, true);
        } catch (sendErr) {
          setDraft((curr) => (curr ? curr : text));
          setReplyTo((curr) => (curr ? curr : previousReply));
          throw sendErr;
        }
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
          const isCompressedPhoto = item.category === 'photo';
          const meta: AttachmentMeta = {
            name: sanitizeFileName(item.name),
            mimeType: isCompressedPhoto ? 'image/jpeg' : item.mimeType,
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
          notify(friendly);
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
      const lowerMime = (file.type || '').toLowerCase();
      // Auto-route animated GIF picked from mobile photo gallery into gif category
      const effectiveCategory: Exclude<MediaCategory, 'voice'> =
        category === 'photo' && (lowerMime === 'image/gif' || /\.gif$/i.test(file.name))
          ? 'gif'
          : category;
      const safeOriginalName =
        file.name && file.name.trim()
          ? file.name
          : effectiveCategory === 'photo'
            ? `photo_${Date.now()}.jpg`
            : `file_${Date.now()}`;
      const normalizedFile =
        safeOriginalName === file.name
          ? file
          : new File([file], safeOriginalName, { type: file.type || 'image/jpeg' });

      const check = validateAttachmentFile(normalizedFile, effectiveCategory);
      if (!check.valid) {
        setComposerError(check.error || 'Unsupported file.');
        notify(check.error || 'Unsupported file.');
        continue;
      }
      const magic = await verifyFileMagicBytes(normalizedFile, effectiveCategory);
      if (!magic.valid) {
        setComposerError(magic.error || 'File content verification failed.');
        notify(magic.error || 'File content verification failed.');
        continue;
      }
      const previewUrl =
        effectiveCategory === 'photo' ||
        effectiveCategory === 'gif' ||
        effectiveCategory === 'video' ||
        effectiveCategory === 'audio'
          ? URL.createObjectURL(normalizedFile)
          : undefined;
      accepted.push({
        id: generateSafeId('stg'),
        category: effectiveCategory,
        file: normalizedFile,
        name: sanitizeFileName(normalizedFile.name),
        mimeType:
          normalizedFile.type ||
          MEDIA_RULES[effectiveCategory].allowedMimeTypes[0] ||
          'application/octet-stream',
        size: normalizedFile.size,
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
    void sendDirectMediaItem({
      category: 'voice',
      file: blob,
      fileName: `voice_${Date.now()}.${mimeType.includes('ogg') ? 'ogg' : mimeType.includes('mp4') ? 'm4a' : 'webm'}`,
      mimeType: mimeType || 'audio/webm',
      caption: '',
      durationSeconds,
    });
  };

  const sendDirectMediaItem = useCallback(
    async (payload: {
      category: 'photo' | 'video' | 'voice';
      file: Blob;
      fileName: string;
      mimeType: string;
      caption: string;
      durationSeconds?: number;
    }) => {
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

      const stageId = generateSafeId('dir');
      const safeName = sanitizeFileName(payload.fileName);
      const previewUrl = URL.createObjectURL(payload.file);
      setStagedFiles((prev) => [
        ...prev,
        {
          id: stageId,
          category: payload.category,
          file: payload.file,
          name: safeName,
          mimeType: payload.mimeType,
          size: payload.file.size,
          previewUrl,
          durationSeconds: payload.durationSeconds,
          progress: 0,
          status: 'uploading',
        },
      ]);

      const handle = uploadConversationAttachment({
        conversationId: activeConvId,
        messageId: generateSafeId('att'),
        file: payload.file,
        fileName: safeName,
        contentType: payload.mimeType,
        onProgress: (pct) => {
          setStagedFiles((prev) => prev.map((f) => (f.id === stageId ? { ...f, progress: pct } : f)));
        },
      });
      uploadHandlesRef.current.set(stageId, handle);

      try {
        const { downloadUrl, dataUrl, storagePath } = await handle.promise;
        const msgId = generateSafeId('msg');
        const msgType: MessageType = payload.category === 'photo' ? 'image' : payload.category;
        const cleanCaption = payload.caption.trim();
        const meta: AttachmentMeta = {
          name: safeName,
          mimeType: payload.category === 'photo' ? 'image/jpeg' : payload.mimeType,
          size: payload.file.size,
          category: payload.category,
          ...(downloadUrl ? { downloadUrl } : {}),
          ...(dataUrl ? { dataUrl } : {}),
          ...(storagePath ? { storagePath } : {}),
          ...(payload.durationSeconds ? { durationSeconds: payload.durationSeconds } : {}),
        };
        const shortPreview = (
          payload.category === 'photo'
            ? `Photo${cleanCaption ? `: ${cleanCaption}` : ''}`
            : payload.category === 'video'
              ? `Video${cleanCaption ? `: ${cleanCaption}` : ''}`
              : `Voice message (${formatDurationSeconds(payload.durationSeconds)})`
        ).slice(0, 180);

        const batch = writeBatch(db);
        batch.set(doc(db, 'conversations', activeConvId, 'messages', msgId), {
          messageId: msgId,
          conversationId: activeConvId,
          senderId: uid,
          messageType: msgType,
          text: cleanCaption.slice(0, MESSAGE_TEXT_MAX),
          replyTo: replyTo || null,
          attachment: meta,
          reactions: {},
          forwarded: false,
          edited: false,
          deleted: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        const convUpdate: Record<string, unknown> = {
          lastMessageText: shortPreview,
          lastMessageSenderId: uid,
          lastMessageType: msgType,
          updatedAt: serverTimestamp(),
        };
        if (isRequestInitiator) {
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

        setReplyTo(null);
        URL.revokeObjectURL(previewUrl);
        setStagedFiles((prev) => prev.filter((f) => f.id !== stageId));

        if (user && activeChat.peerUid) {
          void triggerWebPushNotification(user, {
            recipientUids: [activeChat.peerUid],
            title: profile?.displayName || (profile?.username ? `@${profile.username}` : 'HAXCHAT'),
            body: shortPreview,
            url: `/app/chats/${activeConvId}`,
            tag: `chat_${activeConvId}`,
            kind: 'message',
            conversationId: activeConvId,
          });
        }
      } catch (err) {
        const friendly = formatStorageError(err);
        setStagedFiles((prev) =>
          prev.map((f) => (f.id === stageId ? { ...f, status: 'error', error: friendly } : f)),
        );
        setComposerError(friendly);
        notify(friendly);
      } finally {
        uploadHandlesRef.current.delete(stageId);
      }
    },
    [
      activeChat,
      activeConv?.initiatorMessageCount,
      activeConvId,
      initiatorLimitReached,
      isBlocked,
      isDeclined,
      isRequestInitiator,
      isRequestRecipient,
      profile,
      replyTo,
      uid,
      user,
    ],
  );

  const cleanupInlineVoice = useCallback(() => {
    if (inlineVoiceTimerRef.current) {
      clearInterval(inlineVoiceTimerRef.current);
      inlineVoiceTimerRef.current = null;
    }
    inlineVoiceStreamRef.current?.getTracks().forEach((t) => t.stop());
    inlineVoiceStreamRef.current = null;
    inlineRecorderRef.current = null;
    inlineVoiceChunksRef.current = [];
    inlineVoiceSecRef.current = 0;
    inlineVoiceSendOnStopRef.current = false;
    setVoiceRecording(false);
    setVoiceRecordSec(0);
  }, []);

  useEffect(() => {
    return () => {
      cleanupInlineVoice();
    };
  }, [activeConvId, cleanupInlineVoice]);

  const startInlineVoiceRecord = async () => {
    if (composerLocked || voiceRecording) return;
    setComposerError(null);
    setShowEmojiPicker(false);
    setShowAttachMenu(false);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setVoiceModalOpen(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      inlineVoiceStreamRef.current = stream;
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const chosen = candidates.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      const rec = chosen ? new MediaRecorder(stream, { mimeType: chosen }) : new MediaRecorder(stream);
      inlineRecorderRef.current = rec;
      inlineVoiceChunksRef.current = [];
      inlineVoiceSecRef.current = 0;
      inlineVoiceSendOnStopRef.current = false;
      setVoiceRecordSec(0);

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) inlineVoiceChunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        const shouldSend = inlineVoiceSendOnStopRef.current;
        const duration = Math.max(1, inlineVoiceSecRef.current);
        const mime = rec.mimeType || chosen || 'audio/webm';
        const blob = new Blob(inlineVoiceChunksRef.current, { type: mime });
        cleanupInlineVoice();
        if (shouldSend && blob.size > 0) {
          const ext = mime.includes('ogg') ? 'ogg' : mime.includes('mp4') ? 'm4a' : 'webm';
          void sendDirectMediaItem({
            category: 'voice',
            file: blob,
            fileName: `voice_${Date.now()}.${ext}`,
            mimeType: mime,
            caption: '',
            durationSeconds: duration,
          });
        }
      };

      rec.start();
      setVoiceRecording(true);
      inlineVoiceTimerRef.current = setInterval(() => {
        inlineVoiceSecRef.current += 1;
        setVoiceRecordSec(inlineVoiceSecRef.current);
        if (inlineVoiceSecRef.current >= 300) {
          inlineVoiceSendOnStopRef.current = true;
          inlineRecorderRef.current?.stop();
        }
      }, 1000);
    } catch {
      cleanupInlineVoice();
      setComposerError('Microphone permission denied. Allow mic access to record voice messages.');
      notify('Allow microphone permission to send voice messages.');
    }
  };

  const cancelInlineVoiceRecord = () => {
    inlineVoiceSendOnStopRef.current = false;
    if (inlineRecorderRef.current && inlineRecorderRef.current.state !== 'inactive') {
      try {
        inlineRecorderRef.current.stop();
      } catch {
        cleanupInlineVoice();
      }
    } else {
      cleanupInlineVoice();
    }
  };

  const sendInlineVoiceRecord = () => {
    inlineVoiceSendOnStopRef.current = true;
    if (inlineRecorderRef.current && inlineRecorderRef.current.state !== 'inactive') {
      inlineRecorderRef.current.stop();
    } else {
      cleanupInlineVoice();
    }
  };

  const handleCameraCapturedSend = (payload: {
    file: File;
    category: 'photo' | 'video';
    caption: string;
    durationSeconds?: number;
  }) => {
    void sendDirectMediaItem({
      category: payload.category,
      file: payload.file,
      fileName: payload.file.name,
      mimeType: payload.file.type || (payload.category === 'photo' ? 'image/jpeg' : 'video/webm'),
      caption: payload.caption,
      durationSeconds: payload.durationSeconds,
    });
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

  const DELETED_PREVIEW_TEXT = '🚫 This message was deleted';
  const isDeletedPreview = (text?: string): boolean => {
    if (!text) return false;
    const t = text.trim().toLowerCase();
    return (
      t === 'this message was deleted.' ||
      t === 'this message was deleted' ||
      t === 'this message was deleted by the sender' ||
      t === 'this message was deleted by the sender.' ||
      t === '🚫 this message was deleted' ||
      t === '🚫 this message was deleted.' ||
      t === 'message deleted'
    );
  };

  const getMessagePreviewSnippet = (m: Message): string => {
    if (m.deleted) return DELETED_PREVIEW_TEXT;
    if (m.messageType === 'image') return m.text ? `📷 ${m.text.slice(0, 140)}` : '📷 Photo';
    if (m.messageType === 'video') return m.text ? `🎥 ${m.text.slice(0, 140)}` : '🎥 Video';
    if (m.messageType === 'gif') return 'GIF';
    if (m.messageType === 'voice') return '🎤 Voice message';
    if (m.messageType === 'audio') return '🎵 Audio';
    if (m.messageType === 'document') return m.attachment?.name ? `📎 ${m.attachment.name.slice(0, 140)}` : '📎 Document';
    return (m.text || '').slice(0, 180);
  };

  const handleDeleteMessage = async (msg: Message) => {
    if (!activeConvId || msg.senderId !== uid) return;
    setActiveMsgMenu(null);
    const ok = await confirmAction({
      title: 'Delete message?',
      message: 'Kya aap is message ko delete karna chahte hain?',
      confirmLabel: 'Yes, Delete',
    });
    if (!ok) return;
    const lastMsg = messages[messages.length - 1];
    const trimmedOrig = (msg.text || '').trim().slice(0, 180);
    const matchesCurrentPreview = Boolean(
      trimmedOrig && activeChat?.lastMessageText?.trim() === trimmedOrig,
    );
    const isLastMessage =
      !lastMsg ||
      lastMsg.messageId === msg.messageId ||
      toMillisSafe(lastMsg.createdAt) <= toMillisSafe(msg.createdAt) ||
      matchesCurrentPreview;
    const previewUpdate = {
      lastMessageText: DELETED_PREVIEW_TEXT,
      lastMessageSenderId: uid,
      lastMessageType: 'text' as const,
      updatedAt: serverTimestamp(),
    };
    try {
      const batch = writeBatch(db);
      batch.update(doc(db, 'conversations', activeConvId, 'messages', msg.messageId), {
        text: 'This message was deleted.',
        deleted: true,
        attachment: null,
        updatedAt: serverTimestamp(),
      });
      if (isLastMessage) {
        batch.update(doc(db, 'conversations', activeConvId), previewUpdate);
        batch.update(doc(db, 'users', uid, 'chats', activeConvId), previewUpdate);
        if (activeChat?.peerUid) {
          batch.update(doc(db, 'users', activeChat.peerUid, 'chats', activeConvId), previewUpdate);
        }
      }
      try {
        await batch.commit();
      } catch (batchErr) {
        const code =
          typeof batchErr === 'object' && batchErr !== null && 'code' in batchErr
            ? String((batchErr as { code?: unknown }).code)
            : '';
        // If peer deleted their inbox row, still update message, conversation & own preview cleanly
        if (code === 'not-found') {
          const fallback = writeBatch(db);
          fallback.update(doc(db, 'conversations', activeConvId, 'messages', msg.messageId), {
            text: 'This message was deleted.',
            deleted: true,
            attachment: null,
            updatedAt: serverTimestamp(),
          });
          if (isLastMessage) {
            fallback.update(doc(db, 'conversations', activeConvId), previewUpdate);
            fallback.update(doc(db, 'users', uid, 'chats', activeConvId), previewUpdate);
          }
          await fallback.commit();
        } else {
          throw batchErr;
        }
      }
      // Immediately update local thread & chat list cache so preview never shows deleted text
      setMessages((prev) =>
        prev.map((m) =>
          m.messageId === msg.messageId
            ? { ...m, text: 'This message was deleted.', deleted: true, attachment: null }
            : m,
        ),
      );
      if (isLastMessage) {
        setChats((prev) => {
          const next = prev.map((c) =>
            c.conversationId === activeConvId
              ? { ...c, lastMessageText: DELETED_PREVIEW_TEXT, lastMessageSenderId: uid, lastMessageType: 'text' as const }
              : c,
          );
          if (uid) setCached(`recent_chats:${uid}`, next);
          return next;
        });
        setConvMap((prev) => {
          const existing = prev[activeConvId];
          if (!existing) return prev;
          return {
            ...prev,
            [activeConvId]: {
              ...existing,
              lastMessageText: DELETED_PREVIEW_TEXT,
              lastMessageSenderId: uid,
              lastMessageType: 'text',
            },
          };
        });
      }
      notify('Message deleted for everyone');
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `conversations/${activeConvId}/messages/${msg.messageId}`);
    }
  };

  const handleHideMessageForMe = async (msg: Message) => {
    if (!activeConvId || !uid) return;
    setActiveMsgMenu(null);
    const hiddenSet = new Set(activeChat?.hiddenMessageIds || []);
    const remaining = messages.filter((m) => m.messageId !== msg.messageId && !hiddenSet.has(m.messageId));
    const lastBeforeHide = messages.filter((m) => !hiddenSet.has(m.messageId)).slice(-1)[0];
    const wasLastVisible = !lastBeforeHide || lastBeforeHide.messageId === msg.messageId;
    const prevMsg = remaining[remaining.length - 1] || null;
    const nextPreviewText = prevMsg ? getMessagePreviewSnippet(prevMsg) : '';
    const nextPreviewSender = prevMsg ? prevMsg.senderId : '';
    const nextPreviewType = prevMsg ? prevMsg.messageType : 'text';

    try {
      const updatePayload: Record<string, unknown> = {
        hiddenMessageIds: arrayUnion(msg.messageId),
        updatedAt: serverTimestamp(),
      };
      if (wasLastVisible) {
        updatePayload.lastMessageText = nextPreviewText;
        if (nextPreviewSender) updatePayload.lastMessageSenderId = nextPreviewSender;
        updatePayload.lastMessageType = nextPreviewType;
      }
      await updateDoc(doc(db, 'users', uid, 'chats', activeConvId), updatePayload);
      if (wasLastVisible) {
        setChats((prev) => {
          const next = prev.map((c) =>
            c.conversationId === activeConvId
              ? {
                  ...c,
                  lastMessageText: nextPreviewText,
                  ...(nextPreviewSender ? { lastMessageSenderId: nextPreviewSender } : {}),
                  lastMessageType: nextPreviewType,
                }
              : c,
          );
          setCached(`recent_chats:${uid}`, next);
          return next;
        });
      }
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

  const handleSetDisappearing = (convId: string, duration: DisappearingDuration) => {
    setDisappearingMap((prev) => {
      const next = { ...prev, [convId]: duration };
      try {
        localStorage.setItem('haxchat_disappearing_map_v1', JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    notify(
      duration === 'off'
        ? 'Disappearing messages turned off for this chat.'
        : `Disappearing messages set to ${duration}.`,
    );
  };

  const toggleChatFlagFor = async (target: UserChatMeta, flag: 'pinned' | 'archived' | 'muted') => {
    if (!uid) return;
    setShowChatMenu(false);
    try {
      await updateDoc(doc(db, 'users', uid, 'chats', target.conversationId), {
        [flag]: !target[flag],
        updatedAt: serverTimestamp(),
      });
      notify(`Conversation ${!target[flag] ? flag : `un${flag}`}`);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${uid}/chats/${target.conversationId}`);
    }
  };

  const toggleChatFlag = async (flag: 'pinned' | 'archived' | 'muted') => {
    if (!activeChat) return;
    await toggleChatFlagFor(activeChat, flag);
  };

  const toggleBlockFor = async (target: UserChatMeta) => {
    if (!uid) return;
    setShowChatMenu(false);
    const ref = doc(db, 'users', uid, 'blocks', target.peerUid);
    const currentlyBlocked =
      blockedUidSet.has(target.peerUid) || (activeChat?.peerUid === target.peerUid && isBlocked);
    try {
      if (currentlyBlocked) {
        await deleteDoc(ref);
        if (activeChat?.peerUid === target.peerUid) setShowUnblockedBanner(true);
        notify(`Unblocked @${target.peerUsername}`);
      } else {
        if (activeChat?.peerUid === target.peerUid) setShowUnblockedBanner(false);
        await setDoc(ref, {
          blockerUid: uid,
          blockedUid: target.peerUid,
          blockedUsername: target.peerUsername,
          createdAt: serverTimestamp(),
        });
        notify(`Blocked @${target.peerUsername}`);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${uid}/blocks/${target.peerUid}`);
    }
  };

  const toggleBlock = async () => {
    if (!activeChat) return;
    await toggleBlockFor(activeChat);
  };

  const openWallpaperForChat = (target: UserChatMeta) => {
    setWallpaperTargetChat(target);
    setWallpaper(getChatWallpaper(target.conversationId));
    setHasPerChatWp(hasCustomChatWallpaper(target.conversationId));
    setShowWallpaperModal(true);
  };

  const submitReport = async (e: FormEvent) => {
    e.preventDefault();
    const target = reportTargetChat || activeChat;
    if (!target || !uid) return;
    const reportId = generateSafeId('rep');
    try {
      await setDoc(doc(db, 'reports', reportId), {
        reportId,
        reporterUid: uid,
        targetType: 'user',
        targetId: target.peerUid,
        reason: reportReason.slice(0, 80),
        details: reportDetails.trim().slice(0, 1000),
        status: 'open',
        createdAt: serverTimestamp(),
      });
      setShowReportModal(false);
      setReportTargetChat(null);
      setReportDetails('');
      notify('Report submitted confidentially.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `reports/${reportId}`);
    }
  };

  // Close vault view automatically whenever vault re-locks or no locked chats remain
  useEffect(() => {
    if (!vaultUnlocked || lockedChatIds.length === 0) {
      setShowLockedVault(false);
    }
  }, [vaultUnlocked, lockedChatIds.length]);

  const lockedChats = useMemo(
    () => chats.filter((c) => lockedChatIds.includes(c.conversationId)),
    [chats, lockedChatIds],
  );
  const lockedUnreadCount = useMemo(
    () => lockedChats.reduce((sum, c) => sum + (c.unreadCount || 0), 0),
    [lockedChats],
  );

  const pendingRequestsCount = useMemo(() => {
    return chats.filter((c) => {
      if (c.archived || lockedChatIds.includes(c.conversationId)) return false;
      const conv = convMap[c.conversationId];
      return conv?.requestStatus === 'pending' && Boolean(conv.requestInitiatorUid) && conv.requestInitiatorUid !== uid;
    }).length;
  }, [chats, convMap, lockedChatIds, uid]);

  const visibleChats = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (showLockedVault && vaultUnlocked) {
      return lockedChats.filter((c) => {
        if (!q) return true;
        return (
          resolveName(c.peerUid, c.peerDisplayName).toLowerCase().includes(q) ||
          c.peerDisplayName.toLowerCase().includes(q) ||
          c.peerUsername.toLowerCase().includes(q) ||
          (c.lastMessageText || '').toLowerCase().includes(q)
        );
      });
    }
    return chats.filter((c) => {
      if (lockedChatIds.includes(c.conversationId)) return false;
      const conv = convMap[c.conversationId];
      const isIncomingPending =
        conv?.requestStatus === 'pending' &&
        Boolean(conv.requestInitiatorUid) &&
        conv.requestInitiatorUid !== uid;
      const isContactChat = !c.archived && !isIncomingPending && conv?.requestStatus !== 'declined';
      if (filterMode === 'archived' && !c.archived) return false;
      if (filterMode === 'all' && c.archived) return false;
      if (filterMode === 'contacts' && !isContactChat) return false;
      if (filterMode === 'requests' && (c.archived || !isIncomingPending)) return false;
      if (filterMode === 'unread' && (c.archived || c.unreadCount <= 0)) return false;
      if (!q) return true;
      return (
        resolveName(c.peerUid, c.peerDisplayName).toLowerCase().includes(q) ||
        c.peerDisplayName.toLowerCase().includes(q) ||
        c.peerUsername.toLowerCase().includes(q) ||
        (c.lastMessageText || '').toLowerCase().includes(q)
      );
    });
  }, [chats, convMap, lockedChats, lockedChatIds, showLockedVault, vaultUnlocked, filterMode, searchText, aliases, uid]);

  const activeChatIsLocked = Boolean(activeConvId && isChatLocked(activeConvId));
  const activeChatNeedsUnlock = Boolean(activeConvId && activeChatIsLocked && !isChatUnlockedInSession(activeConvId));

  const clearedAtMs = toMillisSafe(activeChat?.clearedAt);
  const visibleMessages = useMemo(() => {
    const hiddenSet = new Set(activeChat?.hiddenMessageIds || []);
    return messages.filter((m) => {
      if (hiddenSet.has(m.messageId)) return false;
      const msgMs = toMillisSafe(m.createdAt);
      if (clearedAtMs > 0 && msgMs > 0 && msgMs <= clearedAtMs) return false;
      return true;
    });
  }, [messages, activeChat?.hiddenMessageIds, clearedAtMs]);

  // Retroactively scrub stale lastMessageText if the latest visible message is already deleted
  useEffect(() => {
    if (loadingMessages || !uid || !activeConvId || !activeChat || visibleMessages.length === 0) return;
    const latestVisible = visibleMessages[visibleMessages.length - 1];
    if (!latestVisible.deleted) return;
    if (isDeletedPreview(activeChat.lastMessageText)) return;

    const reconKey = `${activeConvId}:${latestVisible.messageId}:${activeChat.lastMessageText || ''}`;
    if (reconciledDeletedRef.current.has(reconKey)) return;
    reconciledDeletedRef.current.add(reconKey);

    setChats((prev) => {
      const next = prev.map((c) =>
        c.conversationId === activeConvId
          ? { ...c, lastMessageText: DELETED_PREVIEW_TEXT, lastMessageType: 'text' as const }
          : c,
      );
      setCached(`recent_chats:${uid}`, next);
      return next;
    });

    void updateDoc(doc(db, 'users', uid, 'chats', activeConvId), {
      lastMessageText: DELETED_PREVIEW_TEXT,
      lastMessageType: 'text',
      updatedAt: serverTimestamp(),
    }).catch(() => {});

    if (activeConv && !isDeletedPreview(activeConv.lastMessageText)) {
      void updateDoc(doc(db, 'conversations', activeConvId), {
        lastMessageText: DELETED_PREVIEW_TEXT,
        lastMessageType: 'text',
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    }
  }, [loadingMessages, uid, activeConvId, activeChat, activeConv, visibleMessages]);

  const peerReadMs = toMillisSafe(peerState?.lastReadAt);
  const peerDeliveredMs = toMillisSafe(peerState?.lastDeliveredAt);

  const getMessageStatus = (m: Message): MessageDeliveryStatus => {
    const isOffline = typeof navigator !== 'undefined' && !navigator.onLine;
    if (pendingWriteIds.has(m.messageId) || !m.createdAt || isOffline) return 'offline';
    const createdMs = toMillisSafe(m.createdAt);
    if (!createdMs) return 'sent';
    if (peerReadMs >= createdMs) return 'seen';
    if (peerDeliveredMs >= createdMs || peerProfile?.isOnline) return 'delivered';
    return 'sent';
  };

  const showSupportRow = useMemo(() => {
    if (showLockedVault && vaultUnlocked) return false;
    if (filterMode === 'archived' || filterMode === 'contacts' || filterMode === 'requests') return false;
    const unread = supportThread?.userUnreadCount || 0;
    if (filterMode === 'unread' && unread <= 0) return false;
    const q = searchText.trim().toLowerCase();
    if (!q) return true;
    return (
      'haxchat support'.includes(q) ||
      'help'.includes(q) ||
      'hackifypro'.includes(q) ||
      (supportThread?.lastMessageText || '').toLowerCase().includes(q)
    );
  }, [showLockedVault, vaultUnlocked, filterMode, searchText, supportThread]);

  const stopLiveLocation = async (targetMsgId?: string) => {
    if (liveLocWatchRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
      navigator.geolocation.clearWatch(liveLocWatchRef.current);
      liveLocWatchRef.current = null;
    }
    const meta = liveLocMetaRef.current;
    const msgId = targetMsgId || meta?.msgId;
    const convId = activeConvId || meta?.convId;
    liveLocMetaRef.current = null;
    if (!convId || !msgId) return;
    const msg = messages.find((m) => m.messageId === msgId);
    const parsed = msg ? parseLocationText(msg.text) : null;
    if (!parsed) return;
    try {
      await updateDoc(doc(db, 'conversations', convId, 'messages', msgId), {
        text: buildLocationText({
          lat: parsed.lat,
          lng: parsed.lng,
          acc: parsed.acc,
          live: false,
          ts: Date.now(),
          label: 'Live Location Ended',
        }),
        edited: true,
        updatedAt: serverTimestamp(),
      });
      notify('Live location sharing stopped.');
    } catch {
      // ignore
    }
  };

  const handleShareLocation = (mode: 'current' | 'live15' | 'live60') => {
    if (!activeConvId || !activeChat || !uid || !profile) return;
    if (composerLocked) {
      setLocError('You cannot send a location in this chat right now.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setLocError('Location sharing is not supported in this browser.');
      return;
    }
    setLocBusy(true);
    setLocError(null);

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude, accuracy } = pos.coords;
        const isLive = mode !== 'current';
        const durationMs = mode === 'live60' ? 60 * 60_000 : mode === 'live15' ? 15 * 60_000 : 0;
        const until = isLive ? Date.now() + durationMs : undefined;
        const msgId = generateSafeId('loc');
        const text = buildLocationText({
          lat: latitude,
          lng: longitude,
          acc: accuracy,
          live: isLive,
          until,
          ts: Date.now(),
          label: isLive ? 'Live Location' : 'Current Location',
        });
        const preview = isLive ? '📍 Sharing live location' : '📍 Shared location';

        try {
          const batch = writeBatch(db);
          batch.set(doc(db, 'conversations', activeConvId, 'messages', msgId), {
            messageId: msgId,
            conversationId: activeConvId,
            senderId: uid,
            messageType: 'text',
            text,
            replyTo: null,
            attachment: null,
            reactions: {},
            forwarded: false,
            edited: false,
            deleted: false,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'conversations', activeConvId), {
            lastMessageText: preview,
            lastMessageSenderId: uid,
            lastMessageType: 'text',
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'users', uid, 'chats', activeConvId), {
            lastMessageText: preview,
            lastMessageSenderId: uid,
            lastMessageType: 'text',
            unreadCount: 0,
            updatedAt: serverTimestamp(),
          });
          batch.update(doc(db, 'users', activeChat.peerUid, 'chats', activeConvId), {
            lastMessageText: preview,
            lastMessageSenderId: uid,
            lastMessageType: 'text',
            unreadCount: increment(1),
            updatedAt: serverTimestamp(),
          });
          await batch.commit();
          setShowLocationModal(false);
          notify(isLive ? 'Live location started!' : 'Location sent!');

          if (isLive && until) {
            if (liveLocWatchRef.current !== null) {
              navigator.geolocation.clearWatch(liveLocWatchRef.current);
            }
            liveLocMetaRef.current = { convId: activeConvId, msgId, until };
            let lastPushAt = Date.now();
            liveLocWatchRef.current = navigator.geolocation.watchPosition(
              (updatePos) => {
                const now = Date.now();
                if (now > until) {
                  void stopLiveLocation(msgId);
                  return;
                }
                if (now - lastPushAt < 10_000) return;
                lastPushAt = now;
                void updateDoc(doc(db, 'conversations', activeConvId, 'messages', msgId), {
                  text: buildLocationText({
                    lat: updatePos.coords.latitude,
                    lng: updatePos.coords.longitude,
                    acc: updatePos.coords.accuracy,
                    live: true,
                    until,
                    ts: now,
                  }),
                  edited: true,
                  updatedAt: serverTimestamp(),
                }).catch(() => {});
              },
              () => {},
              { enableHighAccuracy: true, maximumAge: 5000, timeout: 15000 },
            );
          }
        } catch (err) {
          setLocError(err instanceof Error ? err.message : 'Unable to send location.');
        } finally {
          setLocBusy(false);
        }
      },
      (geoErr) => {
        setLocBusy(false);
        setLocError(
          geoErr.code === 1
            ? 'Location permission denied. Allow location access in browser settings and retry.'
            : 'Could not read your GPS position. Ensure location services are enabled.',
        );
      },
      { enableHighAccuracy: true, timeout: 12000 },
    );
  };

  const handleSendQuickGif = async (card: QuickGifCard) => {
    if (!activeConvId || !activeChat || !uid || composerLocked) return;
    const msgId = generateSafeId('msg');
    const preview = `GIF: ${card.label}`;
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', activeConvId, 'messages', msgId), {
        messageId: msgId,
        conversationId: activeConvId,
        senderId: uid,
        messageType: 'text',
        text: buildQuickGifText(card),
        replyTo: null,
        attachment: null,
        reactions: {},
        forwarded: false,
        edited: false,
        deleted: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'conversations', activeConvId), {
        lastMessageText: preview,
        lastMessageSenderId: uid,
        lastMessageType: 'text',
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', uid, 'chats', activeConvId), {
        lastMessageText: preview,
        lastMessageSenderId: uid,
        lastMessageType: 'text',
        unreadCount: 0,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'users', activeChat.peerUid, 'chats', activeConvId), {
        lastMessageText: preview,
        lastMessageSenderId: uid,
        lastMessageType: 'text',
        unreadCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      if (user && activeChat.peerUid) {
        void triggerWebPushNotification(user, {
          recipientUids: [activeChat.peerUid],
          title: profile?.displayName || (profile?.username ? `@${profile.username}` : 'HAXCHAT'),
          body: preview,
          url: `/app/chats/${activeConvId}`,
          tag: `chat_${activeConvId}`,
          kind: 'message',
          conversationId: activeConvId,
        });
      }
    } catch {
      notify('Could not send sticker right now.');
    }
  };

  const handleWallpaperUpload = (file: File | undefined) => {
    if (!file) return;
    const targetConvId = wallpaperTargetChat?.conversationId || activeConvId || undefined;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 900;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const next: ChatWallpaperSetting = {
          presetId: 'custom',
          customDataUrl: canvas.toDataURL('image/jpeg', 0.65),
        };
        const saved = setChatWallpaper(next, targetConvId);
        if (saved) {
          if (!targetConvId || targetConvId === activeConvId) {
            setWallpaper(next);
            if (targetConvId) setHasPerChatWp(true);
          } else {
            setWallpaper(next);
            setHasPerChatWp(true);
          }
          notify('Wallpaper updated for this chat!');
        } else {
          notify('Storage is full — try a smaller photo or a preset wallpaper.');
        }
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  // Merge visible messages + live peer call records chronologically (deduped by callId)
  type TimelineItem =
    | { kind: 'message'; id: string; sortMs: number; message: Message }
    | { kind: 'call'; id: string; sortMs: number; callLog: CallLogMeta };

  const timelineItems = useMemo<TimelineItem[]>(() => {
    const loggedCallIds = new Set<string>();
    const items: TimelineItem[] = [];

    visibleMessages.forEach((m) => {
      const parsedCall = m.messageType === 'system' ? parseCallLogText(m.text) : null;
      if (parsedCall) {
        loggedCallIds.add(parsedCall.callId);
        items.push({
          kind: 'call',
          id: `call_msg_${m.messageId}`,
          sortMs: parsedCall.startedAtMs || toMillisSafe(m.createdAt) || Date.now(),
          callLog: parsedCall,
        });
      } else {
        items.push({
          kind: 'message',
          id: m.messageId,
          sortMs: toMillisSafe(m.createdAt) || Date.now(),
          message: m,
        });
      }
    });

    peerCalls.forEach((c) => {
      if (loggedCallIds.has(c.callId)) return;
      const startedAtMs = c.createdAt?.toMillis?.() ?? 0;
      if (clearedAtMs > 0 && startedAtMs > 0 && startedAtMs <= clearedAtMs) return;
      items.push({
        kind: 'call',
        id: `call_doc_${c.callId}`,
        sortMs: startedAtMs || Date.now(),
        callLog: {
          kind: 'call_log',
          callId: c.callId,
          callType: c.callType,
          status: c.status,
          callerUid: c.callerUid,
          calleeUid: c.calleeUid,
          startedAtMs,
          endedAtMs: c.endedAt?.toMillis?.(),
          durationSeconds: c.durationSeconds || 0,
        },
      });
    });

    return items.sort((a, b) => a.sortMs - b.sortMs);
  }, [visibleMessages, peerCalls, clearedAtMs]);

  const wallpaperLayers = useMemo(() => getWallpaperLayerStyles(wallpaper), [wallpaper]);

  return (
    <div className="flex h-full w-full overflow-hidden">
      {/* Left Conversation List Panel */}
      <section
        aria-label="Conversations"
        className={`${
          activeConvId ? 'hidden md:flex' : 'flex'
        } h-full w-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface)] md:w-80 lg:w-96`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3.5">
          <h1 className="font-display text-xl font-bold tracking-tight">Chats</h1>
          <div className="relative flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowNewMenu((v) => !v)}
              aria-label="New chat, group, or community"
              aria-expanded={showNewMenu}
              className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
            >
              <Plus className={`h-5 w-5 transition-transform ${showNewMenu ? 'rotate-45' : ''}`} aria-hidden="true" />
            </button>
            {showNewMenu && (
              <div
                role="menu"
                className="absolute right-0 top-12 z-40 w-48 overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-2xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowNewMenu(false);
                    setShowNewChat(true);
                    setNewChatError(null);
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
                >
                  <MessageSquarePlus className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  New Chat
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowNewMenu(false);
                    navigate('/app/groups/create');
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
                >
                  <Users className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  New Group
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setShowNewMenu(false);
                    navigate('/app/communities/create');
                  }}
                  className="flex min-h-[42px] w-full items-center gap-2.5 rounded-xl px-3 text-left text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
                >
                  <Megaphone className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  New Community
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2.5 border-b border-[var(--border-subtle)] p-3">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" aria-hidden="true" />
            <input
              type="search"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
              placeholder={showLockedVault && vaultUnlocked ? 'Search locked chats…' : 'Filter conversations…'}
              aria-label="Filter conversations"
              className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          {showLockedVault && vaultUnlocked ? (
            <div className="flex items-center justify-between gap-2 rounded-lg bg-[var(--accent)]/12 px-2.5 py-2">
              <button
                type="button"
                onClick={() => setShowLockedVault(false)}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-[var(--text)] hover:text-[var(--accent)]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                Locked chats ({lockedChats.length})
              </button>
              <button
                type="button"
                onClick={() => {
                  lockVaultNow();
                  setShowLockedVault(false);
                  if (activeConvId && isChatLocked(activeConvId)) navigate('/app/chats');
                  notify('Locked chats hidden again.');
                }}
                className="inline-flex items-center gap-1 rounded-md bg-[var(--surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--surface-2)]"
              >
                <Lock className="h-3 w-3" />
                Lock now
              </button>
            </div>
          ) : (
            <div className="flex gap-1 overflow-x-auto rounded-lg bg-[var(--surface-2)] p-1">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'contacts', label: 'Contacts' },
                  { id: 'requests', label: pendingRequestsCount > 0 ? `Requests (${pendingRequestsCount})` : 'Requests' },
                  { id: 'unread', label: 'Unread' },
                  { id: 'archived', label: 'Archived' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setFilterMode(tab.id)}
                  className={`shrink-0 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                    filterMode === tab.id
                      ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                      : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto">
          {!showLockedVault && lockedChats.length > 0 && (
            <button
              type="button"
              onClick={() => {
                if (vaultUnlocked) {
                  setShowLockedVault(true);
                } else {
                  openVerifyModal({
                    title: 'Locked chats',
                    subtitle: 'Enter your passcode to view your locked chats.',
                    confirmLabel: 'Unlock',
                    onSuccess: () => {
                      markVaultUnlocked();
                      setShowLockedVault(true);
                    },
                  });
                }
              }}
              className="flex w-full items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)]/60 px-4 py-3 text-left transition hover:bg-[var(--surface-2)]/70"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[var(--accent)]/12 text-[var(--accent)]">
                  {vaultUnlocked ? <Unlock className="h-4 w-4" /> : <Lock className="h-4 w-4" />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-semibold text-[var(--text)]">
                    Locked chats
                  </span>
                  <span className="block text-[11px] text-[var(--text-muted)]">
                    {lockedChats.length} {lockedChats.length === 1 ? 'chat' : 'chats'}
                    {vaultUnlocked ? ' · Unlocked' : ' · Tap to unlock'}
                  </span>
                </span>
              </span>
              {lockedUnreadCount > 0 && (
                <span className="font-mono-tabular inline-flex min-w-[20px] items-center justify-center rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-fg)]">
                  {lockedUnreadCount}
                </span>
              )}
            </button>
          )}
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
          ) : visibleChats.length === 0 && !showSupportRow ? (
            <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
              <UserPlus className="h-9 w-9 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-3 font-display text-base font-semibold">
                {filterMode === 'archived'
                  ? 'No archived chats'
                  : filterMode === 'unread'
                    ? 'All caught up'
                    : filterMode === 'requests'
                      ? 'No message requests'
                      : filterMode === 'contacts'
                        ? 'No contact chats yet'
                        : 'Your conversations start here.'}
              </p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                {filterMode === 'archived'
                  ? 'Archived threads will appear here.'
                  : filterMode === 'unread'
                    ? 'No unread messages right now.'
                    : filterMode === 'requests'
                      ? 'New message requests from people outside your contacts appear here.'
                      : filterMode === 'contacts'
                        ? 'Accepted chats with your contacts will appear here separately.'
                        : 'Search a friend by @username to start a real-time conversation.'}
              </p>
              {(filterMode === 'all' || filterMode === 'contacts') && (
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
              {showSupportRow && (
                <li className="border-b border-[var(--border-subtle)]">
                  <button
                    type="button"
                    onClick={() => navigate('/app/help')}
                    className="flex w-full items-center gap-3 px-4 py-3 text-left transition hover:bg-[var(--surface-2)]/60"
                  >
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-[var(--accent)]/35 bg-[var(--accent)]/12 text-[var(--accent)]">
                      <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-1.5">
                          <span className="truncate text-sm font-semibold text-[var(--text)]">
                            HAXCHAT Support
                          </span>
                          <span className="shrink-0 rounded-md bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                            Help
                          </span>
                        </span>
                        {supportThread?.updatedAt && (
                          <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                            {formatRelativeTime(toMillisSafe(supportThread.updatedAt))}
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center justify-between gap-2">
                        <p className="truncate text-xs text-[var(--text-muted)]">
                          {supportThread?.lastMessageText
                            ? `${
                                supportThread.lastSenderRole === 'ai'
                                  ? 'Charlie: '
                                  : supportThread.lastSenderRole === 'admin'
                                    ? 'Support: '
                                    : supportThread.lastSenderRole === 'user'
                                      ? 'You: '
                                      : ''
                              }${supportThread.lastMessageText}`
                            : 'Welcome to HAXCHAT! Tap here for Help & Support.'}
                        </p>
                        <span className="flex shrink-0 items-center gap-1.5">
                          <Pin className="h-3 w-3 text-[var(--text-muted)]" aria-label="Pinned" />
                          {(supportThread?.userUnreadCount || 0) > 0 && (
                            <span className="font-mono-tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-fg)]">
                              {supportThread?.userUnreadCount}
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  </button>
                </li>
              )}
              {visibleChats.map((c) => {
                const isSelected = c.conversationId === activeConvId;
                const rowReqState = getRowRequestState(c.conversationId);
                const isRowRecipientPending = rowReqState === 'pending_incoming';
                const isRowDeclined = rowReqState === 'declined';
                const isRowLocked = lockedChatIds.includes(c.conversationId);
                const hideLockedPreview = isRowLocked && !isChatUnlockedInSession(c.conversationId);
                const isRowBusy = rowRequestBusyId === c.conversationId;
                const displayName = resolveName(c.peerUid, c.peerDisplayName);
                return (
                  <li
                    key={c.conversationId}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      clearLongPress();
                      setRowActionChat(c);
                    }}
                    className={`border-b border-[var(--border-subtle)] transition select-none ${
                      isSelected ? 'bg-[var(--surface-2)]' : 'hover:bg-[var(--surface-2)]/60'
                    }`}
                  >
                    <div
                      onPointerDown={(e) => {
                        if (e.pointerType === 'mouse' && e.button !== 0) return;
                        handleRowPointerDown(c, e.clientX, e.clientY);
                      }}
                      onPointerMove={(e) => handleRowPointerMove(e.clientX, e.clientY)}
                      onPointerUp={clearLongPress}
                      onPointerCancel={clearLongPress}
                      onPointerLeave={clearLongPress}
                      className="flex w-full items-center gap-2.5 px-3 py-2.5 sm:px-4"
                    >
                      {(() => {
                        const peerStory = activeStoryByUid.get(c.peerUid);
                        return (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              clearLongPress();
                              if (peerStory) {
                                navigate(`/app/updates/${peerStory.storyId}`);
                              } else {
                                setRowProfileChat(c);
                              }
                            }}
                            aria-label={peerStory ? `View ${displayName}'s update` : `View ${displayName}'s profile`}
                            title={peerStory ? `View ${displayName}'s update` : `View ${displayName}'s profile`}
                            className="shrink-0 rounded-full ring-2 ring-transparent transition hover:scale-105 hover:ring-[var(--accent)]/60 focus-visible:outline-none focus-visible:ring-[var(--accent)]"
                          >
                            <Avatar name={displayName} photoURL={c.peerPhotoURL} size="md" hasStory={Boolean(peerStory)} />
                          </button>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => {
                          if (longPressFiredRef.current) {
                            longPressFiredRef.current = false;
                            return;
                          }
                          navigate(`/app/chats/${c.conversationId}`);
                        }}
                        className="min-w-0 flex-1 py-0.5 text-left"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-1.5">
                            <span className="truncate text-sm font-semibold text-[var(--text)]">
                              {displayName}
                            </span>
                            {isRowRecipientPending && (
                              <span className="shrink-0 rounded-md bg-[var(--accent)]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                                Request
                              </span>
                            )}
                            {isRowDeclined && (
                              <span className="shrink-0 rounded-md bg-[var(--danger-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--danger)]">
                                Declined
                              </span>
                            )}
                          </span>
                          <span className="font-mono-tabular shrink-0 text-[11px] text-[var(--text-muted)]">
                            {formatRelativeTime(toMillisSafe(c.updatedAt))}
                          </span>
                        </div>
                        <div className="mt-0.5 flex items-center justify-between gap-2">
                          {hideLockedPreview ? (
                            <p className="truncate text-xs text-[var(--text-muted)]">Locked chat</p>
                          ) : (() => {
                            const convRow = convMap[c.conversationId];
                            const showDeleted =
                              isDeletedPreview(c.lastMessageText) ||
                              (isDeletedPreview(convRow?.lastMessageText) &&
                                (!c.lastMessageText || c.lastMessageSenderId === convRow?.lastMessageSenderId) &&
                                toMillisSafe(convRow?.updatedAt) >= toMillisSafe(c.updatedAt) - 10_000);
                            return showDeleted ? (
                              <p className="flex min-w-0 items-center gap-1 truncate text-xs italic text-[#8899A6]">
                                <Ban className="h-3.5 w-3.5 shrink-0 text-[#8899A6]" aria-hidden="true" />
                                <span className="truncate">This message was deleted</span>
                              </p>
                            ) : (
                              <p className="truncate text-xs text-[var(--text-muted)]">
                                {c.lastMessageText || `@${c.peerUsername}`}
                              </p>
                            );
                          })()}
                          <span className="flex shrink-0 items-center gap-1.5">
                            {isRowLocked && (
                              <Lock className="h-3 w-3 text-[var(--accent)]" aria-label="Locked" />
                            )}
                            {c.pinned && <Pin className="h-3 w-3 text-[var(--text-muted)]" aria-label="Pinned" />}
                            {c.muted && <VolumeX className="h-3 w-3 text-[var(--text-muted)]" aria-label="Muted" />}
                            {c.unreadCount > 0 && !hideLockedPreview && (
                              <span className="font-mono-tabular inline-flex min-w-[18px] items-center justify-center rounded-full bg-[var(--accent)] px-1.5 py-0.5 text-[10px] font-bold text-[var(--accent-fg)]">
                                {c.unreadCount}
                              </span>
                            )}
                          </span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          clearLongPress();
                          setRowActionChat(c);
                        }}
                        aria-label={`More options for ${displayName}`}
                        title="Chat options"
                        className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] transition hover:bg-[var(--surface)] hover:text-[var(--text)]"
                      >
                        <MoreVertical className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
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
        ) : activeChatNeedsUnlock ? (
          <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
            <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent)]/12 text-[var(--accent)]">
              <Lock className="h-8 w-8" aria-hidden="true" />
            </span>
            <h2 className="mt-4 font-display text-xl font-bold">This chat is locked</h2>
            <p className="mt-1.5 max-w-sm text-sm text-[var(--text-muted)]">
              Enter your passcode to read messages and reply in this chat.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() =>
                  openVerifyModal({
                    title: 'Unlock chat',
                    subtitle: 'Enter your passcode to open this conversation.',
                    confirmLabel: 'Open Chat',
                    onSuccess: () => markChatUnlocked(activeConvId),
                  })
                }
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                <Unlock className="h-4 w-4" />
                Unlock Chat
              </button>
              <button
                type="button"
                onClick={() => setShowPeerProfile(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-semibold hover:bg-[var(--surface-2)]"
              >
                <User className="h-4 w-4" aria-hidden="true" />
                View Profile
              </button>
              <button
                type="button"
                onClick={() => navigate('/app/chats')}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-semibold hover:bg-[var(--surface-2)]"
              >
                Back to Chats
              </button>
            </div>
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
                {(() => {
                  const headerStory = activeStoryByUid.get(activeChat.peerUid);
                  const peerShownName = resolveName(activeChat.peerUid, peerProfile?.displayName || activeChat.peerDisplayName);
                  return (
                    <div className="flex min-w-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          if (headerStory) {
                            navigate(`/app/updates/${headerStory.storyId}`);
                          } else {
                            setShowPeerProfile(true);
                          }
                        }}
                        aria-label={headerStory ? `View ${peerShownName}'s update` : `View ${peerShownName}'s profile`}
                        title={headerStory ? `View ${peerShownName}'s update` : `View ${peerShownName}'s profile`}
                        className="shrink-0 rounded-full transition hover:scale-105"
                      >
                        <Avatar
                          name={peerShownName}
                          photoURL={peerProfile?.photoURL || activeChat.peerPhotoURL}
                          size="sm"
                          hasStory={Boolean(headerStory)}
                          online={Boolean(peerProfile?.isOnline && peerProfile?.privacySettings?.onlineVisibility !== 'nobody')}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowPeerProfile(true)}
                        className="min-w-0 rounded-xl px-1 py-1 text-left transition hover:bg-[var(--surface-2)]"
                        aria-label={`View ${peerShownName}'s profile`}
                      >
                        <p className="truncate text-sm font-semibold text-[var(--text)]">
                          {peerShownName}
                        </p>
                        <p className="truncate text-xs text-[var(--text-muted)]">
                          {peerState?.isTyping
                            ? 'Typing…'
                            : peerProfile?.isOnline && peerProfile?.privacySettings?.onlineVisibility !== 'nobody'
                              ? 'Online'
                              : `@${activeChat.peerUsername}`}
                        </p>
                      </button>
                    </div>
                  );
                })()}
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
                    <div className="absolute right-0 top-12 z-30 w-52 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-1.5 shadow-lg">
                      <button type="button" onClick={() => { setShowChatMenu(false); setShowPeerProfile(true); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-[var(--surface-2)]">
                        <User className="h-3.5 w-3.5" /> View profile
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowChatMenu(false);
                          setRenameDraft(aliases[activeChat.peerUid] || peerProfile?.displayName || activeChat.peerDisplayName);
                          setShowRenameModal(true);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-[var(--surface-2)]"
                      >
                        <Edit3 className="h-3.5 w-3.5" /> Rename contact
                      </button>
                      <button type="button" onClick={() => { setShowChatMenu(false); setShowWallpaperModal(true); }} className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium hover:bg-[var(--surface-2)]">
                        <Palette className="h-3.5 w-3.5" /> Chat wallpaper
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowChatMenu(false);
                          if (!activeConvId) return;
                          const label = resolveName(
                            activeChat.peerUid,
                            peerProfile?.displayName || activeChat.peerDisplayName,
                          );
                          if (activeChatIsLocked) {
                            openVerifyModal({
                              title: 'Unlock chat',
                              subtitle: `Remove lock from ${label} and move it back to Chats.`,
                              confirmLabel: 'Unlock Chat',
                              onSuccess: () => {
                                removeLockedChat(activeConvId);
                                notify('Chat unlocked and moved back to Chats.');
                              },
                            });
                          } else if (!hasPasscode) {
                            openSetupModal({
                              purpose: 'chat_lock',
                              chatIdToLock: activeConvId,
                              chatName: label,
                              onSuccess: () => {
                                navigate('/app/chats');
                                notify('Chat locked! Open "Locked chats" to view it.');
                              },
                            });
                          } else {
                            addLockedChat(activeConvId);
                            navigate('/app/chats');
                            notify('Chat locked! Open "Locked chats" to view it.');
                          }
                        }}
                        className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent)]/10"
                      >
                        {activeChatIsLocked ? <Unlock className="h-3.5 w-3.5" /> : <Lock className="h-3.5 w-3.5" />}
                        {activeChatIsLocked ? 'Unlock chat' : 'Lock chat'}
                      </button>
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

            {/* Messages Stream (isolated adjustable Chat Wallpaper layer so text stays sharp) */}
            <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
              {wallpaperLayers.hasWallpaper && (
                <>
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0"
                    style={wallpaperLayers.layerStyle}
                  />
                  {wallpaperLayers.dimOpacity > 0 && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 bg-[#060C09]"
                      style={{ opacity: wallpaperLayers.dimOpacity }}
                    />
                  )}
                </>
              )}
              <div
                className="relative z-10 flex-1 overflow-y-auto px-4 py-4 sm:px-6"
                onClick={() => { setShowChatMenu(false); setActiveMsgMenu(null); }}
              >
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
                <div className="mx-auto mb-4 max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-center">
                  <p className="text-xs font-medium text-[var(--text-muted)]">
                    This message request was declined.
                  </p>
                  <button
                    type="button"
                    disabled={requestBusy}
                    onClick={() => void handleResendRequest()}
                    className="mt-3 inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                    Send Request Again
                  </button>
                </div>
              )}

              {loadingMessages ? (
                <p className="py-12 text-center text-sm text-[var(--text-muted)]">Loading messages…</p>
              ) : timelineItems.length === 0 ? (
                <p className="py-12 text-center text-sm text-[var(--text-muted)]">
                  {clearedAtMs > 0
                    ? 'Chat cleared. You can continue messaging without re-accepting any request.'
                    : isRequestInitiator
                      ? `Send your introductory message to @${activeChat.peerUsername}.`
                      : 'Say hello to start your conversation.'}
                </p>
              ) : (
                <div className="space-y-3">
                  {timelineItems.map((item) => {
                    if (item.kind === 'call') {
                      return (
                        <ChatCallTimelineCard
                          key={item.id}
                          log={item.callLog}
                          currentUid={uid}
                          onCallBack={(type) => handleCallNavigation(type)}
                        />
                      );
                    }
                    const m = item.message;
                    const isMine = m.senderId === uid;
                    const createdMs = toMillisSafe(m.createdAt);
                    const status = isMine ? getMessageStatus(m) : 'sent';
                    const reactions = Object.entries(m.reactions || {});
                    const locPayload = !m.deleted ? parseLocationText(m.text) : null;
                    const quickGifCard = !m.deleted ? parseQuickGifText(m.text) : null;
                    return (
                      <div key={m.messageId} className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
                        {m.deleted ? (
                          <DeletedMessageBubble timeLabel={createdMs ? formatMessageTime(createdMs) : 'now'} />
                        ) : (
                        <SwipeToReplyRow
                          onReply={() => {
                            setReplyTo({
                              messageId: m.messageId,
                              senderId: m.senderId,
                              senderName: isMine ? 'You' : activeChat.peerDisplayName,
                              snippet: m.text.slice(0, 80) || 'Attachment',
                            });
                            setActiveMsgMenu(null);
                            window.setTimeout(() => composerInputRef.current?.focus(), 40);
                          }}
                          className={isMine ? 'items-end' : 'items-start'}
                        >
                        <div className={`group relative flex max-w-[88%] items-start gap-1.5 sm:max-w-[72%] lg:max-w-[65%] ${isMine ? 'flex-row-reverse self-end' : 'flex-row self-start'}`}>
                          <div
                            className={`min-w-0 max-w-full overflow-hidden rounded-2xl px-3 py-2.5 text-sm leading-relaxed sm:px-3.5 ${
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
                                className="mb-2 block w-full max-w-[min(74vw,320px)] overflow-hidden rounded-xl bg-black/15"
                                aria-label={`View ${m.messageType === 'gif' ? 'GIF' : 'photo'}: ${m.attachment.name}`}
                              >
                                <img
                                  src={m.attachment.downloadUrl || m.attachment.dataUrl}
                                  alt={m.attachment.name}
                                  loading="lazy"
                                  className="max-h-72 w-full rounded-xl object-cover"
                                />
                              </button>
                            )}
                            {m.attachment && m.messageType === 'video' && (m.attachment.downloadUrl || m.attachment.dataUrl) && (
                              <div className="mb-2 w-full max-w-[min(74vw,320px)] overflow-hidden rounded-xl bg-black">
                                <video
                                  src={m.attachment.downloadUrl || m.attachment.dataUrl}
                                  controls
                                  preload="metadata"
                                  className="max-h-72 w-full"
                                />
                              </div>
                            )}
                            {m.attachment && (m.messageType === 'audio' || m.messageType === 'voice') && (m.attachment.downloadUrl || m.attachment.dataUrl) && (
                              <div className={`mb-1.5 rounded-xl p-2 ${isMine ? 'bg-black/25' : 'bg-[var(--surface-2)]'}`}>
                                <div className="mb-1 flex items-center justify-between gap-2 text-[11px] opacity-85">
                                  <span className="inline-flex items-center gap-1 font-medium truncate">
                                    {m.messageType === 'voice' ? <Mic className="h-3.5 w-3.5 shrink-0 text-[#39E879]" /> : <Music className="h-3.5 w-3.5 shrink-0 text-[#00C8D7]" />}
                                    <span className="truncate">{m.messageType === 'voice' ? 'Voice message' : m.attachment.name}</span>
                                  </span>
                                  {m.attachment.durationSeconds ? (
                                    <span className="shrink-0 font-mono-tabular">{formatDurationSeconds(m.attachment.durationSeconds)}</span>
                                  ) : null}
                                </div>
                                <audio src={m.attachment.downloadUrl || m.attachment.dataUrl} controls preload="metadata" className="h-9 w-full min-w-[200px] max-w-[280px]" />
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
                            {locPayload ? (
                              <LocationMessageCard
                                location={locPayload}
                                isMine={isMine}
                                onStopLive={() => void stopLiveLocation(m.messageId)}
                              />
                            ) : quickGifCard ? (
                              <div
                                className={`hax-gif-shine relative flex w-[min(62vw,210px)] flex-col items-center justify-center gap-1 overflow-hidden rounded-xl bg-gradient-to-br ${quickGifCard.gradient} px-4 py-4 text-center text-white shadow-lg`}
                              >
                                <span className="absolute right-1.5 top-1.5 rounded bg-black/30 px-1.5 py-[1px] text-[9px] font-extrabold uppercase tracking-wider text-white/95">
                                  GIF
                                </span>
                                <span className="relative flex items-center justify-center">
                                  <span className={`inline-block text-4xl leading-none drop-shadow ${getGifAnimationClass(quickGifCard.animation)}`}>
                                    {quickGifCard.emoji}
                                  </span>
                                  {quickGifCard.subEmoji && (
                                    <span className="absolute -right-4 -top-1 text-base drop-shadow">
                                      {quickGifCard.subEmoji}
                                    </span>
                                  )}
                                </span>
                                <span className="mt-1 font-display text-sm font-extrabold tracking-wide drop-shadow">
                                  {quickGifCard.label}
                                </span>
                                <span className="text-[11px] font-medium text-white/90">
                                  {quickGifCard.caption}
                                </span>
                              </div>
                            ) : (
                              m.text && (
                                <p className="whitespace-pre-wrap break-words">
                                  <LinkifiedText
                                    text={m.text}
                                    variant={isMine ? 'outgoing' : 'default'}
                                    showInviteCards
                                  />
                                </p>
                              )
                            )}
                            <div className={`mt-1 flex items-center justify-end gap-1.5 text-[10px] ${isMine ? 'text-white/65' : 'text-[var(--text-muted)]'}`}>
                              {m.edited && !locPayload && !quickGifCard && <span>edited</span>}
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
                        </SwipeToReplyRow>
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
                        className="relative flex w-36 shrink-0 flex-col gap-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-2 text-xs sm:w-44"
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
                          <img src={sf.previewUrl} alt={sf.name} className="h-20 w-full rounded-lg object-cover bg-black/10" />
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
                          <div className="space-y-0.5">
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                              <div
                                className="h-full bg-[var(--accent)] transition-all"
                                style={{ width: `${sf.progress}%` }}
                              />
                            </div>
                            <p className="text-[10px] font-medium text-[var(--accent)]">
                              Sending {sf.progress}%…
                            </p>
                          </div>
                        )}
                        {sf.status === 'error' && (
                          <div
                            title={sf.error || 'Failed to send'}
                            className="flex items-center gap-1 text-[10px] text-[var(--danger)]"
                          >
                            <RotateCcw className="h-3 w-3 shrink-0" />
                            <span className="truncate">{sf.error ? sf.error : 'Failed — Send to retry'}</span>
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
                  else if (cat === 'gif') {
                    setPickerInitialTab('gif');
                    setShowEmojiPicker(true);
                  } else if (cat === 'audio') audioInputRef.current?.click();
                  else if (cat === 'document') docInputRef.current?.click();
                }}
                onCapturePhoto={() => setCameraOpen(true)}
                onOpenGifPicker={() => {
                  setPickerInitialTab('gif');
                  setShowEmojiPicker(true);
                  setShowAttachMenu(false);
                }}
                onStartVoice={() => void startInlineVoiceRecord()}
                onShareLocation={() => {
                  setLocError(null);
                  setShowLocationModal(true);
                }}
              />

              <EmojiGifPicker
                open={showEmojiPicker}
                initialTab={pickerInitialTab}
                onClose={() => setShowEmojiPicker(false)}
                onSelectEmoji={(em) => handleDraftChange(draft + em)}
                onUploadGif={() => gifInputRef.current?.click()}
                onSendQuickGif={(card) => void handleSendQuickGif(card)}
              />

              <form onSubmit={handleSend} className="flex items-end gap-2">
                <input ref={photoInputRef} type="file" accept="image/*" multiple className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'photo'); e.target.value = ''; }} />
                <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'photo'); e.target.value = ''; }} />
                <input ref={videoInputRef} type="file" accept="video/*" multiple className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'video'); e.target.value = ''; }} />
                <input ref={gifInputRef} type="file" accept="image/gif" className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'gif'); e.target.value = ''; }} />
                <input ref={audioInputRef} type="file" accept={MEDIA_RULES.audio.accept} className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'audio'); e.target.value = ''; }} />
                <input ref={docInputRef} type="file" accept={MEDIA_RULES.document.accept} multiple className="hidden" onChange={(e) => { void handleFilesSelected(e.target.files, 'document'); e.target.value = ''; }} />

                {voiceRecording ? (
                  <>
                    <div className="flex min-h-[46px] min-w-0 flex-1 items-center gap-2.5 rounded-full border border-rose-500/40 bg-[var(--surface-2)] px-3 py-1.5">
                      <button
                        type="button"
                        onClick={cancelInlineVoiceRecord}
                        aria-label="Cancel voice recording"
                        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-rose-400 transition hover:bg-rose-500/15"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                      <span className="h-2.5 w-2.5 shrink-0 animate-pulse rounded-full bg-rose-500" aria-hidden="true" />
                      <span className="font-mono-tabular shrink-0 text-sm font-semibold text-[var(--text)]">
                        {formatDurationSeconds(voiceRecordSec)}
                      </span>
                      <span className="truncate text-xs text-[var(--text-muted)]">
                        Recording voice… tap send
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={sendInlineVoiceRecord}
                      aria-label="Send voice message"
                      className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm transition hover:bg-[var(--accent-hover)] active:scale-95"
                    >
                      <Send className="h-5 w-5" aria-hidden="true" />
                    </button>
                  </>
                ) : (
                  <>
                    <div className="flex min-h-[46px] min-w-0 flex-1 items-center gap-0.5 rounded-full border border-[var(--border)] bg-[var(--surface-2)] px-1.5 py-0.5 focus-within:border-[var(--accent)]/60">
                      <button
                        type="button"
                        onClick={() => {
                          if (showEmojiPicker) {
                            setShowEmojiPicker(false);
                          } else {
                            setPickerInitialTab('emoji');
                            setShowEmojiPicker(true);
                            setShowAttachMenu(false);
                          }
                        }}
                        aria-label="Toggle emoji picker"
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition ${
                          showEmojiPicker
                            ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                            : 'text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]'
                        }`}
                      >
                        <Smile className="h-[22px] w-[22px]" />
                      </button>

                      <input
                        ref={composerInputRef}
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
                                  : 'Message'
                        }
                        aria-label="Message input"
                        maxLength={MESSAGE_TEXT_MAX}
                        className="min-h-[40px] min-w-0 flex-1 bg-transparent px-2 text-[15px] text-[var(--text)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-50"
                      />

                      <button
                        type="button"
                        onClick={() => { setShowAttachMenu((v) => !v); setShowEmojiPicker(false); }}
                        disabled={composerLocked}
                        aria-label="Open attachment menu"
                        aria-expanded={showAttachMenu}
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition disabled:opacity-40 ${
                          showAttachMenu
                            ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                            : 'text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]'
                        }`}
                      >
                        <Paperclip className="h-5 w-5" />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowAttachMenu(false);
                          setShowEmojiPicker(false);
                          setCameraOpen(true);
                        }}
                        disabled={composerLocked}
                        aria-label="Open camera"
                        title="Camera"
                        className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[var(--text-muted)] transition hover:bg-[var(--surface)] hover:text-[var(--accent)] disabled:opacity-40"
                      >
                        <Camera className="h-5 w-5" />
                      </button>
                    </div>

                    {draft.trim() || stagedFiles.length > 0 || editingMsg ? (
                      <button
                        type="submit"
                        disabled={sending || composerLocked || (!draft.trim() && stagedFiles.length === 0)}
                        aria-label={editingMsg ? 'Save edited message' : 'Send message'}
                        className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm transition hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-40"
                      >
                        <Send className="h-5 w-5" aria-hidden="true" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={composerLocked}
                        onClick={() => void startInlineVoiceRecord()}
                        aria-label="Record voice message"
                        title="Tap to record voice message"
                        className="flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm transition hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-40"
                      >
                        <Mic className="h-5 w-5" aria-hidden="true" />
                      </button>
                    )}
                  </>
                )}
              </form>
            </div>
          </>
        )}
      </section>

      {/* New Chat Search Modal */}
      {showNewChat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-labelledby="new-chat-title" className="w-full max-w-md rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between gap-2">
              <h2 id="new-chat-title" className="font-display text-lg font-bold">Start New Chat</h2>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={syncingModalContacts}
                  onClick={() => void handleSyncContactsFromModal()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-2.5 text-xs font-semibold text-[var(--accent)] transition hover:border-[var(--accent)] disabled:opacity-50"
                >
                  <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                  {syncingModalContacts ? 'Syncing…' : 'Sync Contacts'}
                </button>
                <button type="button" onClick={() => setShowNewChat(false)} aria-label="Close modal" className="flex h-9 w-9 items-center justify-center rounded-lg hover:bg-[var(--surface-2)]">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            <form onSubmit={handleSearchUsers} className="mt-4 flex gap-2">
              <input
                type="text"
                value={handleQuery}
                onChange={(e) => setHandleQuery(e.target.value)}
                placeholder="Search @username or name…"
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
              />
              <button type="submit" disabled={searchingUsers} className="min-h-[44px] rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50">
                {searchingUsers ? '…' : 'Search'}
              </button>
            </form>
            {modalSyncNote && <p className="mt-2.5 text-xs text-[var(--accent)]">{modalSyncNote}</p>}
            {newChatError && <p className="mt-3 text-xs text-[var(--danger)]">{newChatError}</p>}

            <div className="mt-4 max-h-72 space-y-4 overflow-y-auto pr-0.5">
              {searchResults.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    Search results
                  </p>
                  <ul className="space-y-1.5">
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
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                    On HAXCHAT from your contacts{filteredDiscoveredContacts.length > 0 ? ` (${filteredDiscoveredContacts.length})` : ''}
                  </p>
                </div>
                {filteredDiscoveredContacts.length > 0 ? (
                  <ul className="space-y-1.5">
                    {filteredDiscoveredContacts.map((c) => {
                      const shownName = c.localName || c.displayName || c.username;
                      const showAltName = c.localName && c.displayName && c.localName !== c.displayName;
                      return (
                        <li key={c.uid}>
                          <button
                            type="button"
                            onClick={() =>
                              void startConversationWith({
                                uid: c.uid,
                                username: c.username,
                                displayName: c.displayName || c.username,
                                photoURL: c.photoURL,
                                searchable: true,
                                createdAt: null,
                                updatedAt: null,
                              })
                            }
                            className="flex w-full items-center gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2.5 text-left transition hover:border-[var(--accent)]"
                          >
                            <Avatar name={shownName} photoURL={c.photoURL} size="sm" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-sm font-semibold">{shownName}</p>
                              <p className="truncate text-xs text-[var(--text-muted)]">
                                @{c.username}{showAltName ? ` · ${c.displayName}` : ''}
                              </p>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : discoveredContacts.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[var(--border)] bg-[var(--bg)]/60 p-3.5 text-center">
                    <p className="text-xs text-[var(--text-muted)]">
                      {hasNativeContactsBridge()
                        ? 'Allow Contacts permission once to automatically see saved friends who are on HAXCHAT.'
                        : supportsContactPickerApi()
                          ? 'Tap Sync Contacts and press "Select All" once — friends on HAXCHAT will stay listed here.'
                          : 'Import your contacts (.vcf or bulk list) once to see friends here without searching.'}
                    </p>
                    <button
                      type="button"
                      disabled={syncingModalContacts}
                      onClick={() => void handleSyncContactsFromModal()}
                      className="mt-2.5 inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-50"
                    >
                      <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                      {syncingModalContacts
                        ? 'Syncing…'
                        : hasNativeContactsBridge() || supportsContactPickerApi()
                          ? 'Sync Contacts'
                          : 'Import Contacts'}
                    </button>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--text-muted)]">
                    No saved contacts match &ldquo;{handleQuery}&rdquo;. Press Search to look up any @username.
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Unified Share / Forward Bottom Sheet (Users, Groups, Communities) */}
      <UnifiedForwardSheet
        open={Boolean(forwardingMsg)}
        uid={uid}
        senderUsername={profile?.username || 'user'}
        senderDisplayName={profile?.displayName || profile?.username || 'HAXCHAT User'}
        message={forwardingMsg}
        chats={chats}
        resolveName={resolveName}
        onClose={() => setForwardingMsg(null)}
        onSent={(summary) => notify(summary)}
      />

      {/* Report Modal */}
      {showReportModal && (reportTargetChat || activeChat) && (() => {
        const repTarget = reportTargetChat || activeChat!;
        return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form onSubmit={submitReport} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Report @{repTarget.peerUsername}</h2>
              <button type="button" onClick={() => { setShowReportModal(false); setReportTargetChat(null); }} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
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
              <button type="button" onClick={() => { setShowReportModal(false); setReportTargetChat(null); }} className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-sm font-medium">Cancel</button>
              <button type="submit" className="min-h-[40px] rounded-xl bg-[var(--danger)] px-4 text-sm font-semibold text-white">Submit Report</button>
            </div>
          </form>
        </div>
        );
      })()}

      <VoiceRecorderModal
        open={voiceModalOpen}
        onCancel={() => setVoiceModalOpen(false)}
        onSendVoice={handleStageVoiceBlob}
      />

      <ChatCameraModal
        open={cameraOpen}
        onClose={() => setCameraOpen(false)}
        onOpenGallery={() => photoInputRef.current?.click()}
        onOpenSystemCamera={() => cameraInputRef.current?.click()}
        onSendCaptured={handleCameraCapturedSend}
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

      {/* Peer Profile Modal (active conversation — WhatsApp-style contact profile) */}
      {showPeerProfile && activeChat && (
        <UserProfileModal
          uid={activeChat.peerUid}
          currentUid={uid}
          fallbackName={peerProfile?.displayName || activeChat.peerDisplayName}
          fallbackUsername={activeChat.peerUsername}
          fallbackPhotoURL={peerProfile?.photoURL || activeChat.peerPhotoURL}
          requestState={getRowRequestState(activeChat.conversationId)}
          isLocked={activeChatIsLocked}
          isMuted={Boolean(activeChat.muted)}
          isBlocked={isBlocked || blockedUidSet.has(activeChat.peerUid)}
          disappearingTimer={disappearingMap[activeChat.conversationId] || 'off'}
          messages={visibleMessages}
          onClose={() => setShowPeerProfile(false)}
          onVoiceCall={() => handleCallNavigation('voice')}
          onVideoCall={() => handleCallNavigation('video')}
          onAcceptRequest={() => void handleAcceptRequest(activeChat)}
          onResendRequest={() => void handleResendRequest(activeChat)}
          onOpenWallpaper={() => openWallpaperForChat(activeChat)}
          onToggleLock={() => handleToggleRowLock(activeChat)}
          onToggleMute={() => void toggleChatFlag('muted')}
          onToggleBlock={() => void toggleBlock()}
          onChangeDisappearing={(dur) => handleSetDisappearing(activeChat.conversationId, dur)}
          onReportUser={() => {
            setReportTargetChat(activeChat);
            setShowReportModal(true);
          }}
          onOpenGroup={(communityId) => navigate(`/app/communities/${communityId}`)}
          onDeleteChat={() => setDeleteChatTarget(activeChat)}
        />
      )}

      {/* Row Profile Modal (opened by tapping avatar in Chats or Locked Chats list) */}
      {rowProfileChat && (
        <UserProfileModal
          uid={rowProfileChat.peerUid}
          currentUid={uid}
          fallbackName={resolveName(rowProfileChat.peerUid, rowProfileChat.peerDisplayName)}
          fallbackUsername={rowProfileChat.peerUsername}
          fallbackPhotoURL={rowProfileChat.peerPhotoURL}
          requestState={getRowRequestState(rowProfileChat.conversationId)}
          isLocked={isChatLocked(rowProfileChat.conversationId)}
          isMuted={Boolean(rowProfileChat.muted)}
          isBlocked={blockedUidSet.has(rowProfileChat.peerUid)}
          disappearingTimer={disappearingMap[rowProfileChat.conversationId] || 'off'}
          onClose={() => setRowProfileChat(null)}
          onMessage={() => navigate(`/app/chats/${rowProfileChat.conversationId}`)}
          onAcceptRequest={() => void handleAcceptRequest(rowProfileChat)}
          onResendRequest={() => void handleResendRequest(rowProfileChat)}
          onOpenWallpaper={() => openWallpaperForChat(rowProfileChat)}
          onToggleLock={() => handleToggleRowLock(rowProfileChat)}
          onToggleMute={() => void toggleChatFlagFor(rowProfileChat, 'muted')}
          onToggleBlock={() => void toggleBlockFor(rowProfileChat)}
          onChangeDisappearing={(dur) => handleSetDisappearing(rowProfileChat.conversationId, dur)}
          onReportUser={() => {
            setReportTargetChat(rowProfileChat);
            setShowReportModal(true);
          }}
          onOpenGroup={(communityId) => navigate(`/app/communities/${communityId}`)}
          onDeleteChat={() => setDeleteChatTarget(rowProfileChat)}
        />
      )}

      {/* Chat Row Quick Actions Menu (long-press, right-click, or options button) */}
      {rowActionChat && (() => {
        const reqState = getRowRequestState(rowActionChat.conversationId);
        const locked = isChatLocked(rowActionChat.conversationId);
        const rowBusy = rowRequestBusyId === rowActionChat.conversationId;
        const label = resolveName(rowActionChat.peerUid, rowActionChat.peerDisplayName);
        return (
          <div
            className="fixed inset-0 z-[105] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
            onClick={() => setRowActionChat(null)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label={`Options for ${label}`}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-sm rounded-t-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl"
            >
              <div className="mb-4 flex items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={label} photoURL={rowActionChat.peerPhotoURL} size="md" />
                  <div className="min-w-0">
                    <p className="truncate font-display text-sm font-bold text-[var(--text)]">{label}</p>
                    <p className="truncate text-xs text-[var(--text-muted)]">@{rowActionChat.peerUsername}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setRowActionChat(null)}
                  aria-label="Close options"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              <div className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const target = rowActionChat;
                    setRowActionChat(null);
                    setRowProfileChat(target);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-left text-sm font-medium text-[var(--text)] transition hover:bg-[var(--surface-2)]"
                >
                  <User className="h-4 w-4 text-[var(--text-muted)]" aria-hidden="true" />
                  View Profile
                </button>

                {reqState === 'pending_incoming' && (
                  <button
                    type="button"
                    disabled={rowBusy}
                    onClick={() => {
                      const target = rowActionChat;
                      setRowActionChat(null);
                      void handleAcceptRequest(target);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-xl bg-[var(--accent)]/12 px-3.5 text-left text-sm font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20 disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" aria-hidden="true" />
                    Accept Message Request
                  </button>
                )}

                {reqState === 'declined' && (
                  <button
                    type="button"
                    disabled={rowBusy}
                    onClick={() => {
                      const target = rowActionChat;
                      setRowActionChat(null);
                      void handleResendRequest(target);
                    }}
                    className="flex min-h-[44px] w-full items-center gap-3 rounded-xl bg-[var(--accent)]/12 px-3.5 text-left text-sm font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20 disabled:opacity-50"
                  >
                    <Send className="h-4 w-4" aria-hidden="true" />
                    Send Request Again
                  </button>
                )}

                {reqState === 'pending_outgoing' && (
                  <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs font-medium text-amber-300">
                    Request sent — waiting for @{rowActionChat.peerUsername} to accept.
                  </p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    const target = rowActionChat;
                    setRowActionChat(null);
                    handleToggleRowLock(target);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-left text-sm font-medium text-[var(--text)] transition hover:bg-[var(--surface-2)]"
                >
                  {locked ? (
                    <Unlock className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  ) : (
                    <Lock className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  )}
                  {locked ? 'Unlock Chat' : 'Lock Chat'}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    const target = rowActionChat;
                    setRowActionChat(null);
                    setDeleteChatTarget(target);
                  }}
                  className="flex min-h-[44px] w-full items-center gap-3 rounded-xl px-3.5 text-left text-sm font-semibold text-[var(--danger)] transition hover:bg-[var(--danger-bg)]"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete Chat
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Delete Chat Confirmation Modal */}
      {deleteChatTarget && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          onClick={() => !deletingChat && setDeleteChatTarget(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Delete chat confirmation"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-2xl"
          >
            <h3 className="font-display text-lg font-bold text-[var(--text)]">Delete chat?</h3>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              This removes your conversation with{' '}
              <span className="font-semibold text-[var(--text)]">
                {resolveName(deleteChatTarget.peerUid, deleteChatTarget.peerDisplayName)}
              </span>{' '}
              from your inbox. The other person&apos;s copy won&apos;t be removed.
            </p>
            <div className="mt-5 flex gap-2.5">
              <button
                type="button"
                disabled={deletingChat}
                onClick={() => setDeleteChatTarget(null)}
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border)] text-sm font-semibold hover:bg-[var(--surface-2)] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deletingChat}
                onClick={() => void handleDeleteChat(deleteChatTarget)}
                className="min-h-[42px] flex-1 rounded-xl bg-[var(--danger)] text-sm font-semibold text-white disabled:opacity-50"
              >
                {deletingChat ? 'Deleting…' : 'Delete Chat'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Share Location / Live Location Modal */}
      {showLocationModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={() => setShowLocationModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Share location"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm space-y-4 rounded-t-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="flex items-center gap-2 font-display text-lg font-bold">
                <MapPin className="h-5 w-5 text-[var(--accent)]" />
                Share Location
              </h3>
              <button
                type="button"
                onClick={() => setShowLocationModal(false)}
                aria-label="Close"
                className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {locError && (
              <p role="alert" className="rounded-xl bg-[var(--danger-bg)] p-3 text-xs text-[var(--danger)]">
                {locError}
              </p>
            )}
            <div className="space-y-2">
              <button
                type="button"
                disabled={locBusy}
                onClick={() => handleShareLocation('current')}
                className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-left transition hover:border-[var(--accent)] disabled:opacity-50"
              >
                <MapPin className="h-5 w-5 text-[#00C8D7]" />
                <div>
                  <p className="text-xs font-bold text-[var(--text)]">Send Current Location</p>
                  <p className="text-[11px] text-[var(--text-muted)]">One-time pin of where you are right now</p>
                </div>
              </button>
              <button
                type="button"
                disabled={locBusy}
                onClick={() => handleShareLocation('live15')}
                className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent)]/8 px-4 py-2.5 text-left transition hover:bg-[var(--accent)]/15 disabled:opacity-50"
              >
                <Navigation className="h-5 w-5 text-[var(--accent)]" />
                <div>
                  <p className="text-xs font-bold text-[var(--text)]">Share Live Location (15 min)</p>
                  <p className="text-[11px] text-[var(--text-muted)]">Updates live as you move · Stop anytime</p>
                </div>
              </button>
              <button
                type="button"
                disabled={locBusy}
                onClick={() => handleShareLocation('live60')}
                className="flex min-h-[52px] w-full items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2.5 text-left transition hover:border-[var(--accent)] disabled:opacity-50"
              >
                <Navigation className="h-5 w-5 text-emerald-400" />
                <div>
                  <p className="text-xs font-bold text-[var(--text)]">Share Live Location (1 hour)</p>
                  <p className="text-[11px] text-[var(--text-muted)]">Continuous live tracking for 60 minutes</p>
                </div>
              </button>
            </div>
            {locBusy && (
              <p className="text-center text-xs text-[var(--text-muted)]">Getting your GPS location…</p>
            )}
          </div>
        </div>
      )}

      {/* Per-Chat Wallpaper Picker Modal */}
      {showWallpaperModal && (() => {
        const wpChat = wallpaperTargetChat || activeChat;
        const wpConvId = wpChat?.conversationId || activeConvId || undefined;
        const closeWpModal = () => {
          setShowWallpaperModal(false);
          setWallpaperTargetChat(null);
          setWallpaper(getChatWallpaper(activeConvId));
          setHasPerChatWp(activeConvId ? hasCustomChatWallpaper(activeConvId) : false);
        };
        return (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          onClick={closeWpModal}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Choose chat wallpaper"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl sm:rounded-3xl"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="flex items-center gap-2 font-display text-lg font-bold">
                  <Palette className="h-5 w-5 shrink-0 text-[var(--accent)]" />
                  <span className="truncate">
                    {wpChat ? `Wallpaper: ${resolveName(wpChat.peerUid, wpChat.peerDisplayName)}` : 'Chat Wallpaper'}
                  </span>
                </h3>
                <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                  {hasPerChatWp
                    ? 'Custom wallpaper applied only to this chat.'
                    : 'Using global default wallpaper. Changes here apply only to this chat.'}
                </p>
              </div>
              <button
                type="button"
                onClick={closeWpModal}
                aria-label="Close"
                className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {CHAT_WALLPAPERS.map((wp) => {
                const active = wallpaper.presetId === wp.id;
                return (
                  <button
                    key={wp.id}
                    type="button"
                    onClick={() => {
                      const next: ChatWallpaperSetting = { presetId: wp.id };
                      setChatWallpaper(next, wpConvId);
                      setWallpaper(next);
                      if (wpConvId) setHasPerChatWp(true);
                      notify(`Set ${wp.name} for this chat`);
                    }}
                    className={`overflow-hidden rounded-xl border text-left transition ${
                      active ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40' : 'border-[var(--border)]'
                    }`}
                  >
                    <div className="h-14 w-full" style={wp.previewStyle} />
                    <span className="block truncate bg-[var(--bg)] px-2 py-1 text-[10px] font-semibold">
                      {wp.name}
                    </span>
                  </button>
                );
              })}
            </div>
            <input
              ref={wallpaperFileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                handleWallpaperUpload(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => wallpaperFileRef.current?.click()}
              className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] text-xs font-semibold hover:border-[var(--accent)]"
            >
              <ImageIcon className="h-4 w-4" />
              Upload Photo for This Chat
            </button>

            <WallpaperAdjustControls
              value={wallpaper}
              onChange={(next) => {
                setWallpaper(next);
                setChatWallpaper(next, wpConvId);
                if (wpConvId) setHasPerChatWp(true);
              }}
            />

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
              <p className="text-[11px] text-[var(--text-muted)]">
                For all chats at once, set it in{' '}
                <button
                  type="button"
                  onClick={() => {
                    closeWpModal();
                    navigate('/app/settings/appearance');
                  }}
                  className="font-semibold text-[var(--accent)] hover:underline"
                >
                  Settings → Appearance
                </button>
                .
              </p>
              {hasPerChatWp && wpConvId && (
                <button
                  type="button"
                  onClick={() => {
                    resetChatWallpaper(wpConvId);
                    setHasPerChatWp(false);
                    setWallpaper(getChatWallpaper());
                    notify('Reset this chat to the global/default wallpaper.');
                  }}
                  className="min-h-[36px] shrink-0 rounded-xl border border-[var(--border)] px-3 text-[11px] font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                >
                  Reset to Default
                </button>
              )}
            </div>
          </div>
        </div>
        );
      })()}

      {/* Rename Contact Modal (local alias) */}
      {showRenameModal && activeChat && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              saveAlias(activeChat.peerUid, renameDraft);
              notify('Contact name updated on your side.');
              setShowRenameModal(false);
            }}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6"
          >
            <div>
              <h2 className="font-display text-lg font-bold">Rename Contact</h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Only visible to you. Original name: {peerProfile?.displayName || activeChat.peerDisplayName} (@{activeChat.peerUsername})
              </p>
            </div>
            <input
              type="text"
              autoFocus
              maxLength={60}
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              placeholder="Enter custom name…"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex flex-wrap justify-end gap-2">
              {aliases[activeChat.peerUid] && (
                <button
                  type="button"
                  onClick={() => {
                    clearAlias(activeChat.peerUid);
                    notify('Reset to original account name.');
                    setShowRenameModal(false);
                  }}
                  className="mr-auto min-h-[38px] rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowRenameModal(false)}
                className="min-h-[38px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
              >
                Save Name
              </button>
            </div>
          </form>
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
