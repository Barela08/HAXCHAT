/**
 * Client-side preferences for ringtones, chat wallpapers, and global notifications.
 * Persisted cleanly in localStorage so they apply instantly across every screen and reload.
 */
import defaultHaxchatWallpaper from '../assets/images/haxchat_default_wallpaper_1798199493054.jpg';

export const DEFAULT_CHAT_WALLPAPER_URL = defaultHaxchatWallpaper;

export type RingtoneId =
  | 'classic_chime'
  | 'emerald_pulse'
  | 'neon_bell'
  | 'soft_harp'
  | 'digital_ring'
  | 'retro_phone'
  | 'custom'
  | 'silent';

export interface RingtonePreset {
  id: Exclude<RingtoneId, 'custom'>;
  name: string;
  description: string;
}

export const DEFAULT_MESSAGE_TUNE_NAME = 'HAXCHAT Signature Chime';

export const RINGTONE_PRESETS: RingtonePreset[] = [
  { id: 'classic_chime', name: 'Classic Chime', description: 'Warm ascending 3-note chime' },
  { id: 'emerald_pulse', name: 'Emerald Pulse', description: 'Signature HAXCHAT modern ring' },
  { id: 'neon_bell', name: 'Neon Bell', description: 'Crisp double-bell alert' },
  { id: 'soft_harp', name: 'Soft Harp', description: 'Gentle melodic arpeggio' },
  { id: 'digital_ring', name: 'Digital Ring', description: 'Bright dual-tone smartphone ring' },
  { id: 'retro_phone', name: 'Retro Phone', description: 'Classic telephone trill' },
  { id: 'silent', name: 'Silent (Off)', description: 'No ringtone sound on incoming calls' },
];

export type WallpaperPresetId =
  | 'default'
  | 'emerald_aurora'
  | 'midnight_grid'
  | 'carbon_dots'
  | 'ocean_mist'
  | 'sunset_dusk'
  | 'forest_velvet'
  | 'warm_sand'
  | 'custom';

export interface WallpaperPreset {
  id: WallpaperPresetId;
  name: string;
  previewStyle: Record<string, string>;
  surfaceStyle: Record<string, string>;
}

