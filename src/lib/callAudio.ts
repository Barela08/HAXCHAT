/**
 * Centralized registry for active call ringtones, dialing tones, and AudioContext
 * instances so call termination / acceptance ALWAYS silences audio immediately
 * with zero trailing ringing or leaked oscillator loops.
 */

const activeAudioElements = new Set<HTMLAudioElement>();
const activeAudioContexts = new Set<AudioContext>();
const activeTimers = new Set<number>();
const activeBlobUrls = new Set<string>();

export function registerCallAudioElement(audio: HTMLAudioElement): () => void {
  activeAudioElements.add(audio);
  return () => {
    activeAudioElements.delete(audio);
  };
}

export function registerCallAudioContext(ctx: AudioContext): () => void {
  activeAudioContexts.add(ctx);
  return () => {
    activeAudioContexts.delete(ctx);
  };
}

export function registerCallAudioTimer(timerId: number): () => void {
  activeTimers.add(timerId);
  return () => {
    activeTimers.delete(timerId);
  };
}

export function registerCallBlobUrl(url: string): () => void {
  activeBlobUrls.add(url);
  return () => {
    activeBlobUrls.delete(url);
  };
}

/**
 * Synchronously pauses, resets, and destroys every active ringtone / dialing audio
 * element, closes every WebAudio AudioContext, clears ring timers, revokes blob URLs,
 * and stops device vibration.
 */
export function stopAllActiveRingtones(): void {
  activeTimers.forEach((id) => {
    try {
      window.clearInterval(id);
      window.clearTimeout(id);
    } catch {
      // ignore
    }
  });
  activeTimers.clear();

  activeAudioElements.forEach((audio) => {
    try {
      audio.pause();
      audio.currentTime = 0;
      audio.src = '';
      audio.load();
    } catch {
      // ignore
    }
  });
  activeAudioElements.clear();

  activeBlobUrls.forEach((url) => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // ignore
    }
  });
  activeBlobUrls.clear();

  activeAudioContexts.forEach((ctx) => {
    try {
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    } catch {
      // ignore
    }
  });
  activeAudioContexts.clear();

  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(0);
    } catch {
      // ignore
    }
  }
}

/**
 * Helper to stop and disable all tracks inside a MediaStream explicitly.
 */
export function stopMediaStreamTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.onended = null;
        track.enabled = false;
        track.stop();
      } catch {
        // ignore individual track stop errors
      }
    });
  } catch {
    // ignore
  }
}
