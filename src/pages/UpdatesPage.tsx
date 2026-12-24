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
  Palette,
  Pause,
  Play,
  Plus,
  Send,
  Smile,
  Square,
  Trash2,
  Type,
  Upload,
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
  formatDurationSeconds,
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
  normalizeStoryAudioMime,
  startPresetTrack,
  STORY_BACKGROUNDS,
  STORY_FILTERS,
  STORY_FONTS,
  STORY_MUSIC_TRACKS,
  STORY_QUICK_REACTIONS,
  STORY_STICKERS,
  type PresetAudioHandle,
  type StoryBackgroundId,
  type StoryFilterId,
  type StoryFontId,
  type StoryTextPosition,
} from '../lib/storyStudio';
import type { Story, StoryReply, StoryView } from '../lib/types';
import { formatRelativeTime, generateSafeId, STORY_TEXT_MAX } from '../lib/validation';

const MAX_INLINE_AUDIO_BYTES = 320 * 1024;
const MAX_INLINE_VIDEO_WITH_AUDIO_BYTES = 360 * 1024;

type FeedFilter = 'all' | 'image' | 'video' | 'music' | 'text';
type StudioTool = 'style' | 'music' | 'stickers';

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

function cleanFileTitle(name: string): string {
  return name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 60) || 'Custom Track';
}

