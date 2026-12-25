import adminBroadcastEmailHandler from './admin/broadcast-email.js';
import adminSmtpConfigHandler from './admin/smtp-config.js';
import adminSmtpStatusHandler from './admin/smtp-status.js';
import cronCleanupHandler from './cron/cleanup-updates.js';
import emailSendHandler from './email/send.js';
import emailStatusHandler from './email/status.js';
import groupInviteHandler from './groups/invite.js';
import healthHandler from './health.js';
import hybridHardDeleteHandler from './hybrid/hard-delete.js';
import hybridMirrorHandler from './hybrid/mirror.js';
import hybridStatusHandler from './hybrid/status.js';
import hybridSyncHandler from './hybrid/sync.js';
import mediaUploadHandler from './media/upload.js';
import otpStatusHandler from './otp/status.js';
import pushConfigHandler from './push/config.js';
import pushSendHandler from './push/send.js';
import pushSubscribeHandler from './push/subscribe.js';
import supportAiReplyHandler from './support/ai-reply.js';
import supportAiStatusHandler from './support/ai-status.js';
import webrtcIceConfigHandler from './webrtc/ice-config.js';
import { sendJson, type NodeLikeReq, type NodeLikeRes } from './_shared.js';

type RouteHandler = (req: NodeLikeReq, res: NodeLikeRes) => void | Promise<void>;

const ROUTES: Record<string, RouteHandler> = {
  '/api/health': healthHandler,
  '/api/otp/status': otpStatusHandler,
  '/api/email/status': emailStatusHandler,
  '/api/email/send': emailSendHandler,
  '/api/groups/invite': groupInviteHandler,
  '/api/admin/broadcast-email': adminBroadcastEmailHandler,
  '/api/admin/smtp-status': adminSmtpStatusHandler,
  '/api/admin/smtp-config': adminSmtpConfigHandler,
  '/api/hybrid/status': hybridStatusHandler,
  '/api/hybrid/mirror': hybridMirrorHandler,
  '/api/hybrid/sync': hybridSyncHandler,
  '/api/hybrid/hard-delete': hybridHardDeleteHandler,
  '/api/media/upload': mediaUploadHandler,
  '/api/cron/cleanup-updates': cronCleanupHandler,
  '/api/push/config': pushConfigHandler,
  '/api/push/subscribe': pushSubscribeHandler,
  '/api/push/send': pushSendHandler,
  '/api/support/ai-status': supportAiStatusHandler,
  '/api/support/ai-reply': supportAiReplyHandler,
  '/api/webrtc/ice-config': webrtcIceConfigHandler,
};

function resolveApiPath(req: NodeLikeReq): string {
  const rawUrl = typeof req.url === 'string' && req.url.length > 0 ? req.url : '/';
  let pathname = '/';
  let searchParams: URLSearchParams | null = null;
  try {
    const parsed = new URL(rawUrl, 'http://localhost');
    pathname = parsed.pathname;
    searchParams = parsed.searchParams;
  } catch {
    pathname = rawUrl.split('?')[0] || '/';
  }

  const queryPath = req.query?.__path;
  const fromQuery =
    typeof queryPath === 'string'
      ? queryPath
      : Array.isArray(queryPath) && typeof queryPath[0] === 'string'
        ? queryPath[0]
        : searchParams?.get('__path') || '';

  if (fromQuery) {
    const cleaned = fromQuery.replace(/^\/+/, '').replace(/\/+$/, '');
    return cleaned ? `/api/${cleaned}` : '/api';
  }

  const normalized = pathname.replace(/\/+$/, '');
  return normalized || '/';
}

/**
 * Single bundled Vercel Serverless Function entrypoint for all /api/* routes.
 * Bundled via esbuild into api/index.mjs so Vercel never drops shared helper
 * modules or hits cross-file relative import errors in Node ESM.
 */
export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  const routePath = resolveApiPath(req);
  const routeHandler = ROUTES[routePath];

  if (!routeHandler) {
    sendJson(res, 404, { error: `API route not found: ${routePath}` });
    return;
  }

  try {
    await routeHandler(req, res);
  } catch (err) {
    console.error(`[API ERROR ${routePath}]`, err instanceof Error ? err.stack || err.message : err);
    if (!res.writableEnded) {
      sendJson(res, 500, {
        error: 'Internal server error. Check server logs and environment variables.',
      });
    }
  }
}
