import {
  checkRateLimitOrReject,
  extractClientIp,
  sendJson,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';
import {
  cleanupExpiredUpdates,
  cronCleanupLimiter,
  timingSafeSecretMatch,
} from '../_supabaseAdmin.js';

/**
 * Automated 24-hour expired Updates/Stories cleanup route.
 * Triggered daily by Vercel Cron (vercel.json, Hobby-compatible) OR hourly via Supabase pg_cron + pg_net.
 * Requires CRON_SECRET in Authorization: Bearer <CRON_SECRET> or x-cron-secret header.
 */
export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const ip = extractClientIp(req);
  if (!checkRateLimitOrReject(res, cronCleanupLimiter, `cron-cleanup:${ip}`, 'Too many cleanup calls')) {
    return;
  }

  const expectedSecret = (process.env.CRON_SECRET || '').trim();
  const authHeader = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const bearer = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const xCron = typeof req.headers['x-cron-secret'] === 'string' ? req.headers['x-cron-secret'].trim() : '';
  const provided = bearer || xCron;

  if (!expectedSecret || !timingSafeSecretMatch(provided, expectedSecret)) {
    sendJson(res, 401, { error: 'Unauthorized cron request.' });
    return;
  }

  const summary = await cleanupExpiredUpdates();
  sendJson(res, summary.ok ? 200 : 207, summary);
}
