import { sendJson, verifyBearerToken, type NodeLikeReq, type NodeLikeRes } from '../_shared.js';

interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

function cleanEnv(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
    val = val.slice(1, -1).trim();
  }
  return val.replace(/[\r\n]+/g, '');
}

const BASE_STUN_SERVERS: IceServerEntry[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required to fetch ICE server config.' });
    return;
  }

  const iceServers: IceServerEntry[] = [...BASE_STUN_SERVERS];
  let turnConfigured = false;

  // 1. Explicit static TURN credentials (TURN_URLS, TURN_USERNAME, TURN_CREDENTIAL)
  const rawTurnUrls = cleanEnv(process.env.TURN_URLS);
  const turnUsername = cleanEnv(process.env.TURN_USERNAME);
  const turnCredential = cleanEnv(process.env.TURN_CREDENTIAL);
  const parsedUrls = rawTurnUrls
    .split(/[,;\s]+/)
    .map((u) => u.trim())
    .filter((u) => /^turns?:.+/i.test(u));

  if (parsedUrls.length > 0 && turnUsername && turnCredential) {
    iceServers.push({
      urls: parsedUrls.length === 1 ? parsedUrls[0] : parsedUrls,
      username: turnUsername,
      credential: turnCredential,
    });
    turnConfigured = true;
  }

  // 2. Optional dynamic TURN credentials via Metered API (METERED_TURN_DOMAIN + METERED_TURN_API_KEY)
  const meteredDomain = cleanEnv(process.env.METERED_TURN_DOMAIN).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const meteredApiKey = cleanEnv(process.env.METERED_TURN_API_KEY);
  if (!turnConfigured && meteredDomain && meteredApiKey) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);
      try {
        const resp = await fetch(
          `https://${meteredDomain}/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`,
          { signal: controller.signal },
        );
        if (resp.ok) {
          const list = (await resp.json()) as unknown;
          if (Array.isArray(list)) {
            const validTurn = list.filter(
              (item): item is IceServerEntry =>
                Boolean(item) &&
                typeof item === 'object' &&
                'urls' in item &&
                (typeof (item as IceServerEntry).urls === 'string' ||
                  Array.isArray((item as IceServerEntry).urls)),
            );
            if (validTurn.length > 0) {
              iceServers.push(...validTurn);
              turnConfigured = validTurn.some((e) => {
                const u = Array.isArray(e.urls) ? e.urls.join(',') : String(e.urls);
                return /^turns?:/i.test(u) || /,turns?:/i.test(u);
              });
            }
          }
        }
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Gracefully continue with STUN servers if dynamic TURN lookup fails
    }
  }

  sendJson(res, 200, {
    iceServers,
    turnConfigured,
  });
}
