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
  Bluetooth,
  LayoutGrid,
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  MonitorOff,
  MonitorUp,
  Pause,
  PhoneOff,
  Play,
  Signal,
  SlidersHorizontal,
  SwitchCamera,
  UserPlus,
  Video,
  VideoOff,
  Volume2,
  X,
} from 'lucide-react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { IncomingCallOverlay } from '../components/IncomingCallOverlay';
import { UserProfileModal } from '../components/UserProfileModal';
import {
  computeBeautyFilterCss,
  VIDEO_FILTER_PRESETS,
  VideoEffectOverlay,
  type VideoFilterCategory,
} from '../components/VideoFilterOverlay';
import { useAuth } from './AuthContext';
import {
  installCallAudioUnlockListener,
  playCallEndBuzzer,
  startOutgoingRingbackTone,
  stopAllActiveRingtones,
  stopMediaStreamTracks,
  unlockCallAudio,
} from '../lib/callAudio';
import { db } from '../lib/firebase';
import {
  buildCallLogText,
  closeSystemNotifications,
  isGlobalNotificationsEnabled,
  showSystemNotification,
} from '../lib/preferences';
import { triggerWebPushNotification } from '../lib/pushNotifications';
import { checkClientRateLimit } from '../lib/rateLimit';
import { VideoFilterPipeline, type VideoFilterState } from '../lib/videoFilterPipeline';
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

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

interface ResolvedIceConfig {
  iceServers: RTCIceServer[];
  turnConfigured: boolean;
}

interface AudioOutputOption {
  deviceId: string;
  label: string;
  kind: 'default' | 'speaker' | 'earpiece' | 'bluetooth';
}

function classifyAudioOutput(label: string, idx: number): AudioOutputOption['kind'] {
  const lower = label.toLowerCase();
  if (lower.includes('bluetooth') || lower.includes('airpods') || lower.includes('headset') || lower.includes('buds')) {
    return 'bluetooth';
  }
  if (lower.includes('earpiece') || lower.includes('handset') || lower.includes('receiver')) {
    return 'earpiece';
  }
  if (lower.includes('speaker') || idx > 0) {
    return 'speaker';
  }
  return 'default';
}

// Video filter presets live in ../components/VideoFilterOverlay

export interface DirectCallPeer {
  uid: string;
  username: string;
  displayName?: string;
  photoURL?: string;
}

interface ExtraParticipant {
  callId: string;
  callRecord: CallRecord;
  peer: DirectCallPeer;
  isCaller: boolean;
  status: 'ringing' | 'connecting' | 'connected' | 'failed' | 'ended';
  pc: RTCPeerConnection;
  stream: MediaStream;
  hasVideo: boolean;
  pendingIce: RTCIceCandidateInit[];
  lastOfferSdp: string;
  lastAnswerSdp: string;
  unsubCall?: () => void;
  unsubCands?: () => void;
}

interface ExtraParticipantView {
  callId: string;
  peer: DirectCallPeer;
  status: 'ringing' | 'connecting' | 'connected' | 'failed' | 'ended';
  stream: MediaStream;
  hasVideo: boolean;
  streamVersion: number;
}

interface NetStatsState {
  label: string;
  rttMs: number | null;
  packetLossPct: number | null;
  transport: 'Direct P2P' | 'TURN Relay' | 'Connecting';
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
  const audioConstraints: MediaTrackConstraints = {
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  if (callType === 'voice') {
    return navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: audioConstraints,
      video: {
        facingMode,
        width: { ideal: 1280, max: 1920 },
        height: { ideal: 720, max: 1080 },
        frameRate: { ideal: 30, max: 30 },
      },
    });
  } catch {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
  }
  const videoTrack = stream.getVideoTracks()[0];
  if (videoTrack) {
    try {
      if ('contentHint' in videoTrack) videoTrack.contentHint = 'motion';
    } catch {
      // ignore unsupported hint
    }
  }
  return stream;
}

