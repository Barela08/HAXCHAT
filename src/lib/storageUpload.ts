import { ref, uploadBytesResumable, type UploadTask } from 'firebase/storage';
import { storage } from './firebase';
import { compressImageToDataUrl } from './media';
import { sanitizeFileName } from './mediaValidation';

/**
 * Raw byte threshold for sending non-image files (voice, audio, GIF, small docs)
 * inline inside Firestore documents on the zero-budget Spark free tier.
 * Base64 adds ~33% overhead, so 620 KB raw (~826 KB encoded) stays below Firestore's 1 MiB limit.
 */
export const MAX_INLINE_FILE_BYTES = 620 * 1024;

export interface UploadAttachmentResult {
  downloadUrl?: string;
  dataUrl?: string;
  storagePath?: string;
}

export interface ActiveUploadHandle {
  task: UploadTask | null;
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
 * - Photos (JPG/PNG/WEBP/AVIF/BMP/HEIC/etc.) are auto-compressed client-side and stored
 *   inline in Firestore so they always work reliably on the ₹0 free tier without paid Storage.
 * - Animated GIFs and small non-photo files (<= 620 KB) are also encoded inline in Firestore.
 * - Larger non-photo files (> 620 KB) attempt Firebase Storage and return an actionable error
 *   if Storage is not enabled on the project.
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

  // 1. Photos: always compress to compact JPEG dataUrl (works 100% on ₹0 Spark tier)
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

  // 2. Animated GIFs & small non-photo files (<= 620 KB): inline dataUrl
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

  // 3. Large non-photo files (> 620 KB): attempt Firebase Storage if enabled
  const isGif =
    (options.contentType || '').toLowerCase() === 'image/gif' || /\.gif$/i.test(options.fileName);
  const storagePath = `conversations/${options.conversationId}/attachments/${options.messageId}_${safeName}`;
  const fileRef = ref(storage, storagePath);

  const task = uploadBytesResumable(fileRef, options.file, {
    contentType: options.contentType || 'application/octet-stream',
    customMetadata: {
      originalName: safeName,
      conversationId: options.conversationId,
    },
  });

  const promise = new Promise<UploadAttachmentResult>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) => {
        const pct = snapshot.totalBytes > 0
          ? Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)
          : 0;
        options.onProgress(pct);
      },
      (error) => {
        const msg = error instanceof Error ? error.message : String(error);
        const code = typeof error === 'object' && error !== null && 'code' in error
          ? String((error as { code?: unknown }).code)
          : '';
        if (code === 'storage/canceled') {
          reject(error);
          return;
        }
        if (
          code === 'storage/unknown' ||
          code === 'storage/bucket-not-found' ||
          code === 'storage/project-not-found' ||
          code === 'storage/unauthorized' ||
          code === 'storage/unauthenticated' ||
          code === 'storage/retry-limit-exceeded' ||
          /cors|network|failed to fetch|storage|server response/i.test(msg)
        ) {
          reject(
            new Error(
              isGif
                ? 'This GIF is over 620 KB. Pick a smaller GIF (under 620 KB) or send one of the built-in animated GIFs from the GIF picker!'
                : 'Files over 620 KB need cloud storage enabled. Photos auto-compress and send automatically — for videos or files, pick one under 620 KB.',
            ),
          );
          return;
        }
        reject(error);
      },
      async () => {
        try {
          const { getDownloadURL } = await import('firebase/storage');
          const downloadUrl = await getDownloadURL(task.snapshot.ref);
          resolve({ downloadUrl, storagePath });
        } catch (err) {
          reject(err);
        }
      },
    );
  });

  return {
    task,
    promise,
    cancel: () => {
      cancelled = true;
      task.cancel();
    },
  };
}
