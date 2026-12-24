export type StoryBackgroundId =
  | 'obsidian'
  | 'emerald'
  | 'ocean'
  | 'sunset'
  | 'violet'
  | 'rose'
  | 'gold'
  | 'aurora'
  | 'forest'
  | 'slate';

export type StoryFontId = 'display' | 'sans' | 'mono' | 'serif';

export type StoryFilterId =
  | 'none'
  | 'warm'
  | 'cool'
  | 'vivid'
  | 'mono'
  | 'vintage'
  | 'glow'
  | 'contrast';

export type StoryTextPosition = 'top' | 'center' | 'bottom';

export interface StoryBackgroundPreset {
  id: StoryBackgroundId;
  label: string;
  solidColor: string;
  backgroundCss: string;
}

export interface StoryFontPreset {
  id: StoryFontId;
  label: string;
  className: string;
}

export interface StoryFilterPreset {
  id: StoryFilterId;
  label: string;
  cssFilter: string;
}

export interface StoryMusicTrack {
  id: string; // e.g. 'preset:lofi_chill'
  title: string;
  artist: string;
  genre: string;
  bpm: number;
  accentColor: string;
}

export const STORY_BACKGROUNDS: StoryBackgroundPreset[] = [
  { id: 'obsidian', label: 'Obsidian', solidColor: '#111A14', backgroundCss: 'linear-gradient(145deg, #0D1510 0%, #16261C 100%)' },
  { id: 'emerald', label: 'Emerald', solidColor: '#0E3B2B', backgroundCss: 'linear-gradient(145deg, #0B2E22 0%, #16794B 60%, #1EC971 100%)' },
  { id: 'ocean', label: 'Ocean', solidColor: '#0B3544', backgroundCss: 'linear-gradient(145deg, #082032 0%, #0E5A70 55%, #00B4C6 100%)' },
  { id: 'sunset', label: 'Sunset', solidColor: '#5B2333', backgroundCss: 'linear-gradient(145deg, #3B122E 0%, #B83B5E 52%, #F08A5D 100%)' },
  { id: 'violet', label: 'Violet', solidColor: '#2B1B4A', backgroundCss: 'linear-gradient(145deg, #160F29 0%, #4C2A85 55%, #8A4FFF 100%)' },
  { id: 'rose', label: 'Rose', solidColor: '#4A182D', backgroundCss: 'linear-gradient(145deg, #240B1A 0%, #83214B 58%, #E94F80 100%)' },
  { id: 'gold', label: 'Gold', solidColor: '#4D330A', backgroundCss: 'linear-gradient(145deg, #291B05 0%, #8C5A0B 55%, #F2B705 100%)' },
  { id: 'aurora', label: 'Aurora', solidColor: '#0D2F2E', backgroundCss: 'linear-gradient(145deg, #071923 0%, #0F5257 45%, #39E879 100%)' },
  { id: 'forest', label: 'Forest', solidColor: '#1E2E20', backgroundCss: 'linear-gradient(145deg, #121E15 0%, #2C4A32 60%, #527956 100%)' },
  { id: 'slate', label: 'Slate', solidColor: '#1C2833', backgroundCss: 'linear-gradient(145deg, #0F172A 0%, #273449 55%, #475569 100%)' },
];

export const STORY_FONTS: StoryFontPreset[] = [
  { id: 'display', label: 'Bold', className: 'font-display font-extrabold tracking-tight' },
  { id: 'sans', label: 'Clean', className: 'font-sans font-semibold tracking-normal' },
  { id: 'mono', label: 'Type', className: 'font-mono font-semibold tracking-wide' },
  { id: 'serif', label: 'Classic', className: 'font-serif italic font-semibold tracking-normal' },
];

export const STORY_FILTERS: StoryFilterPreset[] = [
  { id: 'none', label: 'Normal', cssFilter: 'none' },
  { id: 'warm', label: 'Warm', cssFilter: 'sepia(0.28) saturate(1.25) brightness(1.04)' },
  { id: 'cool', label: 'Cool', cssFilter: 'hue-rotate(185deg) saturate(0.88) brightness(1.05)' },
  { id: 'vivid', label: 'Vivid', cssFilter: 'saturate(1.55) contrast(1.1)' },
  { id: 'mono', label: 'B&W', cssFilter: 'grayscale(1) contrast(1.12)' },
  { id: 'vintage', label: 'Vintage', cssFilter: 'sepia(0.45) contrast(0.92) brightness(0.96)' },
  { id: 'glow', label: 'Glow', cssFilter: 'brightness(1.12) saturate(1.15) contrast(0.96)' },
  { id: 'contrast', label: 'Drama', cssFilter: 'contrast(1.32) saturate(1.1) brightness(0.96)' },
];

