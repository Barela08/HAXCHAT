export type MediaCategory = 'photo' | 'video' | 'gif' | 'audio' | 'document' | 'voice';

export interface MediaValidationRule {
  category: MediaCategory;
  label: string;
  maxBytes: number;
  maxBytesLabel: string;
  allowedMimeTypes: string[];
  allowedExtensions: string[];
  accept: string;
}

export const MAX_MULTI_FILES = 10;
export const MAX_COMBINED_BYTES = 40 * 1024 * 1024; // 40 MB

export const DANGEROUS_EXTENSIONS = new Set([
  'exe', 'msi', 'bat', 'cmd', 'com', 'scr', 'pif', 'vbs', 'vbe', 'js', 'jse',
  'wsf', 'wsh', 'ps1', 'psm1', 'sh', 'bash', 'zsh', 'app', 'dmg', 'pkg', 'deb',
  'rpm', 'apk', 'aab', 'dll', 'so', 'dylib', 'sys', 'reg', 'hta', 'jar', 'php',
  'py', 'rb', 'pl', 'cgi', 'html', 'htm', 'svg',
]);

export const MEDIA_RULES: Record<MediaCategory, MediaValidationRule> = {
  photo: {
    category: 'photo',
    label: 'Photo',
    maxBytes: 10 * 1024 * 1024,
    maxBytesLabel: '10 MB',
    allowedMimeTypes: [
      'image/jpeg',
      'image/jpg',
      'image/pjpeg',
      'image/jfif',
      'image/png',
      'image/x-png',
      'image/webp',
      'image/avif',
      'image/bmp',
      'image/x-ms-bmp',
      'image/heic',
      'image/heif',
      'image/heic-sequence',
      'image/heif-sequence',
    ],
    allowedExtensions: ['jpg', 'jpeg', 'jfif', 'png', 'webp', 'avif', 'bmp', 'heic', 'heif'],
    accept: 'image/*,.jpg,.jpeg,.jfif,.png,.webp,.avif,.bmp,.heic,.heif',
  },
  video: {
    category: 'video',
    label: 'Video',
    maxBytes: 25 * 1024 * 1024,
    maxBytesLabel: '25 MB',
    allowedMimeTypes: ['video/mp4', 'video/webm', 'video/quicktime'],
    allowedExtensions: ['mp4', 'webm', 'mov'],
    accept: '.mp4,.webm,video/mp4,video/webm',
  },
  gif: {
    category: 'gif',
    label: 'GIF',
    maxBytes: 15 * 1024 * 1024,
    maxBytesLabel: '15 MB',
    allowedMimeTypes: ['image/gif'],
    allowedExtensions: ['gif'],
    accept: '.gif,image/gif',
  },
  audio: {
    category: 'audio',
    label: 'Audio',
    maxBytes: 15 * 1024 * 1024,
    maxBytesLabel: '15 MB',
    allowedMimeTypes: [
      'audio/mpeg',
      'audio/mp3',
      'audio/mp4',
      'audio/x-m4a',
      'audio/wav',
      'audio/x-wav',
      'audio/ogg',
      'audio/webm',
    ],
    allowedExtensions: ['mp3', 'm4a', 'wav', 'ogg', 'webm'],
    accept: '.mp3,.m4a,.wav,.ogg,.webm,audio/mpeg,audio/mp4,audio/wav,audio/ogg,audio/webm',
  },
  voice: {
    category: 'voice',
    label: 'Voice Message',
    maxBytes: 10 * 1024 * 1024,
    maxBytesLabel: '10 MB',
    allowedMimeTypes: ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav', 'audio/mpeg'],
    allowedExtensions: ['webm', 'ogg', 'm4a', 'wav', 'mp3'],
    accept: 'audio/*',
  },
  document: {
    category: 'document',
    label: 'Document',
    maxBytes: 20 * 1024 * 1024,
    maxBytesLabel: '20 MB',
    allowedMimeTypes: [
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.ms-excel',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.ms-powerpoint',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      'text/plain',
      'text/csv',
      'application/zip',
      'application/x-zip-compressed',
    ],
    allowedExtensions: ['pdf', 'doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'txt', 'csv', 'zip'],
    accept: '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip',
  },
};

export function extractFileExtension(fileName: string): string {
  const cleaned = fileName.trim().toLowerCase();
  const lastDot = cleaned.lastIndexOf('.');
  if (lastDot < 0 || lastDot === cleaned.length - 1) return '';
  return cleaned.slice(lastDot + 1);
}

export function sanitizeFileName(fileName: string): string {
  const leaf = fileName.trim().split(/[\\/]/).pop() || '';
  const base = leaf.replace(/[^\w.\-() ]+/g, '_').replace(/\s+/g, '_');
  const trimmed = base.replace(/^\.+/, '');
  if (!trimmed) return 'attachment';
  return trimmed.slice(0, 100);
}

export function isDangerousFile(fileName: string, mimeType = ''): boolean {
  const ext = extractFileExtension(fileName);
  if (ext && DANGEROUS_EXTENSIONS.has(ext)) return true;
  const mime = mimeType.toLowerCase();
  if (
    mime.includes('executable') ||
    mime.includes('x-msdownload') ||
    mime.includes('x-sh') ||
    mime.includes('javascript') ||
    mime.includes('text/html') ||
    mime.includes('image/svg+xml')
  ) {
    return true;
  }
  return false;
}

export interface MediaValidationResult {
  valid: boolean;
  error?: string;
}

export function validateAttachmentFile(
  file: { name: string; size: number; type: string },
  category: MediaCategory,
): MediaValidationResult {
  const rule = MEDIA_RULES[category];
  if (!file.name.trim()) {
    return { valid: false, error: 'File name is missing.' };
  }
  if (isDangerousFile(file.name, file.type)) {
    return {
      valid: false,
      error: `"${file.name}" is blocked for security reasons (executable or script files are not allowed).`,
    };
  }
  if (file.size <= 0) {
    return { valid: false, error: `"${file.name}" appears to be empty.` };
  }
  if (file.size > rule.maxBytes) {
    return {
      valid: false,
      error: `"${file.name}" exceeds the ${rule.maxBytesLabel} limit for ${rule.label.toLowerCase()} files.`,
    };
  }
  const ext = extractFileExtension(file.name);
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();

  const extAllowed = ext ? rule.allowedExtensions.includes(ext) : false;
  const mimeAllowed = mime ? rule.allowedMimeTypes.includes(mime) : false;

  if (category === 'document') {
    if (!extAllowed && !mimeAllowed) {
      return {
        valid: false,
        error: `"${file.name}" is not a supported document format (${rule.allowedExtensions.join(', ').toUpperCase()}).`,
      };
    }
    // Reject obvious mismatch where extension is allowed but MIME is HTML/script/image/video
    if (mime && !mimeAllowed && mime !== 'application/octet-stream') {
      return {
        valid: false,
        error: `"${file.name}" has an unexpected file type (${mime}) and was rejected.`,
      };
    }
  } else if (category === 'photo') {
    const isOtherSafeImageMime =
      mime.startsWith('image/') &&
      mime !== 'image/gif' &&
      mime !== 'image/svg+xml' &&
      !mime.includes('svg');
    if (
      !mimeAllowed &&
      !isOtherSafeImageMime &&
      !(extAllowed && (!mime || mime === 'application/octet-stream'))
    ) {
      return {
        valid: false,
        error: `"${file.name}" is not a supported ${rule.label.toLowerCase()} format (${rule.allowedExtensions.join(', ').toUpperCase()}).`,
      };
    }
  } else {
    if (!mimeAllowed && !(extAllowed && (!mime || mime === 'application/octet-stream'))) {
      return {
        valid: false,
        error: `"${file.name}" is not a supported ${rule.label.toLowerCase()} format (${rule.allowedExtensions.join(', ').toUpperCase()}).`,
      };
    }
  }

  return { valid: true };
}

/**
 * Story/Update video validation: enforces safe video file type & blocks executables,
 * while allowing any file size (clips over 30s are automatically trimmed client-side).
 */
export function validateStoryVideoFile(
  file: { name: string; size: number; type: string },
): MediaValidationResult {
  if (!file.name.trim()) {
    return { valid: false, error: 'File name is missing.' };
  }
  if (isDangerousFile(file.name, file.type)) {
    return {
      valid: false,
      error: `"${file.name}" is blocked for security reasons.`,
    };
  }
  if (file.size <= 0) {
    return { valid: false, error: `"${file.name}" appears to be empty.` };
  }
  const ext = extractFileExtension(file.name);
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  const isVideoMime = mime.startsWith('video/');
  const isVideoExt = ['mp4', 'webm', 'mov', 'm4v', '3gp', 'mkv', 'avi', 'ogv'].includes(ext);
  if (!isVideoMime && !isVideoExt) {
    return {
      valid: false,
      error: `"${file.name}" is not a supported video file. Please pick an MP4, WebM, or MOV video.`,
    };
  }
  return { valid: true };
}

export function validateAttachmentBatch(
  files: Array<{ name: string; size: number; type: string }>,
  existingCount = 0,
  existingBytes = 0,
): MediaValidationResult {
  if (existingCount + files.length > MAX_MULTI_FILES) {
    return { valid: false, error: `You can attach up to ${MAX_MULTI_FILES} files per message.` };
  }
  const totalBytes = existingBytes + files.reduce((sum, f) => sum + f.size, 0);
  if (totalBytes > MAX_COMBINED_BYTES) {
    return { valid: false, error: 'Combined attachments exceed the 40 MB message limit.' };
  }
  return { valid: true };
}

/**
 * Verifies magic bytes on the client for key binary types so renamed executables
 * cannot masquerade as images, PDFs, GIFs, or ZIP archives.
 */
export async function verifyFileMagicBytes(file: File, category: MediaCategory): Promise<MediaValidationResult> {
  if (category === 'voice') return { valid: true };
  try {
    const slice = await file.slice(0, 16).arrayBuffer();
    const bytes = new Uint8Array(slice);
    if (bytes.length < 4) return { valid: true };

    const isExeMz = bytes[0] === 0x4d && bytes[1] === 0x5a; // Windows PE "MZ"
    const isElf = bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46; // Linux ELF
    const isShebang = bytes[0] === 0x23 && bytes[1] === 0x21; // "#!"
    if (isExeMz || isElf || isShebang) {
      return {
        valid: false,
        error: `"${file.name}" contains executable binary headers and was blocked.`,
      };
    }

    if (category === 'gif') {
      const sig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
      if (sig !== 'GIF8') {
        return { valid: false, error: `"${file.name}" is not a valid animated GIF file.` };
      }
    }

    if (category === 'document' && extractFileExtension(file.name) === 'pdf') {
      const pdfSig = String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]);
      if (pdfSig !== '%PDF') {
        return { valid: false, error: `"${file.name}" is not a valid PDF document.` };
      }
    }

    return { valid: true };
  } catch {
    return { valid: true };
  }
}

