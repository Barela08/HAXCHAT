import { Camera, Loader2, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { compressImageToDataUrl } from '../lib/media';
import { Avatar } from './Avatar';

interface AvatarUploadProps {
  name: string;
  value: string;
  onChange: (dataUrl: string) => void;
  size?: 'lg' | 'xl';
  helperText?: string;
}

export function AvatarUpload({
  name,
  value,
  onChange,
  size = 'lg',
  helperText = 'JPG, PNG, or WebP. Automatically resized for fast loading.',
}: AvatarUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleFileChange = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file (JPG, PNG, or WebP).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setError('Please select an image smaller than 10 MB.');
      return;
    }
    setBusy(true);
    try {
      // Compact 256px JPEG data URL fits cleanly inside Firestore documents with zero external Storage cost
      const dataUrl = await compressImageToDataUrl(file, 256, 0.72, 65000);
      onChange(dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process this image.');
    } finally {
      setBusy(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  };

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-4">
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          aria-label="Upload profile photo"
          className="group relative shrink-0 rounded-full focus:outline-none focus:ring-2 focus:ring-[var(--accent)]"
        >
          <Avatar name={name || 'User'} photoURL={value} size={size} />
          <span className="absolute inset-0 flex items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition group-hover:opacity-100">
            {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Camera className="h-5 w-5" />}
          </span>
        </button>

        <div className="min-w-0 flex-1 space-y-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            className="hidden"
            onChange={(e) => void handleFileChange(e.target.files?.[0])}
          />
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] hover:bg-[var(--surface-2)] disabled:opacity-50"
            >
              {busy ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <Upload className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
              )}
              {busy ? 'Processing…' : value ? 'Change Photo' : 'Upload Photo'}
            </button>
            {value && (
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  onChange('');
                }}
                disabled={busy}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-medium text-[var(--danger)] transition hover:bg-[var(--danger-bg)] disabled:opacity-50"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Remove
              </button>
            )}
          </div>
          <p className="text-[11px] text-[var(--text-muted)]">{helperText}</p>
        </div>
      </div>

      {error && (
        <p role="alert" className="text-xs text-[var(--danger)]">
          {error}
        </p>
      )}
    </div>
  );
}
