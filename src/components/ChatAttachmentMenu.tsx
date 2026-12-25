import {
  Camera,
  FileText,
  Film,
  Image as ImageIcon,
  MapPin,
  Mic,
  Music,
  Play,
  Send,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { formatDurationSeconds, type MediaCategory } from '../lib/mediaValidation';
import { getBrowserPermissionRecoveryGuide } from '../lib/permissions';
import { GifLogoIcon } from './GifLogoIcon';

export function ChatAttachmentMenu({
  open,
  onClose,
  onSelectCategory,
  onCapturePhoto,
  onOpenGifPicker,
  onStartVoice,
  onShareLocation,
}: {
  open: boolean;
  onClose: () => void;
  onSelectCategory: (cat: Exclude<MediaCategory, 'voice'>) => void;
  onCapturePhoto?: () => void;
  onOpenGifPicker?: () => void;
  onStartVoice: () => void;
  onShareLocation?: () => void;
}) {
  if (!open) return null;

  const items: Array<{
    label: string;
    hint: string;
    tone: string;
    renderIcon: () => React.ReactNode;
    onClick: () => void;
  }> = [
    ...(onCapturePhoto
      ? [
          {
            label: 'Camera',
            hint: 'Take a photo',
            tone: 'text-amber-400 bg-amber-500/12',
            renderIcon: () => <Camera className="h-4 w-4" aria-hidden="true" />,
            onClick: onCapturePhoto,
          },
        ]
      : []),
    {
      label: 'Gallery',
      hint: 'Photos from device',
      tone: 'text-[#39E879] bg-[#39E879]/12',
      renderIcon: () => <ImageIcon className="h-4 w-4" aria-hidden="true" />,
      onClick: () => onSelectCategory('photo'),
    },
    {
      label: 'Videos',
      hint: 'Open video gallery',
      tone: 'text-[#00C8D7] bg-[#00C8D7]/12',
      renderIcon: () => <Film className="h-4 w-4" aria-hidden="true" />,
      onClick: () => onSelectCategory('video'),
    },
    {
      label: 'GIFs',
      hint: 'GIF picker & upload',
      tone: 'text-[#00E5F5] bg-[#00C8D7]/12',
      renderIcon: () => <GifLogoIcon size={22} />,
      onClick: () => (onOpenGifPicker ? onOpenGifPicker() : onSelectCategory('gif')),
    },
    {
      label: 'Audio',
      hint: 'MP3, M4A, WAV, OGG',
      tone: 'text-purple-400 bg-purple-500/12',
      renderIcon: () => <Music className="h-4 w-4" aria-hidden="true" />,
      onClick: () => onSelectCategory('audio'),
    },
    {
      label: 'Documents',
      hint: 'PDF, DOCX, XLSX, ZIP',
      tone: 'text-sky-400 bg-sky-500/12',
      renderIcon: () => <FileText className="h-4 w-4" aria-hidden="true" />,
      onClick: () => onSelectCategory('document'),
    },
    {
      label: 'Voice Message',
      hint: 'Record mic audio',
      tone: 'text-[#FF5E47] bg-[#FF5E47]/12',
      renderIcon: () => <Mic className="h-4 w-4" aria-hidden="true" />,
      onClick: onStartVoice,
    },
    ...(onShareLocation
      ? [
          {
            label: 'Live Location',
            hint: 'Current or live GPS',
            tone: 'text-emerald-400 bg-emerald-500/12',
            renderIcon: () => <MapPin className="h-4 w-4" aria-hidden="true" />,
            onClick: onShareLocation,
          },
        ]
      : []),
  ];

  return (
    <div
      role="menu"
      aria-label="Attachment options"
      className="mb-2 grid grid-cols-2 gap-2 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-2.5 shadow-lg sm:grid-cols-3 lg:grid-cols-4"
    >
      {items.map(({ label, hint, tone, renderIcon, onClick }) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onClick();
          }}
          className="flex min-h-[54px] items-center gap-2.5 rounded-xl border border-transparent bg-[var(--surface)] px-3 py-2 text-left transition hover:border-[var(--accent)]/50 hover:bg-[var(--surface-2)]"
        >
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${tone}`}>
            {renderIcon()}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-xs font-semibold text-[var(--text)]">{label}</span>
            <span className="block truncate text-[10px] text-[var(--text-muted)]">{hint}</span>
          </span>
        </button>
      ))}
    </div>
  );
}

export function VoiceRecorderModal({
  open,
  onCancel,
  onSendVoice,
}: {
  open: boolean;
  onCancel: () => void;
  onSendVoice: (blob: Blob, durationSeconds: number, mimeType: string) => void;
}) {
  const [phase, setPhase] = useState<'intro' | 'recording' | 'preview'>('intro');
  const [seconds, setSeconds] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedMime, setRecordedMime] = useState('audio/webm');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const cleanupMedia = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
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
  };

  useEffect(() => {
    if (!open) {
      cleanupMedia();
      if (audioUrl) URL.revokeObjectURL(audioUrl);
      setAudioUrl(null);
      setRecordedBlob(null);
      setSeconds(0);
      setError(null);
      setPhase('intro');
    }
    return () => {
      cleanupMedia();
    };
  }, [open]);

  if (!open) return null;

  const startRecording = async () => {
    setError(null);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Voice recording is not supported in this browser. Try Chrome, Edge, Firefox, or Safari on HTTPS.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const candidateTypes = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      const chosenType = candidateTypes.find((t) => MediaRecorder.isTypeSupported?.(t)) || '';
      const rec = chosenType ? new MediaRecorder(stream, { mimeType: chosenType }) : new MediaRecorder(stream);
      recorderRef.current = rec;
      chunksRef.current = [];
      setRecordedMime(rec.mimeType || chosenType || 'audio/webm');

      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      rec.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, { type: rec.mimeType || 'audio/webm' });
        if (blob.size > 0) {
          const url = URL.createObjectURL(blob);
          setAudioUrl(url);
          setRecordedBlob(blob);
          setPhase('preview');
        } else {
          setPhase('intro');
          setError('No audio was captured. Please try again.');
        }
      };

      setSeconds(0);
      rec.start();
      setPhase('recording');
      timerRef.current = setInterval(() => {
        setSeconds((s) => {
          if (s >= 300) {
            rec.stop();
            if (timerRef.current) clearInterval(timerRef.current);
            return 300;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setError(getBrowserPermissionRecoveryGuide('microphone'));
      } else {
        setError('Could not access your microphone. Ensure it is connected and try again.');
      }
    }
  };

  const stopRecording = () => {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const discardAndClose = () => {
    cleanupMedia();
    if (audioUrl) URL.revokeObjectURL(audioUrl);
    onCancel();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div role="dialog" aria-modal="true" aria-labelledby="voice-modal-title" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
        <div className="flex items-center justify-between">
          <h2 id="voice-modal-title" className="font-display text-lg font-bold">
            Voice Message
          </h2>
          <button
            type="button"
            onClick={discardAndClose}
            aria-label="Close voice recorder"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3 text-xs leading-relaxed text-[var(--danger)]">
            {error}
          </p>
        )}

        {phase === 'intro' && (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-[var(--accent)]/12 text-[var(--accent)]">
              <Mic className="h-8 w-8" aria-hidden="true" />
            </div>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Microphone access is requested <strong className="text-[var(--text)]">only now</strong> to record your voice message (up to 5 minutes). Audio is previewed before sending.
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={discardAndClose}
                className="min-h-[42px] flex-1 rounded-xl border border-[var(--border)] text-xs font-semibold hover:bg-[var(--surface-2)]"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void startRecording()}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)]"
              >
                <Mic className="h-4 w-4" /> Start Recording
              </button>
            </div>
          </div>
        )}

        {phase === 'recording' && (
          <div className="space-y-4 text-center">
            <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full bg-[#FF4A5A]/15 text-[#FF4A5A]">
              <span className="h-4 w-4 animate-pulse rounded-full bg-[#FF4A5A]" />
            </div>
            <p className="font-mono-tabular text-2xl font-bold text-[var(--text)]">
              {formatDurationSeconds(seconds)}
            </p>
            <p className="text-xs text-[var(--text-muted)]">Recording audio from your microphone…</p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={discardAndClose}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)]"
              >
                <Trash2 className="h-4 w-4" /> Cancel
              </button>
              <button
                type="button"
                onClick={stopRecording}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#FF4A5A] text-xs font-semibold text-white"
              >
                <Square className="h-3.5 w-3.5" /> Stop &amp; Preview
              </button>
            </div>
          </div>
        )}

        {phase === 'preview' && audioUrl && recordedBlob && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3">
              <div className="mb-2 flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text)]">
                  <Play className="h-3.5 w-3.5 text-[var(--accent)]" /> Preview Voice Message
                </span>
                <span className="font-mono-tabular">{formatDurationSeconds(seconds)}</span>
              </div>
              <audio src={audioUrl} controls className="w-full" />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={discardAndClose}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)]"
              >
                <Trash2 className="h-4 w-4" /> Discard
              </button>
              <button
                type="button"
                onClick={() => {
                  onSendVoice(recordedBlob, seconds, recordedMime);
                  onCancel();
                }}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)]"
              >
                <Send className="h-4 w-4" /> Send Voice
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
