import {
  collection,
  doc,
  getDoc,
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
  Hash,
  LogOut,
  Megaphone,
  Plus,
  Send,
  Shield,
  Users,
  X,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { checkClientRateLimit } from '../lib/rateLimit';
import type {
  ChannelMessage,
  Community,
  CommunityChannel,
  CommunityMember,
  CommunityRole,
} from '../lib/types';
import {
  CHANNEL_NAME_MAX,
  COMMUNITY_DESC_MAX,
  COMMUNITY_NAME_MAX,
  formatMessageTime,
  generateInviteCode,
  generateSafeId,
} from '../lib/validation';

export function CommunitiesPage() {
  const { user, profile } = useAuth();
  const { communityId: paramCommunityId, channelId: paramChannelId } = useParams<{
    communityId?: string;
    channelId?: string;
  }>();
  const uid = user?.uid || '';

  const [communities, setCommunities] = useState<Community[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeCommunity, setActiveCommunity] = useState<Community | null>(null);
  const [membership, setMembership] = useState<CommunityMember | null>(null);
  const [members, setMembers] = useState<CommunityMember[]>([]);
  const [channels, setChannels] = useState<CommunityChannel[]>([]);
  const [activeChannel, setActiveChannel] = useState<CommunityChannel | null>(null);
  const [channelMessages, setChannelMessages] = useState<ChannelMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Create community modal
  const [showCreate, setShowCreate] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPublic, setNewPublic] = useState(true);

  // Create channel modal
  const [showNewChannel, setShowNewChannel] = useState(false);
  const [chanName, setChanName] = useState('');
  const [chanType, setChanType] = useState<'announcement' | 'subgroup'>('subgroup');

  // Member panel toggle
  const [showMembers, setShowMembers] = useState(false);

  // List public communities
  useEffect(() => {
    if (!uid) return;
    const q = query(collection(db, 'communities'), where('isPublic', '==', true), limit(30));
    const unsub = onSnapshot(
      q,
      (snap) => {
        setCommunities(snap.docs.map((d) => d.data() as Community));
        setLoading(false);
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'communities');
      },
    );
    return unsub;
  }, [uid]);

  useEffect(() => {
    if (!paramCommunityId || communities.length === 0) return;
    const match = communities.find((c) => c.communityId === paramCommunityId);
    if (match) setActiveCommunity(match);
  }, [paramCommunityId, communities]);

  // Load membership, channels, and members for active community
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
      query(collection(db, 'communities', cId, 'members'), limit(50)),
      (snap) => setMembers(snap.docs.map((d) => d.data() as CommunityMember)),
    );

    return () => {
      unsubChans();
      unsubMems();
    };
  }, [activeCommunity, membership]);

  // Channel messages listener
  useEffect(() => {
    if (!activeCommunity || !activeChannel || !membership) {
      setChannelMessages([]);
      return;
    }
    const path = `communities/${activeCommunity.communityId}/channels/${activeChannel.channelId}/messages`;
    const unsub = onSnapshot(
      query(collection(db, path), orderBy('createdAt', 'asc'), limit(80)),
      (snap) => setChannelMessages(snap.docs.map((d) => d.data() as ChannelMessage)),
      (err) => handleFirestoreError(err, OperationType.LIST, path),
    );
    return unsub;
  }, [activeCommunity, activeChannel, membership]);

  const isStaff = membership?.role === 'owner' || membership?.role === 'admin' || membership?.role === 'moderator';
  const isAdmin = membership?.role === 'owner' || membership?.role === 'admin';
  const canPostHere =
    activeChannel?.type === 'subgroup' || isStaff;

  const handleCreateCommunity = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    setError(null);
    const rl = checkClientRateLimit('community_create', uid);
    if (!rl.allowed) return setError(rl.message || 'Too many communities created recently. Please wait.');
    if (newName.trim().length < 2) return setError('Community name must be at least 2 characters.');

    const communityId = generateSafeId('com');
    const annId = generateSafeId('ch');
    const genId = generateSafeId('ch');
    const batch = writeBatch(db);

    batch.set(doc(db, 'communities', communityId), {
      communityId,
      name: newName.trim().slice(0, COMMUNITY_NAME_MAX),
      description: newDesc.trim().slice(0, COMMUNITY_DESC_MAX),
      iconColor: '#39E879',
      ownerUid: uid,
      isPublic: newPublic,
      inviteCode: generateInviteCode(),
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

    try {
      await batch.commit();
      setShowCreate(false);
      setNewName('');
      setNewDesc('');
      const createdSnap = await getDoc(doc(db, 'communities', communityId));
      if (createdSnap.exists()) setActiveCommunity(createdSnap.data() as Community);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `communities/${communityId}`);
    }
  };

  const handleJoin = async (community: Community) => {
    if (!uid || !profile) return;
    const batch = writeBatch(db);
    batch.set(doc(db, 'communities', community.communityId, 'members', uid), {
      uid,
      username: profile.username,
      displayName: profile.displayName,
      role: 'member',
      joinedAt: serverTimestamp(),
    });
    batch.update(doc(db, 'communities', community.communityId), {
      memberCount: increment(1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `communities/${community.communityId}/members/${uid}`);
    }
  };

  const handleLeave = async () => {
    if (!activeCommunity || !membership || membership.role === 'owner' || !uid) return;
    const batch = writeBatch(db);
    batch.delete(doc(db, 'communities', activeCommunity.communityId, 'members', uid));
    batch.update(doc(db, 'communities', activeCommunity.communityId), {
      memberCount: increment(-1),
      updatedAt: serverTimestamp(),
    });
    try {
      await batch.commit();
      setActiveCommunity(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `communities/${activeCommunity.communityId}/members/${uid}`);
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
        description: chanType === 'announcement' ? 'Staff announcements' : 'Member subgroup',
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
    if (!activeCommunity || !activeChannel || !canPostHere || !uid || !profile || !draft.trim()) return;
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
      handleFirestoreError(err, OperationType.CREATE, path);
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

  return (
    <div className="flex h-full overflow-hidden bg-[var(--bg)]">
      {/* Community Directory */}
      <aside className={`${activeCommunity ? 'hidden md:flex' : 'flex'} h-full w-full shrink-0 flex-col border-r border-[var(--border-subtle)] bg-[var(--surface)] md:w-80`}>
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-4 py-3.5">
          <h1 className="font-display text-xl font-bold tracking-tight">Communities</h1>
          <button
            type="button"
            onClick={() => setShowCreate(true)}
            aria-label="Create community"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-fg)]"
          >
            <Plus className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-3">
          {loading ? (
            <p className="py-10 text-center text-sm text-[var(--text-muted)]">Loading communities…</p>
          ) : communities.length === 0 ? (
            <div className="px-4 py-12 text-center">
              <Users className="mx-auto h-9 w-9 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-3 font-display text-base font-semibold">No communities yet</p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Create the first community with announcement and subgroup channels.
              </p>
            </div>
          ) : (
            <ul className="space-y-1.5">
              {communities.map((c) => (
                <li key={c.communityId}>
                  <button
                    type="button"
                    onClick={() => setActiveCommunity(c)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left transition ${
                      activeCommunity?.communityId === c.communityId
                        ? 'bg-[var(--surface-2)]'
                        : 'hover:bg-[var(--surface-2)]/60'
                    }`}
                  >
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/15 font-display font-bold text-[var(--accent)]">
                      {c.name.slice(0, 2).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">{c.name}</p>
                      <p className="truncate text-xs text-[var(--text-muted)]">
                        <span className="tabular-nums">{c.memberCount}</span> member{c.memberCount === 1 ? '' : 's'}
                      </p>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </aside>

      {/* Active Community Workspace */}
      <section className={`${activeCommunity ? 'flex' : 'hidden md:flex'} min-w-0 flex-1 flex-col`}>
        {!activeCommunity ? (
          <div className="flex flex-1 flex-col items-center justify-center p-6 text-center">
            <Users className="h-9 w-9 text-[var(--accent-2)]" aria-hidden="true" />
            <h2 className="mt-3 font-display text-xl font-bold">Select a community</h2>
            <p className="mt-1 max-w-sm text-sm text-[var(--text-muted)]">
              Join public communities or create your own space with Owner, Admin, Moderator, and Member permissions.
            </p>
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
            <h2 className="font-display text-2xl font-bold">{activeCommunity.name}</h2>
            {activeCommunity.description && (
              <p className="mt-2 max-w-md text-sm text-[var(--text-muted)]">{activeCommunity.description}</p>
            )}
            <p className="mt-3 text-xs text-[var(--text-muted)]">
              {activeCommunity.memberCount} member{activeCommunity.memberCount === 1 ? '' : 's'} · Invite code: {activeCommunity.inviteCode}
            </p>
            <button
              type="button"
              onClick={() => void handleJoin(activeCommunity)}
              className="mt-6 min-h-[46px] rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-fg)]"
            >
              Join Community
            </button>
          </div>
        ) : (
          <>
            <header className="flex h-16 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setActiveCommunity(null)}
                  aria-label="Back to communities"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-lg hover:bg-[var(--surface-2)] md:hidden"
                >
                  <ArrowLeft className="h-5 w-5" />
                </button>
                <div className="min-w-0">
                  <p className="truncate font-display text-base font-bold">{activeCommunity.name}</p>
                  <p className="truncate text-xs text-[var(--text-muted)]">
                    Role: {membership.role} · Code: {activeCommunity.inviteCode}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowMembers((v) => !v)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  <Shield className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Members ({members.length})</span>
                </button>
                {membership.role !== 'owner' && (
                  <button
                    type="button"
                    onClick={() => void handleLeave()}
                    aria-label="Leave community"
                    className="inline-flex h-9 w-9 items-center justify-center rounded-xl text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                  >
                    <LogOut className="h-4 w-4" />
                  </button>
                )}
              </div>
            </header>

            <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-2">
              {channels.map((ch) => (
                <button
                  key={ch.channelId}
                  type="button"
                  onClick={() => setActiveChannel(ch)}
                  className={`inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold whitespace-nowrap ${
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
                  aria-label="Add channel"
                  className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-dashed border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)]"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            <div className="flex min-h-0 flex-1 overflow-hidden">
              <div className="flex min-w-0 flex-1 flex-col">
                <div className="flex-1 overflow-y-auto p-4 space-y-3">
                  {channelMessages.length === 0 ? (
                    <p className="py-12 text-center text-sm text-[var(--text-muted)]">
                      No messages in #{activeChannel?.name || 'channel'} yet.
                    </p>
                  ) : (
                    channelMessages.map((m) => (
                      <div key={m.messageId} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-[var(--text)]">
                            {m.senderDisplayName}{' '}
                            <span className="font-normal text-[var(--text-muted)]">@{m.senderUsername}</span>
                          </span>
                          <span className="font-mono-tabular text-[var(--text-muted)]">
                            {formatMessageTime(m.createdAt?.toMillis())}
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-sm">{m.text}</p>
                      </div>
                    ))
                  )}
                </div>

                <form onSubmit={handleSendChannelMessage} className="flex gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface)] p-3 pb-safe">
                  <input
                    type="text"
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    disabled={!canPostHere}
                    placeholder={
                      canPostHere
                        ? `Message #${activeChannel?.name || 'channel'}…`
                        : 'Only owners, admins, and moderators can post announcements.'
                    }
                    className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm disabled:opacity-60"
                  />
                  <button
                    type="submit"
                    disabled={!canPostHere || !draft.trim()}
                    aria-label="Send channel message"
                    className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--accent)] text-[var(--accent-fg)] disabled:opacity-40"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              </div>

              {showMembers && (
                <aside className="w-64 shrink-0 overflow-y-auto border-l border-[var(--border-subtle)] bg-[var(--surface)] p-3">
                  <h3 className="mb-2 text-xs font-semibold text-[var(--text-muted)]">Members</h3>
                  <ul className="space-y-2">
                    {members.map((m) => (
                      <li key={m.uid} className="rounded-lg border border-[var(--border-subtle)] p-2.5 text-xs">
                        <p className="font-semibold">{m.displayName}</p>
                        <p className="text-[var(--text-muted)]">@{m.username} · {m.role}</p>
                        {isAdmin && m.role !== 'owner' && m.uid !== uid && (
                          <select
                            aria-label={`Change role for @${m.username}`}
                            value={m.role}
                            onChange={(e) => void handleRoleChange(m, e.target.value as CommunityRole)}
                            className="mt-1.5 w-full rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-1 text-[11px]"
                          >
                            <option value="member">member</option>
                            <option value="moderator">moderator</option>
                            <option value="admin">admin</option>
                          </select>
                        )}
                      </li>
                    ))}
                  </ul>
                </aside>
              )}
            </div>
          </>
        )}
      </section>

      {/* Create Community Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleCreateCommunity} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">Create Community</h2>
              <button type="button" onClick={() => setShowCreate(false)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div>
              <label htmlFor="com-name" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Name</label>
              <input id="com-name" type="text" value={newName} onChange={(e) => setNewName(e.target.value)} maxLength={COMMUNITY_NAME_MAX} className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm" />
            </div>
            <div>
              <label htmlFor="com-desc" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Description</label>
              <textarea id="com-desc" value={newDesc} onChange={(e) => setNewDesc(e.target.value)} maxLength={COMMUNITY_DESC_MAX} rows={3} className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm" />
            </div>
            <label className="flex items-center gap-2 text-xs text-[var(--text-muted)]">
              <input type="checkbox" checked={newPublic} onChange={(e) => setNewPublic(e.target.checked)} className="accent-[var(--accent)]" />
              Publicly discoverable
            </label>
            {error && <p className="text-xs text-[var(--danger)]">{error}</p>}
            <button type="submit" className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)]">Create Community</button>
          </form>
        </div>
      )}

      {/* New Channel Modal */}
      {showNewChannel && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <form onSubmit={handleCreateChannel} role="dialog" aria-modal="true" className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">New Channel</h2>
              <button type="button" onClick={() => setShowNewChannel(false)} aria-label="Close" className="rounded-lg p-1.5 hover:bg-[var(--surface-2)]">
                <X className="h-4 w-4" />
              </button>
            </div>
            <input type="text" value={chanName} onChange={(e) => setChanName(e.target.value)} placeholder="channel-name" maxLength={CHANNEL_NAME_MAX} className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm" />
            <select value={chanType} onChange={(e) => setChanType(e.target.value as 'announcement' | 'subgroup')} className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm">
              <option value="subgroup">Subgroup (all members can post)</option>
              <option value="announcement">Announcement (staff only)</option>
            </select>
            <button type="submit" className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)]">Create Channel</button>
          </form>
        </div>
      )}
    </div>
  );
}