export function UpdatesPage() {
  const { user, profile } = useAuth();
  const location = useLocation();
  const { storyId: paramStoryId } = useParams<{ storyId?: string }>();
  const [stories, setStories] = useState<Story[]>([]);
  const [loading, setLoading] = useState(true);
  const [feedFilter, setFeedFilter] = useState<FeedFilter>('all');
  const [showCreate, setShowCreate] = useState(location.pathname.endsWith('/create'));

  useEffect(() => {
    if (location.pathname.endsWith('/create')) {
      setShowCreate(true);
    }
  }, [location.pathname]);

  // Create Studio state
  const [storyType, setStoryType] = useState<'text' | 'image' | 'video'>('text');
  const [studioTool, setStudioTool] = useState<StudioTool>('style');
  const [text, setText] = useState('');
  const [gradientId, setGradientId] = useState<StoryBackgroundId>('emerald');
  const [fontStyle, setFontStyle] = useState<StoryFontId>('display');
  const [mediaFilter, setMediaFilter] = useState<StoryFilterId>('none');
  const [textPosition, setTextPosition] = useState<StoryTextPosition>('center');
  const [sticker, setSticker] = useState<string>('');
  const [durationSec, setDurationSec] = useState<number>(7);
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoPreviewUrl, setVideoPreviewUrl] = useState<string | null>(null);
  const [videoDuration, setVideoDuration] = useState<number>(0);

  // Music / Song state
  const [selectedPresetMusic, setSelectedPresetMusic] = useState<string>('');
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [audioPreviewUrl, setAudioPreviewUrl] = useState<string | null>(null);
  const [audioTitle, setAudioTitle] = useState<string>('');
  const [audioArtist, setAudioArtist] = useState<string>('');
  const [audioStartSec, setAudioStartSec] = useState<number>(0);
  const [audioDuration, setAudioDuration] = useState<number>(0);
  const [previewingTrackId, setPreviewingTrackId] = useState<string | null>(null);
  const previewPresetRef = useRef<PresetAudioHandle | null>(null);
  const previewAudioElRef = useRef<HTMLAudioElement | null>(null);

  const [uploadPct, setUploadPct] = useState<number>(0);
  const [audience, setAudience] = useState<'everyone' | 'private'>('everyone');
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

  const fileRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const audioInputRef = useRef<HTMLInputElement>(null);
  const viewerVideoRef = useRef<HTMLVideoElement | null>(null);
  const viewerAudioRef = useRef<HTMLAudioElement | null>(null);
  const viewerPresetRef = useRef<PresetAudioHandle | null>(null);
  const elapsedMsRef = useRef<number>(0);

  const uid = user?.uid || '';

  const stopComposerMusicPreview = useCallback(() => {
    if (previewPresetRef.current) {
      previewPresetRef.current.stop();
      previewPresetRef.current = null;
    }
    if (previewAudioElRef.current) {
      previewAudioElRef.current.pause();
      previewAudioElRef.current.currentTime = 0;
      previewAudioElRef.current = null;
    }
    setPreviewingTrackId(null);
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
      stopComposerMusicPreview();
      stopViewerMusic();
      if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
      if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    };
  }, [stopComposerMusicPreview, stopViewerMusic, videoPreviewUrl, audioPreviewUrl]);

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
    setVideoDuration(0);
    if (videoInputRef.current) videoInputRef.current.value = '';
  };

  const clearAudioSelection = () => {
    stopComposerMusicPreview();
    if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    setAudioFile(null);
    setAudioPreviewUrl(null);
    setSelectedPresetMusic('');
    setAudioTitle('');
    setAudioArtist('');
    setAudioStartSec(0);
    setAudioDuration(0);
    if (audioInputRef.current) audioInputRef.current.value = '';
  };

  const resetCreateForm = () => {
    stopComposerMusicPreview();
    setStoryType('text');
    setStudioTool('style');
    setText('');
    setGradientId('emerald');
    setFontStyle('display');
    setMediaFilter('none');
    setTextPosition('center');
    setSticker('');
    setDurationSec(7);
    setImageDataUrl(null);
    clearVideoSelection();
    clearAudioSelection();
    setUploadPct(0);
    setCreateError(null);
  };

  const handleImagePick = async (file: File | undefined) => {
    if (!file) return;
    setCreateError(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, 960, 0.72, 340000);
      setImageDataUrl(dataUrl);
      setTextPosition('bottom');
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to process photo.');
    }
  };

  const handleVideoPick = async (file: File | undefined) => {
    if (!file) return;
    setCreateError(null);
    const check = validateAttachmentFile(file, 'video');
    if (!check.valid) {
      setCreateError(check.error || 'Unsupported video file.');
      return;
    }
    const magic = await verifyFileMagicBytes(file, 'video');
    if (!magic.valid) {
      setCreateError(magic.error || 'Video failed security check.');
      return;
    }
    if (videoPreviewUrl) URL.revokeObjectURL(videoPreviewUrl);
    setVideoFile(file);
    setVideoPreviewUrl(URL.createObjectURL(file));
    setVideoDuration(0);
    setTextPosition('bottom');
  };

  const handleAudioPick = async (file: File | undefined) => {
    if (!file) return;
    setCreateError(null);
    const check = validateAttachmentFile(file, 'audio');
    if (!check.valid) {
      setCreateError(check.error || 'Unsupported song file. Use MP3, WAV, M4A, OGG, or WebM.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setCreateError('Song file must be 15 MB or smaller.');
      return;
    }
    stopComposerMusicPreview();
    if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
    const url = URL.createObjectURL(file);
    setSelectedPresetMusic('');
    setAudioFile(file);
    setAudioPreviewUrl(url);
    setAudioTitle(cleanFileTitle(file.name));
    setAudioArtist('Uploaded Song');
    setAudioStartSec(0);
    setAudioDuration(0);
    if (storyType !== 'video') setDurationSec(15);
  };

  const togglePresetPreview = (trackId: string) => {
    if (previewingTrackId === trackId) {
      stopComposerMusicPreview();
      return;
    }
    stopComposerMusicPreview();
    if (isPresetAudioUrl(trackId)) {
      previewPresetRef.current = startPresetTrack(trackId, false);
      setPreviewingTrackId(trackId);
    } else if (audioPreviewUrl && trackId === 'custom_upload') {
      const el = new Audio(audioPreviewUrl);
      el.currentTime = Math.max(0, audioStartSec);
      el.onended = () => setPreviewingTrackId(null);
      previewAudioElRef.current = el;
      void el.play().catch(() => {});
      setPreviewingTrackId('custom_upload');
    }
  };

  const uploadMediaToStorage = (
    storyId: string,
    file: File,
    contentType: string,
    prefix: 'video' | 'audio',
  ): Promise<{ downloadUrl: string; storagePath: string }> => {
    const safeName = sanitizeFileName(file.name);
    const storagePath = `users/${uid}/stories/${storyId}_${prefix}_${safeName}`;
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
          const code =
            typeof err === 'object' && err !== null && 'code' in err
              ? String((err as { code?: unknown }).code)
              : '';
          if (
            code === 'storage/bucket-not-found' ||
            code === 'storage/project-not-found' ||
            code === 'storage/unauthorized'
          ) {
            reject(
              new Error(
                prefix === 'audio'
                  ? 'Large songs need cloud storage rules enabled. Pick a built-in song or an audio clip under 320 KB.'
                  : 'Large videos need cloud storage rules enabled. Select a short clip under 620 KB to publish immediately.',
              ),
            );
            return;
          }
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
    stopComposerMusicPreview();
    const rl = checkClientRateLimit('story_create', uid);
    if (!rl.allowed) {
      return setCreateError(rl.message || 'Too many updates posted recently. Please wait.');
    }
    if (storyType === 'text' && !text.trim() && !sticker) {
      return setCreateError('Enter text or add a sticker for your update.');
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
    const bgPreset = STORY_BACKGROUNDS.find((b) => b.id === gradientId) || STORY_BACKGROUNDS[0];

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
        gradient: gradientId,
        fontStyle,
        mediaFilter,
        textPosition,
        durationSec: Math.max(3, Math.min(120, Math.round(durationSec))),
        audience,
        expiresAt,
        createdAt: serverTimestamp(),
      };

      if (sticker) {
        payload.sticker = sticker.slice(0, 16);
      }

      if (storyType === 'image' && imageDataUrl) {
        payload.imageDataUrl = imageDataUrl;
      }

      const willInlineAudio = Boolean(audioFile && audioFile.size <= MAX_INLINE_AUDIO_BYTES);

      // Handle Music / Song attachment
      if (selectedPresetMusic) {
        const track = STORY_MUSIC_TRACKS.find((t) => t.id === selectedPresetMusic);
        if (track) {
          payload.audioUrl = track.id;
          payload.audioTitle = track.title;
          payload.audioArtist = track.artist;
          payload.audioStartSec = 0;
        }
      } else if (audioFile) {
        const aMime = normalizeStoryAudioMime(audioFile);
        payload.audioTitle = (audioTitle.trim() || cleanFileTitle(audioFile.name)).slice(0, 80);
        payload.audioArtist = (audioArtist.trim() || 'Uploaded Song').slice(0, 60);
        payload.audioStartSec = Math.max(0, Math.min(3600, Math.floor(audioStartSec)));
        if (willInlineAudio) {
          setUploadPct(35);
          payload.audioUrl = await readBlobAsDataUrl(audioFile, aMime);
        } else {
          const uploadedAudio = await uploadMediaToStorage(storyId, audioFile, aMime, 'audio');
          payload.audioUrl = uploadedAudio.downloadUrl;
          payload.audioStoragePath = uploadedAudio.storagePath;
        }
      }

      // Handle Video upload (aware of combined document size budget when inline song is attached)
      if (storyType === 'video' && videoFile) {
        const vMime = normalizeStoryVideoMime(videoFile);
        payload.mediaMimeType = vMime;
        const inlineLimit = willInlineAudio ? MAX_INLINE_VIDEO_WITH_AUDIO_BYTES : MAX_INLINE_FILE_BYTES;
        if (videoFile.size <= inlineLimit) {
          setUploadPct(70);
          payload.videoUrl = await readBlobAsDataUrl(videoFile, vMime);
          setUploadPct(100);
        } else {
          const uploadedVideo = await uploadMediaToStorage(storyId, videoFile, vMime, 'video');
          payload.videoUrl = uploadedVideo.downloadUrl;
          payload.storagePath = uploadedVideo.storagePath;
        }
      }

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
          'Publishing rich updates (video, songs, filters & stickers) requires the latest Firestore rules to be published in Firebase Console.',
        );
      } else {
        setCreateError(err instanceof Error ? err.message : 'Unable to publish update.');
      }
    } finally {
      setCreating(false);
      setUploadPct(0);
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

  const selectedTrackMeta = selectedPresetMusic
    ? STORY_MUSIC_TRACKS.find((t) => t.id === selectedPresetMusic) || null
    : audioFile
      ? {
          id: 'custom_upload',
          title: audioTitle || cleanFileTitle(audioFile.name),
          artist: audioArtist || 'Uploaded Song',
          genre: 'Custom',
          bpm: 0,
          accentColor: '#39E879',
        }
      : null;

  const composerTextAlignClass =
    textPosition === 'top'
      ? 'justify-start pt-10'
      : textPosition === 'bottom'
        ? 'justify-end pb-14'
        : 'justify-center';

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
            24-hour photos, videos, songs, filters &amp; stickers
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            resetCreateForm();
            setShowCreate(true);
          }}
          className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New Update
        </button>
      </header>

      <div className="mx-auto w-full max-w-5xl flex-1 space-y-6 p-4 sm:p-6">
        {/* Horizontal Story Rings Carousel */}
        <section aria-label="Story rings" className="flex items-start gap-4 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => {
              resetCreateForm();
              setShowCreate(true);
            }}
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
                {s.audioUrl && (
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-5 w-5 items-center justify-center rounded-full border border-[var(--bg)] bg-[#00C8D7] text-[#080D0B]">
                    <Music className="h-2.5 w-2.5" />
                  </span>
                )}
                {!s.audioUrl && s.storyType === 'video' && (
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
              { id: 'all', label: 'All Updates' },
              { id: 'image', label: 'Photos' },
              { id: 'video', label: 'Videos' },
              { id: 'music', label: 'With Music' },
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
              onClick={() => {
                resetCreateForm();
                setShowCreate(true);
              }}
              className="flex w-full items-center gap-4 rounded-2xl border border-dashed border-[var(--border)] bg-[var(--surface)] p-4 text-left transition hover:border-[var(--accent)]"
            >
              <Avatar name={profile?.displayName || 'You'} photoURL={profile?.photoURL} size="md" />
              <div>
                <p className="text-sm font-semibold">Create a 24-hour update</p>
                <p className="text-xs text-[var(--text-muted)]">
                  Add photos, videos, background songs, filters, fonts &amp; emoji stickers.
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

      {/* Create Story Studio Modal */}
      {showCreate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-4">
          <form
            onSubmit={handleCreateStory}
            role="dialog"
            aria-modal="true"
            className="flex max-h-[94dvh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]"
          >
            {/* Modal Header */}
            <div className="flex shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-5 py-3.5">
              <div>
                <h2 className="font-display text-lg font-bold">Update Studio</h2>
                <p className="text-[11px] text-[var(--text-muted)]">
                  Photos, videos, songs, filters, fonts &amp; stickers
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowCreate(false);
                  resetCreateForm();
                }}
                aria-label="Close"
                className="rounded-lg p-2 hover:bg-[var(--surface-2)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto p-4 sm:grid-cols-12 sm:p-5">
              {/* Left Live Story Preview */}
              <div className="flex flex-col items-center gap-3 sm:col-span-5">
                <div
                  style={{
                    background:
                      storyType === 'text' ? getStoryBackgroundStyle(gradientId) : '#080D0B',
                  }}
                  className="relative flex aspect-[9/15] w-full max-w-[240px] flex-col overflow-hidden rounded-2xl border border-white/15 text-white shadow-xl"
                >
                  {storyType === 'image' && imageDataUrl && (
                    <img
                      src={imageDataUrl}
                      alt="Story preview"
                      style={{ filter: getStoryFilterCss(mediaFilter) }}
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  )}
                  {storyType === 'video' && videoPreviewUrl && (
                    <video
                      src={videoPreviewUrl}
                      muted
                      loop
                      autoPlay
                      playsInline
                      style={{ filter: getStoryFilterCss(mediaFilter) }}
                      className="absolute inset-0 h-full w-full object-cover"
                    />
                  )}
                  {storyType === 'image' && !imageDataUrl && (
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--bg)]/80 px-4 text-center text-xs text-[var(--text-muted)] hover:text-[var(--accent)]"
                    >
                      <ImageIcon className="h-8 w-8" />
                      <span>Tap to pick a photo</span>
                    </button>
                  )}
                  {storyType === 'video' && !videoPreviewUrl && (
                    <button
                      type="button"
                      onClick={() => videoInputRef.current?.click()}
                      className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[var(--bg)]/80 px-4 text-center text-xs text-[var(--text-muted)] hover:text-[var(--accent)]"
                    >
                      <Video className="h-8 w-8" />
                      <span>Tap to pick a video</span>
                    </button>
                  )}

                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/65" />

                  {/* Preview Music Floating Badge */}
                  {selectedTrackMeta && (
                    <button
                      type="button"
                      onClick={() => togglePresetPreview(selectedTrackMeta.id)}
                      className="relative z-10 mx-auto mt-3 inline-flex max-w-[90%] items-center gap-1.5 rounded-full border border-white/20 bg-black/55 px-3 py-1 text-[10px] font-semibold text-white backdrop-blur-md"
                    >
                      <Music className="h-3 w-3 shrink-0 text-[#39E879]" />
                      <span className="truncate">{selectedTrackMeta.title}</span>
                      {previewingTrackId === selectedTrackMeta.id ? (
                        <Square className="h-2.5 w-2.5 shrink-0 fill-current text-[#39E879]" />
                      ) : (
                        <Play className="h-2.5 w-2.5 shrink-0 fill-current text-white/80" />
                      )}
                    </button>
                  )}

                  {/* Preview Text & Sticker */}
                  <div className={`pointer-events-none relative z-10 flex flex-1 flex-col items-center px-4 text-center ${composerTextAlignClass}`}>
                    {sticker && <span className="mb-2 text-4xl drop-shadow-lg">{sticker}</span>}
                    {text.trim() ? (
                      <p
                        className={`break-words whitespace-pre-wrap leading-snug drop-shadow ${getStoryFontClass(fontStyle)} ${
                          storyType === 'text'
                            ? 'text-lg'
                            : 'rounded-xl bg-black/50 px-3 py-1.5 text-xs backdrop-blur-sm'
                        }`}
                      >
                        {text}
                      </p>
                    ) : storyType === 'text' ? (
                      <p className="text-xs text-white/55">Your status preview…</p>
                    ) : null}
                  </div>
                </div>

                {/* Upload Media Quick Triggers */}
                <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void handleImagePick(e.target.files?.[0])} />
                <input ref={videoInputRef} type="file" accept="video/mp4,video/webm,video/quicktime,.mp4,.webm,.mov" className="hidden" onChange={(e) => void handleVideoPick(e.target.files?.[0])} />
                <input ref={audioInputRef} type="file" accept="audio/*,.mp3,.wav,.m4a,.ogg,.webm" className="hidden" onChange={(e) => void handleAudioPick(e.target.files?.[0])} />

                {storyType === 'image' && (
                  <div className="flex w-full max-w-[240px] gap-2">
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 text-xs font-semibold hover:border-[var(--accent)]"
                    >
                      {imageDataUrl ? 'Change Photo' : 'Pick Photo'}
                    </button>
                    {imageDataUrl && (
                      <button
                        type="button"
                        onClick={() => setImageDataUrl(null)}
                        aria-label="Remove photo"
                        className="rounded-xl border border-[var(--border)] px-3 text-xs text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}

                {storyType === 'video' && (
                  <div className="w-full max-w-[240px] space-y-1.5">
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => videoInputRef.current?.click()}
                        className="flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] py-2 text-xs font-semibold hover:border-[var(--accent)]"
                      >
                        {videoFile ? 'Change Video' : 'Pick Video'}
                      </button>
                      {videoFile && (
                        <button
                          type="button"
                          onClick={clearVideoSelection}
                          aria-label="Remove video"
                          className="rounded-xl border border-[var(--border)] px-3 text-xs text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                    {videoFile && (
                      <p className="truncate text-center font-mono-tabular text-[10px] text-[var(--text-muted)]">
                        {videoDuration > 0 ? `${formatDurationSeconds(videoDuration)} · ` : ''}
                        {Math.round(videoFile.size / 1024)} KB
                      </p>
                    )}
                    {videoPreviewUrl && (
                      <video
                        src={videoPreviewUrl}
                        className="hidden"
                        onLoadedMetadata={(e) => {
                          if (Number.isFinite(e.currentTarget.duration)) setVideoDuration(e.currentTarget.duration);
                        }}
                      />
                    )}
                  </div>
                )}
              </div>

              {/* Right Studio Controls */}
              <div className="flex min-w-0 flex-col gap-4 sm:col-span-7">
                {/* Media Type Switcher */}
                <div className="flex gap-1 rounded-xl bg-[var(--surface-2)] p-1">
                  {(
                    [
                      { id: 'text', label: 'Text', icon: Type },
                      { id: 'image', label: 'Photo', icon: ImageIcon },
                      { id: 'video', label: 'Video', icon: Video },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => {
                        setStoryType(id);
                        setCreateError(null);
                      }}
                      className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-semibold transition ${
                        storyType === id
                          ? 'bg-[var(--surface)] text-[var(--text)] shadow-sm'
                          : 'text-[var(--text-muted)]'
                      }`}
                    >
                      <Icon className="h-4 w-4" /> {label}
                    </button>
                  ))}
                </div>

                {/* Caption / Status Text Input */}
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder={
                    storyType === 'text'
                      ? 'Write your 24-hour status…'
                      : 'Add a caption or overlay text…'
                  }
                  maxLength={STORY_TEXT_MAX}
                  rows={2}
                  className="w-full resize-none rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm text-[var(--text)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
                />

                {/* Studio Tool Tabs */}
                <div className="flex gap-1.5 border-b border-[var(--border-subtle)] pb-2">
                  {(
                    [
                      { id: 'style', label: storyType === 'text' ? 'Themes & Font' : 'Filters & Text', icon: Palette },
                      { id: 'music', label: selectedTrackMeta ? 'Music ✓' : 'Songs & Music', icon: Music },
                      { id: 'stickers', label: sticker ? `Sticker ${sticker}` : 'Stickers', icon: Smile },
                    ] as const
                  ).map(({ id, label, icon: Icon }) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setStudioTool(id)}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold transition ${
                        studioTool === id
                          ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                          : 'text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" /> {label}
                    </button>
                  ))}
                </div>

                {/* Tool Panel: Style / Themes / Filters */}
                {studioTool === 'style' && (
                  <div className="space-y-4">
                    {storyType === 'text' ? (
                      <div>
                        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Background Theme
                        </p>
                        <div className="grid grid-cols-5 gap-2">
                          {STORY_BACKGROUNDS.map((bg) => (
                            <button
                              key={bg.id}
                              type="button"
                              onClick={() => setGradientId(bg.id)}
                              title={bg.label}
                              style={{ background: bg.backgroundCss }}
                              className={`h-9 rounded-xl border-2 transition ${
                                gradientId === bg.id
                                  ? 'scale-105 border-[var(--accent)] shadow-md'
                                  : 'border-white/10'
                              }`}
                            />
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div>
                        <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          {storyType === 'video' ? 'Video Filter' : 'Photo Filter'}
                        </p>
                        <div className="grid grid-cols-4 gap-1.5">
                          {STORY_FILTERS.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setMediaFilter(f.id)}
                              className={`rounded-xl border px-2 py-2 text-[11px] font-semibold transition ${
                                mediaFilter === f.id
                                  ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                                  : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Font Style
                        </p>
                        <div className="flex flex-wrap gap-1">
                          {STORY_FONTS.map((f) => (
                            <button
                              key={f.id}
                              type="button"
                              onClick={() => setFontStyle(f.id)}
                              className={`rounded-lg border px-2.5 py-1.5 text-[11px] transition ${f.className} ${
                                fontStyle === f.id
                                  ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                                  : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)]'
                              }`}
                            >
                              {f.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Text Position
                        </p>
                        <div className="flex gap-1">
                          {(['top', 'center', 'bottom'] as const).map((pos) => (
                            <button
                              key={pos}
                              type="button"
                              onClick={() => setTextPosition(pos)}
                              className={`flex-1 rounded-lg border py-1.5 text-[11px] font-semibold capitalize transition ${
                                textPosition === pos
                                  ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                                  : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)]'
                              }`}
                            >
                              {pos}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {storyType !== 'video' && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                          Display Duration
                        </p>
                        <div className="flex gap-1.5">
                          {[7, 15, 30].map((sec) => (
                            <button
                              key={sec}
                              type="button"
                              onClick={() => setDurationSec(sec)}
                              className={`flex-1 rounded-lg border py-1.5 font-mono-tabular text-xs font-semibold transition ${
                                durationSec === sec
                                  ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                                  : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)]'
                              }`}
                            >
                              {sec}s
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Tool Panel: Music & Uploaded Songs */}
                {studioTool === 'music' && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => audioInputRef.current?.click()}
                        className="inline-flex min-h-[38px] flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--accent)]/45 bg-[var(--accent)]/10 px-3 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/20"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        {audioFile ? 'Change Song File' : 'Upload Song (MP3, WAV, M4A, OGG)'}
                      </button>
                      {(selectedPresetMusic || audioFile) && (
                        <button
                          type="button"
                          onClick={clearAudioSelection}
                          className="min-h-[38px] rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                        >
                          Remove
                        </button>
                      )}
                    </div>

                    {audioFile && (
                      <div className="space-y-2.5 rounded-xl border border-[var(--accent)]/35 bg-[var(--bg)] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-xs font-bold text-[var(--text)]">{audioFile.name}</p>
                            <p className="font-mono-tabular text-[10px] text-[var(--text-muted)]">
                              {Math.round(audioFile.size / 1024)} KB
                              {audioDuration > 0 ? ` · ${formatDurationSeconds(audioDuration)}` : ''}
                              {audioFile.size <= MAX_INLINE_AUDIO_BYTES ? ' · Instant' : ' · Cloud Upload'}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => togglePresetPreview('custom_upload')}
                            aria-label="Preview uploaded song"
                            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--accent)] text-[var(--accent-fg)]"
                          >
                            {previewingTrackId === 'custom_upload' ? (
                              <Square className="h-3 w-3 fill-current" />
                            ) : (
                              <Play className="h-3.5 w-3.5 fill-current" />
                            )}
                          </button>
                        </div>
                        {audioPreviewUrl && (
                          <audio
                            src={audioPreviewUrl}
                            className="hidden"
                            onLoadedMetadata={(e) => {
                              if (Number.isFinite(e.currentTarget.duration)) {
                                setAudioDuration(e.currentTarget.duration);
                              }
                            }}
                          />
                        )}
                        <div className="grid gap-2 sm:grid-cols-2">
                          <input
                            type="text"
                            value={audioTitle}
                            onChange={(e) => setAudioTitle(e.target.value)}
                            maxLength={80}
                            placeholder="Song title"
                            className="min-h-[34px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
                          />
                          <input
                            type="text"
                            value={audioArtist}
                            onChange={(e) => setAudioArtist(e.target.value)}
                            maxLength={60}
                            placeholder="Artist name"
                            className="min-h-[34px] rounded-lg border border-[var(--border)] bg-[var(--surface)] px-2.5 text-xs"
                          />
                        </div>
                        {audioDuration > 5 && (
                          <label className="block text-[11px] text-[var(--text-muted)]">
                            Start at: <strong className="font-mono-tabular text-[var(--text)]">{formatDurationSeconds(audioStartSec)}</strong>
                            <input
                              type="range"
                              min={0}
                              max={Math.max(0, Math.floor(audioDuration - 3))}
                              value={audioStartSec}
                              onChange={(e) => setAudioStartSec(Number(e.target.value))}
                              className="mt-1 w-full accent-[var(--accent)]"
                            />
                          </label>
                        )}
                      </div>
                    )}

                    <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                      Built-in Instant Music
                    </p>
                    <div className="grid max-h-48 gap-1.5 overflow-y-auto pr-1 sm:grid-cols-2">
                      {STORY_MUSIC_TRACKS.map((track) => {
                        const selected = selectedPresetMusic === track.id;
                        const playing = previewingTrackId === track.id;
                        return (
                          <div
                            key={track.id}
                            className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 transition ${
                              selected
                                ? 'border-[var(--accent)] bg-[var(--accent)]/12'
                                : 'border-[var(--border-subtle)] bg-[var(--bg)] hover:border-[var(--border)]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                if (audioPreviewUrl) URL.revokeObjectURL(audioPreviewUrl);
                                setAudioFile(null);
                                setAudioPreviewUrl(null);
                                setSelectedPresetMusic(selected ? '' : track.id);
                                setAudioTitle(track.title);
                                setAudioArtist(track.artist);
                                if (!selected && storyType !== 'video') setDurationSec(15);
                              }}
                              className="min-w-0 flex-1 text-left"
                            >
                              <p className="truncate text-xs font-bold text-[var(--text)]">{track.title}</p>
                              <p className="truncate text-[10px] text-[var(--text-muted)]">
                                {track.artist} · {track.genre}
                              </p>
                            </button>
                            <button
                              type="button"
                              onClick={() => togglePresetPreview(track.id)}
                              aria-label={playing ? `Stop ${track.title}` : `Preview ${track.title}`}
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                            >
                              {playing ? (
                                <Square className="h-3 w-3 fill-current" />
                              ) : (
                                <Play className="h-3 w-3 fill-current" />
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Tool Panel: Stickers */}
                {studioTool === 'stickers' && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                        Stamp an Emoji Sticker
                      </p>
                      {sticker && (
                        <button
                          type="button"
                          onClick={() => setSticker('')}
                          className="text-xs font-semibold text-[var(--danger)] hover:underline"
                        >
                          Clear Sticker
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-8 gap-2">
                      {STORY_STICKERS.map((emoji) => (
                        <button
                          key={emoji}
                          type="button"
                          onClick={() => setSticker(sticker === emoji ? '' : emoji)}
                          className={`flex aspect-square items-center justify-center rounded-xl border text-xl transition hover:scale-110 ${
                            sticker === emoji
                              ? 'border-[var(--accent)] bg-[var(--accent)]/15'
                              : 'border-[var(--border-subtle)] bg-[var(--bg)]'
                          }`}
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Audience */}
                <div className="mt-auto space-y-3 border-t border-[var(--border-subtle)] pt-3">
                  <div>
                    <label htmlFor="story-audience" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                      Audience
                    </label>
                    <select
                      id="story-audience"
                      value={audience}
                      onChange={(e) => setAudience(e.target.value as 'everyone' | 'private')}
                      className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                    >
                      <option value="everyone">All signed-in HAXCHAT users</option>
                      <option value="private">Only me (private draft)</option>
                    </select>
                  </div>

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
                        ? `Uploading… ${uploadPct}%`
                        : 'Publishing…'
                      : 'Publish Update'}
                  </button>
                </div>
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
