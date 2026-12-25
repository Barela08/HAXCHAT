import {
  checkRateLimitOrReject,
  extractClientIp,
  isCallerAdmin,
  sendJson,
  SlidingWindowLimiter,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';
import { resolveGeminiConfig, SUPPORT_AI_NAME } from './_knowledge.js';

const aiStatusLimiter = new SlidingWindowLimiter(45, 60_000);

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, aiStatusLimiter, `ai-status:${decoded.uid}:${ip}`, 'Too many AI status checks')) {
    return;
  }

  const cfg = resolveGeminiConfig();
  const admin = isCallerAdmin(decoded);

  if (admin) {
    sendJson(res, 200, {
      assistantName: SUPPORT_AI_NAME,
      fallbackEnabled: true,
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
    configured: cfg.configured && !cfg.modelWarning,
    model: cfg.configured ? cfg.model : 'charlie-knowledge',
  });
}
