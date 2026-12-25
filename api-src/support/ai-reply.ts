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
  HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION,
  resolveGeminiConfig,
  sanitizeHistory,
} from './_knowledge.js';

const aiReplyUserLimiter = new SlidingWindowLimiter(20, 15 * 60_000);
const aiReplyAdminLimiter = new SlidingWindowLimiter(50, 15 * 60_000);
const aiReplyIpLimiter = new SlidingWindowLimiter(40, 15 * 60_000);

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
      message: 'Configured GEMINI_API_KEY was rejected by Google AI. Verify the key in Settings > Secrets / server env.',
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
  const history = sanitizeHistory(body.history);

  if (mode === 'user_auto' && !message) {
    sendJson(res, 400, { error: 'Message text is required.' });
    return;
  }
  if (mode === 'admin_draft' && !message && history.length === 0) {
    sendJson(res, 400, { error: 'Select a conversation with messages to draft a reply.' });
    return;
  }

  const cfg = resolveGeminiConfig();
  if (!cfg.configured) {
    sendJson(res, 503, {
      code: 'not_configured',
      error: 'GEMINI_API_KEY is not configured on the server yet. Add it in Settings > Secrets or server environment variables.',
    });
    return;
  }
  if (cfg.modelWarning) {
    sendJson(res, 400, {
      code: 'invalid_model',
      error: cfg.modelWarning,
    });
    return;
  }

  const prompt = buildConversationPrompt(mode, message, history);
  const startedAt = Date.now();

  try {
    const ai = createGeminiClient(cfg.apiKey);
    const interaction = await ai.interactions.create({
      model: cfg.model,
      system_instruction: HAXCHAT_SUPPORT_SYSTEM_INSTRUCTION,
      input: prompt,
      store: false,
    });

    const rawText = typeof interaction.output_text === 'string' ? interaction.output_text : '';
    const reply = rawText.trim().slice(0, 2000);
    if (!reply) {
      sendJson(res, 502, {
        code: 'empty_response',
        error: 'Gemini returned an empty response. Please try again.',
      });
      return;
    }

    sendJson(res, 200, {
      reply,
      model: cfg.model,
      mode,
      durationMs: Date.now() - startedAt,
    });
  } catch (err) {
    console.error(
      '[SUPPORT AI ERROR]',
      cfg.model,
      err instanceof Error ? err.message.slice(0, 240) : String(err).slice(0, 240),
    );
    const mapped = extractErrorStatusAndMessage(err);
    sendJson(res, mapped.status, {
      code: mapped.code,
      error: mapped.message,
      model: cfg.model,
    });
  }
}
