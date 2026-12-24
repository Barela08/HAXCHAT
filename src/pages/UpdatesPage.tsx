import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
} from 'firebase/firestore';
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import {
  ChevronLeft,
  ChevronRight,
  Eye,
  Image as ImageIcon,
  Music,
  Pause,
  Play,
  Plus,
  Send,
  Trash2,
  Type,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { db, handleFirestoreError, OperationType, storage } from '../lib/firebase';
import { compressImageToDataUrl } from '../lib/media';
import {
  sanitizeFileName,
  validateAttachmentFile,
  verifyFileMagicBytes,
} from '../lib/mediaValidation';
import { checkClientRateLimit } from '../lib/rateLimit';
import { MAX_INLINE_FILE_BYTES } from '../lib/storageUpload';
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
import type { Story, StoryReply, StoryView } from '../lib/types';
import { formatRelativeTime, generateSafeId, STORY_TEXT_MAX } from '../lib/validation';

type FeedFilter = 'all' | 'image' | 'video' | 'music' | 'text';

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

/**
 * Best-effort client-side compression for short clips when cloud Storage is unavailable.
 * Scales down to <= 360px and low bitrate WebM/MP4 so clips under ~15s fit inside Firestore (<= 620 KB).
 */
async function tryCompressShortVideo(
  file: File,
  maxBytes: number,
  onProgress?: (pct: number) => void,
): Promise<{ blob: Blob; mimeType: 'video/mp4' | 'video/webm' } | null> {
  if (
    typeof document === 'undefined' ||
    typeof MediaRecorder === 'undefined' ||
    typeof HTMLCanvasElement === 'undefined'
  ) {
    return null;
  }

  const preferredMime = ['video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find((m) => {
    try {
      return MediaRecorder.isTypeSupported(m);
    } catch {
      return false;
    }
  });
  if (!preferredMime) return null;

  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('timeout')), 8000);
      video.onloadedmetadata = () => {
        window.clearTimeout(timeout);
        resolve();
      };
      video.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error('decode_error'));
      };
    });

    const duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0 || duration > 16) {
      return null;
    }

    const srcW = video.videoWidth || 360;
    const srcH = video.videoHeight || 640;
    const scale = Math.min(1, 360 / Math.max(srcW, srcH));
    const width = Math.max(2, Math.round((srcW * scale) / 2) * 2);
    const height = Math.max(2, Math.round((srcH * scale) / 2) * 2);

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx || typeof canvas.captureStream !== 'function') return null;

    const targetBitsPerSec = Math.max(
      120_000,
      Math.min(450_000, Math.floor(((maxBytes * 0.85 * 8) / duration))),
    );

    const stream = canvas.captureStream(15);
    const recorder = new MediaRecorder(stream, {
      mimeType: preferredMime,
      videoBitsPerSecond: targetBitsPerSec,
    });
    const chunks: BlobPart[] = [];
    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const done = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: preferredMime.split(';')[0] }));
      recorder.onerror = () => reject(new Error('record_error'));
    });

    recorder.start(200);
    await video.play();

    let rafId = 0;
    const drawFrame = () => {
      if (!video.paused && !video.ended) {
        ctx.drawImage(video, 0, 0, width, height);
        if (onProgress && duration > 0) {
          onProgress(Math.min(90, Math.round((video.currentTime / duration) * 90)));
        }
        rafId = window.requestAnimationFrame(drawFrame);
      }
    };
    drawFrame();

    await new Promise<void>((resolve) => {
      const safety = window.setTimeout(() => resolve(), Math.ceil((duration + 2) * 1000));
      video.onended = () => {
        window.clearTimeout(safety);
        resolve();
      };
    });
    window.cancelAnimationFrame(rafId);
    if (recorder.state !== 'inactive') recorder.stop();

    const compressed = await done;
    if (compressed.size === 0 || compressed.size > maxBytes) return null;
    const baseMime = preferredMime.split(';')[0] === 'video/mp4' ? 'video/mp4' : 'video/webm';
    return { blob: compressed, mimeType: baseMime };
  } catch {
    return null;
  } finally {
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
  }
}

