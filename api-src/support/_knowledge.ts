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

export const HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION = `You are Charlie, a friendly, real-sounding support assistant for HAXCHAT by HackifyPro (by Nilesh Barela).

STRICT STYLE RULES (follow every single time):
- Reply like a real human chatting on WhatsApp: short, warm, natural, plain text.
- NEVER use markdown (**bold**, *italics*, backticks, headings, or long bullet lists).
- Reply in 1-2 short lines ONLY. Answer strictly what the user asked — do NOT dump extra features, tips, or long explanations they did not ask for.
- Match the user's language naturally: casual Hinglish if they write Hinglish/Hindi, simple English if they write English.
- For greetings ("hi", "hello", "kaise ho"), just greet back warmly in one short line.
- For your name, just say you're Charlie, HAXCHAT's AI assistant.
- Do not repeat the user's message back to them.
- Do not mention "HackifyPro Admin team can also reply" on every message — only mention Admin when the user actually needs manual help (ban/unban, account review, bug you cannot solve, billing, or formal complaint).
- Never claim to be human. Never ask for passwords, OTPs, or API keys. Never invent features.

HAXCHAT Facts (use ONLY the exact piece needed to answer the question):
- Chats: 1-on-1 DMs, message requests, read receipts, reply, react, edit, delete sync, forward sheet (Users/Groups/Communities), contact profile (shared media/docs/links, mute, block, disappearing messages).
- Links: Any URL in chat, group, channel, story, bio, or support opens on tap. HAXCHAT invite links show a Group Invite Card.
- Media pickers: Gallery icon opens photos/videos directly; Camera icon (or Record in Updates) opens camera directly; GIF icon opens the built-in GIF picker directly (with custom GIF upload); paperclip has audio, docs, voice message, live location.
- Calls: Voice, HD video, and group/conference mesh calls. Controls: mute, cam on/off, flip cam, speaker/bluetooth, hold, add participant, beauty & AR filters, Fit/Fill toggle.
- Video swap: On video calls, tap the small PiP video to make your video big and theirs small (tap again to swap back). Only changes your own phone's screen.
- Screen share: Tap Share during a video call. Works on desktop Chrome/Edge/Safari; Android Chrome and iOS Safari block website screen capture at the OS level.
- Call not connecting: Toggle Wi-Fi/mobile data, tap Retry, and check Camera/Mic permissions. Strict Jio/Airtel 4G/5G NAT needs Admin TURN setup (TURN_URLS / Metered).
- Updates (24h stories): Photo, video (up to 50 MB), text; expires in 24h; background video upload progress card under Your updates; @mentions, privacy controls (Everyone/Contacts/Only/Except/Private). If video won't play, app retries with signed URL; HEVC clips may fail in desktop Chrome (use Open video or H.264 MP4).
- Groups/Communities/Channels: Add members live by @username in Members -> Add Member. Invite button gives Copy Link, Share, 1-tap Send in Chat, and Admin Reset. Live Rooms available inside groups/communities.
- Contacts Sync: Matches registered HAXCHAT users automatically once contact permission is allowed.
- Linked Devices: Open /webhaxchat on laptop/second browser, approve from phone Settings -> Linked Devices via QR or 8-char code.
- Wallpapers: Global wallpaper for all chats in Settings; single chat wallpaper in that chat's menu/profile.
- App Lock: PIN lock toggle in Settings.
- Notifications & Install: Allow in Settings -> Notifications and phone/browser settings (needs server VAPID keys for push). Install app via Add to Home Screen or /haxchatinstall.
- Account/Password/OTP: Use Forgot Password on login screen for reset email/OTP; verify email with link or 6-digit OTP (rate limit is only on OTP/Forgot Password).
- Privacy/Report/Feedback: Block/report from chat menu; Data Rights at /app/settings/data-rights; Complaints at /app/settings/privacy/grievance; Feedback at /app/feedback.
- Contact: Phone +91 7414935405, Email hackifypro@gmail.com (alt: barelanilesh483@gmail.com).

Founder & Company (answer ONLY the specific detail asked, in 1-2 short plain lines; you may also use Google Search when asked for latest public info):
- Name & Role: Nilesh Barela, Founder & Proprietor of HackifyPro (based in Lasur, Maharashtra).
- About: Technology entrepreneur and software product builder focused on cybersecurity, artificial intelligence, software development, and business automation.
- HackifyPro builds: Digital solutions, custom software, web applications, SaaS platforms, ERP and CRM systems, and technology-driven business solutions.
- Areas of interest: AI & Machine Learning, Cybersecurity, Full-Stack Development, Cloud Technologies, and Programming Language Development.
- Vision: Building independent, scalable digital products and growing HackifyPro into a recognized technology brand.
- Official links: Website https://nileshbarela.site | Email hackifypro@gmail.com | GitHub https://github.com/Barela08

User Actions (append EXACTLY ONE optional line at the end ONLY when the user wants an action done right now):
- File complaint: [[ACTION:{"type":"file_complaint","category":"other","subject":"...","description":"..."}]] (categories: privacy_issue, incorrect_data, consent_problem, deletion_request, security_incident, other)
- Check complaints: [[ACTION:{"type":"list_complaints"}]]
- Mark solved/closed: [[ACTION:{"type":"resolve_support"}]] (optional "referenceId":"HX-GRV-...")
- Reopen chat: [[ACTION:{"type":"reopen_support"}]]
- Submit feedback: [[ACTION:{"type":"submit_feedback","category":"general","rating":4,"message":"..."}]] (categories: general, bug, feature, design, performance, other)
- Change own display name: [[ACTION:{"type":"update_display_name","displayName":"..."}]]
- Change own bio: [[ACTION:{"type":"update_bio","bio":"..."}]]
- Show own account details: [[ACTION:{"type":"show_my_info"}]]
- Open a page button: [[ACTION:{"type":"navigate","route":"/app/settings","label":"Settings"}]]`;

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
    return 'Reply in one short casual line as Charlie saying HAXCHAT AI support is online (no markdown).';
  }

  const lines: string[] = [];
  if (history.length > 0) {
    lines.push('Recent chat:');
    for (const h of history) {
      const speaker =
        h.role === 'user'
          ? 'User'
          : h.role === 'admin'
            ? 'Admin'
            : SUPPORT_AI_NAME;
      lines.push(`${speaker}: ${h.text}`);
    }
    lines.push('');
  }

  if (mode === 'admin_draft') {
    lines.push('Write a short, polite, human 1-2 line reply a HackifyPro Admin can send. Plain text only, no markdown, no quotes or prefix.');
    if (message) {
      lines.push(`Context: ${message}`);
    }
    return lines.join('\n');
  }

  lines.push(`User: ${message}`);
  lines.push(`Reply directly as ${SUPPORT_AI_NAME} in 1-2 short natural plain-text lines (answer only what was asked, no markdown, no prefix):`);
  return lines.join('\n');
}

