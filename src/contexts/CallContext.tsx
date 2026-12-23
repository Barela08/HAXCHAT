import {
  addDoc,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  AlertCircle,
  Mic,
  MicOff,
  PhoneOff,
  RefreshCw,
  Video,
  VideoOff,
  X,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { IncomingCallOverlay } from '../components/IncomingCallOverlay';
import { useAuth } from './AuthContext';
import { db } from '../lib/firebase';
import { checkClientRateLimit } from '../lib/rateLimit';
import type { CallRecord, CallType, Conversation, UsernameReservation } from '../lib/types';
import {
  formatCallDuration,
  generateSafeId,
  getConversationId,
  normalizeUsername,
} from '../lib/validation';

const STUN_SERVERS: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun4.l.google.com:19302' },
  ],
};

export interface DirectCallPeer {
  uid: string;
  username: string;
  displayName?: string;
  photoURL?: string;
}

interface CallContextValue {
  activeCall: CallRecord | null;
  incomingCall: CallRecord | null;
  callError: string | null;
  clearCallError: () => void;
  startCallByPeer: (peer: DirectCallPeer, callType: CallType) => Promise<void>;
  startCallByHandle: (rawHandle: string, callType: CallType) => Promise<void>;
}

const CallContext = createContext<CallContextValue | null>(null);

export function useCall(): CallContextValue {
  const ctx = useContext(CallContext);
  if (!ctx) throw new Error('useCall must be used inside CallProvider');
  return ctx;
}

function mapMediaError(err: unknown, callType: CallType): string {
  const name = err instanceof DOMException || err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return callType === 'video'
      ? 'Camera & microphone permission denied. Allow access in your browser site settings and retry.'
      : 'Microphone permission denied. Allow microphone access in your browser site settings and retry.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return callType === 'video'
      ? 'No camera or microphone found on this device.'
      : 'No microphone found on this device.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Your camera or microphone is already in use by another app or tab.';
  }
  return callType === 'video'
    ? 'Could not access your camera and microphone. Check browser permissions and HTTPS.'
    : 'Could not access your microphone. Check browser permissions and HTTPS.';
}