async function applyVideoSenderQuality(
  sender: RTCRtpSender | null | undefined,
  mode: 'camera' | 'screen',
): Promise<void> {
  if (!sender || typeof sender.getParameters !== 'function' || typeof sender.setParameters !== 'function') {
    return;
  }
  try {
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    const targetBitrate = mode === 'screen' ? 2_500_000 : 1_800_000;
    const targetFps = mode === 'screen' ? 24 : 30;
    params.encodings = params.encodings.map((enc) => ({
      ...enc,
      maxBitrate: targetBitrate,
      maxFramerate: targetFps,
      scaleResolutionDownBy: 1,
    }));
    params.degradationPreference = 'maintain-resolution';
    await sender.setParameters(params);
  } catch {
    // Some mobile browsers ignore partial setParameters fields; keep stream running smoothly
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
  const [filterTab, setFilterTab] = useState<VideoFilterCategory>('beauty');
  const [fairGlow, setFairGlow] = useState<number>(0);
  const [skinSmooth, setSkinSmooth] = useState<number>(0);
  const [ringLight, setRingLight] = useState<number>(0);
  const [showFilters, setShowFilters] = useState(false);
  const [isScreenSharing, setIsScreenSharing] = useState(false);
  const [flippingCamera, setFlippingCamera] = useState(false);
  const [showAddParticipant, setShowAddParticipant] = useState(false);
  const [addableChats, setAddableChats] = useState<UserChatMeta[]>([]);
  const [loadingAddable, setLoadingAddable] = useState(false);
  const [extraParticipants, setExtraParticipants] = useState<ExtraParticipantView[]>([]);
  const [spotlightId, setSpotlightId] = useState<string | null>(null);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [filterRestoreTick, setFilterRestoreTick] = useState(0);
  const [showPeerProfile, setShowPeerProfile] = useState(false);
  const [netStats, setNetStats] = useState<NetStatsState>({
    label: 'Checking…',
    rttMs: null,
    packetLossPct: null,
    transport: 'Connecting',
    quality: 'fair',
  });
  const [audioFallbackActive, setAudioFallbackActive] = useState(false);
  const [audioOutputs, setAudioOutputs] = useState<AudioOutputOption[]>([
    { deviceId: 'default', label: 'Speaker', kind: 'speaker' },
  ]);
  const [audioOutputIdx, setAudioOutputIdx] = useState(0);
  const [speakerModeOn, setSpeakerModeOn] = useState(false);
  const [filterSyncActive, setFilterSyncActive] = useState(false);
  const [relayNotice, setRelayNotice] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const videoSenderRef = useRef<RTCRtpSender | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const savedCameraTrackRef = useRef<MediaStreamTrack | null>(null);
  const currentDeviceIdRef = useRef<string | undefined>(undefined);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localSmoothVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const remoteSmoothVideoRef = useRef<HTMLVideoElement | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const handledCallIdsRef = useRef<Set<string>>(new Set());
  const unsubCallRef = useRef<(() => void) | null>(null);
  const unsubCandsRef = useRef<(() => void) | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const statsTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const lastBytesRef = useRef<{ bytes: number; ts: number }>({ bytes: 0, ts: 0 });
  const lastLossRef = useRef<{ lost: number; received: number }>({ lost: 0, received: 0 });
  const poorNetStrikesRef = useRef<number>(0);
  const audioFallbackRef = useRef<boolean>(false);
  const iceConfigRef = useRef<ResolvedIceConfig>({ iceServers: DEFAULT_ICE_SERVERS, turnConfigured: false });
  const relayAttemptedRef = useRef<boolean>(false);
  const iceRestartCountRef = useRef<number>(0);
  const isCallerRef = useRef<boolean>(false);
  const lastOfferSdpRef = useRef<string>('');
  const lastAnswerSdpRef = useRef<string>('');
  const [remoteFitContain, setRemoteFitContain] = useState<boolean>(false);
  const [localVideoIsMain, setLocalVideoIsMain] = useState<boolean>(false);
  const filterPipelineRef = useRef<VideoFilterPipeline | null>(null);
  const filterStateRef = useRef<VideoFilterState>({
    cssFilter: 'none',
    preset: undefined,
    levels: { fairGlow: 0, skinSmooth: 0, ringLight: 0 },
    mirror: true,
  });
  const activeCallIdRef = useRef<string | null>(null);
  const activeCallRef = useRef<CallRecord | null>(null);
  const activeConferenceIdRef = useRef<string | null>(null);
  const meshInitiatedUidsRef = useRef<Set<string>>(new Set());
  const promoteNextPeerRef = useRef<((endedCall: CallRecord, departedUsername: string) => boolean) | null>(null);
  const syncConferenceMeshRef = useRef<((conferenceId: string | undefined, peerUids: string[] | undefined) => void) | null>(null);
  const acceptMeshCallRef = useRef<((call: CallRecord) => Promise<void>) | null>(null);
  const noticeTimeoutRef = useRef<number | null>(null);
  const callStartedAtMsRef = useRef<number>(Date.now());
  const loggedCallIdsRef = useRef<Set<string>>(new Set());
  const extraPeersRef = useRef<Map<string, ExtraParticipant>>(new Map());
  const extraVideoElsRef = useRef<Map<string, HTMLVideoElement>>(new Map());
  const callRootRef = useRef<HTMLDivElement | null>(null);
  const remoteAudioContainerRef = useRef<HTMLDivElement | null>(null);
  const stopRingbackRef = useRef<(() => void) | null>(null);
  const ringTimeoutRef = useRef<number | null>(null);
  const buzzerPlayedCallIdsRef = useRef<Set<string>>(new Set());
  const prevIncomingCallIdRef = useRef<string | null>(null);

  const uid = user?.uid || '';

  useEffect(() => {
    installCallAudioUnlockListener();
  }, []);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleBrowserFullscreen = useCallback(async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (callRootRef.current?.requestFullscreen) {
        await callRootRef.current.requestFullscreen();
      }
    } catch {
      // Ignore if fullscreen is blocked by mobile OS/browser
    }
  }, []);

  const stopOutgoingRingback = useCallback(() => {
    if (ringTimeoutRef.current !== null) {
      window.clearTimeout(ringTimeoutRef.current);
      ringTimeoutRef.current = null;
    }
    if (stopRingbackRef.current) {
      stopRingbackRef.current();
      stopRingbackRef.current = null;
    }
  }, []);

  const playEndBuzzerOnce = useCallback((callId: string | null | undefined) => {
    if (!callId || buzzerPlayedCallIdsRef.current.has(callId)) return;
    buzzerPlayedCallIdsRef.current.add(callId);
    playCallEndBuzzer();
  }, []);

  const showTemporaryNotice = useCallback((msg: string, ms = 3800) => {
    if (noticeTimeoutRef.current !== null) {
      window.clearTimeout(noticeTimeoutRef.current);
      noticeTimeoutRef.current = null;
    }
    setRelayNotice(msg);
    noticeTimeoutRef.current = window.setTimeout(() => {
      setRelayNotice((prev) => (prev === msg ? null : prev));
      noticeTimeoutRef.current = null;
    }, ms);
  }, []);

  useEffect(() => {
    activeCallIdRef.current = activeCall?.callId ?? null;
    activeCallRef.current = activeCall;
    if (activeCall?.conferenceId) {
      activeConferenceIdRef.current = activeCall.conferenceId;
    }
  }, [activeCall]);

  const activePreset = useMemo(
    () => VIDEO_FILTER_PRESETS.find((f) => f.id === activeFilterId),
    [activeFilterId],
  );
  const beautyLevels = useMemo(
    () => ({ fairGlow, skinSmooth, ringLight }),
    [fairGlow, skinSmooth, ringLight],
  );
  const activeFilterCss = useMemo(
    () => computeBeautyFilterCss(activePreset, beautyLevels),
    [activePreset, beautyLevels],
  );
  const hasAnyVideoEffect =
    activeFilterId !== 'normal' || fairGlow > 0 || skinSmooth > 0 || ringLight > 0;

  // Keep filter pipeline ref synchronized with latest selected preset & sliders
  useEffect(() => {
    filterStateRef.current = {
      cssFilter: activeFilterCss,
      preset: activePreset,
      levels: beautyLevels,
      mirror: !isScreenSharing && facingMode === 'user',
    };
  }, [activeFilterCss, activePreset, beautyLevels, isScreenSharing, facingMode]);

  useEffect(() => {
    audioFallbackRef.current = audioFallbackActive;
  }, [audioFallbackActive]);

  const fetchIceConfig = useCallback(async (): Promise<ResolvedIceConfig> => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 2500);
    try {
      const token = await user?.getIdToken?.();
      if (!token) return { iceServers: DEFAULT_ICE_SERVERS, turnConfigured: false };
      const res = await fetch('/api/webrtc/ice-config', {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (!res.ok) return { iceServers: DEFAULT_ICE_SERVERS, turnConfigured: false };
      const data = (await res.json()) as { iceServers?: RTCIceServer[]; turnConfigured?: boolean };
      if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
        const resolved: ResolvedIceConfig = {
          iceServers: data.iceServers,
          turnConfigured: Boolean(data.turnConfigured),
        };
        iceConfigRef.current = resolved;
        return resolved;
      }
    } catch {
      // Fallback gracefully to public STUN servers
    } finally {
      window.clearTimeout(timeout);
    }
    return { iceServers: DEFAULT_ICE_SERVERS, turnConfigured: false };
  }, [user]);

  const refreshAudioOutputs = useCallback(async () => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      const outs = devices
        .filter((d) => d.kind === 'audiooutput')
        .map((d, idx) => {
          const kind = classifyAudioOutput(d.label || '', idx);
          const fallbackLabel =
            kind === 'bluetooth' ? 'Bluetooth' : kind === 'earpiece' ? 'Earpiece' : kind === 'speaker' ? 'Speaker' : 'Default';
          return {
            deviceId: d.deviceId || 'default',
            label: d.label ? d.label.slice(0, 20) : fallbackLabel,
            kind,
          };
        });
      if (outs.length > 0) {
        setAudioOutputs(outs);
      }
    } catch {
      // ignore enumeration errors
    }
  }, []);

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
    const localSrc = screenStreamRef.current || localStreamRef.current;
    if (localVideoRef.current && localSrc) {
      if (localVideoRef.current.srcObject !== localSrc) {
        localVideoRef.current.srcObject = localSrc;
      }
      void localVideoRef.current.play().catch(() => {});
    }
    if (localSmoothVideoRef.current && localSrc) {
      if (localSmoothVideoRef.current.srcObject !== localSrc) {
        localSmoothVideoRef.current.srcObject = localSrc;
      }
      void localSmoothVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current && remoteStreamRef.current) {
      if (remoteAudioRef.current.srcObject !== remoteStreamRef.current) {
        remoteAudioRef.current.srcObject = remoteStreamRef.current;
      }
      void remoteAudioRef.current.play().catch(() => {});
    }
    if (remoteVideoRef.current && remoteStreamRef.current) {
      if (remoteVideoRef.current.srcObject !== remoteStreamRef.current) {
        remoteVideoRef.current.srcObject = remoteStreamRef.current;
      }
      void remoteVideoRef.current.play().catch(() => {});
    }
    if (remoteSmoothVideoRef.current && remoteStreamRef.current) {
      if (remoteSmoothVideoRef.current.srcObject !== remoteStreamRef.current) {
        remoteSmoothVideoRef.current.srcObject = remoteStreamRef.current;
      }
      void remoteSmoothVideoRef.current.play().catch(() => {});
    }
  }, []);

  useEffect(() => {
    if (!activeCall) return;
    attachStreamsToElements();
    const id = window.setTimeout(attachStreamsToElements, 120);
    return () => window.clearTimeout(id);
  }, [
    activeCall,
    hasRemoteStream,
    skinSmooth,
    isScreenSharing,
    extraParticipants.length,
    spotlightId,
    localVideoIsMain,
    isFullscreen,
    attachStreamsToElements,
  ]);

  // Live network speed, packet loss, transport mode & adaptive audio-only fallback
  useEffect(() => {
    if (!activeCall) {
      if (statsTimerRef.current) {
        clearInterval(statsTimerRef.current);
        statsTimerRef.current = null;
      }
      lastBytesRef.current = { bytes: 0, ts: 0 };
      lastLossRef.current = { lost: 0, received: 0 };
      poorNetStrikesRef.current = 0;
      return;
    }

    const updateNetStats = async () => {
      const pc = pcRef.current;
      let bps = 0;
      let rttMs: number | null = null;
      let packetLossPct: number | null = null;
      let transport: NetStatsState['transport'] = connState === 'connected' ? 'Direct P2P' : 'Connecting';

      if (pc) {
        try {
          const report = await pc.getStats();
          let totalBytes = 0;
          let totalLost = 0;
          let totalReceived = 0;
          const localCandidates = new Map<string, string>();
          let selectedLocalId = '';

          report.forEach((stat) => {
            if (stat.type === 'local-candidate' && typeof stat.id === 'string' && typeof stat.candidateType === 'string') {
              localCandidates.set(stat.id, stat.candidateType);
            }
          });

          report.forEach((stat) => {
            if (stat.type === 'inbound-rtp') {
              if (typeof stat.bytesReceived === 'number') totalBytes += stat.bytesReceived;
              if (typeof stat.packetsLost === 'number') totalLost += Math.max(0, stat.packetsLost);
              if (typeof stat.packetsReceived === 'number') totalReceived += Math.max(0, stat.packetsReceived);
            } else if (stat.type === 'outbound-rtp' && typeof stat.bytesSent === 'number') {
              totalBytes += stat.bytesSent;
            } else if (
              stat.type === 'candidate-pair' &&
              stat.state === 'succeeded' &&
              stat.nominated !== false
            ) {
              if (typeof stat.currentRoundTripTime === 'number') {
                rttMs = Math.round(stat.currentRoundTripTime * 1000);
              }
              if (typeof stat.localCandidateId === 'string') {
                selectedLocalId = stat.localCandidateId;
              }
            }
          });

          if (selectedLocalId && localCandidates.get(selectedLocalId) === 'relay') {
            transport = 'TURN Relay';
          }

          const now = Date.now();
          if (lastBytesRef.current.ts > 0 && totalBytes >= lastBytesRef.current.bytes) {
            const dt = (now - lastBytesRef.current.ts) / 1000;
            if (dt > 0) {
              bps = ((totalBytes - lastBytesRef.current.bytes) * 8) / dt;
            }
          }
          lastBytesRef.current = { bytes: totalBytes, ts: now };

          const dLost = totalLost - lastLossRef.current.lost;
          const dRecv = totalReceived - lastLossRef.current.received;
          if (lastLossRef.current.received > 0 && dLost >= 0 && dRecv + dLost > 0) {
            packetLossPct = Math.round((dLost / (dRecv + dLost)) * 100);
          }
          lastLossRef.current = { lost: totalLost, received: totalReceived };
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
        (packetLossPct !== null && packetLossPct > 15) || (connState === 'connected' && bps > 0 && bps < 150_000)
          ? 'poor'
          : (rttMs !== null && rttMs < 150) || bps >= 800_000
            ? 'good'
            : (rttMs !== null && rttMs < 350) || bps >= 180_000
              ? 'fair'
              : 'poor';

      // Adaptive downgrade to audio-only only on sustained severe packet loss / stall (never during screen share)
      if (
        activeCall.callType === 'video' &&
        connState === 'connected' &&
        elapsedSec > 8 &&
        !isScreenSharing &&
        !audioFallbackRef.current &&
        !videoOff
      ) {
        const degraded =
          (packetLossPct !== null && packetLossPct > 22) || (bps > 0 && bps < 90_000);
        if (degraded) {
          poorNetStrikesRef.current += 1;
          if (poorNetStrikesRef.current >= 3) {
            poorNetStrikesRef.current = 0;
            audioFallbackRef.current = true;
            setAudioFallbackActive(true);
            localStreamRef.current?.getVideoTracks().forEach((t) => {
              t.enabled = false;
            });
            setRelayNotice('Weak network detected — switched to audio-only to prevent freezing.');
          }
        } else {
          poorNetStrikesRef.current = 0;
        }
      }

      setNetStats({
        label: bps > 0 ? formatBitrate(bps) : connState === 'connected' ? 'Stable' : 'Connecting',
        rttMs,
        packetLossPct,
        transport,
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
  }, [activeCall, connState, videoOff, elapsedSec, isScreenSharing]);

  const cleanupMedia = useCallback(() => {
    // Synchronously stop outgoing ringback, ringing timeout, and every active ringtone / AudioContext / vibration
    stopOutgoingRingback();
    stopAllActiveRingtones();

    if (filterPipelineRef.current) {
      filterPipelineRef.current.stop();
      filterPipelineRef.current = null;
    }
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
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    // Close any added conference participant legs
    extraPeersRef.current.forEach((entry) => {
      entry.unsubCall?.();
      entry.unsubCands?.();
      entry.pc.close();
      stopMediaStreamTracks(entry.stream);
      void updateDoc(doc(db, 'calls', entry.callId), {
        status: 'ended',
        endedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch(() => {});
    });
    extraPeersRef.current.clear();
    extraVideoElsRef.current.clear();
    activeConferenceIdRef.current = null;
    meshInitiatedUidsRef.current.clear();
    if (noticeTimeoutRef.current !== null) {
      window.clearTimeout(noticeTimeoutRef.current);
      noticeTimeoutRef.current = null;
    }
    if (remoteAudioContainerRef.current) {
      remoteAudioContainerRef.current.innerHTML = '';
    }
    setExtraParticipants([]);
    setSpotlightId(null);
    setControlsVisible(true);
    stopMediaStreamTracks(screenStreamRef.current);
    screenStreamRef.current = null;
    if (savedCameraTrackRef.current) {
      try {
        savedCameraTrackRef.current.enabled = false;
        savedCameraTrackRef.current.stop();
      } catch {
        // ignore
      }
      savedCameraTrackRef.current = null;
    }
    videoSenderRef.current = null;
    currentDeviceIdRef.current = undefined;
    stopMediaStreamTracks(localStreamRef.current);
    localStreamRef.current = null;
    stopMediaStreamTracks(remoteStreamRef.current);
    remoteStreamRef.current = null;
    pendingIceRef.current = [];
    relayAttemptedRef.current = false;
    iceRestartCountRef.current = 0;
    isCallerRef.current = false;
    lastOfferSdpRef.current = '';
    lastAnswerSdpRef.current = '';
    setRemoteFitContain(false);
    setLocalVideoIsMain(false);
    poorNetStrikesRef.current = 0;
    audioFallbackRef.current = false;
    if (localVideoRef.current) localVideoRef.current.srcObject = null;
    if (localSmoothVideoRef.current) localSmoothVideoRef.current.srcObject = null;
    if (remoteAudioRef.current) remoteAudioRef.current.srcObject = null;
    if (remoteVideoRef.current) remoteVideoRef.current.srcObject = null;
    if (remoteSmoothVideoRef.current) remoteSmoothVideoRef.current.srcObject = null;
    setActiveCall(null);
    setHasRemoteStream(false);
    setElapsedSec(0);
    setMuted(false);
    setOnHold(false);
    setVideoOff(false);
    setAudioFallbackActive(false);
    setRelayNotice(null);
    setFilterSyncActive(false);
    setIsScreenSharing(false);
    setFlippingCamera(false);
    setFacingMode('user');
    setConnState('idle');
    setPeerPhotoURL(undefined);
    setActiveFilterId('normal');
    setFilterTab('beauty');
    setFairGlow(0);
    setSkinSmooth(0);
    setRingLight(0);
    setShowFilters(false);
    setShowAddParticipant(false);
    setShowPeerProfile(false);
    setSpeakerModeOn(false);
  }, [stopOutgoingRingback]);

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
        const allDocs = snap.docs
          .map((d) => d.data() as CallRecord)
          .filter((c) => !handledCallIdsRef.current.has(c.callId));
        if (activeCallIdRef.current) {
          const confId = activeConferenceIdRef.current;
          if (confId) {
            allDocs
              .filter((c) => c.isMesh === true && c.conferenceId === confId && c.callerUid !== uid)
              .forEach((meshCall) => {
                void acceptMeshCallRef.current?.(meshCall);
              });
          }
          setIncomingCall(null);
          return;
        }
        const ringingDocs = allDocs
          .filter((c) => !c.isMesh)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
        const newest = ringingDocs[0] ?? null;
        const prevIncomingId = prevIncomingCallIdRef.current;
        if (
          prevIncomingId &&
          !newest &&
          !handledCallIdsRef.current.has(prevIncomingId) &&
          !activeCallIdRef.current
        ) {
          stopAllActiveRingtones();
          playEndBuzzerOnce(prevIncomingId);
        }
        prevIncomingCallIdRef.current = newest?.callId ?? null;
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
  }, [uid, user?.emailVerified, privateInfo?.notificationSettings?.calls, playEndBuzzerOnce]);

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
    (stream: MediaStream, callId: string, iceConfig: ResolvedIceConfig = iceConfigRef.current) => {
      const rtcConfig: RTCConfiguration = {
        iceServers: iceConfig.iceServers,
        iceTransportPolicy: 'all',
      };
      const pc = new RTCPeerConnection(rtcConfig);
      pcRef.current = pc;
      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;

      videoSenderRef.current = null;
      stream.getTracks().forEach((track) => {
        const sender = pc.addTrack(track, stream);
        if (track.kind === 'video') {
          videoSenderRef.current = sender;
          currentDeviceIdRef.current = track.getSettings?.().deviceId;
          void applyVideoSenderQuality(sender, 'camera');
        }
      });

      pc.ontrack = (event) => {
        if (event.streams && event.streams[0]) {
          // Merge any tracks already added so separate audio/video streams never overwrite each other
          const incoming = event.streams[0];
          if (remoteStreamRef.current && remoteStreamRef.current !== incoming) {
            incoming.getTracks().forEach((t) => {
              if (!remoteStream.getTracks().some((ex) => ex.id === t.id)) {
                remoteStream.addTrack(t);
              }
            });
            remoteStreamRef.current = remoteStream;
          } else {
            remoteStreamRef.current = incoming;
          }
        } else if (event.track) {
          if (!remoteStream.getTracks().some((ex) => ex.id === event.track.id)) {
            remoteStream.addTrack(event.track);
          }
          remoteStreamRef.current = remoteStream;
        }
        setHasRemoteStream(true);
        attachStreamsToElements();
        void refreshAudioOutputs();
      };

      const triggerIceRestart = async (forceRelay: boolean) => {
        try {
          if (forceRelay && iceConfig.turnConfigured) {
            pc.setConfiguration({
              iceServers: iceConfig.iceServers,
              iceTransportPolicy: 'relay',
            });
          }
          if (isCallerRef.current && pc.signalingState === 'stable') {
            const restartOffer = await pc.createOffer({ iceRestart: true });
            await pc.setLocalDescription(restartOffer);
            const sdp = restartOffer.sdp || '';
            lastOfferSdpRef.current = sdp;
            await updateDoc(doc(db, 'calls', callId), {
              offer: { type: restartOffer.type, sdp },
              updatedAt: serverTimestamp(),
            });
          } else {
            pc.restartIce?.();
          }
        } catch {
          // Fall through silently; error state handled below if retry fails
        }
      };

      const handleIceFailure = () => {
        if (iceConfig.turnConfigured && !relayAttemptedRef.current) {
          relayAttemptedRef.current = true;
          iceRestartCountRef.current += 1;
          setRelayNotice('Switching to TURN relay to bypass strict firewall/NAT…');
          setCallError(null);
          void triggerIceRestart(true);
          return;
        }
        if (iceRestartCountRef.current < 1 && isCallerRef.current) {
          iceRestartCountRef.current += 1;
          setRelayNotice('Network changed — reconnecting call…');
          setCallError(null);
          void triggerIceRestart(false);
          return;
        }
        setRelayNotice(null);
        setCallError(
          iceConfig.turnConfigured
            ? 'Call could not connect on this network. Tap Retry or check your internet connection.'
            : 'Call could not connect across this mobile/Wi-Fi network. Tap Retry or switch to another network.',
        );
      };

      pc.onconnectionstatechange = () => {
        setConnState(pc.connectionState);
        if (pc.connectionState === 'connected') {
          stopOutgoingRingback();
          iceRestartCountRef.current = 0;
          setCallError(null);
          setRelayNotice(null);
          if (videoSenderRef.current && !screenStreamRef.current) {
            void applyVideoSenderQuality(videoSenderRef.current, 'camera');
          }
          if (!timerRef.current) {
            timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
          }
        }
        if (pc.connectionState === 'failed') {
          if (timerRef.current) {
            clearInterval(timerRef.current);
            timerRef.current = null;
          }
          stopOutgoingRingback();
          handleIceFailure();
        }
      };

      pc.oniceconnectionstatechange = () => {
        if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
          iceRestartCountRef.current = 0;
          setCallError(null);
          setRelayNotice(null);
        }
        if (pc.iceConnectionState === 'failed') {
          handleIceFailure();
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
    [uid, attachStreamsToElements, stopOutgoingRingback],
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
      unlockCallAudio();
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

      // Kick off permission checks, ICE lookup, and getUserMedia concurrently so
      // mobile browsers preserve the tap gesture token and calls connect faster.
      const mediaPromise = acquireMediaStream(callType, 'user');
      const icePromise = fetchIceConfig();
      const permPromise = Promise.all([
        getDoc(doc(db, 'users', uid, 'blocks', peer.uid)),
        getDoc(doc(db, 'conversations', getConversationId(uid, peer.uid))),
      ]);

      let stream: MediaStream;
      let iceConfig: ResolvedIceConfig;
      try {
        const [permResult, resolvedIce, acquiredStream] = await Promise.allSettled([
          permPromise,
          icePromise,
          mediaPromise,
        ]);

        if (permResult.status === 'rejected') {
          if (acquiredStream.status === 'fulfilled') {
            stopMediaStreamTracks(acquiredStream.value);
          }
          setCallError('Unable to verify call permission right now.');
          return;
        }
        const [myBlockSnap, convSnap] = permResult.value;
        if (myBlockSnap.exists()) {
          if (acquiredStream.status === 'fulfilled') {
            stopMediaStreamTracks(acquiredStream.value);
          }
          setCallError(`You have blocked @${peer.username}. Unblock them to place a call.`);
          return;
        }
        if (!convSnap.exists()) {
          if (acquiredStream.status === 'fulfilled') {
            stopMediaStreamTracks(acquiredStream.value);
          }
          setCallError(`Send a message request to @${peer.username} and wait for acceptance before calling.`);
          return;
        }
        const convData = convSnap.data() as Conversation;
        if (convData.requestStatus && convData.requestStatus !== 'accepted') {
          if (acquiredStream.status === 'fulfilled') {
            stopMediaStreamTracks(acquiredStream.value);
          }
          setCallError(`Calling unlocks once @${peer.username} accepts your message request.`);
          return;
        }
        if (acquiredStream.status === 'rejected') {
          setCallError(mapMediaError(acquiredStream.reason, callType));
          return;
        }
        stream = acquiredStream.value;
        iceConfig =
          resolvedIce.status === 'fulfilled'
            ? resolvedIce.value
            : { iceServers: DEFAULT_ICE_SERVERS, turnConfigured: false };
      } catch (err) {
        setCallError(mapMediaError(err, callType));
        return;
      }

      cleanupMedia();
      localStreamRef.current = stream;
      setPeerPhotoURL(peer.photoURL);
      callStartedAtMsRef.current = Date.now();
      void refreshAudioOutputs();

      const callId = generateSafeId('call');
      handledCallIdsRef.current.add(callId);
      const callDocRef = doc(db, 'calls', callId);
      const { pc, candidatesCol } = setupPeerConnection(stream, callId, iceConfig);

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
      setSpeakerModeOn(callType === 'video');
      stopOutgoingRingback();
      stopRingbackRef.current = startOutgoingRingbackTone();
      ringTimeoutRef.current = window.setTimeout(() => {
        if (activeCallIdRef.current !== callId) return;
        playEndBuzzerOnce(callId);
        void updateDoc(callDocRef, {
          status: 'missed',
          durationSeconds: 0,
          endedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }).catch(() => {});
        void logCallIntoChat(draftCall, 'missed', 0);
        cleanupMedia();
        setCallError(`No answer from @${peer.username}.`);
      }, 45000);

      try {
        isCallerRef.current = true;
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: callType === 'video',
        });
        await pc.setLocalDescription(offer);
        lastOfferSdpRef.current = offer.sdp || '';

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
        if (user) {
          void triggerWebPushNotification(user, {
            recipientUids: [peer.uid],
            title: `Incoming ${callType === 'video' ? 'Video' : 'Voice'} Call`,
            body: `${profile.displayName || `@${profile.username}`} is calling you on HAXCHAT`,
            url: '/app/chats',
            tag: `incoming_call_${callId}`,
            kind: 'call',
            callId,
          });
        }
      } catch (err) {
        cleanupMedia();
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code)
            : '';
        setCallError(
          code === 'permission-denied'
            ? 'Call could not be started. Make sure your request is accepted and neither user is blocked.'
            : 'Call could not be started. Check your internet connection and try again.',
        );
        return;
      }

      subscribeToCandidates(candidatesCol, pc);

      unsubCallRef.current = onSnapshot(callDocRef, async (snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as CallRecord;
        setActiveCall((prev) => ({
          ...data,
          callType: prev && prev.callId === data.callId && prev.callType === 'video' ? 'video' : data.callType,
        }));
        const answerSdp = data.answer?.sdp || '';
        if (
          data.answer &&
          answerSdp &&
          answerSdp !== lastAnswerSdpRef.current &&
          pc.signalingState !== 'stable'
        ) {
          stopOutgoingRingback();
          try {
            lastAnswerSdpRef.current = answerSdp;
            await pc.setRemoteDescription(new RTCSessionDescription(data.answer as RTCSessionDescriptionInit));
            await flushPendingIce(pc);
          } catch {
            setCallError('Unable to complete media handshake for this call.');
          }
        }
        if (data.conferenceId) {
          syncConferenceMeshRef.current?.(data.conferenceId, data.conferencePeers);
        }
        if (data.callType === 'video') {
          setSpeakerModeOn(true);
        }
        if (data.status === 'rejected' || data.status === 'ended' || data.status === 'missed') {
          if (promoteNextPeerRef.current?.(data, peer.username)) {
            return;
          }
          if (data.status === 'rejected') {
            setCallError(`@${peer.username} declined the call.`);
          }
          playEndBuzzerOnce(data.callId);
          void logCallIntoChat(data, data.status, data.durationSeconds || 0);
          cleanupMedia();
        }
      });
    },
    [uid, profile, cleanupMedia, setupPeerConnection, subscribeToCandidates, flushPendingIce, logCallIntoChat, stopOutgoingRingback, playEndBuzzerOnce],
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
      unlockCallAudio();
      stopOutgoingRingback();
      stopAllActiveRingtones();
      handledCallIdsRef.current.add(call.callId);
      prevIncomingCallIdRef.current = null;
      void closeSystemNotifications(`incoming_call_${call.callId}`);
      setIncomingCall(null);
      setCallError(null);

      let stream: MediaStream;
      let iceConfig: ResolvedIceConfig;
      try {
        [stream, iceConfig] = await Promise.all([
          acquireMediaStream(call.callType, 'user'),
          fetchIceConfig(),
        ]);
      } catch (err) {
        setCallError(mapMediaError(err, call.callType));
        return;
      }

      cleanupMedia();
      localStreamRef.current = stream;
      callStartedAtMsRef.current = call.createdAt?.toMillis?.() || Date.now();
      void refreshAudioOutputs();

      const callDocRef = doc(db, 'calls', call.callId);
      const { pc, candidatesCol } = setupPeerConnection(stream, call.callId, iceConfig);

      setActiveCall({ ...call, status: 'accepted' });
      setConnState('connecting');
      setSpeakerModeOn(call.callType === 'video');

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
        isCallerRef.current = false;
        lastOfferSdpRef.current = fresh.offer.sdp || '';
        await pc.setRemoteDescription(new RTCSessionDescription(fresh.offer as RTCSessionDescriptionInit));
        await flushPendingIce(pc);

        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        lastAnswerSdpRef.current = answer.sdp || '';

        await updateDoc(callDocRef, {
          status: 'accepted',
          answer: { type: answer.type, sdp: answer.sdp || '' },
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        cleanupMedia();
        const msg = err instanceof Error ? err.message : '';
        setCallError(
          msg.includes('Missing caller offer')
            ? 'Incoming call data expired. Please ask them to call again.'
            : 'Could not connect to the incoming call. Check your connection and try again.',
        );
        return;
      }

      unsubCallRef.current = onSnapshot(callDocRef, async (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as CallRecord;
        if (d.callType === 'video') {
          setActiveCall((prev) => (prev && prev.callId === d.callId ? { ...prev, callType: 'video' } : prev));
          setSpeakerModeOn(true);
        }
        // Automatically answer ICE restart offers sent by caller on network switch / NAT failure
        const nextOfferSdp = d.offer?.sdp || '';
        if (
          d.offer &&
          nextOfferSdp &&
          nextOfferSdp !== lastOfferSdpRef.current &&
          d.status !== 'ended' &&
          d.status !== 'rejected' &&
          d.status !== 'missed'
        ) {
          try {
            lastOfferSdpRef.current = nextOfferSdp;
            await pc.setRemoteDescription(new RTCSessionDescription(d.offer as RTCSessionDescriptionInit));
            await flushPendingIce(pc);
            const restartAnswer = await pc.createAnswer();
            await pc.setLocalDescription(restartAnswer);
            lastAnswerSdpRef.current = restartAnswer.sdp || '';
            await updateDoc(callDocRef, {
              answer: { type: restartAnswer.type, sdp: restartAnswer.sdp || '' },
              updatedAt: serverTimestamp(),
            });
          } catch {
            // Keep call alive; failure state surfaces if ICE cannot recover
          }
        }
        if (d.conferenceId) {
          syncConferenceMeshRef.current?.(d.conferenceId, d.conferencePeers);
        }
        if (d.status === 'ended' || d.status === 'rejected' || d.status === 'missed') {
          if (promoteNextPeerRef.current?.(d, d.callerUsername)) {
            return;
          }
          playEndBuzzerOnce(d.callId);
          void logCallIntoChat(d, d.status, d.durationSeconds || 0);
          cleanupMedia();
        }
      });
    },
    [cleanupMedia, setupPeerConnection, subscribeToCandidates, flushPendingIce, logCallIntoChat, stopOutgoingRingback, playEndBuzzerOnce],
  );

  const declineIncoming = useCallback(
    (call: CallRecord) => {
      stopAllActiveRingtones();
      handledCallIdsRef.current.add(call.callId);
      prevIncomingCallIdRef.current = null;
      playEndBuzzerOnce(call.callId);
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
    [logCallIntoChat, playEndBuzzerOnce],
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
    playEndBuzzerOnce(callId);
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
  }, [activeCall, elapsedSec, connState, cleanupMedia, logCallIntoChat, playEndBuzzerOnce]);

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
    // Also mute remote audio/video elements while on hold (1:1 + all conference participants)
    if (remoteAudioRef.current) {
      remoteAudioRef.current.muted = nextHold;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.muted = true;
    }
    extraVideoElsRef.current.forEach((el) => {
      el.muted = nextHold;
    });
    if (remoteAudioContainerRef.current) {
      remoteAudioContainerRef.current.querySelectorAll('audio').forEach((el) => {
        el.muted = nextHold;
      });
    }
  };

  const resumeVideoFromFallback = () => {
    audioFallbackRef.current = false;
    setAudioFallbackActive(false);
    setRelayNotice(null);
    poorNetStrikesRef.current = 0;
    if (!videoOff && !onHold) {
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = true;
      });
    }
  };

  const upgradeVoiceToVideo = async () => {
    if (!activeCall || activeCall.callType === 'video') return;
    setCallError(null);
    try {
      let camStream: MediaStream;
      try {
        camStream = await navigator.mediaDevices.getUserMedia({
          audio: false,
          video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
        });
      } catch {
        camStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
      }
      const camTrack = camStream.getVideoTracks()[0];
      if (!camTrack) {
        stopMediaStreamTracks(camStream);
        setCallError('No camera found on this device.');
        return;
      }
      if (localStreamRef.current) {
        localStreamRef.current.addTrack(camTrack);
      } else {
        localStreamRef.current = camStream;
      }
      if (pcRef.current) {
        const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(camTrack);
          videoSenderRef.current = sender;
        } else {
          videoSenderRef.current = pcRef.current.addTrack(camTrack, localStreamRef.current);
        }
      }
      extraPeersRef.current.forEach((entry) => {
        const sender = entry.pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          void sender.replaceTrack(camTrack).catch(() => {});
        } else if (localStreamRef.current) {
          try {
            entry.pc.addTrack(camTrack, localStreamRef.current);
          } catch {
            // ignore
          }
        }
      });
      currentDeviceIdRef.current = camTrack.getSettings?.().deviceId;
      camTrack.enabled = !onHold;
      setVideoOff(false);
      setSpeakerModeOn(true);
      setActiveCall((prev) => (prev ? { ...prev, callType: 'video' } : prev));
      attachStreamsToElements();
      void refreshAudioOutputs();
    } catch (err) {
      setCallError(mapMediaError(err, 'video'));
    }
  };

  const toggleVideo = () => {
    if (activeCall?.callType === 'voice') {
      void upgradeVoiceToVideo();
      return;
    }
    const nextOff = !videoOff;
    if (audioFallbackRef.current && !nextOff) {
      audioFallbackRef.current = false;
      setAudioFallbackActive(false);
      setRelayNotice(null);
    }
    if (!onHold) {
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = !nextOff;
      });
      videoSenderRef.current?.track && (videoSenderRef.current.track.enabled = !nextOff);
    }
    setVideoOff(nextOff);
  };

  const cycleSpeakerOutput = async () => {
    const hasSetSink =
      typeof HTMLMediaElement !== 'undefined' &&
      typeof (HTMLMediaElement.prototype as unknown as { setSinkId?: (id: string) => Promise<void> }).setSinkId === 'function';

    if (!hasSetSink || audioOutputs.length <= 1) {
      const nextSpeaker = !speakerModeOn;
      setSpeakerModeOn(nextSpeaker);
      if (remoteAudioRef.current) {
        remoteAudioRef.current.volume = nextSpeaker ? 1 : 0.45;
      }
      if (remoteVideoRef.current) {
        remoteVideoRef.current.volume = nextSpeaker ? 1 : 0.45;
      }
      extraVideoElsRef.current.forEach((el) => {
        el.volume = nextSpeaker ? 1 : 0.45;
      });
      if (remoteAudioContainerRef.current) {
        remoteAudioContainerRef.current.querySelectorAll('audio').forEach((el) => {
          el.volume = nextSpeaker ? 1 : 0.45;
        });
      }
      setRelayNotice(
        nextSpeaker
          ? 'Audio routed to Loudspeaker volume.'
          : 'Audio lowered for earpiece/quiet listening (hardware route switching requires Chromium setSinkId).',
      );
      window.setTimeout(() => setRelayNotice(null), 2600);
      return;
    }

    const nextIdx = (audioOutputIdx + 1) % audioOutputs.length;
    const target = audioOutputs[nextIdx];
    try {
      const els: HTMLMediaElement[] = [];
      if (remoteAudioRef.current) els.push(remoteAudioRef.current);
      if (remoteVideoRef.current) els.push(remoteVideoRef.current);
      extraVideoElsRef.current.forEach((el) => els.push(el));
      if (remoteAudioContainerRef.current) {
        remoteAudioContainerRef.current.querySelectorAll('audio').forEach((el) => els.push(el));
      }
      await Promise.all(
        els.map((el) =>
          (el as unknown as { setSinkId: (id: string) => Promise<void> }).setSinkId(target.deviceId),
        ),
      );
      setAudioOutputIdx(nextIdx);
      setSpeakerModeOn(target.kind !== 'earpiece');
      setRelayNotice(`Audio output switched to ${target.label}.`);
      window.setTimeout(() => setRelayNotice(null), 2200);
    } catch {
      setCallError('Browser denied audio output switching.');
    }
  };

  const findPrimaryVideoSender = () => {
    const pc = pcRef.current;
    if (!pc) return null;
    if (videoSenderRef.current && pc.getSenders().includes(videoSenderRef.current)) {
      return videoSenderRef.current;
    }
    const senders = pc.getSenders();
    const found =
      senders.find((s) => s.track?.kind === 'video') ||
      senders.find((s) => {
        const t = pc.getTransceivers?.().find((tr) => tr.sender === s);
        return t?.receiver?.track?.kind === 'video';
      }) ||
      senders.find((s) => s.track === null && s !== senders.find((a) => a.track?.kind === 'audio')) ||
      null;
    if (found) videoSenderRef.current = found;
    return found;
  };

  const replaceVideoTrackEverywhere = useCallback(
    async (newTrack: MediaStreamTrack, mode: 'camera' | 'screen' = 'camera') => {
      const sender = findPrimaryVideoSender();
      if (sender) {
        await sender.replaceTrack(newTrack);
        void applyVideoSenderQuality(sender, mode);
      }
      extraPeersRef.current.forEach((entry) => {
        const senders = entry.pc.getSenders();
        const videoSender =
          senders.find((snd) => snd.track?.kind === 'video') ||
          senders.find((snd) => {
            const t = entry.pc.getTransceivers?.().find((tr) => tr.sender === snd);
            return t?.receiver?.track?.kind === 'video';
          });
        if (videoSender) {
          void videoSender
            .replaceTrack(newTrack)
            .then(() => applyVideoSenderQuality(videoSender, mode))
            .catch(() => {});
        }
      });
    },
    [],
  );

  // Live Canvas Filter Pipeline — sends processed HD filtered frames over WebRTC so recipients see exact synced filter
  useEffect(() => {
    if (!activeCall || activeCall.callType !== 'video' || !pcRef.current || isScreenSharing || videoOff) {
      if (filterPipelineRef.current) {
        filterPipelineRef.current.stop();
        filterPipelineRef.current = null;
        setFilterSyncActive(false);
      }
      return;
    }

    const rawCamTrack = localStreamRef.current?.getVideoTracks()[0];
    if (!rawCamTrack || rawCamTrack.readyState !== 'live') return;

    if (hasAnyVideoEffect) {
      if (!filterPipelineRef.current) {
        const pipeline = new VideoFilterPipeline(() => filterStateRef.current);
        const filteredTrack = pipeline.start(rawCamTrack);
        if (filteredTrack) {
          filterPipelineRef.current = pipeline;
          setFilterSyncActive(true);
          void replaceVideoTrackEverywhere(filteredTrack, 'camera').catch(() => {});
        }
      }
    } else if (filterPipelineRef.current) {
      filterPipelineRef.current.stop();
      filterPipelineRef.current = null;
      setFilterSyncActive(false);
      void replaceVideoTrackEverywhere(rawCamTrack, 'camera').catch(() => {});
    }
  }, [activeCall, hasAnyVideoEffect, isScreenSharing, videoOff, filterRestoreTick, replaceVideoTrackEverywhere]);

  const stopScreenShare = useCallback(async () => {
    if (!screenStreamRef.current && !isScreenSharing) return;
    if (screenStreamRef.current) {
      screenStreamRef.current.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      screenStreamRef.current = null;
    }
    setIsScreenSharing(false);

    // Restore saved camera track (or re-acquire if stopped)
    let camTrack = savedCameraTrackRef.current;
    savedCameraTrackRef.current = null;
    if (!camTrack || camTrack.readyState === 'ended') {
      if (activeCall?.callType === 'video') {
        try {
          const restored = await acquireMediaStream('video', facingMode);
          camTrack = restored.getVideoTracks()[0] || null;
          restored.getAudioTracks().forEach((t) => t.stop());
        } catch {
          camTrack = null;
        }
      } else {
        camTrack = null;
      }
    }

    if (camTrack && localStreamRef.current) {
      camTrack.enabled = !videoOff && !onHold;
      localStreamRef.current.getVideoTracks().forEach((t) => {
        if (t !== camTrack) {
          t.stop();
          localStreamRef.current?.removeTrack(t);
        }
      });
      if (!localStreamRef.current.getVideoTracks().includes(camTrack)) {
        localStreamRef.current.addTrack(camTrack);
      }
      currentDeviceIdRef.current = camTrack.getSettings?.().deviceId;
      await replaceVideoTrackEverywhere(camTrack, 'camera').catch(() => {});
    }
    setFilterRestoreTick((n) => n + 1);
    attachStreamsToElements();
  }, [isScreenSharing, activeCall?.callType, facingMode, videoOff, onHold, attachStreamsToElements, replaceVideoTrackEverywhere]);

  const toggleScreenShare = async () => {
    if (!activeCall || !pcRef.current) return;
    if (isScreenSharing) {
      await stopScreenShare();
      return;
    }
    if (activeCall.callType !== 'video') {
      setCallError('Switch to a video call to share your screen with your friend.');
      return;
    }
    if (typeof navigator === 'undefined' || typeof navigator.mediaDevices?.getDisplayMedia !== 'function') {
      const isMobile = /android|iphone|ipad|ipod/i.test(typeof navigator !== 'undefined' ? navigator.userAgent : '');
      setCallError(
        isMobile
          ? 'This mobile browser does not allow screen sharing from websites (OS restriction). Use Chrome/Edge/Safari on desktop or a native app build.'
          : 'Screen sharing is not supported in this browser. Try Chrome, Edge, or desktop Safari.',
      );
      return;
    }
    setCallError(null);
    try {
      let displayStream: MediaStream;
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 24, max: 30 } },
          audio: false,
        });
      } catch (firstErr) {
        const firstName = firstErr instanceof DOMException || firstErr instanceof Error ? firstErr.name : '';
        if (firstName === 'NotAllowedError' || firstName === 'AbortError') {
          throw firstErr;
        }
        // Fallback for browsers that reject frameRate constraints on display capture
        displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      }

      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) {
        displayStream.getTracks().forEach((t) => t.stop());
        return;
      }
      // Hints browser encoder to prioritize crisp text legibility over motion blur
      try {
        if ('contentHint' in screenTrack) screenTrack.contentHint = 'detail';
      } catch {
        // ignore unsupported hint
      }
      // Stop beauty filter pipeline BEFORE swapping to screen track to avoid race overwriting
      if (filterPipelineRef.current) {
        filterPipelineRef.current.stop();
        filterPipelineRef.current = null;
        setFilterSyncActive(false);
      }
      // Save existing camera track so we can restore it seamlessly on stop
      const existingCam = localStreamRef.current?.getVideoTracks()[0] || null;
      if (existingCam && existingCam.readyState === 'live') {
        savedCameraTrackRef.current = existingCam;
      }
      if (!findPrimaryVideoSender()) {
        displayStream.getTracks().forEach((t) => t.stop());
        setCallError('No active video channel found for screen sharing. Ensure camera/video is enabled first.');
        return;
      }
      screenStreamRef.current = displayStream;
      screenTrack.onended = () => {
        void stopScreenShare();
      };
      try {
        await replaceVideoTrackEverywhere(screenTrack, 'screen');
      } catch (replaceErr) {
        screenTrack.onended = null;
        displayStream.getTracks().forEach((t) => t.stop());
        screenStreamRef.current = null;
        throw replaceErr;
      }
      setIsScreenSharing(true);
      setShowFilters(false);
      setControlsVisible(true);
      attachStreamsToElements();
    } catch (err) {
      const name = err instanceof DOMException || err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'AbortError') {
        // User cancelled the OS share sheet — no loud error needed
        return;
      }
      if (name === 'NotSupportedError' || name === 'TypeError') {
        setCallError('Screen sharing is not supported on this device/browser. Try Chrome or Edge on desktop.');
        return;
      }
      setCallError('Could not start screen sharing. Check browser screen-capture permission and try again.');
    }
  };

  const switchCamera = async () => {
    if (!activeCall || activeCall.callType !== 'video' || !pcRef.current || flippingCamera) return;
    setFlippingCamera(true);
    setCallError(null);

    try {
      if (isScreenSharing) {
        await stopScreenShare();
      }
      const nextFacing: 'user' | 'environment' = facingMode === 'user' ? 'environment' : 'user';
      const oldTrack = localStreamRef.current?.getVideoTracks()[0] || null;
      const oldDeviceId = oldTrack?.getSettings?.().deviceId || currentDeviceIdRef.current;

      // Enumerate available cameras so switching also works on laptops / multi-cam Android devices
      let targetDeviceId: string | undefined;
      let camCount = 0;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const videoInputs = devices.filter((d) => d.kind === 'videoinput');
        camCount = videoInputs.length;
        if (videoInputs.length >= 2) {
          const curIdx = videoInputs.findIndex((d) => d.deviceId === oldDeviceId);
          const nextIdx = curIdx >= 0 ? (curIdx + 1) % videoInputs.length : 1;
          targetDeviceId = videoInputs[nextIdx]?.deviceId;
        }
      } catch {
        // fall back to facingMode
      }

      const tryAcquire = async (): Promise<MediaStream> => {
        const attempts: MediaTrackConstraints[] = [];
        if (targetDeviceId) {
          attempts.push({ deviceId: { exact: targetDeviceId }, width: { ideal: 1280 }, height: { ideal: 720 } });
        }
        attempts.push({ facingMode: { ideal: nextFacing }, width: { ideal: 1280 }, height: { ideal: 720 } });
        attempts.push({ facingMode: nextFacing });
        attempts.push({ facingMode: { ideal: nextFacing } });
        let lastErr: unknown;
        for (const constraint of attempts) {
          try {
            return await navigator.mediaDevices.getUserMedia({ audio: false, video: constraint });
          } catch (e) {
            lastErr = e;
          }
        }
        throw lastErr || new Error('Could not open camera.');
      };

      let nextStream: MediaStream;
      try {
        nextStream = await tryAcquire();
      } catch {
        // Mobile hardware lock fix: stop the active camera track first, wait briefly, then retry
        oldTrack?.stop();
        await new Promise((resolve) => window.setTimeout(resolve, 120));
        try {
          nextStream = await tryAcquire();
        } catch {
          // Restore default camera so user isn't left black-screened
          nextStream = await navigator.mediaDevices.getUserMedia({ audio: false, video: true });
        }
      }

      const newTrack = nextStream.getVideoTracks()[0];
      if (!newTrack) {
        setCallError('No alternate camera found on this device.');
        return;
      }

      const newSettings = newTrack.getSettings?.() || {};
      const newDeviceId = newSettings.deviceId;
      const resolvedFacing: 'user' | 'environment' =
        newSettings.facingMode === 'environment'
          ? 'environment'
          : newSettings.facingMode === 'user'
            ? 'user'
            : nextFacing;

      filterStateRef.current = {
        ...filterStateRef.current,
        mirror: resolvedFacing === 'user',
      };

      if (filterPipelineRef.current) {
        const filteredTrack = filterPipelineRef.current.start(newTrack);
        await replaceVideoTrackEverywhere(filteredTrack || newTrack);
      } else {
        await replaceVideoTrackEverywhere(newTrack);
      }

      localStreamRef.current?.getVideoTracks().forEach((t) => {
        if (t !== newTrack) {
          t.enabled = false;
          t.stop();
          localStreamRef.current?.removeTrack(t);
        }
      });
      localStreamRef.current?.addTrack(newTrack);
      currentDeviceIdRef.current = newDeviceId;
      newTrack.enabled = !videoOff && !onHold;

      setFacingMode(resolvedFacing);
      attachStreamsToElements();

      if (camCount === 1 && oldDeviceId && newDeviceId && oldDeviceId === newDeviceId) {
        setCallError('Only one camera was detected on this device.');
      }
    } catch {
      setCallError('Unable to switch camera on this device. Check camera permissions.');
    } finally {
      setFlippingCamera(false);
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

  const removeExtraParticipant = useCallback((callId: string) => {
    const entry = extraPeersRef.current.get(callId);
    if (!entry) return;
    entry.unsubCall?.();
    entry.unsubCands?.();
    entry.pc.close();
    stopMediaStreamTracks(entry.stream);
    extraPeersRef.current.delete(callId);
    extraVideoElsRef.current.delete(callId);
    setExtraParticipants((prev) => prev.filter((p) => p.callId !== callId));
    setSpotlightId((prev) => (prev === callId ? null : prev));
    void updateDoc(doc(db, 'calls', callId), {
      status: 'ended',
      endedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    }).catch(() => {});
  }, []);

  const wireExtraParticipant = useCallback(
    (entry: ExtraParticipant, isMeshLeg: boolean) => {
      const { callId: extraCallId, peer, pc } = entry;
      extraPeersRef.current.set(extraCallId, entry);
      setExtraParticipants((prev) => {
        if (prev.some((p) => p.callId === extraCallId)) return prev;
        return [
          ...prev,
          {
            callId: extraCallId,
            peer,
            status: entry.status,
            stream: entry.stream,
            hasVideo: entry.stream.getVideoTracks().some((t) => t.readyState === 'live'),
            streamVersion: 0,
          },
        ];
      });

      const syncEntryView = (bumpStream = false) => {
        const hasVid = entry.stream.getVideoTracks().some((t) => t.readyState === 'live');
        entry.hasVideo = hasVid;
        setExtraParticipants((prev) =>
          prev.map((p) =>
            p.callId === extraCallId
              ? {
                  ...p,
                  status: entry.status,
                  stream: entry.stream,
                  hasVideo: hasVid,
                  streamVersion: bumpStream ? p.streamVersion + 1 : p.streamVersion,
                }
              : p,
          ),
        );
      };

      const flushEntryIce = async () => {
        const queued = [...entry.pendingIce];
        entry.pendingIce = [];
        for (const cand of queued) {
          try {
            await pc.addIceCandidate(new RTCIceCandidate(cand));
          } catch {
            // ignore stale candidates
          }
        }
      };

      pc.ontrack = (event) => {
        if (event.streams && event.streams[0]) {
          event.streams[0].getTracks().forEach((t) => {
            if (!entry.stream.getTracks().some((ex) => ex.id === t.id)) {
              entry.stream.addTrack(t);
            }
          });
        } else if (event.track) {
          if (!entry.stream.getTracks().some((ex) => ex.id === event.track.id)) {
            entry.stream.addTrack(event.track);
          }
        }
        if (event.track) {
          event.track.onunmute = () => syncEntryView(true);
          event.track.onended = () => syncEntryView(true);
        }
        const el = extraVideoElsRef.current.get(extraCallId);
        if (el) {
          if (el.srcObject !== entry.stream) el.srcObject = entry.stream;
          el.muted = onHold;
          el.volume = speakerModeOn ? 1 : 0.6;
          void el.play().catch(() => {});
        }
        syncEntryView(true);
        void refreshAudioOutputs();
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'connected') {
          entry.status = 'connected';
          syncEntryView(false);
        } else if (pc.connectionState === 'connecting') {
          entry.status = 'connecting';
          syncEntryView(false);
        } else if (pc.connectionState === 'failed') {
          entry.status = 'failed';
          syncEntryView(false);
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

      entry.unsubCands = onSnapshot(query(candidatesCol, limit(80)), (snap) => {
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
            entry.pendingIce.push(init);
          }
        });
      });

      entry.unsubCall = onSnapshot(doc(db, 'calls', extraCallId), async (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as CallRecord;
        entry.callRecord = d;
        if (d.conferenceId) {
          syncConferenceMeshRef.current?.(d.conferenceId, d.conferencePeers);
        }
        if (entry.isCaller) {
          const answerSdp = d.answer?.sdp || '';
          if (d.answer && answerSdp && answerSdp !== entry.lastAnswerSdp && pc.signalingState !== 'stable') {
            entry.lastAnswerSdp = answerSdp;
            try {
              await pc.setRemoteDescription(new RTCSessionDescription(d.answer as RTCSessionDescriptionInit));
              await flushEntryIce();
            } catch {
              entry.status = 'failed';
              syncEntryView(false);
            }
          }
        } else {
          const offerSdp = d.offer?.sdp || '';
          if (
            d.offer &&
            offerSdp &&
            offerSdp !== entry.lastOfferSdp &&
            d.status !== 'ended' &&
            d.status !== 'rejected' &&
            d.status !== 'missed'
          ) {
            try {
              entry.lastOfferSdp = offerSdp;
              await pc.setRemoteDescription(new RTCSessionDescription(d.offer as RTCSessionDescriptionInit));
              await flushEntryIce();
              const restartAnswer = await pc.createAnswer();
              await pc.setLocalDescription(restartAnswer);
              entry.lastAnswerSdp = restartAnswer.sdp || '';
              await updateDoc(doc(db, 'calls', extraCallId), {
                answer: { type: restartAnswer.type, sdp: restartAnswer.sdp || '' },
                updatedAt: serverTimestamp(),
              });
            } catch {
              // ignore restart error
            }
          }
        }

        if (d.status === 'accepted' && entry.status === 'ringing') {
          entry.status = 'connecting';
          syncEntryView(false);
        } else if (d.status === 'ended' || d.status === 'rejected' || d.status === 'missed') {
          if (d.status === 'rejected') {
            showTemporaryNotice(`@${peer.username} declined the call invite.`);
          } else if (!isMeshLeg || entry.status === 'connected') {
            showTemporaryNotice(`@${peer.username} left the call.`);
          }
          entry.unsubCall?.();
          entry.unsubCands?.();
          entry.pc.close();
          stopMediaStreamTracks(entry.stream);
          extraPeersRef.current.delete(extraCallId);
          extraVideoElsRef.current.delete(extraCallId);
          meshInitiatedUidsRef.current.delete(peer.uid);
          setExtraParticipants((prev) => prev.filter((p) => p.callId !== extraCallId));
          setSpotlightId((prev) => (prev === extraCallId ? null : prev));
        }
      });

      return flushEntryIce;
    },
    [uid, onHold, speakerModeOn, refreshAudioOutputs, showTemporaryNotice],
  );

  const promoteNextConferencePeer = useCallback(
    (endedCall: CallRecord, departedUsername: string): boolean => {
      const nextEntryPair = extraPeersRef.current.entries().next();
      if (nextEntryPair.done) return false;
      const [nextCallId, entry] = nextEntryPair.value;

      // Detach ended primary leg WITHOUT stopping local media / screen share / filter pipeline / timer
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
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.close();
      }
      stopMediaStreamTracks(remoteStreamRef.current);

      // Remove promoted peer from extra maps
      entry.unsubCall?.();
      entry.unsubCands?.();
      extraPeersRef.current.delete(nextCallId);
      extraVideoElsRef.current.delete(nextCallId);
      setExtraParticipants((prev) => prev.filter((p) => p.callId !== nextCallId));

      // Promote entry to primary call
      const pc = entry.pc;
      const remoteStream = entry.stream;
      pcRef.current = pc;
      remoteStreamRef.current = remoteStream;
      pendingIceRef.current = [...entry.pendingIce];
      lastAnswerSdpRef.current = entry.lastAnswerSdp;
      lastOfferSdpRef.current = entry.lastOfferSdp;
      isCallerRef.current = entry.isCaller;
      videoSenderRef.current = pc.getSenders().find((s) => s.track?.kind === 'video') || null;
      activeCallIdRef.current = nextCallId;

      const promotedCall: CallRecord = {
        ...entry.callRecord,
        callId: nextCallId,
        callType: activeCallRef.current?.callType || entry.callRecord.callType,
        conferenceId: entry.callRecord.conferenceId || activeConferenceIdRef.current || undefined,
      };
      activeCallRef.current = promotedCall;
      setActiveCall(promotedCall);
      setPeerPhotoURL(entry.peer.photoURL);
      setHasRemoteStream(
        promotedCall.callType === 'video'
          ? remoteStream.getVideoTracks().some((t) => t.readyState === 'live')
          : remoteStream.getTracks().length > 0,
      );
      setConnState(
        pc.connectionState === 'connected'
          ? 'connected'
          : entry.status === 'ringing'
            ? 'calling'
            : 'connecting',
      );
      setSpotlightId(null);

      // Log the departed leg quietly without ending the active call
      void logCallIntoChat(
        endedCall,
        endedCall.status === 'rejected'
          ? 'rejected'
          : endedCall.status === 'missed'
            ? 'missed'
            : 'ended',
        endedCall.durationSeconds || 0,
      );

      // Re-wire primary callbacks on promoted PeerConnection
      pc.ontrack = (event) => {
        if (event.streams && event.streams[0]) {
          event.streams[0].getTracks().forEach((t) => {
            if (!remoteStream.getTracks().some((ex) => ex.id === t.id)) {
              remoteStream.addTrack(t);
            }
          });
        } else if (event.track) {
          if (!remoteStream.getTracks().some((ex) => ex.id === event.track.id)) {
            remoteStream.addTrack(event.track);
          }
        }
        remoteStreamRef.current = remoteStream;
        setHasRemoteStream(true);
        attachStreamsToElements();
        void refreshAudioOutputs();
      };
      pc.onconnectionstatechange = () => {
        setConnState(pc.connectionState);
        if (pc.connectionState === 'connected') {
          setCallError(null);
          if (!timerRef.current) {
            timerRef.current = setInterval(() => setElapsedSec((s) => s + 1), 1000);
          }
        }
      };
      const candidatesCol = collection(db, 'calls', nextCallId, 'candidates');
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
      subscribeToCandidates(candidatesCol, pc);

      unsubCallRef.current = onSnapshot(doc(db, 'calls', nextCallId), async (snap) => {
        if (!snap.exists()) return;
        const nextData = snap.data() as CallRecord;
        activeCallRef.current = {
          ...nextData,
          callType: promotedCall.callType === 'video' ? 'video' : nextData.callType,
        };
        setActiveCall((prev) => ({
          ...nextData,
          callType: prev && prev.callId === nextData.callId && prev.callType === 'video' ? 'video' : nextData.callType,
        }));
        if (nextData.conferenceId) {
          syncConferenceMeshRef.current?.(nextData.conferenceId, nextData.conferencePeers);
        }
        if (isCallerRef.current) {
          const answerSdp = nextData.answer?.sdp || '';
          if (nextData.answer && answerSdp && answerSdp !== lastAnswerSdpRef.current && pc.signalingState !== 'stable') {
            try {
              lastAnswerSdpRef.current = answerSdp;
              await pc.setRemoteDescription(new RTCSessionDescription(nextData.answer as RTCSessionDescriptionInit));
              await flushPendingIce(pc);
            } catch {
              // ignore handshake error on already-connected leg
            }
          }
        } else {
          const offerSdp = nextData.offer?.sdp || '';
          if (
            nextData.offer &&
            offerSdp &&
            offerSdp !== lastOfferSdpRef.current &&
            nextData.status !== 'ended' &&
            nextData.status !== 'rejected' &&
            nextData.status !== 'missed'
          ) {
            try {
              lastOfferSdpRef.current = offerSdp;
              await pc.setRemoteDescription(new RTCSessionDescription(nextData.offer as RTCSessionDescriptionInit));
              await flushPendingIce(pc);
              const restartAnswer = await pc.createAnswer();
              await pc.setLocalDescription(restartAnswer);
              lastAnswerSdpRef.current = restartAnswer.sdp || '';
              await updateDoc(doc(db, 'calls', nextCallId), {
                answer: { type: restartAnswer.type, sdp: restartAnswer.sdp || '' },
                updatedAt: serverTimestamp(),
              });
            } catch {
              // ignore restart error
            }
          }
        }
        if (nextData.status === 'ended' || nextData.status === 'rejected' || nextData.status === 'missed') {
          if (promoteNextPeerRef.current?.(nextData, entry.peer.username)) {
            return;
          }
          playEndBuzzerOnce(nextData.callId);
          void logCallIntoChat(nextData, nextData.status, nextData.durationSeconds || 0);
          cleanupMedia();
        }
      });

      attachStreamsToElements();
      window.setTimeout(attachStreamsToElements, 120);
      showTemporaryNotice(`@${departedUsername} left the call — call continues.`);
      return true;
    },
    [
      uid,
      attachStreamsToElements,
      cleanupMedia,
      flushPendingIce,
      logCallIntoChat,
      playEndBuzzerOnce,
      refreshAudioOutputs,
      showTemporaryNotice,
      subscribeToCandidates,
    ],
  );

  useEffect(() => {
    promoteNextPeerRef.current = promoteNextConferencePeer;
  }, [promoteNextConferencePeer]);

  const initiateMeshCall = useCallback(
    async (targetUid: string, conferenceId: string) => {
      const currentCall = activeCallRef.current;
      if (!currentCall || !uid || !profile || !localStreamRef.current) return;
      if (targetUid === uid) return;

      const primaryPeerUid =
        currentCall.callerUid === uid ? currentCall.calleeUid : currentCall.callerUid;
      if (targetUid === primaryPeerUid) return;
      if (Array.from(extraPeersRef.current.values()).some((e) => e.peer.uid === targetUid)) {
        return;
      }

      let peer: DirectCallPeer = { uid: targetUid, username: 'participant' };
      try {
        const snap = await getDoc(doc(db, 'users', targetUid));
        if (snap.exists()) {
          const d = snap.data() as { username?: string; displayName?: string; photoURL?: string; privacySettings?: { photoVisibility?: string } };
          peer = {
            uid: targetUid,
            username: d.username || 'participant',
            displayName: d.displayName || d.username || 'Participant',
            photoURL: d.privacySettings?.photoVisibility === 'nobody' ? undefined : d.photoURL,
          };
        }
      } catch {
        // Proceed with fallback metadata
      }

      if (!activeCallIdRef.current || !localStreamRef.current) return;
      if (Array.from(extraPeersRef.current.values()).some((e) => e.peer.uid === targetUid)) return;

      const meshCallId = generateSafeId('call');
      handledCallIdsRef.current.add(meshCallId);
      const pc = new RTCPeerConnection({ iceServers: iceConfigRef.current.iceServers });
      const outgoingAudio = localStreamRef.current.getAudioTracks()[0] || null;
      const outgoingVideo =
        screenStreamRef.current?.getVideoTracks()[0] ||
        (videoSenderRef.current?.track?.readyState === 'live' ? videoSenderRef.current.track : null) ||
        localStreamRef.current.getVideoTracks()[0] ||
        null;

      if (outgoingAudio) pc.addTrack(outgoingAudio, localStreamRef.current);
      if (outgoingVideo && currentCall.callType === 'video') {
        const vSender = pc.addTrack(outgoingVideo, screenStreamRef.current || localStreamRef.current);
        void applyVideoSenderQuality(vSender, screenStreamRef.current ? 'screen' : 'camera');
      }

      const remoteStream = new MediaStream();
      const draftMeshRecord: CallRecord = {
        callId: meshCallId,
        callerUid: uid,
        callerUsername: profile.username,
        callerDisplayName: profile.displayName,
        calleeUid: peer.uid,
        calleeUsername: peer.username,
        calleeDisplayName: peer.displayName || peer.username,
        callType: currentCall.callType,
        status: 'ringing',
        offer: null,
        durationSeconds: 0,
        conferenceId,
        isMesh: true,
        createdAt: null,
        updatedAt: null,
      };
      const entry: ExtraParticipant = {
        callId: meshCallId,
        callRecord: draftMeshRecord,
        peer,
        isCaller: true,
        status: 'connecting',
        pc,
        stream: remoteStream,
        hasVideo: false,
        pendingIce: [],
        lastOfferSdp: '',
        lastAnswerSdp: '',
      };

      wireExtraParticipant(entry, true);

      try {
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: currentCall.callType === 'video',
        });
        await pc.setLocalDescription(offer);
        entry.lastOfferSdp = offer.sdp || '';
        await setDoc(doc(db, 'calls', meshCallId), {
          callId: meshCallId,
          callerUid: uid,
          callerUsername: profile.username,
          callerDisplayName: profile.displayName,
          calleeUid: peer.uid,
          calleeUsername: peer.username,
          calleeDisplayName: peer.displayName || peer.username,
          callType: currentCall.callType,
          status: 'ringing',
          offer: { type: offer.type, sdp: offer.sdp || '' },
          durationSeconds: 0,
          conferenceId,
          isMesh: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        entry.unsubCall?.();
        entry.unsubCands?.();
        pc.close();
        stopMediaStreamTracks(remoteStream);
        extraPeersRef.current.delete(meshCallId);
        meshInitiatedUidsRef.current.delete(targetUid);
        setExtraParticipants((prev) => prev.filter((p) => p.callId !== meshCallId));
      }
    },
    [uid, profile, wireExtraParticipant],
  );

  const acceptMeshCall = useCallback(
    async (meshCall: CallRecord) => {
      const currentCall = activeCallRef.current;
      if (!currentCall || !uid || !localStreamRef.current) return;
      if (handledCallIdsRef.current.has(meshCall.callId)) return;
      if (!meshCall.conferenceId || meshCall.conferenceId !== activeConferenceIdRef.current) return;

      const primaryPeerUid =
        currentCall.callerUid === uid ? currentCall.calleeUid : currentCall.callerUid;
      if (meshCall.callerUid === primaryPeerUid) return;
      if (Array.from(extraPeersRef.current.values()).some((e) => e.peer.uid === meshCall.callerUid)) {
        return;
      }

      handledCallIdsRef.current.add(meshCall.callId);

      let callerPhoto: string | undefined;
      try {
        const snap = await getDoc(doc(db, 'users', meshCall.callerUid));
        if (snap.exists()) {
          const d = snap.data() as { photoURL?: string; privacySettings?: { photoVisibility?: string } };
          if (d.privacySettings?.photoVisibility !== 'nobody') callerPhoto = d.photoURL;
        }
      } catch {
        // ignore photo fetch failure
      }

      const peer: DirectCallPeer = {
        uid: meshCall.callerUid,
        username: meshCall.callerUsername,
        displayName: meshCall.callerDisplayName || meshCall.callerUsername,
        photoURL: callerPhoto,
      };
      const pc = new RTCPeerConnection({ iceServers: iceConfigRef.current.iceServers });
      const outgoingAudio = localStreamRef.current.getAudioTracks()[0] || null;
      const outgoingVideo =
        screenStreamRef.current?.getVideoTracks()[0] ||
        (videoSenderRef.current?.track?.readyState === 'live' ? videoSenderRef.current.track : null) ||
        localStreamRef.current.getVideoTracks()[0] ||
        null;

      if (outgoingAudio) pc.addTrack(outgoingAudio, localStreamRef.current);
      if (outgoingVideo && currentCall.callType === 'video') {
        const vSender = pc.addTrack(outgoingVideo, screenStreamRef.current || localStreamRef.current);
        void applyVideoSenderQuality(vSender, screenStreamRef.current ? 'screen' : 'camera');
      }

      const remoteStream = new MediaStream();
      const entry: ExtraParticipant = {
        callId: meshCall.callId,
        callRecord: { ...meshCall, status: 'accepted' },
        peer,
        isCaller: false,
        status: 'connecting',
        pc,
        stream: remoteStream,
        hasVideo: false,
        pendingIce: [],
        lastOfferSdp: '',
        lastAnswerSdp: '',
      };

      const flushEntryIce = wireExtraParticipant(entry, true);

      try {
        const freshSnap = await getDoc(doc(db, 'calls', meshCall.callId));
        const fresh = freshSnap.exists() ? (freshSnap.data() as CallRecord) : meshCall;
        if (!fresh.offer) throw new Error('Missing mesh offer.');
        entry.lastOfferSdp = fresh.offer.sdp || '';
        await pc.setRemoteDescription(new RTCSessionDescription(fresh.offer as RTCSessionDescriptionInit));
        await flushEntryIce();
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        entry.lastAnswerSdp = answer.sdp || '';
        await updateDoc(doc(db, 'calls', meshCall.callId), {
          status: 'accepted',
          answer: { type: answer.type, sdp: answer.sdp || '' },
          updatedAt: serverTimestamp(),
        });
      } catch {
        entry.unsubCall?.();
        entry.unsubCands?.();
        pc.close();
        stopMediaStreamTracks(remoteStream);
        extraPeersRef.current.delete(meshCall.callId);
        setExtraParticipants((prev) => prev.filter((p) => p.callId !== meshCall.callId));
      }
    },
    [uid, wireExtraParticipant],
  );

  useEffect(() => {
    acceptMeshCallRef.current = acceptMeshCall;
  }, [acceptMeshCall]);

  const syncConferenceMesh = useCallback(
    (conferenceId: string | undefined, peerUids: string[] | undefined) => {
      if (!conferenceId || !uid || !activeCallRef.current) return;
      activeConferenceIdRef.current = conferenceId;
      if (!Array.isArray(peerUids) || peerUids.length === 0) return;

      const primaryPeerUid =
        activeCallRef.current.callerUid === uid
          ? activeCallRef.current.calleeUid
          : activeCallRef.current.callerUid;

      peerUids.forEach((pUid) => {
        if (!pUid || pUid === uid || pUid === primaryPeerUid) return;
        if (Array.from(extraPeersRef.current.values()).some((e) => e.peer.uid === pUid)) return;
        if (meshInitiatedUidsRef.current.has(pUid)) return;
        // Deterministic tie-breaker so only one side creates the mesh offer
        if (uid < pUid) {
          meshInitiatedUidsRef.current.add(pUid);
          void initiateMeshCall(pUid, conferenceId);
        }
      });
    },
    [uid, initiateMeshCall],
  );

  useEffect(() => {
    syncConferenceMeshRef.current = syncConferenceMesh;
  }, [syncConferenceMesh]);

  const addParticipantToCall = async (chat: UserChatMeta) => {
    if (!activeCall || !uid || !profile || !localStreamRef.current) return;
    setShowAddParticipant(false);
    const peer: DirectCallPeer = {
      uid: chat.peerUid,
      username: chat.peerUsername,
      displayName: chat.peerDisplayName,
      photoURL: chat.peerPhotoURL,
    };

    const confId = activeConferenceIdRef.current || activeCall.callId;
    activeConferenceIdRef.current = confId;

    const primaryPeerUid =
      activeCall.callerUid === uid ? activeCall.calleeUid : activeCall.callerUid;
    const existingExtraEntries = Array.from(extraPeersRef.current.values());
    const existingRemoteUids = Array.from(
      new Set([primaryPeerUid, ...existingExtraEntries.map((e) => e.peer.uid)]),
    ).filter((id) => id && id !== uid && id !== peer.uid);

    const extraCallId = generateSafeId('call');
    handledCallIdsRef.current.add(extraCallId);
    const pc = new RTCPeerConnection({ iceServers: iceConfigRef.current.iceServers });
    const outgoingAudio = localStreamRef.current.getAudioTracks()[0] || null;
    const outgoingVideo =
      screenStreamRef.current?.getVideoTracks()[0] ||
      (videoSenderRef.current?.track?.readyState === 'live' ? videoSenderRef.current.track : null) ||
      localStreamRef.current.getVideoTracks()[0] ||
      null;

    if (outgoingAudio) {
      pc.addTrack(outgoingAudio, localStreamRef.current);
    }
    if (outgoingVideo && activeCall.callType === 'video') {
      const vSender = pc.addTrack(outgoingVideo, screenStreamRef.current || localStreamRef.current);
      void applyVideoSenderQuality(vSender, screenStreamRef.current ? 'screen' : 'camera');
    }

    const remoteStream = new MediaStream();
    const draftRecord: CallRecord = {
      callId: extraCallId,
      callerUid: uid,
      callerUsername: profile.username,
      callerDisplayName: profile.displayName,
      calleeUid: peer.uid,
      calleeUsername: peer.username,
      calleeDisplayName: peer.displayName || peer.username,
      callType: activeCall.callType,
      status: 'ringing',
      offer: null,
      durationSeconds: 0,
      conferenceId: confId,
      conferencePeers: existingRemoteUids.slice(0, 8),
      createdAt: null,
      updatedAt: null,
    };
    const entry: ExtraParticipant = {
      callId: extraCallId,
      callRecord: draftRecord,
      peer,
      isCaller: true,
      status: 'ringing',
      pc,
      stream: remoteStream,
      hasVideo: false,
      pendingIce: [],
      lastOfferSdp: '',
      lastAnswerSdp: '',
    };

    wireExtraParticipant(entry, false);

    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: activeCall.callType === 'video',
      });
      await pc.setLocalDescription(offer);
      entry.lastOfferSdp = offer.sdp || '';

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
        conferenceId: confId,
        conferencePeers: existingRemoteUids.slice(0, 8),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      // Notify existing connected peers so they establish a silent mesh leg with the newcomer
      const peersForPrimary = Array.from(
        new Set([peer.uid, ...existingExtraEntries.map((e) => e.peer.uid)]),
      )
        .filter((id) => id && id !== uid && id !== primaryPeerUid)
        .slice(0, 8);
      void updateDoc(doc(db, 'calls', activeCall.callId), {
        conferenceId: confId,
        conferencePeers: peersForPrimary,
        updatedAt: serverTimestamp(),
      }).catch(() => {});

      existingExtraEntries.forEach((other) => {
        const peersForOther = Array.from(
          new Set([
            primaryPeerUid,
            peer.uid,
            ...existingExtraEntries.map((e) => e.peer.uid),
          ]),
        )
          .filter((id) => id && id !== uid && id !== other.peer.uid)
          .slice(0, 8);
        void updateDoc(doc(db, 'calls', other.callId), {
          conferenceId: confId,
          conferencePeers: peersForOther,
          updatedAt: serverTimestamp(),
        }).catch(() => {});
      });

      if (user) {
        void triggerWebPushNotification(user, {
          recipientUids: [peer.uid],
          title: `Group ${activeCall.callType === 'video' ? 'Video' : 'Voice'} Call`,
          body: `${profile.displayName || `@${profile.username}`} added you to a call on HAXCHAT`,
          url: '/app/chats',
          tag: `incoming_call_${extraCallId}`,
          kind: 'call',
          callId: extraCallId,
        });
      }
    } catch {
      entry.unsubCall?.();
      entry.unsubCands?.();
      pc.close();
      stopMediaStreamTracks(remoteStream);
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

      {/* Always-active primary remote audio (works for voice & video calls on mobile without echo) */}
      <audio
        ref={remoteAudioRef}
        autoPlay
        playsInline
        muted={onHold}
        className="pointer-events-none fixed h-px w-px opacity-0"
        aria-hidden="true"
      />
      {/* Visually hidden (non-display:none) container for extra conference audio streams */}
      <div
        ref={remoteAudioContainerRef}
        className="pointer-events-none fixed h-px w-px opacity-0"
        aria-hidden="true"
      />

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

      {/* Global Full-Screen Active Voice/Video Call Overlay (WhatsApp-style edge-to-edge) */}
      {activeCall && (() => {
        const isVideoCall = activeCall.callType === 'video';
        const isConference = extraParticipants.length > 0;
        const showRemote = isVideoCall && hasRemoteStream;
        const showLocal = isVideoCall && (!videoOff || isScreenSharing);
        const peerShortName = (activePeerName || 'Peer').split(' ')[0];
        const totalParticipants = 2 + extraParticipants.length;
        const effectiveControlsVisible =
          controlsVisible || !isVideoCall || showFilters || showAddParticipant || connState !== 'connected' || Boolean(callError) || onHold;

        const isSpotlightMode = isConference && spotlightId !== null;
        const isLocalMainIn1to1 = !isConference && showLocal && (localVideoIsMain || !showRemote);
        const isRemotePipIn1to1 = !isConference && showRemote && isLocalMainIn1to1;
        const isLocalPipIn1to1 = !isConference && showLocal && !isLocalMainIn1to1;

        const toggleControlsOnStageTap = () => {
          if (!isVideoCall) return;
          setControlsVisible((v) => !v);
        };

        const renderPrimaryPeerTile = (mode: 'main' | 'pip' | 'grid' | 'thumb') => {
          const isClickable = mode === 'pip' || mode === 'grid' || mode === 'thumb';
          const handleSelect = () => {
            if (isConference) {
              setSpotlightId((prev) => (prev === 'peer' ? null : 'peer'));
            } else if (mode === 'pip') {
              setLocalVideoIsMain(false);
            } else {
              toggleControlsOnStageTap();
            }
          };
          const cls =
            mode === 'main'
              ? 'relative h-full w-full overflow-hidden bg-[#070E0B]'
              : mode === 'grid'
                ? 'relative h-full min-h-[160px] w-full cursor-pointer overflow-hidden rounded-2xl border border-white/15 bg-[#0D1813] transition hover:border-[#39E879]/60'
                : mode === 'thumb'
                  ? 'relative h-24 w-[76px] shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-white/30 bg-[#0D1813] shadow-lg transition hover:border-[#39E879] sm:h-28 sm:w-24'
                  : 'absolute bottom-[106px] right-3 z-20 h-36 w-[104px] cursor-pointer overflow-hidden rounded-2xl border-2 border-white/40 bg-black shadow-2xl transition hover:scale-[1.03] active:scale-95 sm:bottom-[118px] sm:right-5 sm:h-48 sm:w-36';

          return (
            <div
              key="tile-peer"
              role={isClickable ? 'button' : undefined}
              tabIndex={isClickable ? 0 : undefined}
              aria-label={isClickable ? `Tap to enlarge ${activePeerName}` : undefined}
              onClick={handleSelect}
              onKeyDown={
                isClickable
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelect();
                      }
                    }
                  : undefined
              }
              className={`${!isVideoCall ? 'hidden' : 'block'} ${cls}`}
            >
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full ${showRemote ? 'opacity-100' : 'opacity-0'} ${
                  mode === 'main' && remoteFitContain ? 'bg-black object-contain' : 'object-cover'
                }`}
              />
              {!showRemote && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#0B1410] p-2 text-center">
                  <Avatar name={activePeerName} photoURL={peerPhotoURL} size={mode === 'thumb' || mode === 'pip' ? 'sm' : 'lg'} />
                  {(mode === 'main' || mode === 'grid') && (
                    <p className="truncate text-xs font-medium text-white/70">
                      {connState === 'connected' ? 'Waiting for video…' : statusLabel}
                    </p>
                  )}
                </div>
              )}
              {mode === 'main' && showRemote && effectiveControlsVisible && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setRemoteFitContain((v) => !v);
                  }}
                  aria-label={remoteFitContain ? 'Fill screen' : 'Fit full frame'}
                  className="absolute right-3 top-20 z-20 rounded-full border border-white/25 bg-black/55 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-md hover:bg-black/75 sm:right-5"
                >
                  {remoteFitContain ? 'Fill' : 'Fit'}
                </button>
              )}
              {(mode === 'pip' || mode === 'grid' || mode === 'thumb') && (
                <span className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center justify-center gap-1 truncate rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
                  <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${connState === 'connected' ? 'bg-[#39E879]' : 'animate-pulse bg-amber-400'}`} />
                  <span className="truncate">{peerShortName}</span>
                </span>
              )}
            </div>
          );
        };

        const renderLocalTile = (mode: 'main' | 'pip' | 'grid' | 'thumb', extraGridClass = '') => {
          const isClickable = mode === 'pip' || mode === 'grid' || mode === 'thumb';
          const handleSelect = () => {
            if (isConference) {
              setSpotlightId((prev) => (prev === 'local' ? null : 'local'));
            } else if (mode === 'pip') {
              setLocalVideoIsMain(true);
            } else {
              toggleControlsOnStageTap();
            }
          };
          const cls =
            mode === 'main'
              ? 'relative h-full w-full overflow-hidden bg-black'
              : mode === 'grid'
                ? `relative h-full min-h-[160px] w-full cursor-pointer overflow-hidden rounded-2xl border border-white/15 bg-[#0D1813] transition hover:border-[#39E879]/60 ${extraGridClass}`
                : mode === 'thumb'
                  ? 'relative h-24 w-[76px] shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-white/30 bg-black shadow-lg transition hover:border-[#39E879] sm:h-28 sm:w-24'
                  : 'absolute bottom-[106px] right-3 z-20 h-36 w-[104px] cursor-pointer overflow-hidden rounded-2xl border-2 border-white/40 bg-black shadow-2xl transition hover:scale-[1.03] active:scale-95 sm:bottom-[118px] sm:right-5 sm:h-48 sm:w-36';

          return (
            <div
              key="tile-local"
              role={isClickable ? 'button' : undefined}
              tabIndex={isClickable ? 0 : undefined}
              aria-label={isClickable ? 'Tap to enlarge your video' : undefined}
              onClick={handleSelect}
              onKeyDown={
                isClickable
                  ? (e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handleSelect();
                      }
                    }
                  : undefined
              }
              className={`${!showLocal && mode !== 'grid' ? 'hidden' : 'block'} ${cls}`}
            >
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className={`h-full w-full ${showLocal ? 'opacity-100' : 'opacity-0'} ${isScreenSharing ? 'bg-black object-contain' : 'object-cover'}`}
                style={{
                  transform: !isScreenSharing && facingMode === 'user' ? 'scaleX(-1)' : 'none',
                  filter: isScreenSharing ? 'none' : activeFilterCss,
                }}
              />
              {!showLocal && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#0D1813] text-center">
                  <Avatar name={profile?.displayName || 'You'} photoURL={profile?.photoURL} size="sm" />
                  <span className="text-[10px] text-white/60">Camera off</span>
                </div>
              )}
              {showLocal && !isScreenSharing && skinSmooth > 0 && (
                <video
                  ref={localSmoothVideoRef}
                  autoPlay
                  playsInline
                  muted
                  style={{
                    transform: facingMode === 'user' ? 'scaleX(-1)' : 'none',
                    filter: `blur(${(skinSmooth / 100) * 5.5}px) brightness(1.06)`,
                    opacity: Math.min(0.48, (skinSmooth / 100) * 0.44),
                    mixBlendMode: 'soft-light',
                  }}
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                />
              )}
              {showLocal && !isScreenSharing && (
                <VideoEffectOverlay preset={activePreset} levels={beautyLevels} compact={mode !== 'main'} />
              )}
              {(mode === 'pip' || mode === 'grid' || mode === 'thumb') && (
                <span className="pointer-events-none absolute inset-x-1.5 bottom-1.5 truncate rounded-full bg-black/65 px-2 py-0.5 text-center text-[10px] font-semibold text-white backdrop-blur-sm">
                  {isScreenSharing ? 'Screen' : 'You'}
                </span>
              )}
              {mode === 'main' && !isConference && showRemote && effectiveControlsVisible && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setLocalVideoIsMain(false);
                  }}
                  className="absolute right-3 top-20 z-20 rounded-full border border-white/25 bg-black/55 px-2.5 py-1 text-[10px] font-semibold text-white backdrop-blur-md hover:bg-black/75 sm:right-5"
                >
                  Show {peerShortName}
                </button>
              )}
            </div>
          );
        };

        const renderExtraTile = (ep: ExtraParticipantView, mode: 'main' | 'grid' | 'thumb' | 'audio') => (
          <ConferenceParticipantTile
            key={ep.callId}
            participant={ep}
            mode={mode}
            onHold={onHold}
            speakerModeOn={speakerModeOn}
            fitContain={remoteFitContain}
            registerEl={(el) => {
              if (el) {
                extraVideoElsRef.current.set(ep.callId, el);
              } else {
                extraVideoElsRef.current.delete(ep.callId);
              }
            }}
            onTap={() => {
              if (mode === 'main') {
                toggleControlsOnStageTap();
              } else {
                setSpotlightId((prev) => (prev === ep.callId ? null : ep.callId));
              }
            }}
            onRemove={() => removeExtraParticipant(ep.callId)}
          />
        );

        return (
          <div
            ref={callRootRef}
            className="fixed inset-0 z-[105] flex h-[100dvh] w-full flex-col overflow-hidden bg-[#050B08] text-white"
          >
            {/* Main Full-Screen Media Canvas (edge-to-edge on video calls) */}
            <div className={`relative min-h-0 flex-1 overflow-hidden ${isVideoCall ? 'w-full' : 'flex items-center justify-center p-4 sm:p-6'}`}>
              {/* Voice Call Mode (Primary + Conference Avatar Grid) */}
              {!isVideoCall && (
                <div className="flex w-full max-w-2xl flex-col items-center justify-center gap-6">
                  {isConference ? (
                    <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3">
                      <div className="flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/5 p-4 text-center">
                        <Avatar name={activePeerName} photoURL={peerPhotoURL} size="lg" />
                        <p className="w-full truncate text-sm font-semibold">{activePeerName}</p>
                        <span className="text-[11px] text-[#39E879]">{statusLabel}</span>
                      </div>
                      {extraParticipants.map((ep) => (
                        <div key={ep.callId} className="relative flex flex-col items-center gap-2 rounded-2xl border border-white/10 bg-white/5 p-4 text-center">
                          <button
                            type="button"
                            onClick={() => removeExtraParticipant(ep.callId)}
                            aria-label={`Remove ${ep.peer.displayName || ep.peer.username}`}
                            className="absolute right-2 top-2 rounded-full bg-black/50 p-1 text-white/70 hover:text-white"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                          <Avatar name={ep.peer.displayName || ep.peer.username} photoURL={ep.peer.photoURL} size="lg" />
                          <p className="w-full truncate text-sm font-semibold">{ep.peer.displayName || ep.peer.username}</p>
                          <span className={`text-[11px] capitalize ${ep.status === 'connected' ? 'text-[#39E879]' : ep.status === 'failed' ? 'text-red-400' : 'text-amber-300'}`}>
                            {ep.status}
                          </span>
                          {/* Hidden video element plays remote conference audio reliably */}
                          {renderExtraTile(ep, 'audio')}
                        </div>
                      ))}
                      <div
                        className={`flex flex-col items-center gap-2 rounded-2xl border border-[#39E879]/25 bg-white/5 p-4 text-center ${
                          totalParticipants === 3 ? 'col-span-2 sm:col-span-1' : ''
                        }`}
                      >
                        <Avatar name={profile?.displayName || 'You'} photoURL={profile?.photoURL} size="lg" />
                        <p className="w-full truncate text-sm font-semibold">You</p>
                        <span className="text-[11px] text-white/65">{muted ? 'Muted' : 'Speaking live'}</span>
                      </div>
                    </div>
                  ) : (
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
                        <p className="mt-1 text-xs text-white/60">{statusLabel}</p>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Video Call Mode: Edge-to-Edge 1:1 Swap OR Conference Grid / Spotlight */}
              {isVideoCall && !isConference && (
                <>
                  {renderPrimaryPeerTile(isRemotePipIn1to1 ? 'pip' : 'main')}
                  {renderLocalTile(isLocalPipIn1to1 ? 'pip' : 'main')}
                </>
              )}

              {isVideoCall && isConference && !isSpotlightMode && (
                <div
                  className={`grid h-full w-full gap-2 p-2 pt-20 pb-28 sm:gap-3 sm:p-4 sm:pt-22 sm:pb-32 ${
                    totalParticipants <= 2
                      ? 'grid-cols-1 sm:grid-cols-2'
                      : totalParticipants === 3
                        ? 'grid-cols-2 sm:grid-cols-3'
                        : totalParticipants <= 4
                          ? 'grid-cols-2'
                          : 'grid-cols-2 sm:grid-cols-3'
                  }`}
                >
                  {renderPrimaryPeerTile('grid')}
                  {extraParticipants.map((ep) => renderExtraTile(ep, 'grid'))}
                  {renderLocalTile('grid', totalParticipants === 3 ? 'col-span-2 sm:col-span-1' : '')}
                </div>
              )}

              {isVideoCall && isConference && isSpotlightMode && (
                <>
                  <div className="h-full w-full">
                    {spotlightId === 'peer'
                      ? renderPrimaryPeerTile('main')
                      : spotlightId === 'local'
                        ? renderLocalTile('main')
                        : (() => {
                            const found = extraParticipants.find((ep) => ep.callId === spotlightId);
                            return found ? renderExtraTile(found, 'main') : renderPrimaryPeerTile('main');
                          })()}
                  </div>
                  {/* Floating Thumbnail Strip to tap & enlarge any other participant */}
                  <div className="absolute bottom-[104px] right-3 left-3 z-20 flex items-center justify-end gap-2 overflow-x-auto pb-1 sm:bottom-[118px] sm:right-5">
                    {spotlightId !== 'peer' && renderPrimaryPeerTile('thumb')}
                    {extraParticipants
                      .filter((ep) => ep.callId !== spotlightId)
                      .map((ep) => renderExtraTile(ep, 'thumb'))}
                    {spotlightId !== 'local' && renderLocalTile('thumb')}
                  </div>
                </>
              )}

              {/* Floating Top Overlay Bar */}
              <div
                className={`absolute inset-x-0 top-0 z-30 flex flex-col bg-gradient-to-b from-black/80 via-black/45 to-transparent pt-safe transition-opacity duration-200 ${
                  effectiveControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
                }`}
              >
                <div className="flex items-center justify-between gap-2 px-3 py-3 sm:px-5">
                  <button
                    type="button"
                    onClick={() => setShowPeerProfile(true)}
                    className="flex min-w-0 items-center gap-2.5 text-left"
                    aria-label={`View ${activePeerName}'s profile`}
                  >
                    <Avatar name={activePeerName} photoURL={peerPhotoURL} size="sm" />
                    <div className="min-w-0">
                      <p className="truncate font-display text-sm font-bold sm:text-base">
                        {isConference ? `${activePeerName} +${extraParticipants.length}` : activePeerName}
                      </p>
                      <p className={`font-mono-tabular text-[11px] ${onHold ? 'text-amber-300' : 'text-[#39E879]'}`}>
                        {statusLabel}
                      </p>
                    </div>
                  </button>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {isVideoCall && isConference && (
                      <button
                        type="button"
                        onClick={() => setSpotlightId((prev) => (prev === null ? 'peer' : null))}
                        title={isSpotlightMode ? 'Show everyone in grid' : 'Enlarge main speaker'}
                        aria-label={isSpotlightMode ? 'Grid view' : 'Spotlight view'}
                        className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition ${
                          !isSpotlightMode
                            ? 'border-[#39E879]/60 bg-[#39E879]/25 text-[#39E879]'
                            : 'border-white/20 bg-black/50 text-white/90 hover:bg-white/15'
                        }`}
                      >
                        <LayoutGrid className="h-3.5 w-3.5" />
                      </button>
                    )}
                    {isVideoCall && typeof document !== 'undefined' && typeof document.documentElement?.requestFullscreen === 'function' && (
                      <button
                        type="button"
                        onClick={() => void toggleBrowserFullscreen()}
                        title={isFullscreen ? 'Exit fullscreen' : 'Full screen'}
                        aria-label={isFullscreen ? 'Exit fullscreen' : 'Full screen'}
                        className="flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white/90 backdrop-blur-md transition hover:bg-white/15"
                      >
                        {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={toggleHold}
                      title={onHold ? 'Resume call' : 'Hold call'}
                      aria-label={onHold ? 'Resume call' : 'Hold call'}
                      className={`flex h-8 w-8 items-center justify-center rounded-full border backdrop-blur-md transition ${
                        onHold
                          ? 'border-amber-400/60 bg-amber-400 text-[#080D0B]'
                          : 'border-white/20 bg-black/50 text-white/90 hover:bg-white/15'
                      }`}
                    >
                      {onHold ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => void openAddParticipantModal()}
                      title="Add person to call"
                      aria-label="Add person to call"
                      className="flex h-8 w-8 items-center justify-center rounded-full border border-white/20 bg-black/50 text-white/90 backdrop-blur-md transition hover:bg-white/15"
                    >
                      <UserPlus className="h-3.5 w-3.5" />
                    </button>
                    <div className="hidden items-center gap-1 rounded-full border border-white/20 bg-black/50 px-2.5 py-1.5 text-[10px] font-medium backdrop-blur-md sm:flex">
                      <Signal
                        className={`h-3 w-3 ${
                          netStats.quality === 'good'
                            ? 'text-[#39E879]'
                            : netStats.quality === 'fair'
                              ? 'text-amber-400'
                              : 'text-red-400'
                        }`}
                      />
                      <span className="font-mono-tabular">{netStats.label}</span>
                    </div>
                  </div>
                </div>

                {/* Notices & Errors floating neatly under top bar */}
                <div className="flex flex-col gap-1.5 px-3 sm:px-5">
                  {onHold && (
                    <div className="rounded-xl border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-center text-xs font-semibold text-amber-100 backdrop-blur-md">
                      Call is on hold — audio &amp; video paused
                    </div>
                  )}

                  {isScreenSharing && (
                    <div className="flex items-center justify-between gap-2 self-start rounded-full border border-[#39E879]/50 bg-black/75 px-3 py-1 text-[11px] font-semibold text-[#39E879] backdrop-blur-md">
                      <span className="flex items-center gap-1.5">
                        <span className="h-2 w-2 animate-pulse rounded-full bg-[#39E879]" />
                        Sharing your screen
                      </span>
                      <button
                        type="button"
                        onClick={() => void stopScreenShare()}
                        className="rounded-full bg-[#E5484D] px-2 py-0.5 text-[10px] font-bold text-white hover:bg-[#F2555A]"
                      >
                        Stop
                      </button>
                    </div>
                  )}

                  {(relayNotice || audioFallbackActive) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#00C8D7]/40 bg-black/65 px-3 py-1.5 text-xs text-[#CBF7FC] backdrop-blur-md">
                      <span>{relayNotice || 'Audio-only fallback active to keep the call smooth.'}</span>
                      {audioFallbackActive && (
                        <button
                          type="button"
                          onClick={resumeVideoFromFallback}
                          className="rounded-lg border border-[#39E879]/50 bg-[#39E879]/20 px-2.5 py-1 text-[11px] font-semibold text-[#39E879] hover:bg-[#39E879]/30"
                        >
                          Resume Video
                        </button>
                      )}
                    </div>
                  )}

                  {callError && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/45 bg-red-950/85 px-3 py-2 text-xs text-red-100 backdrop-blur-md">
                      <span className="min-w-0 flex-1">{callError}</span>
                      {(connState === 'failed' || connState === 'disconnected') && pcRef.current && (
                        <button
                          type="button"
                          onClick={() => {
                            const pc = pcRef.current;
                            if (!pc || !activeCall) return;
                            setCallError(null);
                            setRelayNotice('Retrying call connection…');
                            iceRestartCountRef.current = 0;
                            void (async () => {
                              try {
                                if (isCallerRef.current && pc.signalingState === 'stable') {
                                  const restartOffer = await pc.createOffer({ iceRestart: true });
                                  await pc.setLocalDescription(restartOffer);
                                  const sdp = restartOffer.sdp || '';
                                  lastOfferSdpRef.current = sdp;
                                  await updateDoc(doc(db, 'calls', activeCall.callId), {
                                    offer: { type: restartOffer.type, sdp },
                                    updatedAt: serverTimestamp(),
                                  });
                                } else {
                                  pc.restartIce?.();
                                }
                              } catch {
                                setRelayNotice(null);
                                setCallError('Retry failed. End the call and try calling again.');
                              }
                            })();
                          }}
                          className="shrink-0 rounded-lg bg-[#39E879] px-3 py-1 text-[11px] font-bold text-[#080D0B] hover:bg-[#52F08B]"
                        >
                          Retry
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Upgraded WhatsApp-style Beauty + Snapchat AR Filter Drawer */}
              {showFilters && activeCall.callType === 'video' && (
                <div className="absolute bottom-[98px] left-3 right-3 z-40 max-w-md space-y-2.5 rounded-2xl border border-white/20 bg-black/82 p-3 backdrop-blur-lg sm:bottom-[110px] sm:left-6 sm:right-auto sm:w-[400px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1 rounded-xl bg-white/10 p-0.5">
                    {([
                      { id: 'beauty', label: 'Beauty' },
                      { id: 'snap', label: 'Snap Fun' },
                      { id: 'mood', label: 'Mood' },
                    ] as Array<{ id: VideoFilterCategory; label: string }>).map((tabItem) => (
                      <button
                        key={tabItem.id}
                        type="button"
                        onClick={() => setFilterTab(tabItem.id)}
                        className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                          filterTab === tabItem.id
                            ? 'bg-[#39E879] text-[#080D0B]'
                            : 'text-white/75 hover:text-white'
                        }`}
                      >
                        {tabItem.label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {hasAnyVideoEffect && (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveFilterId('normal');
                          setFairGlow(0);
                          setSkinSmooth(0);
                          setRingLight(0);
                        }}
                        className="rounded-lg bg-white/10 px-2 py-1 text-[10px] font-semibold text-white/80 hover:bg-white/20"
                      >
                        Reset
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowFilters(false)}
                      aria-label="Close filters"
                      className="rounded-lg p-1 text-white/60 hover:bg-white/10 hover:text-white"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {/* Filter Preset Strip */}
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {VIDEO_FILTER_PRESETS.filter((p) => p.category === filterTab).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => {
                        setActiveFilterId(f.id);
                        if (f.id === 'normal') {
                          setFairGlow(0);
                          setSkinSmooth(0);
                          setRingLight(0);
                        } else if (f.category === 'beauty' || f.category === 'snap') {
                          if (typeof f.defaultFair === 'number') setFairGlow(f.defaultFair);
                          if (typeof f.defaultSmooth === 'number') setSkinSmooth(f.defaultSmooth);
                          if (typeof f.defaultLight === 'number') setRingLight(f.defaultLight);
                        }
                      }}
                      className={`flex shrink-0 flex-col items-center gap-0.5 rounded-xl border px-2.5 py-1.5 text-[10px] font-semibold transition ${
                        activeFilterId === f.id
                          ? 'border-[#39E879] bg-[#39E879]/20 text-[#39E879]'
                          : 'border-white/10 bg-white/8 text-white/85 hover:bg-white/16'
                      }`}
                    >
                      <span className="text-lg leading-none">{f.icon}</span>
                      <span className="whitespace-nowrap">{f.label}</span>
                    </button>
                  ))}
                </div>

                {/* Live WhatsApp-style Beauty Sliders */}
                <div className="grid gap-1.5 border-t border-white/10 pt-2 text-[10px]">
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 font-semibold text-white/80">Fair Glow</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={fairGlow}
                      onChange={(e) => setFairGlow(Number(e.target.value))}
                      className="h-1.5 flex-1 accent-[#39E879]"
                    />
                    <span className="w-8 text-right font-mono-tabular text-white/60">{fairGlow}%</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 font-semibold text-white/80">Skin Smooth</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={skinSmooth}
                      onChange={(e) => setSkinSmooth(Number(e.target.value))}
                      className="h-1.5 flex-1 accent-[#00C8D7]"
                    />
                    <span className="w-8 text-right font-mono-tabular text-white/60">{skinSmooth}%</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <span className="w-20 shrink-0 font-semibold text-white/80">Ring Light</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={ringLight}
                      onChange={(e) => setRingLight(Number(e.target.value))}
                      className="h-1.5 flex-1 accent-amber-300"
                    />
                    <span className="w-8 text-right font-mono-tabular text-white/60">{ringLight}%</span>
                  </label>
                </div>
                <p className="border-t border-white/10 pt-1.5 text-center font-mono-tabular text-[10px] text-[#7AEFF8]">
                  {filterSyncActive
                    ? 'Synced live to recipient via WebRTC video pipeline'
                    : 'Filters stream directly to recipient when active'}
                </p>
              </div>
            )}
          </div>

            {/* Bottom Controls: floating edge-to-edge gradient scrim over full-screen video */}
            <div
              className={`${
                isVideoCall
                  ? `absolute inset-x-0 bottom-0 z-30 transition-opacity duration-200 ${
                      effectiveControlsVisible ? 'opacity-100' : 'pointer-events-none opacity-0'
                    }`
                  : 'shrink-0'
              } bg-gradient-to-t from-black/88 via-black/55 to-transparent px-2 pt-5 pb-4 pb-safe sm:px-6 sm:pb-6`}
            >
            {activeCall.callType === 'voice' ? (
              <div className="mx-auto flex max-w-sm items-center justify-center gap-6">
                <ControlButton
                  onClick={toggleMute}
                  active={muted}
                  label={muted ? 'Unmute' : 'Mute'}
                  icon={muted ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                />

                <ControlButton
                  onClick={() => void upgradeVoiceToVideo()}
                  label="Video"
                  icon={<Video className="h-5 w-5" />}
                />

                <button
                  type="button"
                  onClick={() => void endActiveCall()}
                  aria-label="End call"
                  className="flex flex-col items-center gap-1"
                >
                  <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#E5484D] text-white shadow-lg transition hover:bg-[#F2555A] active:scale-95">
                    <PhoneOff className="h-5 w-5" />
                  </span>
                  <span className="text-[10px] font-medium text-white/80">End</span>
                </button>
              </div>
            ) : (
              <div className="mx-auto flex max-w-2xl flex-wrap items-center justify-center gap-2 sm:gap-3">
                <ControlButton
                  onClick={toggleMute}
                  active={muted}
                  label={muted ? 'Unmute' : 'Mute'}
                  icon={muted ? <MicOff className="h-[18px] w-[18px] sm:h-5 sm:w-5" /> : <Mic className="h-[18px] w-[18px] sm:h-5 sm:w-5" />}
                />

                <ControlButton
                  onClick={toggleVideo}
                  active={videoOff || audioFallbackActive}
                  label={videoOff || audioFallbackActive ? 'Cam On' : 'Cam Off'}
                  icon={videoOff || audioFallbackActive ? <VideoOff className="h-[18px] w-[18px] sm:h-5 sm:w-5" /> : <Video className="h-[18px] w-[18px] sm:h-5 sm:w-5" />}
                />

                <ControlButton
                  onClick={() => void switchCamera()}
                  label={flippingCamera ? 'Switching' : 'Switch'}
                  icon={<SwitchCamera className={`h-[18px] w-[18px] sm:h-5 sm:w-5 ${flippingCamera ? 'animate-spin' : ''}`} />}
                />

                <ControlButton
                  onClick={() => void cycleSpeakerOutput()}
                  active={speakerModeOn}
                  activeClass="bg-[#00C8D7]/25 text-[#7AEFF8] border border-[#00C8D7]/55"
                  label={audioOutputs[audioOutputIdx]?.kind === 'bluetooth' ? 'Bluetooth' : audioOutputs[audioOutputIdx]?.kind === 'earpiece' ? 'Earpiece' : 'Speaker'}
                  icon={
                    audioOutputs[audioOutputIdx]?.kind === 'bluetooth'
                      ? <Bluetooth className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                      : <Volume2 className="h-[18px] w-[18px] sm:h-5 sm:w-5" />
                  }
                />

                <ControlButton
                  onClick={() => setShowFilters((v) => !v)}
                  active={showFilters || hasAnyVideoEffect}
                  activeClass="bg-[#00C8D7] text-[#080D0B]"
                  label="Filters"
                  icon={<SlidersHorizontal className="h-[18px] w-[18px] sm:h-5 sm:w-5" />}
                />

                <button
                  type="button"
                  onClick={() => void endActiveCall()}
                  aria-label="End call"
                  className="flex flex-col items-center gap-1"
                >
                  <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E5484D] text-white shadow-lg transition hover:bg-[#F2555A] active:scale-95 sm:h-14 sm:w-14">
                    <PhoneOff className="h-5 w-5" />
                  </span>
                  <span className="text-[10px] font-medium text-white/80">End</span>
                </button>

                <ControlButton
                  onClick={() => void toggleScreenShare()}
                  active={isScreenSharing}
                  activeClass="bg-[#39E879] text-[#080D0B]"
                  label={isScreenSharing ? 'Stop' : 'Share'}
                  icon={isScreenSharing ? <MonitorOff className="h-[18px] w-[18px] sm:h-5 sm:w-5" /> : <MonitorUp className="h-[18px] w-[18px] sm:h-5 sm:w-5" />}
                />
              </div>
            )}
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
        );
      })()}
    </CallContext.Provider>
  );
}

