/**
 * Centralized registry for active call ringtones, outgoing ringback tones,
 * call-ended buzzers, and AudioContext instances so call termination / acceptance
 * ALWAYS silences ringing immediately with zero trailing loops.
 */

const activeAudioElements = new Set<HTMLAudioElement>();
const activeAudioContexts = new Set<AudioContext>();
const activeTimers = new Set<number>();
const activeBlobUrls = new Set<string>();

let sharedUnlockInstalled = false;
let unlockedFlag = false;

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

/**
 * Unlocks Web Audio on the first user gesture so incoming ringtones and outgoing
 * ringback tones play reliably on Android Chrome, Edge, and iOS Safari.
 */
export function unlockCallAudio(): void {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return;
  try {
    const ctx = new Ctor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.02);
    void ctx.resume().finally(() => {
      window.setTimeout(() => {
        void ctx.close().catch(() => {});
      }, 120);
    });
    unlockedFlag = true;
  } catch {
    // ignore autoplay restriction errors
  }
}

export function installCallAudioUnlockListener(): void {
  if (sharedUnlockInstalled || typeof window === 'undefined') return;
  sharedUnlockInstalled = true;
  const onFirstGesture = () => {
    if (!unlockedFlag) {
      unlockCallAudio();
    }
    window.removeEventListener('pointerdown', onFirstGesture, true);
    window.removeEventListener('touchstart', onFirstGesture, true);
    window.removeEventListener('keydown', onFirstGesture, true);
  };
  window.addEventListener('pointerdown', onFirstGesture, { capture: true, passive: true });
  window.addEventListener('touchstart', onFirstGesture, { capture: true, passive: true });
  window.addEventListener('keydown', onFirstGesture, { capture: true, passive: true });
}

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
 * Starts a classic audible outgoing ringback tone ("trrring... trrring...")
 * using dual-tone telephony frequencies (400 Hz + 450 Hz) matching Indian/global
 * ring cadence: 0.4s ON, 0.2s OFF, 0.4s ON, 2.0s pause.
 * Returns a cleanup function that stops only this ringback loop.
 */
export function startOutgoingRingbackTone(): () => void {
  const Ctor = getAudioContextCtor();
  if (!Ctor) return () => {};

  let stopped = false;
  let ctx: AudioContext | null = null;
  let unregisterCtx: (() => void) | null = null;
  let unregisterTimer: (() => void) | null = null;
  let intervalId: number | null = null;

  const ensureContext = async (): Promise<AudioContext | null> => {
    if (stopped) return null;
    if (!ctx || ctx.state === 'closed') {
      try {
        ctx = new Ctor();
        unregisterCtx = registerCallAudioContext(ctx);
      } catch {
        return null;
      }
    }
    if (ctx.state === 'suspended') {
      try {
        await ctx.resume();
      } catch {
        // may remain suspended until next user gesture
      }
    }
    return ctx.state === 'closed' ? null : ctx;
  };

  const playBurst = (audioCtx: AudioContext, startOffsetSec: number, durationSec: number) => {
    const startTime = audioCtx.currentTime + startOffsetSec;
    const endTime = startTime + durationSec;

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0001, startTime);
    gain.gain.linearRampToValueAtTime(0.2, startTime + 0.025);
    gain.gain.setValueAtTime(0.2, Math.max(startTime + 0.03, endTime - 0.03));
    gain.gain.exponentialRampToValueAtTime(0.0001, endTime);

    const oscA = audioCtx.createOscillator();
    const oscB = audioCtx.createOscillator();
    oscA.type = 'sine';
    oscB.type = 'sine';
    oscA.frequency.setValueAtTime(400, startTime);
    oscB.frequency.setValueAtTime(450, startTime);

    oscA.connect(gain);
    oscB.connect(gain);
    gain.connect(audioCtx.destination);

    oscA.start(startTime);
    oscB.start(startTime);
    oscA.stop(endTime + 0.02);
    oscB.stop(endTime + 0.02);
  };

  const triggerRingCycle = () => {
    if (stopped) return;
    void ensureContext().then((audioCtx) => {
      if (stopped || !audioCtx) return;
      try {
        playBurst(audioCtx, 0.0, 0.4);
        playBurst(audioCtx, 0.6, 0.4);
      } catch {
        // ignore audio scheduling errors
      }
    });
  };

  triggerRingCycle();
  intervalId = window.setInterval(triggerRingCycle, 3000);
  unregisterTimer = registerCallAudioTimer(intervalId);

  return () => {
    if (stopped) return;
    stopped = true;
    if (intervalId !== null) {
      window.clearInterval(intervalId);
      intervalId = null;
    }
    unregisterTimer?.();
    unregisterCtx?.();
    if (ctx && ctx.state !== 'closed') {
      try {
        void ctx.close().catch(() => {});
      } catch {
        // ignore
      }
    }
    ctx = null;
  };
}

/**
 * Plays a short, clear call-ended / call-cut buzzer (3 quick descending busy beeps)
 * on a dedicated self-closing AudioContext so stopAllActiveRingtones() never cuts it off.
 */
export function playCallEndBuzzer(): void {
  const Ctor = getAudioContextCtor();
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate([90, 50, 120]);
    } catch {
      // ignore
    }
  }
  if (!Ctor) return;

  try {
    const ctx = new Ctor();
    const run = () => {
      try {
        const now = ctx.currentTime;
        const beeps = [
          { freq: 480, start: 0.0, dur: 0.14 },
          { freq: 420, start: 0.19, dur: 0.14 },
          { freq: 340, start: 0.38, dur: 0.22 },
        ];
        for (const b of beeps) {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(b.freq, now + b.start);
          gain.gain.setValueAtTime(0.0001, now + b.start);
          gain.gain.linearRampToValueAtTime(0.24, now + b.start + 0.015);
          gain.gain.setValueAtTime(0.22, now + b.start + b.dur - 0.025);
          gain.gain.exponentialRampToValueAtTime(0.0001, now + b.start + b.dur);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start(now + b.start);
          osc.stop(now + b.start + b.dur + 0.02);
        }
      } catch {
        // ignore
      }
      window.setTimeout(() => {
        if (ctx.state !== 'closed') {
          void ctx.close().catch(() => {});
        }
      }, 780);
    };

    if (ctx.state === 'suspended') {
      void ctx.resume().then(run).catch(run);
    } else {
      run();
    }
  } catch {
    // ignore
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
