export type VideoFilterCategory = 'beauty' | 'snap' | 'mood';

export interface VideoFilterPreset {
  id: string;
  label: string;
  icon: string;
  category: VideoFilterCategory;
  css: string;
  defaultFair?: number;
  defaultSmooth?: number;
  defaultLight?: number;
  overlayKind?:
    | 'puppy'
    | 'shades'
    | 'crown'
    | 'hearts'
    | 'butterfly'
    | 'sparkle'
    | 'neon'
    | 'golden';
}

export const VIDEO_FILTER_PRESETS: VideoFilterPreset[] = [
  // WhatsApp-style Beauty
  { id: 'normal', label: 'Normal', icon: '🙂', category: 'beauty', css: 'none' },
  {
    id: 'fair_glow',
    label: 'Fair Glow',
    icon: '🌟',
    category: 'beauty',
    css: 'brightness(1.16) contrast(0.96) saturate(1.06)',
    defaultFair: 55,
    defaultSmooth: 20,
    defaultLight: 25,
  },
  {
    id: 'soft_smooth',
    label: 'Skin Smooth',
    icon: '🌸',
    category: 'beauty',
    css: 'brightness(1.08) contrast(0.94) saturate(1.08)',
    defaultFair: 25,
    defaultSmooth: 65,
    defaultLight: 15,
  },
  {
    id: 'studio_light',
    label: 'Ring Light',
    icon: '💡',
    category: 'beauty',
    css: 'brightness(1.18) contrast(1.02) saturate(1.05)',
    defaultFair: 30,
    defaultSmooth: 20,
    defaultLight: 75,
  },
  {
    id: 'pro_beauty',
    label: 'Pro Beauty',
    icon: '💎',
    category: 'beauty',
    css: 'brightness(1.15) contrast(0.95) saturate(1.12)',
    defaultFair: 55,
    defaultSmooth: 60,
    defaultLight: 50,
  },
  {
    id: 'fresh_clean',
    label: 'Fresh Clear',
    icon: '🌿',
    category: 'beauty',
    css: 'brightness(1.07) contrast(1.04) saturate(1.18)',
    defaultFair: 20,
    defaultSmooth: 25,
    defaultLight: 20,
  },

  // Snapchat-style Fun AR Filters
  {
    id: 'snap_puppy',
    label: 'Puppy',
    icon: '🐶',
    category: 'snap',
    css: 'brightness(1.08) saturate(1.12)',
    defaultFair: 25,
    defaultSmooth: 30,
    defaultLight: 15,
    overlayKind: 'puppy',
  },
  {
    id: 'snap_shades',
    label: 'Shades',
    icon: '😎',
    category: 'snap',
    css: 'contrast(1.12) saturate(1.22) brightness(1.05)',
    overlayKind: 'shades',
  },
  {
    id: 'snap_crown',
    label: 'Crown',
    icon: '👑',
    category: 'snap',
    css: 'brightness(1.1) saturate(1.18) contrast(1.04)',
    defaultFair: 25,
    defaultSmooth: 25,
    defaultLight: 25,
    overlayKind: 'crown',
  },
  {
    id: 'snap_hearts',
    label: 'Hearts',
    icon: '💕',
    category: 'snap',
    css: 'brightness(1.12) saturate(1.18) sepia(0.08)',
    defaultFair: 30,
    defaultSmooth: 35,
    defaultLight: 20,
    overlayKind: 'hearts',
  },
  {
    id: 'snap_butterfly',
    label: 'Butterfly',
    icon: '🦋',
    category: 'snap',
    css: 'brightness(1.1) saturate(1.22) hue-rotate(-6deg)',
    defaultFair: 25,
    defaultSmooth: 40,
    defaultLight: 25,
    overlayKind: 'butterfly',
  },
  {
    id: 'snap_sparkle',
    label: 'Star Glow',
    icon: '✨',
    category: 'snap',
    css: 'brightness(1.14) contrast(0.96) saturate(1.14)',
    defaultFair: 40,
    defaultSmooth: 40,
    defaultLight: 35,
    overlayKind: 'sparkle',
  },

  // Mood Color Grades
  {
    id: 'golden',
    label: 'Golden',
    icon: '🌅',
    category: 'mood',
    css: 'sepia(0.28) saturate(1.38) brightness(1.06)',
    overlayKind: 'golden',
  },
  { id: 'vivid', label: 'Vivid', icon: '🌈', category: 'mood', css: 'saturate(1.48) contrast(1.08)' },
  {
    id: 'neon',
    label: 'Neon',
    icon: '🌆',
    category: 'mood',
    css: 'contrast(1.18) saturate(1.45) hue-rotate(14deg)',
    overlayKind: 'neon',
  },
  { id: 'warm', label: 'Warm', icon: '🧡', category: 'mood', css: 'sepia(0.24) saturate(1.25) brightness(1.04)' },
  { id: 'cool', label: 'Cool Mint', icon: '❄️', category: 'mood', css: 'hue-rotate(18deg) saturate(1.15) brightness(1.05)' },
  { id: 'vintage', label: 'Vintage', icon: '🎞️', category: 'mood', css: 'sepia(0.52) contrast(1.06) brightness(0.96)' },
  { id: 'cinema', label: 'Cinema', icon: '🎬', category: 'mood', css: 'contrast(1.22) saturate(0.84) hue-rotate(-6deg)' },
  { id: 'bw', label: 'Noir B&W', icon: '🖤', category: 'mood', css: 'grayscale(1) contrast(1.18)' },
];

