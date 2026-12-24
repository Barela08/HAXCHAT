import { isSupabaseConfigured, uploadMediaToSupabase } from './dataService';
import { compressImageToDataUrl } from './media';
import { sanitizeFileName } from './mediaValidation';

/**
 * Raw byte threshold for sending non-image files (voice, audio, GIF, small docs)
 * inline inside database documents when external Supabase Storage is not configured.
 */
export const MAX_INLINE_FILE_BYTES = 620 * 1024;

export interface UploadAttachmentResult {
  downloadUrl?: string;
  dataUrl?: string;
  storagePath?: string;
}

export interface ActiveUploadHandle {
  task: null;
  promise: Promise<UploadAttachmentResult>;
  cancel: () => void;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read the selected file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read the selected file.'));
    reader.readAsDataURL(blob);
  });
}

function isCompressiblePhoto(contentType: string, fileName: string): boolean {
  const mime = (contentType || '').toLowerCase().split(';')[0].trim();
  if (mime === 'image/gif' || mime === 'image/svg+xml') return false;
  if (mime.startsWith('image/')) return true;
  return /\.(jpe?g|jfif|png|webp|avif|bmp|heic|heif)$/i.test(fileName);
}

/**
 * Uploads a chat or group/channel attachment.
 * - When Supabase is configured (`VITE_SUPABASE_URL`), ALL images, videos, audio, and docs
 *   upload EXCLUSIVELY to Supabase Storage (`haxchat-media` bucket) — Firebase Storage is
 *   never used.
 * - If Supabase env vars are not yet configured in local preview, falls back to compact
 *   inline data URLs (<= 620 KB) so previews stay functional.
 */
export function uploadConversationAttachment(options: {
  conversationId: string;
  messageId: string;
  file: Blob;
  fileName: string;
  contentType: string;
  onProgress: (percent: number) => void;
}): ActiveUploadHandle {
  let cancelled = false;
  const safeName = sanitizeFileName(options.fileName);

  // 1. Primary Production Mode: ALWAYS Supabase Storage (`haxchat-media`), NEVER Firebase Storage
  if (isSupabaseConfigured()) {
    const promise = (async (): Promise<UploadAttachmentResult> => {
      options.onProgress(15);
      const uploaded = await uploadMediaToSupabase({
        file: options.file,
        fileName: safeName,
        contentType: options.contentType || 'application/octet-stream',
        folder: 'messages',
      });
      if (cancelled) throw Object.assign(new Error('Upload cancelled.'), { code: 'storage/canceled' });
      options.onProgress(100);
      return {
        downloadUrl: uploaded.media_url,
        storagePath: uploaded.media_path,
      };
    })();
    return {
      task: null,
      promise,
      cancel: () => {
        cancelled = true;
      },
    };
  }

  // 2. Local preview fallback (when VITE_SUPABASE_URL is not configured): compact inline photo
  if (isCompressiblePhoto(options.contentType, options.fileName)) {
    const promise = (async (): Promise<UploadAttachmentResult> => {
      options.onProgress(20);
      const dataUrl = await compressImageToDataUrl(options.file, 1024, 0.78, 340000);
      if (cancelled) throw Object.assign(new Error('Upload cancelled.'), { code: 'storage/canceled' });
      options.onProgress(100);
      return { dataUrl };
    })();
    return {
      task: null,
      promise,
      cancel: () => {
        cancelled = true;
      },
    };
  }

  // 3. Local preview fallback: small non-photo files (<= 620 KB) inline
  if (options.file.size <= MAX_INLINE_FILE_BYTES) {
    const promise = (async (): Promise<UploadAttachmentResult> => {
      options.onProgress(25);
      const dataUrl = await readBlobAsDataUrl(options.file);
      if (cancelled) throw Object.assign(new Error('Upload cancelled.'), { code: 'storage/canceled' });
      options.onProgress(100);
      return { dataUrl };
    })();
    return {
      task: null,
      promise,
      cancel: () => {
        cancelled = true;
      },
    };
  }

  // 4. Reject oversized files without touching Firebase Storage
  const isGif =
    (options.contentType || '').toLowerCase() === 'image/gif' || /\.gif$/i.test(options.fileName);
  return {
    task: null,
    promise: Promise.reject(
      new Error(
        isGif
          ? 'This GIF is over 620 KB. Configure Supabase Storage (haxchat-media) to upload large media.'
          : 'Files over 620 KB require Supabase Storage (haxchat-media). Set VITE_SUPABASE_URL, SUPABASE_URL, and SUPABASE_SECRET_KEY on the server.',
      ),
    ),
    cancel: () => {
      cancelled = true;
    },
  };
}
