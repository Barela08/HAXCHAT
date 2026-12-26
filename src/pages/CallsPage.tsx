import {
  arrayUnion,
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  Phone,
  PhoneIncoming,
  PhoneMissed,
  PhoneOff,
  PhoneOutgoing,
  Trash2,
  User,
  Video,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { UserProfileModal } from '../components/UserProfileModal';
import { useAuth } from '../contexts/AuthContext';
import { useConfirm } from '../contexts/ConfirmContext';
import { useCall } from '../contexts/CallContext';
import { useActiveStoryMap } from '../hooks/useActiveStoryMap';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { CallRecord } from '../lib/types';
import { formatCallDuration, formatRelativeTime, getConversationId, toMillisSafe } from '../lib/validation';

export function CallsPage() {
  const { user } = useAuth();
  const confirmAction = useConfirm();
  const { startCallByPeer, callError, clearCallError } = useCall();
  const navigate = useNavigate();

  const [history, setHistory] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [localError, setLocalError] = useState<string | null>(null);
  const [deletingCallId, setDeletingCallId] = useState<string | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [profilePeer, setProfilePeer] = useState<{
    uid: string;
    name: string;
    username: string;
  } | null>(null);

  const uid = user?.uid || '';
  const activeStoryByUid = useActiveStoryMap(uid);

  useEffect(() => {
    if (!uid) return;
    let outgoing: CallRecord[] = [];
    let incoming: CallRecord[] = [];

    const merge = () => {
      const map = new Map<string, CallRecord>();
      [...outgoing, ...incoming].forEach((c) => map.set(c.callId, c));
      const all = Array.from(map.values())
        .filter((c) => !(c.deletedBy || []).includes(uid))
        .sort((a, b) => toMillisSafe(b.createdAt) - toMillisSafe(a.createdAt));
      setHistory(all);
      setLoading(false);
    };

    const unsubOut = onSnapshot(
      query(collection(db, 'calls'), where('callerUid', '==', uid), limit(60)),
      (snap) => {
        outgoing = snap.docs.map((d) => d.data() as CallRecord);
        merge();
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'calls');
      },
    );

    const unsubIn = onSnapshot(
      query(collection(db, 'calls'), where('calleeUid', '==', uid), limit(60)),
      (snap) => {
        incoming = snap.docs.map((d) => d.data() as CallRecord);
        merge();
      },
      () => merge(),
    );

    return () => {
      unsubOut();
      unsubIn();
    };
  }, [uid]);

  const handleDeleteCall = async (call: CallRecord) => {
    if (!uid || call.status === 'ringing' || call.status === 'accepted') return;
    const ok = await confirmAction({
      title: 'Delete call record?',
      message: 'Kya aap is call history record ko delete karna chahte hain?',
      confirmLabel: 'Yes, Delete',
    });
    if (!ok) return;
    setLocalError(null);
    setDeletingCallId(call.callId);
    try {
      await updateDoc(doc(db, 'calls', call.callId), {
        deletedBy: arrayUnion(uid),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to delete call record.');
    } finally {
      setDeletingCallId(null);
    }
  };

  const handleClearAllHistory = async () => {
    if (!uid) return;
    const deletable = history.filter((c) => c.status !== 'ringing' && c.status !== 'accepted');
    if (deletable.length === 0) {
      setShowClearConfirm(false);
      return;
    }
    setClearingAll(true);
    setLocalError(null);
    try {
      const batch = writeBatch(db);
      deletable.forEach((c) => {
        batch.update(doc(db, 'calls', c.callId), {
          deletedBy: arrayUnion(uid),
          updatedAt: serverTimestamp(),
        });
      });
      await batch.commit();
      setShowClearConfirm(false);
    } catch (err) {
      setLocalError(err instanceof Error ? err.message : 'Unable to clear call history.');
    } finally {
      setClearingAll(false);
    }
  };

  const displayError = localError || callError;

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[var(--bg)]">
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight">Call History</h1>
          <p className="text-xs text-[var(--text-muted)]">Tap any call below to call back instantly</p>
        </div>
        {history.some((c) => c.status !== 'ringing' && c.status !== 'accepted') && (
          <button
            type="button"
            onClick={() => setShowClearConfirm(true)}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--danger)]/35 px-3 text-xs font-semibold text-[var(--danger)] transition hover:bg-[var(--danger-bg)]"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Clear history</span>
          </button>
        )}
      </header>

      <div className="flex-1 overflow-y-auto p-3 sm:p-5">
        {displayError && (
          <div
            role="alert"
            className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
          >
            <span>{displayError}</span>
            <button
              type="button"
              onClick={() => {
                setLocalError(null);
                clearCallError();
              }}
              className="font-semibold hover:underline"
            >
              Dismiss
            </button>
          </div>
        )}

        {loading ? (
          <p className="py-12 text-center text-sm text-[var(--text-muted)]">Loading call history…</p>
        ) : history.length === 0 ? (
          <div className="flex h-full min-h-[260px] flex-col items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-8 text-center">
            <Phone className="h-9 w-9 text-[var(--text-muted)]" aria-hidden="true" />
            <p className="mt-3 font-display text-base font-semibold">No call history yet</p>
            <p className="mt-1 max-w-xs text-xs text-[var(--text-muted)]">
              Calls made inside your chats will show up here. Tap any call entry to ring them back.
            </p>
          </div>
        ) : (
          <ul className="w-full divide-y divide-[var(--border-subtle)] overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
            {history.map((c) => {
              const isOutgoing = c.callerUid === uid;
              const peerUid = isOutgoing ? c.calleeUid : c.callerUid;
              const peerName = isOutgoing
                ? c.calleeDisplayName || c.calleeUsername
                : c.callerDisplayName || c.callerUsername;
              const peerUser = isOutgoing ? c.calleeUsername : c.callerUsername;
              const canDelete = c.status !== 'ringing' && c.status !== 'accepted';
              const isMissed = c.status === 'missed' && !isOutgoing;
              const isRejected = c.status === 'rejected';
              const createdMs = toMillisSafe(c.createdAt) || undefined;
              const endedMs = toMillisSafe(c.endedAt) || undefined;

              const DirIcon = isMissed
                ? PhoneMissed
                : isRejected
                  ? PhoneOff
                  : isOutgoing
                    ? PhoneOutgoing
                    : PhoneIncoming;

              const dirColor = isMissed
                ? 'text-[var(--danger)]'
                : isRejected
                  ? 'text-amber-400'
                  : 'text-[var(--accent)]';

              const callBack = (type: 'voice' | 'video') => {
                setLocalError(null);
                clearCallError();
                void startCallByPeer({ uid: peerUid, username: peerUser, displayName: peerName }, type);
              };

              return (
                <li
                  key={c.callId}
                  className="flex items-center justify-between gap-2 px-3 py-3 transition hover:bg-[var(--surface-2)]/70 sm:px-4"
                >
                  {/* Tap avatar with ring to open active update directly; tap row to call back */}
                  {(() => {
                    const peerStory = activeStoryByUid.get(peerUid);
                    return (
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            if (peerStory) {
                              navigate(`/app/updates/${peerStory.storyId}`);
                            } else {
                              setProfilePeer({ uid: peerUid, name: peerName, username: peerUser });
                            }
                          }}
                          aria-label={peerStory ? `View ${peerName}'s update` : `View ${peerName}'s profile`}
                          className="shrink-0 rounded-full transition hover:scale-105"
                        >
                          <Avatar name={peerName} size="md" hasStory={Boolean(peerStory)} />
                        </button>
                        <button
                          type="button"
                          onClick={() => callBack(c.callType)}
                          className="min-w-0 flex-1 text-left"
                          aria-label={`Call back ${peerName}`}
                        >
                          <p className={`truncate text-sm font-semibold ${isMissed ? 'text-[var(--danger)]' : 'text-[var(--text)]'}`}>
                            {peerName}
                          </p>
                          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs text-[var(--text-muted)]">
                            <DirIcon className={`h-3.5 w-3.5 shrink-0 ${dirColor}`} />
                            <span>
                              {isMissed ? 'Missed' : isOutgoing ? 'Outgoing' : 'Incoming'} · {c.callType}
                            </span>
                            {c.durationSeconds > 0 && (
                              <span className="font-mono-tabular">· {formatCallDuration(c.durationSeconds)}</span>
                            )}
                          </p>
                          <p className="mt-0.5 font-mono-tabular text-[10px] text-[var(--text-muted)]">
                            {createdMs ? new Date(createdMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''}
                            {endedMs ? ` → Cut ${new Date(endedMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}` : ''}
                            {createdMs ? ` · ${formatRelativeTime(createdMs)}` : ''}
                          </p>
                        </button>
                      </div>
                    );
                  })()}

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => callBack(c.callType)}
                      aria-label={`Call @${peerUser}`}
                      title={`Call back (${c.callType})`}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)] transition hover:bg-[var(--accent)]/22"
                    >
                      {c.callType === 'video' ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => setProfilePeer({ uid: peerUid, name: peerName, username: peerUser })}
                      aria-label={`View @${peerUser} profile`}
                      title="View profile"
                      className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]"
                    >
                      <User className="h-4 w-4" />
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={deletingCallId === c.callId}
                        onClick={() => void handleDeleteCall(c)}
                        aria-label={`Delete call with @${peerUser}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--danger)]/40 hover:bg-[var(--danger-bg)] hover:text-[var(--danger)] disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {showClearConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" aria-label="Clear call history" className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <h3 className="font-display text-lg font-bold text-[var(--text)]">Clear call history?</h3>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              This removes all completed calls from your history list. The other person&apos;s call log will not be changed.
            </p>
            <div className="flex gap-2.5">
              <button
                type="button"
                onClick={() => setShowClearConfirm(false)}
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border)] text-sm font-semibold hover:bg-[var(--surface-2)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearingAll}
                onClick={() => void handleClearAllHistory()}
                className="min-h-[42px] flex-1 rounded-xl bg-[var(--danger)] text-sm font-semibold text-white disabled:opacity-50"
              >
                {clearingAll ? 'Clearing…' : 'Clear all'}
              </button>
            </div>
          </div>
        </div>
      )}

      {profilePeer && (
        <UserProfileModal
          uid={profilePeer.uid}
          currentUid={uid}
          fallbackName={profilePeer.name}
          fallbackUsername={profilePeer.username}
          onClose={() => setProfilePeer(null)}
          onMessage={(p) => navigate(`/app/chats/${getConversationId(uid, p.uid)}`)}
          onVoiceCall={(p) => void startCallByPeer(p, 'voice')}
          onVideoCall={(p) => void startCallByPeer(p, 'video')}
        />
      )}
    </div>
  );
}