export interface BeautyLevels {
  fairGlow: number; // 0..100
  skinSmooth: number; // 0..100
  ringLight: number; // 0..100
}

/**
 * Combines selected filter preset with live WhatsApp-style beauty sliders
 * (Fair Glow / Gora, Skin Smooth, Studio Ring Light) into a single crisp CSS filter string.
 */
export function computeBeautyFilterCss(
  preset: VideoFilterPreset | undefined,
  levels: BeautyLevels,
): string {
  const parts: string[] = [];
  if (preset && preset.css !== 'none') {
    parts.push(preset.css);
  }
  const fairBoost = levels.fairGlow / 100;
  const smoothBoost = levels.skinSmooth / 100;
  const lightBoost = levels.ringLight / 100;

  // Avoid double-applying extreme brightness if preset already brightens
  const brightness = 1 + fairBoost * 0.18 + lightBoost * 0.14;
  const contrast = 1 - smoothBoost * 0.08 + lightBoost * 0.03;
  const saturate = 1 + fairBoost * 0.05 + smoothBoost * 0.04;

  if (fairBoost > 0 || lightBoost > 0) {
    parts.push(`brightness(${brightness.toFixed(2)})`);
  }
  if (smoothBoost > 0 || lightBoost > 0) {
    parts.push(`contrast(${Math.max(0.86, contrast).toFixed(2)})`);
  }
  if (fairBoost > 0 || smoothBoost > 0) {
    parts.push(`saturate(${saturate.toFixed(2)})`);
  }
  return parts.length > 0 ? parts.join(' ') : 'none';
}

