import { ref, uploadBytesResumable, type UploadTask } from 'firebase/storage';
import { storage } from './firebase';
import { sanitizeFileName } from './mediaValidation';

export interface ActiveUploadHandle {
  task: UploadTask;
  promise: Promise<{ downloadUrl: string; storagePath: string }>;
  cancel: () => void;
}

export function uploadConversationAttachment(options: {
  conversationId: string;
  messageId: string;
  file: Blob;
  fileName: string;
  contentType: string;
  onProgress: (percent: number) => void;
}): ActiveUploadHandle {
  const safeName = sanitizeFileName(options.fileName);
  const storagePath = `conversations/${options.conversationId}/attachments/${options.messageId}_${safeName}`;
  const fileRef = ref(storage, storagePath);

  const task = uploadBytesResumable(fileRef, options.file, {
    contentType: options.contentType || 'application/octet-stream',
    customMetadata: {
      originalName: safeName,
      conversationId: options.conversationId,
    },
  });

  const promise = new Promise<{ downloadUrl: string; storagePath: string }>((resolve, reject) => {
    task.on(
      'state_changed',
      (snapshot) => {
        const pct = snapshot.totalBytes > 0
          ? Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100)
          : 0;
        options.onProgress(pct);
      },
      (error) => reject(error),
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
      task.cancel();
    },
  };
}