export const STORY_STICKERS = [
  '🔥', '❤️', '✨', '🎉', '😎', '🎶', '💯', '🌙',
  '⚡', '🚀', '😂', '😍', '🙏', '👑', '💫', '🎧',
];

export const STORY_QUICK_REACTIONS = ['❤️', '🔥', '😂', '😍', '👏', '🙌'];

export const STORY_MUSIC_TRACKS: StoryMusicTrack[] = [
  { id: 'preset:lofi_chill', title: 'Midnight Lo-Fi', artist: 'HAXCHAT Beats', genre: 'Chill', bpm: 78, accentColor: '#39E879' },
  { id: 'preset:cyber_pulse', title: 'Neon Drive', artist: 'HackifyPro Synth', genre: 'Synthwave', bpm: 108, accentColor: '#00C8D7' },
  { id: 'preset:morning_acoustic', title: 'Golden Morning', artist: 'HAXCHAT Studio', genre: 'Acoustic', bpm: 92, accentColor: '#F2B705' },
  { id: 'preset:club_groove', title: 'Emerald Bounce', artist: 'HAXCHAT Beats', genre: 'Dance', bpm: 120, accentColor: '#1EC971' },
  { id: 'preset:indian_vibe', title: 'Monsoon Breeze', artist: 'Desi Fusion', genre: 'Fusion', bpm: 96, accentColor: '#F08A5D' },
  { id: 'preset:deep_focus', title: 'Starlight Drift', artist: 'Ambient Lab', genre: 'Ambient', bpm: 68, accentColor: '#8A4FFF' },
  { id: 'preset:trap_night', title: 'Dark Horizon', artist: 'Night Crew', genre: 'Hip-Hop', bpm: 132, accentColor: '#E94F80' },
  { id: 'preset:happy_pop', title: 'Sunny Day', artist: 'Vibe Collective', genre: 'Pop', bpm: 112, accentColor: '#38BDF8' },
];

export function getStoryBackgroundStyle(gradientId?: string, fallbackColor?: string): string {
  const found = STORY_BACKGROUNDS.find((b) => b.id === gradientId);
  if (found) return found.backgroundCss;
  return fallbackColor || STORY_BACKGROUNDS[0].backgroundCss;
}

export function getStoryFontClass(fontId?: string): string {
  return STORY_FONTS.find((f) => f.id === fontId)?.className || STORY_FONTS[0].className;
}

export function getStoryFilterCss(filterId?: string): string {
  return STORY_FILTERS.find((f) => f.id === filterId)?.cssFilter || 'none';
}

export function normalizeStoryAudioMime(
  file: File,
): 'audio/mpeg' | 'audio/wav' | 'audio/ogg' | 'audio/webm' | 'audio/mp4' {
  const mime = (file.type || '').toLowerCase().split(';')[0].trim();
  if (mime === 'audio/wav' || mime === 'audio/x-wav') return 'audio/wav';
  if (mime === 'audio/ogg') return 'audio/ogg';
  if (mime === 'audio/webm') return 'audio/webm';
  if (mime === 'audio/mp4' || mime === 'audio/x-m4a' || mime === 'audio/aac') return 'audio/mp4';
  if (/\.wav$/i.test(file.name)) return 'audio/wav';
  if (/\.ogg$/i.test(file.name)) return 'audio/ogg';
  if (/\.webm$/i.test(file.name)) return 'audio/webm';
  if (/\.m4a$/i.test(file.name)) return 'audio/mp4';
  return 'audio/mpeg';
}

export function isPresetAudioUrl(url?: string | null): boolean {
  return Boolean(url && url.startsWith('preset:'));
}

// ---------- Built-in Web Audio Music Engine (zero external requests, instant playback) ----------

interface PresetPattern {
  bpm: number;
  chords: number[][];
  melody: number[];
  wave: OscillatorType;
  bassWave: OscillatorType;
  kickPattern: number[];
  hatPattern: number[];
  filterFreq: number;
}

