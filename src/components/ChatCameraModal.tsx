import {
  Camera,
  Image as ImageIcon,
  RefreshCw,
  Send,
  Sparkles,
  X,
  Zap,
  ZapOff,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { formatDurationSeconds } from '../lib/mediaValidation';

type CameraMode = 'video' | 'photo' | 'videonote';

interface FilterPreset {
  id: string;
  label: string;
  css: string;
}

const CAMERA_FILTERS: FilterPreset[] = [
  { id: 'none', label: 'Normal', css: 'none' },
  { id: 'vivid', label: 'Vivid', css: 'contrast(1.12) saturate(1.28) brightness(1.04)' },
  { id: 'warm', label: 'Warm', css: 'sepia(0.22) saturate(1.2) brightness(1.05)' },
  { id: 'cool', label: 'Cool', css: 'hue-rotate(12deg) contrast(1.06) saturate(1.1)' },
  { id: 'mono', label: 'B&W', css: 'grayscale(1) contrast(1.15)' },
];

const MAX_VIDEO_SEC = 180;
const MAX_VIDEO_NOTE_SEC = 60;

interface CapturedPreview {
  blob: Blob;
  url: string;
  category: 'photo' | 'video';
  mimeType: string;
  fileName: string;
  durationSeconds?: number;
  isVideoNote?: boolean;
}

interface ChatCameraModalProps {
  open: boolean;
  onClose: () => void;
  onOpenGallery: () => void;
  onOpenSystemCamera: () => void;
  onSendCaptured: (payload: {
    file: File;
    category: 'photo' | 'video';
    caption: string;
    durationSeconds?: number;
  }) => void;
}

export function ChatCameraModal({
  open,
  onClose,
  onOpenGallery,
  onOpenSystemCamera,
  onSendCaptured,
}: ChatCameraModalProps) {
  const [mode, setMode] = useState<CameraMode>('photo');
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [flashOn, setFlashOn] = useState(false);
  const [filterIdx, setFilterIdx] = useState(0);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [loadingCamera, setLoadingCamera] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [screenFlash, setScreenFlash] = useState(false);
  const [captured, setCaptured] = useState<CapturedPreview | null>(null);
  const [caption, setCaption] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const recSecondsRef = useRef(0);

  const activeFilter = CAMERA_FILTERS[filterIdx] || CAMERA_FILTERS[0];

  const stopTimer = useCallback(() => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const stopStream = useCallback(() => {
    stopTimer();
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore stop race
      }
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setRecording(false);
  }, [stopTimer]);

  const startCamera = useCallback(
    async (targetFacing: 'environment' | 'user', targetMode: CameraMode) => {
      stopStream();
      setCameraError(null);
      setLoadingCamera(true);
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        setLoadingCamera(false);
        setCameraError('Live camera preview is not available in this browser.');
        return;
      }

      try {
        const wantAudio = targetMode !== 'photo';
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: targetFacing },
              width: { ideal: targetMode === 'videonote' ? 720 : 1280 },
              height: { ideal: targetMode === 'videonote' ? 720 : 1920 },
            },
            audio: wantAudio,
          });
        } catch {
          // Retry video-only if audio permission was denied or unavailable
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: targetFacing } },
            audio: false,
          });
        }

        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => {});
        }
      } catch (err) {
        const name = err instanceof DOMException ? err.name : '';
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          setCameraError('Camera permission blocked. Allow camera access or use Gallery / System Camera.');
        } else {
          setCameraError('Could not open camera right now. Try System Camera or Gallery.');
        }
      } finally {
        setLoadingCamera(false);
      }
    },
    [stopStream],
  );

  // Start/restart live camera whenever modal opens or facing/mode changes (while not viewing capture preview)
  useEffect(() => {
    if (!open) {
      stopStream();
      setCaptured((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
      setCaption('');
      setFlashOn(false);
      setFilterIdx(0);
      setRecordSeconds(0);
      setCameraError(null);
      return;
    }
    if (!captured) {
      void startCamera(facingMode, mode);
    }
    return () => {
      stopStream();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, facingMode, mode, Boolean(captured)]);

  // Hardware torch toggle on supported mobile rear cameras
  useEffect(() => {
    if (!open || captured) return;
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track || typeof track.applyConstraints !== 'function') return;
    try {
      const caps = (track.getCapabilities?.() || {}) as { torch?: boolean };
      if (caps.torch) {
        void track.applyConstraints({
          advanced: [{ torch: flashOn } as MediaTrackConstraintSet],
        });
      }
    } catch {
      // Torch unsupported on this device; front selfie screen flash handles it
    }
  }, [flashOn, open, captured]);

  if (!open) return null;

  const handleSnapPhoto = async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0 || video.videoHeight === 0) return;

    if (flashOn && facingMode === 'user') {
      setScreenFlash(true);
      await new Promise((r) => setTimeout(r, 120));
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setScreenFlash(false);
      return;
    }
    if (activeFilter.css !== 'none') {
      ctx.filter = activeFilter.css;
    }
    if (facingMode === 'user') {
      ctx.translate(canvas.width, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

    setScreenFlash(false);

    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        stopStream();
        setCaptured({
          blob,
          url: URL.createObjectURL(blob),
          category: 'photo',
          mimeType: 'image/jpeg',
          fileName: `photo_${Date.now()}.jpg`,
        });
      },
      'image/jpeg',
      0.9,
    );
  };

  const handleToggleVideoRecord = () => {
    if (recording) {
      stopTimer();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      return;
    }

    const stream = streamRef.current;
    if (!stream || typeof MediaRecorder === 'undefined') {
      setCameraError('Video recording is not supported in this browser. Try System Camera.');
      return;
    }

    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    const chosen = candidates.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
    const isNote = mode === 'videonote';
    const maxSec = isNote ? MAX_VIDEO_NOTE_SEC : MAX_VIDEO_SEC;

    try {
      const rec = chosen ? new MediaRecorder(stream, { mimeType: chosen }) : new MediaRecorder(stream);
      recorderRef.current = rec;
      chunksRef.current = [];
      recSecondsRef.current = 0;
      setRecordSeconds(0);

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stopTimer();
        setRecording(false);
        const mime = rec.mimeType || chosen || 'video/webm';
        const ext = mime.includes('mp4') ? 'mp4' : 'webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        if (blob.size > 0) {
          streamRef.current?.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
          setCaptured({
            blob,
            url: URL.createObjectURL(blob),
            category: 'video',
            mimeType: mime,
            fileName: `${isNote ? 'videonote' : 'video'}_${Date.now()}.${ext}`,
            durationSeconds: Math.max(1, recSecondsRef.current),
            isVideoNote: isNote,
          });
        }
      };

      rec.start();
      setRecording(true);
      timerRef.current = setInterval(() => {
        recSecondsRef.current += 1;
        setRecordSeconds(recSecondsRef.current);
        if (recSecondsRef.current >= maxSec && recorderRef.current?.state !== 'inactive') {
          recorderRef.current?.stop();
        }
      }, 1000);
    } catch {
      setCameraError('Could not start video recording. Try System Camera instead.');
    }
  };

  const handleShutter = () => {
    if (mode === 'photo') {
      void handleSnapPhoto();
    } else {
      handleToggleVideoRecord();
    }
  };

  const handleRetake = () => {
    if (captured?.url) URL.revokeObjectURL(captured.url);
    setCaptured(null);
    setCaption('');
    setRecordSeconds(0);
  };

  const handleSendNow = () => {
    if (!captured) return;
    const file = new File([captured.blob], captured.fileName, { type: captured.mimeType });
    onSendCaptured({
      file,
      category: captured.category,
      caption: caption.trim(),
      durationSeconds: captured.durationSeconds,
    });
    URL.revokeObjectURL(captured.url);
    setCaptured(null);
    setCaption('');
    onClose();
  };

  // Preview screen after snapping Photo or recording Video / Video note
  if (captured) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Preview capture"
        className="fixed inset-0 z-50 flex flex-col bg-black text-white"
      >
        <div className="absolute left-0 right-0 top-0 z-10 flex items-center justify-between p-4">
          <button
            type="button"
            onClick={handleRetake}
            aria-label="Retake"
            className="flex h-10 w-10 items-center justify-center rounded-full bg-black/55 backdrop-blur-md hover:bg-black/75"
          >
            <X className="h-5 w-5" />
          </button>
          {captured.durationSeconds ? (
            <span className="font-mono-tabular rounded-full bg-black/60 px-3 py-1 text-xs font-semibold">
              {formatDurationSeconds(captured.durationSeconds)}
            </span>
          ) : null}
          <div className="w-10" />
        </div>

        <div className="flex min-h-0 flex-1 items-center justify-center p-4">
          {captured.category === 'photo' ? (
            <img
              src={captured.url}
              alt="Captured preview"
              className="max-h-full max-w-full rounded-2xl object-contain"
            />
          ) : captured.isVideoNote ? (
            <div className="h-72 w-72 overflow-hidden rounded-full border-4 border-[#39E879] shadow-2xl">
              <video
                src={captured.url}
                autoPlay
                loop
                playsInline
                controls
                className="h-full w-full object-cover"
              />
            </div>
          ) : (
            <video
              src={captured.url}
              autoPlay
              loop
              playsInline
              controls
              className="max-h-full max-w-full rounded-2xl"
            />
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSendNow();
          }}
          className="flex shrink-0 items-center gap-2.5 bg-black/90 px-4 pb-6 pt-3"
        >
          <input
            type="text"
            value={caption}
            onChange={(e) => setCaption(e.target.value)}
            placeholder="Add a caption…"
            maxLength={1000}
            className="min-h-[46px] flex-1 rounded-full border border-white/15 bg-white/10 px-4 text-sm text-white placeholder:text-white/55 focus:border-[#39E879] focus:outline-none"
          />
          <button
            type="submit"
            aria-label="Send capture"
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#39E879] text-[#05180d] shadow-lg transition hover:brightness-105"
          >
            <Send className="h-5 w-5" />
          </button>
        </form>
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="HAXCHAT Camera"
      className="fixed inset-0 z-50 flex flex-col bg-black text-white"
    >
      {screenFlash && <div className="pointer-events-none fixed inset-0 z-40 bg-white/95" />}

      {/* Top bar: Close & Flash */}
      <div className="absolute left-0 right-0 top-0 z-20 flex items-center justify-between p-4">
        <button
          type="button"
          onClick={() => {
            stopStream();
            onClose();
          }}
          aria-label="Close camera"
          className="flex h-10 w-10 items-center justify-center rounded-full bg-black/50 backdrop-blur-md transition hover:bg-black/75"
        >
          <X className="h-5 w-5" />
        </button>

        {recording ? (
          <div className="inline-flex items-center gap-2 rounded-full bg-rose-600/90 px-3.5 py-1 text-xs font-bold shadow">
            <span className="h-2 w-2 animate-pulse rounded-full bg-white" />
            <span className="font-mono-tabular">{formatDurationSeconds(recordSeconds)}</span>
          </div>
        ) : activeFilter.id !== 'none' ? (
          <span className="rounded-full bg-black/55 px-3 py-1 text-xs font-semibold text-white/90 backdrop-blur-md">
            {activeFilter.label}
          </span>
        ) : null}

        <button
          type="button"
          onClick={() => setFlashOn((f) => !f)}
          aria-label={flashOn ? 'Turn flash off' : 'Turn flash on'}
          className={`flex h-10 w-10 items-center justify-center rounded-full backdrop-blur-md transition ${
            flashOn ? 'bg-amber-400 text-black' : 'bg-black/50 text-white hover:bg-black/75'
          }`}
        >
          {flashOn ? <Zap className="h-5 w-5" /> : <ZapOff className="h-5 w-5" />}
        </button>
      </div>

      {/* Live viewfinder */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black">
        {cameraError ? (
          <div className="max-w-xs space-y-3 px-6 text-center">
            <Camera className="mx-auto h-10 w-10 text-white/50" />
            <p className="text-sm text-white/85">{cameraError}</p>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onClose();
                  onOpenSystemCamera();
                }}
                className="min-h-[40px] rounded-full bg-[#39E879] px-4 text-xs font-bold text-[#05180d]"
              >
                System Camera
              </button>
              <button
                type="button"
                onClick={() => {
                  stopStream();
                  onClose();
                  onOpenGallery();
                }}
                className="min-h-[40px] rounded-full border border-white/25 bg-white/10 px-4 text-xs font-semibold text-white"
              >
                Open Gallery
              </button>
            </div>
          </div>
        ) : (
          <div
            className={
              mode === 'videonote'
                ? `relative h-72 w-72 overflow-hidden rounded-full border-4 shadow-2xl sm:h-80 sm:w-80 ${
                    recording ? 'border-rose-500' : 'border-white/75'
                  }`
                : 'h-full w-full'
            }
          >
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              style={{ filter: activeFilter.css }}
              className={`h-full w-full object-cover ${facingMode === 'user' ? '-scale-x-100' : ''}`}
            />
          </div>
        )}
        {loadingCamera && !cameraError && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/40">
            <span className="h-8 w-8 animate-spin rounded-full border-2 border-white/30 border-t-white" />
          </div>
        )}
      </div>

      {/* Bottom controls (WhatsApp-style: Gallery + Filter | Shutter | Flip, plus Video / Photo / Video note strip) */}
      <div className="shrink-0 bg-gradient-to-t from-black via-black/95 to-black/30 px-5 pb-6 pt-4">
        <div className="mx-auto flex max-w-md items-center justify-between">
          {/* Left: Gallery + Filters */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={recording}
              onClick={() => {
                stopStream();
                onClose();
                onOpenGallery();
              }}
              aria-label="Open gallery"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/14 backdrop-blur-md transition hover:bg-white/24 disabled:opacity-40"
            >
              <ImageIcon className="h-5 w-5" />
            </button>
            <button
              type="button"
              onClick={() => setFilterIdx((i) => (i + 1) % CAMERA_FILTERS.length)}
              aria-label="Change camera filter"
              title={`Filter: ${activeFilter.label}`}
              className={`flex h-11 w-11 items-center justify-center rounded-full backdrop-blur-md transition ${
                filterIdx !== 0
                  ? 'bg-[#39E879] text-[#05180d]'
                  : 'bg-white/14 text-white hover:bg-white/24'
              }`}
            >
              <Sparkles className="h-5 w-5" />
            </button>
          </div>

          {/* Center: Big circular shutter */}
          <button
            type="button"
            disabled={Boolean(cameraError)}
            onClick={handleShutter}
            aria-label={
              mode === 'photo'
                ? 'Take photo'
                : recording
                  ? 'Stop recording'
                  : 'Start recording'
            }
            className="flex h-[74px] w-[74px] items-center justify-center rounded-full border-4 border-white p-1 transition active:scale-95 disabled:opacity-40"
          >
            {mode === 'photo' ? (
              <span className="h-full w-full rounded-full bg-white" />
            ) : recording ? (
              <span className="h-7 w-7 rounded-md bg-rose-500" />
            ) : (
              <span className="h-full w-full rounded-full bg-rose-500" />
            )}
          </button>

          {/* Right: Flip camera */}
          <div className="flex w-[98px] justify-end">
            <button
              type="button"
              disabled={recording}
              onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
              aria-label="Switch camera"
              className="flex h-11 w-11 items-center justify-center rounded-full bg-white/14 backdrop-blur-md transition hover:bg-white/24 disabled:opacity-40"
            >
              <RefreshCw className="h-5 w-5" />
            </button>
          </div>
        </div>

        {/* Mode selector strip: Video | Photo | Video note */}
        <div className="mt-5 flex items-center justify-center gap-2">
          {(
            [
              { id: 'video', label: 'Video' },
              { id: 'photo', label: 'Photo' },
              { id: 'videonote', label: 'Video note' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              disabled={recording}
              onClick={() => setMode(item.id)}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition ${
                mode === item.id
                  ? 'bg-white/18 text-white'
                  : 'text-white/65 hover:text-white'
              } disabled:opacity-40`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