export function formatStorageError(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  if (code === 'storage/canceled') return 'Upload cancelled.';
  if (code === 'storage/unauthorized') {
    return 'Firebase Storage denied this upload. Verify Storage security rules on project haxchat-855fb.';
  }
  if (code === 'storage/bucket-not-found' || code === 'storage/project-not-found') {
    return 'Firebase Storage bucket (haxchat-855fb.firebasestorage.app) is not initialized yet in Firebase Console.';
  }
  if (code === 'storage/quota-exceeded') {
    return 'Firebase Storage free-tier quota has been reached. Try again later or upgrade only with explicit approval.';
  }
  if (code === 'storage/retry-limit-exceeded') {
    return 'Upload timed out. Check your internet connection and retry.';
  }
  if (code === 'permission-denied') {
    return 'Message could not be sent. This user may have blocked you or the request is still pending.';
  }
  if (code === 'resource-exhausted' || code === 'invalid-argument') {
    return 'This image is slightly too large for chat sync. Try sending a smaller image or screenshot.';
  }
  if (code === 'unavailable' || code === 'deadline-exceeded') {
    return 'Network is slow or offline. Check your connection and tap Send to retry.';
  }
  const message = error instanceof Error ? error.message : String(error);
  if (/620 KB|450 KB|auto-compressed|smaller GIF/i.test(message)) {
    return message;
  }
  if (/could not open this image|too large after compression|valid image file|svg images/i.test(message)) {
    return message;
  }
  if (/cors|network|failed to fetch|storage/i.test(message)) {
    return 'Files over 620 KB need Firebase Storage enabled on haxchat-855fb. Photos are auto-compressed and send automatically.';
  }
  return message || 'File upload failed. Please retry.';
}

export function formatDurationSeconds(seconds: number | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
