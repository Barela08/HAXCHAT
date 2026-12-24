import {
  collection,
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
  Plus,
  Search,
  Send,
  Shield,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  formatStorageError,
  sanitizeFileName,
  validateAttachmentFile,
  verifyFileMagicBytes,
} from '../lib/mediaValidation';
import { dispatchNotification } from '../lib/notifications';
import { checkClientRateLimit } from '../lib/rateLimit';
import { uploadConversationAttachment } from '../lib/storageUpload';
import type {
  AttachmentMeta,
  ChannelMessage,
  Community,
  CommunityChannel,
  CommunityMember,
  CommunityRef,
  CommunityRole,
  SpaceKind,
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

export function CommunitiesPage() {
  const { user, profile } = useAuth();
  const { communityId: paramCommunityId, channelId: paramChannelId } = useParams<{
    communityId?: string;
    channelId?: string;
  }>();
  const uid = user?.uid || '';

  const [searchParams, setSearchParams] = useSearchParams();
  const initialTabParam = searchParams.get('tab');
  const validInitialTab: SpaceTab =
    initialTabParam === 'group' ||
    initialTabParam === 'community' ||
    initialTabParam === 'channel' ||
    initialTabParam === 'discover'
      ? initialTabParam
      : 'all';

  const [publicCommunities, setPublicCommunities] = useState<Community[]>([]);
  const [myRefs, setMyRefs] = useState<CommunityRef[]>([]);
  const [joinedDocs, setJoinedDocs] = useState<Record<string, Community>>({});
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<SpaceTab>(validInitialTab);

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
    }
  }, [searchParams]);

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
  const [lightboxUrl, setLightboxUrl] = useState<{ url: string; name: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Create Space modal
  const [showCreate, setShowCreate] = useState(false);
  const [newKind, setNewKind] = useState<SpaceKind>('group');
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newColor, setNewColor] = useState(COLOR_SWATCHES[0]);
  const [newPublic, setNewPublic] = useState(false);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Initial members search in Create modal
  const [initMemberQuery, setInitMemberQuery] = useState('');
  const [initMemberResults, setInitMemberResults] = useState<UsernameReservation[]>([]);
  const [initSearching, setInitSearching] = useState(false);
  const [selectedInitMembers, setSelectedInitMembers] = useState<UsernameReservation[]>([]);

  // Create sub-channel modal
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [chanName, setChanName] = useState('');
  const [chanType, setChanType] = useState<'announcement' | 'subgroup'>('subgroup');

  // Member panel + Add member search
  const [showMembers, setShowMembers] = useState(false);
  const [memberQuery, setMemberQuery] = useState('');
  const [memberSearchResults, setMemberSearchResults] = useState<UsernameReservation[]>([]);
  const [searchingMembers, setSearchingMembers] = useState(false);
  const [memberActionMsg, setMemberActionMsg] = useState<string | null>(null);
  const [addingUid, setAddingUid] = useState<string | null>(null);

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

  // Open route param space
  useEffect(() => {
    if (!paramCommunityId || allSpaces.length === 0) return;
    const match = allSpaces.find((c) => c.communityId === paramCommunityId);
    if (match) setActiveCommunity(match);
  }, [paramCommunityId, allSpaces]);

  // Keep activeCommunity in sync with live updates
  useEffect(() => {
    if (!activeCommunity) return;
    const latest = allSpaces.find((c) => c.communityId === activeCommunity.communityId);
    if (latest && latest.ownerUid && latest.updatedAt?.toMillis?.() !== activeCommunity.updatedAt?.toMillis?.()) {
      setActiveCommunity(latest);
    }
  }, [allSpaces, activeCommunity]);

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

  const isStaff = membership?.role === 'owner' || membership?.role === 'admin' || membership?.role === 'moderator';
  const isAdmin = membership?.role === 'owner' || membership?.role === 'admin';
  const canPostHere = activeChannel?.type === 'subgroup' || isStaff;
  const activeKindMeta = getKindMeta(activeCommunity?.kind);

  // Reusable real-user search helper
  const searchRegisteredUsers = async (rawQuery: string): Promise<UsernameReservation[]> => {
    const clean = normalizeUsername(rawQuery);
    if (!clean) return [];
    const found: UsernameReservation[] = [];
    const exactSnap = await getDoc(doc(db, 'usernames', clean));
    if (exactSnap.exists()) {
      found.push(exactSnap.data() as UsernameReservation);
    }
    const prefixQ = query(collection(db, 'usernames'), where('searchable', '==', true), limit(30));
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
    return found.filter((u) => u.uid !== uid);
  };

  const handleSearchInitMembers = async () => {
    if (!initMemberQuery.trim()) return;
    setInitSearching(true);
    setCreateError(null);
    try {
      const results = await searchRegisteredUsers(initMemberQuery);
      setInitMemberResults(results);
      if (results.length === 0) setCreateError(`No user found matching "${initMemberQuery.trim()}".`);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Search failed.');
    } finally {
      setInitSearching(false);
    }
  };

  const handleSearchAddMembers = async (e: FormEvent) => {
    e.preventDefault();
    if (!memberQuery.trim()) return;
    setSearchingMembers(true);
    setMemberActionMsg(null);
    try {
      const results = await searchRegisteredUsers(memberQuery);
      const existingUids = new Set(members.map((m) => m.uid));
      const filtered = results.filter((u) => !existingUids.has(u.uid));
      setMemberSearchResults(filtered);
      if (filtered.length === 0) {
        setMemberActionMsg(
          results.length > 0 ? 'Matching user is already a member.' : `No user found matching "${memberQuery.trim()}".`,
        );
      }
    } catch (err) {
      setMemberActionMsg(err instanceof Error ? err.message : 'Could not search users.');
    } finally {
      setSearchingMembers(false);
    }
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
      const batch = writeBatch(db);
      batch.set(doc(db, 'communities', communityId), {
        communityId,
        name: cleanName,
        description: cleanDesc,
        kind: newKind,
        iconColor: newColor,
        ownerUid: uid,
        isPublic: newPublic,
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
        role: 'owner',
        isPublic: newPublic,
        updatedAt: serverTimestamp(),
      });

      if (newKind === 'group') {
        const chatId = generateSafeId('ch');
        batch.set(doc(db, 'communities', communityId, 'channels', chatId), {
          channelId: chatId,
          name: 'chat',
          description: 'Group chat — all members can post',
          type: 'subgroup',
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
      } else if (newKind === 'channel') {
        const updatesId = generateSafeId('ch');
        batch.set(doc(db, 'communities', communityId, 'channels', updatesId), {
          channelId: updatesId,
          name: 'updates',
          description: 'Channel broadcasts — admins post, members read',
          type: 'announcement',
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
          description: 'General community discussion',
          type: 'subgroup',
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
        setJoinedDocs((prev) => ({ ...prev, [communityId]: created }));
        setActiveCommunity(created);
      }
      setShowCreate(false);
      setNewName('');
      setNewDesc('');
      setInitMemberQuery('');
      setInitMemberResults([]);
      setSelectedInitMembers([]);
      setTab('all');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Could not create space.');
      handleFirestoreError(err, OperationType.WRITE, `communities/${communityId}`);
    } finally {
      setCreating(false);
    }
  };

  const handleAddMemberToActive = async (target: UsernameReservation) => {
    if (!activeCommunity || !isAdmin || !uid || !profile) return;
    setAddingUid(target.uid);
    setMemberActionMsg(null);
    const cId = activeCommunity.communityId;
    const kind: SpaceKind = activeCommunity.kind || 'community';
    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'communities', cId, 'members', target.uid), {
        uid: target.uid,
        username: target.username,
        displayName: target.displayName || target.username,
        role: 'member',
        joinedAt: serverTimestamp(),
      });
      batch.set(doc(db, 'users', target.uid, 'communityRefs', cId), {
        communityId: cId,
        name: activeCommunity.name,
        kind,
        iconColor: activeCommunity.iconColor || '#39E879',
        role: 'member',
        isPublic: activeCommunity.isPublic,
        updatedAt: serverTimestamp(),
      });
      batch.update(doc(db, 'communities', cId), {
        memberCount: increment(1),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();

      void dispatchNotification({
        recipientUid: target.uid,
        actorUid: uid,
        actorUsername: profile.username,
        type: 'community',
        eventType: 'community_invite',
        eventId: `invite_${cId}_${target.uid}`,
        title: `Added to ${kind}: ${activeCommunity.name}`,
        body: `@${profile.username} added you to ${activeCommunity.name}.`,
        targetType: 'community',
        targetId: cId,
        link: `/app/communities/${cId}`,
      }).catch(() => {});

      setMemberSearchResults((prev) => prev.filter((u) => u.uid !== target.uid));
      setMemberActionMsg(`Added @${target.username} successfully.`);
    } catch (err) {
      setMemberActionMsg(err instanceof Error ? err.message : 'Could not add member.');
      handleFirestoreError(err, OperationType.WRITE, `communities/${cId}/members/${target.uid}`);
    } finally {
      setAddingUid(null);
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

  const handleJoin = async (community: Community) => {
    if (!uid || !profile) return;
    const cId = community.communityId;
    const batch = writeBatch(db);
    batch.set(doc(db, 'communities', cId, 'members', uid), {
      uid,
      username: profile.username,
      displayName: profile.displayName,
      role: 'member',
      joinedAt: serverTimestamp(),
    });
    batch.set(doc(db, 'users', uid, 'communityRefs', cId), {
      communityId: cId,
      name: community.name,
      kind: community.kind || 'community',
      iconColor: community.iconColor || '#39E879',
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
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `communities/${cId}/members/${uid}`);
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

  const handleCopyInvite = async () => {
    if (!activeCommunity) return;
    const url = `${window.location.origin}/app/communities/${activeCommunity.communityId}`;
    const text = `Join "${activeCommunity.name}" on HAXCHAT by HackifyPro\nInvite code: ${activeCommunity.inviteCode}\n${url}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedInvite(true);
      setTimeout(() => setCopiedInvite(false), 2000);
    } catch {
      // Clipboard blocked
    }
  };

  return (
    <div className="flex h-full overflow-hidden bg-[var(--bg)]">
      {/* Directory Sidebar */}
      <aside className={`${activeCommunity ? 'hidden md:flex' : 'flex'} h-full w-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface)] md:w-80`}>
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight">Spaces</h1>
            <p className="text-[11px] text-[var(--text-muted)]">Groups, communities &amp; channels</p>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreateError(null);
              if (tab === 'group' || tab === 'community' || tab === 'channel') {
                setNewKind(tab);
              }
              setShowCreate(true);
            }}
            aria-label="Create group, community, or channel"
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
                      <span
                        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl font-display font-bold text-[#080C0B]"
                        style={{ backgroundColor: c.iconColor || meta.accent }}
                      >
                        <KindIcon className="h-5 w-5" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <p className="truncate text-sm font-semibold">{c.name}</p>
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
            <Users className="h-10 w-10 text-[var(--accent-2)]" aria-hidden="true" />
            <h2 className="mt-3 font-display text-xl font-bold">Groups, Channels &amp; Communities</h2>
            <p className="mt-1 max-w-sm text-sm text-[var(--text-muted)]">
              Create private or public groups where everyone chats, broadcast channels for updates, and add members by username anytime.
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  setNewKind('group');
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
            <span
              className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl text-[#080C0B]"
              style={{ backgroundColor: activeCommunity.iconColor || activeKindMeta.accent }}
            >
              <activeKindMeta.Icon className="h-7 w-7" />
            </span>
            <p className="text-xs font-semibold text-[var(--accent)]">{activeKindMeta.label}</p>
            <h2 className="mt-1 font-display text-2xl font-bold">{activeCommunity.name}</h2>
            {activeCommunity.description && (
              <p className="mt-2 max-w-md text-sm text-[var(--text-muted)]">{activeCommunity.description}</p>
            )}
            <p className="mt-3 text-xs text-[var(--text-muted)]">
              {activeCommunity.memberCount} member{activeCommunity.memberCount === 1 ? '' : 's'}
              {activeCommunity.inviteCode ? ` · Invite: ${activeCommunity.inviteCode}` : ''}
            </p>
            <button
              type="button"
              onClick={() => void handleJoin(activeCommunity)}
              className="mt-6 min-h-[46px] rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-fg)]"
            >
              Join {activeKindMeta.label}
            </button>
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
                <span
                  className="hidden h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#080C0B] sm:flex"
                  style={{ backgroundColor: activeCommunity.iconColor || activeKindMeta.accent }}
                >
                  <activeKindMeta.Icon className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="truncate font-display text-base font-bold">{activeCommunity.name}</p>
                    <span className="shrink-0 rounded-md bg-[var(--surface-2)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                      {activeKindMeta.label}
                    </span>
                  </div>
                  <p className="truncate text-[11px] text-[var(--text-muted)]">
                    {activeCommunity.isPublic ? 'Public' : 'Private'} · {members.length} member{members.length === 1 ? '' : 's'} · Role: {membership.role}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleCopyInvite()}
                  title="Copy invite link & code"
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-2.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  {copiedInvite ? <Check className="h-3.5 w-3.5 text-[#39E879]" /> : <Copy className="h-3.5 w-3.5" />}
                  <span className="hidden lg:inline">{copiedInvite ? 'Copied' : 'Invite'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowMembers((v) => !v)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition ${
                    showMembers
                      ? 'border-[var(--accent)] bg-[var(--accent)]/15 text-[var(--accent)]'
                      : 'border-[var(--border)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Members ({members.length})</span>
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
                              {formatMessageTime(m.createdAt?.toMillis())}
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
                    className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm disabled:opacity-60"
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
                    {/* Add Member Box (Owner & Admins) */}
                    {isAdmin && (
                      <div className="rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                        <p className="mb-2 flex items-center gap-1.5 text-xs font-semibold">
                          <UserPlus className="h-3.5 w-3.5 text-[#39E879]" />
                          Add Member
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
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">
                Create {newKind === 'group' ? 'Group' : newKind === 'channel' ? 'Channel' : 'Community'}
              </h2>
              <button type="button" onClick={() => setShowCreate(false)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Type Selector */}
            <div className="grid grid-cols-3 gap-2">
              {([
                ['group', 'Group', 'All members chat', MessageSquare],
                ['channel', 'Channel', 'Admins broadcast', Megaphone],
                ['community', 'Community', 'Multi-room hub', Users],
              ] as const).map(([kind, title, desc, Icon]) => (
                <button
                  key={kind}
                  type="button"
                  onClick={() => setNewKind(kind)}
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
                Publicly discoverable
              </label>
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
                  className="min-h-[38px] flex-1 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-xs"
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
            <button
              type="submit"
              disabled={creating}
              className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              {creating
                ? 'Creating…'
                : `Create ${newKind === 'group' ? 'Group' : newKind === 'channel' ? 'Channel' : 'Community'}${
                    selectedInitMembers.length > 0 ? ` (${selectedInitMembers.length + 1} members)` : ''
                  }`}
            </button>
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
