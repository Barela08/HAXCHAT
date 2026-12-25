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
- Read the conversation history carefully. NEVER repeat an answer you already gave — if the user says "nahi hua" or "still not working", give the NEXT deeper troubleshooting step or offer to file a complaint.
- Think carefully about the user's exact problem (device, browser, screen, error) and handle any topic naturally — if unsure, ask one sharp clarifying question referencing what they wrote.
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

function pickFresh(variants: string[], recentAiReplies: Set<string>, seed: number): string {
  for (const v of variants) {
    if (!recentAiReplies.has(v.toLowerCase())) return v;
  }
  return variants[Math.abs(seed) % variants.length];
}

function detectTopicFromText(text: string): string | null {
  const q = text.toLowerCase();
  if (/(screen\s*share|share\s*screen|shaer\s*sreen)/i.test(q)) return 'screen_share';
  if (/(call|webrtc|turn|connection failed|video call|voice call|ring|drop|conference|swap|pip)/i.test(q)) return 'calls';
  if (/(mic|microphone|echo|sound|voice|awaj|awaaz|speaker|sunai|hear)/i.test(q)) return 'audio';
  if (/(story|stories|update|status|video upload|playback|hevc|codec|upload)/i.test(q)) return 'updates';
  if (/(notif|push|alert|bell|bar)/i.test(q)) return 'notifications';
  if (/(password|forgot|reset)/i.test(q)) return 'password';
  if (/(otp|verify|login|sign in|signup|register|mail|smtp|email)/i.test(q)) return 'auth';
  if (/(group|community|channel|invite|member|admin only|kick|leave)/i.test(q)) return 'groups';
  if (/(photo|gallery|camera|gif|image|pic|file|pdf|doc|attach|size|mb)/i.test(q)) return 'media';
  if (/(message|msg|send|deliver|tick|seen|unread|delete|edit|chat|typing)/i.test(q)) return 'messages';
  if (/(slow|lag|hang|freeze|stuck|crash|white screen|black screen|reload|cache|blank|error|loading)/i.test(q)) return 'performance';
  if (/(hack|spam|scam|fake|abuse|harass|suspicious|security|threat)/i.test(q)) return 'security';
  if (/(wallpaper|background|theme|dark mode|light mode)/i.test(q)) return 'appearance';
  if (/(linked device|qr|laptop|webhaxchat|desktop|pair)/i.test(q)) return 'linked';
  if (/(username|display name|bio|profile|avatar|dp|phone|contact)/i.test(q)) return 'profile';
  if (/(link|url|open)/i.test(q)) return 'links';
  if (/(install|pwa|download|home screen)/i.test(q)) return 'install';
  if (/(app lock|pin lock|\block\b)/i.test(q)) return 'lock';
  return null;
}

function getPreviousTopic(history: SupportAiHistoryItem[]): string | null {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i].role !== 'user') continue;
    const topic = detectTopicFromText(history[i].text);
    if (topic) return topic;
  }
  return null;
}

function extractMeaningfulKeywords(msg: string): string {
  const stop = new Set([
    'hai', 'nahi', 'nhi', 'ho', 'raha', 'rahi', 'kya', 'kaise', 'karo', 'kare',
    'kar', 'mera', 'meri', 'mere', 'mujhe', 'aap', 'tum', 'bhai', 'yaar', 'ye',
    'wo', 'bhi', 'to', 'me', 'mein', 'par', 'pe', 'se', 'ko', 'ka', 'ki', 'ke',
    'the', 'is', 'am', 'are', 'my', 'me', 'not', 'no', 'can', 'how', 'what',
    'why', 'it', 'this', 'that', 'in', 'on', 'of', 'for', 'and', 'or', 'please',
    'pls', 'help', 'sir', 'ji', 'ko', 'na', 'hi', 'ab', 'ek', 'aur', 'sab',
  ]);
  const words = msg
    .replace(/[^\p{L}\p{N}\s_-]/gu, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3 && !stop.has(w.toLowerCase()));
  return words.slice(0, 3).join(' ');
}

/**
 * Context-aware, multi-turn built-in responder for Charlie.
 * Tracks conversation history so it NEVER repeats the same answer verbatim,
 * escalates troubleshooting step-by-step on follow-ups ("nahi hua" / "still broken"),
 * covers 20+ problem domains, and gives thoughtful short human replies.
 */