const PRESET_PATTERNS: Record<string, PresetPattern> = {
  'preset:lofi_chill': {
    bpm: 78,
    chords: [[261.63, 329.63, 392.0, 493.88], [220.0, 261.63, 329.63, 392.0], [174.61, 220.0, 261.63, 329.63], [196.0, 246.94, 293.66, 392.0]],
    melody: [523.25, 0, 493.88, 392.0, 440.0, 0, 329.63, 0],
    wave: 'triangle',
    bassWave: 'sine',
    kickPattern: [1, 0, 0, 0, 1, 0, 1, 0],
    hatPattern: [0, 1, 0, 1, 0, 1, 0, 1],
    filterFreq: 1100,
  },
  'preset:cyber_pulse': {
    bpm: 108,
    chords: [[110.0, 164.81, 220.0], [87.31, 130.81, 174.61], [130.81, 196.0, 261.63], [98.0, 146.83, 196.0]],
    melody: [440.0, 523.25, 659.25, 523.25, 392.0, 523.25, 587.33, 659.25],
    wave: 'sawtooth',
    bassWave: 'sawtooth',
    kickPattern: [1, 0, 1, 0, 1, 0, 1, 0],
    hatPattern: [1, 1, 1, 1, 1, 1, 1, 1],
    filterFreq: 1600,
  },
  'preset:morning_acoustic': {
    bpm: 92,
    chords: [[293.66, 369.99, 440.0], [220.0, 277.18, 329.63], [246.94, 293.66, 369.99], [196.0, 246.94, 293.66]],
    melody: [587.33, 440.0, 493.88, 587.33, 659.25, 587.33, 493.88, 440.0],
    wave: 'triangle',
    bassWave: 'triangle',
    kickPattern: [1, 0, 0, 1, 0, 0, 1, 0],
    hatPattern: [0, 0, 1, 0, 0, 1, 0, 1],
    filterFreq: 2100,
  },
  'preset:club_groove': {
    bpm: 120,
    chords: [[261.63, 311.13, 392.0], [233.08, 293.66, 349.23], [207.65, 261.63, 311.13], [196.0, 246.94, 293.66]],
    melody: [523.25, 0, 622.25, 587.33, 523.25, 0, 466.16, 392.0],
    wave: 'square',
    bassWave: 'triangle',
    kickPattern: [1, 0, 1, 0, 1, 0, 1, 0],
    hatPattern: [0, 1, 0, 1, 0, 1, 0, 1],
    filterFreq: 1450,
  },
  'preset:indian_vibe': {
    bpm: 96,
    chords: [[293.66, 349.23, 440.0], [261.63, 329.63, 392.0], [233.08, 293.66, 349.23], [220.0, 261.63, 329.63]],
    melody: [587.33, 659.25, 698.46, 587.33, 523.25, 440.0, 523.25, 440.0],
    wave: 'sine',
    bassWave: 'triangle',
    kickPattern: [1, 0, 1, 1, 0, 1, 0, 0],
    hatPattern: [1, 0, 1, 0, 1, 1, 0, 1],
    filterFreq: 1850,
  },
  'preset:deep_focus': {
    bpm: 68,
    chords: [[220.0, 261.63, 329.63, 392.0], [196.0, 246.94, 293.66, 349.23], [174.61, 220.0, 261.63, 329.63], [164.81, 196.0, 246.94, 293.66]],
    melody: [329.63, 0, 0, 392.0, 440.0, 0, 0, 329.63],
    wave: 'sine',
    bassWave: 'sine',
    kickPattern: [0, 0, 0, 0, 0, 0, 0, 0],
    hatPattern: [0, 0, 0, 0, 0, 0, 0, 0],
    filterFreq: 950,
  },
  'preset:trap_night': {
    bpm: 132,
    chords: [[130.81, 155.56, 196.0], [123.47, 146.83, 185.0], [103.83, 130.81, 155.56], [98.0, 123.47, 146.83]],
    melody: [392.0, 0, 311.13, 0, 293.66, 261.63, 0, 311.13],
    wave: 'triangle',
    bassWave: 'sine',
    kickPattern: [1, 0, 0, 1, 0, 0, 1, 0],
    hatPattern: [1, 1, 1, 1, 1, 1, 1, 1],
    filterFreq: 1300,
  },
  'preset:happy_pop': {
    bpm: 112,
    chords: [[261.63, 329.63, 392.0], [196.0, 246.94, 293.66], [220.0, 261.63, 329.63], [174.61, 220.0, 261.63]],
    melody: [523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 523.25, 0],
    wave: 'triangle',
    bassWave: 'triangle',
    kickPattern: [1, 0, 1, 0, 1, 0, 1, 0],
    hatPattern: [0, 1, 0, 1, 0, 1, 0, 1],
    filterFreq: 2300,
  },
};

export interface PresetAudioHandle {
  stop: () => void;
  setMuted: (muted: boolean) => void;
}

