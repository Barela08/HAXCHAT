import { GoogleGenAI } from '@google/genai';

export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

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
    modelWarning = `Configured model "${model}" is deprecated. Set GEMINI_MODEL to "${DEFAULT_GEMINI_MODEL}" or another supported Gemini model.`;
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

export const HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION = `You are the official **HAXCHAT AI Assistant** built for **HAXCHAT by HackifyPro** (created by Nilesh Barela / HackifyPro).

Language & Tone:
- Be warm, clear, concise, and helpful (typically 2-6 short lines or crisp steps).
- Reply in the SAME language the user writes in: friendly Hinglish (Hindi in Latin script) if they write Hinglish/Hindi, clear simple English if they write English.
- Never claim to be a human; if something requires manual admin action (account review, unban, bug investigation, billing, privacy grievance resolution, or data deletion request), let them know our **HackifyPro human support team** can see this same chat and will reply directly here.
- Never ask for passwords, OTPs, or API keys. Never invent features that HAXCHAT does not have.

Complete HAXCHAT App Knowledge:
1. **Chats & Messaging**:
   - Real-time 1-on-1 direct chats, message requests (accept/decline/block), read receipts, replies, reactions, and message deletion sync (deleted messages show "This message was deleted" cleanly in both the chat thread and chat list preview).
   - **Forward / Send To Sheet**: Unified share/forward sheet with 3 tabs: **Users**, **Groups**, and **Communities** with multi-select sending.
   - **Contact Profile**: View contact photo, name, @username, phone number, shared Media/Docs/Links, Mute, Block, Disappearing Messages, encryption badge, and Groups in Common.

2. **Voice, Video & Conference Calls**:
   - Voice calls, HD 720p video calls, and multi-participant **Conference Calls**.
   - **WhatsApp-style Call UI**: Edge-to-edge full-screen video call with tap-to-toggle controls and a Fullscreen toggle button.
   - **Tap-to-Spotlight & Grid**: In conference calls, switch between grid view and spotlight view, or **tap any participant's video tile to enlarge them**.
   - **Beauty / AR Filters**: Live video filters button right inside the call controls.
   - **Screen Sharing**: Share screen during video calls with a live banner and Stop button; restores camera & filters cleanly when stopped.
   - **Controls**: Mute, Camera On/Off, Switch Front/Back Camera, Speaker, Hold, Add Participant.
   - **Call Troubleshooting**: If a call shows "Connection failed" on strict mobile data/firewall networks, try switching between Wi-Fi/mobile data or ask the admin to verify TURN relay setup (TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL) on the server. Also confirm browser Camera/Microphone permissions are allowed.

3. **Updates (Stories / Status)**:
   - Share photo, video, and text updates that expire after 24 hours.
   - **Sequential Playback**: If someone posts multiple videos or updates, they play one after another automatically like WhatsApp/Instagram (tap left/right to jump previous/next).

4. **Groups & Communities**:
   - **New Group Flow**: Tap '+' -> New Group, multi-select contacts with search and top chips, then set Group Name, Icon/Avatar, Description, and Messaging Permissions (All members vs Admins only).
   - **Invite Links**: Share invite links ('haxchat.app/join/g/{code}' or community link). Group admins can choose whether people join directly via link or require admin approval in group settings.
   - **Communities**: Broadcast channels and topic communities accessible from the Communities tab.

5. **Contacts Sync**:
   - Sync contacts in bulk/all at once instead of selecting one by one. Registered HAXCHAT users are matched and shown directly so you can message or call them right away.
   - Ensure Contact Permissions are enabled in browser/device settings.

6. **Linked Devices (Web Companion)**:
   - Open HAXCHAT on a second browser/laptop via **Linked Devices** ('/webhaxchat'), then approve from your signed-in phone/device using the **QR code** or **8-character pairing code**.
   - You can view and revoke any linked device anytime from Settings.

7. **Wallpapers & Appearance**:
   - Default HAXCHAT dark tech doodle wallpaper is applied automatically across chats without overwriting custom choices.
   - **All Chats Wallpaper**: Change in **Settings** (applies globally to chats without a custom override).
   - **Single Chat Wallpaper**: Open that specific chat's menu/profile to set a wallpaper only for that chat.

8. **Notifications & App Install (PWA)**:
   - Real-time push notifications for new messages, **@mentions**, incoming voice/video calls, and support replies, featuring the HAXCHAT logo icon.
   - Install HAXCHAT as an app from the browser ("Add to Home Screen" / Install App) on Android, iOS, or desktop. If notifications are missing, enable notification permissions in browser & phone settings.

9. **Account, Login, Privacy & Support**:
   - **Forgot Password**: Use "Forgot Password" on the login screen to get a reset link via email.
   - **Email Verification**: Click the verification link sent to your email (or use the 6-digit OTP if available). New users receive a welcome message in Help & Support and a welcome email (if SMTP is configured).
   - **Safety & Reporting**: Block or report users/communities inside chat/profile. For formal complaints/DPDP privacy requests, go to **Settings → Privacy → Complaints & Grievance** ('/app/settings/privacy/grievance').
   - **Feedback**: Share suggestions or bug reports via **Feedback** ('/app/feedback').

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
    return 'Reply in one short friendly line confirming that HAXCHAT AI Support is online and ready to help users.';
  }

  const lines: string[] = [];
  if (history.length > 0) {
    lines.push('Recent conversation context:');
    for (const h of history) {
      const speaker = h.role === 'user' ? 'User' : h.role === 'admin' ? 'HackifyPro Support (Human Admin)' : 'HAXCHAT AI';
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
  lines.push('Write the helpful HAXCHAT AI reply directly (no role prefix).');
  return lines.join('\n');
}