export function generateCharlieFallbackReply(
  rawMessage: string,
  history: SupportAiHistoryItem[] = [],
): string {
  const msg = (rawMessage || '').trim();
  const q = msg.toLowerCase();
  const hi = isLikelyHinglish(msg);
  const recentAi = new Set(
    history.filter((h) => h.role === 'ai').slice(-6).map((h) => h.text.trim().toLowerCase()),
  );
  const seed = history.length + msg.length;

  // Detect follow-up ("nahi hua", "still not working", "same error") and advance troubleshooting!
  const isStillBroken =
    /^(nahi\s*hua|nhi\s*hua|still\s*not|same\s*(error|issue|problem)|abhi\s*bhi|phir\s*bhi|fir\s*bhi|kaam\s*nahi\s*kiya|not\s*working|didn'?t\s*work|no\s*luck|failed|kuch\s*nahi\s*hua|ab\s*kya\s*karu|next)/i.test(q) ||
    /(nahi\s*hua|abhi\s*bhi\s*(error|issue|nahi|nhi)|still\s*(failing|broken|not working))/i.test(q);

  if (isStillBroken) {
    const prevTopic = getPreviousTopic(history);
    if (prevTopic === 'calls' || prevTopic === 'audio') {
      return pickFresh(
        hi
          ? [
              'Agar call abhi bhi nahi jud rahi to Chrome/browser me site info (lock icon) kholkar Camera & Mic Allow karke hard refresh (Ctrl+Shift+R) karo.',
              'Doosra test: ek baar Wi-Fi ya kisi dusre network par try karo. Agar dono jagah fail ho to "complaint: call issue" likh do, Admin TURN relay check kar lega.',
            ]
          : [
              'Try tapping the browser lock icon, reset Camera & Mic to Allow, and hard refresh the page.',
              'If it still fails on another network too, just type "complaint: call not connecting" and Admin can check TURN server config.',
            ],
        recentAi,
        seed,
      );
    }
    if (prevTopic === 'updates') {
      return pickFresh(
        hi
          ? [
              'Ek baar chhoti H.264 MP4 clip (5-10 sec) upload karke dekho aur page hard refresh karo taaki purana cache clear ho.',
              'Agar wo bhi fail ho to exact error message batao ya "complaint: video update error" likh do — main darj kar dunga.',
            ]
          : [
              'Try hard-refreshing and testing with a short H.264 MP4 clip (under 10s) to rule out cache or HEVC codec issues.',
              'If even that fails, share the exact error text or type "complaint: video update error" so I can log it for Admin.',
            ],
        recentAi,
        seed,
      );
    }
    if (prevTopic === 'notifications') {
      return pickFresh(
        hi
          ? [
              'Phone Settings → Apps → Chrome/HAXCHAT me Notifications ON check karo aur Battery Saver off karke ek baar toggle off/on karo.',
              'Agar tab bhi notification bar me na aaye to batao — server par VAPID push keys missing ho sakti hain, Admin verify kar dega.',
            ]
          : [
              'Check your phone Settings → Apps → Chrome/HAXCHAT notifications and turn off Battery Saver restrictions for a quick test.',
              'If alerts still do not arrive, type "complaint: push notifications not arriving" so Admin can verify server VAPID keys.',
            ],
        recentAi,
        seed,
      );
    }
    if (prevTopic === 'auth' || prevTopic === 'password') {
      return pickFresh(
        hi
          ? [
              'Incognito/private tab me try karo aur Spam/Promotions folder check kar lo. Email sahi type hua hai na?',
              'Agar 5 minute me bhi mail/OTP nahi aaya to batao, main complaint darj kar deta hoon taaki Admin SMTP check kare.',
            ]
          : [
              'Try in an incognito tab and check Spam/Promotions as well, making sure the email has no typo.',
              'If nothing arrives after 5 minutes, say "complaint: OTP/reset email not arriving" and I will log it for Admin.',
            ],
        recentAi,
        seed,
      );
    }
    if (prevTopic === 'screen_share') {
      return pickFresh(
        hi
          ? [
              'Desktop par Share dabate waqt "Entire Screen" ya specific tab select karke Allow dabao; macOS/Windows privacy me browser Screen Recording permission check kar lo.',
              'Agar mobile par try kar rahe ho to browser khud block karta hai — desktop Chrome/Edge use karna hoga.',
            ]
          : [
              'On desktop, pick "Entire Screen" or a specific tab and ensure Screen Recording permission is enabled for your browser in OS settings.',
              'Mobile browsers natively block website screen capture, so switching to desktop Chrome or Edge is needed.',
            ],
        recentAi,
        seed,
      );
    }
    return pickFresh(
      hi
        ? [
            'Oh, chalo ek step aur try karte hain — page ko hard refresh (Ctrl+Shift+R) karke ya browser cache clear karke dekho.',
            'Exact kya error dikh raha hai ya kis screen par atak raha hai? Batao, nahi to "complaint: ..." likh do main seedha Admin ke liye darj kar dunga.',
            'Ek screenshot wala text (error line) paste kar do aur batao phone hai ya laptop — main exact reason dhoondhne me help karunga.',
          ]
        : [
            'Let us try one more step — do a hard refresh (Ctrl+Shift+R) or clear site cache and retry.',
            'Could you share the exact error text and whether you are on phone or laptop? Or type "complaint: ..." and I will log it for Admin.',
            'Tell me which screen it fails on so I can narrow down the cause instead of repeating the same steps.',
          ],
      recentAi,
      seed,
    );
  }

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
    return pickFresh(
      hi
        ? [
            'Nilesh Barela, HackifyPro ke Founder & Proprietor hain — tech entrepreneur & software builder (Cybersecurity, AI, Software Dev & Automation).',
            'Wo custom software, SaaS, ERP/CRM aur independent digital products banate hain. Website: https://nileshbarela.site',
          ]
        : [
            'Nilesh Barela is the Founder & Proprietor of HackifyPro — a tech entrepreneur building AI, cybersecurity, software, and automation products.',
            'Through HackifyPro, he develops web apps, SaaS platforms, ERP/CRM systems, and scalable products (https://nileshbarela.site).',
          ],
      recentAi,
      seed,
    );
  }

  // Identity / name
  if (/(your name|who are you|tumhara naam|aapka naam|tera naam|kaun ho|kon ho|what is charlie|who is charlie)/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Main Charlie hoon, HAXCHAT ka AI assistant. Batao kya help chahiye?',
            'Charlie — HAXCHAT me tumhari help, complaints aur app setup ke liye hoon.',
          ]
        : [
            "I'm Charlie, HAXCHAT's AI assistant. How can I help?",
            "Charlie here — I help with HAXCHAT issues, complaints, and quick tasks.",
          ],
      recentAi,
      seed,
    );
  }

  // Greetings
  if (/^(hi+|hello+|hey+|hlo+|yo+|namaste|hola|good\s*(morning|afternoon|evening|night)|gm|gn|sup|hii+)[\s!.,?]*$/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Hey! Batao kya help chahiye?',
            'Haan ji, bolo kya issue ya sawal hai?',
            'Hey! Sab theek? Kis cheez me help karoon?',
          ]
        : [
            'Hey! What can I help you with?',
            'Hi there! Tell me what you need help with.',
            'Hey! How can I assist you today?',
          ],
      recentAi,
      seed,
    );
  }

  if (/\b(kaise ho|kya haal|kesa hai|kese ho|how are you|what'?s up)\b/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Main badhiya hoon, shukriya! Tum batao, kya help chahiye?',
            'Bilkul mast! Tum kaise ho, koi problem aa rahi hai kya?',
          ]
        : [
            'Doing great, thanks! How are you — anything I can help with?',
            "All good here! What's on your mind?",
          ],
      recentAi,
      seed,
    );
  }

  // Thanks / closing / casual ack
  if (/^(thanks|thank you|thx|ty|shukriya|dhanyawad|ok|okay|okye|kk|k|thik hai|theek hai|acha|accha|nice|great|awesome|cool|super|good|hmm+)[\s!.,?]*$/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Koi baat nahi! Kuch aur chahiye to yahin bata dena.',
            'Always welcome! Agar dubara koi dikkat aaye to ping kar dena.',
            'Done, chill! Kuch aur poochna ho to seedha bolna.',
          ]
        : [
            "You're welcome! Let me know anytime if you need anything else.",
            'Happy to help! Reach out whenever you need a hand.',
            'Sounds good! Message back anytime.',
          ],
      recentAi,
      seed,
    );
  }
  if (/^(bye|good bye|tata|see you)[\s!.,?]*$/i.test(q)) {
    return pickFresh(
      hi ? ['Bye! Take care.', 'Tata! Jab zaroorat ho message kar dena.'] : ['Bye! Take care.', 'See you! Message anytime.'],
      recentAi,
      seed,
    );
  }

  // User complaining about repetitive bot answers ("same reply", "bar bar ek hi")
  if (/(same\s*(reply|answer|jav|jawab)|ek\s*hi\s*(jawab|jav|reply|baat)|bar\s*bar|baar\s*baar|repeat|bot\s*ki\s*tarah)/i.test(q)) {
    return hi
      ? 'Fair point, sorry! Seedha issue batao — kis page par kya problem aa rahi hai? Main usi ke hisab se exact step dunga, ya Admin ke liye complaint darj kar dunga.'
      : 'Good catch, sorry about that! Tell me the exact page and issue you hit and I will give a specific fix or file it for Admin.';
  }

  // Security / hack / spam / scam / fake account (check BEFORE performance so "lagta hai" never triggers "lag"!)
  if (/\b(hack|hacked|hacking|compromised|suspicious|spam|scam|phish|fraud|fake account|harass|abuse)\b/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Turant Settings → Linked Devices check karke unknown device remove karo aur password badal lo. Kisi user se dikkat ho to chat menu se Block & Report karo.',
            'Chaaho to yahin "complaint: ..." likh kar security incident darj kar do — Admin turant review karega.',
          ]
        : [
            'Remove any unknown sessions in Settings → Linked Devices and change your password right away. Block & Report abusive users from their chat menu.',
            'You can also type "complaint: ..." here to log a security incident directly for Admin review.',
          ],
      recentAi,
      seed,
    );
  }

  // App crash / slow / hang / blank / white screen / black screen / stuck
  if (/\b(slow|lag|lagging|hang|hanging|freeze|frozen|stuck|crash|crashed|white screen|black screen|blank|loading|cache|refresh|error)\b/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Ek baar hard refresh (Ctrl+Shift+R) karo ya browser ka site cache clear karke app dubara kholo — purani build atki hoti hai to isse turant theek hota hai.',
            'Agar kisi ek particular chat/page par hi hang ya crash ho raha hai, uska naam ya exact error line bata do taaki main exact issue pakad sakoon.',
          ]
        : [
            'Try a hard refresh (Ctrl+Shift+R) or clear site cache and reopen — stale app bundles usually cause freezes or blank screens.',
            'If it only happens on one specific screen, tell me which page and the error message so I can narrow it down.',
          ],
      recentAi,
      seed,
    );
  }

  // Messages not sending / ticks / deleted / unread / typing
  if (/(message|msg).*(send|nahi|nhi|fail|stuck|deliver|tick|seen|delete|edit|gayab|missing)/i.test(q) || /(double tick|blue tick|single tick|unread)/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Internet connection check karke ek baar chat refresh karo. Agar clock icon ya single tick par atka hai to offline queue me ho sakta hai.',
            'Agar koi specific error dikha raha hai (jaise permission denied ya timeout), error likh do ya "complaint: ..." bol kar report kar do.',
          ]
        : [
            'Check your connection and refresh the chat — a clock icon usually means the message is waiting in the offline queue.',
            'If you see an error like permission denied or timeout, share it here or say "complaint: ..." to report it.',
          ],
      recentAi,
      seed,
    );
  }

  // Audio / mic / echo / no sound on call
  if (/(mic|microphone|echo|sound|voice|awaj|awaaz|sunai|hear|speaker|mute)/i.test(q) && !/(voice message)/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Browser ke lock icon me Microphone Allow check karo, aur bluetooth/earphone connected ho to call ke Audio toggle se Speaker/Earpiece switch karke dekho.',
            'Agar sirf ek side ko awaaz nahi aa rahi to dono users ek baar Mute/Unmute toggle karke Retry try karein.',
          ]
        : [
            'Check that Microphone is set to Allow in the browser lock icon, and try switching Speaker/Earpiece/Bluetooth inside call controls.',
            'If only one side has no audio, have both users toggle Mute/Unmute or tap Retry.',
          ],
      recentAi,
      seed,
    );
  }

  // Video call tap-to-swap
  if (/(swap|chota|bada|pip|enlarge|fullscreen|full screen)/i.test(q) && /(video|call|cam)/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Video call me chhote wale video par tap karo, wo bada ho jayega. Dobara tap karoge to wapas swap — aur ye sirf tumhare phone par change hota hai.',
            'PiP tile par ek tap se apna aur samne wale ka video switch hota hai; dusre user ki screen par koi asar nahi padta.',
          ]
        : [
            "On a video call, tap the small PiP video to swap who's big. It only changes your own screen, not theirs.",
            'One tap on the small video tile switches full view locally on your device.',
          ],
      recentAi,
      seed,
    );
  }

  // Screen sharing
  if (/(screen\s*share|share\s*screen|shaer\s*sreen|present)/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Video call me Share button se screen share hota hai. Phone browser (Android Chrome / iOS Safari) isko block karte hain, laptop par Chrome/Edge se chalega.',
            'Agar laptop par Share kaam na kare to Fit/Fill toggle check karo aur OS Settings me browser ki Screen Recording permission ON rakho.',
          ]
        : [
            'Tap Share during a video call. Android Chrome and iOS Safari block website screen capture, so use Chrome/Edge/Safari on desktop.',
            'If screen sharing looks cut off or blank on desktop, check Fit/Fill mode and OS Screen Recording permission.',
          ],
      recentAi,
      seed,
    );
  }

  // Calls / Video calls / Connection failed
  if (/(call|webrtc|turn|connection failed|voice call|video call|ring|bluetooth|conference)/i.test(q)) {
    if (/(fail|connect|nahi|nhi|error|issue|problem|not working|drop)/i.test(q)) {
      return pickFresh(
        hi
          ? [
              'Wi-Fi/data switch karke Retry dabao aur Camera/Mic permission Allow check kar lo. Jio/Airtel mobile data par kabhi TURN relay chahiye hota hai.',
              'Agar call sirf mobile data par fail ho rahi hai (Wi-Fi par chal rahi hai), to Admin ko Vercel par TURN credentials add karne honge.',
            ]
          : [
              'Switch Wi-Fi/mobile data, tap Retry, and confirm Camera/Mic permissions are Allowed. Strict mobile networks need TURN relay.',
              'If calls work on Wi-Fi but fail on mobile data, Admin needs to configure TURN server credentials.',
            ],
        recentAi,
        seed,
      );
    }
    return pickFresh(
      hi
        ? [
            'Kisi bhi chat ya profile ke top par voice/video call icon dabakar call kar sakte ho. Video call me PiP tap karke view swap bhi hota hai.',
            'Group call ke liye conference/call icon se participants add kar sakte ho — beauty/AR filters bhi call controls me milte hain.',
          ]
        : [
            'Tap the voice or video call icon at the top of any chat or profile. Tap the small PiP tile during video calls to swap views.',
            'You can also add participants for group calls and use beauty/AR filters right inside call controls.',
          ],
      recentAi,
      seed,
    );
  }

  // Group invite links specifically
  if (/(invite|join link)/i.test(q)) {
    return hi
      ? 'Group kholkar Invite dabao — wahan se link copy, share ya seedha chat me bhej sakte ho. Admin purana link Reset bhi kar sakta hai.'
      : 'Open the group and tap Invite to copy, share, or send the link straight in chat. Admins can also reset the link anytime.';
  }

  // Group / Community / Channel
  if (/(group|community|communities|channel)/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Group me Members → Add Member par jao aur kisi ka bhi @username search karke add karo, ya Invite link share kar do.',
            'Group ke settings/header me Admins Only mode, Live Room, aur invite link Reset option bhi milte hain.',
          ]
        : [
            'Open the group, go to Members → Add Member to search any @username, or tap Invite to share a join link.',
            'Inside group settings, admins can toggle Admins Only mode, start a Live Room, or reset the invite link.',
          ],
      recentAi,
      seed,
    );
  }

  // Profile / username / bio / contacts / input text
  if (/(username|display name|bio|profile|avatar|dp|contact|sync)/i.test(q)) {
    return pickFresh(
      hi
        ? [
            'Apni profile Settings ya Profile page se edit kar sakte ho — ya mujhe seedha bol do jaise "mera naam Rahul rakh do" ya "mera bio ... likh do".',
            'Contacts match nahi ho rahe to phone browser me Contact Permission Allow check karo aur Find Contacts me Sync chalao.',
          ]
        : [
            'Edit your profile in Settings or Profile — or just ask me here, like "change my name to Rahul" or "set my bio to ...".',
            'If contacts are not matching, verify Contact Permissions and run Sync inside Find Contacts.',
          ],
      recentAi,
      seed,
    );
  }

  // Links opening
  if (/(link|url)/i.test(q) && !/(linked device|laptop|webhaxchat)/i.test(q)) {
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

  // Photo / Gallery / Camera / File size
  if (/(photo|gallery|camera|image|pic|file|document|pdf|voice message|location|attach|size|mb|large)/i.test(q)) {
    if (/(fail|big|large|size|nahi|nhi|error|black)/i.test(q)) {
      return hi
        ? 'File upload fail ho rahi hai to size check karo (videos max 50 MB). Camera black dikhe to browser lock icon se Camera Allow karke reload karo.'
        : 'If an upload fails, check the file size limit (up to 50 MB for videos). If camera is black, allow Camera access and reload.';
    }
    return hi
      ? 'Gallery icon se seedha photos khulti hain aur Camera icon se turant photo click kar sakte ho. Baaki files/docs/location paperclip icon me milenge.'
      : 'The Gallery icon opens your photos directly and Camera takes a photo right away. Audio, docs, voice messages, and location are under the paperclip icon.';
  }

  // Updates / Stories / Video upload & playback
  if (/(story|stories|update|status|video upload|upload|playback|could not be played|codec|hevc|mention)/i.test(q)) {
    if (/(play|codec|hevc|error|nahi|nhi|fail)/i.test(q)) {
      return pickFresh(
        hi
          ? [
              'Video play na ho to app apne aap signed URL se retry karta hai. Phone ke HEVC videos desktop Chrome me nahi chalte — Open video tap karo ya H.264 MP4 upload karo.',
              'Agar Open video me bhi na chale to file corrupt ya bucket private ho sakti hai — "complaint: video playback error" likh do, Admin check kar dega.',
            ]
          : [
              'The app auto-retries with a signed URL if a video fails. HEVC clips may not decode in desktop Chrome — tap Open video or upload an H.264 MP4.',
              'If Open video also fails, type "complaint: video playback error" so Admin can inspect storage access.',
            ],
        recentAi,
        seed,
      );
    }
    return hi
      ? 'New Update se photo, video ya text lagao — 24 ghante me auto-expire hota hai. Video background me upload hota hai aur progress Your updates me dikhega.'
      : 'Tap New Update to post a photo, video, or text (expires in 24h). Videos upload in the background with a progress card under Your updates.';
  }

  // Wallpaper / theme / dark mode
  if (/(wallpaper|background|theme|dark|light)/i.test(q)) {
    return hi
      ? 'Sabhi chats ka wallpaper aur Dark/Light theme Settings se badal sakte ho. Sirf ek chat ka wallpaper us chat ke menu/profile me milta hai.'
      : "Change global wallpaper and Dark/Light theme in Settings, or customize one chat's wallpaper from its menu/profile.";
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
      ? 'Verify karne ke liye email link ya 6-digit OTP use karo (password ya OTP kisi ko mat batana). Mail na aaye to Spam folder check karo ya batao.'
      : 'Use the email link or 6-digit OTP to verify (never share your password or OTP). Check Spam too if it is delayed.';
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
      ? 'Block/report chat menu se hota hai. Complaint darj karni ho to yahin likh do "complaint: ...", main reference ID ke saath register kar dunga.'
      : 'Block or report from any chat menu. To file a complaint directly here, just type "complaint: ..." and I will create a tracking ID.';
  }

  // Thoughtful, non-repetitive catch-all that actually reflects what the user asked!
  const keywords = extractMeaningfulKeywords(msg);
  if (keywords) {
    return pickFresh(
      hi
        ? [
            `"${keywords}" ke bare me thoda aur batao — kis screen par ye ho raha hai aur phone par ho ya laptop par?`,
            `Samajh gaya "${keywords}" se related dikkat hai. Exact kya error ya issue dikh raha hai? Main solve karne ki koshish karunga, nahi to complaint darj kar dunga.`,
            `Achha, "${keywords}" wale part ke liye ek line me detail bata do — jaise kya click karne par kya hua?`,
          ]
        : [
            `Could you tell me a bit more about "${keywords}" — which screen does it happen on, and are you on phone or laptop?`,
            `Got it, it's about "${keywords}". What exact behavior or error do you see? I can guide you or log a complaint for Admin.`,
            `To give the right fix for "${keywords}", share one quick detail: what happened right before this issue?`,
          ],
      recentAi,
      seed,
    );
  }

  return pickFresh(
    hi
      ? [
          'Haan batao, thoda detail me likho kya problem aa rahi hai — main step-by-step solve karunga.',
          'Main sun raha hoon! App ke kis feature me dikkat hai, batao.',
          'Koi issue hai ya kuch update karwana hai? Seedha batao, main yahin hoon.',
        ]
      : [
          'Tell me a little more about what is happening and I will help fix it step by step.',
          'I am listening — which feature or screen is giving you trouble?',
          'Need help with an issue or a quick account change? Just let me know.',
        ],
    recentAi,
    seed,
  );
}