export function startPresetTrack(presetId: string, muted = false): PresetAudioHandle {
  const pattern = PRESET_PATTERNS[presetId] || PRESET_PATTERNS['preset:lofi_chill'];
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      : undefined;

  if (!AudioCtx) {
    return { stop: () => {}, setMuted: () => {} };
  }

  let ctx: AudioContext | null = null;
  let master: GainNode | null = null;
  let timer: number | null = null;
  let stopped = false;

  try {
    ctx = new AudioCtx();
    master = ctx.createGain();
    master.gain.value = muted ? 0 : 0.22;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = pattern.filterFreq;
    filter.connect(master);
    master.connect(ctx.destination);

    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }

    const stepMs = (60 / pattern.bpm / 2) * 1000;
    let step = 0;

    const triggerTick = () => {
      if (stopped || !ctx || ctx.state === 'closed') return;
      const now = ctx.currentTime;
      const barStep = step % 8;
      const chordIdx = Math.floor(step / 8) % pattern.chords.length;
      const chord = pattern.chords[chordIdx];

      // Chord pad on start of bar
      if (barStep === 0) {
        chord.forEach((freq) => {
          if (!ctx) return;
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = pattern.wave;
          osc.frequency.setValueAtTime(freq, now);
          const dur = (stepMs * 7.5) / 1000;
          gain.gain.setValueAtTime(0.001, now);
          gain.gain.exponentialRampToValueAtTime(0.08, now + 0.08);
          gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
          osc.connect(gain);
          gain.connect(filter);
          osc.start(now);
          osc.stop(now + dur + 0.02);
        });

        // Bass note
        const bass = ctx.createOscillator();
        const bGain = ctx.createGain();
        bass.type = pattern.bassWave;
        bass.frequency.setValueAtTime(chord[0] / 2, now);
        const bDur = (stepMs * 6.5) / 1000;
        bGain.gain.setValueAtTime(0.001, now);
        bGain.gain.exponentialRampToValueAtTime(0.16, now + 0.03);
        bGain.gain.exponentialRampToValueAtTime(0.001, now + bDur);
        bass.connect(bGain);
        bGain.connect(filter);
        bass.start(now);
        bass.stop(now + bDur + 0.02);
      }

      // Melody pluck
      const melFreq = pattern.melody[barStep];
      if (melFreq > 0) {
        const mOsc = ctx.createOscillator();
        const mGain = ctx.createGain();
        mOsc.type = 'sine';
        mOsc.frequency.setValueAtTime(melFreq, now);
        const mDur = (stepMs * 1.6) / 1000;
        mGain.gain.setValueAtTime(0.001, now);
        mGain.gain.exponentialRampToValueAtTime(0.11, now + 0.02);
        mGain.gain.exponentialRampToValueAtTime(0.001, now + mDur);
        mOsc.connect(mGain);
        mGain.connect(filter);
        mOsc.start(now);
        mOsc.stop(now + mDur + 0.02);
      }

      // Soft Kick
      if (pattern.kickPattern[barStep]) {
        const kick = ctx.createOscillator();
        const kGain = ctx.createGain();
        kick.type = 'sine';
        kick.frequency.setValueAtTime(135, now);
        kick.frequency.exponentialRampToValueAtTime(42, now + 0.14);
        kGain.gain.setValueAtTime(0.24, now);
        kGain.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        kick.connect(kGain);
        kGain.connect(master!);
        kick.start(now);
        kick.stop(now + 0.18);
      }

      // Crisp Hat
      if (pattern.hatPattern[barStep]) {
        const hat = ctx.createOscillator();
        const hGain = ctx.createGain();
        hat.type = 'square';
        hat.frequency.setValueAtTime(6400 + (step % 2) * 1400, now);
        hGain.gain.setValueAtTime(0.025, now);
        hGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);
        hat.connect(hGain);
        hGain.connect(master!);
        hat.start(now);
        hat.stop(now + 0.05);
      }

      step += 1;
    };

    triggerTick();
    timer = window.setInterval(triggerTick, stepMs);
  } catch {
    // Ignore autoplay errors gracefully
  }

  return {
    setMuted: (nextMuted: boolean) => {
      if (!master || !ctx || ctx.state === 'closed') return;
      master.gain.setTargetAtTime(nextMuted ? 0 : 0.22, ctx.currentTime, 0.04);
      if (!nextMuted && ctx.state === 'suspended') {
        void ctx.resume().catch(() => {});
      }
    },
    stop: () => {
      stopped = true;
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
      if (ctx && ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    },
  };
}
