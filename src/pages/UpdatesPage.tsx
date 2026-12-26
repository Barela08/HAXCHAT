import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import {
  AtSign,
  Camera,
  ChevronLeft,
  ChevronRight,
  Eye,
  Globe,
  Image as ImageIcon,
  Loader2,
  Lock,
  Music,
  Pause,
  Play,
  Plus,
  Repeat2,
  Scissors,
  Send,
  Shield,
  Trash2,
  Type,
  UserCheck,
  UserMinus,
  Users,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { LinkifiedText } from '../components/LinkifiedText';
import {
  MAX_STORY_MENTIONS,
  StoryMentionModal,
  type StoryMentionSelection,
} from '../components/StoryMentionModal';
import {
  StoryPrivacyModal,
  type StoryAudienceContact,
  type StoryPrivacySelection,
} from '../components/StoryPrivacyModal';
import { useAuth } from '../contexts/AuthContext';
import { useConfirm } from '../contexts/ConfirmContext';
import { useContactAliases } from '../lib/contactAliases';
import { hardDeleteMedia, hardDeleteUpdate, isSupabaseConfigured, uploadMediaToSupabase } from '../lib/dataService';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { compressImageToDataUrl } from '../lib/media';
import {
  sanitizeFileName,
  validateStoryVideoFile,
  verifyFileMagicBytes,
} from '../lib/mediaValidation';
import { dispatchNotification } from '../lib/notifications';
import { triggerWebPushNotification } from '../lib/pushNotifications';
import { checkClientRateLimit } from '../lib/rateLimit';
import {
  getStoryBackgroundStyle,
  getStoryFilterCss,
  getStoryFontClass,
  isPresetAudioUrl,
  startPresetTrack,
  STORY_BACKGROUNDS,
  STORY_QUICK_REACTIONS,
  type PresetAudioHandle,
} from '../lib/storyStudio';
import { mirrorRecordToSupabase } from '../lib/supabaseMirror';
import type { Story, StoryAudience, StoryMentionDoc, StoryReply, StoryView, UserChatMeta } from '../lib/types';
import { formatRelativeTime, generateSafeId, STORY_TEXT_MAX, toMillisSafe } from '../lib/validation';

const MAX_STORY_VIDEO_SECONDS = 30;
const STORY_PRIVACY_STORAGE_PREFIX = 'haxchat_story_privacy_v1:';
const EMPTY_MENTIONS: StoryMentionSelection = { uids: [], usernames: [] };

type FeedFilter = 'all' | 'contacts' | 'others' | 'image' | 'video' | 'text';

function getAudienceSummary(audience: StoryAudience, allowedCount: number, excludedCount: number): string {
  if (audience === 'private') return 'Only you';
  if (audience === 'only') return `Only ${allowedCount}`;
  if (audience === 'except') return excludedCount > 0 ? `Hide ${excludedCount}` : 'Everyone';
  return 'Everyone';
}

function getAudienceIcon(audience: StoryAudience) {
  if (audience === 'private') return Lock;
  if (audience === 'only') return UserCheck;
  if (audience === 'except') return UserMinus;
  return Globe;
}

function normalizeStoryVideoMime(file: File): 'video/mp4' | 'video/webm' | 'video/quicktime' {
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  if (mime === 'video/webm') return 'video/webm';
  if (mime === 'video/quicktime') return 'video/quicktime';
  if (/\.webm$/i.test(file.name)) return 'video/webm';
  if (/\.mov$/i.test(file.name)) return 'video/quicktime';
  return 'video/mp4';
}

function readBlobAsDataUrl(file: Blob, mimeType: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const typedBlob = new Blob([file], { type: mimeType });
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read the selected media file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read the selected media file.'));
    reader.readAsDataURL(typedBlob);
  });
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatClipDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  const total = Math.round(seconds);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function isStorageUnavailableError(err: unknown): boolean {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code)
      : '';
  const msg = err instanceof Error ? err.message : String(err);
  return (
    code === 'storage/unknown' ||
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    code === 'storage/unauthorized' ||
    code === 'storage/unauthenticated' ||
    code === 'storage/retry-limit-exceeded' ||
    /cors|storage\/unknown|bucket|network|failed to fetch|server response/i.test(msg)
  );
}

const MAX_INLINE_STORY_VIDEO_BYTES = 650 * 1024;
const MAX_INLINE_STORY_VIDEO_DATA_URL_CHARS = 890000;

