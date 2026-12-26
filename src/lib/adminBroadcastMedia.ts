import { isSupabaseConfigured, uploadMediaToSupabase } from './dataService';
import { compressImageToDataUrl } from './media';

export interface BroadcastMediaAttachment {
  mediaType: 'image' | 'video';
  /** Public HTTPS URL (Supabase Storage) when uploaded */
  mediaUrl?: string;
  /** Compact inline data URL fallback for small photos/videos */
  mediaDataUrl?: string;
  /** Display preview URL in the admin modal */
  previewUrl: string;
  mediaName: string;
  mimeType: string;
  sizeBytes: number;
}

function readAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error('Could not read selected file.'));
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

/**
 * Prepares a photo or video file for Admin Support Broadcast or Email Broadcast.
 * Always tries Supabase Storage first (for full-size videos & photos), then cleanly
 * falls back to compact inline data URLs within target size budgets.
 */
export async function prepareAdminBroadcastMedia(
  file: File,
  target: 'support' | 'email',
): Promise<BroadcastMediaAttachment> {
  const mime = (file.type || '').toLowerCase();
  const isImage = mime.startsWith('image/') || /\.(jpe?g|png|webp|gif|avif|bmp|heic|heif)$/i.test(file.name);
  const isVideo = mime.startsWith('video/') || /\.(mp4|webm|mov|m4v|3gp|mkv)$/i.test(file.name);

  if (!isImage && !isVideo) {
    throw new Error('Sirf Photo (image) ya Video file select karein.');
  }

  const mediaType: 'image' | 'video' = isVideo ? 'video' : 'image';
  const safeName = (file.name || (isVideo ? 'video.mp4' : 'photo.jpg')).slice(0, 120);

  if (isSupabaseConfigured()) {
    try {
      const uploaded = await uploadMediaToSupabase({
        file,
        fileName: safeName,
        contentType: file.type || (isVideo ? 'video/mp4' : 'image/jpeg'),
        folder: 'messages',
      });
      if (uploaded.media_url && /^https:\/\//i.test(uploaded.media_url)) {
        return {
          mediaType,
          mediaUrl: uploaded.media_url,
          previewUrl: uploaded.media_url,
          mediaName: safeName,
          mimeType: file.type || (isVideo ? 'video/mp4' : 'image/jpeg'),
          sizeBytes: file.size,
        };
      }
    } catch {
      // Fallback to inline compressed media below when Storage upload fails
    }
  }

  if (isImage) {
    const maxChars = target === 'support' ? 420_000 : 650_000;
    const dataUrl = await compressImageToDataUrl(file, target === 'support' ? 960 : 1200, 0.8, maxChars);
    return {
      mediaType: 'image',
      mediaDataUrl: dataUrl,
      previewUrl: dataUrl,
      mediaName: safeName,
      mimeType: 'image/jpeg',
      sizeBytes: file.size,
    };
  }

  // Video fallback without external Storage
  const maxVideoBytes = target === 'support' ? 400 * 1024 : 4 * 1024 * 1024;
  if (file.size > maxVideoBytes) {
    throw new Error(
      target === 'support'
        ? 'Badi video ke liye Supabase Storage configure hona chahiye, ya 400 KB se chhoti video select karein.'
        : 'Email video attachment max 4 MB ho sakta hai (ya Supabase Storage configure karein badi videos ke liye).',
    );
  }
  const dataUrl = await readAsDataUrl(file);
  return {
    mediaType: 'video',
    mediaDataUrl: dataUrl,
    previewUrl: dataUrl,
    mediaName: safeName,
    mimeType: file.type || 'video/mp4',
    sizeBytes: file.size,
  };
}
