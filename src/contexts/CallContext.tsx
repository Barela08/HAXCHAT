import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AlertCircle,
  Mic,
  MicOff,
  Pause,
  PhoneOff,
  Play,
  RefreshCw,
  Signal,
  Sparkles,
  UserPlus,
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
import { UserProfileModal } from '../components/UserProfileModal';
import { useAuth } from './AuthContext';
import { db } from '../lib/firebase';
import {
  buildCallLogText,
  closeSystemNotifications,
  isGlobalNotificationsEnabled,
  showSystemNotification,
} from '../lib/preferences';
import { checkClientRateLimit } from '../lib/rateLimit';
import type {
  CallRecord,
  CallType,
  Conversation,
  UserChatMeta,
  UsernameReservation,
} from '../lib/types';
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

interface VideoFilterOption {
  id: string;
  label: string;
  css: string;
}

const VIDEO_FILTERS: VideoFilterOption[] = [
  { id: 'normal', label: 'Normal', css: 'none' },
  { id: 'vivid', label: 'Vivid', css: 'saturate(1.45) contrast(1.08)' },
  { id: 'warm', label: 'Warm', css: 'sepia(0.28) saturate(1.25) brightness(1.04)' },
  { id: 'cool', label: 'Cool', css: 'hue-rotate(18deg) saturate(1.18) brightness(1.03)' },
  { id: 'glow', label: 'Glow', css: 'brightness(1.12) contrast(0.95) saturate(1.15)' },
  { id: 'bw', label: 'B&W', css: 'grayscale(1) contrast(1.15)' },
  { id: 'vintage', label: 'Vintage', css: 'sepia(0.55) contrast(1.05) brightness(0.96)' },
  { id: 'cinema', label: 'Cinema', css: 'contrast(1.22) saturate(0.85) hue-rotate(-6deg)' },
];

export interface DirectCallPeer {
  uid: string;
  username: string;
  displayName?: string;
  photoURL?: string;
}

interface ExtraParticipant {
  callId: string;
  peer: DirectCallPeer;
  status: 'ringing' | 'connected' | 'ended';
  pc: RTCPeerConnection;
  unsubCall?: () => void;
  unsubCands?: () => void;
}

interface NetStatsState {
  label: string;
  rttMs: number | null;
  quality: 'good' | 'fair' | 'poor';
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

async function acquireMediaStream(
  callType: CallType,
  facingMode: 'user' | 'environment',
): Promise<MediaStream> {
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
    return navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  }
}

function formatBitrate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '—';
  if (bps >= 1_000_000) return `${(bps / 1_000_000).toFixed(1)} Mbps`;
  return `${Math.round(bps / 1000)} Kbps`;
}