async function requestServerVideoTranscode(
  file: File,
  mode: 'preview' | 'inline',
  getIdToken: () => Promise<string>,
): Promise<{ file: File; durationSec: number } | null> {
  try {
    const token = await getIdToken();
    const res = await fetch(`/api/media/transcode-story-video?mode=${mode}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': file.type && file.type.startsWith('video/') ? file.type : 'application/octet-stream',
      },
      body: file,
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0) return null;
    const durHeader = Number.parseFloat(res.headers.get('X-Story-Duration') || '0');
    const baseName = sanitizeFileName(file.name).replace(/\.[^.]+$/, '') || 'story_video';
    const mp4File = new File([blob], `${baseName}.mp4`, { type: 'video/mp4' });
    return {
      file: mp4File,
      durationSec: Number.isFinite(durHeader) && durHeader > 0 ? durHeader : 0,
    };
  } catch {
    return null;
  }
}

type VideoCompressResult =
  | { ok: true; blob: Blob; mimeType: 'video/mp4' | 'video/webm'; durationSec: number }
  | { ok: false; reason: 'unsupported' | 'decode_error' | 'too_large' };

/**
 * Trims a video of any file size to at most maxDurationSec (default 30s) and optionally
 * compresses it to fit within maxBytes for inline Firestore fallback when Storage is unavailable.
 */
async function trimAndCompressVideo(
  file: File,
  options: {
    maxDurationSec?: number;
    maxBytes?: number;
    maxDim?: number;
    fps?: number;
    bitrateFactor?: number;
    includeAudio?: boolean;
    onProgress?: (pct: number) => void;
  },
): Promise<VideoCompressResult> {
  if (
    typeof document === 'undefined' ||
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement === 'undefined'
  ) {
    return { ok: false, reason: 'unsupported' };
  }

  const maxDurationSec = options.maxDurationSec ?? MAX_STORY_VIDEO_SECONDS;
  const maxDim = options.maxDim ?? 480;
  const fps = options.fps ?? 20;

  const preferredMime = [
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=vp8',
    'video/webm',
    'video/mp4',
  ].find((m) => {
    try {
      return MediaRecorder.isTypeSupported(m);
    } catch {
      return false;
    }
  });
  if (!preferredMime) return { ok: false, reason: 'unsupported' };

  const normalizedMime = normalizeStoryVideoMime(file);
  let sourceBlob: Blob = new Blob([file], { type: normalizedMime });
  try {
    // Reading bytes into memory resolves Android Chrome content:// URI playback issues
    const buf = await file.arrayBuffer();
    sourceBlob = new Blob([buf], { type: normalizedMime });
  } catch {
    // Fallback to direct File-backed blob
  }
  const url = URL.createObjectURL(sourceBlob);
  const video = document.createElement('video');
  video.muted = !options.includeAudio;
  video.volume = options.includeAudio ? 1 : 0;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('timeout')), 14000);
      const onReady = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onloadeddata = onReady;
      video.onloadedmetadata = onReady;
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('decode_error'));
      };
    });

    const rawDuration = video.duration;
    if (!Number.isFinite(rawDuration) || rawDuration <= 0) {
      return { ok: false, reason: 'decode_error' };
    }
    const targetDuration = Math.min(rawDuration, maxDurationSec);

    const srcW = video.videoWidth || 360;
    const srcH = video.videoHeight || 640;
    const scale = Math.min(1, maxDim / Math.max(srcW, srcH));
    const width = Math.max(2, Math.round((srcW * scale) / 2) * 2);
    const height = Math.max(2, Math.round((srcH * scale) / 2) * 2);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') {
      return { ok: false, reason: 'unsupported' };
    }

    const canvasStream = canvas.captureStream(fps);
    const combinedTracks: MediaStreamTrack[] = [...canvasStream.getVideoTracks()];

    // Best-effort original audio capture when browser supports captureStream on <video>
    if (options.includeAudio) {
      try {
        const videoWithCapture = video as HTMLVideoElement & {
          captureStream?: () => MediaStream;
          mozCaptureStream?: () => MediaStream;
        };
        const sourceStream =
          typeof videoWithCapture.captureStream === 'function'
            ? videoWithCapture.captureStream()
            : typeof videoWithCapture.mozCaptureStream === 'function'
              ? videoWithCapture.mozCaptureStream()
              : null;
        if (sourceStream) {
          sourceStream.getAudioTracks().forEach((track) => combinedTracks.push(track));
        }
      } catch {
        // Proceed with video-only track if audio capture isn't supported
      }
      // Mute playback element during capture? Keeping volume=0 on muted stream breaks capture in Chrome,
      // so fallback to muted if browser blocks audible autoplay.
    }

    const combinedStream = new MediaStream(combinedTracks);

    const hasAudio = combinedStream.getAudioTracks().length > 0;
    const audioBps = hasAudio ? 40_000 : 0;
    const factor = options.bitrateFactor ?? 0.68;
    const videoBps = options.maxBytes
      ? Math.max(
          70_000,
          Math.min(
            720_000,
            Math.floor((options.maxBytes * factor * 8) / Math.max(1, targetDuration)) - audioBps,
          ),
        )
      : 1_050_000;

    const recorderOptions: MediaRecorderOptions = {
      mimeType: preferredMime,
      videoBitsPerSecond: videoBps,
    };
    if (hasAudio) recorderOptions.audioBitsPerSecond = audioBps;

    const recorder = new MediaRecorder(combinedStream, recorderOptions);
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const done = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: preferredMime.split(';')[0] }));
      recorder.onerror = () => reject(new Error('record_error'));
    });

    recorder.start(250);
    video.currentTime = 0;
    try {
      await video.play();
    } catch {
      // Retry muted if browser autoplay policy blocked unmuted playback
      video.muted = true;
      await video.play();
    }

    let rafId = 0;
    let finished = false;
    await new Promise<void>((resolve) => {
      const stopNow = () => {
        if (finished) return;
        finished = true;
        window.cancelAnimationFrame(rafId);
        window.clearTimeout(safety);
        video.pause();
        resolve();
      };
      const safety = window.setTimeout(stopNow, Math.ceil((targetDuration + 3) * 1000));
      video.onended = stopNow;

      const drawFrame = () => {
        if (finished) return;
        if (video.currentTime >= targetDuration) {
          ctx.drawImage(video, 0, 0, width, height);
          options.onProgress?.(95);
          stopNow();
          return;
        }
        if (!video.paused && !video.ended) {
          ctx.drawImage(video, 0, 0, width, height);
          options.onProgress?.(Math.min(94, Math.round((video.currentTime / targetDuration) * 94)));
        }
        rafId = window.requestAnimationFrame(drawFrame);
      };
      drawFrame();
    });

    if (recorder.state !== 'inactive') recorder.stop();

    const resultBlob = await done;
    if (resultBlob.size === 0) return { ok: false, reason: 'decode_error' };
    if (options.maxBytes && resultBlob.size > options.maxBytes) {
      return { ok: false, reason: 'too_large' };
    }
    const baseMime = preferredMime.split(';')[0] === 'video/mp4' ? 'video/mp4' : 'video/webm';
    return {
      ok: true,
      blob: resultBlob,
      mimeType: baseMime,
      durationSec: Math.max(3, Math.min(maxDurationSec, Math.round(targetDuration))),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'decode_error' || msg === 'timeout') {
      return { ok: false, reason: 'decode_error' };
    }
    return { ok: false, reason: 'unsupported' };
  } finally {
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

export function UpdatesPage() {
  const { user, profile } = useAuth();
  const confirmAction = useConfirm();
  const location = useLocation();
  const { storyId: paramStoryId } = useParams<{ storyId?: string }>();
  const [serverStories, setServerStories] = useState<Story[]>([]);
  const [optimisticStories, setOptimisticStories] = useState<Story[]>([]);
  const [failedMediaIds, setFailedMediaIds] = useState<Set<string>>(() => new Set());
  const [loading, setLoading] = useState(true);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [showCreate, setShowCreate] = useState(location.pathname.endsWith('/create'));
  const [createStep, setCreateStep] = useState<'choose' | 'compose'>('choose');

  useEffect(() => {
    if (location.pathname.endsWith('/create')) {
      setCreateStep('choose');
      setShowCreate(true);
    }
  }, [location.pathname]);

  // Create state (WhatsApp / Instagram style inline preview composer)
  const [storyType, setStoryType] = useState<'text' | 'image' | 'video'>('text');
  const [text, setText] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoPreviewFallbackStage, setVideoPreviewFallbackStage] = useState<0 | 1 | 2 | 3 | 4>(0);
  const [videoPreviewError, setVideoPreviewError] = useState(false);
  const [videoTranscoding, setVideoTranscoding] = useState(false);
  const [previewPaused, setPreviewPaused] = useState(false);
  const [previewMuted, setPreviewMuted] = useState(false);
  const [previewAutoMuted, setPreviewAutoMuted] = useState(false);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [uploadStatusLabel, setUploadStatusLabel] = useState('');

  const [uploadPct, setUploadPct] = useState<number>(0);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  type PendingStoryUpload = {
    storyId: string;
    storyType: Story['storyType'];
    text: string;
    imageDataUrl: string | null;
    videoFile: File | null;
    videoDurationSec: number;
    localPreviewUrl: string | null;
    privacy: StoryPrivacySelection;
    mentions: StoryMentionSelection;
    mentionBackFrom?: {
      authorUid: string;
      authorUsername: string;
      authorDisplayName: string;
    } | null;
    reshareSource?: Story | null;
    status: 'uploading' | 'error';
    progress: number;
    statusLabel: string;
    errorMessage?: string;
    createdAtMs: number;
  };
  const [pendingUploads, setPendingUploads] = useState<PendingStoryUpload[]>([]);
  const pendingBlobUrlsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    const urls = pendingBlobUrlsRef.current;
    return () => {
      urls.forEach((u) => URL.revokeObjectURL(u));
      urls.clear();
    };
  }, []);

  // Story View Privacy state (default + per-story + editing existing story)
  const [contacts, setContacts] = useState<StoryAudienceContact[]>([]);
  const [defaultPrivacy, setDefaultPrivacy] = useState<StoryPrivacySelection>({
    audience: 'everyone',
    allowedUids: [],
    excludedUids: [],
  });
  const [composePrivacy, setComposePrivacy] = useState<StoryPrivacySelection>({
    audience: 'everyone',
    allowedUids: [],
    excludedUids: [],
  });
  const [privacyModalTarget, setPrivacyModalTarget] = useState<
    null | { mode: 'default' } | { mode: 'compose' } | { mode: 'story'; story: Story }
  >(null);

  // Private Mentions state (full list is stored in stories/{storyId}/mentions/{recipientUid} — author + recipient only)
  const [composeMentions, setComposeMentions] = useState<StoryMentionSelection>(EMPTY_MENTIONS);
  const [mentionBackContext, setMentionBackContext] = useState<{
    authorUid: string;
    authorUsername: string;
    authorDisplayName: string;
  } | null>(null);
  const [reshareSource, setReshareSource] = useState<Story | null>(null);
  const [composerToast, setComposerToast] = useState<string | null>(null);
  const [mentionModalTarget, setMentionModalTarget] = useState<
    null | { mode: 'compose' } | { mode: 'story'; story: Story }
  >(null);
  const [authorMentionsByStoryId, setAuthorMentionsByStoryId] = useState<Record<string, StoryMentionSelection>>({});
  const [myMentionedStoryIds, setMyMentionedStoryIds] = useState<Set<string>>(new Set());
  const [activeStoryIsMentionedMe, setActiveStoryIsMentionedMe] = useState(false);

  // Viewer state
  const [activeStory, setActiveStory] = useState<Story | null>(null);
  const [progress, setProgress] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [viewerVideoError, setViewerVideoError] = useState(false);
  const [viewerSignedVideoUrl, setViewerSignedVideoUrl] = useState<string | null>(null);
  const [viewerSignedTried, setViewerSignedTried] = useState(false);
  const [viewerVideoErrorReason, setViewerVideoErrorReason] = useState<string | null>(null);
  const [viewerImageError, setViewerImageError] = useState(false);
  const [viewerVideoLoading, setViewerVideoLoading] = useState(false);
  const [viewerAutoplayBlocked, setViewerAutoplayBlocked] = useState(false);
  const [viewerAutoMuted, setViewerAutoMuted] = useState(false);
  const [viewerRetryKey, setViewerRetryKey] = useState(0);
  const [views, setViews] = useState<StoryView[]>([]);
  const [replies, setReplies] = useState<StoryReply[]>([]);
  const [replyText, setReplyText] = useState('');
  const [reactionToast, setReactionToast] = useState<string | null>(null);
  const [showAuthorDrawer, setShowAuthorDrawer] = useState(false);

  const mediaInputRef = useRef<HTMLInputElement>(null);
  const cameraPhotoInputRef = useRef<HTMLInputElement>(null);
  const cameraVideoInputRef = useRef<HTMLInputElement>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const activeObjectUrlRef = useRef<string | null>(null);
  const viewerVideoRef = useRef<HTMLVideoElement | null>(null);
  const viewerAudioRef = useRef<HTMLAudioElement | null>(null);
  const viewerPresetRef = useRef<PresetAudioHandle | null>(null);
  const elapsedMsRef = useRef<number>(0);
  const advancedStoryIdRef = useRef<string | null>(null);
  const viewerTouchStartRef = useRef<{ x: number; y: number } | null>(null);

  const uid = user?.uid || '';
  const [viewedStoryIds, setViewedStoryIds] = useState<Set<string>>(new Set());

  // Load persisted viewed story IDs so reopening an author resumes at the first unseen update
  useEffect(() => {
    if (!uid) {
      setViewedStoryIds(new Set());
      return;
    }
    try {
      const raw = window.localStorage.getItem(`haxchat_viewed_stories_v1_${uid}`);
      if (!raw) return;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        setViewedStoryIds(new Set(parsed.filter((id): id is string => typeof id === 'string').slice(-300)));
      }
    } catch {
      // ignore storage errors
    }
  }, [uid]);

  const markStoryViewed = useCallback(
    (storyId: string) => {
      if (!uid || !storyId) return;
      setViewedStoryIds((prev) => {
        if (prev.has(storyId)) return prev;
        const next = new Set(prev);
        next.add(storyId);
        try {
          const capped = Array.from(next).slice(-300);
          window.localStorage.setItem(`haxchat_viewed_stories_v1_${uid}`, JSON.stringify(capped));
        } catch {
          // ignore storage errors
        }
        return next;
      });
    },
    [uid],
  );
  const { aliases, resolveName } = useContactAliases(uid);

  const markMediaFailed = useCallback((storyId: string) => {
    setFailedMediaIds((prev) => {
      if (prev.has(storyId)) return prev;
      const next = new Set(prev);
      next.add(storyId);
      return next;
    });
  }, []);

  const stopViewerMusic = useCallback(() => {
    if (viewerPresetRef.current) {
      viewerPresetRef.current.stop();
      viewerPresetRef.current = null;
    }
    if (viewerAudioRef.current) {
      viewerAudioRef.current.pause();
    }
  }, []);

  useEffect(() => {
    return () => {
      stopViewerMusic();
      if (activeObjectUrlRef.current && activeObjectUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(activeObjectUrlRef.current);
        activeObjectUrlRef.current = null;
      }
    };
  }, [stopViewerMusic]);

  // Load saved default story privacy preference + user's contacts list
  useEffect(() => {
    if (!uid) return;
    let loaded: StoryPrivacySelection = {
      audience: profile?.privacySettings?.storyAudience || 'everyone',
      allowedUids: Array.isArray(profile?.privacySettings?.storyAllowedUids)
        ? profile!.privacySettings!.storyAllowedUids!.slice(0, 100)
        : [],
      excludedUids: Array.isArray(profile?.privacySettings?.storyExcludedUids)
        ? profile!.privacySettings!.storyExcludedUids!.slice(0, 100)
        : [],
    };
    try {
      const raw = localStorage.getItem(`${STORY_PRIVACY_STORAGE_PREFIX}${uid}`);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<StoryPrivacySelection>;
        if (parsed.audience && ['everyone', 'except', 'only', 'private'].includes(parsed.audience)) {
          loaded = {
            audience: parsed.audience,
            allowedUids: Array.isArray(parsed.allowedUids) ? parsed.allowedUids.slice(0, 100) : [],
            excludedUids: Array.isArray(parsed.excludedUids) ? parsed.excludedUids.slice(0, 100) : [],
          };
        }
      }
    } catch {
      // ignore storage errors
    }
    setDefaultPrivacy(loaded);
    setComposePrivacy(loaded);

    const unsubContacts = onSnapshot(
      collection(db, 'users', uid, 'chats'),
      (snap) => {
        const seen = new Map<string, StoryAudienceContact>();
        snap.docs.forEach((d) => {
          const meta = d.data() as UserChatMeta;
          if (meta.peerUid && meta.peerUid !== uid) {
            seen.set(meta.peerUid, {
              uid: meta.peerUid,
              username: meta.peerUsername,
              displayName: meta.peerDisplayName,
              photoURL: meta.peerPhotoURL,
            });
          }
        });
        setContacts(Array.from(seen.values()));
      },
      () => {},
    );
    return unsubContacts;
  }, [uid, profile?.privacySettings?.storyAudience, profile?.privacySettings?.storyAllowedUids, profile?.privacySettings?.storyExcludedUids]);

  // Listen to my own story_mention notifications so cards can privately show "@ You" without exposing who else was mentioned
  useEffect(() => {
    if (!uid) return;
    const mentionNotifQ = query(
      collection(db, 'users', uid, 'notifications'),
      where('eventType', '==', 'story_mention'),
      limit(100),
    );
    return onSnapshot(
      mentionNotifQ,
      (snap) => {
        const ids = new Set<string>();
        snap.docs.forEach((d) => {
          const targetId = (d.data() as { targetId?: unknown }).targetId;
          if (typeof targetId === 'string' && targetId.trim()) {
            ids.add(targetId.trim());
          }
        });
        setMyMentionedStoryIds(ids);
      },
      () => {},
    );
  }, [uid]);

  // Subscribe to visible stories (public everyone + shared with me + user's own stories).
  // Omit composite orderBy so queries never fail silently if a manual Firestore index is missing; sort client-side instead.
  useEffect(() => {
    if (!uid) return;
    const publicQ = query(
      collection(db, 'stories'),
      where('audience', '==', 'everyone'),
      limit(50),
    );
    const sharedQ = query(
      collection(db, 'stories'),
      where('allowedUids', 'array-contains', uid),
      limit(40),
    );
    const mineQ = query(
      collection(db, 'stories'),
      where('authorUid', '==', uid),
      limit(30),
    );

    let pubDocs: Story[] = [];
    let sharedDocs: Story[] = [];
    let myDocs: Story[] = [];
    const merge = () => {
      const now = Date.now();
      const map = new Map<string, Story>();
      [...pubDocs, ...sharedDocs, ...myDocs].forEach((s) => {
        const expMs = toMillisSafe(s.expiresAt) || now + 60_000;
        if (expMs <= now) return;
        // Defense-in-depth: never render updates where current user is explicitly excluded
        if (s.authorUid !== uid && Array.isArray(s.excludedUids) && s.excludedUids.includes(uid)) {
          return;
        }
        map.set(s.storyId, s);
      });
      const sorted = Array.from(map.values()).sort(
        (a, b) => (toMillisSafe(b.createdAt) || now + 1000) - (toMillisSafe(a.createdAt) || now + 1000),
      );
      setServerStories(sorted);
      setLoading(false);
    };

    const unsubPub = onSnapshot(
      publicQ,
      (snap) => {
        pubDocs = snap.docs.map((d) => d.data() as Story);
        merge();
      },
      (err) => {
        setLoading(false);
        handleFirestoreError(err, OperationType.LIST, 'stories');
      },
    );
    const unsubShared = onSnapshot(
      sharedQ,
      (snap) => {
        sharedDocs = snap.docs.map((d) => d.data() as Story);
        merge();
      },
      () => {
        merge();
      },
    );
    const unsubMine = onSnapshot(
      mineQ,
      (snap) => {
        myDocs = snap.docs.map((d) => d.data() as Story);
        if (myDocs.length > 0) {
          const syncedIds = new Set(myDocs.map((s) => s.storyId));
          setOptimisticStories((prev) => {
            const remaining = prev.filter((p) => !syncedIds.has(p.storyId));
            return remaining.length === prev.length ? prev : remaining;
          });
        }
        merge();
      },
      () => {
        merge();
      },
    );
    return () => {
      unsubPub();
      unsubShared();
      unsubMine();
    };
  }, [uid]);

  const stories = useMemo(() => {
    if (optimisticStories.length === 0) return serverStories;
    const now = Date.now();
    const map = new Map<string, Story>();
    serverStories.forEach((s) => map.set(s.storyId, s));
    optimisticStories.forEach((s) => {
      if (!map.has(s.storyId)) map.set(s.storyId, s);
    });
    return Array.from(map.values()).sort(
      (a, b) => (toMillisSafe(b.createdAt) || now + 1000) - (toMillisSafe(a.createdAt) || now + 1000),
    );
  }, [serverStories, optimisticStories]);

  useEffect(() => {
    if (!paramStoryId || stories.length === 0) return;
    const match = stories.find((s) => s.storyId === paramStoryId);
    if (match) setActiveStory(match);
  }, [paramStoryId, stories]);

  const contactUidSet = useMemo(() => {
    const set = new Set<string>();
    contacts.forEach((c) => {
      if (c.uid && c.uid !== uid) set.add(c.uid);
    });
    Object.keys(aliases).forEach((peerId) => {
      if (peerId && peerId !== uid) set.add(peerId);
    });
    return set;
  }, [contacts, aliases, uid]);

  const groupStoriesByAuthor = useCallback((list: Story[]) => {
    const byAuthor = new Map<string, Story[]>();
    for (const s of list) {
      const existing = byAuthor.get(s.authorUid);
      if (existing) {
        existing.push(s);
      } else {
        byAuthor.set(s.authorUid, [s]);
      }
    }
    const groups = Array.from(byAuthor.entries()).map(([authorUid, items]) => {
      // Chronological oldest -> newest inside viewer for natural story playback
      const sortedItems = [...items].sort(
        (a, b) => toMillisSafe(a.createdAt) - toMillisSafe(b.createdAt),
      );
      const latest = sortedItems[sortedItems.length - 1];
      return { authorUid, items: sortedItems, latest };
    });
    // Sort author groups by their latest update (newest first)
    return groups.sort(
      (a, b) => (toMillisSafe(b.latest.createdAt) || Date.now()) - (toMillisSafe(a.latest.createdAt) || Date.now()),
    );
  }, []);

  const allOtherStories = useMemo(
    () => stories.filter((s) => s.authorUid !== uid),
    [stories, uid],
  );
  const contactsCount = useMemo(
    () => new Set(allOtherStories.filter((s) => contactUidSet.has(s.authorUid)).map((s) => s.authorUid)).size,
    [allOtherStories, contactUidSet],
  );
  const othersCount = useMemo(
    () => new Set(allOtherStories.filter((s) => !contactUidSet.has(s.authorUid)).map((s) => s.authorUid)).size,
    [allOtherStories, contactUidSet],
  );

  const activeStoryList = useMemo(() => {
    return stories.filter((s) => {
      if (feedFilter === 'all') return true;
      if (feedFilter === 'contacts') return s.authorUid !== uid && contactUidSet.has(s.authorUid);
      if (feedFilter === 'others') return s.authorUid !== uid && !contactUidSet.has(s.authorUid);
      return s.storyType === feedFilter;
    });
  }, [stories, feedFilter, uid, contactUidSet]);

  const groupedActiveStories = useMemo(
    () => groupStoriesByAuthor(activeStoryList),
    [activeStoryList, groupStoriesByAuthor],
  );

  const ringStoryGroups = useMemo(() => {
    return groupedActiveStories.slice(0, 16);
  }, [groupedActiveStories]);

  const viewerGroups = useMemo(() => {
    return activeStory && activeStoryList.some((s) => s.storyId === activeStory.storyId)
      ? groupedActiveStories
      : groupStoriesByAuthor(stories);
  }, [activeStory, activeStoryList, groupedActiveStories, groupStoriesByAuthor, stories]);

  // Keep viewer sequence grouped by author so Next/Prev steps through ALL of a person's updates together
  const viewerList = useMemo(() => {
    return viewerGroups.flatMap((g) => g.items);
  }, [viewerGroups]);

  const currentAuthorGroupIndex = useMemo(() => {
    if (!activeStory) return -1;
    return viewerGroups.findIndex((g) => g.authorUid === activeStory.authorUid);
  }, [activeStory, viewerGroups]);

  const currentAuthorItems = useMemo(() => {
    if (currentAuthorGroupIndex < 0) return activeStory ? [activeStory] : [];
    return viewerGroups[currentAuthorGroupIndex]?.items ?? (activeStory ? [activeStory] : []);
  }, [activeStory, currentAuthorGroupIndex, viewerGroups]);

  const currentAuthorItemIndex = useMemo(() => {
    if (!activeStory) return -1;
    return currentAuthorItems.findIndex((s) => s.storyId === activeStory.storyId);
  }, [activeStory, currentAuthorItems]);

  const activeIndex = useMemo(() => {
    if (!activeStory) return -1;
    return viewerList.findIndex((s) => s.storyId === activeStory.storyId);
  }, [activeStory, viewerList]);

  const getGroupStartStory = useCallback(
    (group: { authorUid: string; items: Story[]; latest: Story }, isMine: boolean): Story => {
      if (isMine) return group.items[0] || group.latest;
      return group.items.find((it) => !viewedStoryIds.has(it.storyId)) || group.items[0] || group.latest;
    },
    [viewedStoryIds],
  );

  const jumpToStory = useCallback((story: Story | null) => {
    elapsedMsRef.current = 0;
    setProgress(0);
    setActiveStory(story);
  }, []);

  const goPrevStory = useCallback(() => {
    if (activeIndex > 0) {
      jumpToStory(viewerList[activeIndex - 1]);
    } else if (activeStory) {
      // Restart current update when tapping back on the very first clip
      elapsedMsRef.current = 0;
      setProgress(0);
      if (viewerVideoRef.current) {
        viewerVideoRef.current.currentTime = 0;
        if (!isPaused) void viewerVideoRef.current.play().catch(() => {});
      }
    }
  }, [activeIndex, activeStory, isPaused, jumpToStory, viewerList]);

  const goNextStory = useCallback(() => {
    if (activeIndex >= 0 && activeIndex < viewerList.length - 1) {
      jumpToStory(viewerList[activeIndex + 1]);
    } else {
      jumpToStory(null);
    }
  }, [activeIndex, jumpToStory, viewerList]);

  const autoAdvanceStory = useCallback(
    (storyId: string) => {
      if (advancedStoryIdRef.current === storyId) return;
      advancedStoryIdRef.current = storyId;
      goNextStory();
    },
    [goNextStory],
  );

  const goPrevAuthor = useCallback(() => {
    if (currentAuthorGroupIndex > 0) {
      const prevGroup = viewerGroups[currentAuthorGroupIndex - 1];
      jumpToStory(getGroupStartStory(prevGroup, prevGroup.authorUid === uid));
    } else {
      goPrevStory();
    }
  }, [currentAuthorGroupIndex, getGroupStartStory, goPrevStory, jumpToStory, uid, viewerGroups]);

  const goNextAuthor = useCallback(() => {
    if (currentAuthorGroupIndex >= 0 && currentAuthorGroupIndex < viewerGroups.length - 1) {
      const nextGroup = viewerGroups[currentAuthorGroupIndex + 1];
      jumpToStory(getGroupStartStory(nextGroup, nextGroup.authorUid === uid));
    } else {
      jumpToStory(null);
    }
  }, [currentAuthorGroupIndex, getGroupStartStory, jumpToStory, uid, viewerGroups]);

  // Keyboard navigation in viewer
  useEffect(() => {
    if (!activeStory) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'Escape') setActiveStory(null);
      else if (e.key === 'ArrowRight') goNextStory();
      else if (e.key === 'ArrowLeft') goPrevStory();
      else if (e.key === ' ') {
        e.preventDefault();
        setIsPaused((p) => !p);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeStory, goNextStory, goPrevStory]);

  // Viewer lifecycle: record views, load author drawer, play music & drive progress bar
  useEffect(() => {
    stopViewerMusic();
    if (!activeStory || !uid || !profile) return;
    advancedStoryIdRef.current = null;
    setProgress(0);
    elapsedMsRef.current = 0;
    setIsPaused(false);
    markStoryViewed(activeStory.storyId);
    // Lightly prefetch the next image update for smoother sequential transitions
    const nextItem = activeIndex >= 0 && activeIndex < viewerList.length - 1 ? viewerList[activeIndex + 1] : null;
    if (nextItem?.storyType === 'image' && nextItem.imageDataUrl) {
      const pre = new Image();
      pre.src = nextItem.imageDataUrl;
    }
    setViewerVideoError(false);
    setViewerSignedVideoUrl(null);
    setViewerSignedTried(false);
    setViewerVideoErrorReason(null);
    setViewerImageError(false);
    setViewerVideoLoading(activeStory.storyType === 'video' && Boolean(activeStory.videoUrl));
    setViewerAutoplayBlocked(false);
    setViewerRetryKey(0);
    setShowAuthorDrawer(false);
    setReactionToast(null);
    setViews([]);
    setReplies([]);
    setActiveStoryIsMentionedMe(false);

    if (activeStory.authorUid !== uid) {
      void setDoc(doc(db, 'stories', activeStory.storyId, 'views', uid), {
        viewerUid: uid,
        viewerUsername: profile.username,
        viewerDisplayName: profile.displayName,
        viewedAt: serverTimestamp(),
      }).catch(() => {});
      // Confirm mention privately via single-doc read allowed only for recipientUid == auth.uid
      const viewedStoryId = activeStory.storyId;
      void getDoc(doc(db, 'stories', viewedStoryId, 'mentions', uid))
        .then((snap) => {
          if (snap.exists()) {
            setActiveStoryIsMentionedMe(true);
            setMyMentionedStoryIds((prev) => {
              if (prev.has(viewedStoryId)) return prev;
              const next = new Set(prev);
              next.add(viewedStoryId);
              return next;
            });
          } else {
            setActiveStoryIsMentionedMe(false);
          }
        })
        .catch(() => {
          setActiveStoryIsMentionedMe(false);
        });
    } else {
      const ownStoryId = activeStory.storyId;
      void getDocs(query(collection(db, 'stories', ownStoryId, 'views'), limit(50))).then((snap) => {
        setViews(snap.docs.map((d) => d.data() as StoryView));
      });
      void getDocs(query(collection(db, 'stories', ownStoryId, 'replies'), limit(50))).then((snap) => {
        setReplies(snap.docs.map((d) => d.data() as StoryReply));
      });
      void getDocs(collection(db, 'stories', ownStoryId, 'mentions'))
        .then((snap) => {
          const uids: string[] = [];
          const usernames: string[] = [];
          snap.docs.forEach((d) => {
            const m = d.data() as StoryMentionDoc;
            if (m.recipientUid && /^[a-zA-Z0-9_]{3,24}$/.test(m.mentionedUsername || '')) {
              uids.push(m.recipientUid);
              usernames.push(m.mentionedUsername);
            }
          });
          setAuthorMentionsByStoryId((prev) => ({
            ...prev,
            [ownStoryId]: { uids, usernames },
          }));
        })
        .catch(() => {});
    }

    if (activeStory.audioUrl && isPresetAudioUrl(activeStory.audioUrl)) {
      viewerPresetRef.current = startPresetTrack(activeStory.audioUrl, isMuted);
    }

    return () => {
      stopViewerMusic();
    };
    // Intentionally exclude isMuted from resetting playback position
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeStory?.storyId, uid]);

  // Sync mute & pause state with viewer video + music audio elements
  useEffect(() => {
    if (!activeStory) return;
    if (viewerPresetRef.current) {
      viewerPresetRef.current.setMuted(isMuted || isPaused);
    }
    if (viewerAudioRef.current) {
      viewerAudioRef.current.muted = isMuted;
      if (isPaused) {
        viewerAudioRef.current.pause();
      } else {
        void viewerAudioRef.current.play().catch(() => {});
      }
    }
    const vid = viewerVideoRef.current;
    if (vid) {
      vid.defaultMuted = isMuted;
      vid.muted = isMuted;
      vid.volume = 1;
      if (isPaused) {
        vid.pause();
      } else {
        void vid
          .play()
          .then(() => {
            setViewerAutoplayBlocked(false);
            setViewerVideoLoading(false);
            if (!vid.muted) setViewerAutoMuted(false);
          })
          .catch(() => {
            if (!vid.muted) {
              vid.defaultMuted = true;
              vid.muted = true;
              setIsMuted(true);
              setViewerAutoMuted(true);
              void vid
                .play()
                .then(() => {
                  setViewerAutoplayBlocked(false);
                  setViewerVideoLoading(false);
                })
                .catch(() => setViewerAutoplayBlocked(true));
            } else {
              setViewerAutoplayBlocked(true);
            }
          });
      }
    }
  }, [isMuted, isPaused, activeStory]);

  // Progress timer for text & image stories (respects pause & custom durationSec)
  useEffect(() => {
    if (!activeStory || activeStory.storyType === 'video' || isPaused) return;
    const totalMs = Math.max(3, Math.min(120, activeStory.durationSec || 7)) * 1000;
    let lastTick = Date.now();
    const timer = window.setInterval(() => {
      const now = Date.now();
      elapsedMsRef.current += now - lastTick;
      lastTick = now;
      const pct = Math.min(100, (elapsedMsRef.current / totalMs) * 100);
      setProgress(pct);
      if (pct >= 100) {
        clearInterval(timer);
        autoAdvanceStory(activeStory.storyId);
      }
    }, 80);
    return () => clearInterval(timer);
  }, [activeStory, isPaused, autoAdvanceStory]);

  const clearVideoSelection = () => {
    if (activeObjectUrlRef.current && activeObjectUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoPreviewFallbackStage(0);
    setVideoPreviewError(false);
    setVideoTranscoding(false);
    setPreviewPaused(false);
    setPreviewMuted(false);
    setPreviewAutoMuted(false);
    setVideoDurationSec(0);
  };

  const buildAudienceFields = useCallback(
    async (selection: StoryPrivacySelection): Promise<{
      audience: StoryAudience;
      allowedUids?: string[];
      excludedUids?: string[];
    }> => {
      if (selection.audience === 'private' || selection.audience === 'everyone') {
        return { audience: selection.audience };
      }
      if (selection.audience === 'only') {
        const allowed = Array.from(
          new Set(selection.allowedUids.filter((id) => id && id !== uid)),
        ).slice(0, 100);
        if (allowed.length === 0) {
          throw new Error('Select at least 1 person for "Only share with…" or choose "Only me".');
        }
        return { audience: 'only', allowedUids: allowed };
      }
      // audience === 'except': build explicit allowedUids excluding blocked/hidden users so Firestore rules enforce privacy server-side
      const excluded = Array.from(
        new Set(selection.excludedUids.filter((id) => id && id !== uid)),
      ).slice(0, 100);
      const excludedSet = new Set(excluded);
      const allowedSet = new Set<string>();
      for (const c of contacts) {
        if (c.uid && c.uid !== uid && !excludedSet.has(c.uid) && allowedSet.size < 100) {
          allowedSet.add(c.uid);
        }
      }
      try {
        const snap = await getDocs(
          query(collection(db, 'usernames'), where('searchable', '==', true), limit(100)),
        );
        snap.docs.forEach((d) => {
          const otherUid = (d.data() as { uid?: string }).uid;
          if (otherUid && otherUid !== uid && !excludedSet.has(otherUid) && allowedSet.size < 100) {
            allowedSet.add(otherUid);
          }
        });
      } catch {
        // Keep contacts list if public username lookup is unavailable
      }
      return {
        audience: 'except',
        allowedUids: Array.from(allowedSet).slice(0, 100),
        excludedUids: excluded,
      };
    },
    [contacts, uid],
  );

  const handleSavePrivacyModal = async (next: StoryPrivacySelection) => {
    if (!privacyModalTarget || !uid) return;
    if (privacyModalTarget.mode === 'compose') {
      setComposePrivacy(next);
      return;
    }
    if (privacyModalTarget.mode === 'default') {
      setDefaultPrivacy(next);
      setComposePrivacy(next);
      try {
        localStorage.setItem(`${STORY_PRIVACY_STORAGE_PREFIX}${uid}`, JSON.stringify(next));
      } catch {
        // ignore storage errors
      }
      await updateDoc(doc(db, 'users', uid), {
        privacySettings: {
          ...(profile?.privacySettings || {
            onlineVisibility: 'contacts',
            lastSeenVisibility: 'nobody',
            photoVisibility: 'contacts',
            bioVisibility: 'everyone',
            phoneVisibility: 'nobody',
          }),
          storyAudience: next.audience,
          storyAllowedUids: next.allowedUids,
          storyExcludedUids: next.excludedUids,
        },
        updatedAt: serverTimestamp(),
      });
      return;
    }
    // Editing privacy on an existing published story
    const fields = await buildAudienceFields(next);
    const updatePayload: Record<string, unknown> = {
      audience: fields.audience,
      allowedUids: fields.allowedUids ?? [],
      excludedUids: fields.excludedUids ?? [],
    };
    await updateDoc(doc(db, 'stories', privacyModalTarget.story.storyId), updatePayload);
    setActiveStory((cur) =>
      cur && cur.storyId === privacyModalTarget.story.storyId
        ? {
            ...cur,
            audience: fields.audience,
            allowedUids: fields.allowedUids ?? [],
            excludedUids: fields.excludedUids ?? [],
          }
        : cur,
    );
  };

  const sanitizeMentionSelection = useCallback(
    (raw: StoryMentionSelection): StoryMentionSelection => {
      const seen = new Set<string>();
      const uids: string[] = [];
      const usernames: string[] = [];
      raw.uids.forEach((targetUid, idx) => {
        const username = (raw.usernames[idx] || '').trim();
        if (
          targetUid &&
          targetUid !== uid &&
          !seen.has(targetUid) &&
          /^[a-zA-Z0-9_]{3,24}$/.test(username) &&
          uids.length < MAX_STORY_MENTIONS
        ) {
          seen.add(targetUid);
          uids.push(targetUid);
          usernames.push(username);
        }
      });
      return { uids, usernames };
    },
    [uid],
  );

  const mergeMentionsIntoPrivacy = useCallback(
    (selection: StoryPrivacySelection, mentionUids: string[]): StoryPrivacySelection => {
      if (mentionUids.length === 0) return selection;
      if (selection.audience === 'only') {
        return {
          ...selection,
          allowedUids: Array.from(new Set([...selection.allowedUids, ...mentionUids])).slice(0, 100),
        };
      }
      if (selection.audience === 'except') {
        const mentionSet = new Set(mentionUids);
        return {
          ...selection,
          excludedUids: selection.excludedUids.filter((id) => !mentionSet.has(id)),
          allowedUids: Array.from(new Set([...selection.allowedUids, ...mentionUids])).slice(0, 100),
        };
      }
      return selection;
    },
    [],
  );

  const saveMentionsSubcollection = useCallback(
    async (
      storyId: string,
      prevSelection: StoryMentionSelection,
      nextSelection: StoryMentionSelection,
    ) => {
      if (!uid || !profile) return;
      const batch = writeBatch(db);
      const nextUidSet = new Set(nextSelection.uids);
      const prevUidSet = new Set(prevSelection.uids);

      prevSelection.uids.forEach((oldUid) => {
        if (oldUid && !nextUidSet.has(oldUid)) {
          batch.delete(doc(db, 'stories', storyId, 'mentions', oldUid));
        }
      });

      nextSelection.uids.forEach((recipientUid, idx) => {
        if (!prevUidSet.has(recipientUid)) {
          batch.set(doc(db, 'stories', storyId, 'mentions', recipientUid), {
            storyId,
            authorUid: uid,
            authorUsername: profile.username,
            recipientUid,
            mentionedUsername: nextSelection.usernames[idx],
            createdAt: serverTimestamp(),
          });
        }
      });

      await batch.commit();
    },
    [uid, profile],
  );

  const dispatchMentionNotifications = useCallback(
    async (
      storyId: string,
      recipientUids: string[],
      mentionBackFromUid?: string | null,
      isReshare = false,
    ) => {
      if (!uid || !profile || !user || recipientUids.length === 0) return;
      await Promise.all(
        recipientUids.map((recipientUid) => {
          const isMentionBack = Boolean(mentionBackFromUid && recipientUid === mentionBackFromUid);
          const title = isMentionBack
            ? isReshare
              ? `${profile.displayName} added your update`
              : `${profile.displayName} mentioned you back`
            : `${profile.displayName} mentioned you`;
          const body = isMentionBack
            ? isReshare
              ? `@${profile.username} added your update to theirs and mentioned you back.`
              : `@${profile.username} mentioned you back in their update.`
            : `@${profile.username} mentioned you in an update.`;
          void triggerWebPushNotification(user, {
            recipientUids: [recipientUid],
            title,
            body,
            url: `/app/updates/${storyId}`,
            tag: `mention_${storyId}`,
            kind: 'message',
          });
          return dispatchNotification({
            recipientUid,
            actorUid: uid,
            actorUsername: profile.username,
            type: 'story',
            eventType: 'story_mention',
            title,
            body,
            targetType: 'story',
            targetId: storyId,
            link: `/app/updates/${storyId}`,
            eventId: `story_mention_${storyId}_${recipientUid}`,
          }).catch(() => {});
        }),
      );
    },
    [uid, profile, user],
  );

  const openMentionsForStory = useCallback(
    async (story: Story) => {
      if (!uid || story.authorUid !== uid) return;
      // Load the latest private mention docs for this story so the modal is always accurate
      try {
        const snap = await getDocs(collection(db, 'stories', story.storyId, 'mentions'));
        const uids: string[] = [];
        const usernames: string[] = [];
        snap.docs.forEach((d) => {
          const m = d.data() as StoryMentionDoc;
          if (m.recipientUid && /^[a-zA-Z0-9_]{3,24}$/.test(m.mentionedUsername || '')) {
            uids.push(m.recipientUid);
            usernames.push(m.mentionedUsername);
          }
        });
        setAuthorMentionsByStoryId((prev) => ({
          ...prev,
          [story.storyId]: { uids, usernames },
        }));
      } catch {
        // Keep cached selection if offline
      }
      setMentionModalTarget({ mode: 'story', story });
    },
    [uid],
  );

  const handleSaveMentionModal = async (next: StoryMentionSelection) => {
    if (!mentionModalTarget || !uid || !profile) return;
    const cleanNext = sanitizeMentionSelection(next);
    if (mentionModalTarget.mode === 'compose') {
      setComposeMentions(cleanNext);
      return;
    }

    const story = mentionModalTarget.story;
    const cachedPrev = authorMentionsByStoryId[story.storyId];
    const prevSelection: StoryMentionSelection = cachedPrev ?? {
      uids: story.mentionedUids || [],
      usernames: story.mentionedUsernames || [],
    };
    const prevSet = new Set(prevSelection.uids);
    const newlyAddedUids = cleanNext.uids.filter((id) => !prevSet.has(id));

    await saveMentionsSubcollection(story.storyId, prevSelection, cleanNext);

    // Ensure newly mentioned people can actually view restricted updates (never write mention lists to public story doc)
    if (cleanNext.uids.length > 0 && (story.audience === 'only' || story.audience === 'except')) {
      const nextAllowed = Array.from(new Set([...(story.allowedUids || []), ...cleanNext.uids])).slice(0, 100);
      const nextExcluded =
        story.audience === 'except'
          ? (story.excludedUids || []).filter((id) => !cleanNext.uids.includes(id))
          : story.excludedUids || [];
      await updateDoc(doc(db, 'stories', story.storyId), {
        allowedUids: nextAllowed,
        excludedUids: nextExcluded,
      });
      setActiveStory((cur) =>
        cur && cur.storyId === story.storyId
          ? { ...cur, allowedUids: nextAllowed, excludedUids: nextExcluded }
          : cur,
      );
    }

    setAuthorMentionsByStoryId((prev) => ({
      ...prev,
      [story.storyId]: cleanNext,
    }));

    if (story.audience !== 'private' && newlyAddedUids.length > 0) {
      void dispatchMentionNotifications(story.storyId, newlyAddedUids);
    }

    setReactionToast(
      cleanNext.uids.length > 0
        ? `Mentioned ${cleanNext.uids.length} (private)`
        : 'Mentions cleared',
    );
    window.setTimeout(() => setReactionToast(null), 2000);
  };

  const resetCreateForm = () => {
    setCreateStep('choose');
    setStoryType('text');
    setText('');
    setImageDataUrl(null);
    clearVideoSelection();
    setComposePrivacy(defaultPrivacy);
    setComposeMentions(EMPTY_MENTIONS);
    setMentionBackContext(null);
    setReshareSource(null);
    setComposerToast(null);
    setUploadPct(0);
    setUploadStatusLabel('');
    setCreateError(null);
    if (mediaInputRef.current) mediaInputRef.current.value = '';
  };

  const openCreateChooser = () => {
    resetCreateForm();
    setCreateStep('choose');
    setShowCreate(true);
  };

  const handleStartMentionBack = (story: Story) => {
    if (!uid || story.authorUid === uid) return;
    const directVideoUrl = viewerSignedVideoUrl || story.videoUrl || null;
    setActiveStory(null);
    resetCreateForm();
    if (/^[a-zA-Z0-9_]{3,24}$/.test(story.authorUsername)) {
      setComposeMentions({
        uids: [story.authorUid],
        usernames: [story.authorUsername],
      });
      setMentionBackContext({
        authorUid: story.authorUid,
        authorUsername: story.authorUsername,
        authorDisplayName: story.authorDisplayName,
      });
    }
    // Instagram-style "Add this to your update": load the original video/photo/text straight into the composer with zero re-upload
    setReshareSource(story);
    setStoryType(story.storyType);
    if (story.storyType === 'image' && story.imageDataUrl) {
      setImageDataUrl(story.imageDataUrl);
    } else if (story.storyType === 'video' && directVideoUrl) {
      setVideoPreviewUrl(directVideoUrl);
      setVideoDurationSec(story.durationSec || 0);
      setVideoPreviewError(false);
      setVideoTranscoding(false);
      setPreviewMuted(false);
      setPreviewAutoMuted(false);
      setPreviewPaused(false);
    }
    setText('');
    setCreateStep('compose');
    setShowCreate(true);
  };

  // Live Instagram-style @mention autocomplete while typing in composer
  const inlineMentionMatch = useMemo(() => {
    if (!showCreate || createStep !== 'compose') return null;
    const match = text.match(/(?:^|\s)@([a-zA-Z0-9_]{0,24})$/);
    if (!match) return null;
    return match[1].toLowerCase();
  }, [showCreate, createStep, text]);

  const inlineMentionSuggestions = useMemo(() => {
    if (inlineMentionMatch === null) return [];
    const selectedSet = new Set(composeMentions.uids);
    return contacts
      .filter((c) => {
        if (!c.uid || c.uid === uid || selectedSet.has(c.uid)) return false;
        if (!/^[a-zA-Z0-9_]{3,24}$/.test(c.username)) return false;
        if (!inlineMentionMatch) return true;
        const resolved = resolveName(c.uid, c.displayName).toLowerCase();
        return (
          c.username.toLowerCase().includes(inlineMentionMatch) ||
          resolved.includes(inlineMentionMatch)
        );
      })
      .slice(0, 5);
  }, [inlineMentionMatch, contacts, uid, composeMentions.uids, resolveName]);

  const handlePickInlineMention = (person: StoryAudienceContact) => {
    if (composeMentions.uids.length >= MAX_STORY_MENTIONS) {
      setComposerToast(`Max ${MAX_STORY_MENTIONS} mentions per update`);
      window.setTimeout(() => setComposerToast(null), 2000);
      return;
    }
    if (!composeMentions.uids.includes(person.uid)) {
      setComposeMentions((prev) => ({
        uids: [...prev.uids, person.uid],
        usernames: [...prev.usernames, person.username],
      }));
    }
    // Strip the typed @token from public caption so other viewers never see who was tagged
    setText((prev) => prev.replace(/(^|\s)@[a-zA-Z0-9_]{0,24}$/, '$1').replace(/\s{2,}/g, ' '));
    setComposerToast(`Tagged @${person.username} privately`);
    window.setTimeout(() => setComposerToast(null), 1800);
  };

  const handleImagePick = async (file: File | undefined) => {
    if (!file) return;
    setCreateError(null);
    try {
      let dataUrl = await compressImageToDataUrl(file, 960, 0.72, 320000);
      if (dataUrl.length > 435000) {
        dataUrl = await compressImageToDataUrl(file, 680, 0.56, 260000);
      }
      if (dataUrl.length > 445000) {
        dataUrl = await compressImageToDataUrl(file, 520, 0.45, 220000);
      }
      if (dataUrl.length > 445000) {
        throw new Error('This photo is still too large after compression. Please pick a smaller photo.');
      }
      clearVideoSelection();
      setReshareSource(null);
      setStoryType('image');
      setImageDataUrl(dataUrl);
      setCreateStep('compose');
      setShowCreate(true);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to process photo.');
      setCreateStep('compose');
      setShowCreate(true);
    }
  };

  const handleVideoPick = async (file: File | undefined) => {
    if (!file) return;
    setCreateError(null);
    setVideoPreviewError(false);
    setVideoPreviewFallbackStage(0);
    setPreviewPaused(false);
    setPreviewMuted(false);
    setPreviewAutoMuted(false);
    setVideoDurationSec(0);
    const check = validateStoryVideoFile(file);
    if (!check.valid) {
      setCreateError(check.error || 'Unsupported video file.');
      setCreateStep('compose');
      setShowCreate(true);
      return;
    }
    const magic = await verifyFileMagicBytes(file, 'video');
    if (!magic.valid) {
      setCreateError(magic.error || 'Video failed security check.');
      setCreateStep('compose');
      setShowCreate(true);
      return;
    }
    if (activeObjectUrlRef.current && activeObjectUrlRef.current.startsWith('blob:')) {
      URL.revokeObjectURL(activeObjectUrlRef.current);
      activeObjectUrlRef.current = null;
    }
    setVideoTranscoding(false);
    // Use the original File handle directly so Android gallery clips stream cleanly
    const directUrl = URL.createObjectURL(file);
    activeObjectUrlRef.current = directUrl;

    setImageDataUrl(null);
    setReshareSource(null);
    setStoryType('video');
    setVideoFile(file);
    setVideoPreviewUrl(directUrl);
    setCreateStep('compose');
    setShowCreate(true);
  };

  const handlePreviewVideoError = () => {
    if (!videoFile || videoTranscoding) return;
    const sourceFile = videoFile;

    // Stage 0 -> Stage 1: copy bytes into a fresh ArrayBuffer-backed Blob with normalized MIME
    // (fixes Android Chrome gallery content:// URI and missing MIME preview errors immediately)
    if (videoPreviewFallbackStage === 0) {
      setVideoPreviewFallbackStage(1);
      setVideoPreviewError(false);
      setCreateError(null);
      void sourceFile
        .arrayBuffer()
        .then((buf) => {
          const freshBlob = new Blob([buf], { type: normalizeStoryVideoMime(sourceFile) });
          const freshUrl = URL.createObjectURL(freshBlob);
          if (activeObjectUrlRef.current && activeObjectUrlRef.current.startsWith('blob:')) {
            URL.revokeObjectURL(activeObjectUrlRef.current);
          }
          activeObjectUrlRef.current = freshUrl;
          setVideoPreviewUrl(freshUrl);
          setPreviewPaused(false);
        })
        .catch(() => {
          setVideoPreviewFallbackStage(2);
          setVideoPreviewError(true);
        });
      return;
    }

    // Stage 1 -> Stage 2: automatically convert HEVC/H.265/MOV/MKV/3GP to H.264 MP4 on the server for instant autoplay
    if (videoPreviewFallbackStage === 1 && user) {
      setVideoPreviewFallbackStage(2);
      setVideoTranscoding(true);
      setVideoPreviewError(false);
      setCreateError(null);
      void requestServerVideoTranscode(sourceFile, 'preview', () => user.getIdToken())
        .then((converted) => {
          setVideoTranscoding(false);
          if (converted) {
            if (activeObjectUrlRef.current && activeObjectUrlRef.current.startsWith('blob:')) {
              URL.revokeObjectURL(activeObjectUrlRef.current);
            }
            const nextUrl = URL.createObjectURL(converted.file);
            activeObjectUrlRef.current = nextUrl;
            setVideoFile(converted.file);
            setVideoPreviewUrl(nextUrl);
            if (converted.durationSec > 0) setVideoDurationSec(converted.durationSec);
            setVideoPreviewError(false);
            setPreviewPaused(false);
            return;
          }
          // Server transcode unavailable -> try raw FileReader data URL fallback for clips <= 6 MB
          if (sourceFile.size <= 6 * 1024 * 1024) {
            setVideoPreviewFallbackStage(3);
            void readBlobAsDataUrl(sourceFile, normalizeStoryVideoMime(sourceFile))
              .then((dataUrl) => setVideoPreviewUrl(dataUrl))
              .catch(() => {
                setVideoPreviewFallbackStage(4);
                setVideoPreviewError(true);
              });
          } else {
            setVideoPreviewFallbackStage(4);
            setVideoPreviewError(true);
          }
        });
      return;
    }

    // Stage 2 -> Stage 3: fallback data URL retry if transcoded blob somehow triggers error
    if (videoPreviewFallbackStage === 2 && sourceFile.size <= 6 * 1024 * 1024) {
      setVideoPreviewFallbackStage(3);
      void readBlobAsDataUrl(sourceFile, normalizeStoryVideoMime(sourceFile))
        .then((dataUrl) => setVideoPreviewUrl(dataUrl))
        .catch(() => {
          setVideoPreviewFallbackStage(4);
          setVideoPreviewError(true);
        });
      return;
    }

    setVideoPreviewFallbackStage(4);
    setVideoPreviewError(true);
  };

  const togglePreviewPlayPause = () => {
    const vid = previewVideoRef.current;
    if (!vid) return;
    if (vid.paused) {
      void vid.play().then(() => setPreviewPaused(false)).catch(() => {});
    } else {
      vid.pause();
      setPreviewPaused(true);
    }
  };

  const handleUnifiedMediaPick = async (file: File | undefined) => {
    if (!file) return;
    const lowerMime = (file.type || '').toLowerCase();
    const isVideo =
      lowerMime.startsWith('video/') || /\.(mp4|webm|mov|m4v|3gp)$/i.test(file.name);
    if (isVideo) {
      await handleVideoPick(file);
    } else {
      await handleImagePick(file);
    }
    if (mediaInputRef.current) mediaInputRef.current.value = '';
  };

  /**
   * Uploads story video/media EXCLUSIVELY to Supabase Storage (`haxchat-media` bucket).
   * Firebase Storage is never used.
   */
  const uploadMediaToStorage = async (
    _storyId: string,
    file: File,
    contentType: string,
    onProgress?: (pct: number) => void,
  ): Promise<{ downloadUrl: string; storagePath: string }> => {
    if (!isSupabaseConfigured()) {
      throw Object.assign(new Error('Supabase Storage (haxchat-media) is not configured yet.'), {
        code: 'storage/bucket-not-found',
      });
    }
    const uploaded = await uploadMediaToSupabase({
      file,
      fileName: sanitizeFileName(file.name),
      contentType,
      folder: 'updates',
      onProgress: (pct) => {
        if (onProgress) onProgress(pct);
        else setUploadPct(pct);
      },
    });
    return {
      downloadUrl: uploaded.media_url,
      storagePath: uploaded.media_path,
    };
  };

  const updatePendingJob = (storyId: string, patch: Partial<PendingStoryUpload>) => {
    setPendingUploads((prev) =>
      prev.map((j) => (j.storyId === storyId ? { ...j, ...patch } : j)),
    );
  };

  const dismissPendingUpload = (storyId: string) => {
    setPendingUploads((prev) => {
      const target = prev.find((j) => j.storyId === storyId);
      if (target?.localPreviewUrl) {
        URL.revokeObjectURL(target.localPreviewUrl);
        pendingBlobUrlsRef.current.delete(target.localPreviewUrl);
      }
      return prev.filter((j) => j.storyId !== storyId);
    });
  };

  const runBackgroundUpload = async (job: PendingStoryUpload) => {
    if (!uid || !profile) return;
    const {
      storyId,
      storyType: jType,
      text: jText,
      imageDataUrl: jImage,
      videoFile: jVideo,
      videoDurationSec: jDuration,
      privacy: jPrivacy,
      mentions: jMentions,
      mentionBackFrom: jMentionBackFrom,
      reshareSource: jReshare,
    } = job;
    const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
    const bgPreset = STORY_BACKGROUNDS[0];

    const reportProgress = (pct: number, label?: string) => {
      updatePendingJob(storyId, {
        status: 'uploading',
        progress: Math.max(0, Math.min(100, Math.round(pct))),
        ...(label ? { statusLabel: label } : {}),
        errorMessage: undefined,
      });
    };

    try {
      const cleanMentions = sanitizeMentionSelection(jMentions);
      const effectivePrivacy = mergeMentionsIntoPrivacy(jPrivacy, cleanMentions.uids);
      const audienceFields = await buildAudienceFields(effectivePrivacy);
      const isDirectReshare = Boolean(jReshare && !jVideo && jReshare.storyType === jType);
      const effectiveDuration =
        jType === 'video' && (jDuration > 0 || jReshare?.durationSec)
          ? Math.max(3, Math.min(MAX_STORY_VIDEO_SECONDS, Math.round(jDuration || jReshare?.durationSec || 7)))
          : 7;

      const rawAuthorPhoto = typeof profile.photoURL === 'string' ? profile.photoURL : '';
      const safeAuthorPhoto =
        rawAuthorPhoto.length <= 120000 &&
        /^(https?:\/\/|data:image\/(jpeg|png|webp|gif);base64,)/i.test(rawAuthorPhoto)
          ? rawAuthorPhoto
          : '';

      const payload: Record<string, unknown> = {
        storyId,
        authorUid: uid,
        authorUsername: profile.username,
        authorDisplayName: profile.displayName,
        authorPhotoURL: safeAuthorPhoto,
        storyType: jType,
        text: jText.trim().slice(0, STORY_TEXT_MAX),
        backgroundColor: (isDirectReshare && jReshare?.backgroundColor) || bgPreset.solidColor,
        gradient: (isDirectReshare && jReshare?.gradient) || bgPreset.id,
        fontStyle: (isDirectReshare && jReshare?.fontStyle) || 'display',
        mediaFilter: (isDirectReshare && jReshare?.mediaFilter) || 'none',
        textPosition: jType === 'text' ? 'center' : 'bottom',
        durationSec: Math.max(3, Math.min(120, effectiveDuration)),
        audience: audienceFields.audience,
        expiresAt,
        createdAt: serverTimestamp(),
      };
      if (audienceFields.allowedUids) payload.allowedUids = audienceFields.allowedUids;
      if (audienceFields.excludedUids) payload.excludedUids = audienceFields.excludedUids;

      if (isDirectReshare && jReshare) {
        payload.resharedFromStoryId = jReshare.storyId;
        payload.resharedFromAuthorUid = jReshare.authorUid;
        if (/^[a-zA-Z0-9_]{3,24}$/.test(jReshare.authorUsername)) {
          payload.resharedFromAuthorUsername = jReshare.authorUsername;
        }
        payload.resharedFromAuthorDisplayName = (jReshare.authorDisplayName || jReshare.authorUsername).slice(0, 60);
        if (jType === 'text') {
          const origText = (jReshare.resharedText || jReshare.text || '').trim().slice(0, STORY_TEXT_MAX);
          if (origText) payload.resharedText = origText;
        }
        if (jReshare.audioUrl) payload.audioUrl = jReshare.audioUrl;
        if (jReshare.audioTitle) payload.audioTitle = jReshare.audioTitle;
        if (jReshare.audioArtist) payload.audioArtist = jReshare.audioArtist;
        if (typeof jReshare.audioStartSec === 'number') payload.audioStartSec = jReshare.audioStartSec;
      }

      if (jType === 'image' && jImage) {
        if (jImage.length > 445000) {
          throw new Error('This photo is too large to publish. Please pick a smaller photo.');
        }
        reportProgress(40, isDirectReshare ? 'Sharing photo…' : 'Publishing photo…');
        payload.imageDataUrl = jImage;
      }

      if (jType === 'video' && isDirectReshare && jReshare?.videoUrl) {
        reportProgress(70, 'Sharing video…');
        payload.videoUrl = jReshare.videoUrl;
        if (jReshare.mediaMimeType) payload.mediaMimeType = jReshare.mediaMimeType;
        if (jReshare.storagePath) payload.storagePath = jReshare.storagePath;
        if (jReshare.durationSec) {
          payload.durationSec = Math.max(3, Math.min(120, Math.round(jReshare.durationSec)));
        }
      }

      if (jType === 'video' && jVideo) {
        const supabaseReady = isSupabaseConfigured();
        const needsTrim = !supabaseReady && jDuration > MAX_STORY_VIDEO_SECONDS + 0.25;
        let fileToUpload: File = jVideo;
        let vMime: 'video/mp4' | 'video/webm' | 'video/quicktime' = normalizeStoryVideoMime(jVideo);

        if (supabaseReady && jDuration > MAX_STORY_VIDEO_SECONDS + 0.25) {
          payload.durationSec = MAX_STORY_VIDEO_SECONDS;
        }

        if (needsTrim) {
          reportProgress(5, 'Trimming to 30s…');
          const trimmed = await trimAndCompressVideo(jVideo, {
            maxDurationSec: MAX_STORY_VIDEO_SECONDS,
            maxDim: 720,
            fps: 24,
            includeAudio: true,
            onProgress: (pct) => reportProgress(pct, 'Trimming to 30s…'),
          });
          if (trimmed.ok) {
            vMime = trimmed.mimeType;
            fileToUpload = new File(
              [trimmed.blob],
              `${sanitizeFileName(jVideo.name).replace(/\.[^.]+$/, '')}_30s.${trimmed.mimeType === 'video/mp4' ? 'mp4' : 'webm'}`,
              { type: trimmed.mimeType },
            );
            payload.durationSec = trimmed.durationSec;
          } else {
            payload.durationSec = MAX_STORY_VIDEO_SECONDS;
          }
        }

        payload.mediaMimeType = vMime;
        let mediaSaved = false;
        let storageErrorNote = '';

        if (supabaseReady) {
          reportProgress(8, 'Uploading video…');
          try {
            const uploadedVideo = await uploadMediaToStorage(storyId, fileToUpload, vMime, (pct) =>
              reportProgress(pct, pct >= 96 ? 'Finishing upload…' : `Uploading video…`),
            );
            payload.videoUrl = uploadedVideo.downloadUrl;
            payload.storagePath = uploadedVideo.storagePath;
            mediaSaved = true;
            reportProgress(98, 'Publishing…');
          } catch (storageErr) {
            storageErrorNote =
              storageErr instanceof Error ? storageErr.message : 'Cloud storage upload failed.';
            // Always fall through to inline compression/transcode so short clips still publish cleanly
          }
        }

        if (!mediaSaved && fileToUpload.size <= MAX_INLINE_STORY_VIDEO_BYTES) {
          reportProgress(75, 'Preparing video…');
          const inlineUrl = await readBlobAsDataUrl(fileToUpload, vMime);
          if (inlineUrl.length <= MAX_INLINE_STORY_VIDEO_DATA_URL_CHARS) {
            payload.videoUrl = inlineUrl;
            mediaSaved = true;
            reportProgress(95, 'Publishing…');
          }
        }

        if (!mediaSaved && user) {
          reportProgress(35, 'Optimizing video with audio…');
          const serverInline = await requestServerVideoTranscode(fileToUpload, 'inline', () => user.getIdToken());
          if (serverInline && serverInline.file.size <= MAX_INLINE_STORY_VIDEO_BYTES) {
            const compressedDataUrl = await readBlobAsDataUrl(serverInline.file, 'video/mp4');
            if (compressedDataUrl.length <= MAX_INLINE_STORY_VIDEO_DATA_URL_CHARS) {
              payload.mediaMimeType = 'video/mp4';
              if (serverInline.durationSec > 0) payload.durationSec = serverInline.durationSec;
              payload.videoUrl = compressedDataUrl;
              mediaSaved = true;
              reportProgress(95, 'Publishing…');
            }
          }
        }

        if (!mediaSaved) {
          const passes = [
            { maxDim: 480, fps: 18, bitrateFactor: 0.68, includeAudio: true, label: 'Optimizing video…' },
            { maxDim: 360, fps: 14, bitrateFactor: 0.5, includeAudio: true, label: 'Compressing video…' },
            { maxDim: 280, fps: 12, bitrateFactor: 0.36, includeAudio: false, label: 'Compressing further…' },
          ];
          let lastReason: 'unsupported' | 'decode_error' | 'too_large' = 'too_large';
          for (const pass of passes) {
            reportProgress(12, needsTrim ? 'Trimming & optimizing…' : pass.label);
            const compressed = await trimAndCompressVideo(fileToUpload, {
              maxDurationSec: MAX_STORY_VIDEO_SECONDS,
              maxBytes: MAX_INLINE_STORY_VIDEO_BYTES,
              maxDim: pass.maxDim,
              fps: pass.fps,
              bitrateFactor: pass.bitrateFactor,
              includeAudio: pass.includeAudio,
              onProgress: (pct) => reportProgress(pct, pass.label),
            });
            if (compressed.ok) {
              const compressedDataUrl = await readBlobAsDataUrl(compressed.blob, compressed.mimeType);
              if (compressedDataUrl.length <= MAX_INLINE_STORY_VIDEO_DATA_URL_CHARS) {
                payload.mediaMimeType = compressed.mimeType;
                payload.durationSec = compressed.durationSec;
                payload.videoUrl = compressedDataUrl;
                mediaSaved = true;
                reportProgress(95, 'Publishing…');
                break;
              }
              lastReason = 'too_large';
            } else {
              lastReason = compressed.reason;
              if (compressed.reason === 'decode_error' || compressed.reason === 'unsupported') {
                break;
              }
            }
          }
          if (!mediaSaved) {
            const suffix = storageErrorNote ? ` (${storageErrorNote})` : '';
            if (lastReason === 'decode_error') {
              throw new Error(
                `Could not preview or compress "${jVideo.name}" (${formatFileSize(jVideo.size)}) in this browser. Check Supabase Storage setup to upload any video directly.${suffix}`,
              );
            }
            throw new Error(
              `This video (${formatFileSize(jVideo.size)}${jDuration > 0 ? `, ${formatClipDuration(jDuration)}` : ''}) exceeds the 650 KB inline limit. Fix Supabase Storage to upload videos up to 50 MB.${suffix}`,
            );
          }
        }
      }

      reportProgress(99, 'Publishing…');
      await setDoc(doc(db, 'stories', storyId), payload);

      // Write private mentions strictly to stories/{storyId}/mentions/{recipientUid} so nobody else can see who was tagged
      if (cleanMentions.uids.length > 0) {
        try {
          await saveMentionsSubcollection(storyId, EMPTY_MENTIONS, cleanMentions);
          setAuthorMentionsByStoryId((prev) => ({
            ...prev,
            [storyId]: cleanMentions,
          }));
          if (audienceFields.audience !== 'private') {
            void dispatchMentionNotifications(
              storyId,
              cleanMentions.uids,
              jMentionBackFrom?.authorUid || null,
              isDirectReshare,
            );
          }
        } catch {
          // Story is already published; author can still manage mentions from the @ button
        }
      }

      const nowIso = new Date().toISOString();
      const expIso = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      void mirrorRecordToSupabase('updates', {
        id: storyId,
        author_uid: uid,
        author_username: profile.username,
        author_display_name: profile.displayName,
        author_photo_url: typeof profile.photoURL === 'string' && profile.photoURL.length <= 450_000 ? profile.photoURL : null,
        story_type: jType,
        text: jText.trim().slice(0, STORY_TEXT_MAX),
        background_color: bgPreset.solidColor,
        media_url: (payload.videoUrl as string | undefined) || (payload.imageDataUrl as string | undefined) || null,
        media_path: (payload.storagePath as string | undefined) || null,
        media_mime: (payload.mediaMimeType as string | undefined) || null,
        gradient: bgPreset.id,
        font_style: 'display',
        media_filter: 'none',
        text_position: jType === 'text' ? 'center' : 'bottom',
        duration_sec: effectiveDuration,
        audience: audienceFields.audience,
        allowed_uids: audienceFields.allowedUids || [],
        excluded_uids: audienceFields.excludedUids || [],
        created_at: nowIso,
        expires_at: expIso,
        updated_at: nowIso,
      });

      const localStory: Story = {
        ...(payload as unknown as Story),
        createdAt: Timestamp.now(),
      };
      setOptimisticStories((prev) => [localStory, ...prev.filter((s) => s.storyId !== storyId)]);
      setFailedMediaIds((prev) => {
        if (!prev.has(storyId)) return prev;
        const next = new Set(prev);
        next.delete(storyId);
        return next;
      });
      // Seamlessly swap out local blob preview if the user is currently watching it in the viewer
      setActiveStory((cur) => (cur && cur.storyId === storyId ? localStory : cur));
      setPendingUploads((prev) => prev.filter((j) => j.storyId !== storyId));
      if (job.localPreviewUrl) {
        const urlToRevoke = job.localPreviewUrl;
        window.setTimeout(() => {
          URL.revokeObjectURL(urlToRevoke);
          pendingBlobUrlsRef.current.delete(urlToRevoke);
        }, 5000);
      }
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      const errorMessage =
        code === 'permission-denied'
          ? 'Publishing updates requires the latest database rules in Firebase Console.'
          : isStorageUnavailableError(err)
            ? 'Supabase Storage (haxchat-media) is not active yet. Check SUPABASE_URL & SUPABASE_SECRET_KEY on Vercel.'
            : err instanceof Error
              ? err.message
              : 'Unable to publish update.';
      updatePendingJob(storyId, {
        status: 'error',
        statusLabel: 'Upload failed',
        errorMessage,
      });
    }
  };

  const retryPendingUpload = (job: PendingStoryUpload) => {
    updatePendingJob(job.storyId, {
      status: 'uploading',
      progress: 5,
      statusLabel: job.storyType === 'video' ? 'Retrying upload…' : 'Retrying…',
      errorMessage: undefined,
    });
    void runBackgroundUpload(job);
  };

  const handleCreateStory = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    setCreateError(null);
    const rl = checkClientRateLimit('story_create', uid);
    if (!rl.allowed) {
      return setCreateError(rl.message || 'Too many updates posted recently. Please wait.');
    }
    if (storyType === 'text' && !text.trim() && !reshareSource) {
      return setCreateError('Enter text for your update.');
    }
    if (storyType === 'image' && !imageDataUrl && !reshareSource?.imageDataUrl) {
      return setCreateError('Select a photo to upload.');
    }
    if (storyType === 'video' && !videoFile && !reshareSource?.videoUrl) {
      return setCreateError('Select a video (MP4, WebM, or MOV) to upload.');
    }

    const storyId = generateSafeId('sty');
    const activeReshare =
      reshareSource &&
      reshareSource.storyType === storyType &&
      !(storyType === 'video' && videoFile)
        ? reshareSource
        : null;
    const localPreviewUrl =
      storyType === 'video' && videoFile ? URL.createObjectURL(videoFile) : null;
    if (localPreviewUrl) {
      pendingBlobUrlsRef.current.add(localPreviewUrl);
    }

    const job: PendingStoryUpload = {
      storyId,
      storyType,
      text,
      imageDataUrl: imageDataUrl || activeReshare?.imageDataUrl || null,
      videoFile,
      videoDurationSec: videoDurationSec || activeReshare?.durationSec || 0,
      localPreviewUrl,
      privacy: composePrivacy,
      mentions: composeMentions,
      mentionBackFrom: mentionBackContext,
      reshareSource: activeReshare,
      status: 'uploading',
      progress: activeReshare ? 65 : 6,
      statusLabel: activeReshare
        ? 'Adding to your update…'
        : storyType === 'video'
          ? 'Uploading video…'
          : storyType === 'image'
            ? 'Uploading photo…'
            : 'Publishing…',
      createdAtMs: Date.now(),
    };

    // WhatsApp-style: close composer immediately and upload in background with live preview card
    setPendingUploads((prev) => [job, ...prev]);
    setShowCreate(false);
    setFeedFilter('all');
    resetCreateForm();
    void runBackgroundUpload(job);
  };

  const handleDeleteStory = async (story: Story) => {
    if (story.authorUid !== uid) return;
    const ok = await confirmAction({
      title: 'Delete update?',
      message: 'Kya aap is story/update ko delete karna chahte hain?',
      confirmLabel: 'Yes, Delete',
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'stories', story.storyId));
      // Hard delete from Firebase RTDB, Supabase PostgreSQL, and Supabase Storage (`haxchat-media`).
      // Never delete the original author's storage file when deleting a reshared update.
      const isReshare = Boolean(story.resharedFromStoryId);
      void hardDeleteUpdate({
        updateId: story.storyId,
        mediaPath: isReshare ? undefined : story.storagePath,
      });
      if (!isReshare && story.audioStoragePath) {
        void hardDeleteMedia(story.audioStoragePath);
      }
      setOptimisticStories((prev) => prev.filter((s) => s.storyId !== story.storyId));
      setAuthorMentionsByStoryId((prev) => {
        if (!(story.storyId in prev)) return prev;
        const copy = { ...prev };
        delete copy[story.storyId];
        return copy;
      });
      setActiveStory(null);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `stories/${story.storyId}`);
    }
  };

  const sendStoryReply = async (content: string, isReaction = false) => {
    if (!activeStory || !uid || !profile || !content.trim()) return;
    const replyId = generateSafeId('srp');
    try {
      await setDoc(doc(db, 'stories', activeStory.storyId, 'replies', replyId), {
        replyId,
        storyId: activeStory.storyId,
        senderUid: uid,
        senderUsername: profile.username,
        text: content.trim().slice(0, 500),
        createdAt: serverTimestamp(),
      });
      if (isReaction) {
        setReactionToast(`Reacted ${content}`);
        window.setTimeout(() => setReactionToast(null), 1800);
      } else {
        setReplyText('');
        setReactionToast('Reply sent!');
        window.setTimeout(() => setReactionToast(null), 1800);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `stories/${activeStory.storyId}/replies/${replyId}`);
    }
  };

  const handleReply = async (e: FormEvent) => {
    e.preventDefault();
    await sendStoryReply(replyText, false);
  };

  const myStoryGroups = groupedActiveStories.filter((g) => g.authorUid === uid);
  const otherStoryGroups = groupedActiveStories.filter((g) => g.authorUid !== uid);
  const contactStoryGroups = otherStoryGroups.filter((g) => contactUidSet.has(g.authorUid));
  const nonContactStoryGroups = otherStoryGroups.filter((g) => !contactUidSet.has(g.authorUid));
  const myStories = activeStoryList.filter((s) => s.authorUid === uid);

  const viewerTextAlignClass =
    activeStory?.textPosition === 'top'
      ? 'justify-start pt-4'
      : activeStory?.textPosition === 'bottom'
        ? 'justify-end pb-4'
        : 'justify-center';

  const renderStoryGroupCard = (group: { authorUid: string; items: Story[]; latest: Story }, isMine: boolean) => {
    const s = group.latest;
    const firstStory = getGroupStartStory(group, isMine);
    const count = group.items.length;
    const allViewed = !isMine && group.items.every((item) => viewedStoryIds.has(item.storyId));
    const firstUnviewedIdx = group.items.findIndex((item) => !viewedStoryIds.has(item.storyId));
    const activeSegIdx = isMine || firstUnviewedIdx < 0 ? 0 : firstUnviewedIdx;
    const bgStyle =
      s.storyType === 'text' ? getStoryBackgroundStyle(s.gradient, s.backgroundColor) : '#080D0B';
    const filterCss = getStoryFilterCss(s.mediaFilter);
    const fontCls = getStoryFontClass(s.fontStyle);
    const displayName = isMine ? 'Your update' : resolveName(s.authorUid, s.authorDisplayName);
    const isContact = !isMine && contactUidSet.has(s.authorUid);
    const mediaFailed = failedMediaIds.has(s.storyId);
    const authorMentionCount = isMine
      ? (authorMentionsByStoryId[s.storyId]?.uids.length ?? s.mentionedUids?.length ?? 0)
      : 0;
    const isMentionedMeCard = !isMine && group.items.some((item) => myMentionedStoryIds.has(item.storyId));

    return (
      <div
        key={`group_${group.authorUid}`}
        style={{ background: bgStyle }}
        className={`group relative aspect-[3/4] overflow-hidden rounded-2xl border text-white transition hover:scale-[1.01] hover:border-[var(--accent)] ${
          allViewed ? 'border-[var(--border)] opacity-85' : 'border-[var(--accent)]/40'
        }`}
      >
        {/* Top segmented progress bars when this user posted more than 1 update */}
        {count > 1 && (
          <div className="pointer-events-none absolute left-2.5 right-2.5 top-2 z-20 flex gap-1">
            {group.items.slice(0, 8).map((item, idx) => (
              <span
                key={item.storyId}
                className={`h-[2.5px] flex-1 rounded-full ${
                  allViewed
                    ? 'bg-white/60'
                    : idx < activeSegIdx
                      ? 'bg-white/95'
                      : idx === activeSegIdx
                        ? 'bg-[#39E879]'
                        : 'bg-white/35'
                }`}
              />
            ))}
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            setIsMuted(false);
            setViewerAutoMuted(false);
            setIsPaused(false);
            jumpToStory(firstStory);
          }}
          className={`relative flex h-full w-full flex-col justify-between p-3.5 text-left ${count > 1 ? 'pt-5' : ''}`}
        >
          {s.storyType === 'image' && s.imageDataUrl && !mediaFailed && (
            <img
              src={s.imageDataUrl}
              alt={isMine ? 'Your update' : `${displayName}'s update`}
              loading="eager"
              style={{ filter: filterCss }}
              onError={() => markMediaFailed(s.storyId)}
              className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105"
            />
          )}
          {s.storyType === 'image' && (!s.imageDataUrl || mediaFailed) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#0C1510] px-3 text-center text-white/65">
              <ImageIcon className="h-7 w-7 text-[var(--accent)]/80" aria-hidden="true" />
              <span className="text-[11px] font-medium">Tap to view photo</span>
            </div>
          )}
          {s.storyType === 'video' && s.videoUrl && !mediaFailed && (
            <video
              ref={(el) => {
                if (el) {
                  el.defaultMuted = true;
                  el.muted = true;
                }
              }}
              src={s.videoUrl}
              autoPlay
              loop
              muted
              playsInline
              preload="auto"
              onCanPlay={(e) => {
                const vid = e.currentTarget;
                vid.defaultMuted = true;
                vid.muted = true;
                if (vid.paused) {
                  void vid.play().catch(() => {});
                }
              }}
              onError={() => markMediaFailed(s.storyId)}
              style={{ filter: filterCss }}
              className="absolute inset-0 h-full w-full object-cover"
            />
          )}
          {s.storyType === 'video' && (!s.videoUrl || mediaFailed) && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 bg-[#0C1510] px-3 text-center text-white/70">
              <Video className="h-7 w-7 text-[var(--accent)]/85" aria-hidden="true" />
              <span className="text-[11px] font-medium">Tap to play video</span>
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/30" />

          <div className={`relative z-10 flex items-center justify-between gap-2 ${isMine ? 'pr-9' : ''}`}>
            {isMine ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-black/55 px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-sm">
                {getAudienceSummary(s.audience, s.allowedUids?.length || 0, s.excludedUids?.length || 0)}
              </span>
            ) : (
              <div className="flex min-w-0 items-center gap-1.5">
                <Avatar name={displayName} photoURL={s.authorPhotoURL} size="xs" />
                <span className="truncate text-xs font-semibold drop-shadow">{displayName}</span>
              </div>
            )}
            <div className="flex shrink-0 items-center gap-1">
              {isContact && (feedFilter === 'all' || feedFilter === 'image' || feedFilter === 'video' || feedFilter === 'text') && (
                <span
                  className="inline-flex h-5 items-center rounded-md bg-[#39E879]/20 px-1.5 text-[9px] font-bold uppercase tracking-wide text-[#39E879] backdrop-blur-sm"
                  title="In your contacts"
                >
                  Contact
                </span>
              )}
              {s.audioUrl && (
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-[#00C8D7] backdrop-blur-sm" title={s.audioTitle || 'Music'}>
                  <Music className="h-3 w-3" aria-hidden="true" />
                </span>
              )}
              {s.storyType === 'video' && (
                <span className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-[#39E879] backdrop-blur-sm">
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                </span>
              )}
            </div>
          </div>

          {s.sticker && (
            <div className="pointer-events-none relative z-10 self-end text-2xl drop-shadow-md">
              {s.sticker}
            </div>
          )}

          <div className="relative z-10 space-y-1">
            {isMentionedMeCard && (
              <span className="inline-flex items-center gap-1 rounded-full bg-[#39E879]/25 px-2 py-0.5 text-[10px] font-bold text-[#39E879] backdrop-blur-sm">
                <AtSign className="h-2.5 w-2.5" aria-hidden="true" />
                Mentioned you
              </span>
            )}
            {s.resharedFromAuthorUsername && (
              <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-black/55 px-2 py-0.5 text-[10px] font-semibold text-white/90 backdrop-blur-sm">
                <Repeat2 className="h-2.5 w-2.5 shrink-0 text-[#39E879]" aria-hidden="true" />
                <span className="truncate">From @{s.resharedFromAuthorUsername}</span>
              </span>
            )}
            {(s.text || s.resharedText) && (
              <p className={`line-clamp-3 text-sm leading-snug drop-shadow ${s.storyType === 'text' ? fontCls : 'font-medium'}`}>
                {s.text || s.resharedText}
              </p>
            )}
            {s.audioTitle && (
              <p className="inline-flex max-w-full items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-medium text-[#7AEFF8] backdrop-blur-sm">
                <Music className="h-2.5 w-2.5 shrink-0" />
                <span className="truncate">{s.audioTitle}</span>
              </p>
            )}
            <div className="flex items-center justify-between gap-2">
              <p className="font-mono-tabular text-[10px] opacity-85">
                {formatRelativeTime(toMillisSafe(s.createdAt))}
              </p>
              {count > 1 && (
                <span className="rounded-full bg-black/60 px-2 py-0.5 font-mono-tabular text-[10px] font-bold text-[#39E879] backdrop-blur-sm">
                  {count} updates
                </span>
              )}
            </div>
          </div>
        </button>

        {isMine && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void openMentionsForStory(s);
            }}
            aria-label="Mention people in this update"
            title="Mention people (private — only you see who)"
            className={`absolute right-2.5 top-2.5 z-20 inline-flex h-7 items-center gap-1 rounded-full border px-2 text-[10px] font-bold backdrop-blur-md transition ${
              authorMentionCount > 0
                ? 'border-[#39E879]/60 bg-[#39E879]/25 text-[#39E879]'
                : 'border-white/25 bg-black/60 text-white hover:border-[#39E879] hover:text-[#39E879]'
            }`}
          >
            <AtSign className="h-3 w-3" aria-hidden="true" />
            {authorMentionCount > 0 && <span>{authorMentionCount}</span>}
          </button>
        )}
      </div>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)]">
      <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div className="min-w-0">
          <h1 className="font-display text-xl font-bold tracking-tight">Updates</h1>
          <p className="truncate text-xs text-[var(--text-muted)]">
            Share 24-hour photos, 30s videos, or text
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => setPrivacyModalTarget({ mode: 'default' })}
            aria-label="Update view privacy"
            className="inline-flex min-h-[42px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)]"
          >
            <Shield className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            <span className="hidden sm:inline">
              {getAudienceSummary(
                defaultPrivacy.audience,
                defaultPrivacy.allowedUids.length,
                defaultPrivacy.excludedUids.length,
              )}
            </span>
          </button>
          <button
            type="button"
            onClick={openCreateChooser}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            New Update
          </button>
        </div>
      </header>

      <input
        ref={mediaInputRef}
        type="file"
        accept="image/*,video/*"
        className="hidden"
        onChange={(e) => {
          void handleUnifiedMediaPick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraPhotoInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void handleUnifiedMediaPick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
      <input
        ref={cameraVideoInputRef}
        type="file"
        accept="video/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          void handleUnifiedMediaPick(e.target.files?.[0]);
          e.target.value = '';
        }}
      />

      <div className="mx-auto w-full max-w-5xl flex-1 space-y-6 p-4 sm:p-6">
        {/* Horizontal Story Rings Carousel */}
        <section aria-label="Story rings" className="flex items-start gap-4 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={openCreateChooser}
            className="flex shrink-0 flex-col items-center gap-1.5 text-center"
          >
            <div className="relative flex h-16 w-16 items-center justify-center rounded-full border-2 border-dashed border-[var(--accent)]/60 bg-[var(--surface)] p-0.5 transition hover:scale-105">
              <Avatar name={profile?.displayName || 'You'} photoURL={profile?.photoURL} size="md" />
              <span className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border-2 border-[var(--bg)] bg-[var(--accent)] text-[var(--accent-fg)]">
                <Plus className="h-3.5 w-3.5" />
              </span>
            </div>
            <span className="w-16 truncate text-[11px] font-semibold text-[var(--text)]">Add Update</span>
          </button>

          {ringStoryGroups.map((group) => {
            const s = group.latest;
            const isMineRing = group.authorUid === uid;
            const firstStory = getGroupStartStory(group, isMineRing);
            const count = group.items.length;
            const allViewed = !isMineRing && group.items.every((item) => viewedStoryIds.has(item.storyId));
            const isContactRing = !isMineRing && contactUidSet.has(group.authorUid);
            const ringName = isMineRing ? 'You' : resolveName(group.authorUid, s.authorDisplayName).split(' ')[0];
            const ringGradient = allViewed
              ? 'from-white/30 via-white/25 to-white/20'
              : isMineRing || isContactRing
                ? 'from-[#39E879] via-[#14D9B0] to-[#00C8D7]'
                : 'from-slate-400 via-sky-400/80 to-cyan-400/80';
            return (
              <button
                key={`ring_${group.authorUid}`}
                type="button"
                onClick={() => {
                  setIsMuted(false);
                  setViewerAutoMuted(false);
                  setIsPaused(false);
                  jumpToStory(firstStory);
                }}
                className="flex shrink-0 flex-col items-center gap-1.5 text-center"
              >
                <div className={`relative rounded-full bg-gradient-to-tr ${ringGradient} p-[2.5px] transition hover:scale-105`}>
                  <div className="rounded-full bg-[var(--bg)] p-[2px]">
                    <Avatar name={resolveName(group.authorUid, s.authorDisplayName)} photoURL={s.authorPhotoURL} size="md" />
                  </div>
                  {count > 1 ? (
                    <span className="absolute -bottom-0.5 -right-0.5 flex h-5 min-w-[20px] items-center justify-center rounded-full border border-[var(--bg)] bg-[#39E879] px-1 font-mono-tabular text-[10px] font-bold text-[#080D0B]">
                      {count}
                    </span>
                  ) : (
                    s.storyType === 'video' && (
                      <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--bg)] bg-[#39E879] text-[#080D0B]">
                        <Play className="h-2.5 w-2.5 fill-current" />
                      </span>
                    )
                  )}
                </div>
                <span className={`w-16 truncate text-[11px] font-medium ${isContactRing || isMineRing ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'}`}>
                  {ringName}
                </span>
              </button>
            );
          })}
        </section>

        {/* Feed Filter Switcher: Separate Contacts & Others + Media Types */}
        <div className="flex items-center gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] pb-3">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'contacts', label: `Contacts${contactsCount > 0 ? ` (${contactsCount})` : ''}` },
              { id: 'others', label: `Others${othersCount > 0 ? ` (${othersCount})` : ''}` },
              { id: 'image', label: 'Photos' },
              { id: 'video', label: 'Videos' },
              { id: 'text', label: 'Text' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFeedFilter(tab.id)}
              className={`shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                feedFilter === tab.id
                  ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                  : 'border border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* My Updates */}
        {feedFilter !== 'contacts' && feedFilter !== 'others' && (
          <section>
            <h2 className="mb-3 text-sm font-semibold text-[var(--text-muted)]">Your updates</h2>
            {myStories.length === 0 && pendingUploads.length === 0 ? (
              <button
                type="button"
                onClick={openCreateChooser}
                className="flex w-full items-center gap-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]"
              >
                <Avatar name={profile?.displayName || 'You'} photoURL={profile?.photoURL} size="md" />
                <div>
                  <p className="text-sm font-semibold">Add a 24-hour update</p>
                  <p className="text-xs text-[var(--text-muted)]">
                    Tap to choose a photo, video, or write a text update.
                  </p>
                </div>
              </button>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {pendingUploads.map((job) => {
                  const previewStory: Story = {
                    storyId: job.storyId,
                    authorUid: uid || '',
                    authorUsername: profile?.username || 'you',
                    authorDisplayName: profile?.displayName || 'Your update',
                    authorPhotoURL: profile?.photoURL || '',
                    storyType: job.storyType,
                    text: job.text,
                    backgroundColor: STORY_BACKGROUNDS[0].solidColor,
                    gradient: STORY_BACKGROUNDS[0].id,
                    fontStyle: 'display',
                    mediaFilter: 'none',
                    textPosition: job.storyType === 'text' ? 'center' : 'bottom',
                    durationSec: job.videoDurationSec > 0 ? Math.min(MAX_STORY_VIDEO_SECONDS, Math.round(job.videoDurationSec)) : 7,
                    audience: job.privacy.audience,
                    imageDataUrl: job.imageDataUrl || undefined,
                    videoUrl: job.localPreviewUrl || undefined,
                    expiresAt: Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000),
                    createdAt: Timestamp.fromMillis(job.createdAtMs),
                  };
                  return (
                    <div
                      key={job.storyId}
                      style={{
                        background:
                          job.storyType === 'text'
                            ? getStoryBackgroundStyle(STORY_BACKGROUNDS[0].id, STORY_BACKGROUNDS[0].solidColor)
                            : '#080D0B',
                      }}
                      className={`group relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-2xl border p-3.5 text-left text-white ${
                        job.status === 'error' ? 'border-[var(--danger)]/70' : 'border-[var(--accent)]/60'
                      }`}
                    >
                      {job.storyType === 'video' && job.localPreviewUrl && (
                        <video
                          src={job.localPreviewUrl}
                          autoPlay
                          loop
                          muted
                          playsInline
                          preload="auto"
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      )}
                      {job.storyType === 'image' && job.imageDataUrl && (
                        <img
                          src={job.imageDataUrl}
                          alt="Uploading update"
                          className="absolute inset-0 h-full w-full object-cover"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setIsMuted(false);
                          setViewerAutoMuted(false);
                          setIsPaused(false);
                          setActiveStory(previewStory);
                        }}
                        aria-label="Preview uploading update"
                        className="absolute inset-0 z-[5] bg-gradient-to-t from-black/85 via-black/25 to-black/45"
                      />

                      <div className="relative z-10 flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-md bg-black/65 px-2 py-0.5 text-[10px] font-semibold backdrop-blur-sm">
                          {job.status === 'uploading' ? (
                            <>
                              <Loader2 className="h-3 w-3 animate-spin text-[var(--accent)]" aria-hidden="true" />
                              {job.progress}%
                            </>
                          ) : (
                            <span className="text-red-300">Failed</span>
                          )}
                        </span>
                        {job.status === 'error' && (
                          <button
                            type="button"
                            onClick={() => dismissPendingUpload(job.storyId)}
                            aria-label="Dismiss failed upload"
                            className="flex h-6 w-6 items-center justify-center rounded-full bg-black/65 text-white/90 hover:bg-black"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        )}
                      </div>

                      <div className="relative z-10 space-y-2">
                        {job.status === 'uploading' ? (
                          <>
                            <p className="text-[11px] font-semibold text-white/95 drop-shadow">
                              {job.statusLabel || 'Uploading…'}
                            </p>
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/25">
                              <div
                                className="h-full rounded-full bg-[var(--accent)] transition-all duration-200"
                                style={{ width: `${Math.max(8, job.progress)}%` }}
                              />
                            </div>
                            <p className="text-[10px] text-white/75">Tap to preview while uploading</p>
                          </>
                        ) : (
                          <>
                            <p className="line-clamp-3 text-[10px] leading-snug text-red-200">
                              {job.errorMessage || 'Upload failed.'}
                            </p>
                            <button
                              type="button"
                              onClick={() => retryPendingUpload(job)}
                              className="inline-flex w-full items-center justify-center gap-1 rounded-lg bg-[var(--accent)] px-2 py-1.5 text-[11px] font-bold text-[var(--accent-fg)]"
                            >
                              Retry
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
                {myStoryGroups.map((g) => renderStoryGroupCard(g, true))}
              </div>
            )}
          </section>
        )}

        {/* Contacts vs Others Updates */}
        {loading ? (
          <section>
            <h2 className="mb-3 text-sm font-semibold text-[var(--text-muted)]">Recent updates</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="aspect-[3/4] animate-pulse rounded-2xl bg-[var(--surface)]" />
              ))}
            </div>
          </section>
        ) : feedFilter === 'contacts' ? (
          <section>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
                <Users className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                From your contacts
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
                {contactStoryGroups.length}
              </span>
            </div>
            {contactStoryGroups.length === 0 ? (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-10 text-center">
                <Users className="mx-auto mb-2 h-8 w-8 text-[var(--text-muted)]" aria-hidden="true" />
                <p className="font-display text-base font-semibold">No updates from your contacts yet</p>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                  People you chat with or save in contacts will appear here separately.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {contactStoryGroups.map((g) => renderStoryGroupCard(g, false))}
              </div>
            )}
          </section>
        ) : feedFilter === 'others' ? (
          <section>
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
                <Globe className="h-4 w-4 text-[#00C8D7]" aria-hidden="true" />
                Other updates
              </h2>
              <span className="font-mono-tabular text-xs text-[var(--text-muted)]">
                {nonContactStoryGroups.length}
              </span>
            </div>
            {nonContactStoryGroups.length === 0 ? (
              <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-10 text-center">
                <Globe className="mx-auto mb-2 h-8 w-8 text-[var(--text-muted)]" aria-hidden="true" />
                <p className="font-display text-base font-semibold">No other public updates right now</p>
                <p className="mt-1 text-sm text-[var(--text-muted)]">
                  Public updates from people outside your contacts will show up here.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                {nonContactStoryGroups.map((g) => renderStoryGroupCard(g, false))}
              </div>
            )}
          </section>
        ) : otherStoryGroups.length === 0 ? (
          <section>
            <h2 className="mb-3 text-sm font-semibold text-[var(--text-muted)]">Recent updates</h2>
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-10 text-center">
              <p className="font-display text-base font-semibold">No matching updates yet</p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Photos, videos, and text updates from your contacts and others will show up here.
              </p>
            </div>
          </section>
        ) : (
          <div className="space-y-6">
            {contactStoryGroups.length > 0 && (
              <section>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text)]">
                    <Users className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                    Contacts updates
                  </h2>
                  <button
                    type="button"
                    onClick={() => setFeedFilter('contacts')}
                    className="text-xs font-semibold text-[var(--accent)] hover:underline"
                  >
                    View all ({contactStoryGroups.length})
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {contactStoryGroups.map((g) => renderStoryGroupCard(g, false))}
                </div>
              </section>
            )}

            {nonContactStoryGroups.length > 0 && (
              <section>
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--text-muted)]">
                    <Globe className="h-4 w-4 text-[#00C8D7]" aria-hidden="true" />
                    Other updates
                  </h2>
                  <button
                    type="button"
                    onClick={() => setFeedFilter('others')}
                    className="text-xs font-semibold text-[#00C8D7] hover:underline"
                  >
                    View all ({nonContactStoryGroups.length})
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {nonContactStoryGroups.map((g) => renderStoryGroupCard(g, false))}
                </div>
              </section>
            )}
          </div>
        )}
      </div>

      {/* Clean Minimal Create Modal: Choose Photo/Video OR Text (nothing extra) */}
      {showCreate && createStep === 'choose' && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onClick={() => {
            setShowCreate(false);
            resetCreateForm();
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add update"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-display text-lg font-bold">
                {mentionBackContext ? 'Mention Back' : 'Add Update'}
              </h2>
              <button
                type="button"
                onClick={() => {
                  setShowCreate(false);
                  resetCreateForm();
                }}
                aria-label="Close"
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {mentionBackContext && (
              <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#39E879]/35 bg-[#39E879]/10 px-3 py-2 text-xs text-[#39E879]">
                <Repeat2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="truncate">
                  Tagging <strong>@{mentionBackContext.authorUsername}</strong> back (private)
                </span>
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                className="flex min-h-[58px] w-full items-center gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-left transition hover:border-[var(--accent)]"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/15 text-[var(--accent)]">
                  <ImageIcon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--text)]">Gallery (Photo or Video)</p>
                  <p className="text-xs text-[var(--text-muted)]">Open photos &amp; videos directly</p>
                </div>
              </button>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => cameraPhotoInputRef.current?.click()}
                  className="flex min-h-[56px] items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-left transition hover:border-[var(--accent)]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                    <Camera className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--text)]">Camera</p>
                    <p className="truncate text-[10px] text-[var(--text-muted)]">Take photo</p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => cameraVideoInputRef.current?.click()}
                  className="flex min-h-[56px] items-center gap-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-left transition hover:border-[var(--accent)]"
                >
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-400">
                    <Video className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--text)]">Record</p>
                    <p className="truncate text-[10px] text-[var(--text-muted)]">Shoot video</p>
                  </div>
                </button>
              </div>

              <button
                type="button"
                onClick={() => {
                  clearVideoSelection();
                  setImageDataUrl(null);
                  setCreateError(null);
                  setStoryType('text');
                  setCreateStep('compose');
                }}
                className="flex min-h-[58px] w-full items-center gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-left transition hover:border-[var(--accent)]"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#00C8D7]/15 text-[#00C8D7]">
                  <Type className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--text)]">Text</p>
                  <p className="text-xs text-[var(--text-muted)]">Write a simple text update</p>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}

      {showCreate && createStep === 'compose' && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/92 sm:p-4 sm:backdrop-blur-md">
          <form
            onSubmit={handleCreateStory}
            role="dialog"
            aria-modal="true"
            aria-label={storyType === 'image' ? 'Photo Update Preview' : storyType === 'video' ? 'Video Update Preview' : 'Text Update'}
            style={
              storyType === 'text'
                ? {
                    background: reshareSource
                      ? getStoryBackgroundStyle(reshareSource.gradient, reshareSource.backgroundColor)
                      : STORY_BACKGROUNDS[0].backgroundCss,
                  }
                : undefined
            }
            className="relative flex h-[100dvh] w-full flex-col overflow-hidden bg-black text-white sm:h-[90dvh] sm:max-h-[760px] sm:max-w-[420px] sm:rounded-3xl sm:border sm:border-white/15 sm:shadow-2xl"
          >
            {/* Full-bleed WhatsApp / Instagram-style live media canvas */}
            {storyType === 'image' && imageDataUrl && (
              <>
                <img
                  src={imageDataUrl}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-35 blur-2xl"
                />
                <img
                  src={imageDataUrl}
                  alt="Selected photo preview"
                  className="absolute inset-0 h-full w-full object-contain"
                />
              </>
            )}

            {storyType === 'video' && videoTranscoding && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#09120D] px-8 text-center">
                <Loader2 className="h-10 w-10 animate-spin text-[#39E879]" />
                <p className="text-sm font-semibold text-white">Preparing video for playback…</p>
                <p className="text-xs text-white/65">Converting format so it plays automatically on every phone.</p>
              </div>
            )}

            {storyType === 'video' && videoPreviewUrl && !videoTranscoding && !videoPreviewError && (
              <div
                onClick={togglePreviewPlayPause}
                className="absolute inset-0 flex cursor-pointer items-center justify-center bg-black"
              >
                <video
                  ref={(el) => {
                    previewVideoRef.current = el;
                    if (el) {
                      el.defaultMuted = previewMuted;
                      el.muted = previewMuted;
                      el.volume = 1;
                    }
                  }}
                  key={`${videoPreviewFallbackStage}_${videoPreviewUrl}`}
                  src={videoPreviewUrl}
                  autoPlay
                  loop
                  muted={previewMuted}
                  playsInline
                  preload="auto"
                  onLoadedMetadata={(e) => {
                    const vid = e.currentTarget;
                    vid.volume = 1;
                    if (Number.isFinite(vid.duration) && vid.duration > 0) {
                      setVideoDurationSec(vid.duration);
                    }
                  }}
                  onCanPlay={(e) => {
                    const vid = e.currentTarget;
                    vid.defaultMuted = previewMuted;
                    vid.muted = previewMuted;
                    vid.volume = 1;
                    if (vid.paused) {
                      void vid
                        .play()
                        .then(() => {
                          setPreviewPaused(false);
                          if (!vid.muted) setPreviewAutoMuted(false);
                        })
                        .catch(() => {
                          if (!vid.muted) {
                            vid.defaultMuted = true;
                            vid.muted = true;
                            setPreviewMuted(true);
                            setPreviewAutoMuted(true);
                            void vid.play().then(() => setPreviewPaused(false)).catch(() => setPreviewPaused(true));
                          } else {
                            setPreviewPaused(true);
                          }
                        });
                    }
                  }}
                  onPlay={() => setPreviewPaused(false)}
                  onPause={() => setPreviewPaused(true)}
                  onTimeUpdate={(e) => {
                    if (e.currentTarget.currentTime >= MAX_STORY_VIDEO_SECONDS) {
                      e.currentTarget.currentTime = 0;
                    }
                  }}
                  onError={handlePreviewVideoError}
                  className="h-full w-full object-contain"
                />
                {previewPaused && (
                  <span className="pointer-events-none absolute flex h-16 w-16 items-center justify-center rounded-full bg-black/55 text-white backdrop-blur-md">
                    <Play className="ml-1 h-7 w-7 fill-current" />
                  </span>
                )}
                {previewAutoMuted && previewMuted && !previewPaused && (
                  <button
                    type="button"
                    onClick={(ev) => {
                      ev.stopPropagation();
                      const vid = previewVideoRef.current;
                      setPreviewMuted(false);
                      setPreviewAutoMuted(false);
                      if (vid) {
                        vid.defaultMuted = false;
                        vid.muted = false;
                        vid.volume = 1;
                        void vid.play().catch(() => {});
                      }
                    }}
                    className="absolute bottom-24 left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-2 rounded-full border border-white/25 bg-black/75 px-4 py-2 text-xs font-semibold text-white shadow-lg backdrop-blur-md transition hover:bg-black/90"
                  >
                    <VolumeX className="h-4 w-4 text-[#39E879]" />
                    Tap for sound
                  </button>
                )}
              </div>
            )}

            {storyType === 'video' && !videoTranscoding && (!videoPreviewUrl || videoPreviewError) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#09120D] px-8 text-center">
                <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/10 text-[#39E879]">
                  <Video className="h-8 w-8" />
                </span>
                <p className="max-w-full truncate text-sm font-semibold text-white">
                  {videoFile?.name || 'No video selected'}
                </p>
                <p className="text-xs leading-relaxed text-white/75">
                  {videoPreviewError
                    ? isSupabaseConfigured()
                      ? 'Live preview is unavailable for this phone codec in this browser, but you can still tap Publish to upload it directly to Supabase Storage.'
                      : 'This video codec could not be previewed automatically. Tap Publish to optimize it, or choose a standard H.264 MP4/WebM clip.'
                    : 'Tap below to choose a video clip for your 24-hour update.'}
                </p>
                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  className="mt-1 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#39E879] px-5 text-xs font-bold text-[#080D0B]"
                >
                  <ImageIcon className="h-4 w-4" />
                  Choose Another Video
                </button>
              </div>
            )}

            {storyType === 'image' && !imageDataUrl && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#09120D] px-8 text-center">
                <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-white/10 text-[#39E879]">
                  <ImageIcon className="h-8 w-8" />
                </span>
                <p className="text-sm font-semibold text-white">Select a photo</p>
                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#39E879] px-5 text-xs font-bold text-[#080D0B]"
                >
                  Choose Photo
                </button>
              </div>
            )}

            {/* Top & bottom gradient scrims for crisp legibility over any media */}
            <div className="pointer-events-none absolute inset-x-0 top-0 z-[1] h-28 bg-gradient-to-b from-black/75 via-black/35 to-transparent" />
            <div className="pointer-events-none absolute inset-x-0 bottom-0 z-[1] h-52 bg-gradient-to-t from-black/88 via-black/50 to-transparent" />

            {/* Floating Top Toolbar */}
            <div className="relative z-10 flex items-center justify-between gap-2 px-3.5 pt-4 sm:px-4">
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreateError(null);
                    setCreateStep('choose');
                  }}
                  aria-label="Back"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition hover:bg-black/65"
                >
                  <ChevronLeft className="h-5 w-5" />
                </button>
                <div className="min-w-0">
                  <p className="truncate font-display text-sm font-bold leading-tight text-white drop-shadow">
                    {reshareSource
                      ? 'Add to Your Update'
                      : storyType === 'image'
                        ? 'Photo Update'
                        : storyType === 'video'
                          ? 'Video Update'
                          : 'Text Update'}
                  </p>
                  {reshareSource && (
                    <p className="flex items-center gap-1 truncate text-[11px] font-semibold text-[#39E879] drop-shadow">
                      <Repeat2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      <span className="truncate">From @{reshareSource.authorUsername}</span>
                    </p>
                  )}
                  {!reshareSource && storyType === 'video' && videoFile && (
                    <p className="flex items-center gap-1.5 truncate font-mono-tabular text-[11px] text-white/80 drop-shadow">
                      <span>{formatFileSize(videoFile.size)}</span>
                      {videoDurationSec > 0 && <span>· {formatClipDuration(videoDurationSec)}</span>}
                      {videoDurationSec > MAX_STORY_VIDEO_SECONDS + 0.25 && (
                        <span className="inline-flex items-center gap-0.5 font-sans font-semibold text-[#39E879]">
                          <Scissors className="h-3 w-3" /> 0:30
                        </span>
                      )}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {(storyType === 'image' || storyType === 'video') && (
                  <button
                    type="button"
                    onClick={() => mediaInputRef.current?.click()}
                    title="Change photo or video"
                    aria-label="Change photo or video"
                    className="inline-flex h-10 items-center gap-1.5 rounded-full bg-black/45 px-3 text-xs font-semibold text-white backdrop-blur-md transition hover:bg-black/65"
                  >
                    <ImageIcon className="h-4 w-4 text-[#39E879]" />
                    <span className="hidden xs:inline">Change</span>
                  </button>
                )}
                {storyType === 'video' && videoPreviewUrl && !videoPreviewError && (
                  <button
                    type="button"
                    onClick={() => {
                      const nextMuted = !previewMuted;
                      setPreviewMuted(nextMuted);
                      setPreviewAutoMuted(false);
                      const vid = previewVideoRef.current;
                      if (vid) {
                        vid.defaultMuted = nextMuted;
                        vid.muted = nextMuted;
                        if (!nextMuted) {
                          vid.volume = 1;
                          void vid.play().catch(() => {});
                        }
                      }
                    }}
                    aria-label={previewMuted ? 'Unmute preview' : 'Mute preview'}
                    className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition hover:bg-black/65"
                  >
                    {previewMuted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-[#39E879]" />}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setShowCreate(false);
                    resetCreateForm();
                  }}
                  aria-label="Close"
                  className="flex h-10 w-10 items-center justify-center rounded-full bg-black/45 text-white backdrop-blur-md transition hover:bg-black/65"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>
            </div>

            {/* Center Area: Text composer, Instagram-style reshared card, OR live caption preview floating on media */}
            <div className="relative z-10 flex flex-1 flex-col justify-center px-6">
              {reshareSource && storyType === 'text' ? (
                <div className="space-y-4 text-center">
                  <div className="mx-auto max-w-xs rounded-2xl border border-white/25 bg-black/35 p-4 backdrop-blur-md">
                    <p className="mb-2 inline-flex items-center gap-1 text-[11px] font-bold text-[#39E879]">
                      <Repeat2 className="h-3 w-3" aria-hidden="true" />
                      @{reshareSource.authorUsername}
                    </p>
                    <p className={`${getStoryFontClass(reshareSource.fontStyle)} text-xl leading-snug text-white`}>
                      {reshareSource.resharedText || reshareSource.text}
                    </p>
                  </div>
                  {text.trim() && (
                    <p className="inline-block max-w-full rounded-xl bg-black/55 px-4 py-2 text-sm font-medium leading-snug text-white backdrop-blur-sm">
                      {text}
                    </p>
                  )}
                </div>
              ) : storyType === 'text' ? (
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Type your update… (type @ to mention privately)"
                  maxLength={STORY_TEXT_MAX}
                  rows={5}
                  autoFocus
                  className="w-full resize-none bg-transparent text-center font-display text-2xl font-extrabold leading-snug text-white placeholder:text-white/50 focus:outline-none sm:text-3xl"
                />
              ) : text.trim() ? (
                <div className="pointer-events-none mt-auto pb-3 text-center">
                  <p className="inline-block max-w-full rounded-xl bg-black/55 px-4 py-2 text-sm font-medium leading-snug text-white backdrop-blur-sm">
                    {text}
                  </p>
                </div>
              ) : null}
            </div>

            {/* Floating Bottom Controls (WhatsApp / Instagram Status style) */}
            <div className="relative z-10 space-y-2.5 px-3.5 pb-safe pb-4 sm:px-4">
              {composerToast && (
                <div className="mx-auto w-fit rounded-full bg-[#39E879] px-3 py-1 text-[11px] font-bold text-[#080D0B] shadow-lg">
                  {composerToast}
                </div>
              )}

              {inlineMentionSuggestions.length > 0 && (
                <div className="flex items-center gap-1.5 overflow-x-auto rounded-2xl border border-white/20 bg-black/80 p-2 backdrop-blur-md">
                  <span className="shrink-0 pl-1 text-[10px] font-semibold uppercase tracking-wide text-white/60">
                    Tag privately:
                  </span>
                  {inlineMentionSuggestions.map((person) => (
                    <button
                      key={person.uid}
                      type="button"
                      onClick={() => handlePickInlineMention(person)}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-[#39E879]/40 bg-[#39E879]/15 px-2.5 py-1 text-xs font-semibold text-white transition hover:bg-[#39E879]/30"
                    >
                      <Avatar name={resolveName(person.uid, person.displayName)} photoURL={person.photoURL} size="xs" />
                      <span>@{person.username}</span>
                    </button>
                  ))}
                </div>
              )}

              {createError && (
                <p role="alert" className="rounded-xl border border-rose-400/35 bg-rose-950/85 px-3.5 py-2.5 text-xs leading-relaxed text-rose-100 backdrop-blur-md">
                  {createError}
                </p>
              )}

              {creating && (
                <div className="space-y-1.5 rounded-xl bg-black/60 px-3.5 py-2.5 backdrop-blur-md">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-white">
                    <span>{uploadStatusLabel || 'Publishing…'}</span>
                    {uploadPct > 0 && <span className="font-mono-tabular text-[#39E879]">{uploadPct}%</span>}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/20">
                    <div
                      className="h-full rounded-full bg-[#39E879] transition-[width] duration-150"
                      style={{ width: `${Math.max(8, uploadPct)}%` }}
                    />
                  </div>
                </div>
              )}

              {(storyType !== 'text' || reshareSource) && (
                <input
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={reshareSource ? 'Add a reply note… (optional, @ to tag)' : 'Add a caption… (@ to tag privately)'}
                  maxLength={STORY_TEXT_MAX}
                  className="min-h-[46px] w-full rounded-full border border-white/25 bg-black/55 px-4 text-sm text-white placeholder:text-white/65 backdrop-blur-md focus:border-[#39E879] focus:outline-none"
                />
              )}

              {composeMentions.usernames.length > 0 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  {mentionBackContext && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-semibold text-white/85 backdrop-blur-md">
                      <Repeat2 className="h-2.5 w-2.5 text-[#39E879]" aria-hidden="true" />
                      Mention back
                    </span>
                  )}
                  {composeMentions.usernames.slice(0, 6).map((uname) => (
                    <button
                      key={uname}
                      type="button"
                      onClick={() => setMentionModalTarget({ mode: 'compose' })}
                      className="inline-flex items-center gap-1 rounded-full border border-[#39E879]/50 bg-[#39E879]/20 px-2.5 py-0.5 text-[11px] font-semibold text-[#39E879] backdrop-blur-md"
                    >
                      @{uname}
                    </button>
                  ))}
                  {composeMentions.usernames.length > 6 && (
                    <span className="rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white/80">
                      +{composeMentions.usernames.length - 6} more
                    </span>
                  )}
                  <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-white/70">
                    <Lock className="h-2.5 w-2.5" aria-hidden="true" />
                    Private
                  </span>
                </div>
              )}

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPrivacyModalTarget({ mode: 'compose' })}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border border-white/25 bg-black/55 px-3.5 text-xs font-semibold text-white backdrop-blur-md transition hover:border-[#39E879]"
                  >
                    {(() => {
                      const Icon = getAudienceIcon(composePrivacy.audience);
                      return <Icon className="h-4 w-4 text-[#39E879]" aria-hidden="true" />;
                    })()}
                    <span>
                      {getAudienceSummary(
                        composePrivacy.audience,
                        composePrivacy.allowedUids.length,
                        composePrivacy.excludedUids.length,
                      )}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setMentionModalTarget({ mode: 'compose' })}
                    aria-label="Mention people"
                    title="Mention people (only you see who)"
                    className={`inline-flex min-h-[44px] items-center gap-1 rounded-full border px-3 text-xs font-semibold backdrop-blur-md transition ${
                      composeMentions.uids.length > 0
                        ? 'border-[#39E879]/60 bg-[#39E879]/20 text-[#39E879]'
                        : 'border-white/25 bg-black/55 text-white hover:border-[#39E879]'
                    }`}
                  >
                    <AtSign className="h-4 w-4" aria-hidden="true" />
                    <span>{composeMentions.uids.length > 0 ? composeMentions.uids.length : 'Mention'}</span>
                  </button>
                </div>

                <button
                  type="submit"
                  disabled={creating || videoTranscoding}
                  className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-full bg-[#39E879] px-5 text-sm font-bold text-[#080D0B] shadow-lg transition hover:bg-[#2DD66B] disabled:opacity-60"
                >
                  <span>{creating ? 'Sending…' : videoTranscoding ? 'Preparing…' : 'Publish'}</span>
                  <Send className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* Fullscreen Story Viewer */}
      {activeStory && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/92 p-3 sm:p-4">
          {activeIndex > 0 && (
            <button
              type="button"
              onClick={goPrevStory}
              aria-label="Previous update"
              className="mr-3 hidden h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20 sm:flex"
            >
              <ChevronLeft className="h-6 w-6" />
            </button>
          )}

          <div
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) viewerTouchStartRef.current = { x: t.clientX, y: t.clientY };
            }}
            onTouchEnd={(e) => {
              const start = viewerTouchStartRef.current;
              viewerTouchStartRef.current = null;
              const t = e.changedTouches[0];
              if (!start || !t) return;
              const dx = t.clientX - start.x;
              const dy = t.clientY - start.y;
              if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
                if (dx < 0) goNextAuthor();
                else goPrevAuthor();
              }
            }}
            style={{
              background:
                activeStory.storyType === 'text'
                  ? getStoryBackgroundStyle(activeStory.gradient, activeStory.backgroundColor)
                  : '#080D0B',
            }}
            className="relative flex h-full max-h-[700px] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-white/15"
          >
            {activeStory.storyType === 'image' && activeStory.imageDataUrl && !viewerImageError && (
              <>
                <img
                  src={activeStory.imageDataUrl}
                  alt=""
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 h-full w-full scale-110 object-cover opacity-35 blur-2xl"
                />
                <img
                  src={activeStory.imageDataUrl}
                  alt="Update media"
                  style={{ filter: getStoryFilterCss(activeStory.mediaFilter) }}
                  onError={() => setViewerImageError(true)}
                  className="absolute inset-0 h-full w-full object-contain"
                />
              </>
            )}
            {activeStory.storyType === 'image' && (!activeStory.imageDataUrl || viewerImageError) && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#09120D] px-8 text-center text-white">
                <ImageIcon className="h-10 w-10 text-[#39E879]" aria-hidden="true" />
                <p className="text-sm font-semibold">Photo could not be displayed</p>
                <p className="text-xs text-white/65">Please try reopening or check your connection.</p>
              </div>
            )}
            {activeStory.storyType === 'video' && (viewerSignedVideoUrl || activeStory.videoUrl) && !viewerVideoError && (
              <video
                ref={(el) => {
                  viewerVideoRef.current = el;
                  if (el) {
                    el.defaultMuted = isMuted;
                    el.muted = isMuted;
                    el.volume = 1;
                  }
                }}
                key={`${activeStory.storyId}_${viewerRetryKey}_${viewerSignedVideoUrl ? 'signed' : 'pub'}`}
                src={viewerSignedVideoUrl || activeStory.videoUrl}
                autoPlay
                playsInline
                muted={isMuted}
                preload="auto"
                style={{ filter: getStoryFilterCss(activeStory.mediaFilter) }}
                onLoadStart={() => setViewerVideoLoading(true)}
                onWaiting={() => setViewerVideoLoading(true)}
                onLoadedData={() => setViewerVideoLoading(false)}
                onCanPlay={(e) => {
                  setViewerVideoLoading(false);
                  const vid = e.currentTarget;
                  if (!isPaused && vid.paused) {
                    vid.defaultMuted = isMuted;
                    vid.muted = isMuted;
                    vid.volume = 1;
                    void vid
                      .play()
                      .then(() => {
                        setViewerAutoplayBlocked(false);
                        if (!vid.muted) setViewerAutoMuted(false);
                      })
                      .catch(() => {
                        if (!vid.muted) {
                          vid.defaultMuted = true;
                          vid.muted = true;
                          setIsMuted(true);
                          setViewerAutoMuted(true);
                          void vid
                            .play()
                            .then(() => setViewerAutoplayBlocked(false))
                            .catch(() => setViewerAutoplayBlocked(true));
                        } else {
                          setViewerAutoplayBlocked(true);
                        }
                      });
                  }
                }}
                onPlay={() => {
                  setViewerAutoplayBlocked(false);
                  setViewerVideoLoading(false);
                }}
                onTimeUpdate={(e) => {
                  const vid = e.currentTarget;
                  const rawDur = vid.duration;
                  const effectiveDur =
                    Number.isFinite(rawDur) && rawDur > 0
                      ? Math.min(rawDur, MAX_STORY_VIDEO_SECONDS)
                      : MAX_STORY_VIDEO_SECONDS;
                  setProgress(Math.min(100, (vid.currentTime / effectiveDur) * 100));
                  if (vid.currentTime >= MAX_STORY_VIDEO_SECONDS) {
                    vid.pause();
                    autoAdvanceStory(activeStory.storyId);
                  }
                }}
                onEnded={() => autoAdvanceStory(activeStory.storyId)}
                onError={(e) => {
                  const errCode = e.currentTarget.error?.code;
                  // Auto-fallback to a server-signed read URL if bucket is private or CDN cached a 404
                  if (!viewerSignedTried && activeStory.storagePath && user) {
                    setViewerSignedTried(true);
                    setViewerVideoLoading(true);
                    const storyIdForReq = activeStory.storyId;
                    const pathForReq = activeStory.storagePath;
                    void (async () => {
                      try {
                        const token = await user.getIdToken();
                        const res = await fetch('/api/media/upload', {
                          method: 'POST',
                          headers: {
                            'Content-Type': 'application/json',
                            Authorization: `Bearer ${token}`,
                          },
                          body: JSON.stringify({ action: 'sign-read', storagePath: pathForReq }),
                        });
                        if (res.ok) {
                          const data = (await res.json()) as { signedUrl?: string };
                          if (data.signedUrl) {
                            setViewerSignedVideoUrl(data.signedUrl);
                            return;
                          }
                        }
                      } catch {
                        // Fall through to error screen below
                      }
                      if (storyIdForReq === activeStory.storyId) {
                        setViewerVideoLoading(false);
                        setViewerVideoErrorReason(
                          errCode === 4
                            ? 'This video format/codec may not be supported in this browser, or the storage bucket is still private.'
                            : errCode === 3
                              ? 'This video codec (e.g. HEVC/H.265) could not be decoded in this browser.'
                              : 'Check your connection or try opening the video directly.',
                        );
                        setViewerVideoError(true);
                      }
                    })();
                    return;
                  }
                  setViewerVideoLoading(false);
                  setViewerVideoErrorReason(
                    errCode === 4
                      ? 'This video format/codec may not be supported in this browser. Try opening it directly.'
                      : errCode === 3
                        ? 'This video codec (e.g. HEVC/H.265) could not be decoded in this browser.'
                        : 'Check your connection or try playing it again.',
                  );
                  setViewerVideoError(true);
                }}
                className="absolute inset-0 h-full w-full bg-black object-contain"
              />
            )}
            {activeStory.storyType === 'video' && (!(viewerSignedVideoUrl || activeStory.videoUrl) || viewerVideoError) && (
              <div className="absolute inset-0 z-[6] flex flex-col items-center justify-center gap-3 bg-[#09120D] px-8 text-center text-white">
                <Video className="h-10 w-10 text-[#39E879]" aria-hidden="true" />
                <p className="text-sm font-semibold">This video could not be played</p>
                <p className="max-w-xs text-xs text-white/65">
                  {viewerVideoErrorReason || 'Check your connection or try playing it again.'}
                </p>
                <div className="mt-1 flex items-center gap-2">
                  {(viewerSignedVideoUrl || activeStory.videoUrl) && (
                    <button
                      type="button"
                      onClick={() => {
                        setViewerVideoError(false);
                        setViewerVideoErrorReason(null);
                        setViewerSignedVideoUrl(null);
                        setViewerSignedTried(false);
                        setViewerVideoLoading(true);
                        setViewerRetryKey((k) => k + 1);
                      }}
                      className="rounded-xl bg-[#39E879] px-4 py-2 text-xs font-bold text-[#080D0B]"
                    >
                      Retry
                    </button>
                  )}
                  {(viewerSignedVideoUrl || activeStory.videoUrl) &&
                    /^https?:\/\//i.test((viewerSignedVideoUrl || activeStory.videoUrl)!) && (
                    <a
                      href={viewerSignedVideoUrl || activeStory.videoUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-xl border border-white/25 bg-white/10 px-4 py-2 text-xs font-semibold text-white"
                    >
                      Open video
                    </a>
                  )}
                </div>
              </div>
            )}

            {/* Buffering spinner or tap-to-play overlay for viewer video */}
            {activeStory.storyType === 'video' && !viewerVideoError && viewerVideoLoading && !isPaused && (
              <div className="pointer-events-none absolute inset-0 z-[7] flex items-center justify-center">
                <Loader2 className="h-10 w-10 animate-spin text-[#39E879]" aria-label="Loading video" />
              </div>
            )}
            {activeStory.storyType === 'video' && !viewerVideoError && (isPaused || viewerAutoplayBlocked) && (
              <div className="pointer-events-none absolute inset-0 z-[7] flex items-center justify-center">
                <span className="flex h-16 w-16 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-md">
                  <Play className="ml-1 h-7 w-7 fill-current" />
                </span>
              </div>
            )}

            {/* Hidden Audio element for uploaded custom songs */}
            {activeStory.audioUrl && !isPresetAudioUrl(activeStory.audioUrl) && (
              <audio
                ref={viewerAudioRef}
                src={activeStory.audioUrl}
                autoPlay
                loop
                muted={isMuted}
                onLoadedMetadata={(e) => {
                  const startAt = activeStory.audioStartSec || 0;
                  if (startAt > 0 && Number.isFinite(e.currentTarget.duration) && startAt < e.currentTarget.duration) {
                    e.currentTarget.currentTime = startAt;
                  }
                  if (!isPaused) void e.currentTarget.play().catch(() => {});
                }}
              />
            )}

            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/65 via-transparent to-black/80" />

            {/* Left / Center / Right Tap Zones for mobile navigation & play/pause */}
            <button
              type="button"
              aria-label="Previous"
              onClick={goPrevStory}
              className="absolute inset-y-20 left-0 z-[5] w-1/4"
            />
            <button
              type="button"
              aria-label={isPaused || viewerAutoplayBlocked ? 'Play update' : 'Pause update'}
              onClick={() => {
                if (activeStory.storyType === 'video' && viewerVideoRef.current) {
                  if (viewerAutoMuted && isMuted) {
                    setIsMuted(false);
                    setViewerAutoMuted(false);
                    viewerVideoRef.current.defaultMuted = false;
                    viewerVideoRef.current.muted = false;
                    viewerVideoRef.current.volume = 1;
                    void viewerVideoRef.current.play().catch(() => {});
                    return;
                  }
                  if (viewerAutoplayBlocked) {
                    setViewerAutoplayBlocked(false);
                    setIsPaused(false);
                    setIsMuted(false);
                    setViewerAutoMuted(false);
                    viewerVideoRef.current.defaultMuted = false;
                    viewerVideoRef.current.muted = false;
                    viewerVideoRef.current.volume = 1;
                    void viewerVideoRef.current.play().catch(() => setViewerAutoplayBlocked(true));
                    return;
                  }
                }
                setIsPaused((p) => !p);
              }}
              className="absolute inset-y-20 left-1/4 right-1/4 z-[5]"
            />
            <button
              type="button"
              aria-label="Next"
              onClick={goNextStory}
              className="absolute inset-y-20 right-0 z-[5] w-1/4"
            />

            {/* Header: Multi-segment Progress + Author + Controls */}
            <div className="relative z-10 p-4">
              <div className="flex gap-1" role="tablist" aria-label="Updates from this person">
                {currentAuthorItems.map((seg, idx) => {
                  const segWidth =
                    idx < currentAuthorItemIndex
                      ? 100
                      : idx === currentAuthorItemIndex
                        ? progress
                        : 0;
                  return (
                    <button
                      key={seg.storyId}
                      type="button"
                      role="tab"
                      aria-selected={idx === currentAuthorItemIndex}
                      aria-label={`Update ${idx + 1} of ${currentAuthorItems.length}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        jumpToStory(seg);
                      }}
                      className="group/seg -my-1.5 flex-1 py-1.5 focus:outline-none"
                    >
                      <span className="block h-1 w-full overflow-hidden rounded-full bg-white/25 transition group-hover/seg:bg-white/40">
                        <span
                          className="block h-full rounded-full bg-[#39E879] transition-[width] duration-75"
                          style={{ width: `${segWidth}%` }}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3 flex items-center justify-between gap-2 text-white">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={resolveName(activeStory.authorUid, activeStory.authorDisplayName)} photoURL={activeStory.authorPhotoURL} size="xs" />
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <p className="truncate text-xs font-semibold">
                        {resolveName(activeStory.authorUid, activeStory.authorDisplayName)}
                      </p>
                      {activeStory.authorUid !== uid && contactUidSet.has(activeStory.authorUid) && (
                        <span className="shrink-0 rounded bg-[#39E879]/20 px-1.5 py-0.5 text-[9px] font-bold uppercase text-[#39E879]">
                          Contact
                        </span>
                      )}
                    </div>
                    <p className="truncate text-[10px] opacity-80">
                      @{activeStory.authorUsername} · {formatRelativeTime(toMillisSafe(activeStory.createdAt))}
                      {currentAuthorItems.length > 1 && (
                        <span className="ml-1 font-mono-tabular font-semibold text-[#39E879]">
                          · {currentAuthorItemIndex + 1}/{currentAuthorItems.length}
                        </span>
                      )}
                    </p>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => setIsPaused((p) => !p)}
                    aria-label={isPaused ? 'Resume' : 'Pause'}
                    className="rounded-lg p-2 hover:bg-white/15"
                  >
                    {isPaused ? <Play className="h-4 w-4 fill-current" /> : <Pause className="h-4 w-4" />}
                  </button>
                  {(activeStory.audioUrl || activeStory.storyType === 'video') && (
                    <button
                      type="button"
                      onClick={() => {
                        const nextMuted = !isMuted;
                        setIsMuted(nextMuted);
                        setViewerAutoMuted(false);
                        const vid = viewerVideoRef.current;
                        if (vid) {
                          vid.defaultMuted = nextMuted;
                          vid.muted = nextMuted;
                          if (!nextMuted) {
                            vid.volume = 1;
                            void vid.play().catch(() => {});
                          }
                        }
                        if (viewerAudioRef.current) {
                          viewerAudioRef.current.muted = nextMuted;
                          if (!nextMuted) void viewerAudioRef.current.play().catch(() => {});
                        }
                      }}
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                      className={`flex items-center gap-1 rounded-lg p-2 hover:bg-white/15 ${viewerAutoMuted && isMuted ? 'bg-black/60 pr-2.5 text-xs font-semibold text-[#39E879]' : ''}`}
                    >
                      {isMuted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4 text-[#39E879]" />}
                      {viewerAutoMuted && isMuted && <span>Tap sound</span>}
                    </button>
                  )}
                  {activeStory.authorUid === uid && (
                    <>
                      <button
                        type="button"
                        onClick={() => void openMentionsForStory(activeStory)}
                        aria-label="Mention people"
                        title="Mention people (private)"
                        className={`rounded-lg p-2 hover:bg-white/15 ${
                          (authorMentionsByStoryId[activeStory.storyId]?.uids.length ??
                            activeStory.mentionedUids?.length ??
                            0) > 0
                            ? 'text-[#39E879]'
                            : ''
                        }`}
                      >
                        <AtSign className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setPrivacyModalTarget({ mode: 'story', story: activeStory })}
                        aria-label="Edit update privacy"
                        title="Who can see"
                        className="rounded-lg p-2 hover:bg-white/15"
                      >
                        <Shield className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteStory(activeStory)}
                        aria-label="Delete update"
                        className="rounded-lg p-2 hover:bg-white/15"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveStory(null)}
                    aria-label="Close viewer"
                    className="rounded-lg p-2 hover:bg-white/15"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {activeStory.resharedFromAuthorUsername && (
                <div className="mt-2.5 inline-flex max-w-full items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-md">
                  <Repeat2 className="h-3 w-3 shrink-0 text-[#39E879]" aria-hidden="true" />
                  <span className="truncate">From @{activeStory.resharedFromAuthorUsername}</span>
                </div>
              )}
              {activeStory.audioUrl && (
                <div className="mt-2.5 inline-flex max-w-full items-center gap-2 rounded-full border border-white/15 bg-black/45 px-3 py-1 text-[11px] text-white backdrop-blur-md">
                  <Music className="h-3 w-3 shrink-0 text-[#39E879]" />
                  <span className="truncate font-semibold">{activeStory.audioTitle || 'Music'}</span>
                  {activeStory.audioArtist && (
                    <span className="truncate text-white/65">· {activeStory.audioArtist}</span>
                  )}
                </div>
              )}
            </div>

            {/* Body: Sticker + Reshared Text Card + Styled Text Overlay */}
            <div className={`pointer-events-none relative z-10 flex flex-1 flex-col items-center px-6 text-center text-white ${viewerTextAlignClass}`}>
              {activeStory.sticker && (
                <span className="mb-3 text-5xl drop-shadow-lg">{activeStory.sticker}</span>
              )}
              {activeStory.storyType === 'text' && activeStory.resharedText && (
                <div className="mb-3 w-full max-w-xs rounded-2xl border border-white/25 bg-black/35 p-4 backdrop-blur-md">
                  {activeStory.resharedFromAuthorUsername && (
                    <p className="mb-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-[#39E879]">
                      <Repeat2 className="h-3 w-3" aria-hidden="true" />
                      @{activeStory.resharedFromAuthorUsername}
                    </p>
                  )}
                  <p className={`${getStoryFontClass(activeStory.fontStyle)} text-xl leading-snug text-white`}>
                    <LinkifiedText text={activeStory.resharedText} variant="story" />
                  </p>
                </div>
              )}
              {activeStory.text && (
                <p
                  className={`${getStoryFontClass(activeStory.fontStyle)} ${
                    activeStory.storyType === 'text' && !activeStory.resharedText
                      ? 'text-2xl leading-snug drop-shadow'
                      : 'rounded-xl bg-black/55 px-3.5 py-2 text-sm backdrop-blur-sm'
                  }`}
                >
                  <LinkifiedText text={activeStory.text} variant="story" />
                </p>
              )}
              {activeStory.authorUid === uid && (() => {
                const ownMentions =
                  authorMentionsByStoryId[activeStory.storyId]?.usernames ??
                  activeStory.mentionedUsernames ??
                  [];
                if (ownMentions.length === 0) return null;
                return (
                  <button
                    type="button"
                    onClick={() => void openMentionsForStory(activeStory)}
                    className="pointer-events-auto mt-3 inline-flex max-w-full items-center gap-1.5 rounded-full border border-[#39E879]/45 bg-black/60 px-3 py-1 text-[11px] font-semibold text-[#39E879] backdrop-blur-sm transition hover:bg-black/80"
                    title="Only you can see who you mentioned"
                  >
                    <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span className="truncate">
                      {ownMentions.map((u) => `@${u}`).join(', ')}
                    </span>
                  </button>
                );
              })()}
              {activeStory.authorUid !== uid && activeStoryIsMentionedMe && (
                <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#39E879]/45 bg-black/65 px-3 py-1 text-[11px] font-semibold text-[#39E879] backdrop-blur-sm">
                  <AtSign className="h-3 w-3" aria-hidden="true" />
                  <span>Mentioned you</span>
                </div>
              )}
              {reactionToast && (
                <div className="mt-4 rounded-full bg-[#39E879] px-3 py-1 text-xs font-bold text-[#080D0B] shadow-lg">
                  {reactionToast}
                </div>
              )}
            </div>

            {/* Footer: Author Views/Replies OR Viewer Quick Reactions + Reply */}
            <div className="relative z-10 space-y-2.5 p-4">
              {activeStory.authorUid === uid ? (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowAuthorDrawer((v) => !v)}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-black/55 py-2.5 text-xs font-semibold text-white backdrop-blur-sm"
                  >
                    <Eye className="h-4 w-4" />
                    {views.length} views · {replies.length} replies &amp; reactions
                  </button>
                  {showAuthorDrawer && (() => {
                    const ownMentions =
                      authorMentionsByStoryId[activeStory.storyId]?.usernames ??
                      activeStory.mentionedUsernames ??
                      [];
                    return (
                      <div className="mt-2 max-h-44 overflow-y-auto rounded-xl bg-black/85 p-3 text-xs text-white">
                        <div className="mb-2 flex items-center justify-between gap-2 border-b border-white/15 pb-2">
                          <span className="inline-flex min-w-0 items-center gap-1 truncate text-[#39E879]">
                            <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span className="truncate">
                              {ownMentions.length > 0
                                ? `Private mentions: ${ownMentions.map((u) => `@${u}`).join(', ')}`
                                : 'No mentions yet (private)'}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => void openMentionsForStory(activeStory)}
                            className="shrink-0 rounded-md border border-[#39E879]/40 px-2 py-0.5 text-[10px] font-bold text-[#39E879] hover:bg-[#39E879]/15"
                          >
                            {ownMentions.length > 0 ? 'Edit' : 'Mention'}
                          </button>
                        </div>
                        {views.map((v) => (
                          <p key={v.viewerUid} className="py-1">Viewed by @{v.viewerUsername}</p>
                        ))}
                        {replies.map((r) => (
                          <p key={r.replyId} className="py-1 text-[#39E879]">
                            @{r.senderUsername}: {r.text}
                          </p>
                        ))}
                        {views.length === 0 && replies.length === 0 && (
                          <p className="text-white/60">No views or replies yet.</p>
                        )}
                      </div>
                    );
                  })()}
                </div>
              ) : (
                <>
                  {activeStoryIsMentionedMe && (
                    <button
                      type="button"
                      onClick={() => handleStartMentionBack(activeStory)}
                      className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#39E879]/65 bg-[#39E879]/25 px-4 text-xs font-bold text-[#39E879] shadow-lg backdrop-blur-md transition hover:bg-[#39E879]/35"
                    >
                      <Repeat2 className="h-4 w-4" aria-hidden="true" />
                      Add this to your update
                    </button>
                  )}
                  <div className="flex items-center justify-between gap-1 rounded-full bg-black/45 px-2.5 py-1.5 backdrop-blur-sm">
                    {STORY_QUICK_REACTIONS.map((emoji) => (
                      <button
                        key={emoji}
                        type="button"
                        onClick={() => void sendStoryReply(emoji, true)}
                        aria-label={`React with ${emoji}`}
                        className="flex h-8 w-8 items-center justify-center rounded-full text-lg transition hover:scale-125 hover:bg-white/10"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <form onSubmit={handleReply} className="flex gap-2">
                    <input
                      type="text"
                      value={replyText}
                      onChange={(e) => setReplyText(e.target.value)}
                      placeholder="Reply to this update…"
                      className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-white/25 bg-black/55 px-3.5 text-sm text-white placeholder:text-white/60 focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Send reply"
                      className="flex h-[42px] w-[42px] items-center justify-center rounded-xl bg-[#39E879] text-[#080D0B]"
                    >
                      <Send className="h-4 w-4" />
                    </button>
                  </form>
                </>
              )}
            </div>
          </div>

          {activeIndex >= 0 && activeIndex < viewerList.length - 1 && (
            <button
              type="button"
              onClick={goNextStory}
              aria-label="Next update"
              className="ml-3 hidden h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white hover:bg-white/20 sm:flex"
            >
              <ChevronRight className="h-6 w-6" />
            </button>
          )}
        </div>
      )}

      <StoryPrivacyModal
        open={privacyModalTarget !== null}
        ownerUid={uid}
        title={
          privacyModalTarget?.mode === 'story'
            ? 'Edit Who Can See'
            : privacyModalTarget?.mode === 'compose'
              ? 'Who Can See This Update'
              : 'Default Update Privacy'
        }
        contacts={contacts}
        value={
          privacyModalTarget?.mode === 'story'
            ? {
                audience: privacyModalTarget.story.audience,
                allowedUids: privacyModalTarget.story.allowedUids || [],
                excludedUids: privacyModalTarget.story.excludedUids || [],
              }
            : privacyModalTarget?.mode === 'compose'
              ? composePrivacy
              : defaultPrivacy
        }
        onClose={() => setPrivacyModalTarget(null)}
        onSave={handleSavePrivacyModal}
      />

      <StoryMentionModal
        open={mentionModalTarget !== null}
        ownerUid={uid}
        title={mentionModalTarget?.mode === 'story' ? 'Manage Mentions' : 'Mention People'}
        subtitle="Only you can see who you mention. Tagged people can mention you back."
        audience={
          mentionModalTarget?.mode === 'story'
            ? mentionModalTarget.story.audience
            : composePrivacy.audience
        }
        contacts={contacts}
        value={
          mentionModalTarget?.mode === 'story'
            ? (authorMentionsByStoryId[mentionModalTarget.story.storyId] ?? {
                uids: mentionModalTarget.story.mentionedUids || [],
                usernames: mentionModalTarget.story.mentionedUsernames || [],
              })
            : composeMentions
        }
        onClose={() => setMentionModalTarget(null)}
        onSave={handleSaveMentionModal}
      />
    </div>
  );
}