function ConferenceParticipantTile({
  participant,
  mode,
  onHold,
  speakerModeOn,
  fitContain,
  registerEl,
  onTap,
  onRemove,
}: {
  participant: ExtraParticipantView;
  mode: 'main' | 'grid' | 'thumb' | 'audio';
  onHold: boolean;
  speakerModeOn: boolean;
  fitContain: boolean;
  registerEl: (el: HTMLVideoElement | null) => void;
  onTap: () => void;
  onRemove: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const name = participant.peer.displayName || participant.peer.username;
  const shortName = name.split(' ')[0];

  useEffect(() => {
    const el = videoRef.current;
    registerEl(el);
    return () => registerEl(null);
  }, [registerEl]);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.srcObject !== participant.stream) {
      el.srcObject = participant.stream;
    }
    el.muted = onHold;
    el.volume = speakerModeOn ? 1 : 0.6;
    void el.play().catch(() => {});
  }, [participant.stream, participant.streamVersion, onHold, speakerModeOn]);

  if (mode === 'audio') {
    return (
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={onHold}
        className="pointer-events-none fixed h-px w-px opacity-0"
        aria-hidden="true"
      />
    );
  }

  const cls =
    mode === 'main'
      ? 'relative h-full w-full overflow-hidden bg-[#070E0B]'
      : mode === 'grid'
        ? 'relative h-full min-h-[160px] w-full cursor-pointer overflow-hidden rounded-2xl border border-white/15 bg-[#0D1813] transition hover:border-[#39E879]/60'
        : 'relative h-24 w-[76px] shrink-0 cursor-pointer overflow-hidden rounded-xl border-2 border-white/30 bg-[#0D1813] shadow-lg transition hover:border-[#39E879] sm:h-28 sm:w-24';

  const statusColor =
    participant.status === 'connected'
      ? 'bg-[#39E879]'
      : participant.status === 'failed'
        ? 'bg-red-500'
        : 'animate-pulse bg-amber-400';

  return (
    <div
      role={mode !== 'main' ? 'button' : undefined}
      tabIndex={mode !== 'main' ? 0 : undefined}
      aria-label={mode !== 'main' ? `Tap to enlarge ${name}` : undefined}
      onClick={onTap}
      onKeyDown={
        mode !== 'main'
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onTap();
              }
            }
          : undefined
      }
      className={cls}
    >
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted={onHold}
        className={`h-full w-full ${participant.hasVideo ? 'opacity-100' : 'opacity-0'} ${
          mode === 'main' && fitContain ? 'bg-black object-contain' : 'object-cover'
        }`}
      />
      {!participant.hasVideo && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#0B1410] p-2 text-center">
          <Avatar name={name} photoURL={participant.peer.photoURL} size={mode === 'thumb' ? 'sm' : 'lg'} />
          {mode !== 'thumb' && (
            <span className="text-[10px] capitalize text-white/65">{participant.status}</span>
          )}
        </div>
      )}
      {mode === 'grid' && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          aria-label={`Remove ${name} from call`}
          className="absolute right-2 top-2 z-20 flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white/80 backdrop-blur-sm hover:bg-red-500 hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      <span className="pointer-events-none absolute inset-x-1.5 bottom-1.5 flex items-center justify-center gap-1 truncate rounded-full bg-black/65 px-2 py-0.5 text-[10px] font-semibold text-white backdrop-blur-sm">
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusColor}`} />
        <span className="truncate">{mode === 'main' ? name : shortName}</span>
      </span>
    </div>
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