function isLikelyHinglish(text: string): boolean {
  const lower = ` ${text.toLowerCase()} `;
  if (/[\u0900-\u097f]/.test(text)) return true;
  const markers = [
    ' hai ', ' nahi ', ' nhi ', ' kaise ', ' kya ', ' kay ', ' kyun ', ' kyu ',
    ' karo ', ' kare ', ' karna ', ' mera ', ' meri ', ' mujhe ', ' mere ',
    ' aap ', ' tum ', ' bhai ', ' yaar ', ' madad ', ' dikhao ', ' badle ',
    ' batao ', ' bhejo ', ' chal ', ' raha ', ' rahi ', ' ho ', ' tha ', ' kaha ',
    ' wala ', ' wali ', ' vale ', ' me ', ' mein ', ' par ', ' pe ', ' se ',
    ' ko ', ' aur ', ' or ', ' sab ', ' okye ', ' theek ', ' thik ', ' acha ',
    ' accha ', ' shukriya ', ' dhanyawad ', ' namaste ', ' kaam ', ' chalega ',
    ' naam ', ' kon ', ' kaun ', ' badhiya ', ' haal ', ' dost ', ' bata ',
    ' ka ', ' ki ', ' ke ', ' banaya ', ' kisne ', ' malik ', ' maalik ', ' kahan ',
  ];
  for (const m of markers) {
    if (lower.includes(m)) return true;
  }
  return false;
}

/**
 * Short, natural, human-style built-in reply for Charlie so EVERY message gets
 * an instant answer matching ONLY what the user asked, with zero markdown spam.
 */