export function CallProvider({ children }: { children: ReactNode }) {
  const { user, profile, privateInfo } = useAuth();
  const navigate = useNavigate();

  const [incomingCall, setIncomingCall] = useState<CallRecord | null>(null);
  const [activeCall, setActiveCall] = useState<CallRecord | null>(null);
  const [connState, setConnState] = useState<string>('idle');
  const [muted, setMuted] = useState(false);
  const [onHold, setOnHold] = useState(false);
  const [videoOff, setVideoOff] = useState(false);
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [elapsedSec, setElapsedSec] = useState(0);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);
  const [callError, setCallError] = useState<string | null>(null);
  const [peerPhotoURL, setPeerPhotoURL] = useState<string | undefined>(undefined);
  const [activeFilterId, setActiveFilterId] = useState<string>('normal');
  const [showFilters, setShowFilters] = useState(false);
  const [showAddParticipant, setShowAddParticipant] = useState(false);
  const [addableChats, setAddableChats] = useState<UserChatMeta[]>([]);
  const [loadingAddable, setLoadingAddable] = useState(false);
  const [extraParticipants, setExtraParticipants] = useState<Array<{ callId: string; peer: DirectCallPeer; status: string }>>([]);
  const [showPeerProfile, setShowPeerProfile] = useState(false);
  const [netStats, setNetStats] = useState<NetStatsState>({
    label: 'Checking…',
    rttMs: null,
    quality: 'fair',
  });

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
  const statsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastBytesRef = useRef<{ bytes: number; ts: number }>({ bytes: 0, ts: 0 });
  const activeCallIdRef = useRef<string | null>(null);
  const callStartedAtMsRef = useRef<number>(Date.now());
  const loggedCallIdsRef = useRef<Set<string>>(new Set());
  const extraPeersRef = useRef<Map<string, ExtraParticipant>>(new Map());
  const remoteAudioContainerRef = useRef<HTMLDivElement | null>(null);

  const uid = user?.uid || '';

  useEffect(() => {
    activeCallIdRef.current = activeCall?.callId ?? null;
  }, [activeCall?.callId]);

  const activeFilterCss =
    VIDEO_FILTERS.find((f) => f.id === activeFilterId)?.css || 'none';

  /** Write a structured call event message directly inside the 1:1 chat thread. */
  const logCallIntoChat = useCallback(
    async (
      call: CallRecord,
      finalStatus: 'ended' | 'rejected' | 'missed',
      durationSeconds: number,
    ) => {
      if (!uid || loggedCallIdsRef.current.has(call.callId)) return;
      loggedCallIdsRef.current.add(call.callId);
      const otherUid = call.callerUid === uid ? call.calleeUid : call.callerUid;
      const convId = getConversationId(uid, otherUid);
      const startedAtMs = call.createdAt?.toMillis?.() || callStartedAtMsRef.current || Date.now();
      const endedAtMs = Date.now();
      const msgId = `calllog_${call.callId}`;
      const callText = buildCallLogText({
        kind: 'call_log',
        callId: call.callId,
        callType: call.callType,
        status: finalStatus,
        callerUid: call.callerUid,
        calleeUid: call.calleeUid,
        startedAtMs,
        endedAtMs,
        durationSeconds,
      });
      const preview =
        finalStatus === 'rejected'
          ? `Declined ${call.callType} call`
          : finalStatus === 'missed'
            ? `Missed ${call.callType} call`
            : `${call.callType === 'video' ? 'Video' : 'Voice'} call · ${formatCallDuration(durationSeconds)}`;

      try {
        const msgRef = doc(db, 'conversations', convId, 'messages', msgId);
        const existing = await getDoc(msgRef);
        if (existing.exists()) return;
        const batch = writeBatch(db);
        batch.set(msgRef, {
          messageId: msgId,
          conversationId: convId,
          senderId: uid,
          messageType: 'system',
          text: callText,
          replyTo: null,
          attachment: null,
          reactions: {},
          forwarded: false,
          edited: false,
          deleted: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'conversations', convId), {
          lastMessageText: preview.slice(0, 180),
          lastMessageSenderId: uid,
          lastMessageType: 'system',
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'users', uid, 'chats', convId), {
          lastMessageText: preview.slice(0, 180),
          lastMessageSenderId: uid,
          lastMessageType: 'system',
          updatedAt: serverTimestamp(),
        });
        batch.update(doc(db, 'users', otherUid, 'chats', convId), {
          lastMessageText: preview.slice(0, 180),
          lastMessageSenderId: uid,
          lastMessageType: 'system',
          unreadCount: increment(finalStatus === 'missed' || finalStatus === 'rejected' ? 1 : 0),
          updatedAt: serverTimestamp(),
        });
        await batch.commit();
      } catch {
        // Conversation may be blocked or rules may reject duplicate log; ignore gracefully
      }
    },
    [uid],
  );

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

  useEffect(() => {
    if (!activeCall) return;
    attachStreamsToElements();
    const id = window.setTimeout(attachStreamsToElements, 120);
    return () => window.clearTimeout(id);
  }, [activeCall, hasRemoteStream, attachStreamsToElements]);

  // Live network speed & latency monitor using WebRTC getStats() + navigator.connection fallback
  useEffect(() => {
    if (!activeCall) {
      if (statsTimerRef.current) {
        clearInterval(statsTimerRef.current);
        statsTimerRef.current = null;
      }
      lastBytesRef.current = { bytes: 0, ts: 0 };
      return;
    }

    const updateNetStats = async () => {
      const pc = pcRef.current;
      let bps = 0;
      let rttMs: number | null = null;

      if (pc) {
        try {
          const report = await pc.getStats();
          let totalBytes = 0;
          report.forEach((stat) => {
            if (stat.type === 'inbound-rtp' && typeof stat.bytesReceived === 'number') {
              totalBytes += stat.bytesReceived;
            } else if (stat.type === 'outbound-rtp' && typeof stat.bytesSent === 'number') {
              totalBytes += stat.bytesSent;
            } else if (
              stat.type === 'candidate-pair' &&
              stat.state === 'succeeded' &&
              typeof stat.currentRoundTripTime === 'number'
            ) {
              rttMs = Math.round(stat.currentRoundTripTime * 1000);
            }
          });
          const now = Date.now();
          if (lastBytesRef.current.ts > 0 && totalBytes >= lastBytesRef.current.bytes) {
            const dt = (now - lastBytesRef.current.ts) / 1000;
            if (dt > 0) {
              bps = ((totalBytes - lastBytesRef.current.bytes) * 8) / dt;
            }
          }
          lastBytesRef.current = { bytes: totalBytes, ts: now };
        } catch {
          // ignore stats errors
        }
      }

      if (bps <= 0) {
        const navConn = (navigator as unknown as { connection?: { downlink?: number; rtt?: number } }).connection;
        if (navConn && typeof navConn.downlink === 'number' && navConn.downlink > 0) {
          bps = navConn.downlink * 1_000_000;
        }
        if (rttMs === null && navConn && typeof navConn.rtt === 'number' && navConn.rtt > 0) {
          rttMs = navConn.rtt;
        }
      }

      const quality: 'good' | 'fair' | 'poor' =
        (rttMs !== null && rttMs < 150) || bps >= 800_000
          ? 'good'
          : (rttMs !== null && rttMs < 350) || bps >= 180_000
            ? 'fair'
            : 'poor';

      setNetStats({
        label: bps > 0 ? formatBitrate(bps) : connState === 'connected' ? 'Stable' : 'Connecting',
        rttMs,
        quality,
      });
    };

    void updateNetStats();
    statsTimerRef.current = setInterval(() => void updateNetStats(), 1500);
    return () => {
      if (statsTimerRef.current) {
        clearInterval(statsTimerRef.current);
        statsTimerRef.current = null;
      }
    };
  }, [activeCall, connState]);

  const cleanupMedia = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (statsTimerRef.current) {
      clearInterval(statsTimerRef.current);
      statsTimerRef.current = null;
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
    // Close any added conference participant legs
    extraPeersRef.current.forEach((entry) => {
      entry.unsubCall?.();
      entry.unsubCands?.();
      entry.pc.close();
      void updateDoc(doc(db, 'calls', entry.callId), {
        status: 'ended',
        endedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    });
    extraPeersRef.current.clear();
    if (remoteAudioContainerRef.current) {
      remoteAudioContainerRef.current.innerHTML = '';
    }
    setExtraParticipants([]);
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
    setOnHold(false);
    setVideoOff(false);
    setFacingMode('user');
    setConnState('idle');
    setPeerPhotoURL(undefined);
    setActiveFilterId('normal');
    setShowFilters(false);
    setShowAddParticipant(false);
    setShowPeerProfile(false);
  }, []);

  useEffect(() => () => cleanupMedia(), [cleanupMedia]);

  // Global listener for incoming ringing calls anywhere in the app (even background/locked PWA)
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
        const newest = ringingDocs[0] ?? null;
        setIncomingCall(newest);

        if (
          newest &&
          isGlobalNotificationsEnabled() &&
          privateInfo?.notificationSettings?.calls !== false
        ) {
          void getDoc(doc(db, 'users', newest.callerUid))
            .then((callerSnap) => {
              const callerData = callerSnap.exists()
                ? (callerSnap.data() as { photoURL?: string; privacySettings?: { photoVisibility?: string } })
                : undefined;
              const callerPhoto =
                callerData?.privacySettings?.photoVisibility === 'nobody'
                  ? undefined
                  : callerData?.photoURL;
              return showSystemNotification({
                title: `Incoming ${newest.callType === 'video' ? 'Video' : 'Voice'} Call`,
                body: `${newest.callerDisplayName || `@${newest.callerUsername}`} is calling you on HAXCHAT`,
                tag: `incoming_call_${newest.callId}`,
                targetPath: '/app/chats',
                icon: callerPhoto,
                callId: newest.callId,
                requireInteraction: true,
                vibrate: [500, 250, 500, 250, 500, 250, 500],
                isCall: true,
              });
            })
            .catch(() => {
              void showSystemNotification({
                title: `Incoming ${newest.callType === 'video' ? 'Video' : 'Voice'} Call`,
                body: `${newest.callerDisplayName || `@${newest.callerUsername}`} is calling you on HAXCHAT`,
                tag: `incoming_call_${newest.callId}`,
                targetPath: '/app/chats',
                callId: newest.callId,
                requireInteraction: true,
                vibrate: [500, 250, 500, 250, 500, 250, 500],
                isCall: true,
              });
            });
        }
      },
      () => {},
    );
    return unsub;
  }, [uid, user?.emailVerified, privateInfo?.notificationSettings?.calls]);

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
      callStartedAtMsRef.current = Date.now();

      const callId = generateSafeId('call');
      handledCallIdsRef.current.add(callId);
      const callDocRef = doc(db, 'calls', callId);
      const { pc, candidatesCol } = setupPeerConnection(stream, callId);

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
          void logCallIntoChat(data, data.status, data.durationSeconds || 0);
          cleanupMedia();
        }
      });
    },
    [uid, profile, cleanupMedia, setupPeerConnection, subscribeToCandidates, flushPendingIce, logCallIntoChat],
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
      void closeSystemNotifications(`incoming_call_${call.callId}`);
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
      callStartedAtMsRef.current = call.createdAt?.toMillis?.() || Date.now();

      const callDocRef = doc(db, 'calls', call.callId);
      const { pc, candidatesCol } = setupPeerConnection(stream, call.callId);

      setActiveCall({ ...call, status: 'accepted' });
      setConnState('connecting');

      // Fetch real caller photo from users/{uid}
      getDoc(doc(db, 'users', call.callerUid))
        .then((s) => {
          if (s.exists()) {
            const d = s.data() as { photoURL?: string; privacySettings?: { photoVisibility?: string } };
            if (d.privacySettings?.photoVisibility !== 'nobody') {
              setPeerPhotoURL(d.photoURL);
            }
          }
        })
        .catch(() => {});

      subscribeToCandidates(candidatesCol, pc);

      try {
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
          void logCallIntoChat(d, d.status, d.durationSeconds || 0);
          cleanupMedia();
        }
      });
    },
    [cleanupMedia, setupPeerConnection, subscribeToCandidates, flushPendingIce, logCallIntoChat],
  );

  const declineIncoming = useCallback(
    (call: CallRecord) => {
      handledCallIdsRef.current.add(call.callId);
      void closeSystemNotifications(`incoming_call_${call.callId}`);
      setIncomingCall(null);
      void updateDoc(doc(db, 'calls', call.callId), {
        status: 'rejected',
        endedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
        .then(() => logCallIntoChat(call, 'rejected', 0))
        .catch(() => {});
    },
    [logCallIntoChat],
  );

  // Handle Answer / Decline tapped directly on OS / mobile notification shade
  useEffect(() => {
    const handleSwCallAction = (event: Event) => {
      const detail = (event as CustomEvent<{ action?: 'accept' | 'decline'; callId?: string }>).detail;
      if (!detail?.callId || !detail?.action) return;
      if (incomingCall && incomingCall.callId === detail.callId) {
        if (detail.action === 'accept') {
          void acceptIncoming(incomingCall);
        } else {
          declineIncoming(incomingCall);
        }
      }
    };
    window.addEventListener('haxchat:sw-call-action', handleSwCallAction);
    return () => window.removeEventListener('haxchat:sw-call-action', handleSwCallAction);
  }, [incomingCall, acceptIncoming, declineIncoming]);

  // Also honor ?callAction=accept|decline&callId=... when opened from a notification
  useEffect(() => {
    if (!incomingCall || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const callAction = params.get('callAction');
    const targetCallId = params.get('callId');
    if (callAction && targetCallId === incomingCall.callId) {
      params.delete('callAction');
      params.delete('callId');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
      if (callAction === 'accept') {
        void acceptIncoming(incomingCall);
      } else if (callAction === 'decline') {
        declineIncoming(incomingCall);
      }
    }
  }, [incomingCall, acceptIncoming, declineIncoming]);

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
    const finalStatus: 'ended' | 'missed' =
      connState === 'connected' || dur > 0 ? 'ended' : 'missed';
    cleanupMedia();
    try {
      await updateDoc(doc(db, 'calls', callId), {
        status: finalStatus,
        durationSeconds: dur,
        endedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await logCallIntoChat(call, finalStatus, dur);
    } catch {
      // call may already be terminated by peer
    }
  }, [activeCall, elapsedSec, connState, cleanupMedia, logCallIntoChat]);

  const toggleMute = () => {
    const nextMuted = !muted;
    if (!onHold) {
      localStreamRef.current?.getAudioTracks().forEach((t) => {
        t.enabled = !nextMuted;
      });
    }
    setMuted(nextMuted);
  };

  const toggleHold = () => {
    const nextHold = !onHold;
    setOnHold(nextHold);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !nextHold && !muted;
    });
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextHold && !videoOff;
    });
    // Also mute remote audio elements while on hold
    if (remoteVideoRef.current) {
      remoteVideoRef.current.muted = nextHold;
    }
    if (remoteAudioContainerRef.current) {
      remoteAudioContainerRef.current.querySelectorAll('audio').forEach((el) => {
        el.muted = nextHold;
      });
    }
  };

  const toggleVideo = () => {
    const nextOff = !videoOff;
    if (!onHold) {
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = !nextOff;
      });
    }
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
      if (sender) await sender.replaceTrack(newTrack);
      extraPeersRef.current.forEach((entry) => {
        const s = entry.pc.getSenders().find((snd) => snd.track?.kind === 'video');
        if (s) void s.replaceTrack(newTrack).catch(() => {});
      });
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.stop();
        localStreamRef.current?.removeTrack(t);
      });
      localStreamRef.current?.addTrack(newTrack);
      newTrack.enabled = !videoOff && !onHold;
      setFacingMode(nextFacing);
      attachStreamsToElements();
    } catch {
      setCallError('Unable to switch camera on this device.');
    }
  };

  const openAddParticipantModal = async () => {
    setShowAddParticipant(true);
    setShowFilters(false);
    if (!uid) return;
    setLoadingAddable(true);
    try {
      const snap = await getDocs(query(collection(db, 'users', uid, 'chats'), limit(30)));
      const primaryPeerUid = activeCall
        ? activeCall.callerUid === uid
          ? activeCall.calleeUid
          : activeCall.callerUid
        : '';
      const alreadyAdded = new Set(Array.from(extraPeersRef.current.values()).map((e) => e.peer.uid));
      const list = snap.docs
        .map((d) => d.data() as UserChatMeta)
        .filter((c) => c.peerUid !== primaryPeerUid && !alreadyAdded.has(c.peerUid));
      setAddableChats(list);
    } catch {
      setAddableChats([]);
    } finally {
      setLoadingAddable(false);
    }
  };

  const addParticipantToCall = async (chat: UserChatMeta) => {
    if (!activeCall || !uid || !profile || !localStreamRef.current) return;
    setShowAddParticipant(false);
    const peer: DirectCallPeer = {
      uid: chat.peerUid,
      username: chat.peerUsername,
      displayName: chat.peerDisplayName,
      photoURL: chat.peerPhotoURL,
    };
    const extraCallId = generateSafeId('call');
    handledCallIdsRef.current.add(extraCallId);
    const pc = new RTCPeerConnection(STUN_SERVERS);
    localStreamRef.current.getTracks().forEach((t) => pc.addTrack(t, localStreamRef.current!));

    const entry: ExtraParticipant = {
      callId: extraCallId,
      peer,
      status: 'ringing',
      pc,
    };
    extraPeersRef.current.set(extraCallId, entry);
    setExtraParticipants((prev) => [...prev, { callId: extraCallId, peer, status: 'ringing' }]);

    pc.ontrack = (event) => {
      if (event.streams && event.streams[0] && remoteAudioContainerRef.current) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.muted = onHold;
        audio.srcObject = event.streams[0];
        audio.dataset.callId = extraCallId;
        remoteAudioContainerRef.current.appendChild(audio);
      }
    };

    const candidatesCol = collection(db, 'calls', extraCallId, 'candidates');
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

    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: activeCall.callType === 'video',
      });
      await pc.setLocalDescription(offer);
      await setDoc(doc(db, 'calls', extraCallId), {
        callId: extraCallId,
        callerUid: uid,
        callerUsername: profile.username,
        callerDisplayName: profile.displayName,
        calleeUid: peer.uid,
        calleeUsername: peer.username,
        calleeDisplayName: peer.displayName || peer.username,
        callType: activeCall.callType,
        status: 'ringing',
        offer: { type: offer.type, sdp: offer.sdp || '' },
        durationSeconds: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      entry.unsubCands = onSnapshot(query(candidatesCol, limit(60)), (snap) => {
        snap.docChanges().forEach((change) => {
          if (change.type !== 'added') return;
          const c = change.doc.data() as { senderUid: string; candidate: string; sdpMid?: string; sdpMLineIndex?: number };
          if (!c.candidate || c.senderUid === uid || !pc.remoteDescription) return;
          void pc.addIceCandidate(new RTCIceCandidate({ candidate: c.candidate, sdpMid: c.sdpMid || undefined, sdpMLineIndex: c.sdpMLineIndex ?? undefined })).catch(() => {});
        });
      });

      entry.unsubCall = onSnapshot(doc(db, 'calls', extraCallId), async (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as CallRecord;
        if (d.answer && pc.signalingState !== 'stable' && !pc.remoteDescription) {
          await pc.setRemoteDescription(new RTCSessionDescription(d.answer as RTCSessionDescriptionInit)).catch(() => {});
        }
        if (d.status === 'accepted') {
          entry.status = 'connected';
          setExtraParticipants((prev) => prev.map((p) => (p.callId === extraCallId ? { ...p, status: 'connected' } : p)));
        } else if (d.status === 'ended' || d.status === 'rejected' || d.status === 'missed') {
          entry.unsubCall?.();
          entry.unsubCands?.();
          entry.pc.close();
          extraPeersRef.current.delete(extraCallId);
          setExtraParticipants((prev) => prev.filter((p) => p.callId !== extraCallId));
        }
      });
    } catch {
      pc.close();
      extraPeersRef.current.delete(extraCallId);
      setExtraParticipants((prev) => prev.filter((p) => p.callId !== extraCallId));
      setCallError(`Could not add @${peer.username} to the call.`);
    }
  };

  const activePeerUid = activeCall
    ? activeCall.callerUid === uid
      ? activeCall.calleeUid
      : activeCall.callerUid
    : null;
  const activePeerUsername = activeCall
    ? activeCall.callerUid === uid
      ? activeCall.calleeUsername
      : activeCall.callerUsername
    : '';
  const activePeerName = activeCall
    ? activeCall.callerUid === uid
      ? activeCall.calleeDisplayName || activeCall.calleeUsername
      : activeCall.callerDisplayName || activeCall.callerUsername
    : '';

  const statusLabel = onHold
    ? `On Hold · ${formatCallDuration(elapsedSec)}`
    : connState === 'connected'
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

      {/* Hidden container for extra conference audio streams */}
      <div ref={remoteAudioContainerRef} className="hidden" aria-hidden="true" />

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

      {/* Global Full-Screen Active Voice/Video Call Overlay */}
      {activeCall && (
        <div className="fixed inset-0 z-[105] flex h-[100dvh] w-full flex-col bg-[#050B08] text-white pt-safe">
          {/* Top bar: Peer info + Network speed indicator */}
          <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <button
              type="button"
              onClick={() => setShowPeerProfile(true)}
              className="flex min-w-0 items-center gap-2.5 text-left"
              aria-label={`View ${activePeerName}'s profile`}
            >
              <Avatar name={activePeerName} photoURL={peerPhotoURL} size="sm" />
              <div className="min-w-0">
                <p className="truncate font-display text-base font-bold sm:text-lg">{activePeerName}</p>
                <p className={`font-mono-tabular text-xs ${onHold ? 'text-amber-300' : 'text-[#39E879]'}`}>
                  {statusLabel}
                </p>
              </div>
            </button>

            <div className="flex shrink-0 items-center gap-2 rounded-full border border-white/15 bg-black/45 px-2.5 py-1.5 text-[10px] font-medium backdrop-blur-sm">
              <Signal
                className={`h-3.5 w-3.5 ${
                  netStats.quality === 'good'
                    ? 'text-[#39E879]'
                    : netStats.quality === 'fair'
                      ? 'text-amber-400'
                      : 'text-red-400'
                }`}
              />
              <span className="font-mono-tabular">{netStats.label}</span>
              {netStats.rttMs !== null && (
                <span className="hidden font-mono-tabular text-white/55 sm:inline">
                  {netStats.rttMs}ms
                </span>
              )}
            </div>
          </div>

          {/* Extra added participants strip */}
          {extraParticipants.length > 0 && (
            <div className="flex shrink-0 items-center gap-2 overflow-x-auto px-4 pb-2 sm:px-6">
              {extraParticipants.map((ep) => (
                <span
                  key={ep.callId}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1 text-[11px]"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      ep.status === 'connected' ? 'bg-[#39E879]' : 'animate-pulse bg-amber-400'
                    }`}
                  />
                  {ep.peer.displayName || ep.peer.username} · {ep.status}
                </span>
              ))}
            </div>
          )}

          {onHold && (
            <div className="mx-4 mb-2 shrink-0 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2 text-center text-xs font-semibold text-amber-200 sm:mx-6">
              Call is on hold — microphone and audio are paused
            </div>
          )}

          {callError && (
            <div className="mx-4 mb-2 shrink-0 rounded-xl border border-red-500/40 bg-red-500/15 px-3.5 py-2 text-xs text-red-200 sm:mx-6">
              {callError}
            </div>
          )}

          {/* Main full-viewport media canvas */}
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 sm:p-5">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              style={{ filter: activeFilterCss }}
              className={`h-full w-full rounded-2xl bg-[#0D1813] object-cover ${
                activeCall.callType === 'video' && hasRemoteStream ? 'block' : 'hidden'
              }`}
            />

            {(activeCall.callType === 'voice' || !hasRemoteStream) && (
              <div className="flex flex-col items-center gap-4 text-center">
                <div className="relative flex h-40 w-40 items-center justify-center sm:h-48 sm:w-48">
                  <span
                    aria-hidden="true"
                    className={`absolute inset-0 rounded-full border ${
                      onHold
                        ? 'border-amber-400/45 bg-amber-400/10'
                        : 'animate-pulse border-[#39E879]/35 bg-[#39E879]/10'
                    }`}
                  />
                  <Avatar name={activePeerName} photoURL={peerPhotoURL} size="xl" />
                </div>
                <div>
                  <p className="font-display text-2xl font-bold">{activePeerName}</p>
                  <p className="mt-1 text-xs text-white/60">
                    {activeCall.callType === 'video' && !hasRemoteStream
                      ? 'Waiting for peer video…'
                      : statusLabel}
                  </p>
                </div>
              </div>
            )}

            {/* Local self-preview PiP for video calls (live filter preview) */}
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`absolute bottom-4 right-4 h-36 w-26 rounded-2xl border border-white/25 bg-black object-cover shadow-2xl sm:h-48 sm:w-36 ${
                activeCall.callType === 'video' && !videoOff ? 'block' : 'hidden'
              }`}
              style={{
                transform: facingMode === 'user' ? 'scaleX(-1)' : 'none',
                filter: activeFilterCss,
              }}
            />

            {/* Video Filter Picker Bar */}
            {showFilters && activeCall.callType === 'video' && (
              <div className="absolute bottom-4 left-3 right-3 z-20 flex gap-2 overflow-x-auto rounded-2xl border border-white/15 bg-black/75 p-2 backdrop-blur-md sm:left-6 sm:right-auto">
                {VIDEO_FILTERS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setActiveFilterId(f.id)}
                    className={`shrink-0 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      activeFilterId === f.id
                        ? 'bg-[#39E879] text-[#080D0B]'
                        : 'bg-white/10 text-white hover:bg-white/20'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Bottom Controls: Mute, Hold, Video/Filter/Flip, Add Person, End Call */}
          <div className="shrink-0 bg-gradient-to-t from-black/80 to-transparent px-3 pt-3 pb-6 pb-safe sm:px-6">
            <div className="mx-auto flex max-w-lg flex-wrap items-center justify-center gap-2.5 sm:gap-3.5">
              <ControlButton
                onClick={toggleMute}
                active={muted}
                label={muted ? 'Unmute' : 'Mute'}
                icon={muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
              />

              <ControlButton
                onClick={toggleHold}
                active={onHold}
                activeClass="bg-amber-400 text-[#080D0B]"
                label={onHold ? 'Resume' : 'Hold'}
                icon={onHold ? <Play className="h-5 w-5" /> : <Pause className="h-5 w-5" />}
              />

              {activeCall.callType === 'video' && (
                <>
                  <ControlButton
                    onClick={toggleVideo}
                    active={videoOff}
                    label={videoOff ? 'Cam On' : 'Cam Off'}
                    icon={videoOff ? <VideoOff className="h-5 w-5" /> : <Video className="h-5 w-5" />}
                  />
                  <ControlButton
                    onClick={() => setShowFilters((v) => !v)}
                    active={showFilters || activeFilterId !== 'normal'}
                    activeClass="bg-[#00C8D7] text-[#080D0B]"
                    label="Filter"
                    icon={<Sparkles className="h-5 w-5" />}
                  />
                  <ControlButton
                    onClick={() => void switchCamera()}
                    label="Flip"
                    icon={<RefreshCw className="h-5 w-5" />}
                  />
                </>
              )}

              <ControlButton
                onClick={() => void openAddParticipantModal()}
                label="Add"
                icon={<UserPlus className="h-5 w-5" />}
              />

              <button
                type="button"
                onClick={() => void endActiveCall()}
                aria-label="End call"
                className="flex flex-col items-center gap-1"
              >
                <span className="flex h-13 w-13 items-center justify-center rounded-full bg-[#E5484D] text-white shadow-lg transition hover:bg-[#F2555A] active:scale-95 sm:h-14 sm:w-14">
                  <PhoneOff className="h-5 w-5" />
                </span>
                <span className="text-[10px] font-medium text-white/80">End</span>
              </button>
            </div>
          </div>

          {/* Add Participant Sheet */}
          {showAddParticipant && (
            <div
              className="fixed inset-0 z-[115] flex items-end justify-center bg-black/70 p-0 backdrop-blur-sm sm:items-center sm:p-4"
              onClick={() => setShowAddParticipant(false)}
            >
              <div
                onClick={(e) => e.stopPropagation()}
                role="dialog"
                aria-modal="true"
                aria-label="Add person to call"
                className="w-full max-w-md rounded-t-3xl border border-white/15 bg-[#0E1813] p-5 text-white shadow-2xl sm:rounded-3xl"
              >
                <div className="mb-3 flex items-center justify-between">
                  <h3 className="font-display text-base font-bold">Add person to call</h3>
                  <button
                    type="button"
                    onClick={() => setShowAddParticipant(false)}
                    aria-label="Close"
                    className="rounded-lg p-1.5 text-white/60 hover:bg-white/10 hover:text-white"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                {loadingAddable ? (
                  <p className="py-6 text-center text-xs text-white/60">Loading contacts…</p>
                ) : addableChats.length === 0 ? (
                  <p className="py-6 text-center text-xs text-white/60">
                    No other contacts available to invite right now.
                  </p>
                ) : (
                  <ul className="max-h-64 space-y-1.5 overflow-y-auto">
                    {addableChats.map((c) => (
                      <li key={c.conversationId}>
                        <button
                          type="button"
                          onClick={() => void addParticipantToCall(c)}
                          className="flex w-full items-center gap-3 rounded-xl bg-white/5 px-3 py-2.5 text-left transition hover:bg-white/12"
                        >
                          <Avatar name={c.peerDisplayName} photoURL={c.peerPhotoURL} size="sm" />
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-semibold">{c.peerDisplayName}</p>
                            <p className="truncate text-xs text-white/55">@{c.peerUsername}</p>
                          </div>
                          <span className="rounded-lg bg-[#39E879]/15 px-2.5 py-1 text-[11px] font-bold text-[#39E879]">
                            Invite
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {showPeerProfile && activePeerUid && (
            <UserProfileModal
              uid={activePeerUid}
              fallbackName={activePeerName}
              fallbackUsername={activePeerUsername}
              fallbackPhotoURL={peerPhotoURL}
              onClose={() => setShowPeerProfile(false)}
            />
          )}
        </div>
      )}
    </CallContext.Provider>
  );
}

function ControlButton({
  onClick,
  icon,
  label,
  active = false,
  activeClass = 'bg-white text-[#080D0B]',
}: {
  onClick: () => void;
  icon: ReactNode;
  label: string;
  active?: boolean;
  activeClass?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="flex flex-col items-center gap-1"
    >
      <span
        className={`flex h-12 w-12 items-center justify-center rounded-full transition active:scale-95 sm:h-13 sm:w-13 ${
          active ? activeClass : 'bg-white/15 text-white hover:bg-white/25'
        }`}
      >
        {icon}
      </span>
      <span className="text-[10px] font-medium text-white/75">{label}</span>
    </button>
  );
}
