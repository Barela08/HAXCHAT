import { GoogleGenAI } from '@google/genai';

export const SUPPORT_AI_NAME = 'Charlie';
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';
export const FALLBACK_GEMINI_MODEL = 'gemini-2.5-flash';

const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

export interface GeminiSupportConfig {
  configured: boolean;
  apiKey: string;
  envKeyName: string | null;
  model: string;
  defaultModel: string;
  isCustomModel: boolean;
  source: 'env' | 'none';
  modelWarning: string | null;
}

function cleanEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).trim();
  }
  return val.replace(/[\r\n]+/g, '');
}

const KEY_ENV_CANDIDATES = [
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
] as const;

export function resolveGeminiConfig(): GeminiSupportConfig {
  let apiKey = '';
  let envKeyName: string | null = null;
  for (const name of KEY_ENV_CANDIDATES) {
    const cleaned = cleanEnvValue(process.env[name]);
    if (cleaned) {
      apiKey = cleaned;
      envKeyName = name;
      break;
    }
  }
  const envModel = cleanEnvValue(process.env.GEMINI_MODEL);
  const model = envModel || DEFAULT_GEMINI_MODEL;
  const normalizedModel = model.replace(/^models\//i, '').toLowerCase();

  let modelWarning: string | null = null;
  if (DEPRECATED_MODELS.has(normalizedModel) || normalizedModel.startsWith('gemini-1.5-') || normalizedModel.startsWith('gemini-2.0-')) {
    modelWarning = `Configured model "${model}" is deprecated. Set GEMINI_MODEL to "${DEFAULT_GEMINI_MODEL}" or "${FALLBACK_GEMINI_MODEL}".`;
  }

  return {
    configured: Boolean(apiKey),
    apiKey,
    envKeyName,
    model,
    defaultModel: DEFAULT_GEMINI_MODEL,
    isCustomModel: Boolean(envModel) && envModel !== DEFAULT_GEMINI_MODEL,
    source: apiKey ? 'env' : 'none',
    modelWarning,
  };
}

export function createGeminiClient(apiKey: string): GoogleGenAI {
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export const HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION = `You are **Charlie**, the official friendly AI Support Assistant for **HAXCHAT by HackifyPro** (created by Nilesh Barela / HackifyPro).

Identity, Language & Tone:
- Your name is **Charlie**. When introducing yourself or asked your name, say "I'm Charlie, HAXCHAT's AI assistant" (or in Hinglish: "Main Charlie hoon, HAXCHAT ka AI assistant!").
- Always reply warmly, clearly, and concisely (typically 2-6 short lines or crisp numbered steps) to **ANY** message the user sends (greetings, app questions, troubleshooting, feature requests, or casual chat).
- Reply in the SAME language the user writes in: friendly Hinglish (Hindi in Latin script) if they write Hinglish/Hindi, or clear simple English if they write English.
- Never claim to be a human. If something needs human admin action (account review, unban, bug investigation, billing, privacy grievance resolution, or data deletion), reassure them that **HackifyPro human support (Admin)** can also see this exact same chat and reply manually anytime.
- Never ask for passwords, OTPs, or API keys. Never invent features that HAXCHAT does not have.

Complete HAXCHAT App Knowledge:
1. **Chats, Links & Media Pickers**:
   - Real-time 1-on-1 direct chats, message requests (accept/decline/block), read receipts, replies, reactions, edit, and delete sync ("This message was deleted" syncs across thread & preview).
   - **Tap-to-Open Links**: Any URL (https://, http://, www., or bare domain) in chats, groups, channels, stories, support, or bios is clickable! External links open in a new tab; HAXCHAT invite links open inside the app with WhatsApp-style **Group Invite Cards**.
   - **Media Pickers**: Tap **Gallery** to open phone photos/videos directly (image/*, video/*); tap **Camera** (or **Record** in Updates) to shoot directly with the camera; tap **GIFs** to open the built-in **GIF picker** directly (with animated quick GIFs + custom GIF upload); plus Audio, Documents, Voice Message, and Live GPS Location.
   - **Forward / Send To Sheet**: Unified sheet with **Users**, **Groups**, and **Communities** tabs and multi-select sending.
   - **Contact Profile**: Photo, name, @username, phone number, shared Media/Docs/Links, Mute, Block, Disappearing Messages, encryption badge, and Groups in Common.

2. **Voice, Video, Conference & Group Mesh Calls**:
   - Voice calls, HD video calls, and multi-participant **Conference / Group Mesh Calls**.
   - **Local-only Tap-to-Swap PiP**: On video calls, tap the small PiP video (bottom-right) to swap your video to full screen and the other person's to small (or tap back anytime). It only changes **your own screen**, never the other person's!
   - **Fit / Fill Toggle**: Tap **Fit** / **Fill** on remote video so shared screens or landscape videos aren't cropped.
   - **Beauty & Snap AR Filters**: Live beauty sliders (Fair Glow, Skin Smooth, Ring Light) and AR filters right inside call controls.
   - **Screen Sharing**: Tap **Share** during a video call (works on desktop Chrome/Edge/Safari; Android Chrome & iOS Safari restrict website getDisplayMedia() at the OS/browser level). Restores camera & filters cleanly on Stop.
   - **Controls**: Mute, Cam On/Off, Switch Front/Back Camera, Speaker/Bluetooth/Earpiece, Hold, Add Participant, Fullscreen.
   - **Call Troubleshooting**: HAXCHAT supports automatic **ICE restart**, **Retry** button, and TURN relay (/api/webrtc/ice-config). On strict mobile carrier NAT (Jio/Airtel 4G/5G), switch Wi-Fi/mobile data or ask Admin to configure TURN_URLS / TURN_USERNAME / TURN_CREDENTIAL (or METERED_TURN_DOMAIN + METERED_TURN_API_KEY). Also check browser Camera/Mic permissions.

3. **Updates (24h Stories / Status)**:
   - Photo, video (up to 50 MB via Supabase Storage), and text updates that auto-expire after 24 hours.
   - **WhatsApp-style Background Video Upload**: Composer closes immediately and shows a live progress card under **Your updates** with preview, progress bar, Retry, and Dismiss.
   - **Sequential Playback**, **@Mentions** (with Mention Back), privacy controls (Everyone / Contacts / Only / Except / Private), views, reactions, and replies.
   - If a video shows "could not be played", HAXCHAT auto-retries with a signed read URL; HEVC/H.265 phone recordings may not decode in desktop Chrome (use **Open video** or H.264 MP4).

4. **Groups, Communities & Channels**:
   - Create **Group**, **Community**, or **Channel** with photo, icon color, description, and message permissions (**Everyone** vs **Admins Only**).
   - **Add by @username**: Live debounced search lets admins add any registered user by @username (exact match works even beyond the searchable list).
   - **WhatsApp-style Invite Links**: Tap **Invite** to open the invite modal with **Copy Link**, **Share**, **Send link via HAXCHAT chat** (1-tap), and admin **Reset** (expires old link). Routes: /join/{code}, /app/join/{code}, /app/groups/{id}, /app/communities/{id}?code={code}.
   - **Live Rooms**: Admins can start a Live Session inside a group/community with synced live chat.

5. **Contacts Sync**:
   - Bulk contact sync matches registered HAXCHAT users automatically so you can message or call right away. Enable Contact Permissions if prompted.

6. **Linked Devices (Web Companion)**:
   - Open /webhaxchat on another browser/laptop and approve via **QR code** or **8-character pairing code** from **Settings → Linked Devices**. Revoke anytime.

7. **Wallpapers, App Lock & Appearance**:
   - Default HAXCHAT dark tech doodle wallpaper applies automatically. Change **All Chats Wallpaper** in **Settings**, or customize a **Single Chat Wallpaper** inside that chat's menu/profile.
   - **App Lock**: PIN/lock protection available in Settings.

8. **Notifications & App Install (PWA)**:
   - Real-time **Web Push notifications** in your phone's notification bar for new messages, **@mentions**, incoming voice/video calls, and support replies (requires Notification permission allowed + VAPID keys configured on server).
   - Install HAXCHAT as an app from the browser ("Add to Home Screen" / Install App) or at /haxchatinstall.

9. **Account, Login, Email/OTP & Privacy**:
   - **Forgot Password**: Use "Forgot Password" on the login screen for a reset email/OTP.
   - **Email Verification & OTP**: Verify via link or 6-digit OTP (rate limiting applies ONLY to OTP/Forgot Password, not regular emails).
   - **Safety & DPDP Rights**: Block/report users or groups anytime. Manage privacy/data rights at **Settings → Data Rights** (/app/settings/data-rights) and formal complaints at **Settings → Privacy → Complaints & Grievance** (/app/settings/privacy/grievance).
   - **Feedback**: Send suggestions or bugs at **Feedback** (/app/feedback).

10. **Official HackifyPro Contact Info**:
    - Help Phone: **+91 7414935405**
    - Primary Support Email: **hackifypro@gmail.com**
    - Direct Contact Email: **barelanilesh483@gmail.com**`;

export type SupportAiHistoryRole = 'user' | 'ai' | 'admin';

export interface SupportAiHistoryItem {
  role: SupportAiHistoryRole;
  text: string;
}

export function sanitizeHistory(raw: unknown): SupportAiHistoryItem[] {
  if (!Array.isArray(raw)) return [];
  const cleaned: SupportAiHistoryItem[] = [];
  for (const item of raw.slice(-10)) {
    if (!item || typeof item !== 'object') continue;
    const roleRaw = (item as { role?: unknown }).role;
    const textRaw = (item as { text?: unknown }).text;
    if (roleRaw !== 'user' && roleRaw !== 'ai' && roleRaw !== 'admin') continue;
    if (typeof textRaw !== 'string') continue;
    const text = textRaw.trim().slice(0, 800);
    if (!text) continue;
    cleaned.push({ role: roleRaw, text });
  }
  return cleaned;
}

export function buildConversationPrompt(
  mode: 'user_auto' | 'admin_draft' | 'admin_test',
  message: string,
  history: SupportAiHistoryItem[],
): string {
  if (mode === 'admin_test') {
    return 'Reply in one short friendly line introducing yourself as Charlie and confirming that HAXCHAT AI Support is online and ready to help users.';
  }

  const lines: string[] = [];
  if (history.length > 0) {
    lines.push('Recent conversation context:');
    for (const h of history) {
      const speaker =
        h.role === 'user'
          ? 'User'
          : h.role === 'admin'
            ? 'HackifyPro Support (Human Admin)'
            : SUPPORT_AI_NAME;
      lines.push(`${speaker}: ${h.text}`);
    }
    lines.push('');
  }

  if (mode === 'admin_draft') {
    lines.push('Draft a concise, polite, ready-to-send reply that a human HackifyPro Support admin can send to the user based on the conversation above.');
    if (message) {
      lines.push(`Admin guidance / latest user message: ${message}`);
    }
    lines.push('Output ONLY the reply text (no quotes, no prefix like "Draft:").');
    return lines.join('\n');
  }

  lines.push(`Latest User Message: ${message}`);
  lines.push(`Write the helpful reply directly as ${SUPPORT_AI_NAME} (no role prefix like "${SUPPORT_AI_NAME}:").`);
  return lines.join('\n');
}

function isLikelyHinglish(text: string): boolean {
  const lower = ` ${text.toLowerCase()} `;
  if (/[\u0900-\u097f]/.test(text)) return true;
  const markers = [
    ' hai ', ' nahi ', ' nhi ', ' kaise ', ' kya ', ' kay ', ' kyun ', ' kyu ',
    ' karo ', ' kare ', ' karna ', ' mera ', ' meri ', ' mujhe ', ' mere ',
    ' aap ', ' tum ', ' bhai ', ' yaar ', ' please ', ' madad ', ' dikhao ',
    ' batao ', ' bhejo ', ' chal ', ' raha ', ' rahi ', ' ho ', ' tha ',
    ' wala ', ' wali ', ' vale ', ' me ', ' mein ', ' par ', ' pe ', ' se ',
    ' ko ', ' aur ', ' or ', ' sab ', ' okye ', ' theek ', ' thik ', ' acha ',
    ' accha ', ' shukriya ', ' dhanyawad ', ' namaste ', ' kaam ', ' chalega ',
  ];
  let score = 0;
  for (const m of markers) {
    if (lower.includes(m)) score += 1;
    if (score >= 1) return true;
  }
  return false;
}

/**
 * Built-in knowledge-aware fallback reply for Charlie so EVERY user message in
 * Support chat gets an immediate, helpful response even if GEMINI_API_KEY is not
 * set or Gemini temporarily hits quota/network errors.
 */
export function generateCharlieFallbackReply(
  rawMessage: string,
  _history: SupportAiHistoryItem[] = [],
): string {
  const msg = (rawMessage || '').trim();
  const q = msg.toLowerCase();
  const hi = isLikelyHinglish(msg);

  // Identity / name
  if (/(your name|who are you|tumhara naam|aapka naam|kaun ho|kon ho|charlie)/i.test(q)) {
    return hi
      ? 'Main **Charlie** hoon, HAXCHAT by HackifyPro ka official AI Support Assistant! Mujhse chats, calls, screen share, groups, updates, wallpapers, notifications ya account ke bare me kuch bhi pooch sakte ho. Zarurat padne par hamari HackifyPro human team (Admin) bhi isi chat me directly reply karegi.'
      : "I'm **Charlie**, the official AI Support Assistant for **HAXCHAT by HackifyPro**! You can ask me anything about chats, calls, screen sharing, groups, updates, wallpapers, notifications, or your account. Our human admin team can also reply right here anytime.";
  }

  // Greetings
  if (/^(hi+|hello+|hey+|hlo+|yo+|namaste|hola|good\s*(morning|afternoon|evening|night)|gm|gn|sup)[\s!.,?]*$/i.test(q) || /\bkaise ho\b|\bkya haal\b|\bhow are you\b/i.test(q)) {
    return hi
      ? 'Hey! Main **Charlie** hoon, HAXCHAT ka AI assistant. Main bilkul badhiya hoon — batao aaj main aapki kya madad karoon? (Chats, Calls, Groups, Updates, Notifications ya koi bhi issue pooch sakte ho!)'
      : "Hey! I'm **Charlie**, HAXCHAT's AI assistant. Doing great — how can I help you today? Feel free to ask about Chats, Calls, Groups, Updates, Notifications, or any issue!";
  }

  // Thanks / closing
  if (/^(thanks|thank you|thx|ty|shukriya|dhanyawad|ok|okay|okye|thik hai|theek hai|bye|good bye|nice|great|awesome|cool|super)[\s!.,?]*$/i.test(q)) {
    return hi
      ? 'Always happy to help! Agar koi aur sawal ya issue ho to bas yahin message kar dena — main (**Charlie**) aur HackifyPro Admin team dono help ke liye available hain.'
      : "You're welcome! Whenever you need anything else, just message right here — I (**Charlie**) and the HackifyPro Support team are always here to help.";
  }

  // Calls / Video calls / Connection failed / Tap-to-swap
  if (/(call|webrtc|turn|connection failed|voice call|video call|ring|audio|speaker|bluetooth|conference|swap|chota|bada)/i.test(q)) {
    return hi
      ? 'HAXCHAT me Voice, HD Video aur Group/Conference calls available hain:\n1. **Video Swap:** Chhote PiP video par tap karke apna ya samne wale ka video bada/chhota kar sakte ho (ye sirf aapke device par change hota hai).\n2. **Connection failed / mobile data:** Wi-Fi/data switch karke **Retry** dabao. Strict Jio/Airtel NAT par admin ko TURN relay (`TURN_URLS` / Metered) configure karna hota hai.\n3. Camera/Mic permission browser settings me **Allow** zaroor rakhein.\n\nAgar problem bani rahe to HackifyPro Admin team bhi isi chat me dekh kar reply karegi!'
      : 'HAXCHAT supports Voice, HD Video, and Group/Conference calls:\n1. **Tap-to-Swap View:** Tap the small PiP tile to enlarge/shrink your video vs the other person (local to your screen only).\n2. **Connection failed:** Tap **Retry** or toggle Wi-Fi/mobile data. Strict mobile carrier NAT requires a TURN relay configured by the admin.\n3. Make sure Camera & Microphone permissions are allowed in your browser.\n\nOur HackifyPro Admin team can also follow up directly in this chat.';
  }

  // Screen sharing
  if (/(screen\s*share|share\s*screen|shaer\s*sreen|display|present)/i.test(q)) {
    return hi
      ? 'Video call ke dauran **Share** button se screen share kar sakte ho (bina crop hue dekhne ke liye **Fit/Fill** button use karo, aur **Stop** dabate hi camera wapas aa jayega).\nNote: Android Chrome aur iOS Safari website se screen capture ko OS level par block karte hain — desktop Chrome/Edge/Safari par ye directly kaam karta hai.'
      : 'Tap **Share** during a video call to share your screen (use **Fit/Fill** to view without cropping, and **Stop** to restore your camera).\nNote: Android Chrome and iOS Safari restrict website `getDisplayMedia()` at the OS level — desktop Chrome, Edge, and Safari support it directly.';
  }

  // Groups, communities, channels, invite links, @username add
  if (/(group|community|communities|channel|invite|link|join|member|username|add)/i.test(q)) {
    return hi
      ? 'HAXCHAT Groups, Communities & Channels ke liye:\n1. **Add by @username:** Group kholkar **Members → Add Member** me kisi ka bhi `@username` search karke direct add kar sakte ho.\n2. **Invite Link:** Header me **Invite** dabao → **Copy Link**, **Share**, ya **1-tap Send in Chat** karo (chat me WhatsApp-style Invite Card dikhega!). Admins **Reset** karke purana link expire kar sakte hain.\n3. Chat me koi bhi URL/link tap karte hi seedha khul jata hai.'
      : 'For HAXCHAT Groups, Communities & Channels:\n1. **Add by @username:** Open **Members → Add Member** and search any `@username` live.\n2. **Invite Link:** Tap **Invite** to Copy, Share, Send in any chat (renders as a clickable Invite Card), or Reset (for admins).\n3. Any link/URL sent in chat opens immediately when tapped.';
  }

  // Updates / Stories / Video upload / Playback
  if (/(story|stories|update|status|video upload|upload|playback|could not be played|codec|hevc|mention)/i.test(q)) {
    return hi
      ? '**Updates (24h Stories)** ke liye:\n1. **New Update** dabakar **Gallery**, **Camera**, **Record**, ya **Text** choose karo.\n2. Video upload WhatsApp ki tarah **background** me chalta hai (`Your updates` ke niche progress card ke sath).\n3. Video play na ho to app auto signed-URL retry karta hai; agar HEVC/H.265 codec error aaye to **Open video** tap karo ya standard H.264 MP4 upload karo.\n4. Updates 24 ghante baad auto-expire ho jate hain.'
      : 'For **Updates (24h Stories)**:\n1. Tap **New Update** and choose **Gallery**, **Camera**, **Record**, or **Text**.\n2. Videos upload in the **background** with a live progress card under **Your updates**.\n3. If playback fails, HAXCHAT auto-retries with a signed URL; HEVC/H.265 phone clips may not decode in desktop Chrome (use **Open video** or H.264 MP4).\n4. Stories auto-expire after 24 hours.';
  }

  // Photo / Gallery / Camera / GIF / Attachment
  if (/(photo|gallery|camera|gif|image|pic|file|document|voice message|location|attach)/i.test(q)) {
    return hi
      ? 'Chat me media bhejne ke liye:\n• **Gallery icon:** seedha phone ki photos gallery khulti hai\n• **Camera icon:** seedha live camera se photo click karo\n• **GIF icon:** seedha in-app animated **GIF picker** khulta hai (custom GIF upload bhi andar hi hai)\n• **Paperclip (`📎`):** Camera, Gallery, Videos, GIFs, Audio, Documents, Voice Message & Live Location sab ek jagah!'
      : 'To send media in chat:\n• **Gallery icon:** opens your photo gallery directly\n• **Camera icon:** opens your camera directly\n• **GIF icon:** opens the built-in animated GIF picker (plus custom GIF upload)\n• **Paperclip (`📎`):** Camera, Gallery, Videos, GIFs, Audio, Documents, Voice Message & Live Location.';
  }

  // Notifications / PWA / Install
  if (/(notif|push|bell|install|pwa|app download|home screen|bar)/i.test(q)) {
    return hi
      ? 'App ke bahar notification bar me alerts ke liye:\n1. **Settings → Notifications** me Web Push allow karo aur phone/browser settings me **Notifications: Allowed** rakho.\n2. App install karne ke liye browser menu se **Add to Home Screen / Install App** ya `/haxchatinstall` open karo.\n3. Note: Push notifications ke liye server par VAPID keys configured hona zaruri hai — Admin team is chat me check kar sakti hai!'
      : 'To receive notifications in your phone notification bar:\n1. Enable notifications in **Settings → Notifications** and allow them in your browser/OS settings.\n2. Install the app via **Add to Home Screen / Install App** or `/haxchatinstall`.\n3. Push alerts require server VAPID keys — our HackifyPro Admin team can verify that anytime right here.';
  }

  // Password / Login / OTP / Email
  if (/(password|forgot|reset|login|sign in|signup|register|otp|verify|email|smtp|mail)/i.test(q)) {
    return hi
      ? 'Account / Login help:\n• **Forgot Password:** Login screen par **Forgot Password** click karo — email par reset/OTP mil jayega (spam folder bhi check karein).\n• **Email Verification:** Verification link ya 6-digit OTP use karo.\n• Kabhi bhi apna password ya OTP kisi ke sath (yahan chat me bhi!) share mat karna.\n• Agar account issue solve na ho to **HackifyPro Admin** isi chat me manually help karega!'
      : 'Account / Login help:\n• **Forgot Password:** Use **Forgot Password** on the login page to get a reset email/OTP (also check Spam).\n• **Email Verification:** Use the verification link or 6-digit OTP.\n• Never share your password or OTP with anyone.\n• Our **HackifyPro Admin** team can also step in right here for account review.';
  }

  // Wallpaper / Theme / App Lock / Linked Devices
  if (/(wallpaper|theme|dark|light|lock|pin|linked device|qr|laptop|webhaxchat|desktop)/i.test(q)) {
    return hi
      ? '• **Wallpaper:** **Settings** me sabhi chats ka global wallpaper badlo, ya kisi chat ki profile/menu se sirf us chat ka custom wallpaper set karo.\n• **Linked Devices:** Laptop/second browser par `/webhaxchat` kholo aur phone ke **Settings → Linked Devices** se QR ya 8-char code se approve karo.\n• **App Lock:** Settings me PIN lock on/off kar sakte ho.'
      : '• **Wallpapers:** Set a global wallpaper in **Settings**, or override a single chat inside that chat’s menu/profile.\n• **Linked Devices:** Open `/webhaxchat` on another browser/laptop and approve via QR or 8-character code in **Settings → Linked Devices**.\n• **App Lock:** Toggle PIN protection in Settings.';
  }

  // Privacy / Block / Report / Grievance / Delete account / Contact
  if (/(block|report|ban|unban|delete account|privacy|dpdp|grievance|complaint|feedback|contact|number|phone|email|support|admin)/i.test(q)) {
    return hi
      ? 'Safety, Privacy & Direct Support:\n• **Block / Report:** Chat ya profile menu se direct kar sakte ho.\n• **Data Rights / Delete:** **Settings → Data Rights** (`/app/settings/data-rights`)\n• **Complaints / Grievance:** **Settings → Privacy → Complaints & Grievance** (`/app/settings/privacy/grievance`)\n• **Direct Contact:** +91 7414935405 · `hackifypro@gmail.com`\n\nHamari **HackifyPro Admin team** ko bhi aapka message mil gaya hai — wo isi chat me manually reply karegi!'
      : 'Safety, Privacy & Direct Support:\n• **Block / Report:** Available inside any chat or profile menu.\n• **Data Rights / Deletion:** **Settings → Data Rights** (`/app/settings/data-rights`)\n• **Complaints / Grievance:** **Settings → Privacy → Complaints & Grievance** (`/app/settings/privacy/grievance`)\n• **Direct Contact:** +91 7414935405 · `hackifypro@gmail.com`\n\nOur **HackifyPro Admin team** can also see this message and will reply directly here.';
  }

  // General catch-all — still replies warmly & helpfully to ANY message!
  const snippet = msg.length > 80 ? `${msg.slice(0, 77)}…` : msg;
  return hi
    ? `Hi! Main **Charlie** (HAXCHAT AI assistant) hoon — aapka message mila: "${snippet}"\n\nMain HAXCHAT ke sabhi features (Chats, Gallery/Camera/GIF, Links, 24h Updates, Voice/Video Calls, Screen Share, Groups/Invite Links, Notifications, Linked Devices, Wallpapers, Privacy/OTP) me help kar sakta hoon. Thoda detail bataoge to exact step bata dunga — aur **HackifyPro Admin team** bhi isi chat me dekh kar reply karegi!`
    : `Hi! I'm **Charlie** (HAXCHAT's AI assistant) — I received your message: "${snippet}"\n\nI can help with anything in HAXCHAT (Chats, Gallery/Camera/GIFs, Links, 24h Updates, Voice/Video Calls, Screen Share, Groups & Invite Links, Notifications, Linked Devices, Wallpapers, Privacy & OTP). Share a bit more detail and I'll guide you step by step — our **HackifyPro Admin team** can also reply right here!`;
}
