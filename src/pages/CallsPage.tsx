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
  Info,
  Phone,
  Trash2,
  Video,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { useCall } from '../contexts/CallContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { CallRecord, CallType } from '../lib/types';
import { formatCallDuration, formatRelativeTime } from '../lib/validation';

export function CallsPage() {
  const { user } = useAuth();
  const { startCallByHandle, startCallByPeer, callError, clearCallError } = useCall();

  const [history, setHistory] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [peerHandle, setPeerHandle] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [deletingCallId, setDeletingCallId] = useState<string | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  const uid = user?.uid || '';

  // Listen to call history (both outgoing and incoming) — sorted client-side so no composite index is required
  useEffect(() => {
    if (!uid) return;
    let outgoing: CallRecord[] = [];
    let incoming: CallRecord[] = [];

    const merge = () => {
      const map = new Map<string, CallRecord>();
      [...outgoing, ...incoming].forEach((c) => map.set(c.callId, c));
      const all = Array.from(map.values())
        .filter((c) => !(c.deletedBy || []).includes(uid))
        .sort((a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0));
      setHistory(all);
      setLoading(false);
    };

    const unsubOut = onSnapshot(
      query(collection(db, 'calls'), where('callerUid', '==', uid), limit(40)),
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
      query(collection(db, 'calls'), where('calleeUid', '==', uid), limit(40)),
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

  const handleFormCall = (e: FormEvent, type: CallType) => {
    e.preventDefault();
    setLocalError(null);
    clearCallError();
    void startCallByHandle(peerHandle, type);
  };

  const handleDeleteCall = async (call: CallRecord) => {
    if (!uid || call.status === 'ringing' || call.status === 'accepted') return;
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
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)]">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight">Calls</h1>
          <p className="text-xs text-[var(--text-muted)]">WebRTC voice &amp; video calling</p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl flex-1 space-y-6 p-4 sm:p-6">
        <div className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-3.5 text-xs leading-relaxed text-[var(--text-muted)]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-2)]" aria-hidden="true" />
          <p>
            Free-tier WebRTC uses public Google STUN servers (<span className="font-mono-tabular">stun.l.google.com</span>). Tip: tap the Voice or Video icon inside any chat to call directly without typing a username.
          </p>
        </div>

        {/* Dialer */}
        <form onSubmit={(e) => handleFormCall(e, 'voice')} className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <label htmlFor="call-peer" className="mb-2 block text-sm font-semibold">
            Start a call by @username
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              id="call-peer"
              type="text"
              value={peerHandle}
              onChange={(e) => setPeerHandle(e.target.value)}
              placeholder="@username"
              className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex gap-2">
              <button
                type="submit"
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] sm:flex-none"
              >
                <Phone className="h-4 w-4" aria-hidden="true" />
                Voice
              </button>
              <button
                type="button"
                onClick={(e) => handleFormCall(e, 'video')}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-5 text-sm font-semibold text-[var(--text)] hover:border-[var(--accent)] sm:flex-none"
              >
                <Video className="h-4 w-4" aria-hidden="true" />
                Video
              </button>
            </div>
          </div>
          {displayError && (
            <p role="alert" className="mt-2.5 text-xs text-[var(--danger)]">
              {displayError}
            </p>
          )}
        </form>

        {/* Call History */}
        <section>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-[var(--text-muted)]">Call history</h2>
            {history.some((c) => c.status !== 'ringing' && c.status !== 'accepted') && (
              <button
                type="button"
                onClick={() => setShowClearConfirm(true)}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--danger)]/35 px-3 text-xs font-semibold text-[var(--danger)] transition hover:bg-[var(--danger-bg)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear history
              </button>
            )}
          </div>
          {loading ? (
            <p className="py-8 text-center text-sm text-[var(--text-muted)]">Loading calls…</p>
          ) : history.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-10 text-center">
              <Phone className="mx-auto h-8 w-8 text-[var(--text-muted)]" aria-hidden="true" />
              <p className="mt-3 font-display text-base font-semibold">No calls yet</p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Your voice and video calls will be logged here.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
              {history.map((c) => {
                const isOutgoing = c.callerUid === uid;
                const peerUid = isOutgoing ? c.calleeUid : c.callerUid;
                const peerName = isOutgoing
                  ? c.calleeDisplayName || c.calleeUsername
                  : c.callerDisplayName || c.callerUsername;
                const peerUser = isOutgoing ? c.calleeUsername : c.callerUsername;
                const canDelete = c.status !== 'ringing' && c.status !== 'accepted';
                return (
                  <li key={c.callId} className="flex items-center justify-between gap-3 px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-3">
                      <Avatar name={peerName} size="sm" />
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">{peerName}</p>
                        <p className="truncate text-xs text-[var(--text-muted)]">
                          {isOutgoing ? 'Outgoing' : 'Incoming'} · {c.callType} · {c.status}
                          {c.durationSeconds > 0 ? ` · ${formatCallDuration(c.durationSeconds)}` : ''}
                        </p>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <span className="font-mono-tabular hidden text-[11px] text-[var(--text-muted)] sm:inline">
                        {formatRelativeTime(c.createdAt?.toMillis())}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void startCallByPeer(
                            { uid: peerUid, username: peerUser, displayName: peerName },
                            c.callType,
                          )
                        }
                        aria-label={`Call @${peerUser}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--accent)] hover:bg-[var(--surface-2)]"
                      >
                        {c.callType === 'video' ? <Video className="h-4 w-4" /> : <Phone className="h-4 w-4" />}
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
        </section>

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
      </div>
    </div>
  );
}