export function UpdatesPage() {
  const { user, profile } = useAuth();
  const location = useLocation();
  const { storyId: paramStoryId } = useParams<{ storyId?: string }>();
  const [stories, setStories] = useState<Story[]>([]);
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

  // Create state (minimal: Photo/Video or Text only)
  const [storyType, setStoryType] = useState<'text' | 'image' | 'video'>('text');
  const [text, setText] = useState('');
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoPreviewError, setVideoPreviewError] = useState(false);
  const [videoDurationSec, setVideoDurationSec] = useState(0);
  const [uploadStatusLabel, setUploadStatusLabel] = useState('');

  const [uploadPct, setUploadPct] = useState<number>(0);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Viewer state
  const [activeStory, setActiveStory] = useState<Story | null>(null);
  const [progress, setProgress] = useState(0);
  const [isPaused, setIsPaused] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [views, setViews] = useState<StoryView[]>([]);
  const [replies, setReplies] = useState<StoryReply[]>([]);
  const [replyText, setReplyText] = useState('');
  const [reactionToast, setReactionToast] = useState<string | null>(null);
  const [showAuthorDrawer, setShowAuthorDrawer] = useState(false);

  const mediaInputRef = useRef<HTMLInputElement>(null);
  const viewerVideoRef = useRef<HTMLVideoElement | null>(null);
  const viewerAudioRef = useRef<HTMLAudioElement | null>(null);
  const viewerPresetRef = useRef<PresetAudioHandle | null>(null);
  const elapsedMsRef = useRef<number>(0);

  const uid = user?.uid || '';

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
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    };
  }, [stopViewerMusic, videoPreviewUrl]);

  // Subscribe to visible stories (public everyone + user's own private stories)
  useEffect(() => {
    if (!uid) return;
    const nowMs = Date.now();
    const publicQ = query(
      collection(db, 'stories'),
      where('audience', '==', 'everyone'),
      orderBy('createdAt', 'desc'),
      limit(35),
    );
    const mineQ = query(
      collection(db, 'stories'),
      where('authorUid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(20),
    );

    let pubDocs: Story[] = [];
    let myDocs: Story[] = [];
    const merge = () => {
      const map = new Map<string, Story>();
      [...pubDocs, ...myDocs].forEach((s) => {
        const expMs = s.expiresAt?.toMillis() ?? nowMs + 1000;
        if (expMs > Date.now()) {
          map.set(s.storyId, s);
        }
      });
      const sorted = Array.from(map.values()).sort(
        (a, b) => (b.createdAt?.toMillis() ?? 0) - (a.createdAt?.toMillis() ?? 0),
      );
      setStories(sorted);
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
    const unsubMine = onSnapshot(
      mineQ,
      (snap) => {
        myDocs = snap.docs.map((d) => d.data() as Story);
        merge();
      },
      () => {
        merge();
      },
    );
    return () => {
      unsubPub();
      unsubMine();
    };
  }, [uid]);

  useEffect(() => {
    if (!paramStoryId || stories.length === 0) return;
    const match = stories.find((s) => s.storyId === paramStoryId);
    if (match) setActiveStory(match);
  }, [paramStoryId, stories]);

  const activeStoryList = useMemo(() => {
    return stories.filter((s) => {
      if (feedFilter === 'all') return true;
      if (feedFilter === 'music') return Boolean(s.audioUrl);
      return s.storyType === feedFilter;
    });
  }, [stories, feedFilter]);

  const activeIndex = useMemo(() => {
    if (!activeStory) return -1;
    return stories.findIndex((s) => s.storyId === activeStory.storyId);
  }, [activeStory, stories]);

  const goPrevStory = useCallback(() => {
    if (activeIndex > 0) setActiveStory(stories[activeIndex - 1]);
  }, [activeIndex, stories]);

  const goNextStory = useCallback(() => {
    if (activeIndex >= 0 && activeIndex < stories.length - 1) {
      setActiveStory(stories[activeIndex + 1]);
    } else {
      setActiveStory(null);
    }
  }, [activeIndex, stories]);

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
    setProgress(0);
    elapsedMsRef.current = 0;
    setIsPaused(false);
    setShowAuthorDrawer(false);
    setReactionToast(null);
    setViews([]);
    setReplies([]);

    if (activeStory.authorUid !== uid) {
      void setDoc(doc(db, 'stories', activeStory.storyId, 'views', uid), {
        viewerUid: uid,
        viewerUsername: profile.username,
        viewerDisplayName: profile.displayName,
        viewedAt: serverTimestamp(),
      }).catch(() => {});
    } else {
      void getDocs(query(collection(db, 'stories', activeStory.storyId, 'views'), limit(50))).then((snap) => {
        setViews(snap.docs.map((d) => d.data() as StoryView));
      });
      void getDocs(query(collection(db, 'stories', activeStory.storyId, 'replies'), limit(50))).then((snap) => {
        setReplies(snap.docs.map((d) => d.data() as StoryReply));
      });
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
    if (viewerVideoRef.current) {
      viewerVideoRef.current.muted = isMuted;
      if (isPaused) {
        viewerVideoRef.current.pause();
      } else {
        void viewerVideoRef.current.play().catch(() => {});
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
        goNextStory();
      }
    }, 80);
    return () => clearInterval(timer);
  }, [activeStory, isPaused, goNextStory]);

  const clearVideoSelection = () => {
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(null);
    setVideoPreviewUrl(null);
    setVideoPreviewError(false);
    setVideoDurationSec(0);
  };

  const resetCreateForm = () => {
    setCreateStep('choose');
    setStoryType('text');
    setText('');
    setImageDataUrl(null);
    clearVideoSelection();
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

  const handleImagePick = async (file: File | undefined) => {
    if (!file) return;
    setCreateError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, 960, 0.72, 340000);
      clearVideoSelection();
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
    setVideoDurationSec(0);
    const check = validateAttachmentFile(file, 'video');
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
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setImageDataUrl(null);
    setStoryType('video');
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setCreateStep('compose');
    setShowCreate(true);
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

  const uploadMediaToStorage = (
    storyId: string,
    file: File,
    contentType: string,
  ): Promise<{ downloadUrl: string; storagePath: string }> => {
    const safeName = sanitizeFileName(file.name);
    const storagePath = `users/${uid}/stories/${storyId}_video_${safeName}`;
    const storageRef = ref(storage, storagePath);
    const task = uploadBytesResumable(storageRef, file, { contentType });

    return new Promise((resolve, reject) => {
      task.on(
        'state_changed',
        (snap) => {
          if (snap.totalBytes > 0) {
            setUploadPct(Math.round((snap.bytesTransferred / snap.totalBytes) * 100));
          }
        },
        (err) => {
          reject(err);
        },
        async () => {
          try {
            const downloadUrl = await getDownloadURL(task.snapshot.ref);
            resolve({ downloadUrl, storagePath });
          } catch (err) {
            reject(err);
          }
        },
      );
    });
  };

  const handleCreateStory = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    setCreateError(null);
    const rl = checkClientRateLimit('story_create', uid);
    if (!rl.allowed) {
      return setCreateError(rl.message || 'Too many updates posted recently. Please wait.');
    }
    if (storyType === 'text' && !text.trim()) {
      return setCreateError('Enter text for your update.');
    }
    if (storyType === 'image' && !imageDataUrl) {
      return setCreateError('Select a photo to upload.');
    }
    if (storyType === 'video' && !videoFile) {
      return setCreateError('Select a video (MP4, WebM, or MOV) to upload.');
    }

    setCreating(true);
    setUploadPct(0);
    const storyId = generateSafeId('sty');
    const expiresAt = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
    const bgPreset = STORY_BACKGROUNDS[0];

    try {
      const payload: Record<string, unknown> = {
        storyId,
        authorUid: uid,
        authorUsername: profile.username,
        authorDisplayName: profile.displayName,
        authorPhotoURL: profile.photoURL || '',
        storyType,
        text: text.trim().slice(0, STORY_TEXT_MAX),
        backgroundColor: bgPreset.solidColor,
        gradient: bgPreset.id,
        fontStyle: 'display',
        mediaFilter: 'none',
        textPosition: storyType === 'text' ? 'center' : 'bottom',
        durationSec: 7,
        audience: 'everyone',
        expiresAt,
        createdAt: serverTimestamp(),
      };

      if (storyType === 'image' && imageDataUrl) {
        payload.imageDataUrl = imageDataUrl;
      }

      if (storyType === 'video' && videoFile) {
        const vMime = normalizeStoryVideoMime(videoFile);
        payload.mediaMimeType = vMime;
        if (videoFile.size <= MAX_INLINE_FILE_BYTES) {
          setUploadStatusLabel('Uploading…');
          setUploadPct(70);
          payload.videoUrl = await readBlobAsDataUrl(videoFile, vMime);
          setUploadPct(100);
        } else {
          setUploadStatusLabel('Uploading video…');
          try {
            const uploadedVideo = await uploadMediaToStorage(storyId, videoFile, vMime);
            payload.videoUrl = uploadedVideo.downloadUrl;
            payload.storagePath = uploadedVideo.storagePath;
          } catch (storageErr) {
            if (!isStorageUnavailableError(storageErr)) {
              throw storageErr;
            }
            // Storage is not enabled/configured on this project yet: try auto-compressing short clips so they still publish!
            setUploadStatusLabel('Compressing video…');
            setUploadPct(10);
            const compressed = await tryCompressShortVideo(
              videoFile,
              MAX_INLINE_FILE_BYTES,
              (pct) => setUploadPct(pct),
            );
            if (compressed) {
              payload.mediaMimeType = compressed.mimeType;
              payload.videoUrl = await readBlobAsDataUrl(compressed.blob, compressed.mimeType);
              setUploadPct(100);
            } else {
              throw new Error(
                `This video (${formatFileSize(videoFile.size)}) couldn't be uploaded because cloud video storage is not enabled yet. Please pick a shorter clip (under 620 KB) or a photo — it will publish right away.`,
              );
            }
          }
        }
      }

      setUploadStatusLabel('Publishing…');
      await setDoc(doc(db, 'stories', storyId), payload);
      setShowCreate(false);
      resetCreateForm();
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code?: unknown }).code)
          : '';
      if (code === 'permission-denied') {
        setCreateError(
          'Publishing video updates requires the latest database rules to be published in Firebase Console.',
        );
      } else if (isStorageUnavailableError(err)) {
        setCreateError(
          'Cloud video storage is not active yet. Please pick a shorter video clip (under 620 KB) or a photo to publish immediately.',
        );
      } else {
        setCreateError(err instanceof Error ? err.message : 'Unable to publish update.');
      }
    } finally {
      setCreating(false);
      setUploadPct(0);
      setUploadStatusLabel('');
    }
  };

  const handleDeleteStory = async (story: Story) => {
    if (story.authorUid !== uid) return;
    try {
      await deleteDoc(doc(db, 'stories', story.storyId));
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

  const myStories = activeStoryList.filter((s) => s.authorUid === uid);
  const otherStories = activeStoryList.filter((s) => s.authorUid !== uid);

  const viewerTextAlignClass =
    activeStory?.textPosition === 'top'
      ? 'justify-start pt-4'
      : activeStory?.textPosition === 'bottom'
        ? 'justify-end pb-4'
        : 'justify-center';

  const renderStoryCard = (s: Story, isMine: boolean) => {
    const bgStyle =
      s.storyType === 'text' ? getStoryBackgroundStyle(s.gradient, s.backgroundColor) : '#080D0B';
    const filterCss = getStoryFilterCss(s.mediaFilter);
    const fontCls = getStoryFontClass(s.fontStyle);

    return (
      <button
        key={s.storyId}
        type="button"
        onClick={() => setActiveStory(s)}
        style={{ background: bgStyle }}
        className="group relative flex aspect-[3/4] flex-col justify-between overflow-hidden rounded-2xl border border-[var(--border)] p-3.5 text-left text-white transition hover:scale-[1.01] hover:border-[var(--accent)]"
      >
        {s.storyType === 'image' && s.imageDataUrl && (
          <img
            src={s.imageDataUrl}
            alt={isMine ? 'Your update' : `${s.authorDisplayName}'s update`}
            style={{ filter: filterCss }}
            className="absolute inset-0 h-full w-full object-cover transition duration-300 group-hover:scale-105"
          />
        )}
        {s.storyType === 'video' && s.videoUrl && (
          <video
            src={s.videoUrl}
            muted
            playsInline
            preload="metadata"
            style={{ filter: filterCss }}
            className="absolute inset-0 h-full w-full object-cover"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/35" />

        <div className="relative z-10 flex items-center justify-between gap-2">
          {isMine ? (
            <span className="rounded-md bg-black/45 px-1.5 py-0.5 text-[10px] font-medium backdrop-blur-sm">
              {s.audience === 'private' ? 'Only you' : 'Everyone'}
            </span>
          ) : (
            <div className="flex min-w-0 items-center gap-1.5">
              <Avatar name={s.authorDisplayName} photoURL={s.authorPhotoURL} size="xs" />
              <span className="truncate text-xs font-semibold drop-shadow">{s.authorDisplayName}</span>
            </div>
          )}
          <div className="flex shrink-0 items-center gap-1">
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
          {s.text && (
            <p className={`line-clamp-3 text-sm leading-snug drop-shadow ${s.storyType === 'text' ? fontCls : 'font-medium'}`}>
              {s.text}
            </p>
          )}
          {s.audioTitle && (
            <p className="inline-flex max-w-full items-center gap-1 rounded-full bg-black/50 px-2 py-0.5 text-[10px] font-medium text-[#7AEFF8] backdrop-blur-sm">
              <Music className="h-2.5 w-2.5 shrink-0" />
              <span className="truncate">{s.audioTitle}</span>
            </p>
          )}
          <p className="font-mono-tabular text-[10px] opacity-80">
            {formatRelativeTime(s.createdAt?.toMillis())}
          </p>
        </div>
      </button>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)]">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div>
          <h1 className="font-display text-xl font-bold tracking-tight">Updates</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Share 24-hour photos, videos, or text
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateChooser}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Update
        </button>
      </header>

      <input
        ref={mediaInputRef}
        type="file"
        accept="image/*,video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov"
        className="hidden"
        onChange={(e) => void handleUnifiedMediaPick(e.target.files?.[0])}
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

          {stories.slice(0, 14).map((s) => (
            <button
              key={`ring_${s.storyId}`}
              type="button"
              onClick={() => setActiveStory(s)}
              className="flex shrink-0 flex-col items-center gap-1.5 text-center"
            >
              <div className="relative rounded-full bg-gradient-to-tr from-[#39E879] via-[#14D9B0] to-[#00C8D7] p-[2.5px] transition hover:scale-105">
                <div className="rounded-full bg-[var(--bg)] p-[2px]">
                  <Avatar name={s.authorDisplayName} photoURL={s.authorPhotoURL} size="md" />
                </div>
                {s.storyType === 'video' && (
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--bg)] bg-[#39E879] text-[#080D0B]">
                    <Play className="h-2.5 w-2.5 fill-current" />
                  </span>
                )}
              </div>
              <span className="w-16 truncate text-[11px] font-medium text-[var(--text-muted)]">
                {s.authorUid === uid ? 'You' : s.authorDisplayName.split(' ')[0]}
              </span>
            </button>
          ))}
        </section>

        {/* Feed Filter Switcher */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-[var(--border-subtle)] pb-3">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'image', label: 'Photos' },
              { id: 'video', label: 'Videos' },
              { id: 'text', label: 'Text' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFeedFilter(tab.id)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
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
        <section>
          <h2 className="mb-3 text-sm font-semibold text-[var(--text-muted)]">Your updates</h2>
          {myStories.length === 0 ? (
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
              {myStories.map((s) => renderStoryCard(s, true))}
            </div>
          )}
        </section>

        {/* Recent Updates */}
        <section>
          <h2 className="mb-3 text-sm font-semibold text-[var(--text-muted)]">Recent updates</h2>
          {loading ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {[1, 2, 3, 4].map((n) => (
                <div key={n} className="aspect-[3/4] animate-pulse rounded-2xl bg-[var(--surface)]" />
              ))}
            </div>
          ) : otherStories.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--surface)] p-10 text-center">
              <p className="font-display text-base font-semibold">No matching updates yet</p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Public photos, videos, music stories, and text updates will show up here.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
              {otherStories.map((s) => renderStoryCard(s, false))}
            </div>
          )}
        </section>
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
              <h2 className="font-display text-lg font-bold">Add Update</h2>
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

            <div className="space-y-2.5">
              <button
                type="button"
                onClick={() => mediaInputRef.current?.click()}
                className="flex min-h-[60px] w-full items-center gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-left transition hover:border-[var(--accent)]"
              >
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/15 text-[var(--accent)]">
                  <ImageIcon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-[var(--text)]">Photo or Video</p>
                  <p className="text-xs text-[var(--text-muted)]">Select from your phone or computer</p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => {
                  clearVideoSelection();
                  setImageDataUrl(null);
                  setCreateError(null);
                  setStoryType('text');
                  setCreateStep('compose');
                }}
                className="flex min-h-[60px] w-full items-center gap-3.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-left transition hover:border-[var(--accent)]"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleCreateStory}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setCreateError(null);
                    setCreateStep('choose');
                  }}
                  aria-label="Back"
                  className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <h2 className="font-display text-lg font-bold">
                  {storyType === 'image' ? 'Photo Update' : storyType === 'video' ? 'Video Update' : 'Text Update'}
                </h2>
              </div>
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

            {storyType === 'image' && (
              <div className="space-y-2.5">
                {imageDataUrl ? (
                  <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-black">
                    <img src={imageDataUrl} alt="Selected preview" className="max-h-72 w-full object-contain" />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => mediaInputRef.current?.click()}
                    className="flex h-44 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg)] text-xs text-[var(--text-muted)] hover:border-[var(--accent)]"
                  >
                    <ImageIcon className="h-7 w-7" />
                    <span>Tap to select a photo</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 text-xs font-semibold hover:border-[var(--accent)]"
                >
                  Change Photo / Video
                </button>
              </div>
            )}

            {storyType === 'video' && (
              <div className="space-y-2.5">
                {videoPreviewUrl && !videoPreviewError ? (
                  <div className="relative overflow-hidden rounded-2xl border border-[var(--border)] bg-black">
                    <video
                      key={videoPreviewUrl}
                      src={videoPreviewUrl}
                      controls
                      muted
                      playsInline
                      preload="metadata"
                      onLoadedMetadata={(e) => {
                        const vid = e.currentTarget;
                        if (Number.isFinite(vid.duration) && vid.duration > 0) {
                          setVideoDurationSec(vid.duration);
                          try {
                            if (vid.currentTime === 0) vid.currentTime = Math.min(0.1, vid.duration / 10);
                          } catch {
                            // ignore seek errors on streaming blobs
                          }
                        }
                      }}
                      onError={() => setVideoPreviewError(true)}
                      className="max-h-72 w-full bg-black object-contain"
                    />
                  </div>
                ) : videoPreviewUrl && videoPreviewError ? (
                  <div className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg)] px-4 text-center">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--accent)]">
                      <Video className="h-5 w-5" />
                    </span>
                    <p className="max-w-full truncate text-xs font-semibold text-[var(--text)]">
                      {videoFile?.name || 'Selected video'}
                    </p>
                    <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
                      Preview isn&apos;t supported for this video format on your browser. Use a standard MP4/WebM clip for best playback.
                    </p>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => mediaInputRef.current?.click()}
                    className="flex h-44 w-full flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg)] text-xs text-[var(--text-muted)] hover:border-[var(--accent)]"
                  >
                    <Video className="h-7 w-7" />
                    <span>Tap to select a video</span>
                  </button>
                )}

                {videoFile && (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-[var(--text-muted)]">
                    <span className="font-mono-tabular">
                      {formatFileSize(videoFile.size)}
                      {videoDurationSec > 0 ? ` · ${formatClipDuration(videoDurationSec)}` : ''}
                    </span>
                    {videoFile.size > MAX_INLINE_FILE_BYTES && (
                      <span className="text-amber-400">
                        Large clip — auto-compresses if short
                      </span>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => mediaInputRef.current?.click()}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 text-xs font-semibold hover:border-[var(--accent)]"
                >
                  Change Photo / Video
                </button>
              </div>
            )}

            <textarea
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder={storyType === 'text' ? 'Write your update…' : 'Add a caption (optional)…'}
              maxLength={STORY_TEXT_MAX}
              rows={storyType === 'text' ? 5 : 2}
              autoFocus={storyType === 'text'}
              className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />

            {createError && (
              <p role="alert" className="rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">
                {createError}
              </p>
            )}

            <button
              type="submit"
              disabled={creating}
              className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {creating
                ? uploadPct > 0
                  ? `${uploadStatusLabel || 'Uploading…'} ${uploadPct}%`
                  : uploadStatusLabel || 'Publishing…'
                : 'Publish'}
            </button>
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
            style={{
              background:
                activeStory.storyType === 'text'
                  ? getStoryBackgroundStyle(activeStory.gradient, activeStory.backgroundColor)
                  : '#080D0B',
            }}
            className="relative flex h-full max-h-[700px] w-full max-w-sm flex-col overflow-hidden rounded-3xl border border-white/15"
          >
            {activeStory.storyType === 'image' && activeStory.imageDataUrl && (
              <img
                src={activeStory.imageDataUrl}
                alt="Update media"
                style={{ filter: getStoryFilterCss(activeStory.mediaFilter) }}
                className="absolute inset-0 h-full w-full object-cover"
              />
            )}
            {activeStory.storyType === 'video' && activeStory.videoUrl && (
              <video
                ref={viewerVideoRef}
                src={activeStory.videoUrl}
                autoPlay
                playsInline
                muted={isMuted}
                style={{ filter: getStoryFilterCss(activeStory.mediaFilter) }}
                onTimeUpdate={(e) => {
                  const dur = e.currentTarget.duration;
                  if (Number.isFinite(dur) && dur > 0) {
                    setProgress(Math.min(100, (e.currentTarget.currentTime / dur) * 100));
                  }
                }}
                onEnded={goNextStory}
                className="absolute inset-0 h-full w-full bg-black object-contain"
              />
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

            {/* Left / Right Invisible Tap Zones for mobile navigation */}
            <button
              type="button"
              aria-label="Previous"
              onClick={goPrevStory}
              className="absolute inset-y-20 left-0 z-[5] w-1/4"
            />
            <button
              type="button"
              aria-label="Next"
              onClick={goNextStory}
              className="absolute inset-y-20 right-0 z-[5] w-1/4"
            />

            {/* Header: Multi-segment Progress + Author + Controls */}
            <div className="relative z-10 p-4">
              <div className="flex gap-1">
                <div className="h-1 flex-1 overflow-hidden rounded-full bg-white/25">
                  <div className="h-full bg-[#39E879] transition-[width] duration-75" style={{ width: `${progress}%` }} />
                </div>
              </div>

              <div className="mt-3 flex items-center justify-between gap-2 text-white">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Avatar name={activeStory.authorDisplayName} photoURL={activeStory.authorPhotoURL} size="xs" />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold">{activeStory.authorDisplayName}</p>
                    <p className="truncate text-[10px] opacity-80">
                      @{activeStory.authorUsername} · {formatRelativeTime(activeStory.createdAt?.toMillis())}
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
                      onClick={() => setIsMuted((m) => !m)}
                      aria-label={isMuted ? 'Unmute' : 'Mute'}
                      className="rounded-lg p-2 hover:bg-white/15"
                    >
                      {isMuted ? <VolumeX className="h-4 w-4 text-rose-400" /> : <Volume2 className="h-4 w-4" />}
                    </button>
                  )}
                  {activeStory.authorUid === uid && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteStory(activeStory)}
                      aria-label="Delete update"
                      className="rounded-lg p-2 hover:bg-white/15"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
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

            {/* Body: Sticker + Styled Text Overlay */}
            <div className={`pointer-events-none relative z-10 flex flex-1 flex-col items-center px-6 text-center text-white ${viewerTextAlignClass}`}>
              {activeStory.sticker && (
                <span className="mb-3 text-5xl drop-shadow-lg">{activeStory.sticker}</span>
              )}
              {activeStory.text && (
                <p
                  className={`${getStoryFontClass(activeStory.fontStyle)} ${
                    activeStory.storyType === 'text'
                      ? 'text-2xl leading-snug drop-shadow'
                      : 'rounded-xl bg-black/55 px-3.5 py-2 text-sm backdrop-blur-sm'
                  }`}
                >
                  {activeStory.text}
                </p>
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
                  {showAuthorDrawer && (
                    <div className="mt-2 max-h-40 overflow-y-auto rounded-xl bg-black/85 p-3 text-xs text-white">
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
                  )}
                </div>
              ) : (
                <>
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
                      className="min-h-[42px] flex-1 rounded-xl border border-white/25 bg-black/55 px-3.5 text-sm text-white placeholder:text-white/60 focus:outline-none"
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

          {activeIndex >= 0 && activeIndex < stories.length - 1 && (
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
    </div>
  );
}