export const CHAT_WALLPAPERS: WallpaperPreset[] = [
  {
    id: 'default',
    name: 'HAXCHAT Default',
    previewStyle: {
      backgroundColor: '#080C0B',
      backgroundImage: `url("${defaultHaxchatWallpaper}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
    },
    surfaceStyle: {
      backgroundColor: '#080C0B',
      backgroundImage: `url("${defaultHaxchatWallpaper}")`,
      backgroundSize: 'cover',
      backgroundPosition: 'center',
      backgroundRepeat: 'no-repeat',
      opacity: '0.85',
    },
  },
  {
    id: 'emerald_aurora',
    name: 'Emerald Aurora',
    previewStyle: {
      background:
        'radial-gradient(circle at 20% 20%, rgba(57,232,121,0.28), transparent 48%), radial-gradient(circle at 80% 80%, rgba(0,200,215,0.22), transparent 52%), #07120D',
    },
    surfaceStyle: {
      backgroundImage:
        'radial-gradient(circle at 18% 18%, rgba(57,232,121,0.16), transparent 46%), radial-gradient(circle at 84% 78%, rgba(0,200,215,0.14), transparent 50%), linear-gradient(160deg, #07120D 0%, #091610 55%, #061012 100%)',
    },
  },
  {
    id: 'midnight_grid',
    name: 'Midnight Grid',
    previewStyle: {
      backgroundColor: '#080E14',
      backgroundImage:
        'linear-gradient(rgba(57,232,121,0.12) 1px, transparent 1px), linear-gradient(90deg, rgba(57,232,121,0.12) 1px, transparent 1px)',
      backgroundSize: '18px 18px',
    },
    surfaceStyle: {
      backgroundColor: '#080E14',
      backgroundImage:
        'linear-gradient(rgba(57,232,121,0.06) 1px, transparent 1px), linear-gradient(90deg, rgba(57,232,121,0.06) 1px, transparent 1px)',
      backgroundSize: '28px 28px',
    },
  },
  {
    id: 'carbon_dots',
    name: 'Carbon Dots',
    previewStyle: {
      backgroundColor: '#0C120F',
      backgroundImage: 'radial-gradient(rgba(255,255,255,0.18) 1px, transparent 1px)',
      backgroundSize: '12px 12px',
    },
    surfaceStyle: {
      backgroundColor: '#0C120F',
      backgroundImage: 'radial-gradient(rgba(255,255,255,0.09) 1px, transparent 1px)',
      backgroundSize: '20px 20px',
    },
  },
  {
    id: 'ocean_mist',
    name: 'Ocean Mist',
    previewStyle: {
      background: 'linear-gradient(135deg, #061A26 0%, #0A2E3A 50%, #081521 100%)',
    },
    surfaceStyle: {
      backgroundImage:
        'radial-gradient(circle at 75% 15%, rgba(0,200,215,0.18), transparent 45%), linear-gradient(145deg, #061A26 0%, #0A2A36 55%, #07141E 100%)',
    },
  },
  {
    id: 'sunset_dusk',
    name: 'Sunset Dusk',
    previewStyle: {
      background: 'linear-gradient(135deg, #241023 0%, #3B1C32 45%, #16182C 100%)',
    },
    surfaceStyle: {
      backgroundImage:
        'radial-gradient(circle at 20% 80%, rgba(255,114,53,0.16), transparent 45%), radial-gradient(circle at 80% 20%, rgba(168,85,247,0.16), transparent 45%), linear-gradient(145deg, #1A0E1B 0%, #241427 55%, #121524 100%)',
    },
  },
  {
    id: 'forest_velvet',
    name: 'Forest Velvet',
    previewStyle: {
      background: 'linear-gradient(160deg, #0F2318 0%, #163322 50%, #091610 100%)',
    },
    surfaceStyle: {
      backgroundImage:
        'radial-gradient(circle at 50% 0%, rgba(57,232,121,0.12), transparent 55%), linear-gradient(165deg, #0E2117 0%, #12291C 50%, #09150F 100%)',
    },
  },
  {
    id: 'warm_sand',
    name: 'Warm Sand',
    previewStyle: {
      background: 'linear-gradient(145deg, #EFE7DA 0%, #E3D7C3 55%, #D8CCB8 100%)',
    },
    surfaceStyle: {
      backgroundImage:
        'radial-gradient(circle at 25% 20%, rgba(255,255,255,0.45), transparent 50%), linear-gradient(145deg, #EFE8DC 0%, #E5DAC8 55%, #DDD1BC 100%)',
    },
  },
];

const KEY_RINGTONE = 'haxchat_ringtone';
const KEY_CUSTOM_RINGTONE_META = 'haxchat_custom_ringtone_meta';
const KEY_WALLPAPER = 'haxchat_chat_wallpaper';
const KEY_WALLPAPER_CUSTOM = 'haxchat_chat_wallpaper_custom';
const KEY_USER_CUSTOM_WALLPAPER_LEGACY = 'user_chat_wallpaper_custom';
const KEY_WALLPAPER_PER_CHAT = 'haxchat_chat_wallpaper_map_v1';
const KEY_NOTIF_MASTER = 'haxchat_notifications_master';
const KEY_RECENT_EMOJIS = 'haxchat_recent_emojis';

const CUSTOM_AUDIO_DB = 'haxchat_media_prefs_db';
const CUSTOM_AUDIO_STORE = 'ringtones';
const CUSTOM_AUDIO_KEY = 'call_ringtone_custom';

export interface CustomRingtoneMeta {
  name: string;
  size: number;
  mimeType: string;
}

function openAudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(CUSTOM_AUDIO_DB, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CUSTOM_AUDIO_STORE)) {
        db.createObjectStore(CUSTOM_AUDIO_STORE);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB unavailable'));
  });
}

export async function saveCustomRingtone(file: File): Promise<CustomRingtoneMeta> {
  const maxBytes = 8 * 1024 * 1024; // 8 MB max audio file
  if (file.size > maxBytes) {
    throw new Error('Ringtone file must be 8 MB or smaller.');
  }
  const db = await openAudioDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(CUSTOM_AUDIO_STORE, 'readwrite');
    tx.objectStore(CUSTOM_AUDIO_STORE).put(file, CUSTOM_AUDIO_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save ringtone'));
  });
  db.close();
  const meta: CustomRingtoneMeta = {
    name: file.name || 'Custom Ringtone',
    size: file.size,
    mimeType: file.type || 'audio/mpeg',
  };
  try {
    localStorage.setItem(KEY_CUSTOM_RINGTONE_META, JSON.stringify(meta));
    localStorage.setItem(KEY_RINGTONE, 'custom');
    window.dispatchEvent(
      new CustomEvent('haxchat:prefs-updated', { detail: { ringtone: 'custom', customRingtoneMeta: meta } }),
    );
  } catch {
    // ignore storage quota errors
  }
  return meta;
}

export function getCustomRingtoneMeta(): CustomRingtoneMeta | null {
  try {
    const raw = localStorage.getItem(KEY_CUSTOM_RINGTONE_META);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CustomRingtoneMeta;
    if (parsed && typeof parsed.name === 'string') return parsed;
  } catch {
    // ignore
  }
  return null;
}

export async function getCustomRingtoneBlobUrl(): Promise<string | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openAudioDb();
    const blob = await new Promise<Blob | undefined>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_AUDIO_STORE, 'readonly');
      const req = tx.objectStore(CUSTOM_AUDIO_STORE).get(CUSTOM_AUDIO_KEY);
      req.onsuccess = () => resolve(req.result as Blob | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!blob) return null;
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export async function removeCustomRingtone(): Promise<void> {
  try {
    const db = await openAudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(CUSTOM_AUDIO_STORE, 'readwrite');
      tx.objectStore(CUSTOM_AUDIO_STORE).delete(CUSTOM_AUDIO_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // ignore
  }
  try {
    localStorage.removeItem(KEY_CUSTOM_RINGTONE_META);
    if (localStorage.getItem(KEY_RINGTONE) === 'custom') {
      localStorage.setItem(KEY_RINGTONE, 'emerald_pulse');
    }
    window.dispatchEvent(
      new CustomEvent('haxchat:prefs-updated', { detail: { ringtone: getSelectedRingtone(), customRingtoneMeta: null } }),
    );
  } catch {
    // ignore
  }
}

export function getSelectedRingtone(): RingtoneId {
  try {
    const val = localStorage.getItem(KEY_RINGTONE) as RingtoneId | null;
    if (val === 'custom' && getCustomRingtoneMeta()) return 'custom';
    if (val && RINGTONE_PRESETS.some((r) => r.id === val)) return val;
  } catch {
    // ignore storage errors
  }
  return 'emerald_pulse';
}

export function setSelectedRingtone(id: RingtoneId): void {
  try {
    localStorage.setItem(KEY_RINGTONE, id);
    window.dispatchEvent(new CustomEvent('haxchat:prefs-updated', { detail: { ringtone: id } }));
  } catch {
    // ignore
  }
}

export interface ChatWallpaperSetting {
  presetId: WallpaperPresetId;
  customDataUrl?: string;
  fit?: 'cover' | 'contain';
  zoom?: number; // 100 - 250 (%)
  posX?: number; // 0 - 100 (%)
  posY?: number; // 0 - 100 (%)
  blur?: number; // 0 - 16 (px)
  dim?: number;  // 0 - 75 (%)
}

const KEY_WALLPAPER_ADJUST = 'haxchat_chat_wallpaper_adjust_v1';

export function clampWallpaperSetting(setting: ChatWallpaperSetting): Required<
  Pick<ChatWallpaperSetting, 'fit' | 'zoom' | 'posX' | 'posY' | 'blur' | 'dim'>
> {
  const clamp = (val: unknown, fallback: number, min: number, max: number) => {
    const n = typeof val === 'number' && Number.isFinite(val) ? val : fallback;
    return Math.min(max, Math.max(min, n));
  };
  return {
    fit: setting.fit === 'contain' ? 'contain' : 'cover',
    zoom: clamp(setting.zoom, 100, 100, 250),
    posX: clamp(setting.posX, 50, 0, 100),
    posY: clamp(setting.posY, 50, 0, 100),
    blur: clamp(setting.blur, 0, 0, 16),
    dim: clamp(setting.dim, setting.presetId === 'custom' ? 40 : 0, 0, 75),
  };
}

function readPerChatWallpaperMap(): Record<string, ChatWallpaperSetting> {
  try {
    const raw = localStorage.getItem(KEY_WALLPAPER_PER_CHAT);
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, ChatWallpaperSetting>;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

export function hasCustomChatWallpaper(conversationId: string): boolean {
  if (!conversationId) return false;
  const map = readPerChatWallpaperMap();
  return Boolean(map[conversationId]);
}

function readGlobalWallpaperAdjust(): Partial<ChatWallpaperSetting> {
  try {
    const raw = localStorage.getItem(KEY_WALLPAPER_ADJUST);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ChatWallpaperSetting>;
      if (parsed && typeof parsed === 'object') return parsed;
    }
  } catch {
    // ignore
  }
  return {};
}

export function getChatWallpaper(conversationId?: string): ChatWallpaperSetting {
  try {
    if (conversationId) {
      const perChat = readPerChatWallpaperMap()[conversationId];
      if (perChat) {
        if (perChat.presetId === 'custom' && perChat.customDataUrl) return perChat;
        if (CHAT_WALLPAPERS.some((w) => w.id === perChat.presetId)) return perChat;
      }
    }
    const presetId = localStorage.getItem(KEY_WALLPAPER) as WallpaperPresetId | null;
    const customDataUrl =
      localStorage.getItem(KEY_WALLPAPER_CUSTOM) ||
      localStorage.getItem(KEY_USER_CUSTOM_WALLPAPER_LEGACY) ||
      undefined;
    const adjust = readGlobalWallpaperAdjust();
    // Preserve any user-customized wallpaper setting without overwriting it
    if ((presetId === 'custom' || (!presetId && customDataUrl)) && customDataUrl) {
      return { presetId: 'custom', customDataUrl, ...adjust };
    }
    if (presetId && CHAT_WALLPAPERS.some((w) => w.id === presetId)) {
      return { presetId, customDataUrl, ...adjust };
    }
    if (customDataUrl && !presetId) {
      return { presetId: 'custom', customDataUrl, ...adjust };
    }
  } catch {
    // ignore
  }
  return { presetId: 'default', dim: 12 };
}

export function setChatWallpaper(setting: ChatWallpaperSetting, conversationId?: string): boolean {
  try {
    if (conversationId) {
      const map = readPerChatWallpaperMap();
      map[conversationId] = setting;
      localStorage.setItem(KEY_WALLPAPER_PER_CHAT, JSON.stringify(map));
    } else {
      localStorage.setItem(KEY_WALLPAPER, setting.presetId);
      if (setting.customDataUrl !== undefined) {
        if (setting.customDataUrl) {
          localStorage.setItem(KEY_WALLPAPER_CUSTOM, setting.customDataUrl);
        } else {
          localStorage.removeItem(KEY_WALLPAPER_CUSTOM);
        }
      }
      const adj = clampWallpaperSetting(setting);
      localStorage.setItem(KEY_WALLPAPER_ADJUST, JSON.stringify(adj));
    }
    window.dispatchEvent(
      new CustomEvent('haxchat:prefs-updated', { detail: { wallpaper: setting, conversationId } }),
    );
    return true;
  } catch {
    return false;
  }
}

export function resetChatWallpaper(conversationId: string): void {
  if (!conversationId) return;
  try {
    const map = readPerChatWallpaperMap();
    if (map[conversationId]) {
      delete map[conversationId];
      localStorage.setItem(KEY_WALLPAPER_PER_CHAT, JSON.stringify(map));
      window.dispatchEvent(
        new CustomEvent('haxchat:prefs-updated', { detail: { conversationId, reset: true } }),
      );
    }
  } catch {
    // ignore
  }
}

export function countPerChatWallpapers(): number {
  return Object.keys(readPerChatWallpaperMap()).length;
}

export function clearAllPerChatWallpapers(): void {
  try {
    localStorage.removeItem(KEY_WALLPAPER_PER_CHAT);
    window.dispatchEvent(new CustomEvent('haxchat:prefs-updated', { detail: { clearedAllPerChat: true } }));
  } catch {
    // ignore
  }
}

export function getWallpaperLayerStyles(setting: ChatWallpaperSetting): {
  hasWallpaper: boolean;
  layerStyle: Record<string, string>;
  dimOpacity: number;
} {
  const adj = clampWallpaperSetting(setting);
  const scale = adj.zoom / 100;

  if (setting.presetId === 'default') {
    const defaultDim = typeof setting.dim === 'number' ? adj.dim : 16;
    return {
      hasWallpaper: true,
      layerStyle: {
        backgroundColor: '#080C0B',
        backgroundImage: `url("${defaultHaxchatWallpaper}")`,
        backgroundSize: adj.fit,
        backgroundRepeat: 'no-repeat',
        backgroundPosition: `${adj.posX}% ${adj.posY}%`,
        opacity: '0.85',
        ...(scale !== 1 || adj.blur > 0
          ? {
              transform: `scale(${scale + (adj.blur > 0 ? 0.04 : 0)})`,
              transformOrigin: `${adj.posX}% ${adj.posY}%`,
            }
          : {}),
        ...(adj.blur > 0 ? { filter: `blur(${adj.blur}px)` } : {}),
      },
      dimOpacity: defaultDim / 100,
    };
  }

  if (setting.presetId === 'custom' && setting.customDataUrl) {
    return {
      hasWallpaper: true,
      layerStyle: {
        backgroundImage: `url("${setting.customDataUrl}")`,
        backgroundSize: adj.fit,
        backgroundRepeat: 'no-repeat',
        backgroundPosition: `${adj.posX}% ${adj.posY}%`,
        transform: scale !== 1 || adj.blur > 0 ? `scale(${scale + (adj.blur > 0 ? 0.04 : 0)})` : 'none',
        transformOrigin: `${adj.posX}% ${adj.posY}%`,
        filter: adj.blur > 0 ? `blur(${adj.blur}px)` : 'none',
      },
      dimOpacity: adj.dim / 100,
    };
  }

  const presetStyle = CHAT_WALLPAPERS.find((w) => w.id === setting.presetId)?.surfaceStyle || {};
  const isPattern = setting.presetId === 'midnight_grid' || setting.presetId === 'carbon_dots';
  return {
    hasWallpaper: Object.keys(presetStyle).length > 0,
    layerStyle: {
      ...presetStyle,
      backgroundPosition: `${adj.posX}% ${adj.posY}%`,
      ...(scale !== 1 && !isPattern
        ? {
            transform: `scale(${scale})`,
            transformOrigin: `${adj.posX}% ${adj.posY}%`,
          }
        : {}),
      ...(isPattern && scale !== 1
        ? {
            backgroundSize: `${Math.round((setting.presetId === 'midnight_grid' ? 28 : 20) * scale)}px ${Math.round((setting.presetId === 'midnight_grid' ? 28 : 20) * scale)}px`,
          }
        : {}),
      ...(adj.blur > 0 ? { filter: `blur(${adj.blur}px)` } : {}),
    },
    dimOpacity: adj.dim / 100,
  };
}

export function getWallpaperCss(setting: ChatWallpaperSetting): Record<string, string> {
  const { layerStyle } = getWallpaperLayerStyles(setting);
  if (setting.presetId === 'custom' && setting.customDataUrl) {
    const adj = clampWallpaperSetting(setting);
    const alpha = adj.dim / 100;
    return {
      backgroundImage: `linear-gradient(rgba(6,12,9,${alpha.toFixed(2)}), rgba(6,12,9,${alpha.toFixed(2)})), url("${setting.customDataUrl}")`,
      backgroundSize: adj.fit,
      backgroundRepeat: 'no-repeat',
      backgroundPosition: `${adj.posX}% ${adj.posY}%`,
      backgroundAttachment: 'local',
    };
  }
  return layerStyle;
}

export function isGlobalNotificationsEnabled(): boolean {
  try {
    const val = localStorage.getItem(KEY_NOTIF_MASTER);
    if (val === '0' || val === 'false') return false;
  } catch {
    // ignore
  }
  return true;
}

export function setGlobalNotificationsEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(KEY_NOTIF_MASTER, enabled ? '1' : '0');
    window.dispatchEvent(new CustomEvent('haxchat:prefs-updated', { detail: { notificationsEnabled: enabled } }));
  } catch {
    // ignore
  }
}

export function getRecentEmojis(): string[] {
  try {
    const raw = localStorage.getItem(KEY_RECENT_EMOJIS);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string').slice(0, 24);
    }
  } catch {
    // ignore
  }
  return [];
}

export function pushRecentEmoji(emoji: string): void {
  try {
    const current = getRecentEmojis().filter((e) => e !== emoji);
    const next = [emoji, ...current].slice(0, 24);
    localStorage.setItem(KEY_RECENT_EMOJIS, JSON.stringify(next));
  } catch {
    // ignore
  }
}

/** Synthesize crisp ringtone patterns via Web Audio API (no external MP3 dependencies). */
export function playRingtonePattern(ctx: AudioContext, ringtoneId: RingtoneId): void {
  if (ringtoneId === 'silent') return;
  const run = () => {
    try {
      if (ctx.state === 'closed') return;
      const now = ctx.currentTime;

      const scheduleTone = (
        freq: number,
        start: number,
        dur: number,
        type: OscillatorType = 'sine',
        peak = 0.28,
        endFreq?: number,
      ) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now + start);
        if (endFreq) {
          osc.frequency.linearRampToValueAtTime(endFreq, now + start + dur);
        }
        gain.gain.setValueAtTime(0.0001, now + start);
        gain.gain.exponentialRampToValueAtTime(peak, now + start + Math.min(0.035, dur * 0.25));
        gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + start);
        osc.stop(now + start + dur + 0.03);
      };

      switch (ringtoneId) {
        case 'classic_chime':
          scheduleTone(523.25, 0.0, 0.22, 'sine', 0.28);
          scheduleTone(659.25, 0.16, 0.26, 'sine', 0.28);
          scheduleTone(783.99, 0.34, 0.42, 'sine', 0.3);
          break;
        case 'emerald_pulse':
          scheduleTone(587.33, 0.0, 0.18, 'triangle', 0.26);
          scheduleTone(880.0, 0.14, 0.24, 'sine', 0.3);
          scheduleTone(739.99, 0.38, 0.16, 'triangle', 0.24);
          scheduleTone(1174.66, 0.52, 0.45, 'sine', 0.28);
          break;
        case 'neon_bell':
          scheduleTone(1046.5, 0.0, 0.25, 'sine', 0.28);
          scheduleTone(1567.98, 0.0, 0.22, 'sine', 0.12);
          scheduleTone(1046.5, 0.32, 0.35, 'sine', 0.28);
          scheduleTone(1567.98, 0.32, 0.3, 'sine', 0.12);
          break;
        case 'soft_harp':
          [392.0, 493.88, 587.33, 783.99, 987.77].forEach((f, i) => {
            scheduleTone(f, i * 0.09, 0.48, 'sine', 0.22);
          });
          break;
        case 'digital_ring':
          for (let i = 0; i < 3; i++) {
            scheduleTone(980, i * 0.22, 0.11, 'square', 0.11);
            scheduleTone(1240, i * 0.22 + 0.08, 0.11, 'square', 0.11);
          }
          break;
        case 'retro_phone':
          for (let i = 0; i < 6; i++) {
            const offset = i * 0.095;
            scheduleTone(i % 2 === 0 ? 440 : 480, offset, 0.085, 'triangle', 0.24);
            scheduleTone(i % 2 === 0 ? 1100 : 1220, offset, 0.085, 'sine', 0.12);
          }
          break;
      }
    } catch {
      // Ignore autoplay/audio availability errors
    }
  };

  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().then(run).catch(() => {});
    } else {
      run();
    }
  } catch {
    // Ignore autoplay/audio availability errors
  }
}

/** Play a subtle one-shot notification ping for incoming messages. */
export function playMessageAlertChime(): void {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') void ctx.resume();
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, now);
    osc.frequency.exponentialRampToValueAtTime(880, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.25);
    window.setTimeout(() => void ctx.close().catch(() => {}), 400);
  } catch {
    // ignore
  }
}

/** Dispatch a WhatsApp-style OS / Service Worker notification (works across apps / locked PWA). */
export async function showSystemNotification(options: {
  title: string;
  body: string;
  tag: string;
  targetPath: string;
  icon?: string;
  conversationId?: string;
  callId?: string;
  requireInteraction?: boolean;
  vibrate?: number[];
  isCall?: boolean;
  onClick?: () => void;
}): Promise<void> {
  if (!isGlobalNotificationsEnabled()) return;
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;

  const iconUrl = options.icon && options.icon.trim() ? options.icon : '/notification-icon-192.png';

  const notifOptions: NotificationOptions & {
    vibrate?: number[];
    renotify?: boolean;
    timestamp?: number;
    actions?: Array<{ action: string; title: string }>;
  } = {
    body: options.body.slice(0, 160),
    tag: options.tag,
    icon: iconUrl,
    badge: '/notification-badge-96.png',
    requireInteraction: Boolean(options.requireInteraction),
    // Always re-alert on new messages grouped under the same chat tag like WhatsApp
    renotify: true,
    timestamp: Date.now(),
    silent: false,
    data: {
      url: options.targetPath,
      conversationId: options.conversationId || null,
      callId: options.callId || null,
      isCall: Boolean(options.isCall),
    },
    ...(options.vibrate ? { vibrate: options.vibrate } : {}),
  };

  if (options.isCall) {
    notifOptions.actions = [
      { action: 'accept_call', title: 'Answer' },
      { action: 'decline_call', title: 'Decline' },
    ];
  } else {
    notifOptions.actions = [
      { action: 'reply', title: 'Reply' },
      { action: 'mark_read', title: 'Mark read' },
    ];
  }

  try {
    if ('serviceWorker' in navigator) {
      let reg = await navigator.serviceWorker.getRegistration();
      if (!reg || !reg.active) {
        reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise<undefined>((resolve) => window.setTimeout(() => resolve(undefined), 4000)),
        ]);
      }
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(options.title, notifOptions);
        return;
      }
    }
  } catch {
    // Fallback to Notification constructor below (desktop browsers)
  }

  try {
    const n = new Notification(options.title, {
      body: notifOptions.body,
      tag: notifOptions.tag,
      icon: notifOptions.icon,
      requireInteraction: notifOptions.requireInteraction,
    });
    n.onclick = () => {
      window.focus();
      options.onClick?.();
      n.close();
    };
  } catch {
    // Mobile browsers disallow direct `new Notification()` without a Service Worker
  }
}

/** Dismiss active OS / Service Worker notifications matching a specific tag. */
export async function closeSystemNotifications(tag: string): Promise<void> {
  if (!tag || typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (reg) {
      if (typeof reg.getNotifications === 'function') {
        const list = await reg.getNotifications({ tag });
        list.forEach((n) => n.close());
      }
      reg.active?.postMessage({ type: 'haxchat:close-notifications', tag });
    }
  } catch {
    // ignore
  }
}

/** Format a compact call-log system message payload stored inside messages collection. */
export interface CallLogMeta {
  kind: 'call_log';
  callId: string;
  callType: 'voice' | 'video';
  status: 'ended' | 'rejected' | 'missed' | 'ringing' | 'accepted';
  callerUid: string;
  calleeUid: string;
  startedAtMs: number;
  endedAtMs?: number;
  durationSeconds: number;
}

const CALL_PREFIX = '[[HAXCALL:';
const LOC_PREFIX = '[[HAXLOC:';
const SUFFIX = ']]';

export function buildCallLogText(meta: CallLogMeta): string {
  return `${CALL_PREFIX}${JSON.stringify(meta)}${SUFFIX}`;
}

export function parseCallLogText(text: string): CallLogMeta | null {
  if (!text || !text.startsWith(CALL_PREFIX) || !text.endsWith(SUFFIX)) return null;
  try {
    const json = text.slice(CALL_PREFIX.length, -SUFFIX.length);
    const parsed = JSON.parse(json) as CallLogMeta;
    if (parsed && parsed.kind === 'call_log' && typeof parsed.callId === 'string') {
      return parsed;
    }
  } catch {
    // ignore malformed
  }
  return null;
}

export interface LocationPayload {
  kind: 'location';
  lat: number;
  lng: number;
  acc?: number;
  live: boolean;
  until?: number;
  ts: number;
  label?: string;
}

export function buildLocationText(payload: Omit<LocationPayload, 'kind'>): string {
  const full: LocationPayload = { kind: 'location', ...payload };
  return `${LOC_PREFIX}${JSON.stringify(full)}${SUFFIX}`;
}

export function parseLocationText(text: string): LocationPayload | null {
  if (!text || !text.startsWith(LOC_PREFIX) || !text.endsWith(SUFFIX)) return null;
  try {
    const json = text.slice(LOC_PREFIX.length, -SUFFIX.length);
    const parsed = JSON.parse(json) as LocationPayload;
    if (
      parsed &&
      parsed.kind === 'location' &&
      typeof parsed.lat === 'number' &&
      typeof parsed.lng === 'number'
    ) {
      return parsed;
    }
  } catch {
    // ignore malformed
  }
  return null;
}
