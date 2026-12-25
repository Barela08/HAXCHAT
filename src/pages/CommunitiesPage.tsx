import {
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
  ArrowLeft,
  Camera,
  Check,
  Copy,
  Download,
  FileText,
  Globe,
  Hash,
  Image as ImageIcon,
  Lock,
  LogOut,
  Megaphone,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  Share2,
  Shield,
  Square,
  Trash2,
  UserPlus,
  Users,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useParams, useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { LinkifiedText } from '../components/LinkifiedText';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageToDataUrl } from '../lib/media';
import {
  formatStorageError,
  sanitizeFileName,
  validateAttachmentFile,
  verifyFileMagicBytes,
} from '../lib/mediaValidation';
import { dispatchNotification } from '../lib/notifications';
import { triggerWebPushNotification } from '../lib/pushNotifications';
import { checkClientRateLimit } from '../lib/rateLimit';
import { uploadConversationAttachment } from '../lib/storageUpload';
import type {
  AttachmentMeta,
  ChannelMessage,
  Community,
  CommunityChannel,
  CommunityJoinMode,
  CommunityJoinRequest,
  CommunityMember,
  CommunityRef,
  CommunityRole,
  SpaceKind,
  UserChatMeta,
  UsernameReservation,
} from '../lib/types';
import {
  CHANNEL_NAME_MAX,
  COMMUNITY_DESC_MAX,
  COMMUNITY_NAME_MAX,
  formatMessageTime,
  generateInviteCode,
  generateSafeId,
  normalizeUsername,
  toMillisSafe,
} from '../lib/validation';

type SpaceTab = 'all' | 'group' | 'community' | 'channel' | 'discover';

const COLOR_SWATCHES = ['#39E879', '#00C8D7', '#60A5FA', '#A78BFA', '#F59E0B', '#F43F5E'];

function getKindMeta(kind?: SpaceKind) {
  if (kind === 'group') {
    return { label: 'Group', Icon: MessageSquare, accent: '#39E879' };
  }
  if (kind === 'channel') {
    return { label: 'Channel', Icon: Megaphone, accent: '#00C8D7' };
  }
  return { label: 'Community', Icon: Users, accent: '#60A5FA' };
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function SpaceAvatar({
  space,
  size = 'md',
}: {
  space: Pick<Community, 'name' | 'kind' | 'iconColor' | 'photoURL'>;
  size?: 'sm' | 'md' | 'lg' | 'xl';
}) {
  const meta = getKindMeta(space.kind);
  const KindIcon = meta.Icon;
  const dims =
    size === 'sm'
      ? 'h-9 w-9 rounded-xl'
      : size === 'lg'
        ? 'h-14 w-14 rounded-2xl'
        : size === 'xl'
          ? 'h-20 w-20 rounded-2xl'
          : 'h-10 w-10 rounded-xl';
  const iconSize = size === 'sm' ? 'h-4 w-4' : size === 'lg' ? 'h-7 w-7' : size === 'xl' ? 'h-9 w-9' : 'h-5 w-5';

  if (space.photoURL) {
    return (
      <img
        src={space.photoURL}
        alt={space.name}
        className={`${dims} shrink-0 border border-[var(--border)] object-cover`}
      />
    );
  }
  return (
    <span
      className={`flex ${dims} shrink-0 items-center justify-center font-display font-bold text-[#080C0B]`}
      style={{ backgroundColor: space.iconColor || meta.accent }}
    >
      <KindIcon className={iconSize} />
    </span>
  );
}

function getSpaceHeading(defaultKind?: SpaceKind, tab?: SpaceTab) {
  const active = tab === 'group' || tab === 'channel' || tab === 'community' ? tab : defaultKind;
  if (active === 'group') {
    return { title: 'Groups', subtitle: 'Chat together with members', createLabel: 'New Group' };
  }
  if (active === 'channel') {
    return { title: 'Channels', subtitle: 'Broadcast updates to followers', createLabel: 'New Channel' };
  }
  if (active === 'community') {
    return { title: 'Communities', subtitle: 'Multi-room hubs for everyone', createLabel: 'New Community' };
  }
  return { title: 'Spaces', subtitle: 'Groups, communities & channels', createLabel: 'Create Space' };
}

function isPermissionDeniedError(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    String((err as { code?: unknown }).code) === 'permission-denied'
  );
}

