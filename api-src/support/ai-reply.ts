import {
  checkRateLimitOrReject,
  extractClientIp,
  isCallerAdmin,
  readJsonBody,
  sendJson,
  SlidingWindowLimiter,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';
import {
  buildConversationPrompt,
  createGeminiClient,
  FALLBACK_GEMINI_MODEL,
  generateCharlieFallbackReply,
  HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION,
  resolveGeminiConfig,
  sanitizeHistory,
  SUPPORT_AI_NAME,
} from './_knowledge.js';
import { detectCharlieAction, extractActionMarker } from './_actions.js';
import { getSupportAiGlobalSettings } from './_settings.js';

const GEMINI_TIMEOUT_MS = 9500;
const aiReplyUserLimiter = new SlidingWindowLimiter(45, 15 * 60_000);
const aiReplyAdminLimiter = new SlidingWindowLimiter(60, 15 * 60_000);
const aiReplyIpLimiter = new SlidingWindowLimiter(90, 15 * 60_000);

function shouldUseGoogleSearch(message: string): boolean {
  const q = (message || '').toLowerCase();
  if (!q) return false;
  return /(google|search|latest|news|today|weather|price|who is|what is|nilesh|barela|hackifypro|website|github|aaj|kal|release|update news|meaning|translate|wikipedia)/i.test(q);
}

type SupportAiMode = 'user_auto' | 'admin_draft' | 'admin_test';

function extractErrorStatusAndMessage(err: unknown): { status: number; message: string; code: string } {
  const errObj = err && typeof err === 'object' ? (err as { status?: unknown; statusCode?: unknown; message?: unknown }) : null;
  const rawStatus = typeof errObj?.status === 'number'
    ? errObj.status
    : typeof errObj?.statusCode === 'number'
      ? errObj.statusCode
      : 0;
  const rawMsg = err instanceof Error ? err.message : String(err ?? '');
  const lower = rawMsg.toLowerCase();

  if (rawStatus === 429 || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted')) {
    return {
      status: 429,
      code: 'quota_exceeded',
      message: 'Gemini API quota or rate limit reached. Please try again shortly.',
    };
  }
  if (rawStatus === 401 || rawStatus === 403 || lower.includes('api key not valid') || lower.includes('permission_denied') || lower.includes('invalid api key')) {
    return {
      status: 403,
      code: 'invalid_key',
      message: 'Configured GEMINI_API_KEY was rejected by Google AI. Verify the key in server environment variables.',
    };
  }
  if (rawStatus === 404 || lower.includes('not found') || lower.includes('is not found for api version')) {
    return {
      status: 404,
      code: 'model_not_found',
      message: 'Configured Gemini model was not found. Check GEMINI_MODEL (default: gemini-helium).',
    };
  }
  if (rawStatus === 400 || lower.includes('invalid_argument')) {
    return {
      status: 400,
      code: 'invalid_request',
      message: 'Gemini rejected the request. Check GEMINI_MODEL compatibility and try again.',
    };
  }
  return {
    status: 502,
    code: 'upstream_error',
    message: 'Could not reach Gemini AI right now. Please try again in a moment.',
  };
}

async function callGeminiInteraction(
  apiKey: string,
  model: string,
  prompt: string,
  useGoogleSearch = true,
): Promise<string> {
  const ai = createGeminiClient(apiKey);
  const runCall = async (withSearch: boolean) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model,
          system_instruction: HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION,
          input: prompt,
          store: false,
          ...(withSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
        }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Gemini request timed out')), GEMINI_TIMEOUT_MS);
        }),
      ]);
      const raw = (typeof interaction.output_text === 'string' ? interaction.output_text : '').trim();
      return raw
        .replace(/\*\*([^*\n]+)\*\*/g, '$1')
        .replace(/`([^`\n]+)`/g, '$1')
        .slice(0, 2000);
    } finally {
      if (timer) clearTimeout(timer);
    }
  };

  if (!useGoogleSearch) return runCall(false);
  try {
    return await runCall(true);
  } catch (err) {
    const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
    // Only fall back when the tool itself isn't supported; let auth/quota/model errors bubble normally
    if (msg.includes('tool') || msg.includes('google_search') || msg.includes('unsupported') || msg.includes('invalid_argument')) {
      return runCall(false);
    }
    throw err;
  }
}

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const admin = isCallerAdmin(decoded);
  const ip = extractClientIp(req);

  if (!checkRateLimitOrReject(res, aiReplyIpLimiter, `ai-reply-ip:${ip}`, 'Too many AI requests from this network')) {
    return;
  }
  if (
    !checkRateLimitOrReject(
      res,
      admin ? aiReplyAdminLimiter : aiReplyUserLimiter,
      `ai-reply-uid:${decoded.uid}`,
      'Too many AI support requests',
    )
  ) {
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 32 * 1024);
  } catch {
    sendJson(res, 413, { error: 'Request payload is too large.' });
    return;
  }

  const rawMode = typeof body.mode === 'string' ? body.mode.trim() : 'user_auto';
  const mode: SupportAiMode =
    rawMode === 'admin_draft' || rawMode === 'admin_test' ? rawMode : 'user_auto';

  if ((mode === 'admin_draft' || mode === 'admin_test') && !admin) {
    sendJson(res, 403, { error: 'Administrator access required.' });
    return;
  }

  const message = typeof body.message === 'string' ? body.message.trim().slice(0, 1500) : '';
  const voiceMode = Boolean(body.voiceMode);
  const history = sanitizeHistory(body.history);

  if (mode === 'user_auto' && !message) {
    sendJson(res, 400, { error: 'Message text is required.' });
    return;
  }
  if (mode === 'admin_draft' && !message && history.length === 0) {
    sendJson(res, 400, { error: 'Select a conversation with messages to draft a reply.' });
    return;
  }

  if (mode === 'user_auto') {
    const settings = await getSupportAiGlobalSettings();
    if (!settings.enabled) {
      sendJson(res, 200, {
        reply: null,
        enabled: false,
        code: 'disabled_by_admin',
        assistantName: SUPPORT_AI_NAME,
      });
      return;
    }
  }

  const cfg = resolveGeminiConfig();
  const startedAt = Date.now();

  // Helper: guarantee Charlie always replies to user messages & drafts even if Gemini is unavailable
  const detectContextualAction = (latestMsg: string) => {
    const direct = detectCharlieAction(latestMsg);
    if (direct) return direct;
    // Conversational confirmation: "haan", "yes", "kar do" after Charlie offered to file a complaint
    if (/^(haan+|ha+|han+|yes+|yep|ok\s*kar\s*do|kar\s*do|kardo|please\s*do|bhej\s*do|register\s*kar\s*do)[\s!.,]*$/i.test(latestMsg.trim())) {
      const lastAi = [...history].reverse().find((h) => h.role === 'ai')?.text || '';
      if (/complaint|grievance|shikayat/i.test(lastAi)) {
        const lastProblem = [...history].reverse().find((h) => h.role === 'user' && h.text.trim().length >= 8)?.text || '';
        if (lastProblem) {
          return detectCharlieAction(`complaint: ${lastProblem}`);
        }
      }
    }
    return null;
  };

  const sanitizeForVoice = (raw: string): string => {
    if (!voiceMode) return raw;
    return raw
      .replace(/https?:\/\/\S+/g, '')
      .replace(/[`*_~#>]/g, '')
      .replace(/[•→|]/g, ', ')
      .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.;!?])/g, '$1')
      .trim()
      .slice(0, 420);
  };

  const sendFallbackReply = (reason: string) => {
    const lastUserMsg =
      message ||
      [...history].reverse().find((h) => h.role === 'user')?.text ||
      'Hi';
    const detected = mode === 'user_auto' ? detectContextualAction(lastUserMsg) : null;
    const isHi = /[\u0900-\u097f]|\b(hai|nahi|nhi|kaise|kya|mera|meri|mujhe|bhai|karo|kar|darj|shikayat|gaya|thik|theek|batao|kholo|khol|rakh|hua|haan)\b/i.test(lastUserMsg);
    const rawReply = detected
      ? (isHi ? detected.hinglishReply : detected.englishReply)
      : generateCharlieFallbackReply(lastUserMsg, history);
    const reply = sanitizeForVoice(rawReply) || rawReply;
    sendJson(res, 200, {
      reply,
      ...(detected ? { action: detected.action } : {}),
      enabled: true,
      assistantName: SUPPORT_AI_NAME,
      model: 'charlie-knowledge',
      source: 'charlie_builtin',
      fallbackReason: reason,
      mode,
      durationMs: Date.now() - startedAt,
    });
  };

  if (!cfg.configured || cfg.modelWarning) {
    if (mode !== 'admin_test') {
      sendFallbackReply(cfg.modelWarning ? 'invalid_model' : 'not_configured');
      return;
    }
    sendJson(res, cfg.modelWarning ? 400 : 503, {
      code: cfg.modelWarning ? 'invalid_model' : 'not_configured',
      assistantName: SUPPORT_AI_NAME,
      error:
        cfg.modelWarning ||
        'GEMINI_API_KEY is not configured on the server yet. Charlie is replying using built-in HAXCHAT knowledge until GEMINI_API_KEY is set.',
    });
    return;
  }

  const basePrompt = buildConversationPrompt(mode, message, history);
  const prompt = voiceMode
    ? `${basePrompt}\n\n[VOICE CALL MODE: You are speaking LIVE on a phone call like a warm, friendly, real human support buddy named Charlie. Reply in 1 to 2 natural spoken sentences only. No URLs, no markdown, no bullets, no emojis, no robotic phrasing. Match the caller's language naturally (Hindi/Hinglish or English).]`
    : basePrompt;

  try {
    let usedModel = cfg.model;
    let reply = '';
    const useSearch = mode !== 'admin_test' && shouldUseGoogleSearch(message);
    try {
      reply = await callGeminiInteraction(cfg.apiKey, cfg.model, prompt, useSearch);
    } catch (primaryErr) {
      const mappedPrimary = extractErrorStatusAndMessage(primaryErr);
      if (mappedPrimary.code === 'model_not_found' && cfg.model !== FALLBACK_GEMINI_MODEL) {
        usedModel = FALLBACK_GEMINI_MODEL;
        reply = await callGeminiInteraction(cfg.apiKey, FALLBACK_GEMINI_MODEL, prompt, useSearch);
      } else {
        throw primaryErr;
      }
    }

    if (!reply) {
      if (mode !== 'admin_test') {
        sendFallbackReply('empty_response');
        return;
      }
      sendJson(res, 502, {
        code: 'empty_response',
        assistantName: SUPPORT_AI_NAME,
        error: 'Gemini returned an empty response. Please try again.',
      });
      return;
    }

    const parsed = mode === 'user_auto' ? extractActionMarker(reply) : { cleanText: reply, action: null };
    const finalAction =
      parsed.action || (mode === 'user_auto' ? detectContextualAction(message)?.action ?? null : null);
    const spokenText = sanitizeForVoice(parsed.cleanText || reply) || (parsed.cleanText || reply);

    sendJson(res, 200, {
      reply: spokenText,
      ...(finalAction ? { action: finalAction } : {}),
      assistantName: SUPPORT_AI_NAME,
      model: usedModel,
      source: 'gemini',
      mode,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    const mapped = extractErrorStatusAndMessage(err);
    console.error(
      '[SUPPORT AI CHARLIE ERROR]',
      cfg.model,
      mapped.code,
      err instanceof Error ? err.message.slice(0, 240) : String(err).slice(0, 240),
    );
    if (mode !== 'admin_test') {
      sendFallbackReply(mapped.code);
      return;
    }
    sendJson(res, mapped.status, {
      code: mapped.code,
      assistantName: SUPPORT_AI_NAME,
      error: mapped.message,
      model: cfg.model,
    });
  }
}