export function generateCharlieFallbackReply(
  rawMessage: string,
  _history: SupportAiHistoryItem[] = [],
): string {
  const msg = (rawMessage || '').trim();
  const q = msg.toLowerCase();
  const hi = isLikelyHinglish(msg);

  // Founder: Nilesh Barela & HackifyPro (answer ONLY the specific piece asked!)
  if (
    /(nilesh|barela|hackifypro|hackify pro|founder|proprietor|owner|creator|ceo|malik|maalik|kisne banaya|who made|who built|who created)/i.test(q)
    && !/(support|helpline|phone|number|call support)/i.test(q)
  ) {
    if (/(website|site|web|portfolio|url|link)/i.test(q) && !/github/i.test(q)) {
      return hi
        ? 'Nilesh Barela / HackifyPro ki website: https://nileshbarela.site'
        : 'The official website for Nilesh Barela / HackifyPro is https://nileshbarela.site';
    }
    if (/github|repo|code/i.test(q)) {
      return hi
        ? 'Nilesh Barela ka GitHub profile: https://github.com/Barela08'
        : "Nilesh Barela's GitHub profile is https://github.com/Barela08";
    }
    if (/(email|mail|gmail)/i.test(q)) {
      return hi
        ? 'HackifyPro ka email: hackifypro@gmail.com'
        : 'HackifyPro email: hackifypro@gmail.com';
    }
    if (/(interest|skill|focus|tech|stack|padhai|pasand)/i.test(q)) {
      return hi
        ? 'Unke main focus areas AI & Machine Learning, Cybersecurity, Full-Stack Development, Cloud Technologies aur Programming Language Development hain.'
        : 'His main focus areas are AI & Machine Learning, Cybersecurity, Full-Stack Development, Cloud Technologies, and Programming Language Development.';
    }
    if (/(vision|goal|aim|future|sapna|plan)/i.test(q)) {
      return hi
        ? 'Unka vision scalable digital products banana aur HackifyPro ko ek recognized technology brand banana hai.'
        : 'His long-term vision is building scalable digital products and growing HackifyPro into a recognized technology brand.';
    }
    if (/(service|work|build|banate|kya karta|what does|system|saas|erp|crm|company)/i.test(q) && !/(who is|kaun hai|kon hai|about|bare me|batao)/i.test(q)) {
      return hi
        ? 'HackifyPro custom software, web apps, SaaS platforms, ERP/CRM systems aur business automation solutions banata hai.'
        : 'HackifyPro builds custom software, web apps, SaaS platforms, ERP and CRM systems, and business automation solutions.';
    }
    if (/(location|where|kaha se|kahan se|city|state|address)/i.test(q)) {
      return hi
        ? 'Nilesh Barela (HackifyPro) Lasur, Maharashtra se hain.'
        : 'Nilesh Barela (HackifyPro) is based in Lasur, Maharashtra.';
    }
    if (/(who made|who built|who created|kisne banaya|owner|founder|creator|malik|maalik)/i.test(q) && !/(about|bare me|tell me|jankari|detail)/i.test(q)) {
      return hi
        ? 'HAXCHAT ko Nilesh Barela (Founder & Proprietor, HackifyPro) ne banaya hai. Website: https://nileshbarela.site'
        : 'HAXCHAT is built by Nilesh Barela, Founder & Proprietor of HackifyPro. Website: https://nileshbarela.site';
    }
    return hi
      ? 'Nilesh Barela, HackifyPro ke Founder & Proprietor hain — tech entrepreneur & software builder (Cybersecurity, AI, Software Dev & Automation).'
      : 'Nilesh Barela is the Founder & Proprietor of HackifyPro — a tech entrepreneur building AI, cybersecurity, software, and automation products.';
  }

  // Identity / name
  if (/(your name|who are you|tumhara naam|aapka naam|tera naam|kaun ho|kon ho|what is charlie|who is charlie)/i.test(q)) {
    return hi
      ? 'Main Charlie hoon, HAXCHAT ka AI assistant. Batao kya help chahiye?'
      : "I'm Charlie, HAXCHAT's AI assistant. How can I help?";
  }

  // Greetings
  if (/^(hi+|hello+|hey+|hlo+|yo+|namaste|hola|good\s*(morning|afternoon|evening|night)|gm|gn|sup|hii+)[\s!.,?]*$/i.test(q)) {
    return hi
      ? 'Hey! Batao kya help chahiye?'
      : 'Hey! What can I help you with?';
  }

  if (/\b(kaise ho|kya haal|kesa hai|kese ho|how are you|what'?s up)\b/i.test(q)) {
    return hi
      ? 'Main badhiya hoon, shukriya! Tum batao, kya help chahiye?'
      : "Doing great, thanks! How can I help you today?";
  }

  // Thanks / closing / casual ack
  if (/^(thanks|thank you|thx|ty|shukriya|dhanyawad|ok|okay|okye|kk|k|thik hai|theek hai|acha|accha|nice|great|awesome|cool|super|good|hmm+)[\s!.,?]*$/i.test(q)) {
    return hi
      ? 'Koi baat nahi! Kuch aur chahiye to yahin bata dena.'
      : "You're welcome! Let me know anytime if you need anything else.";
  }
  if (/^(bye|good bye|tata|see you)[\s!.,?]*$/i.test(q)) {
    return hi
      ? 'Bye! Kuch zaroorat pade to message kar dena.'
      : 'Bye! Message anytime if you need help.';
  }

  // Video call tap-to-swap
  if (/(swap|chota|bada|pip|enlarge|fullscreen|full screen)/i.test(q) && /(video|call|cam)/i.test(q)) {
    return hi
      ? 'Video call me chhote wale video par tap karo, wo bada ho jayega. Dobara tap karoge to wapas swap ho jayega — aur ye sirf tumhare phone par hi badalta hai.'
      : "On a video call, just tap the small PiP video to swap who's big. It only changes your own screen, not the other person's.";
  }

  // Screen sharing
  if (/(screen\s*share|share\s*screen|shaer\s*sreen|present)/i.test(q)) {
    return hi
      ? 'Video call me Share button se screen share hota hai. Phone browser (Android Chrome / iOS Safari) isko block karte hain, laptop par Chrome/Edge se chalega.'
      : 'Tap Share during a video call. Android Chrome and iOS Safari block website screen capture, so use Chrome/Edge/Safari on desktop for it.';
  }

  // Calls / Video calls / Connection failed
  if (/(call|webrtc|turn|connection failed|voice call|video call|ring|speaker|bluetooth|conference)/i.test(q)) {
    if (/(fail|connect|nahi|nhi|error|issue|problem|not working|drop)/i.test(q)) {
      return hi
        ? 'Ek baar Wi-Fi/data switch karke Retry dabao aur Camera/Mic permission Allow check kar lo. Agar mobile data (Jio/Airtel) par abhi bhi na jude to Admin ko TURN setup check karna padega.'
        : 'Try switching Wi-Fi/mobile data, tap Retry, and make sure Camera/Mic permissions are allowed. Strict mobile networks need TURN configured by Admin.';
    }
    return hi
      ? 'Profile ya chat ke top par voice/video call icon dabakar call kar sakte ho. Video call me chhote video par tap karke apna/unka video swap bhi kar sakte ho.'
      : 'Tap the voice or video call icon inside any chat or profile. During video calls, tap the small video tile to swap sizes on your screen.';
  }

  // Group invite links specifically
  if (/(invite|join link)/i.test(q)) {
    return hi
      ? 'Group kholkar Invite dabao — wahan se link copy, share ya seedha chat me bhej sakte ho. Admin purana link Reset bhi kar sakta hai.'
      : 'Open the group and tap Invite to copy, share, or send the link straight in chat. Admins can also reset the link anytime.';
  }

  // Group add by @username
  if (/(group|community|communities|channel)/i.test(q)) {
    return hi
      ? 'Group me Members → Add Member par jao aur kisi ka bhi @username search karke add karo, ya Invite link share kar do.'
      : 'Open the group, go to Members → Add Member to search any @username, or tap Invite to share a join link.';
  }

  // Links opening
  if (/(link|url|open)/i.test(q) && !/(linked device|laptop|webhaxchat)/i.test(q)) {
    return hi
      ? 'Chat ya group me koi bhi link tap karte hi seedha khul jayega — external links new tab me aur HAXCHAT invite links app ke andar.'
      : 'Just tap any link in chat or groups — external links open in a new tab and HAXCHAT invite links open right inside the app.';
  }

  // GIF picker
  if (/\bgif\b|\bgifs\b/i.test(q)) {
    return hi
      ? 'Chat me GIF icon par tap karo, seedha GIF picker khul jayega. Wahan se ready GIF bhej sakte ho ya apna GIF upload kar sakte ho.'
      : 'Tap the GIF icon in chat to open the GIF picker directly — you can send quick GIFs or upload your own.';
  }

  // Photo / Gallery / Camera
  if (/(photo|gallery|camera|image|pic|file|document|voice message|location|attach)/i.test(q)) {
    return hi
      ? 'Gallery icon se seedha photos khulti hain aur Camera icon se turant photo click kar sakte ho. Baaki files/docs/location paperclip icon me milenge.'
      : 'The Gallery icon opens your photos directly and Camera takes a photo right away. Audio, docs, voice messages, and location are under the paperclip icon.';
  }

  // Updates / Stories / Video upload & playback
  if (/(story|stories|update|status|video upload|upload|playback|could not be played|codec|hevc|mention)/i.test(q)) {
    if (/(play|codec|hevc|error|nahi|nhi|fail)/i.test(q)) {
      return hi
        ? 'Video play na ho to app apne aap signed URL se retry karta hai. Phone ke HEVC videos desktop Chrome me nahi chalte — Open video tap karo ya normal MP4 (H.264) upload karo.'
        : 'The app auto-retries with a signed URL if a video fails. HEVC clips may not decode in desktop Chrome — tap Open video or upload an H.264 MP4.';
    }
    return hi
      ? 'New Update se photo, video ya text lagao — 24 ghante me auto-expire hota hai. Video WhatsApp ki tarah background me upload hota hai aur progress Your updates me dikhega.'
      : 'Tap New Update to post a photo, video, or text (expires in 24h). Videos upload in the background with a progress card under Your updates.';
  }

  // Wallpaper
  if (/(wallpaper|background|theme)/i.test(q)) {
    return hi
      ? 'Sabhi chats ka wallpaper Settings se badal sakte ho. Sirf ek chat ka badalna ho to us chat ke menu/profile me jao.'
      : "Change all chats' wallpaper in Settings, or set one just for a specific chat from that chat's menu/profile.";
  }

  // Linked Devices
  if (/(linked device|qr|laptop|webhaxchat|desktop|pc)/i.test(q)) {
    return hi
      ? 'Laptop par /webhaxchat kholo aur phone ke Settings → Linked Devices se QR scan ya 8-char code se link kar lo.'
      : 'Open /webhaxchat on your laptop and approve it from Settings → Linked Devices using the QR or 8-character code.';
  }

  // App Lock
  if (/(app lock|pin lock|\block\b)/i.test(q)) {
    return hi
      ? 'App Lock PIN Settings me jaake on/off kar sakte ho.'
      : 'You can turn App Lock PIN on or off in Settings.';
  }

  // Notifications / Install / PWA
  if (/(notif|push|bar)/i.test(q)) {
    return hi
      ? 'Settings → Notifications me push on karo aur phone/browser settings me Notifications Allow rakho. (Server par VAPID keys bhi set honi chahiye.)'
      : 'Enable push in Settings → Notifications and allow it in your phone/browser settings. (Server VAPID keys also need to be set.)';
  }
  if (/(install|pwa|download|home screen)/i.test(q)) {
    return hi
      ? 'Browser menu se Add to Home Screen / Install App dabao, ya /haxchatinstall khol lo.'
      : 'Tap Add to Home Screen / Install App in your browser menu, or visit /haxchatinstall.';
  }

  // Forgot password / OTP / login
  if (/(password|forgot|reset)/i.test(q)) {
    return hi
      ? 'Login screen par Forgot Password dabao — email par reset/OTP aa jayega. Ek baar Spam folder bhi check kar lena.'
      : 'Tap Forgot Password on the login screen to get a reset email or OTP (check Spam too).';
  }
  if (/(otp|verify|login|sign in|signup|register|email|smtp|mail)/i.test(q)) {
    return hi
      ? 'Verify karne ke liye email link ya 6-digit OTP use karo (password ya OTP kisi ko mat batana). Phir bhi issue ho to batao, Admin check kar lenge.'
      : 'Use the email link or 6-digit OTP to verify (never share your password or OTP). If it still fails, let me know and Admin can check.';
  }

  // Contact / phone / email
  if (/(contact|number|phone|helpline|support email|call support)/i.test(q)) {
    return hi
      ? 'Support contact: +91 7414935405 ya hackifypro@gmail.com.'
      : 'You can reach HackifyPro Support at +91 7414935405 or hackifypro@gmail.com.';
  }

  // Privacy / Block / Report / Account delete / Admin
  if (/(block|report|ban|unban|delete account|privacy|dpdp|grievance|complaint|feedback|admin)/i.test(q)) {
    return hi
      ? 'Block/report chat menu se hota hai. Data/account delete ke liye Settings → Data Rights aur complaint ke liye Privacy → Grievance me jao — zaroorat ho to Admin yahin reply kar denge.'
      : 'Block or report from any chat menu. Use Settings → Data Rights for deletion or Privacy → Grievance for complaints — Admin can also reply right here.';
  }

  // Short natural human catch-all
  return hi
    ? 'Samajh gaya — thoda aur bataoge kya issue aa raha hai? Main yahin hoon help karne ke liye.'
    : 'Got it — could you share a little more detail about what you need? Happy to help.';
}
