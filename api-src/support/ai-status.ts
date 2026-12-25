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
import { resolveGeminiConfig, SUPPORT_AI_NAME } from './_knowledge.js';
import { getSupportAiGlobalSettings, setSupportAiGlobalEnabled } from './_settings.js';

const aiStatusLimiter = new SlidingWindowLimiter(60, 60_000);
const aiToggleLimiter = new SlidingWindowLimiter(30, 60_000);

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const ip = extractClientIp(req);
  const admin = isCallerAdmin(decoded);

  if (req.method === 'POST') {
    if (!admin) {
      sendJson(res, 403, { error: 'Administrator access required.' });
      return;
    }
    if (!checkRateLimitOrReject(res, aiToggleLimiter, `ai-toggle:${decoded.uid}:${ip}`, 'Too many AI toggle requests')) {
      return;
    }
    let body: Record<string, unknown>;
    try {
      body = await readJsonBody(req, 4 * 1024);
    } catch {
      sendJson(res, 400, { error: 'Invalid request body.' });
      return;
    }
    if (typeof body.enabled !== 'boolean') {
      sendJson(res, 400, { error: 'Boolean "enabled" field is required.' });
      return;
    }

    const updated = await setSupportAiGlobalEnabled(body.enabled, decoded.uid);
    const cfg = resolveGeminiConfig();
    sendJson(res, 200, {
      assistantName: SUPPORT_AI_NAME,
      fallbackEnabled: true,
      globalEnabled: updated.enabled,
      updatedAt: updated.updatedAt,
      updatedBy: updated.updatedBy,
      persisted: updated.persisted,
      warning: updated.warning ?? null,
      configured: cfg.configured && !cfg.modelWarning,
      keyPresent: cfg.configured,
      envKeyName: cfg.envKeyName,
      model: cfg.model,
      defaultModel: cfg.defaultModel,
      isCustomModel: cfg.isCustomModel,
      source: cfg.source,
      modelWarning: cfg.modelWarning,
    });
    return;
  }

  if (!checkRateLimitOrReject(res, aiStatusLimiter, `ai-status:${decoded.uid}:${ip}`, 'Too many AI status checks')) {
    return;
  }

  const cfg = resolveGeminiConfig();
  const settings = await getSupportAiGlobalSettings();

  if (admin) {
    sendJson(res, 200, {
      assistantName: SUPPORT_AI_NAME,
      fallbackEnabled: true,
      globalEnabled: settings.enabled,
      updatedAt: settings.updatedAt,
      updatedBy: settings.updatedBy,
      persisted: settings.persisted,
      configured: cfg.configured && !cfg.modelWarning,
      keyPresent: cfg.configured,
      envKeyName: cfg.envKeyName,
      model: cfg.model,
      defaultModel: cfg.defaultModel,
      isCustomModel: cfg.isCustomModel,
      source: cfg.source,
      modelWarning: cfg.modelWarning,
    });
    return;
  }

  sendJson(res, 200, {
    assistantName: SUPPORT_AI_NAME,
    fallbackEnabled: true,
    globalEnabled: settings.enabled,
    configured: cfg.configured && !cfg.modelWarning,
    model: cfg.configured ? cfg.model : 'charlie-knowledge',
  });
}