async function acquireMediaStream(callType: CallType, facingMode: 'user' | 'environment'): Promise<MediaStream> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    throw new Error('Calling requires a modern browser over HTTPS.');
  }
  if (callType === 'voice') {
    return navigator.mediaDevices.getUserMedia({ audio: true, video: false });
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      audio: true,
      video: { facingMode, width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  } catch {
    // Fallback to generic constraints for webcams that reject ideal dimensions/facingMode
    return navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  }
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { user, profile, privateInfo } = useAuth();
  const navigate = useNavigate();

  const [incomingCall, setIncomingCall] = useState<CallRecord | null>(null);
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [connState, setConnState] = useState<string>('idle');
  const [muted, setMuted] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [peerPhotoURL, setPeerPhotoURL] = useState<string | undefined>(undefined);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const handledCallIdsRef = useRef<Set<string>>(new Set());
  const unsubCallRef = useRef<(() => void) | null>(null);
  const unsubCandsRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeCallIdRef = useRef<string | null>(null);

  const uid = user?.uid || '';

  useEffect(() => {
    activeCallIdRef.current = activeCall?.callId ?? null;
  }, [activeCall?.callId]);

  const attachStreamsToElements = useCallback(() => {
    if (localVideoRef.current && localStreamRef.current) {
      if (localVideoRef.current.srcObject !== localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      void localVideoRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      if (remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
      }
      void remoteVideoRef.current.play().catch(() => {});
    }
  }, []);

  // Re-attach media streams whenever Active Call Overlay mounts or remote stream arrives
  useEffect(() => {
    if (!activeCall) return;
    attachStreamsToElements();
    const id = window.setTimeout(attachStreamsToElements, 120);
    return () => window.clearTimeout(id);
  }, [activeCall, hasRemoteStream, attachStreamsToElements]);

  const cleanupMedia = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (unsubCallRef.current) {
      unsubCallRef.current();
      unsubCallRef.current = null;
    }
    if (unsubCandsRef.current) {
      unsubCandsRef.current();
      unsubCandsRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.ontrack = null;
      pcRef.current.onicecandidate = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    remoteStreamRef.current = null;
    pendingIceRef.current = [];
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    setActiveCall(null);
    setHasRemoteStream(false);
    setElapsedSec(0);
    setMuted(false);
    setVideoOff(false);
    setFacingMode('user');
    setConnState('idle');
    setPeerPhotoURL(undefined);
  }, []);

  useEffect(() => () => cleanupMedia(), [cleanupMedia]);

  // Global listener for incoming ringing calls anywhere in the app
  useEffect(() => {
    if (!uid || !user?.emailVerified) {
      setIncomingCall(null);
      return;
    }
    const q = query(
      collection(db, 'calls'),
      where('calleeUid', '==', uid),
      where('status', '==', 'ringing'),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        if (activeCallIdRef.current) {
          setIncomingCall(null);
          return;
        }
        const ringingDocs = snap.docs
          .map((d) => d.data() as CallRecord)
          .filter((c) => !handledCallIdsRef.current.has(c.callId))
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        setIncomingCall(ringingDocs[0] ?? null);
      },
      () => {},
    );
    return unsub;
  }, [uid, user?.emailVerified]);

  const flushPendingIce = useCallback(async (pc: RTCPeerConnection) => {
    const queued = [...pendingIceRef.current];
    pendingIceRef.current = [];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale candidate errors
      }
    }
  }, []);

  const setupPeerConnection = useCallback(
    (stream: MediaStream, callId: string) => {
      const pc = new RTCPeerConnection(STUN_SERVERS);
      pcRef.current = pc;
      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream);
      });

      pc.ontrack = (event) => {
        if (event.streams && event.streams[0]) {
          remoteStreamRef.current = event.streams[0];
        } else if (event.track) {
          remoteStream.addTrack(event.track);
          remoteStreamRef.current = remoteStream;
        }
        setHasRemoteStream(true);
        attachStreamsToElements();
      };

      pc.onconnectionstatechange = () => {
        setConnState(pc.connectionState);
        if (pc.connectionState === 'connected' && !timerRef.current) {
          timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
        }
        if (pc.connectionState === 'failed') {
          setCallError('Connection failed. Strict firewall/NAT networks may block direct peer-to-peer WebRTC without a TURN relay.');
        }
      };

      const candidatesCol = collection(db, 'calls', callId, 'candidates');
      pc.onicecandidate = (e) => {
        if (e.candidate && uid) {
          void addDoc(candidatesCol, {
            senderUid: uid,
            candidate: e.candidate.candidate,
            sdpMid: e.candidate.sdpMid ?? '',
            sdpMLineIndex: e.candidate.sdpMLineIndex ?? 0,
            createdAt: serverTimestamp(),
          }).catch(() => {});
        }
      };

      return { pc, candidatesCol };
    },
    [uid, attachStreamsToElements],
  );

  const subscribeToCandidates = useCallback(
    (candidatesCol: ReturnType<typeof collection>, pc: RTCPeerConnection) => {
      unsubCandsRef.current = onSnapshot(query(candidatesCol, limit(80)), (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const c = change.doc.data() as {
            senderUid: string;
            candidate: string;
            sdpMid?: string;
            sdpMLineIndex?: number;
          };
          if (!c.candidate || c.senderUid === uid) return;
          const init: RTCIceCandidateInit = {
            candidate: c.candidate,
            sdpMid: c.sdpMid || undefined,
            sdpMLineIndex: c.sdpMLineIndex ?? undefined,
          };
          if (pc.remoteDescription && pc.remoteDescription.type) {
            void pc.addIceCandidate(new RTCIceCandidate(init)).catch(() => {});
          } else {
            pendingIceRef.current.push(init);
          }
        });
      });
    },
    [uid],
  );

  const startCallByPeer = useCallback(
    async (peer: DirectCallPeer, callType: CallType) => {
      setCallError(null);
      if (!uid || !profile) {
        setCallError('Please wait for your account to finish loading.');
        return;
      }
      if (activeCallIdRef.current) {
        setCallError('You are already in a call.');
        return;
      }
      if (peer.uid === uid) {
        setCallError('You cannot call yourself.');
        return;
      }
      const rl = checkClientRateLimit('call_start', uid);
      if (!rl.allowed) {
        setCallError(rl.message || 'Too many call attempts. Please wait.');
        return;
      }

      // Verify block & accepted message request gate before acquiring mic/camera
      try {
        const myBlockSnap = await getDoc(doc(db, 'users', uid, 'blocks', peer.uid));
        if (myBlockSnap.exists()) {
          setCallError(`You have blocked @${peer.username}. Unblock them to place a call.`);
          return;
        }
        const convSnap = await getDoc(doc(db, 'conversations', getConversationId(uid, peer.uid)));
        if (!convSnap.exists()) {
          setCallError(`Send a message request to @${peer.username} and wait for acceptance before calling.`);
          return;
        }
        const convData = convSnap.data() as Conversation;
        if (convData.requestStatus && convData.requestStatus !== 'accepted') {
          setCallError(`Calling unlocks once @${peer.username} accepts your message request.`);
          return;
        }
      } catch {
        setCallError('Unable to verify call permission right now.');
        return;
      }

      let stream: MediaStream;
      try {
        stream = await acquireMediaStream(callType, 'user');
      } catch (err) {
        setCallError(mapMediaError(err, callType));
        return;
      }

      cleanupMedia();
      localStreamRef.current = stream;
      setPeerPhotoURL(peer.photoURL);

      const callId = generateSafeId('call');
      handledCallIdsRef.current.add(callId);
      const callDocRef = doc(db, 'calls', callId);
      const { pc, candidatesCol } = setupPeerConnection(stream, callId);

      // Show call overlay right away so user stays in place and sees their camera preview immediately
      const draftCall: CallRecord = {
        callId,
        callerUid: uid,
        callerUsername: profile.username,
        callerDisplayName: profile.displayName,
        calleeUid: peer.uid,
        calleeUsername: peer.username,
        calleeDisplayName: peer.displayName || peer.username,
        callType,
        status: 'ringing',
        offer: null,
        durationSeconds: 0,
        createdAt: null,
        updatedAt: null,
      };
      setActiveCall(draftCall);
      setConnState('calling');

      try {
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: callType === 'video',
        });
        await pc.setLocalDescription(offer);

        await setDoc(callDocRef, {
          callId,
          callerUid: uid,
          callerUsername: profile.username,
          callerDisplayName: profile.displayName,
          calleeUid: peer.uid,
          calleeUsername: peer.username,
          calleeDisplayName: peer.displayName || peer.username,
          callType,
          status: 'ringing',
          offer: { type: offer.type, sdp: offer.sdp || '' },
          durationSeconds: 0,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        cleanupMedia();
        setCallError('Call could not be started. Make sure your request is accepted and neither user is blocked.');
        return;
      }

      subscribeToCandidates(candidatesCol, pc);

      unsubCallRef.current = onSnapshot(callDocRef, async (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as CallRecord;
        setActiveCall(data);
        if (data.answer && pc.signalingState !== 'stable' && !pc.remoteDescription) {
          try {
            await pc.setRemoteDescription(new RTCSessionDescription(data.answer as RTCSessionDescriptionInit));
            await flushPendingIce(pc);
          } catch {
            setCallError('Unable to complete media handshake for this call.');
          }
        }
        if (data.status === 'rejected' || data.status === 'ended' || data.status === 'missed') {
          if (data.status === 'rejected') {
            setCallError(`@${peer.username} declined the call.`);
          }
          cleanupMedia();
        }
      });
    },
    [uid, profile, cleanupMedia, setupPeerConnection, subscribeToCandidates, flushPendingIce],
  );

  const startCallByHandle = useCallback(
    async (rawHandle: string, callType: CallType) => {
      setCallError(null);
      if (!uid || !profile) return;
      const clean = normalizeUsername(rawHandle);
      if (!clean) {
        setCallError('Enter a username to call.');
        return;
      }
      if (clean === profile.usernameLowercase) {
        setCallError('You cannot call yourself.');
        return;
      }
      try {
        const targetSnap = await getDoc(doc(db, 'usernames', clean));
        if (!targetSnap.exists()) {
          setCallError(`User @${clean} not found.`);
          return;
        }
        const target = targetSnap.data() as UsernameReservation;
        await startCallByPeer(
          {
            uid: target.uid,
            username: target.username,
            displayName: target.displayName,
            photoURL: target.photoURL,
          },
          callType,
        );
      } catch {
        setCallError('Unable to look up that user right now.');
      }
    },
    [uid, profile, startCallByPeer],
  );

  const acceptIncoming = useCallback(
    async (call: CallRecord) => {
      handledCallIdsRef.current.add(call.callId);
      setIncomingCall(null);
      setCallError(null);

      let stream: MediaStream;
      try {
        stream = await acquireMediaStream(call.callType, 'user');
      } catch (err) {
        setCallError(mapMediaError(err, call.callType));
        return;
      }

      cleanupMedia();
      localStreamRef.current = stream;

      const callDocRef = doc(db, 'calls', call.callId);
      const { pc, candidatesCol } = setupPeerConnection(stream, call.callId);

      setActiveCall({ ...call, status: 'accepted' });
      setConnState('connecting');

      // Fetch caller photo for voice/waiting view
      getDoc(doc(db, 'usersPublic', call.callerUid))
        .then((s) => {
          if (s.exists()) setPeerPhotoURL((s.data() as { photoURL?: string }).photoURL);
        })
        .catch(() => {});

      subscribeToCandidates(candidatesCol, pc);

      try {
        // Re-fetch latest call doc to ensure offer SDP is present
        const freshSnap = await getDoc(callDocRef);
        const fresh = freshSnap.exists() ? (freshSnap.data() as CallRecord) : call;
        if (!fresh.offer) {
          throw new Error('Missing caller offer.');
        }
        await pc.setRemoteDescription(new RTCSessionDescription(fresh.offer as RTCSessionDescriptionInit));
        await flushPendingIce(pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        await updateDoc(callDocRef, {
          status: 'accepted',
          answer: { type: answer.type, sdp: answer.sdp || '' },
          updatedAt: serverTimestamp(),
        });
      } catch {
        cleanupMedia();
        setCallError('Could not connect to the incoming call. It may have ended.');
        return;
      }

      unsubCallRef.current = onSnapshot(callDocRef, (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as CallRecord;
        if (d.status === 'ended' || d.status === 'rejected' || d.status === 'missed') {
          cleanupMedia();
        }
      });
    },
    [cleanupMedia, setupPeerConnection, subscribeToCandidates, flushPendingIce],
  );

  const declineIncoming = useCallback((call: CallRecord) => {
    handledCallIdsRef.current.add(call.callId);
    setIncomingCall(null);
    void updateDoc(doc(db, 'calls', call.callId), {
      status: 'rejected',
      endedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }, []);

  const messageInstead = useCallback(
    (call: CallRecord) => {
      declineIncoming(call);
      navigate(`/app/chats/${getConversationId(uid, call.callerUid)}`);
    },
    [declineIncoming, navigate, uid],
  );

  const endActiveCall = useCallback(async () => {
    const call = activeCall;
    if (!call) return;
    const callId = call.callId;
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
  }, [activeCall, elapsedSec, cleanupMedia]);

  const toggleMute = () => {
    const nextMuted = !muted;
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextMuted;
    });
    setMuted(nextMuted);
  };

  const toggleVideo = () => {
    const nextOff = !videoOff;
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextOff;
    });
    setVideoOff(nextOff);
  };

  const switchCamera = async () => {
    if (!activeCall || activeCall.callType !== 'video' || !pcRef.current) return;
    const nextFacing: 'user' | 'environment' = facingMode === 'user' ? 'environment' : 'user';
    try {
      const nextStream = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: nextFacing },
      });
      const newTrack = nextStream.getVideoTracks()[0];
      if (!newTrack) return;
      const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
      if (sender) {
        await sender.replaceTrack(newTrack);
      }
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      localStreamRef.current?.addTrack(newTrack);
      newTrack.enabled = !videoOff;
      setFacingMode(nextFacing);
      attachStreamsToElements();
    } catch {
      setCallError('Unable to switch camera on this device.');
    }
  };

  const activePeerName = activeCall
    ? activeCall.callerUid === uid
      ? activeCall.calleeDisplayName || activeCall.calleeUsername
      : activeCall.callerDisplayName || activeCall.callerUsername
    : '';

  const statusLabel =
    connState === 'connected'
      ? formatCallDuration(elapsedSec)
      : connState === 'calling'
        ? 'Ringing…'
        : connState === 'connecting'
          ? 'Connecting…'
          : connState === 'failed'
            ? 'Connection failed'
            : connState;

  return (
    <CallContext.Provider
      value={{
        activeCall,
        incomingCall,
        callError,
        clearCallError: () => setCallError(null),
        startCallByPeer,
        startCallByHandle,
      }}
    >
      {children}

      {/* In-place Call Error Toast */}
      {callError && !activeCall && (
        <div
          role="alert"
          className="fixed left-1/2 top-4 z-[95] flex w-[calc(100%-2rem)] max-w-md -translate-x-1/2 items-start gap-2.5 rounded-2xl border border-[var(--danger)]/40 bg-[#1B0B0D]/95 px-4 py-3 text-xs text-red-100 shadow-2xl backdrop-blur-md"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" aria-hidden="true" />
          <p className="flex-1 leading-relaxed">{callError}</p>
          <button
            type="button"
            onClick={() => setCallError(null)}
            aria-label="Dismiss call error"
            className="rounded-lg p-0.5 text-white/60 hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Global Incoming Call Popup */}
      {incomingCall && !activeCall && (
        <IncomingCallOverlay
          call={incomingCall}
          soundEnabled={privateInfo?.notificationSettings?.sound !== false}
          vibrationEnabled={privateInfo?.notificationSettings?.vibration !== false}
          onAccept={(call) => void acceptIncoming(call)}
          onDecline={declineIncoming}
          onMessage={messageInstead}
        />
      )}

      {/* Global In-Place Active Voice/Video Call Overlay */}
      {activeCall && (
        <div className="fixed inset-0 z-[100] flex flex-col bg-[#060C09] text-white">
          <div className="flex items-center justify-between px-5 py-4">
            <div className="min-w-0">
              <p className="truncate font-display text-lg font-bold">{activePeerName}</p>
              <p className="font-mono-tabular text-xs text-[#39E879]">{statusLabel}</p>
            </div>
            <span className="shrink-0 text-xs text-white/55 capitalize">
              {activeCall.callType} call
            </span>
          </div>

          {callError && (
            <div className="mx-5 rounded-xl border border-red-500/40 bg-red-500/15 px-3.5 py-2 text-xs text-red-200">
              {callError}
            </div>
          )}

          <div className="relative flex flex-1 items-center justify-center overflow-hidden p-4">
            {/* Remote video (always mounted so stream attaches reliably) */}
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className={`h-full w-full rounded-2xl bg-[#0D1813] object-cover ${
                activeCall.callType === 'video' && hasRemoteStream ? 'block' : 'hidden'
              }`}
            />

            {/* Voice call or waiting avatar view */}
            {(activeCall.callType === 'voice' || !hasRemoteStream) && (
              <div className="flex flex-col items-center gap-4 text-center">
                <div className="relative flex h-36 w-36 items-center justify-center">
                  <span
                    aria-hidden="true"
                    className="absolute inset-0 animate-pulse rounded-full border border-[#39E879]/35 bg-[#39E879]/10"
                  />
                  <Avatar name={activePeerName} photoURL={peerPhotoURL} size="xl" />
                </div>
                <div>
                  <p className="font-display text-xl font-bold">{activePeerName}</p>
                  <p className="mt-1 text-xs text-white/60">{statusLabel}</p>
                </div>
              </div>
            )}

            {/* Local self-preview PiP for video calls */}
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`absolute bottom-6 right-6 h-36 w-28 rounded-2xl border border-white/25 bg-black object-cover shadow-xl sm:h-44 sm:w-32 ${
                activeCall.callType === 'video' && !videoOff ? 'block' : 'hidden'
              }`}
              style={{ transform: facingMode === 'user' ? 'scaleX(-1)' : 'none' }}
            />
          </div>

          <div className="flex items-center justify-center gap-4 pb-10 pt-4 pb-safe">
            <button
              type="button"
              onClick={toggleMute}
              aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
              className={`flex h-14 w-14 items-center justify-center rounded-full transition ${
                muted ? 'bg-white text-[#080D0B]' : 'bg-white/15 text-white hover:bg-white/25'
              }`}
            >
              {muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
            </button>
            {activeCall.callType === 'video' && (
              <>
                <button
                  type="button"
                  onClick={toggleVideo}
                  aria-label={videoOff ? 'Turn camera on' : 'Turn camera off'}
                  className={`flex h-14 w-14 items-center justify-center rounded-full transition ${
                    videoOff ? 'bg-white text-[#080D0B]' : 'bg-white/15 text-white hover:bg-white/25'
                  }`}
                >
                  {videoOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                </button>
                <button
                  type="button"
                  onClick={() => void switchCamera()}
                  aria-label="Switch camera"
                  className="flex h-14 w-14 items-center justify-center rounded-full bg-white/15 text-white transition hover:bg-white/25"
                >
                  <RefreshCw className="h-5 w-5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void endActiveCall()}
              aria-label="End call"
              className="flex h-14 w-14 items-center justify-center rounded-full bg-[#E5484D] text-white transition hover:bg-[#F2555A]"
            >
              <PhoneOff className="h-5 w-5" />
            </button>
          </div>
        </div>
      )}
    </CallContext.Provider>
  );
}