export function VideoEffectOverlay({
  preset,
  levels,
  compact = false,
}: {
  preset?: VideoFilterPreset;
  levels: BeautyLevels;
  compact?: boolean;
}) {
  const lightOpacity = Math.min(0.65, (levels.ringLight / 100) * 0.52);
  const fairWashOpacity = Math.min(0.22, (levels.fairGlow / 100) * 0.18);
  const kind = preset?.overlayKind;

  return (
    <div className="pointer-events-none absolute inset-0 overflow-hidden rounded-2xl" aria-hidden="true">
      {/* Studio Ring Light glow (brightens dark rooms naturally) */}
      {lightOpacity > 0.01 && (
        <div
          style={{
            background: `radial-gradient(circle at 50% 42%, rgba(255,252,244,${(lightOpacity * 0.55).toFixed(2)}) 0%, rgba(255,244,228,${(lightOpacity * 0.25).toFixed(2)}) 46%, rgba(255,255,255,${(lightOpacity * 0.72).toFixed(2)}) 100%)`,
            boxShadow: `inset 0 0 ${compact ? 18 : 48}px rgba(255,250,235,${(lightOpacity * 0.9).toFixed(2)})`,
          }}
          className="absolute inset-0"
        />
      )}

      {/* Subtle warm-ivory Fair/Gora complexion lift */}
      {fairWashOpacity > 0.01 && (
        <div
          style={{
            background: `radial-gradient(circle at 50% 38%, rgba(255,240,235,${fairWashOpacity.toFixed(2)}) 0%, rgba(255,248,244,${(fairWashOpacity * 0.35).toFixed(2)}) 65%, transparent 100%)`,
            mixBlendMode: 'soft-light',
          }}
          className="absolute inset-0"
        />
      )}

      {/* Golden hour gradient */}
      {kind === 'golden' && (
        <div className="absolute inset-0 bg-gradient-to-tr from-orange-500/20 via-amber-300/10 to-rose-400/20" />
      )}

      {/* Neon Cyber edge glow */}
      {kind === 'neon' && (
        <div
          className="absolute inset-0"
          style={{
            boxShadow: compact
              ? 'inset 0 0 18px rgba(0,229,255,0.6), inset 0 0 28px rgba(255,0,170,0.45)'
              : 'inset 0 0 42px rgba(0,229,255,0.55), inset 0 0 80px rgba(255,0,170,0.4)',
          }}
        />
      )}

      {/* Snapchat-style Puppy Ears & Nose */}
      {kind === 'puppy' && (
        <>
          <div className={`absolute inset-x-0 flex items-center justify-center ${compact ? 'top-[8%] gap-8 text-2xl' : 'top-[10%] gap-24 text-6xl sm:gap-32 sm:text-7xl'}`}>
            <span className="inline-block -rotate-12 drop-shadow-lg hax-anim-wiggle">🐶</span>
            <span className="inline-block rotate-12 scale-x-[-1] drop-shadow-lg hax-anim-wiggle">🐾</span>
          </div>
          <div className={`absolute inset-x-0 flex justify-center ${compact ? 'bottom-[24%] text-lg' : 'bottom-[26%] text-5xl'}`}>
            <span className="drop-shadow-lg">👃</span>
          </div>
        </>
      )}

      {/* Cool Shades */}
      {kind === 'shades' && (
        <div className={`absolute inset-x-0 flex justify-center ${compact ? 'top-[32%] text-4xl' : 'top-[30%] text-8xl sm:text-9xl'}`}>
          <span className="drop-shadow-2xl">🕶️</span>
        </div>
      )}

      {/* Royal Crown */}
      {kind === 'crown' && (
        <div className={`absolute inset-x-0 flex flex-col items-center ${compact ? 'top-[6%]' : 'top-[8%]'}`}>
          <span className={`hax-anim-float drop-shadow-[0_6px_16px_rgba(255,215,0,0.65)] ${compact ? 'text-3xl' : 'text-7xl sm:text-8xl'}`}>
            👑
          </span>
          <div className={`flex ${compact ? 'gap-6 text-xs' : 'gap-16 text-2xl'}`}>
            <span className="animate-pulse">✨</span>
            <span className="animate-pulse">✨</span>
          </div>
        </div>
      )}

      {/* Hearts Halo */}
      {kind === 'hearts' && (
        <div className={`absolute inset-x-0 flex items-center justify-center ${compact ? 'top-[6%] gap-1 text-sm' : 'top-[8%] gap-4 text-3xl sm:text-4xl'}`}>
          <span className="hax-anim-float">💗</span>
          <span className="hax-anim-pop -mt-2">💕</span>
          <span className="hax-anim-float">❤️</span>
          <span className="hax-anim-pop -mt-2">💖</span>
          <span className="hax-anim-float">💗</span>
        </div>
      )}

      {/* Butterfly Glow */}
      {kind === 'butterfly' && (
        <>
          <div className={`absolute flex flex-col gap-3 ${compact ? 'left-2 top-[12%] text-sm' : 'left-6 top-[16%] text-4xl'}`}>
            <span className="hax-anim-float">🦋</span>
            <span className="animate-pulse text-[0.7em]">✨</span>
          </div>
          <div className={`absolute flex flex-col gap-3 ${compact ? 'right-2 top-[18%] text-sm' : 'right-6 top-[22%] text-4xl'}`}>
            <span className="hax-anim-wiggle">🦋</span>
            <span className="animate-pulse text-[0.7em]">💫</span>
          </div>
        </>
      )}

      {/* Sparkle Angel Halo */}
      {kind === 'sparkle' && (
        <>
          <div className={`absolute inset-x-0 flex justify-center ${compact ? 'top-[6%] text-2xl' : 'top-[8%] text-6xl'}`}>
            <span className="hax-anim-float drop-shadow-[0_0_16px_rgba(255,255,200,0.9)]">😇</span>
          </div>
          <div className={`absolute inset-0 flex items-center justify-between px-4 ${compact ? 'text-xs' : 'text-3xl sm:px-10'}`}>
            <span className="animate-pulse">✨</span>
            <span className="animate-pulse">🌟</span>
          </div>
        </>
      )}
    </div>
  );
}