export function CommunitiesPage({ defaultKind }: { defaultKind?: SpaceKind } = {}) {
  const { user, profile } = useAuth();
  const location = useLocation();
  const { communityId: paramCommunityId, channelId: paramChannelId, inviteCode: paramInviteCode } = useParams<{
    communityId?: string;
    channelId?: string;
    inviteCode?: string;
  }>();
  const uid = user?.uid || '';

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab');
  const validInitialTab: SpaceTab =
    initialTabParam === 'group' ||
    initialTabParam === 'community' ||
    initialTabParam === 'channel' ||
    initialTabParam === 'discover' ||
    initialTabParam === 'all'
      ? initialTabParam
      : defaultKind || 'all';

  const [publicCommunities, setPublicCommunities] = useState<Community[]>([]);
  const [myRefs, setMyRefs] = useState<CommunityRef[]>([]);
  const [joinedDocs, setJoinedDocs] = useState<Record<string, Community>>({});
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<SpaceTab>(validInitialTab);
  const [inviteLookupError, setInviteLookupError] = useState<string | null>(null);
  const [resolvingInvite, setResolvingInvite] = useState(false);

  useEffect(() => {
    const param = searchParams.get('tab');
    if (
      param === 'all' ||
      param === 'group' ||
      param === 'community' ||
      param === 'channel' ||
      param === 'discover'
    ) {
      setTab(param);
    } else if (defaultKind) {
      setTab(defaultKind);
    }
  }, [searchParams, defaultKind]);

  const handleTabChange = (nextTab: SpaceTab) => {
    setTab(nextTab);
    const next = new URLSearchParams(searchParams);
    if (nextTab === 'all') next.delete('tab');
    else next.set('tab', nextTab);
    setSearchParams(next, { replace: true });
  };

  const [activeCommunity, setActiveCommunity] = useState<Community | null>(null);
  const [membership, setMembership] = useState<CommunityMember | null>(null);
  const [members, setMembers] = useState<CommunityMember[]>([]);
  const [channels, setChannels] = useState<CommunityChannel[]>([]);
  const [activeChannel, setActiveChannel] = useState<CommunityChannel | null>(null);
  const [channelMessages, setChannelMessages] = useState<ChannelMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sendingMsg, setSendingMsg] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [msgError, setMsgError] = useState<string | null>(null);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [inviteStatusMsg, setInviteStatusMsg] = useState<string | null>(null);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [recentChats, setRecentChats] = useState<UserChatMeta[]>([]);
  const [loadingInviteChats, setLoadingInviteChats] = useState(false);
  const [sendingInviteTo, setSendingInviteTo] = useState<string | null>(null);
  const [sentInviteChatIds, setSentInviteChatIds] = useState<Record<string, boolean>>({});
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; name: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const createPhotoInputRef = useRef<HTMLInputElement>(null);
  const settingsPhotoInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Create Space modal (2-step WhatsApp-style flow for groups)
  const [showCreate, setShowCreate] = useState(location.pathname.endsWith('/create'));
  const [createStep, setCreateStep] = useState<1 | 2>(1);
  const [inviteModeUnknown, setInviteModeUnknown] = useState(false);
  const syncedInviteMetaRef = useRef<Set<string>>(new Set());
  const [newKind, setNewKind] = useState<SpaceKind>(defaultKind || 'group');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newColor, setNewColor] = useState(COLOR_SWATCHES[0]);
  const [newPhotoUrl, setNewPhotoUrl] = useState<string>('');
  const [newPublic, setNewPublic] = useState(false);
  const [newJoinMode, setNewJoinMode] = useState<CommunityJoinMode>('open');
  const [newSendPermission, setNewSendPermission] = useState<'everyone' | 'admins'>(
    defaultKind === 'channel' ? 'admins' : 'everyone',
  );
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  useEffect(() => {
    if (defaultKind) {
      setNewKind(defaultKind);
      setNewSendPermission(defaultKind === 'channel' ? 'admins' : 'everyone');
    }
  }, [defaultKind]);

  useEffect(() => {
    if (location.pathname.endsWith('/create')) {
      setCreateError(null);
      if (defaultKind) {
        setNewKind(defaultKind);
        setNewSendPermission(defaultKind === 'channel' ? 'admins' : 'everyone');
      }
      setCreateStep(defaultKind === 'group' ? 1 : 2);
      setShowCreate(true);
    }
  }, [location.pathname, defaultKind]);

  // Initial members search in Create modal
  const [initMemberQuery, setInitMemberQuery] = useState('');
  const [initMemberResults, setInitMemberResults] = useState<UsernameReservation[]>([]);
  const [initSearching, setInitSearching] = useState(false);
  const [selectedInitMembers, setSelectedInitMembers] = useState<UsernameReservation[]>([]);

  // Space Settings modal (Owner & Admin)
  const [showSettings, setShowSettings] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editColor, setEditColor] = useState(COLOR_SWATCHES[0]);
  const [editPhotoUrl, setEditPhotoUrl] = useState('');
  const [editPublic, setEditPublic] = useState(false);
  const [editJoinMode, setEditJoinMode] = useState<CommunityJoinMode>('open');
  const [editSendPermission, setEditSendPermission] = useState<'everyone' | 'admins'>('everyone');
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsMsg, setSettingsMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // Go Live / Live Room state
  const [showGoLiveModal, setShowGoLiveModal] = useState(false);
  const [liveTitleDraft, setLiveTitleDraft] = useState('');
  const [liveBusy, setLiveBusy] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [liveRoomOpen, setLiveRoomOpen] = useState(false);
  const [hostMicOn, setHostMicOn] = useState(true);
  const [hostCamOn, setHostCamOn] = useState(true);
  const [localMediaError, setLocalMediaError] = useState<string | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);

  // Create sub-channel modal
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [chanName, setChanName] = useState('');
  const [chanType, setChanType] = useState<'announcement' | 'subgroup'>('subgroup');

  // Member panel + Add member search + Join Requests
  const [showMembers, setShowMembers] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [memberSearchResults, setMemberSearchResults] = useState<UsernameReservation[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);
  const [memberActionMsg, setMemberActionMsg] = useState<string | null>(null);
  const [addingUid, setAddingUid] = useState<string | null>(null);
  const [joinRequests, setJoinRequests] = useState<CommunityJoinRequest[]>([]);
  const [myJoinRequest, setMyJoinRequest] = useState<CommunityJoinRequest | null>(null);
  const [joinBusy, setJoinBusy] = useState(false);
  const [joinFeedback, setJoinFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [requestActionUid, setRequestActionUid] = useState<string | null>(null);

  // 1. Subscribe to public communities
  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'communities'), where('isPublic', '==', true), limit(40));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setPublicCommunities(snap.docs.map((d) => d.data() as Community));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'communities');
      },
    );
    return unsub;
  }, [uid]);

  // 2. Subscribe to user's own communityRefs (covers ALL private & public joined groups/channels)
  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'users', uid, 'communityRefs'), limit(50));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setMyRefs(snap.docs.map((d) => d.data() as CommunityRef));
      },
      () => {
        // Non-fatal fallback to public list if rules haven't propagated yet
      },
    );
    return unsub;
  }, [uid]);

  // 3. Hydrate full Community documents for private/joined refs not in publicCommunities
  useEffect(() => {
    if (myRefs.length === 0) return;
    let cancelled = false;
    const publicIds = new Set(publicCommunities.map((c) => c.communityId));
    const missingIds = myRefs
      .map((r) => r.communityId)
      .filter((id) => !publicIds.has(id) && !joinedDocs[id]);

    if (missingIds.length === 0) return;
    void (async () => {
      const next: Record<string, Community> = {};
      await Promise.all(
        missingIds.map(async (id) => {
          try {
            const snap = await getDoc(doc(db, 'communities', id));
            if (snap.exists()) next[id] = snap.data() as Community;
          } catch {
            // Skip deleted/inaccessible refs
          }
        }),
      );
      if (!cancelled && Object.keys(next).length > 0) {
        setJoinedDocs((prev) => ({ ...prev, ...next }));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [myRefs, publicCommunities, joinedDocs]);

  const joinedIdSet = useMemo(() => new Set(myRefs.map((r) => r.communityId)), [myRefs]);

  const allSpaces = useMemo(() => {
    const map = new Map<string, Community>();
    publicCommunities.forEach((c) => map.set(c.communityId, c));
    Object.values(joinedDocs).forEach((c) => map.set(c.communityId, c));
    // Also synthesize lightweight entries from refs if doc hasn't finished loading
    myRefs.forEach((r) => {
      if (!map.has(r.communityId)) {
        map.set(r.communityId, {
          communityId: r.communityId,
          name: r.name,
          kind: r.kind,
          iconColor: r.iconColor || '#39E879',
          photoURL: r.photoURL || '',
          ownerUid: '',
          isPublic: r.isPublic,
          inviteCode: '',
          memberCount: 1,
          createdAt: null,
          updatedAt: r.updatedAt,
        });
      }
    });
    return Array.from(map.values()).sort((a, b) => {
      const aTime = a.updatedAt?.toMillis?.() ?? 0;
      const bTime = b.updatedAt?.toMillis?.() ?? 0;
      return bTime - aTime;
    });
  }, [publicCommunities, joinedDocs, myRefs]);

  const filteredSpaces = useMemo(() => {
    if (tab === 'group') {
      return allSpaces.filter((c) => c.kind === 'group' && (joinedIdSet.has(c.communityId) || c.isPublic));
    }
    if (tab === 'community') {
      return allSpaces.filter((c) => (c.kind === 'community' || !c.kind) && (joinedIdSet.has(c.communityId) || c.isPublic));
    }
    if (tab === 'channel') {
      return allSpaces.filter((c) => c.kind === 'channel' && (joinedIdSet.has(c.communityId) || c.isPublic));
    }
    if (tab === 'discover') {
      return allSpaces.filter((c) => c.isPublic && !joinedIdSet.has(c.communityId));
    }
    return allSpaces;
  }, [allSpaces, tab, joinedIdSet]);

  // Open route param space OR /app/join/<code> OR ?join=<id> invite link directly
  const targetInviteId = paramCommunityId || searchParams.get('join') || '';
  const targetInviteCode = (paramInviteCode || searchParams.get('code') || '').trim().toUpperCase();
  useEffect(() => {
    if ((!targetInviteId && !targetInviteCode) || !uid) return;
    setInviteLookupError(null);
    setInviteModeUnknown(false);
    const match = allSpaces.find(
      (c) =>
        (targetInviteId && c.communityId === targetInviteId) ||
        (targetInviteCode && c.inviteCode?.toUpperCase() === targetInviteCode),
    );
    if (match && match.ownerUid) {
      setActiveCommunity(match);
      return;
    }
    if (match && !activeCommunity) {
      setActiveCommunity(match);
    }
    let cancelled = false;
    setResolvingInvite(true);

    const resolveInvite = async () => {
      // 1. Try groupInvites/{code} first (works for private AND public groups when rules published)
      let resolvedId = targetInviteId;
      let invitePreview: Community | null = null;
      if (targetInviteCode) {
        try {
          const invSnap = await getDoc(doc(db, 'groupInvites', targetInviteCode));
          if (invSnap.exists()) {
            const d = invSnap.data() as Partial<Community> & { communityId: string };
            resolvedId = d.communityId || resolvedId;
            invitePreview = {
              communityId: d.communityId,
              name: d.name || 'HAXCHAT Group',
              description: d.description || '',
              kind: d.kind || 'group',
              iconColor: d.iconColor || '#39E879',
              photoURL: d.photoURL,
              ownerUid: d.ownerUid || '',
              isPublic: Boolean(d.isPublic),
              joinMode: d.joinMode === 'approval' ? 'approval' : 'open',
              inviteCode: targetInviteCode,
              memberCount: typeof d.memberCount === 'number' ? d.memberCount : 1,
            } as Community;
          }
        } catch {
          // Fallback to direct community doc / server API below
        }
      }

      // 2. Direct Firestore community doc lookup (works for public spaces & members)
      if (resolvedId) {
        try {
          const snap = await getDoc(doc(db, 'communities', resolvedId));
          if (cancelled) return;
          if (snap.exists()) {
            const docData = snap.data() as Community;
            setJoinedDocs((prev) => ({ ...prev, [docData.communityId]: docData }));
            setActiveCommunity(docData);
            setInviteModeUnknown(false);
            setInviteLookupError(null);
            return;
          }
        } catch (err) {
          if (cancelled) return;
          if (!isPermissionDeniedError(err) && !invitePreview) {
            setInviteLookupError('Unable to open this invite link right now.');
            return;
          }
        }
      }

      if (invitePreview) {
        if (!cancelled) {
          setActiveCommunity(invitePreview);
          setInviteModeUnknown(false);
          setInviteLookupError(null);
        }
        return;
      }

      // 3. Server-side preview fallback via Supabase (/api/groups/invite) — works for private groups even without ?code=
      if (user && (resolvedId || targetInviteCode)) {
        try {
          const token = await user.getIdToken();
          const qs = new URLSearchParams();
          if (resolvedId) qs.set('id', resolvedId);
          if (targetInviteCode) qs.set('code', targetInviteCode);
          const apiRes = await fetch(`/api/groups/invite?${qs.toString()}`, {
            headers: { Authorization: `Bearer ${token}` },
          });
          if (apiRes.ok) {
            const data = (await apiRes.json()) as {
              found?: boolean;
              community?: Partial<Community> & { communityId: string };
            };
            if (!cancelled && data.found && data.community?.communityId) {
              const c = data.community;
              const serverPreview = {
                communityId: c.communityId,
                name: c.name || 'HAXCHAT Group',
                description: c.description || '',
                kind: c.kind || 'group',
                iconColor: c.iconColor || '#39E879',
                photoURL: c.photoURL,
                ownerUid: c.ownerUid || '',
                isPublic: Boolean(c.isPublic),
                joinMode: c.joinMode === 'approval' ? 'approval' : 'open',
                inviteCode: c.inviteCode || targetInviteCode || '',
                memberCount: typeof c.memberCount === 'number' ? c.memberCount : 1,
              } as Community;
              setActiveCommunity(serverPreview);
              setInviteModeUnknown(false);
              setInviteLookupError(null);
              return;
            }
          }
        } catch {
          // Proceed to clean private fallback card below
        }
      }

      // 4. Clean private fallback card for valid community IDs so users can still Join or Request to Join directly
      if (resolvedId && /^(grp|com|chn|comm)_[a-zA-Z0-9_-]{4,64}$/.test(resolvedId)) {
        const inferredKind: SpaceKind = resolvedId.startsWith('chn_')
          ? 'channel'
          : resolvedId.startsWith('com')
            ? 'community'
            : 'group';
        if (!cancelled) {
          setActiveCommunity({
            communityId: resolvedId,
            name:
              inferredKind === 'channel'
                ? 'Private Channel'
                : inferredKind === 'community'
                  ? 'Private Community'
                  : 'Private Group',
            description: 'Use Join below if open, or send a Request to Join for admin approval.',
            kind: inferredKind,
            iconColor: '#39E879',
            ownerUid: '',
            isPublic: false,
            joinMode: 'open',
            inviteCode: targetInviteCode || '',
            memberCount: 1,
          } as Community);
          setInviteModeUnknown(true);
          setInviteLookupError(null);
        }
        return;
      }

      if (!cancelled) {
        setInviteLookupError('This invite link is invalid, expired, or was reset by an admin.');
      }
    };

    const safetyTimer = window.setTimeout(() => {
      if (!cancelled) setResolvingInvite(false);
    }, 8000);

    void resolveInvite().finally(() => {
      window.clearTimeout(safetyTimer);
      if (!cancelled) setResolvingInvite(false);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(safetyTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetInviteId, targetInviteCode, uid]);

  // Keep activeCommunity in sync with live updates (including live status, photo, name)
  useEffect(() => {
    if (!activeCommunity) return;
    const latest = allSpaces.find((c) => c.communityId === activeCommunity.communityId);
    if (
      latest &&
      latest.ownerUid &&
      (latest.updatedAt?.toMillis?.() !== activeCommunity.updatedAt?.toMillis?.() ||
        latest.isLive !== activeCommunity.isLive ||
        latest.photoURL !== activeCommunity.photoURL ||
        latest.name !== activeCommunity.name)
    ) {
      setActiveCommunity(latest);
    }
  }, [allSpaces, activeCommunity]);

  // Live listener on active community document for real-time Go Live / photo / settings updates
  useEffect(() => {
    if (!activeCommunity?.communityId || !uid) return;
    const cId = activeCommunity.communityId;
    const unsub = onSnapshot(
      doc(db, 'communities', cId),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data() as Community;
          setActiveCommunity(data);
          setJoinedDocs((prev) => ({ ...prev, [cId]: data }));
        }
      },
      () => {},
    );
    return unsub;
  }, [activeCommunity?.communityId, uid]);

  // Load membership for active space
  useEffect(() => {
    if (!activeCommunity || !uid) {
      setMembership(null);
      setChannels([]);
      setMembers([]);
      setActiveChannel(null);
      return;
    }
    const cId = activeCommunity.communityId;
    const unsubMyMem = onSnapshot(doc(db, 'communities', cId, 'members', uid), (snap) => {
      if (!snap.exists()) {
        setMembership(null);
        setChannels([]);
        setMembers([]);
        return;
      }
      setMembership(snap.data() as CommunityMember);
    });
    return () => unsubMyMem();
  }, [activeCommunity, uid]);

  // Load sub-channels and members once membership is confirmed
  useEffect(() => {
    if (!activeCommunity || !membership) return;
    const cId = activeCommunity.communityId;

    const unsubChans = onSnapshot(
      query(collection(db, 'communities', cId, 'channels'), orderBy('createdAt', 'asc'), limit(30)),
      (snap) => {
        const list = snap.docs.map((d) => d.data() as CommunityChannel);
        setChannels(list);
        if (paramChannelId) {
          const matchedChan = list.find((c) => c.channelId === paramChannelId);
          if (matchedChan) {
            setActiveChannel(matchedChan);
            return;
          }
        }
        setActiveChannel((prev) => (prev && list.some((c) => c.channelId === prev.channelId) ? prev : list[0] || null));
      },
    );

    const unsubMems = onSnapshot(
      query(collection(db, 'communities', cId, 'members'), limit(100)),
      (snap) => setMembers(snap.docs.map((d) => d.data() as CommunityMember)),
    );

    return () => {
      unsubChans();
      unsubMems();
    };
  }, [activeCommunity, membership, paramChannelId]);

  // Channel messages listener
  useEffect(() => {
    if (!activeCommunity || !activeChannel || !membership) {
      setChannelMessages([]);
      return;
    }
    const path = `communities/${activeCommunity.communityId}/channels/${activeChannel.channelId}/messages`;
    const unsub = onSnapshot(
      query(collection(db, path), orderBy('createdAt', 'asc'), limit(100)),
      (snap) => {
        setChannelMessages(snap.docs.map((d) => d.data() as ChannelMessage));
        setTimeout(() => messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' }), 80);
      },
      (err) => handleFirestoreError(err, OperationType.LIST, path),
    );
    return unsub;
  }, [activeCommunity, activeChannel, membership]);

  // Listen to my own pending join request when viewing a group I have not joined yet
  useEffect(() => {
    setJoinFeedback(null);
    if (!activeCommunity?.communityId || !uid || membership) {
      setMyJoinRequest(null);
      return;
    }
    const unsub = onSnapshot(
      doc(db, 'communities', activeCommunity.communityId, 'joinRequests', uid),
      (snap) => {
        setMyJoinRequest(snap.exists() ? (snap.data() as CommunityJoinRequest) : null);
      },
      () => setMyJoinRequest(null),
    );
    return unsub;
  }, [activeCommunity?.communityId, uid, membership]);

  const isStaff = membership?.role === 'owner' || membership?.role === 'admin' || membership?.role === 'moderator';
  const isAdmin = membership?.role === 'owner' || membership?.role === 'admin' || Boolean(activeCommunity?.ownerUid && activeCommunity.ownerUid === uid);

  // Live listener on pending join requests for admins/owners
  useEffect(() => {
    if (!activeCommunity?.communityId || !isAdmin || !uid) {
      setJoinRequests([]);
      return;
    }
    const unsub = onSnapshot(
      query(collection(db, 'communities', activeCommunity.communityId, 'joinRequests'), limit(50)),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as CommunityJoinRequest)
          .sort((a, b) => (b.requestedAt?.toMillis?.() ?? 0) - (a.requestedAt?.toMillis?.() ?? 0));
        setJoinRequests(list);
      },
      () => setJoinRequests([]),
    );
    return unsub;
  }, [activeCommunity?.communityId, isAdmin, uid]);
  const canPostHere = activeChannel?.type === 'subgroup' || isStaff;
  const activeKindMeta = getKindMeta(activeCommunity?.kind);
  const headingMeta = getSpaceHeading(defaultKind, tab);
  const isLiveHost = Boolean(activeCommunity?.isLive && activeCommunity?.liveStartedBy === uid);

  const stopLocalLiveStream = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
  }, []);

  // Host local camera/mic preview inside Live Room (cleaned up on close/unmount)
  useEffect(() => {
    if (!liveRoomOpen || !isLiveHost) {
      stopLocalLiveStream();
      return;
    }
    let cancelled = false;
    setLocalMediaError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setLocalMediaError('Camera/microphone preview is unavailable on this browser.');
      return;
    }
    void navigator.mediaDevices
      .getUserMedia({ video: true, audio: true })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        localStreamRef.current = stream;
        setHostCamOn(true);
        setHostMicOn(true);
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = stream;
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLocalMediaError('Camera or microphone permission was denied. Live chat stays active.');
        }
      });
    return () => {
      cancelled = true;
      stopLocalLiveStream();
    };
  }, [liveRoomOpen, isLiveHost, stopLocalLiveStream]);

  const toggleHostMic = () => {
    const next = !hostMicOn;
    setHostMicOn(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
  };

  const toggleHostCam = () => {
    const next = !hostCamOn;
    setHostCamOn(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = next;
    });
  };

  // Best-effort sync of invite preview metadata to Firestore groupInvites/{code} AND Supabase /api/groups/invite
  const syncGroupInviteDoc = useCallback(async (c: {
    communityId: string;
    inviteCode: string;
    name: string;
    description?: string;
    kind?: SpaceKind;
    iconColor?: string;
    photoURL?: string;
    ownerUid: string;
    isPublic: boolean;
    joinMode?: CommunityJoinMode;
    memberCount: number;
  }) => {
    const cleanCode = (c.inviteCode || '').toUpperCase();
    const joinMode: CommunityJoinMode = c.joinMode === 'approval' ? 'approval' : 'open';
    if (cleanCode) {
      try {
        await setDoc(doc(db, 'groupInvites', cleanCode), {
          inviteCode: cleanCode,
          communityId: c.communityId,
          name: c.name,
          description: (c.description || '').slice(0, COMMUNITY_DESC_MAX),
          kind: c.kind || 'group',
          iconColor: c.iconColor || COLOR_SWATCHES[0],
          ...(c.photoURL ? { photoURL: c.photoURL } : {}),
          ownerUid: c.ownerUid,
          isPublic: c.isPublic,
          joinMode,
          memberCount: c.memberCount,
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Non-blocking: works smoothly once latest firestore.rules are published
      }
    }
    if (user && (c.ownerUid === user.uid || isAdmin)) {
      try {
        const token = await user.getIdToken();
        await fetch('/api/groups/invite', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            communityId: c.communityId,
            inviteCode: cleanCode,
            name: c.name,
            description: (c.description || '').slice(0, COMMUNITY_DESC_MAX),
            kind: c.kind || 'group',
            iconColor: c.iconColor || COLOR_SWATCHES[0],
            ...(c.photoURL && c.photoURL.length <= 24_000 ? { photoURL: c.photoURL } : {}),
            ownerUid: c.ownerUid,
            isPublic: c.isPublic,
            joinMode,
            memberCount: c.memberCount,
          }),
        });
      } catch {
        // Non-blocking server preview sync
      }
    }
  }, [user, isAdmin]);

  // Automatically sync preview metadata once per session when an owner/admin opens an existing group
  useEffect(() => {
    if (!activeCommunity?.communityId || !activeCommunity.ownerUid || !uid) return;
    if (activeCommunity.ownerUid !== uid && !isAdmin) return;
    const syncKey = `${activeCommunity.communityId}:${activeCommunity.inviteCode || ''}:${activeCommunity.joinMode || 'open'}:${activeCommunity.isPublic ? '1' : '0'}`;
    if (syncedInviteMetaRef.current.has(syncKey)) return;
    syncedInviteMetaRef.current.add(syncKey);
    void syncGroupInviteDoc({
      communityId: activeCommunity.communityId,
      inviteCode: activeCommunity.inviteCode || '',
      name: activeCommunity.name,
      description: activeCommunity.description,
      kind: activeCommunity.kind,
      iconColor: activeCommunity.iconColor,
      photoURL: activeCommunity.photoURL,
      ownerUid: activeCommunity.ownerUid,
      isPublic: activeCommunity.isPublic,
      joinMode: activeCommunity.joinMode || 'open',
      memberCount: activeCommunity.memberCount,
    });
  }, [activeCommunity, uid, isAdmin, syncGroupInviteDoc]);

  // Reusable real-user search helper (exact @username works for ALL users; list uses safe single-field query)
  const searchRegisteredUsers = useCallback(async (rawQuery: string): Promise<UsernameReservation[]> => {
    const clean = normalizeUsername(rawQuery);
    if (!clean) return [];
    const found: UsernameReservation[] = [];
    try {
      const exactSnap = await getDoc(doc(db, 'usernames', clean));
      if (exactSnap.exists()) {
        found.push(exactSnap.data() as UsernameReservation);
      }
    } catch {
      // continue to list search
    }
    try {
      const listQ = query(collection(db, 'usernames'), where('searchable', '==', true), limit(100));
      const listSnap = await getDocs(listQ);
      listSnap.docs.forEach((d) => {
        const u = d.data() as UsernameReservation;
        if (
          u.uid !== uid &&
          !found.some((f) => f.uid === u.uid) &&
          (u.username.toLowerCase().includes(clean) || (u.displayName || '').toLowerCase().includes(clean))
        ) {
          found.push(u);
        }
      });
    } catch {
      // keep exact match if list search fails
    }
    return found.filter((u) => u.uid !== uid).slice(0, 15);
  }, [uid]);

  const handleSearchInitMembers = useCallback(async (raw?: string) => {
    const qText = (raw ?? initMemberQuery).trim();
    if (!qText) {
      setInitMemberResults([]);
      return;
    }
    setInitSearching(true);
    setCreateError(null);
    try {
      const results = await searchRegisteredUsers(qText);
      setInitMemberResults(results);
      if (results.length === 0 && raw === undefined) {
        setCreateError(`No user found matching "${qText}".`);
      }
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setInitSearching(false);
    }
  }, [initMemberQuery, searchRegisteredUsers]);

  // Live debounced @username search while creating a group
  useEffect(() => {
    if (!showCreate) return;
    const clean = normalizeUsername(initMemberQuery);
    if (clean.length < 2) {
      if (!initMemberQuery.trim()) setInitMemberResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void handleSearchInitMembers(initMemberQuery);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [initMemberQuery, showCreate, handleSearchInitMembers]);

  const runMemberSearch = useCallback(async (rawText: string, explicitSubmit = false) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      setMemberSearchResults([]);
      return;
    }
    setSearchingMembers(true);
    if (explicitSubmit) setMemberActionMsg(null);
    try {
      const results = await searchRegisteredUsers(trimmed);
      const existingUids = new Set(members.map((m) => m.uid));
      const filtered = results.filter((u) => !existingUids.has(u.uid));
      setMemberSearchResults(filtered);
      if (filtered.length === 0 && explicitSubmit) {
        setMemberActionMsg(
          results.length > 0 ? 'Matching user is already a member.' : `No user found matching "${trimmed}".`,
        );
      } else if (filtered.length > 0 && !explicitSubmit) {
        setMemberActionMsg(null);
      }
    } catch (err) {
      if (explicitSubmit) setMemberActionMsg(err instanceof Error ? err.message : 'Could not search users.');
    } finally {
      setSearchingMembers(false);
    }
  }, [members, searchRegisteredUsers]);

  // Live debounced @username search inside active group Members drawer
  useEffect(() => {
    if (!showMembers || !activeCommunity || !isAdmin) return;
    const clean = normalizeUsername(memberQuery);
    if (clean.length < 2) {
      if (!memberQuery.trim()) setMemberSearchResults([]);
      return;
    }
    const timer = window.setTimeout(() => {
      void runMemberSearch(memberQuery, false);
    }, 300);
    return () => window.clearTimeout(timer);
  }, [memberQuery, showMembers, activeCommunity, isAdmin, runMemberSearch]);

  const handleSearchAddMembers = async (e: FormEvent) => {
    e.preventDefault();
    if (!memberQuery.trim()) return;
    await runMemberSearch(memberQuery, true);
  };

  const handleCreateSpace = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    setCreateError(null);
    const rl = checkClientRateLimit('community_create', uid);
    if (!rl.allowed) return setCreateError(rl.message || 'Too many spaces created recently. Please wait.');
    if (newName.trim().length < 2) return setCreateError('Name must be at least 2 characters.');

    setCreating(true);
    const communityId = generateSafeId(newKind === 'group' ? 'grp' : newKind === 'channel' ? 'chn' : 'com');
    const cleanName = newName.trim().slice(0, COMMUNITY_NAME_MAX);
    const cleanDesc = newDesc.trim().slice(0, COMMUNITY_DESC_MAX);
    const inviteCode = generateInviteCode();

    try {
      // Phase 1: Create space + owner member + default room(s) + creator's communityRef atomically
      const defaultChanType: 'subgroup' | 'announcement' =
        newSendPermission === 'admins' ? 'announcement' : 'subgroup';
      const batch = writeBatch(db);
      batch.set(doc(db, 'communities', communityId), {
        communityId,
        name: cleanName,
        description: cleanDesc,
        kind: newKind,
        iconColor: newColor,
        ...(newPhotoUrl ? { photoURL: newPhotoUrl } : {}),
        ownerUid: uid,
        isPublic: newPublic,
        joinMode: newJoinMode,
        inviteCode,
        memberCount: 1,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'communities', communityId, 'members', uid), {
        uid,
        username: profile.username,
        displayName: profile.displayName,
        role: 'owner',
        joinedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', uid, 'communityRefs', communityId), {
        communityId,
        name: cleanName,
        kind: newKind,
        iconColor: newColor,
        ...(newPhotoUrl ? { photoURL: newPhotoUrl } : {}),
        role: 'owner',
        isPublic: newPublic,
        updatedAt: serverTimestamp(),
      });

      if (newKind === 'group') {
        const chatId = generateSafeId('ch');
        batch.set(doc(db, 'communities', communityId, 'channels', chatId), {
          channelId: chatId,
          name: 'chat',
          description:
            defaultChanType === 'announcement'
              ? 'Only admins and moderators can send messages'
              : 'Group chat — all members can post',
          type: defaultChanType,
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
      } else if (newKind === 'channel') {
        const updatesId = generateSafeId('ch');
        batch.set(doc(db, 'communities', communityId, 'channels', updatesId), {
          channelId: updatesId,
          name: 'updates',
          description:
            defaultChanType === 'announcement'
              ? 'Channel broadcasts — admins post, members read'
              : 'Open channel — all members can post',
          type: defaultChanType,
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
      } else {
        const annId = generateSafeId('ch');
        const genId = generateSafeId('ch');
        batch.set(doc(db, 'communities', communityId, 'channels', annId), {
          channelId: annId,
          name: 'announcements',
          description: 'Official announcements from staff',
          type: 'announcement',
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
        batch.set(doc(db, 'communities', communityId, 'channels', genId), {
          channelId: genId,
          name: 'general',
          description:
            defaultChanType === 'announcement'
              ? 'Only admins and moderators can send messages'
              : 'General community discussion',
          type: defaultChanType,
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();

      // Phase 2: Add any selected initial members in a follow-up batch (owner role now committed)
      if (selectedInitMembers.length > 0) {
        const addBatch = writeBatch(db);
        for (const u of selectedInitMembers) {
          addBatch.set(doc(db, 'communities', communityId, 'members', u.uid), {
            uid: u.uid,
            username: u.username,
            displayName: u.displayName || u.username,
            role: 'member',
            joinedAt: serverTimestamp(),
          });
          addBatch.set(doc(db, 'users', u.uid, 'communityRefs', communityId), {
            communityId,
            name: cleanName,
            kind: newKind,
            iconColor: newColor,
            ...(newPhotoUrl ? { photoURL: newPhotoUrl } : {}),
            role: 'member',
            isPublic: newPublic,
            updatedAt: serverTimestamp(),
          });
        }
        addBatch.update(doc(db, 'communities', communityId), {
          memberCount: increment(selectedInitMembers.length),
          updatedAt: serverTimestamp(),
        });
        await addBatch.commit();

        for (const u of selectedInitMembers) {
          void dispatchNotification({
            recipientUid: u.uid,
            actorUid: uid,
            actorUsername: profile.username,
            type: 'community',
            eventType: 'community_invite',
            eventId: `invite_${communityId}_${u.uid}`,
            title: `Added to ${newKind}: ${cleanName}`,
            body: `@${profile.username} added you to ${cleanName}.`,
            targetType: 'community',
            targetId: communityId,
            link: `/app/communities/${communityId}`,
          }).catch(() => {});
        }
      }

      const createdSnap = await getDoc(doc(db, 'communities', communityId));
      if (createdSnap.exists()) {
        const created = createdSnap.data() as Community;
        void syncGroupInviteDoc({
          communityId: created.communityId,
          inviteCode: created.inviteCode,
          name: created.name,
          description: created.description,
          kind: created.kind,
          iconColor: created.iconColor,
          photoURL: created.photoURL,
          ownerUid: created.ownerUid,
          isPublic: created.isPublic,
          joinMode: created.joinMode || 'open',
          memberCount: created.memberCount,
        });
        setJoinedDocs((prev) => ({ ...prev, [communityId]: created }));
        setActiveCommunity(created);
        // Post an automatic initial welcome message into the first room
        try {
          const chSnap = await getDocs(query(collection(db, 'communities', communityId, 'channels'), limit(5)));
          const firstRoom =
            chSnap.docs.map((d) => d.data() as CommunityChannel).find((c) => c.name === 'chat' || c.name === 'general') ||
            (chSnap.docs[0]?.data() as CommunityChannel | undefined);
          if (firstRoom) {
            const initMsgId = generateSafeId('cmsg');
            await setDoc(doc(db, 'communities', communityId, 'channels', firstRoom.channelId, 'messages', initMsgId), {
              messageId: initMsgId,
              senderUid: uid,
              senderUsername: profile.username,
              senderDisplayName: profile.displayName || profile.username,
              text: `${cleanName} created by @${profile.username}${
                selectedInitMembers.length > 0 ? ` with ${selectedInitMembers.length + 1} members.` : '.'
              }`,
              createdAt: serverTimestamp(),
            });
          }
        } catch {
          // non-blocking initial broadcast
        }
      }
      setShowCreate(false);
      setCreateStep(1);
      setNewName('');
      setNewDesc('');
      setNewPhotoUrl('');
      setNewJoinMode('open');
      setNewSendPermission(defaultKind === 'channel' ? 'admins' : 'everyone');
      setInitMemberQuery('');
      setInitMemberResults([]);
      setSelectedInitMembers([]);
      setTab(defaultKind || 'all');
    } catch (err) {
      if (isPermissionDeniedError(err) && newPhotoUrl) {
        setCreateError(
          'Profile photos for groups, communities, and channels require the latest database rules to be published in Firebase Console.',
        );
      } else {
        setCreateError(err instanceof Error ? err.message : 'Could not create space.');
      }
      handleFirestoreError(err, OperationType.WRITE, `communities/${communityId}`);
    } finally {
      setCreating(false);
    }
  };

  const handleAddMemberToActive = async (target: UsernameReservation) => {
    if (!activeCommunity || !isAdmin || !uid || !profile || !user) return;
    setAddingUid(target.uid);
    setMemberActionMsg(null);
    const cId = activeCommunity.communityId;
    const kind: SpaceKind = activeCommunity.kind || 'community';
    try {
      // Check if user is already a member so batch never fails unexpectedly
      const existingMem = await getDoc(doc(db, 'communities', cId, 'members', target.uid)).catch(() => null);
      if (existingMem && existingMem.exists()) {
        setMemberSearchResults((prev) => prev.filter((u) => u.uid !== target.uid));
        setMemberActionMsg(`@${target.username} is already a member.`);
        return;
      }

      const freshSnap = !activeCommunity.ownerUid ? await getDoc(doc(db, 'communities', cId)).catch(() => null) : null;
      const spaceData = freshSnap && freshSnap.exists() ? (freshSnap.data() as Community) : activeCommunity;
      const cleanName = (spaceData.name || 'HAXCHAT Space').slice(0, COMMUNITY_NAME_MAX);
      const cleanUsername = (target.username || '').replace(/^@+/, '').trim();
      const cleanDisplay = (target.displayName || cleanUsername || 'Member').slice(0, 60);

      const batch = writeBatch(db);
      batch.set(doc(db, 'communities', cId, 'members', target.uid), {
        uid: target.uid,
        username: cleanUsername,
        displayName: cleanDisplay,
        role: 'member',
        joinedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', target.uid, 'communityRefs', cId), {
        communityId: cId,
        name: cleanName,
        kind: spaceData.kind || kind,
        iconColor: spaceData.iconColor || '#39E879',
        ...(spaceData.photoURL ? { photoURL: spaceData.photoURL } : {}),
        role: 'member',
        isPublic: Boolean(spaceData.isPublic),
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'communities', cId), {
        memberCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      batch.delete(doc(db, 'communities', cId, 'joinRequests', target.uid));
      await batch.commit();

      const notifTitle = `Added to ${kind}: ${cleanName}`;
      const notifBody = `@${profile.username} added you to ${cleanName}.`;
      void dispatchNotification({
        recipientUid: target.uid,
        actorUid: uid,
        actorUsername: profile.username,
        type: 'community',
        eventType: 'community_invite',
        eventId: `invite_${cId}_${target.uid}`,
        title: notifTitle,
        body: notifBody,
        targetType: 'community',
        targetId: cId,
        link: `/app/communities/${cId}`,
      }).catch(() => {});
      void triggerWebPushNotification(user, {
        recipientUids: [target.uid],
        title: notifTitle,
        body: notifBody,
        url: `/app/communities/${cId}`,
        tag: `comm_invite_${cId}`,
        kind: 'message',
      });

      setMemberSearchResults((prev) => prev.filter((u) => u.uid !== target.uid));
      setMemberActionMsg(`Added @${cleanUsername} successfully.`);
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        setMemberActionMsg('Could not add member — verify the latest database rules are published and your email is verified.');
      } else {
        setMemberActionMsg(err instanceof Error ? err.message : 'Could not add member.');
      }
      handleFirestoreError(err, OperationType.WRITE, `communities/${cId}/members/${target.uid}`);
    } finally {
      setAddingUid(null);
    }
  };

  const handleApproveJoinRequest = async (req: CommunityJoinRequest) => {
    if (!activeCommunity || !isAdmin || !uid || !profile || !user) return;
    setRequestActionUid(req.uid);
    setMemberActionMsg(null);
    const cId = activeCommunity.communityId;
    const kind: SpaceKind = activeCommunity.kind || 'group';
    try {
      const existingMem = await getDoc(doc(db, 'communities', cId, 'members', req.uid)).catch(() => null);
      const batch = writeBatch(db);
      if (!existingMem || !existingMem.exists()) {
        batch.set(doc(db, 'communities', cId, 'members', req.uid), {
          uid: req.uid,
          username: req.username,
          displayName: req.displayName || req.username,
          role: 'member',
          joinedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'users', req.uid, 'communityRefs', cId), {
          communityId: cId,
          name: activeCommunity.name,
          kind,
          iconColor: activeCommunity.iconColor || '#39E879',
          ...(activeCommunity.photoURL ? { photoURL: activeCommunity.photoURL } : {}),
          role: 'member',
          isPublic: Boolean(activeCommunity.isPublic),
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'communities', cId), {
          memberCount: increment(1),
          updatedAt: serverTimestamp(),
        });
      }
      batch.delete(doc(db, 'communities', cId, 'joinRequests', req.uid));
      await batch.commit();

      const notifTitle = `Request approved: ${activeCommunity.name}`;
      const notifBody = `@${profile.username} approved your request to join ${activeCommunity.name}.`;
      void dispatchNotification({
        recipientUid: req.uid,
        actorUid: uid,
        actorUsername: profile.username,
        type: 'community',
        eventType: 'community_invite',
        eventId: `approved_${cId}_${req.uid}_${Date.now()}`,
        title: notifTitle,
        body: notifBody,
        targetType: 'community',
        targetId: cId,
        link: `/app/communities/${cId}`,
      }).catch(() => {});
      void triggerWebPushNotification(user, {
        recipientUids: [req.uid],
        title: notifTitle,
        body: notifBody,
        url: `/app/communities/${cId}`,
        tag: `comm_approved_${cId}`,
        kind: 'message',
      });
      setMemberActionMsg(`Approved @${req.username}.`);
    } catch (err) {
      setMemberActionMsg(err instanceof Error ? err.message : 'Could not approve request.');
    } finally {
      setRequestActionUid(null);
    }
  };

  const handleRejectJoinRequest = async (req: CommunityJoinRequest) => {
    if (!activeCommunity || !isAdmin) return;
    setRequestActionUid(req.uid);
    try {
      await deleteDoc(doc(db, 'communities', activeCommunity.communityId, 'joinRequests', req.uid));
      setMemberActionMsg(`Declined @${req.username}.`);
    } catch (err) {
      setMemberActionMsg(err instanceof Error ? err.message : 'Could not decline request.');
    } finally {
      setRequestActionUid(null);
    }
  };

  const handleRemoveMember = async (member: CommunityMember) => {
    if (!activeCommunity || !isAdmin || member.role === 'owner' || member.uid === uid) return;
    const cId = activeCommunity.communityId;
    try {
      const batch = writeBatch(db);
      batch.delete(doc(db, 'communities', cId, 'members', member.uid));
      batch.delete(doc(db, 'users', member.uid, 'communityRefs', cId));
      batch.update(doc(db, 'communities', cId), {
        memberCount: increment(-1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      setMemberActionMsg(`Removed @${member.username}.`);
    } catch (err) {
      setMemberActionMsg(err instanceof Error ? err.message : 'Could not remove member.');
      handleFirestoreError(err, OperationType.DELETE, `communities/${cId}/members/${member.uid}`);
    }
  };

  const handleJoin = async (
    community: Community,
    viaInviteLink = false,
    overrideMode?: 'open' | 'approval',
  ) => {
    if (!uid || !profile || !user) return;
    const cId = community.communityId;
    const effectiveMode = overrideMode || (community.joinMode === 'approval' ? 'approval' : 'open');
    setJoinBusy(true);
    setJoinFeedback(null);

    if (effectiveMode === 'approval') {
      try {
        await setDoc(doc(db, 'communities', cId, 'joinRequests', uid), {
          uid,
          username: profile.username,
          displayName: profile.displayName || profile.username,
          ...(profile.photoURL ? { photoURL: profile.photoURL } : {}),
          status: 'pending',
          requestedAt: serverTimestamp(),
        });
        setMyJoinRequest({
          uid,
          username: profile.username,
          displayName: profile.displayName || profile.username,
          ...(profile.photoURL ? { photoURL: profile.photoURL } : {}),
          status: 'pending',
          requestedAt: null,
        });
        if (community.ownerUid && community.ownerUid !== uid) {
          const title = `Join request: ${community.name}`;
          const body = `@${profile.username} wants to join ${community.name}.`;
          void dispatchNotification({
            recipientUid: community.ownerUid,
            actorUid: uid,
            actorUsername: profile.username,
            type: 'community',
            eventType: 'community_join_request',
            eventId: `joinreq_${cId}_${uid}`,
            title,
            body,
            targetType: 'community',
            targetId: cId,
            link: `/app/communities/${cId}`,
          }).catch(() => {});
          void triggerWebPushNotification(user, {
            recipientUids: [community.ownerUid],
            title,
            body,
            url: `/app/communities/${cId}`,
            tag: `joinreq_${cId}`,
            kind: 'message',
          });
        }
        setInviteModeUnknown(false);
        setJoinFeedback({ kind: 'ok', text: 'Request sent! Waiting for a group admin to approve.' });
      } catch (err) {
        setJoinFeedback({
          kind: 'err',
          text: isPermissionDeniedError(err)
            ? 'Could not send request. Ask the admin to publish the latest database rules or add you by @username.'
            : err instanceof Error
              ? err.message
              : 'Could not send join request.',
        });
        handleFirestoreError(err, OperationType.WRITE, `communities/${cId}/joinRequests/${uid}`);
      } finally {
        setJoinBusy(false);
      }
      return;
    }

    const batch = writeBatch(db);
    batch.set(doc(db, 'communities', cId, 'members', uid), {
      uid,
      username: profile.username,
      displayName: profile.displayName || profile.username,
      role: 'member',
      joinedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', uid, 'communityRefs', cId), {
      communityId: cId,
      name: community.name,
      kind: community.kind || 'community',
      iconColor: community.iconColor || '#39E879',
      ...(community.photoURL ? { photoURL: community.photoURL } : {}),
      role: 'member',
      isPublic: community.isPublic,
      updatedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'communities', cId), {
      memberCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      setInviteModeUnknown(false);
      setJoinFeedback({ kind: 'ok', text: 'Joined successfully!' });
      // Hydrate real community doc immediately if joined from a private fallback preview
      if (!community.ownerUid) {
        try {
          const freshSnap = await getDoc(doc(db, 'communities', cId));
          if (freshSnap.exists()) {
            const fresh = freshSnap.data() as Community;
            setJoinedDocs((prev) => ({ ...prev, [cId]: fresh }));
            setActiveCommunity(fresh);
            await updateDoc(doc(db, 'users', uid, 'communityRefs', cId), {
              name: fresh.name,
              kind: fresh.kind || 'group',
              iconColor: fresh.iconColor || '#39E879',
              ...(fresh.photoURL ? { photoURL: fresh.photoURL } : {}),
              isPublic: fresh.isPublic,
              updatedAt: serverTimestamp(),
            }).catch(() => {});
          }
        } catch {
          // Live listener will hydrate once membership snapshot arrives
        }
      }
      // Insert system-style join event message inside the room
      try {
        const chSnap = await getDocs(query(collection(db, 'communities', cId, 'channels'), limit(5)));
        const targetRoom =
          chSnap.docs.map((d) => d.data() as CommunityChannel).find((c) => c.type === 'subgroup') ||
          null;
        if (targetRoom) {
          const evId = generateSafeId('cmsg');
          await setDoc(doc(db, 'communities', cId, 'channels', targetRoom.channelId, 'messages', evId), {
            messageId: evId,
            senderUid: uid,
            senderUsername: profile.username,
            senderDisplayName: profile.displayName || profile.username,
            text: viaInviteLink
              ? `@${profile.username} joined via invite link`
              : `@${profile.username} joined the group`,
            createdAt: serverTimestamp(),
          });
        }
      } catch {
        // non-blocking event note (e.g. announcement-only channels)
      }
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        setInviteModeUnknown(false);
        setActiveCommunity((prev) =>
          prev && prev.communityId === cId ? { ...prev, joinMode: 'approval' } : prev,
        );
        setJoinFeedback({
          kind: 'ok',
          text: 'This group requires admin approval — tap "Request to Join" below to send a request.',
        });
      } else {
        setJoinFeedback({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Could not join right now.',
        });
        handleFirestoreError(err, OperationType.WRITE, `communities/${cId}/members/${uid}`);
      }
    } finally {
      setJoinBusy(false);
    }
  };

  const handleCancelJoinRequest = async (community: Community) => {
    if (!uid) return;
    setJoinBusy(true);
    setJoinFeedback(null);
    try {
      await deleteDoc(doc(db, 'communities', community.communityId, 'joinRequests', uid));
      setMyJoinRequest(null);
      setJoinFeedback({ kind: 'ok', text: 'Join request cancelled.' });
    } catch {
      setJoinFeedback({ kind: 'err', text: 'Could not cancel request right now.' });
    } finally {
      setJoinBusy(false);
    }
  };

  const handleLeave = async () => {
    if (!activeCommunity || !membership || membership.role === 'owner' || !uid) return;
    const cId = activeCommunity.communityId;
    const batch = writeBatch(db);
    batch.delete(doc(db, 'communities', cId, 'members', uid));
    batch.delete(doc(db, 'users', uid, 'communityRefs', cId));
    batch.update(doc(db, 'communities', cId), {
      memberCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      setActiveCommunity(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `communities/${cId}/members/${uid}`);
    }
  };

  const handleCreateChannel = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeCommunity || !isStaff || !uid) return;
    if (chanName.trim().length < 2) return;
    const channelId = generateSafeId('ch');
    try {
      await setDoc(doc(db, 'communities', activeCommunity.communityId, 'channels', channelId), {
        channelId,
        name: chanName.trim().toLowerCase().replace(/\s+/g, '-').slice(0, CHANNEL_NAME_MAX),
        description: chanType === 'announcement' ? 'Staff announcements' : 'Member discussion',
        type: chanType,
        createdBy: uid,
        createdAt: serverTimestamp(),
      });
      setShowNewChannel(false);
      setChanName('');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `communities/${activeCommunity.communityId}/channels/${channelId}`);
    }
  };

  const handleSendChannelMessage = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeCommunity || !activeChannel || !canPostHere || !uid || !profile || !draft.trim() || sendingMsg) return;
    setSendingMsg(true);
    setMsgError(null);
    const msgId = generateSafeId('cmsg');
    const path = `communities/${activeCommunity.communityId}/channels/${activeChannel.channelId}/messages/${msgId}`;
    try {
      await setDoc(doc(db, path), {
        messageId: msgId,
        senderUid: uid,
        senderUsername: profile.username,
        senderDisplayName: profile.displayName,
        text: draft.trim().slice(0, 2000),
        createdAt: serverTimestamp(),
      });
      setDraft('');
    } catch (err) {
      setMsgError(err instanceof Error ? err.message : 'Failed to send message.');
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setSendingMsg(false);
    }
  };

  const handleAttachPhoto = async (file: File | null) => {
    if (!file || !activeCommunity || !activeChannel || !canPostHere || !uid || !profile) return;
    setMsgError(null);
    const lowerMime = (file.type || '').toLowerCase();
    const isGif = lowerMime === 'image/gif' || /\.gif$/i.test(file.name);
    const isImage =
      !isGif &&
      (lowerMime.startsWith('image/') ||
        /\.(jpe?g|jfif|png|webp|avif|bmp|heic|heif)$/i.test(file.name));
    const category = isGif ? 'gif' : isImage ? 'photo' : 'document';
    const check = validateAttachmentFile(file, category);
    if (!check.valid) {
      setMsgError(check.error || 'Unsupported file.');
      return;
    }
    const magic = await verifyFileMagicBytes(file, category);
    if (!magic.valid) {
      setMsgError(magic.error || 'File failed security verification.');
      return;
    }
    setUploadingPhoto(true);
    const msgId = generateSafeId('cmsg');
    const path = `communities/${activeCommunity.communityId}/channels/${activeChannel.channelId}/messages/${msgId}`;
    try {
      const handle = uploadConversationAttachment({
        conversationId: activeCommunity.communityId,
        messageId: msgId,
        file,
        fileName: file.name,
        contentType: file.type,
        onProgress: () => {},
      });
      const { downloadUrl, dataUrl, storagePath } = await handle.promise;
      const attachment: AttachmentMeta = {
        name: sanitizeFileName(file.name),
        mimeType: isImage ? 'image/jpeg' : file.type || 'application/octet-stream',
        size: file.size,
        category,
        ...(downloadUrl ? { downloadUrl } : {}),
        ...(dataUrl ? { dataUrl } : {}),
        ...(storagePath ? { storagePath } : {}),
      };
      await setDoc(doc(db, path), {
        messageId: msgId,
        senderUid: uid,
        senderUsername: profile.username,
        senderDisplayName: profile.displayName,
        text: draft.trim().slice(0, 2000),
        attachment,
        createdAt: serverTimestamp(),
      });
      setDraft('');
    } catch (err) {
      setMsgError(formatStorageError(err));
    } finally {
      setUploadingPhoto(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleRoleChange = async (member: CommunityMember, newRole: CommunityRole) => {
    if (!activeCommunity || !isAdmin || member.role === 'owner' || newRole === 'owner') return;
    try {
      await updateDoc(doc(db, 'communities', activeCommunity.communityId, 'members', member.uid), {
        role: newRole,
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `communities/${activeCommunity.communityId}/members/${member.uid}`);
    }
  };

  const buildInviteUrl = (c: Community) =>
    c.inviteCode
      ? `${window.location.origin}/join/g/${c.inviteCode}`
      : `${window.location.origin}/app/communities/${c.communityId}`;

  const handleCopyInvite = async () => {
    if (!activeCommunity) return;
    const url = buildInviteUrl(activeCommunity);
    const shareText = `Join "${activeCommunity.name}" on HAXCHAT by HackifyPro\n${url}`;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && window.innerWidth < 768) {
        await navigator.share({
          title: `Join ${activeCommunity.name}`,
          text: `Join "${activeCommunity.name}" on HAXCHAT`,
          url,
        });
        setInviteStatusMsg('Invite link shared!');
        setTimeout(() => setInviteStatusMsg(null), 2200);
        return;
      }
      await navigator.clipboard.writeText(shareText);
      setCopiedInvite(true);
      setInviteStatusMsg('Invite link copied! Anyone with this link can open it.');
      setTimeout(() => {
        setCopiedInvite(false);
        setInviteStatusMsg(null);
      }, 2500);
    } catch {
      try {
        await navigator.clipboard.writeText(url);
        setCopiedInvite(true);
        setTimeout(() => setCopiedInvite(false), 2000);
      } catch {
        // Clipboard blocked
      }
    }
  };

  const handleCopyRawLink = async () => {
    if (!activeCommunity) return;
    const url = buildInviteUrl(activeCommunity);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      // ignore
    }
  };

  const openInviteModal = async () => {
    if (!activeCommunity || !uid) return;
    setShowInviteModal(true);
    setSentInviteChatIds({});
    // Ensure groupInvites/{code} preview doc exists for private/legacy groups
    if (isAdmin && activeCommunity.inviteCode) {
      void syncGroupInviteDoc({
        communityId: activeCommunity.communityId,
        inviteCode: activeCommunity.inviteCode,
        name: activeCommunity.name,
        description: activeCommunity.description,
        kind: activeCommunity.kind,
        iconColor: activeCommunity.iconColor,
        photoURL: activeCommunity.photoURL,
        ownerUid: activeCommunity.ownerUid,
        isPublic: activeCommunity.isPublic,
        joinMode: activeCommunity.joinMode || 'open',
        memberCount: activeCommunity.memberCount,
      });
    }
    setLoadingInviteChats(true);
    try {
      const snap = await getDocs(
        query(collection(db, 'users', uid, 'chats'), orderBy('lastMessageAt', 'desc'), limit(25)),
      );
      setRecentChats(snap.docs.map((d) => d.data() as UserChatMeta));
    } catch {
      setRecentChats([]);
    } finally {
      setLoadingInviteChats(false);
    }
  };

  const handleSendInviteToChat = async (chat: UserChatMeta) => {
    if (!activeCommunity || !uid || !profile || sendingInviteTo) return;
    setSendingInviteTo(chat.conversationId);
    const url = buildInviteUrl(activeCommunity);
    const kindLabel =
      activeCommunity.kind === 'channel'
        ? 'channel'
        : activeCommunity.kind === 'community'
          ? 'community'
          : 'group';
    const text = `Join my ${kindLabel} "${activeCommunity.name}" on HAXCHAT:\n${url}`;
    const msgId = generateSafeId('msg');
    const previewText = `Invite: ${activeCommunity.name}`.slice(0, 120);
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'conversations', chat.conversationId, 'messages', msgId), {
        messageId: msgId,
        senderUid: uid,
        senderUsername: profile.username,
        text,
        messageType: 'text',
        createdAt: serverTimestamp(),
        readBy: [uid],
      });
      batch.update(doc(db, 'conversations', chat.conversationId), {
        lastMessageText: previewText,
        lastMessageSenderUid: uid,
        lastMessageAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      batch.set(
        doc(db, 'users', uid, 'chats', chat.conversationId),
        {
          lastMessageText: previewText,
          lastMessageSenderUid: uid,
          lastMessageAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      batch.set(
        doc(db, 'users', chat.peerUid, 'chats', chat.conversationId),
        {
          lastMessageText: previewText,
          lastMessageSenderUid: uid,
          lastMessageAt: serverTimestamp(),
          unreadCount: increment(1),
          updatedAt: serverTimestamp(),
        },
        { merge: true },
      );
      await batch.commit();
      setSentInviteChatIds((prev) => ({ ...prev, [chat.conversationId]: true }));
      setInviteStatusMsg(`Invite sent to ${chat.peerDisplayName}!`);
      window.setTimeout(() => setInviteStatusMsg(null), 2400);
    } catch (err) {
      setInviteStatusMsg(err instanceof Error ? err.message : 'Could not send invite.');
      window.setTimeout(() => setInviteStatusMsg(null), 3000);
    } finally {
      setSendingInviteTo(null);
    }
  };

  const handlePickSpacePhoto = async (
    file: File | undefined,
    target: 'create' | 'settings',
  ) => {
    if (!file) return;
    try {
      const dataUrl = await compressImageToDataUrl(file, 256, 0.78, 120000);
      if (dataUrl.length > 158000) {
        throw new Error('This photo is still too large after compression. Please pick a smaller image.');
      }
      if (target === 'create') {
        setNewPhotoUrl(dataUrl);
        setCreateError(null);
      } else {
        setEditPhotoUrl(dataUrl);
        setSettingsMsg(null);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to process image.';
      if (target === 'create') setCreateError(msg);
      else setSettingsMsg({ kind: 'err', text: msg });
    }
  };

  const openSpaceSettings = () => {
    if (!activeCommunity) return;
    setEditName(activeCommunity.name);
    setEditDesc(activeCommunity.description || '');
    setEditColor(activeCommunity.iconColor || COLOR_SWATCHES[0]);
    setEditPhotoUrl(activeCommunity.photoURL || '');
    setEditPublic(activeCommunity.isPublic);
    setEditJoinMode(activeCommunity.joinMode === 'approval' ? 'approval' : 'open');
    setEditSendPermission(activeChannel?.type === 'announcement' ? 'admins' : 'everyone');
    setSettingsMsg(null);
    setShowSettings(true);
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeCommunity || !isAdmin || !uid || !membership) return;
    const cleanName = editName.trim().slice(0, COMMUNITY_NAME_MAX);
    if (cleanName.length < 2) {
      setSettingsMsg({ kind: 'err', text: 'Name must be at least 2 characters.' });
      return;
    }
    setSavingSettings(true);
    setSettingsMsg(null);
    const cId = activeCommunity.communityId;
    try {
      const spacePatch: Record<string, unknown> = {
        name: cleanName,
        description: editDesc.trim().slice(0, COMMUNITY_DESC_MAX),
        iconColor: editColor,
        photoURL: editPhotoUrl,
        isPublic: editPublic,
        joinMode: editJoinMode,
        updatedAt: serverTimestamp(),
      };
      await updateDoc(doc(db, 'communities', cId), spacePatch);

      // Keep admin's own sidebar ref synced
      await updateDoc(doc(db, 'users', uid, 'communityRefs', cId), {
        name: cleanName,
        iconColor: editColor,
        photoURL: editPhotoUrl,
        isPublic: editPublic,
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      // Update active room message permission (who can send messages)
      if (activeChannel) {
        const nextType: 'subgroup' | 'announcement' =
          editSendPermission === 'admins' ? 'announcement' : 'subgroup';
        if (nextType !== activeChannel.type) {
          const nextDesc =
            nextType === 'announcement'
              ? 'Only admins and moderators can send messages'
              : 'All members can send messages';
          await updateDoc(doc(db, 'communities', cId, 'channels', activeChannel.channelId), {
            type: nextType,
            description: nextDesc,
          });
          setActiveChannel((prev) =>
            prev && prev.channelId === activeChannel.channelId
              ? { ...prev, type: nextType, description: nextDesc }
              : prev,
          );
          setChannels((prev) =>
            prev.map((ch) =>
              ch.channelId === activeChannel.channelId
                ? { ...ch, type: nextType, description: nextDesc }
                : ch,
            ),
          );
        }
      }

      setActiveCommunity((prev) =>
        prev
          ? {
              ...prev,
              name: cleanName,
              description: editDesc.trim().slice(0, COMMUNITY_DESC_MAX),
              iconColor: editColor,
              photoURL: editPhotoUrl,
              isPublic: editPublic,
              joinMode: editJoinMode,
            }
          : prev,
      );
      void syncGroupInviteDoc({
        communityId: cId,
        inviteCode: activeCommunity.inviteCode,
        name: cleanName,
        description: editDesc.trim().slice(0, COMMUNITY_DESC_MAX),
        kind: activeCommunity.kind,
        iconColor: editColor,
        photoURL: editPhotoUrl,
        ownerUid: activeCommunity.ownerUid,
        isPublic: editPublic,
        joinMode: editJoinMode,
        memberCount: activeCommunity.memberCount,
      });
      setSettingsMsg({ kind: 'ok', text: 'Settings saved!' });
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        setSettingsMsg({
          kind: 'err',
          text: 'Permission denied while saving settings. Verify your email is verified and that you are an admin or owner of this space.',
        });
      } else {
        setSettingsMsg({
          kind: 'err',
          text: err instanceof Error ? err.message : 'Unable to save settings.',
        });
      }
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRegenerateInvite = async () => {
    if (!activeCommunity || !isAdmin) return;
    const oldCode = (activeCommunity.inviteCode || '').toUpperCase();
    const nextCode = generateInviteCode();
    setSettingsMsg(null);
    try {
      await updateDoc(doc(db, 'communities', activeCommunity.communityId), {
        inviteCode: nextCode,
        updatedAt: serverTimestamp(),
      });
      void syncGroupInviteDoc({
        communityId: activeCommunity.communityId,
        inviteCode: nextCode,
        name: activeCommunity.name,
        description: activeCommunity.description,
        kind: activeCommunity.kind,
        iconColor: activeCommunity.iconColor,
        photoURL: activeCommunity.photoURL,
        ownerUid: activeCommunity.ownerUid,
        isPublic: activeCommunity.isPublic,
        joinMode: activeCommunity.joinMode || 'open',
        memberCount: activeCommunity.memberCount,
      });
      if (oldCode && oldCode !== nextCode) {
        void deleteDoc(doc(db, 'groupInvites', oldCode)).catch(() => {});
      }
      setActiveCommunity((prev) => (prev ? { ...prev, inviteCode: nextCode } : prev));
      setSettingsMsg({ kind: 'ok', text: 'New invite link generated.' });
      setInviteStatusMsg('New invite link generated. Old link no longer works.');
      window.setTimeout(() => setInviteStatusMsg(null), 2600);
    } catch (err) {
      setSettingsMsg({
        kind: 'err',
        text: isPermissionDeniedError(err)
          ? 'Updating invite codes requires the latest database rules to be published.'
          : 'Could not regenerate invite code.',
      });
    }
  };

  const handleStartLive = async (e: FormEvent) => {
    e.preventDefault();
    if (!activeCommunity || !isAdmin || !uid) return;
    const title = (liveTitleDraft.trim() || `${activeCommunity.name} Live`).slice(0, 80);
    setLiveBusy(true);
    setLiveError(null);
    try {
      await updateDoc(doc(db, 'communities', activeCommunity.communityId), {
        isLive: true,
        liveTitle: title,
        liveStartedBy: uid,
        liveStartedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setActiveCommunity((prev) =>
        prev
          ? { ...prev, isLive: true, liveTitle: title, liveStartedBy: uid }
          : prev,
      );
      setShowGoLiveModal(false);
      setLiveTitleDraft('');
      setLiveRoomOpen(true);
    } catch (err) {
      if (isPermissionDeniedError(err)) {
        setLiveError(
          'Going live requires the latest database rules to be published in Firebase Console.',
        );
      } else {
        setLiveError(err instanceof Error ? err.message : 'Unable to start live session.');
      }
    } finally {
      setLiveBusy(false);
    }
  };

  const handleEndLive = async () => {
    if (!activeCommunity || !isAdmin) return;
    setLiveBusy(true);
    stopLocalLiveStream();
    try {
      await updateDoc(doc(db, 'communities', activeCommunity.communityId), {
        isLive: false,
        liveTitle: '',
        liveStartedBy: null,
        liveStartedAt: null,
        updatedAt: serverTimestamp(),
      });
      setActiveCommunity((prev) =>
        prev ? { ...prev, isLive: false, liveTitle: '', liveStartedBy: '' } : prev,
      );
      setLiveRoomOpen(false);
    } catch (err) {
      setMsgError(
        isPermissionDeniedError(err)
          ? 'Ending live requires the latest database rules to be published in Firebase Console.'
          : 'Unable to end live session.',
      );
    } finally {
      setLiveBusy(false);
    }
  };

  return (
    <div className="flex h-full overflow-hidden bg-[var(--bg)]">
      {/* Directory Sidebar */}
      <aside className={`${activeCommunity ? 'hidden md:flex' : 'flex'} h-full w-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface)] md:w-80`}>
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight">{headingMeta.title}</h1>
            <p className="text-[11px] text-[var(--text-muted)]">{headingMeta.subtitle}</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              const preferred =
                tab === 'group' || tab === 'community' || tab === 'channel'
                  ? tab
                  : defaultKind || 'group';
              setNewKind(preferred);
              setNewSendPermission(preferred === 'channel' ? 'admins' : 'everyone');
              setShowCreate(true);
            }}
            aria-label={headingMeta.createLabel}
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-fg)]"
          >
            <Plus className="h-5 w-5" />
          </button>
        </div>

        <div className="flex gap-1 overflow-x-auto border-b border-[var(--border-subtle)] px-3 py-2">
          {([
            ['all', 'All'],
            ['group', 'Groups'],
            ['community', 'Communities'],
            ['channel', 'Channels'],
            ['discover', 'Discover'],
          ] as Array<[SpaceTab, string]>).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => handleTabChange(id)}
              className={`min-h-[32px] shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[11px] font-semibold transition ${
                tab === id
                  ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Quick Create Buttons for Group, Community & Channel */}
        <div className="grid grid-cols-3 gap-1.5 border-b border-[var(--border-subtle)] px-3 py-2">
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setNewKind('group');
              setShowCreate(true);
            }}
            className="flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] py-1.5 text-[11px] font-semibold text-[var(--text)] hover:border-[#39E879]"
          >
            <MessageSquare className="h-3 w-3 text-[#39E879]" />
            Group
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setNewKind('community');
              setShowCreate(true);
            }}
            className="flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] py-1.5 text-[11px] font-semibold text-[var(--text)] hover:border-[#60A5FA]"
          >
            <Users className="h-3 w-3 text-[#60A5FA]" />
            Community
          </button>
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              setNewKind('channel');
              setShowCreate(true);
            }}
            className="flex items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--bg)] py-1.5 text-[11px] font-semibold text-[var(--text)] hover:border-[#00C8D7]"
          >
            <Megaphone className="h-3 w-3 text-[#00C8D7]" />
            Channel
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <p className="py-10 text-center text-sm text-[var(--text-muted)]">Loading…</p>
          ) : filteredSpaces.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <Users className="mx-auto h-9 w-9 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-3 font-display text-base font-semibold">
                {tab === 'group'
                  ? 'No groups yet'
                  : tab === 'community'
                    ? 'No communities yet'
                    : tab === 'channel'
                      ? 'No channels yet'
                      : 'Nothing here yet'}
              </p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Choose Group, Community, or Channel to create a new space and invite members.
              </p>
              <button
                type="button"
                onClick={() => {
                  setNewKind(tab === 'channel' ? 'channel' : tab === 'community' ? 'community' : 'group');
                  setShowCreate(true);
                }}
                className="mt-4 inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
              >
                <Plus className="h-3.5 w-3.5" /> Create {tab === 'channel' ? 'Channel' : tab === 'community' ? 'Community' : 'Group'}
              </button>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {filteredSpaces.map((c) => {
                const meta = getKindMeta(c.kind);
                const KindIcon = meta.Icon;
                const isJoined = joinedIdSet.has(c.communityId);
                return (
                  <li key={c.communityId}>
                    <button
                      type="button"
                      onClick={() => {
                        setMsgError(null);
                        setMemberActionMsg(null);
                        setActiveCommunity(c);
                      }}
                      className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition ${
                        activeCommunity?.communityId === c.communityId
                          ? 'bg-[var(--surface-2)]'
                          : 'hover:bg-[var(--surface-2)]/60'
                      }`}
                    >
                      <SpaceAvatar space={c} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-semibold">{c.name}</p>
                          {c.isLive && (
                            <span className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-rose-400">
                              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                              Live
                            </span>
                          )}
                          {!c.isPublic && <Lock className="h-3 w-3 shrink-0 text-[var(--text-muted)]" />}
                        </div>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">
                          {meta.label} · <span className="tabular-nums">{c.memberCount}</span> member{c.memberCount === 1 ? '' : 's'}
                          {isJoined ? ' · Joined' : ''}
                        </p>
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Active Workspace */}
      <section className={`${activeCommunity ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
        {!activeCommunity ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
            {resolvingInvite ? (
              <p className="text-sm text-[var(--text-muted)]">Opening invite link…</p>
            ) : inviteLookupError ? (
              <div className="max-w-md space-y-3 rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-5">
                <Lock className="mx-auto h-8 w-8 text-[var(--danger)]" />
                <p className="font-display text-base font-bold">Could not open invite link</p>
                <p className="text-xs text-[var(--text-muted)]">{inviteLookupError}</p>
                <button
                  type="button"
                  onClick={() => setInviteLookupError(null)}
                  className="rounded-xl border border-[var(--border)] px-4 py-2 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  Dismiss
                </button>
              </div>
            ) : (
              <>
                <Users className="h-10 w-10 text-[var(--accent-2)]" aria-hidden="true" />
                <h2 className="mt-3 font-display text-xl font-bold">{headingMeta.title}</h2>
                <p className="mt-1 max-w-sm text-sm text-[var(--text-muted)]">
                  Create private or public groups, broadcast channels, and communities with profile photos, admin controls, shareable invite links, and live rooms.
                </p>
              </>
            )}
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setNewKind('group');
                  setCreateStep(1);
                  setShowCreate(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
              >
                <MessageSquare className="h-4 w-4" /> New Group
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewKind('community');
                  setShowCreate(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
              >
                <Users className="h-4 w-4 text-[#60A5FA]" /> New Community
              </button>
              <button
                type="button"
                onClick={() => {
                  setNewKind('channel');
                  setShowCreate(true);
                }}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
              >
                <Megaphone className="h-4 w-4 text-[#00C8D7]" /> New Channel
              </button>
            </div>
          </div>
        ) : !membership ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
            <button
              type="button"
              onClick={() => setActiveCommunity(null)}
              className="mb-6 inline-flex items-center gap-1.5 text-sm text-[var(--text-muted)] md:hidden"
            >
              <ArrowLeft className="h-4 w-4" /> Back
            </button>
            <div className="mb-4">
              <SpaceAvatar space={activeCommunity} size="lg" />
            </div>
            <p className="text-xs font-semibold text-[var(--accent)]">{activeKindMeta.label}</p>
            <h2 className="mt-1 font-display text-2xl font-bold">{activeCommunity.name}</h2>
            {activeCommunity.description && (
              <p className="mt-2 max-w-md text-sm text-[var(--text-muted)]">
                <LinkifiedText text={activeCommunity.description} />
              </p>
            )}
            <p className="mt-3 text-xs text-[var(--text-muted)]">
              {!inviteModeUnknown
                ? `${activeCommunity.memberCount} member${activeCommunity.memberCount === 1 ? '' : 's'}`
                : 'Private invite'}
              {activeCommunity.inviteCode ? ` · Code: ${activeCommunity.inviteCode}` : ''}
              {inviteModeUnknown
                ? ' · Direct join or admin approval'
                : activeCommunity.joinMode === 'approval'
                  ? ' · Admin approval required'
                  : ' · Anyone with link can join'}
            </p>
            {joinFeedback && (
              <p
                role="alert"
                className={`mt-4 max-w-md rounded-xl px-4 py-2.5 text-xs ${
                  joinFeedback.kind === 'ok'
                    ? 'bg-[var(--accent)]/12 text-[var(--accent)]'
                    : 'bg-[var(--danger-bg)] text-[var(--danger)]'
                }`}
              >
                {joinFeedback.text}
              </p>
            )}
            {myJoinRequest ? (
              <div className="mt-5 flex flex-col items-center gap-2.5">
                <div className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-5 py-3 text-xs font-semibold text-[var(--accent)]">
                  Request sent · Waiting for admin approval
                </div>
                <button
                  type="button"
                  disabled={joinBusy}
                  onClick={() => void handleCancelJoinRequest(activeCommunity)}
                  className="text-xs font-medium text-[var(--text-muted)] hover:text-[var(--danger)]"
                >
                  Cancel Request
                </button>
              </div>
            ) : inviteModeUnknown ? (
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  disabled={joinBusy}
                  onClick={() => void handleJoin(activeCommunity, true, 'open')}
                  className="min-h-[46px] rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-60"
                >
                  {joinBusy ? 'Please wait…' : `Join ${activeKindMeta.label}`}
                </button>
                <button
                  type="button"
                  disabled={joinBusy}
                  onClick={() => void handleJoin(activeCommunity, true, 'approval')}
                  className="min-h-[46px] rounded-xl border border-[var(--accent)]/50 bg-[var(--accent)]/10 px-5 text-sm font-semibold text-[var(--accent)] disabled:opacity-60"
                >
                  Request to Join
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={joinBusy}
                onClick={() => void handleJoin(activeCommunity, Boolean(targetInviteCode || targetInviteId))}
                className="mt-6 min-h-[46px] rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-60"
              >
                {joinBusy
                  ? 'Please wait…'
                  : activeCommunity.joinMode === 'approval'
                    ? `Request to Join ${activeKindMeta.label}`
                    : `Join ${activeKindMeta.label}`}
              </button>
            )}
          </div>
        ) : (
          <>
            <header className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveCommunity(null)}
                  aria-label="Back to list"
                  className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-[var(--surface-2)] md:hidden"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div className="hidden sm:block">
                  <SpaceAvatar space={activeCommunity} size="sm" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate font-display text-base font-bold">{activeCommunity.name}</p>
                    <span className="shrink-0 rounded-md bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                      {activeKindMeta.label}
                    </span>
                    {activeCommunity.isLive && (
                      <button
                        type="button"
                        onClick={() => setLiveRoomOpen(true)}
                        className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-400"
                      >
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-rose-400" />
                        Live
                      </button>
                    )}
                  </div>
                  <p className="truncate text-[11px] text-[var(--text-muted)]">
                    {activeCommunity.isPublic ? 'Public' : 'Private'} · {members.length} member{members.length === 1 ? '' : 's'} · {activeChannel?.type === 'announcement' ? 'Admins post' : 'Everyone posts'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                {activeCommunity.isLive ? (
                  <button
                    type="button"
                    onClick={() => setLiveRoomOpen(true)}
                    title="Join live room"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-rose-500/20 px-2.5 text-xs font-semibold text-rose-400 hover:bg-rose-500/30"
                  >
                    <Radio className="h-3.5 w-3.5 animate-pulse" />
                    <span className="hidden lg:inline">Live</span>
                  </button>
                ) : isAdmin ? (
                  <button
                    type="button"
                    onClick={() => {
                      setLiveError(null);
                      setLiveTitleDraft(`${activeCommunity.name} Live`);
                      setShowGoLiveModal(true);
                    }}
                    title="Go Live"
                    aria-label="Go Live"
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-2.5 text-xs font-semibold text-rose-400 hover:border-rose-400/50 hover:bg-rose-500/10"
                  >
                    <Radio className="h-3.5 w-3.5" />
                    <span className="hidden lg:inline">Go Live</span>
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() => void openInviteModal()}
                  title="Share invite link"
                  aria-label="Share invite link"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-2.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  {copiedInvite ? <Check className="h-3.5 w-3.5 text-[#39E879]" /> : <Share2 className="h-3.5 w-3.5" />}
                  <span className="hidden lg:inline">{copiedInvite ? 'Copied' : 'Invite'}</span>
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={openSpaceSettings}
                    title={`${activeKindMeta.label} settings`}
                    aria-label={`${activeKindMeta.label} settings`}
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] hover:bg-[var(--surface-2)]"
                  >
                    <Settings className="h-4 w-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowMembers((v) => !v)}
                  className={`relative inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border px-2.5 text-xs font-semibold transition ${
                    showMembers
                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                      : 'border-[var(--border)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">{members.length}</span>
                  {isAdmin && joinRequests.length > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[9px] font-bold text-black">
                      {joinRequests.length}
                    </span>
                  )}
                </button>
                {membership.role !== 'owner' && (
                  <button
                    type="button"
                    onClick={() => void handleLeave()}
                    aria-label="Leave"
                    title="Leave"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                )}
              </div>
            </header>

            {inviteStatusMsg && (
              <div className="border-b border-[var(--border-subtle)] bg-[var(--accent)]/10 px-4 py-1.5 text-center text-xs font-medium text-[var(--accent)]">
                {inviteStatusMsg}
              </div>
            )}

            {activeCommunity.isLive && !liveRoomOpen && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs">
                <div className="flex items-center gap-2 text-rose-300">
                  <Radio className="h-4 w-4 animate-pulse text-rose-400" />
                  <span className="font-semibold">LIVE NOW:</span>
                  <span className="truncate">{activeCommunity.liveTitle || `${activeCommunity.name} Live`}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLiveRoomOpen(true)}
                    className="rounded-lg bg-rose-500 px-3 py-1 text-[11px] font-bold text-white hover:bg-rose-400"
                  >
                    Join Live
                  </button>
                  {isAdmin && (
                    <button
                      type="button"
                      disabled={liveBusy}
                      onClick={() => void handleEndLive()}
                      className="rounded-lg border border-rose-400/50 px-2.5 py-1 text-[11px] font-semibold text-rose-300 hover:bg-rose-500/20"
                    >
                      End Live
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Sub-rooms bar (shown when multiple rooms or staff can add one) */}
            {(channels.length > 1 || isStaff) && (
              <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-2">
                {channels.map((ch) => (
                  <button
                    key={ch.channelId}
                    type="button"
                    onClick={() => setActiveChannel(ch)}
                    className={`inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap ${
                      activeChannel?.channelId === ch.channelId
                        ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                        : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                    }`}
                  >
                    {ch.type === 'announcement' ? <Megaphone className="h-3.5 w-3.5" /> : <Hash className="h-3.5 w-3.5" />}
                    {ch.name}
                  </button>
                ))}
                {isStaff && (
                  <button
                    type="button"
                    onClick={() => setShowNewChannel(true)}
                    aria-label="Add room"
                    title="Add room"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )}

            <div className="relative flex min-h-0 flex-1 overflow-hidden">
              {/* Message Feed */}
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {channelMessages.length === 0 ? (
                    <p className="py-12 text-center text-sm text-[var(--text-muted)]">
                      No messages in #{activeChannel?.name || 'chat'} yet.
                      {isAdmin ? ' Tap Members above to add people.' : ''}
                    </p>
                  ) : (
                    channelMessages.map((m) => {
                      const isMine = m.senderUid === uid;
                      const attSrc = m.attachment?.downloadUrl || m.attachment?.dataUrl;
                      return (
                        <div
                          key={m.messageId}
                          className={`max-w-[85%] rounded-2xl border px-4 py-3 sm:max-w-[70%] ${
                            isMine
                              ? 'ml-auto border-[#39E879]/25 bg-[#123022] text-white'
                              : 'border-[var(--border-subtle)] bg-[var(--surface)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-3 text-xs">
                            <span className="font-semibold">
                              {isMine ? 'You' : m.senderDisplayName}{' '}
                              {!isMine && <span className="font-normal text-[var(--text-muted)]">@{m.senderUsername}</span>}
                            </span>
                            <span className={`font-mono-tabular text-[10px] ${isMine ? 'text-white/60' : 'text-[var(--text-muted)]'}`}>
                              {formatMessageTime(toMillisSafe(m.createdAt))}
                            </span>
                          </div>
                          {m.attachment && attSrc && m.attachment.category === 'photo' && (
                            <button
                              type="button"
                              onClick={() => setLightboxUrl({ url: attSrc, name: m.attachment!.name })}
                              className="mt-2 block overflow-hidden rounded-xl"
                            >
                              <img src={attSrc} alt={m.attachment.name} className="max-h-64 w-auto rounded-xl object-cover" />
                            </button>
                          )}
                          {m.attachment && m.attachment.category !== 'photo' && (
                            <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-black/20 px-2.5 py-2 text-xs">
                              <div className="flex min-w-0 items-center gap-2">
                                <FileText className="h-4 w-4 shrink-0 text-[#00C8D7]" />
                                <div className="min-w-0">
                                  <p className="truncate font-semibold">{m.attachment.name}</p>
                                  <p className="text-[10px] opacity-75">{formatBytes(m.attachment.size)}</p>
                                </div>
                              </div>
                              {attSrc && (
                                <a
                                  href={attSrc}
                                  download={m.attachment.name}
                                  aria-label={`Download ${m.attachment.name}`}
                                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-current/20"
                                >
                                  <Download className="h-3.5 w-3.5" />
                                </a>
                              )}
                            </div>
                          )}
                          {m.text && <p className="mt-1 whitespace-pre-wrap break-words text-sm">{m.text}</p>}
                        </div>
                      );
                    })
                  )}
                  <div ref={messagesEndRef} />
                </div>

                {msgError && (
                  <p role="alert" className="mx-3 mb-1 rounded-lg bg-[var(--danger-bg)] px-3 py-1.5 text-xs text-[var(--danger)]">
                    {msgError}
                  </p>
                )}

                <form onSubmit={handleSendChannelMessage} className="flex items-center gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface)] p-3 pb-safe">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,.pdf,.txt,.csv,.doc,.docx,.zip"
                    className="hidden"
                    onChange={(e) => void handleAttachPhoto(e.target.files?.[0] || null)}
                  />
                  <button
                    type="button"
                    disabled={!canPostHere || uploadingPhoto}
                    onClick={() => fileInputRef.current?.click()}
                    aria-label="Attach photo or file"
                    title="Attach photo or file"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--accent)] disabled:opacity-40"
                  >
                    <ImageIcon className="h-4 w-4" />
                  </button>
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    disabled={!canPostHere || uploadingPhoto}
                    placeholder={
                      uploadingPhoto
                        ? 'Compressing & sending…'
                        : canPostHere
                          ? `Message #${activeChannel?.name || 'chat'}…`
                          : 'Only admins and moderators can post in this channel.'
                    }
                    className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={!canPostHere || !draft.trim() || sendingMsg || uploadingPhoto}
                    aria-label="Send message"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              </div>

              {/* Members & Add Member Drawer */}
              {showMembers && (
                <aside className="absolute inset-y-0 right-0 z-20 flex w-72 max-w-full flex-col border-l border-[var(--border-subtle)] bg-[var(--surface)] shadow-2xl lg:static lg:shadow-none">
                  <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3">
                    <h3 className="flex items-center gap-1.5 text-xs font-bold">
                      <Shield className="h-3.5 w-3.5 text-[var(--accent)]" />
                      Members ({members.length})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setShowMembers(false)}
                      aria-label="Close members panel"
                      className="rounded-lg p-1 hover:bg-[var(--surface-2)]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>

                  <div className="flex-1 overflow-y-auto p-3 space-y-4">
                    {/* Share Invite Link (available to ALL members) */}
                    <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="flex items-center gap-1.5 text-xs font-semibold">
                          <Share2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                          Invite Link
                        </p>
                        <span className="text-[10px] text-[var(--text-muted)]">
                          {activeCommunity.joinMode === 'approval' ? 'Approval required' : 'Auto-join'}
                        </span>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopyRawLink()}
                          className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] font-semibold hover:border-[var(--accent)]"
                        >
                          {copiedInvite ? <Check className="h-3.5 w-3.5 text-[#39E879]" /> : <Copy className="h-3.5 w-3.5" />}
                          {copiedInvite ? 'Copied' : 'Copy Link'}
                        </button>
                        <button
                          type="button"
                          onClick={() => void openInviteModal()}
                          className="inline-flex min-h-[34px] flex-1 items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-2 text-[11px] font-semibold text-[var(--accent-fg)]"
                        >
                          <Send className="h-3 w-3" />
                          Send
                        </button>
                      </div>
                    </div>

                    {/* Pending Join Requests (Owner & Admins) */}
                    {isAdmin && joinRequests.length > 0 && (
                      <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 space-y-2">
                        <p className="text-xs font-bold text-amber-400">
                          Join Requests ({joinRequests.length})
                        </p>
                        <ul className="space-y-2">
                          {joinRequests.map((req) => (
                            <li key={req.uid} className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2 text-xs">
                              <div className="min-w-0">
                                <p className="truncate font-semibold">{req.displayName}</p>
                                <p className="truncate text-[10px] text-[var(--text-muted)]">@{req.username}</p>
                              </div>
                              <div className="mt-2 flex gap-1.5">
                                <button
                                  type="button"
                                  disabled={requestActionUid === req.uid}
                                  onClick={() => void handleApproveJoinRequest(req)}
                                  className="min-h-[30px] flex-1 rounded-md bg-[var(--accent)] px-2 text-[11px] font-semibold text-[var(--accent-fg)] disabled:opacity-50"
                                >
                                  Approve
                                </button>
                                <button
                                  type="button"
                                  disabled={requestActionUid === req.uid}
                                  onClick={() => void handleRejectJoinRequest(req)}
                                  className="min-h-[30px] flex-1 rounded-md border border-[var(--border)] px-2 text-[11px] font-semibold text-[var(--text-muted)] hover:text-[var(--danger)] disabled:opacity-50"
                                >
                                  Decline
                                </button>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* Add Member Box (Owner & Admins) */}
                    {isAdmin && (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                          <UserPlus className="h-3.5 w-3.5 text-[#39E879]" />
                          Add Member by @username
                        </p>
                        <form onSubmit={handleSearchAddMembers} className="flex gap-1.5">
                          <input
                            type="text"
                            value={memberQuery}
                            onChange={(e) => setMemberQuery(e.target.value)}
                            placeholder="@username or name"
                            className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
                          />
                          <button
                            type="submit"
                            disabled={searchingMembers}
                            aria-label="Search users"
                            className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-fg)]"
                          >
                            <Search className="h-3.5 w-3.5" />
                          </button>
                        </form>
                        {memberActionMsg && (
                          <p className="mt-2 text-[11px] text-[var(--accent)]">{memberActionMsg}</p>
                        )}
                        {memberSearchResults.length > 0 && (
                          <ul className="mt-2 space-y-1.5">
                            {memberSearchResults.map((u) => (
                              <li key={u.uid} className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-2 text-xs">
                                <div className="min-w-0">
                                  <p className="truncate font-semibold">{u.displayName}</p>
                                  <p className="truncate text-[10px] text-[var(--text-muted)]">@{u.username}</p>
                                </div>
                                <button
                                  type="button"
                                  disabled={addingUid === u.uid}
                                  onClick={() => void handleAddMemberToActive(u)}
                                  className="shrink-0 rounded-md bg-[var(--accent)] px-2.5 py-1 text-[11px] font-semibold text-[var(--accent-fg)] disabled:opacity-50"
                                >
                                  {addingUid === u.uid ? 'Adding…' : 'Add'}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    )}

                    {/* Current Members */}
                    <ul className="space-y-2">
                      {members.map((m) => (
                        <li key={m.uid} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-2.5 text-xs">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="truncate font-semibold">{m.displayName}</p>
                              <p className="truncate text-[11px] text-[var(--text-muted)]">@{m.username}</p>
                            </div>
                            <span className="shrink-0 rounded-md bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-semibold capitalize text-[var(--text-muted)]">
                              {m.role}
                            </span>
                          </div>
                          {isAdmin && m.role !== 'owner' && m.uid !== uid && (
                            <div className="mt-2 flex items-center gap-1.5">
                              <select
                                aria-label={`Change role for @${m.username}`}
                                value={m.role}
                                onChange={(e) => void handleRoleChange(m, e.target.value as CommunityRole)}
                                className="min-w-0 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2 py-1 text-[11px]"
                              >
                                <option value="member">member</option>
                                <option value="moderator">moderator</option>
                                <option value="admin">admin</option>
                              </select>
                              <button
                                type="button"
                                onClick={() => void handleRemoveMember(m)}
                                aria-label={`Remove @${m.username}`}
                                title="Remove member"
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  </div>
                </aside>
              )}
            </div>
          </>
        )}
      </section>

      {/* Create Group / Channel / Community Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCreateSpace}
            role="dialog"
            aria-modal="true"
            className="max-h-[90dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-lg font-bold">
                  {newKind === 'group' && createStep === 1
                    ? 'New Group · Select Members'
                    : `Create ${newKind === 'group' ? 'Group' : newKind === 'channel' ? 'Channel' : 'Community'}`}
                </h2>
                {newKind === 'group' && (
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Step {createStep} of 2 {selectedInitMembers.length > 0 ? `· ${selectedInitMembers.length} selected` : ''}
                  </p>
                )}
              </div>
              <button type="button" onClick={() => { setShowCreate(false); setCreateStep(1); }} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Type Selector */}
            {!(newKind === 'group' && createStep === 1) && (
            <div className="grid grid-cols-3 gap-2">
              {([
                ['group', 'Group', 'All members chat', MessageSquare],
                ['channel', 'Channel', 'Admins broadcast', Megaphone],
                ['community', 'Community', 'Multi-room hub', Users],
              ] as const).map(([kind, title, desc, Icon]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => {
                    setNewKind(kind);
                    setNewSendPermission(kind === 'channel' ? 'admins' : 'everyone');
                    if (kind !== 'group') setCreateStep(2);
                  }}
                  className={`flex flex-col items-start rounded-xl border p-3 text-left transition ${
                    newKind === kind
                      ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--text)]'
                      : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <Icon className="mb-1.5 h-4 w-4 text-[var(--accent)]" />
                  <span className="text-xs font-bold">{title}</span>
                  <span className="text-[10px] leading-tight text-[var(--text-muted)]">{desc}</span>
                </button>
              ))}
            </div>
            )}

            {/* Step 1 member selector when creating a Group */}
            {newKind === 'group' && createStep === 1 ? (
              <div className="space-y-3">
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={initMemberQuery}
                    onChange={(e) => setInitMemberQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        void handleSearchInitMembers();
                      }
                    }}
                    placeholder="Search @username or name…"
                    className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={initSearching}
                    onClick={() => void handleSearchInitMembers()}
                    className="min-h-[42px] shrink-0 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-xs font-semibold hover:border-[var(--accent)]"
                  >
                    {initSearching ? '…' : 'Search'}
                  </button>
                </div>

                {selectedInitMembers.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedInitMembers.map((u) => (
                      <span key={u.uid} className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2.5 py-1 text-xs font-semibold text-[var(--accent)]">
                        @{u.username}
                        <button
                          type="button"
                          aria-label={`Remove ${u.username}`}
                          onClick={() => setSelectedInitMembers((prev) => prev.filter((x) => x.uid !== u.uid))}
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                )}

                {initMemberResults.length > 0 ? (
                  <ul className="max-h-56 space-y-1.5 overflow-y-auto">
                    {initMemberResults.map((u) => {
                      const picked = selectedInitMembers.some((x) => x.uid === u.uid);
                      return (
                        <li key={u.uid}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedInitMembers((prev) =>
                                picked ? prev.filter((x) => x.uid !== u.uid) : [...prev, u],
                              );
                            }}
                            className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3 py-2 text-left text-xs transition hover:border-[var(--accent)]"
                          >
                            <span className="truncate">
                              <strong className="text-[var(--text)]">{u.displayName}</strong>{' '}
                              <span className="text-[var(--text-muted)]">@{u.username}</span>
                            </span>
                            <span
                              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border ${
                                picked
                                  ? 'border-[var(--accent)] bg-[var(--accent)] text-[var(--accent-fg)]'
                                  : 'border-[var(--border)]'
                              }`}
                            >
                              {picked && <Check className="h-3.5 w-3.5" />}
                            </span>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-4 py-6 text-center text-xs text-[var(--text-muted)]">
                    Search friends by @username to add them now, or tap Next to create your group and share the invite link.
                  </p>
                )}

                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCreate(false);
                      setCreateStep(1);
                    }}
                    className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreateStep(2)}
                    className="min-h-[44px] flex-1 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    {selectedInitMembers.length > 0 ? `Next (${selectedInitMembers.length})` : 'Next'}
                  </button>
                </div>
              </div>
            ) : (
              <>

            {/* Profile Photo Upload */}
            <div className="flex items-center gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <SpaceAvatar
                space={{
                  name: newName || 'New Space',
                  kind: newKind,
                  iconColor: newColor,
                  photoURL: newPhotoUrl,
                }}
                size="lg"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-xs font-semibold">Profile Photo</p>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={createPhotoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => void handlePickSpacePhoto(e.target.files?.[0], 'create')}
                  />
                  <button
                    type="button"
                    onClick={() => createPhotoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold hover:border-[var(--accent)]"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    {newPhotoUrl ? 'Change Photo' : 'Upload Photo'}
                  </button>
                  {newPhotoUrl && (
                    <button
                      type="button"
                      onClick={() => setNewPhotoUrl('')}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="com-name" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Name</label>
              <input
                id="com-name"
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                maxLength={COMMUNITY_NAME_MAX}
                placeholder={newKind === 'group' ? 'e.g. College Friends' : newKind === 'channel' ? 'e.g. HackifyPro Updates' : 'e.g. Developers Hub'}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="com-desc" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Description</label>
              <textarea
                id="com-desc"
                value={newDesc}
                onChange={(e) => setNewDesc(e.target.value)}
                maxLength={COMMUNITY_DESC_MAX}
                rows={2}
                placeholder="What is this space about?"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
              />
            </div>

            {/* Who can send messages */}
            <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="text-xs font-semibold">Who can send messages?</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewSendPermission('everyone')}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                    newSendPermission === 'everyone'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                  }`}
                >
                  Everyone
                  <span className="block text-[10px] font-normal text-[var(--text-muted)]">All members can send</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNewSendPermission('admins')}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                    newSendPermission === 'admins'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                  }`}
                >
                  Admins Only
                  <span className="block text-[10px] font-normal text-[var(--text-muted)]">Admins &amp; moderators</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Color ${hex}`}
                    onClick={() => setNewColor(hex)}
                    className={`h-6 w-6 rounded-full border-2 transition ${newColor === hex ? 'border-white scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={newPublic}
                  onChange={(e) => setNewPublic(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                {newPublic ? <Globe className="h-3.5 w-3.5 text-[#39E879]" /> : <Lock className="h-3.5 w-3.5" />}
                Public (anyone can discover)
              </label>
            </div>

            {/* Invite Link Join Mode */}
            <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="text-xs font-semibold">Joining via Invite Link</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setNewJoinMode('open')}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                    newJoinMode === 'open'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                  }`}
                >
                  Auto-Join
                  <span className="block text-[10px] font-normal text-[var(--text-muted)]">Join right away</span>
                </button>
                <button
                  type="button"
                  onClick={() => setNewJoinMode('approval')}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                    newJoinMode === 'approval'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                  }`}
                >
                  Admin Approval
                  <span className="block text-[10px] font-normal text-[var(--text-muted)]">Requests need OK</span>
                </button>
              </div>
            </div>

            {/* Optional: Add initial members right away */}
            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 space-y-2.5">
              <p className="flex items-center gap-1.5 text-xs font-semibold">
                <UserPlus className="h-3.5 w-3.5 text-[var(--accent)]" />
                Add Initial Members (optional)
              </p>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={initMemberQuery}
                  onChange={(e) => setInitMemberQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleSearchInitMembers();
                    }
                  }}
                  placeholder="Search @username or name…"
                  className="min-h-[38px] min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs"
                />
                <button
                  type="button"
                  disabled={initSearching}
                  onClick={() => void handleSearchInitMembers()}
                  className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  {initSearching ? '…' : 'Find'}
                </button>
              </div>
              {selectedInitMembers.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedInitMembers.map((u) => (
                    <span key={u.uid} className="inline-flex items-center gap-1 rounded-lg bg-[var(--accent)]/15 px-2 py-1 text-[11px] font-semibold text-[var(--accent)]">
                      @{u.username}
                      <button
                        type="button"
                        aria-label={`Remove ${u.username}`}
                        onClick={() => setSelectedInitMembers((prev) => prev.filter((x) => x.uid !== u.uid))}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
              {initMemberResults.length > 0 && (
                <ul className="max-h-36 space-y-1 overflow-y-auto">
                  {initMemberResults.map((u) => {
                    const picked = selectedInitMembers.some((x) => x.uid === u.uid);
                    return (
                      <li key={u.uid} className="flex items-center justify-between rounded-lg bg-[var(--surface)] px-2.5 py-1.5 text-xs">
                        <span className="truncate">
                          <strong>{u.displayName}</strong> <span className="text-[var(--text-muted)]">@{u.username}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedInitMembers((prev) =>
                              picked ? prev.filter((x) => x.uid !== u.uid) : [...prev, u],
                            );
                          }}
                          className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                            picked ? 'bg-[var(--surface-2)] text-[var(--text-muted)]' : 'bg-[var(--accent)] text-[var(--accent-fg)]'
                          }`}
                        >
                          {picked ? 'Added' : 'Add'}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {createError && <p className="text-xs text-[var(--danger)]">{createError}</p>}
            <div className="flex gap-2">
              {newKind === 'group' && (
                <button
                  type="button"
                  onClick={() => setCreateStep(1)}
                  className="min-h-[44px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                >
                  Back
                </button>
              )}
              <button
                type="submit"
                disabled={creating}
                className="min-h-[44px] flex-1 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
              >
                {creating
                  ? 'Creating…'
                  : `Create ${newKind === 'group' ? 'Group' : newKind === 'channel' ? 'Channel' : 'Community'}${
                      selectedInitMembers.length > 0 ? ` (${selectedInitMembers.length + 1} members)` : ''
                    }`}
              </button>
            </div>
              </>
            )}
          </form>
        </div>
      )}

      {/* New Sub-channel / Room Modal */}
      {showNewChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleCreateChannel} role="dialog" aria-modal="true" className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">New Room</h2>
              <button type="button" onClick={() => setShowNewChannel(false)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              value={chanName}
              onChange={(e) => setChanName(e.target.value)}
              placeholder="room-name"
              maxLength={CHANNEL_NAME_MAX}
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
            />
            <select
              value={chanType}
              onChange={(e) => setChanType(e.target.value as 'announcement' | 'subgroup')}
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
            >
              <option value="subgroup">Group Chat (all members can post)</option>
              <option value="announcement">Announcement Channel (staff only)</option>
            </select>
            <button type="submit" className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)]">
              Create Room
            </button>
          </form>
        </div>
      )}

      {/* Space Settings Modal (Owner & Admin) */}
      {showSettings && activeCommunity && isAdmin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setShowSettings(false)}
        >
          <form
            onSubmit={handleSaveSettings}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="max-h-[90dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">{activeKindMeta.label} Settings</h2>
              <button type="button" onClick={() => setShowSettings(false)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Profile Photo Editor */}
            <div className="flex items-center gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <SpaceAvatar
                space={{
                  name: editName || activeCommunity.name,
                  kind: activeCommunity.kind,
                  iconColor: editColor,
                  photoURL: editPhotoUrl,
                }}
                size="lg"
              />
              <div className="min-w-0 flex-1 space-y-1.5">
                <p className="text-xs font-semibold">Profile Photo</p>
                <div className="flex flex-wrap gap-2">
                  <input
                    ref={settingsPhotoInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={(e) => void handlePickSpacePhoto(e.target.files?.[0], 'settings')}
                  />
                  <button
                    type="button"
                    onClick={() => settingsPhotoInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold hover:border-[var(--accent)]"
                  >
                    <Camera className="h-3.5 w-3.5" />
                    {editPhotoUrl ? 'Change Photo' : 'Upload Photo'}
                  </button>
                  {editPhotoUrl && (
                    <button
                      type="button"
                      onClick={() => setEditPhotoUrl('')}
                      className="rounded-lg px-2.5 py-1.5 text-xs font-medium text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div>
              <label htmlFor="edit-space-name" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Name</label>
              <input
                id="edit-space-name"
                type="text"
                value={editName}
                onChange={(e) => setEditName(e.target.value)}
                maxLength={COMMUNITY_NAME_MAX}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              />
            </div>

            <div>
              <label htmlFor="edit-space-desc" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Description</label>
              <textarea
                id="edit-space-desc"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                maxLength={COMMUNITY_DESC_MAX}
                rows={2}
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
              />
            </div>

            {/* Who can send messages */}
            {activeChannel && (
              <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                <p className="text-xs font-semibold">Who can send messages in #{activeChannel.name}?</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditSendPermission('everyone')}
                    className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                      editSendPermission === 'everyone'
                        ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    Everyone
                    <span className="block text-[10px] font-normal text-[var(--text-muted)]">All members can send</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditSendPermission('admins')}
                    className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                      editSendPermission === 'admins'
                        ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                        : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                    }`}
                  >
                    Admins Only
                    <span className="block text-[10px] font-normal text-[var(--text-muted)]">Admins &amp; moderators</span>
                  </button>
                </div>
              </div>
            )}

            {/* Icon color + Public/Private visibility */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                {COLOR_SWATCHES.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Color ${hex}`}
                    onClick={() => setEditColor(hex)}
                    className={`h-6 w-6 rounded-full border-2 transition ${editColor === hex ? 'border-white scale-110' : 'border-transparent'}`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
              <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={editPublic}
                  onChange={(e) => setEditPublic(e.target.checked)}
                  className="accent-[var(--accent)]"
                />
                {editPublic ? <Globe className="h-3.5 w-3.5 text-[#39E879]" /> : <Lock className="h-3.5 w-3.5" />}
                Public (anyone can discover)
              </label>
            </div>

            {/* Invite Link Join Mode (Auto-Join vs Admin Approval) */}
            <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="text-xs font-semibold">When someone opens the invite link</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setEditJoinMode('open')}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                    editJoinMode === 'open'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                  }`}
                >
                  Auto-Join
                  <span className="block text-[10px] font-normal text-[var(--text-muted)]">Add automatically</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditJoinMode('approval')}
                  className={`rounded-lg border px-3 py-2 text-left text-xs font-semibold transition ${
                    editJoinMode === 'approval'
                      ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                      : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                  }`}
                >
                  Admin Approval
                  <span className="block text-[10px] font-normal text-[var(--text-muted)]">Send join request</span>
                </button>
              </div>
              <p className="text-[10px] text-[var(--text-muted)]">
                Any member can share the invite link. Admins can approve or decline requests inside the Members panel.
              </p>
            </div>

            {/* Invite Link Management */}
            <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold">Shareable Invite Link</p>
                <span className="font-mono-tabular text-[10px] text-[var(--text-muted)]">Code: {activeCommunity.inviteCode}</span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={buildInviteUrl(activeCommunity)}
                  className="min-h-[36px] min-w-0 flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[11px] text-[var(--text-muted)]"
                />
                <button
                  type="button"
                  onClick={() => void handleCopyRawLink()}
                  className="inline-flex h-9 shrink-0 items-center gap-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  {copiedInvite ? <Check className="h-3.5 w-3.5 text-[#39E879]" /> : <Copy className="h-3.5 w-3.5" />}
                  Copy
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Share Link
                </button>
                <button
                  type="button"
                  onClick={() => void handleRegenerateInvite()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reset Link
                </button>
              </div>
            </div>

            {/* Live Session Shortcut */}
            <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 p-3">
              <div className="flex items-center gap-2">
                <Radio className={`h-4 w-4 text-rose-400 ${activeCommunity.isLive ? 'animate-pulse' : ''}`} />
                <div>
                  <p className="text-xs font-semibold text-[var(--text)]">
                    {activeCommunity.isLive ? 'Live session active' : 'Live session'}
                  </p>
                  <p className="text-[10px] text-[var(--text-muted)]">
                    {activeCommunity.isLive ? activeCommunity.liveTitle || 'Streaming now' : 'Start a live room with chat'}
                  </p>
                </div>
              </div>
              {activeCommunity.isLive ? (
                <button
                  type="button"
                  disabled={liveBusy}
                  onClick={() => void handleEndLive()}
                  className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
                >
                  End Live
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setShowSettings(false);
                    setLiveError(null);
                    setLiveTitleDraft(`${activeCommunity.name} Live`);
                    setShowGoLiveModal(true);
                  }}
                  className="rounded-lg bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-400"
                >
                  Go Live
                </button>
              )}
            </div>

            {settingsMsg && (
              <p
                role="alert"
                className={`rounded-lg px-3 py-2 text-xs ${
                  settingsMsg.kind === 'ok'
                    ? 'bg-[var(--accent)]/12 text-[var(--accent)]'
                    : 'bg-[var(--danger-bg)] text-[var(--danger)]'
                }`}
              >
                {settingsMsg.text}
              </p>
            )}

            <button
              type="submit"
              disabled={savingSettings}
              className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              {savingSettings ? 'Saving…' : 'Save Settings'}
            </button>
          </form>
        </div>
      )}

      {/* Go Live Setup Modal */}
      {showGoLiveModal && activeCommunity && isAdmin && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setShowGoLiveModal(false)}
        >
          <form
            onSubmit={handleStartLive}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5"
          >
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                <Radio className="h-5 w-5 text-rose-400" />
                Go Live
              </h2>
              <button type="button" onClick={() => setShowGoLiveModal(false)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-[var(--text-muted)]">
              Start a live session in <strong>{activeCommunity.name}</strong>. Members will see a live badge, can join the live room, and chat in real time.
            </p>
            <input
              type="text"
              value={liveTitleDraft}
              onChange={(e) => setLiveTitleDraft(e.target.value)}
              maxLength={80}
              placeholder="Live session title"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
            />
            {liveError && (
              <p role="alert" className="rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">
                {liveError}
              </p>
            )}
            <button
              type="submit"
              disabled={liveBusy}
              className="min-h-[44px] w-full rounded-xl bg-rose-500 text-sm font-semibold text-white hover:bg-rose-400 disabled:opacity-50"
            >
              {liveBusy ? 'Starting…' : 'Start Live Now'}
            </button>
          </form>
        </div>
      )}

      {/* Live Room Overlay (Honest host camera/mic preview + synced live chat) */}
      {liveRoomOpen && activeCommunity && activeCommunity.isLive && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#080D0B] text-white">
          <div className="flex items-center justify-between border-b border-white/10 bg-black/50 px-4 py-3 pt-safe">
            <div className="flex min-w-0 items-center gap-3">
              <SpaceAvatar space={activeCommunity} size="sm" />
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="inline-flex shrink-0 items-center gap-1 rounded bg-rose-500 px-1.5 py-0.5 text-[10px] font-bold uppercase text-white">
                    <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-white" />
                    Live
                  </span>
                  <p className="truncate font-display text-sm font-bold">{activeCommunity.liveTitle || activeCommunity.name}</p>
                </div>
                <p className="truncate text-[11px] text-white/65">{activeCommunity.name} · {members.length} members</p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyInvite()}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-white/20 px-3 text-xs font-semibold hover:bg-white/10"
              >
                <Share2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Invite</span>
              </button>
              {isAdmin && (
                <button
                  type="button"
                  disabled={liveBusy}
                  onClick={() => void handleEndLive()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-rose-500 px-3 text-xs font-semibold text-white hover:bg-rose-400"
                >
                  <Square className="h-3 w-3 fill-current" />
                  End Live
                </button>
              )}
              <button
                type="button"
                onClick={() => setLiveRoomOpen(false)}
                aria-label="Minimize live room"
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-white/20 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-1 flex-col md:flex-row">
            {/* Stage */}
            <div className="relative flex min-h-[240px] flex-1 flex-col items-center justify-center bg-black p-4">
              {isLiveHost ? (
                localMediaError ? (
                  <div className="max-w-sm space-y-2 text-center">
                    <div className="mx-auto flex justify-center">
                      <SpaceAvatar space={activeCommunity} size="xl" />
                    </div>
                    <p className="text-sm font-semibold">Live Session Active</p>
                    <p className="text-xs text-white/70">{localMediaError}</p>
                  </div>
                ) : (
                  <video
                    ref={localVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`max-h-[65dvh] w-full max-w-2xl rounded-2xl border border-white/10 bg-[#0d1411] object-cover ${
                      hostCamOn ? '' : 'opacity-20'
                    }`}
                  />
                )
              ) : (
                <div className="max-w-sm space-y-3 text-center">
                  <div className="mx-auto flex justify-center">
                    <SpaceAvatar space={activeCommunity} size="xl" />
                  </div>
                  <p className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/20 px-3 py-1 text-xs font-semibold text-rose-300">
                    <Radio className="h-3.5 w-3.5 animate-pulse" />
                    Live session in progress
                  </p>
                  <p className="text-xs text-white/70">
                    Live video broadcast is local to the host device on this build. Join the live chat on the side to interact in real time.
                  </p>
                </div>
              )}

              {isLiveHost && !localMediaError && (
                <div className="absolute bottom-5 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-2xl border border-white/15 bg-black/75 px-4 py-2 backdrop-blur-md">
                  <button
                    type="button"
                    onClick={toggleHostMic}
                    aria-label={hostMicOn ? 'Mute microphone' : 'Unmute microphone'}
                    className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                      hostMicOn ? 'bg-white/15 text-white' : 'bg-rose-500 text-white'
                    }`}
                  >
                    {hostMicOn ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                  </button>
                  <button
                    type="button"
                    onClick={toggleHostCam}
                    aria-label={hostCamOn ? 'Turn camera off' : 'Turn camera on'}
                    className={`flex h-10 w-10 items-center justify-center rounded-xl transition ${
                      hostCamOn ? 'bg-white/15 text-white' : 'bg-rose-500 text-white'
                    }`}
                  >
                    {hostCamOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
                  </button>
                </div>
              )}
            </div>

            {/* Synced Live Chat Panel */}
            <aside className="flex h-72 w-full flex-col border-t border-white/10 bg-[#0d1411] md:h-auto md:w-80 md:border-l md:border-t-0">
              <div className="border-b border-white/10 px-4 py-2.5 text-xs font-semibold text-white/80">
                Live Chat · #{activeChannel?.name || 'chat'}
              </div>
              <div className="flex-1 space-y-2 overflow-y-auto p-3 text-xs">
                {channelMessages.slice(-40).map((m) => (
                  <div key={`live_${m.messageId}`} className="rounded-lg bg-white/5 px-2.5 py-1.5">
                    <span className="font-semibold text-[#39E879]">{m.senderUid === uid ? 'You' : m.senderDisplayName}: </span>
                    <span className="text-white/90">
                      <LinkifiedText text={m.text} variant="outgoing" />
                    </span>
                  </div>
                ))}
                {channelMessages.length === 0 && (
                  <p className="py-6 text-center text-white/45">Say hello in the live chat…</p>
                )}
              </div>
              <form onSubmit={handleSendChannelMessage} className="flex items-center gap-2 border-t border-white/10 p-2.5 pb-safe">
                <input
                  type="text"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  disabled={!canPostHere}
                  placeholder={canPostHere ? 'Write a live message…' : 'Admins only chat'}
                  className="min-h-[38px] min-w-0 flex-1 rounded-xl border border-white/15 bg-black/50 px-3 text-xs text-white placeholder:text-white/40 disabled:opacity-50"
                />
                <button
                  type="submit"
                  disabled={!canPostHere || !draft.trim() || sendingMsg}
                  aria-label="Send live message"
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#39E879] text-[#080D0B] disabled:opacity-40"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </form>
            </aside>
          </div>
        </div>
      )}

      {/* WhatsApp-style Invite Link Modal */}
      {showInviteModal && activeCommunity && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => setShowInviteModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Invite to ${activeCommunity.name}`}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-center gap-3">
                <SpaceAvatar space={activeCommunity} size="sm" />
                <div className="min-w-0">
                  <h2 className="truncate font-display text-base font-bold">{activeCommunity.name}</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    Invite link · {activeCommunity.memberCount} member{activeCommunity.memberCount === 1 ? '' : 's'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowInviteModal(false)}
                aria-label="Close invite modal"
                className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
              <p className="mb-1.5 text-[11px] font-semibold text-[var(--text-muted)]">
                Anyone with this link can tap to open &amp; join
              </p>
              <p className="break-all font-mono text-xs text-[var(--accent)]">
                {buildInviteUrl(activeCommunity)}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyRawLink()}
                  className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)]"
                >
                  {copiedInvite ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedInvite ? 'Copied!' : 'Copy Link'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  Share
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={() => void handleRegenerateInvite()}
                    className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Reset
                  </button>
                )}
              </div>
            </div>

            <div>
              <p className="mb-2 text-xs font-semibold">Send link via HAXCHAT chat</p>
              {loadingInviteChats ? (
                <p className="py-4 text-center text-xs text-[var(--text-muted)]">Loading chats…</p>
              ) : recentChats.length === 0 ? (
                <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3 text-center text-xs text-[var(--text-muted)]">
                  No recent 1:1 chats yet. Copy or share the link above!
                </p>
              ) : (
                <ul className="max-h-56 space-y-1.5 overflow-y-auto">
                  {recentChats.map((chat) => {
                    const alreadySent = Boolean(sentInviteChatIds[chat.conversationId]);
                    const isSending = sendingInviteTo === chat.conversationId;
                    return (
                      <li
                        key={chat.conversationId}
                        className="flex items-center justify-between gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3 py-2"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <Avatar name={chat.peerDisplayName} photoURL={chat.peerPhotoURL} size="sm" />
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold">{chat.peerDisplayName}</p>
                            <p className="truncate text-[10px] text-[var(--text-muted)]">@{chat.peerUsername}</p>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={alreadySent || isSending}
                          onClick={() => void handleSendInviteToChat(chat)}
                          className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                            alreadySent
                              ? 'bg-[#39E879]/15 text-[#39E879]'
                              : 'bg-[var(--accent)] text-[var(--accent-fg)] disabled:opacity-50'
                          }`}
                        >
                          {alreadySent ? (
                            <>
                              <Check className="h-3 w-3" /> Sent
                            </>
                          ) : isSending ? (
                            'Sending…'
                          ) : (
                            <>
                              <Send className="h-3 w-3" /> Send
                            </>
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Image Lightbox */}
      {lightboxUrl && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" onClick={() => setLightboxUrl(null)}>
          <div className="relative max-h-[90dvh] max-w-4xl" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={() => setLightboxUrl(null)}
              aria-label="Close image preview"
              className="absolute -top-10 right-0 flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25"
            >
              <X className="h-4 w-4" />
            </button>
            <img src={lightboxUrl.url} alt={lightboxUrl.name} className="max-h-[82dvh] max-w-full rounded-xl object-contain" />
          </div>
        </div>
      )}
    </div>
  );
}
