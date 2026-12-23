import {
  addDoc,
  arrayUnion,
  collection,
  doc,
  getDoc,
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
  Info,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Trash2,
  Video,
  VideoOff,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { checkClientRateLimit } from '../lib/rateLimit';
import type { CallRecord, CallType, Conversation, UsernameReservation } from '../lib/types';
import { formatCallDuration, formatRelativeTime, generateSafeId, getConversationId, normalizeUsername } from '../lib/validation';

const STUN_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export function CallsPage() {
  const { user, profile } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [history, setHistory] = useState<CallRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [peerHandle, setPeerHandle] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [deletingCallId, setDeletingCallId] = useState<string | null>(null);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);

  // Active call state
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [connState, setConnState] = useState<string>('idle');
  const [muted, setMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const unsubCallRef = useRef<(() => void) | null>(null);
  const unsubCandsRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const uid = user?.uid || '';

  const cleanupMedia = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    if (unsubCallRef.current) unsubCallRef.current();
    unsubCallRef.current = null;
    if (unsubCandsRef.current) unsubCandsRef.current();
    unsubCandsRef.current = null;
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    setActiveCall(null);
    setElapsedSec(0);
    setMuted(false);
    setVideoOff(false);
    setConnState('idle');
  }, []);

  useEffect(() => () => cleanupMedia(), [cleanupMedia]);

  // Listen to call history (both outgoing and incoming)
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
      query(collection(db, 'calls'), where('callerUid', '==', uid), orderBy('createdAt', 'desc'), limit(25)),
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
      query(collection(db, 'calls'), where('calleeUid', '==', uid), orderBy('createdAt', 'desc'), limit(25)),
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
  }, [uid, activeCall?.callId]);

  const startCall = useCallback(
    async (rawHandle: string, callType: CallType) => {
      setError(null);
      if (!uid || !profile) return;
      const rl = checkClientRateLimit('call_start', uid);
      if (!rl.allowed) return setError(rl.message || 'Too many call attempts. Please wait.');
      const clean = normalizeUsername(rawHandle);
      if (!clean) return setError('Enter a username to call.');
      if (clean === profile.usernameLowercase) return setError('You cannot call yourself.');

      const targetSnap = await getDoc(doc(db, 'usernames', clean));
      if (!targetSnap.exists()) {
        return setError(`User @${clean} not found.`);
      }
      const target = targetSnap.data() as UsernameReservation;

      // Block & message request gate before acquiring mic/camera
      try {
        const myBlockSnap = await getDoc(doc(db, 'users', uid, 'blocks', target.uid));
        if (myBlockSnap.exists()) {
          return setError(`You have blocked @${target.username}. Unblock them to place a call.`);
        }
        const convSnap = await getDoc(doc(db, 'conversations', getConversationId(uid, target.uid)));
        if (!convSnap.exists()) {
          return setError(`Send a message request to @${target.username} and wait for acceptance before calling.`);
        }
        const convData = convSnap.data() as Conversation;
        if (convData.requestStatus && convData.requestStatus !== 'accepted') {
          return setError(`Calling unlocks once @${target.username} accepts your message request.`);
        }
      } catch {
        return setError('Unable to verify call permission right now.');
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: true,
          video: callType === 'video',
        });
      } catch {
        return setError('Microphone or camera permission was denied.');
      }

      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;

      const pc = new RTCPeerConnection(STUN_SERVERS);
      pcRef.current = pc;
      stream.getTracks().forEach((t) => pc.addTrack(t, stream));

      pc.ontrack = (event) => {
        if (remoteVideoRef.current && event.streams[0]) {
          remoteVideoRef.current.srcObject = event.streams[0];
        }
      };

      pc.onconnectionstatechange = () => {
        setConnState(pc.connectionState);
        if (pc.connectionState === 'connected' && !timerRef.current) {
          timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
        }
      };

      const callId = generateSafeId('call');
      const callDocRef = doc(db, 'calls', callId);
      const candidatesCol = collection(db, 'calls', callId, 'candidates');

      pc.onicecandidate = (e) => {
        if (e.candidate) {
          void addDoc(candidatesCol, {
            senderUid: uid,
            candidate: e.candidate.candidate,
            sdpMid: e.candidate.sdpMid ?? '',
            sdpMLineIndex: e.candidate.sdpMLineIndex ?? 0,
            createdAt: serverTimestamp(),
          });
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      const newCall: Partial<CallRecord> = {
        callId,
        callerUid: uid,
        callerUsername: profile.username,
        callerDisplayName: profile.displayName,
        calleeUid: target.uid,
        calleeUsername: target.username,
        calleeDisplayName: target.displayName,
        callType,
        status: 'ringing',
        offer: { type: offer.type, sdp: offer.sdp || '' },
        durationSeconds: 0,
      };

      try {
        await setDoc(callDocRef, {
          ...newCall,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        cleanupMedia();
        return setError('Call could not be placed. Make sure your request is accepted and neither user is blocked.');
      }

      setActiveCall(newCall as CallRecord);
      setConnState('calling');

      unsubCallRef.current = onSnapshot(callDocRef, async (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as CallRecord;
        setActiveCall(data);
        if (data.answer && pc.signalingState !== 'stable') {
          await pc.setRemoteDescription(new RTCSessionDescription(data.answer as RTCSessionDescriptionInit));
        }
        if (data.status === 'rejected' || data.status === 'ended' || data.status === 'missed') {
          cleanupMedia();
        }
      });

      unsubCandsRef.current = onSnapshot(query(candidatesCol, limit(60)), (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type === 'added') {
            const c = change.doc.data() as { senderUid: string; candidate: string; sdpMid?: string; sdpMLineIndex?: number };
            if (c.senderUid !== uid && c.candidate) {
              void pc.addIceCandidate(
                new RTCIceCandidate({
                  candidate: c.candidate,
                  sdpMid: c.sdpMid || undefined,
                  sdpMLineIndex: c.sdpMLineIndex ?? undefined,
                }),
              );
            }
          }
        });
      });
    },
    [uid, profile, cleanupMedia],
  );

  // Trigger from ?peer=&type= query link
  useEffect(() => {
    const peer = searchParams.get('peer');
    if (!peer || !uid || !profile) return;
    const typeParam = searchParams.get('type') === 'video' ? 'video' : 'voice';
    setPeerHandle(peer);
    setSearchParams({}, { replace: true });
    void startCall(peer, typeParam);
  }, [searchParams, uid, profile, setSearchParams, startCall]);

  const acceptIncoming = useCallback(async (call: CallRecord) => {
    setError(null);
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: call.callType === 'video',
      });
    } catch {
      setError('Microphone or camera permission denied.');
      return;
    }

    localStreamRef.current = stream;
    if (localVideoRef.current) localVideoRef.current.srcObject = stream;

    const pc = new RTCPeerConnection(STUN_SERVERS);
    pcRef.current = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (event) => {
      if (remoteVideoRef.current && event.streams[0]) {
        remoteVideoRef.current.srcObject = event.streams[0];
      }
    };
    pc.onconnectionstatechange = () => {
      setConnState(pc.connectionState);
      if (pc.connectionState === 'connected' && !timerRef.current) {
        timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
      }
    };

    const callDocRef = doc(db, 'calls', call.callId);
    const candidatesCol = collection(db, 'calls', call.callId, 'candidates');
    pc.onicecandidate = (e) => {
      if (e.candidate) {
        void addDoc(candidatesCol, {
          senderUid: uid,
          candidate: e.candidate.candidate,
          sdpMid: e.candidate.sdpMid ?? '',
          sdpMLineIndex: e.candidate.sdpMLineIndex ?? 0,
          createdAt: serverTimestamp(),
        });
      }
    };

    if (call.offer) {
      await pc.setRemoteDescription(new RTCSessionDescription(call.offer as RTCSessionDescriptionInit));
    }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);

    await updateDoc(callDocRef, {
      status: 'accepted',
      answer: { type: answer.type, sdp: answer.sdp || '' },
      updatedAt: serverTimestamp(),
    });

    setActiveCall({ ...call, status: 'accepted' });
    setConnState('connecting');

    unsubCallRef.current = onSnapshot(callDocRef, (snap) => {
      if (!snap.exists()) return;
      const d = snap.data() as CallRecord;
      if (d.status === 'ended' || d.status === 'rejected') cleanupMedia();
    });

    unsubCandsRef.current = onSnapshot(query(candidatesCol, limit(60)), (snap) => {
      snap.docChanges().forEach((change) => {
        if (change.type === 'added') {
          const c = change.doc.data() as { senderUid: string; candidate: string; sdpMid?: string; sdpMLineIndex?: number };
          if (c.senderUid !== uid && c.candidate) {
            void pc.addIceCandidate(
              new RTCIceCandidate({
                candidate: c.candidate,
                sdpMid: c.sdpMid || undefined,
                sdpMLineIndex: c.sdpMLineIndex ?? undefined,
              }),
            );
          }
        }
      });
    });
  }, [uid, cleanupMedia]);

  // Auto-answer when the user taps Accept on the global incoming call popup
  useEffect(() => {
    const answerCallId = searchParams.get('answer');
    if (!answerCallId || !uid) return;
    setSearchParams({}, { replace: true });
    getDoc(doc(db, 'calls', answerCallId))
      .then((snap) => {
        if (!snap.exists()) return;
        const call = snap.data() as CallRecord;
        if (call.calleeUid === uid && call.status === 'ringing') {
          void acceptIncoming(call);
        }
      })
      .catch(() => {
        setError('Unable to answer that call. It may have ended.');
      });
  }, [searchParams, uid, setSearchParams, acceptIncoming]);

  const endActiveCall = async () => {
    if (!activeCall) return;
    const callId = activeCall.callId;
    const dur = elapsedSec;
    cleanupMedia();
    try {
      await updateDoc(doc(db, 'calls', callId), {
        status: 'ended',
        durationSeconds: dur,
        endedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } catch {
      // call may already be terminated by peer
    }
  };

  const toggleMute = () => {
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = muted;
    });
    setMuted((v) => !v);
  };

  const toggleVideo = () => {
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = videoOff;
    });
    setVideoOff((v) => !v);
  };

  const handleFormCall = (e: FormEvent, type: CallType) => {
    e.preventDefault();
    void startCall(peerHandle, type);
  };

  const handleDeleteCall = async (call: CallRecord) => {
    if (!uid || call.status === 'ringing' || call.status === 'accepted') return;
    setError(null);
    setDeletingCallId(call.callId);
    try {
      await updateDoc(doc(db, 'calls', call.callId), {
        deletedBy: arrayUnion(uid),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete call record.');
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
    setError(null);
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
      setError(err instanceof Error ? err.message : 'Unable to clear call history.');
    } finally {
      setClearingAll(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)]">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight">Calls</h1>
          <p className="text-xs text-[var(--text-muted)]">WebRTC voice & video calling</p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl flex-1 space-y-6 p-4 sm:p-6">
        <div className="flex items-start gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface)] p-3.5 text-xs leading-relaxed text-[var(--text-muted)]">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent-2)]" aria-hidden="true" />
          <p>
            Free-tier WebRTC uses public STUN servers (<span className="font-mono-tabular">stun.l.google.com</span>). Calling works across many home/mobile networks, but strict symmetric NATs or corporate firewalls require a TURN relay server (not provisioned on the zero-budget tier).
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
          {error && <p role="alert" className="mt-2.5 text-xs text-[var(--danger)]">{error}</p>}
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
                        onClick={() => void startCall(peerUser, c.callType)}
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

      {/* Active Call Overlay */}
      {activeCall && (
        <div className="fixed inset-0 z-50 flex flex-col bg-[#080D0B] text-white">
          <div className="flex items-center justify-between px-5 py-4">
            <div>
              <p className="font-display text-lg font-bold">
                {activeCall.callerUid === uid
                  ? activeCall.calleeDisplayName || activeCall.calleeUsername
                  : activeCall.callerDisplayName || activeCall.callerUsername}
              </p>
              <p className="font-mono-tabular text-xs text-white/70">
                {connState === 'connected' ? formatCallDuration(elapsedSec) : connState}
              </p>
            </div>
            <span className="text-xs text-white/60 capitalize">{activeCall.callType} call · STUN</span>
          </div>

          <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
            <video ref={remoteVideoRef} autoPlay playsInline className="h-full w-full rounded-2xl bg-[#111A14] object-cover" />
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`absolute bottom-8 right-8 h-36 w-28 rounded-xl border border-white/20 bg-black object-cover ${activeCall.callType === 'voice' ? 'hidden' : ''}`}
            />
          </div>

          <div className="flex items-center justify-center gap-4 pb-10 pt-4">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
              className={`flex h-14 w-14 items-center justify-center rounded-full ${muted ? 'bg-white text-[#080D0B]' : 'bg-white/15 text-white'}`}
            >
              {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            {activeCall.callType === 'video' && (
              <button
                type="button"
                onClick={toggleVideo}
                aria-label={videoOff ? 'Turn camera on' : 'Turn camera off'}
                className={`flex h-14 w-14 items-center justify-center rounded-full ${videoOff ? 'bg-white text-[#080D0B]' : 'bg-white/15 text-white'}`}
              >
                {videoOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => void endActiveCall()}
              aria-label="End call"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#C93B3B] text-white"
            >
              <PhoneOff className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
