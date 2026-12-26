import { resolveBrandConfig } from '../_secretStore.js';
import {
  buildEmailPayload,
  deliverEmailViaSmtp,
  getFirebaseAdminAuth,
  isCallerAdmin,
  isValidEmailAddress,
  readJsonBody,
  resolveSmtpConfig,
  sendJson,
  verifyBearerToken,
  type NodeLikeReq,
  type NodeLikeRes,
} from '../_shared.js';
import { getSupabaseAdminClient } from '../_supabaseAdmin.js';

interface BroadcastRecipient {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
}

async function loadAllUserEmails(): Promise<{
  recipients: BroadcastRecipient[];
  source: 'supabase' | 'firebase-auth' | 'none';
  error?: string;
}> {
  const map = new Map<string, BroadcastRecipient>();

  // 1. Primary: Supabase user_private_info joined with users (requires zero IAM permissions)
  const supabase = getSupabaseAdminClient();
  if (supabase) {
    try {
      const [{ data: privateRows, error: pErr }, { data: userRows }] = await Promise.all([
        supabase.from('user_private_info').select('uid, email').limit(1000),
        supabase.from('users').select('id, display_name, username').limit(1000),
      ]);

      if (!pErr && Array.isArray(privateRows)) {
        const userMeta = new Map<string, { displayName: string; username?: string }>();
        for (const u of userRows || []) {
          if (u.id) {
            userMeta.set(String(u.id), {
              displayName: typeof u.display_name === 'string' && u.display_name.trim() ? u.display_name.trim() : 'there',
              username: typeof u.username === 'string' ? u.username.trim() : undefined,
            });
          }
        }
        for (const row of privateRows) {
          const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';
          if (!isValidEmailAddress(email) || map.has(email)) continue;
          const meta = userMeta.get(String(row.uid));
          map.set(email, {
            uid: String(row.uid || email),
            email,
            displayName: meta?.displayName || 'there',
            username: meta?.username,
          });
        }
      }
      if (map.size > 0) {
        return { recipients: Array.from(map.values()), source: 'supabase' };
      }
    } catch {
      // Fallback to Firebase Auth below
    }
  }

  // 2. Fallback: Firebase Admin Auth listUsers() (works when IAM/ADC credentials are present)
  try {
    const auth = getFirebaseAdminAuth();
    let nextPageToken: string | undefined;
    do {
      const page = await auth.listUsers(1000, nextPageToken);
      for (const u of page.users) {
        const email = (u.email || '').trim().toLowerCase();
        if (!isValidEmailAddress(email) || map.has(email)) continue;
        map.set(email, {
          uid: u.uid,
          email,
          displayName: (u.displayName || '').trim() || 'there',
        });
      }
      nextPageToken = page.pageToken;
    } while (nextPageToken && map.size < 2000);

    if (map.size > 0) {
      return { recipients: Array.from(map.values()), source: 'firebase-auth' };
    }
  } catch (err) {
    return {
      recipients: [],
      source: 'none',
      error:
        'Sync user_private_info to Supabase first (run supabase/schema.sql and click Sync All in Database & Sync) so all user emails can be loaded.',
    };
  }

  return { recipients: [], source: 'none' };
}

export default async function handler(req: NodeLikeReq, res: NodeLikeRes) {
  res.setHeader('Cache-Control', 'no-store');
  const decoded = await verifyBearerToken(req);
  if (!decoded) {
    sendJson(res, 401, { error: 'Authentication required.' });
    return;
  }
  if (!isCallerAdmin(decoded)) {
    sendJson(res, 403, { error: 'Administrator privileges required.' });
    return;
  }

  if (req.method === 'GET') {
    const loaded = await loadAllUserEmails();
    sendJson(res, 200, {
      count: loaded.recipients.length,
      source: loaded.source,
      recipients: loaded.recipients,
      error: loaded.error || null,
    });
    return;
  }

  if (req.method !== 'POST') {
    sendJson(res, 405, { error: 'Method not allowed.' });
    return;
  }

  let body: Record<string, unknown>;
  try {
    body = await readJsonBody(req, 8 * 1024 * 1024);
  } catch {
    sendJson(res, 413, { error: 'Payload too large (max ~8 MB including media attachment).' });
    return;
  }

  const rawMediaType = typeof body.mediaType === 'string' ? body.mediaType : '';
  const mediaType = rawMediaType === 'image' || rawMediaType === 'video' ? rawMediaType : null;
  const mediaUrl =
    typeof body.mediaUrl === 'string' && /^https:\/\//i.test(body.mediaUrl.trim())
      ? body.mediaUrl.trim()
      : undefined;
  const mediaName =
    typeof body.mediaName === 'string' && body.mediaName.trim()
      ? body.mediaName.trim().slice(0, 120)
      : mediaType === 'video'
        ? 'video.mp4'
        : 'photo.jpg';
  const mediaDataUrl =
    typeof body.mediaDataUrl === 'string' && /^data:(image|video)\/[a-zA-Z0-9.+-]+;base64,/.test(body.mediaDataUrl)
      ? body.mediaDataUrl
      : undefined;

  const subject = typeof body.subject === 'string' ? body.subject.trim().slice(0, 180) : '';
  const rawMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 2000) : '';
  const message = rawMessage || (mediaType ? (mediaType === 'video' ? 'Please see the attached video below.' : 'Please see the image below.') : '');
  if (!subject || !message) {
    sendJson(res, 400, { error: 'Subject and message (or photo/video) are required.' });
    return;
  }

  const includeAllUsers = body.includeAllUsers !== false;
  const loaded = await loadAllUserEmails();
  const knownByEmail = new Map<string, BroadcastRecipient>();
  for (const r of loaded.recipients) {
    knownByEmail.set(r.email.toLowerCase(), r);
  }

  const targetMap = new Map<string, BroadcastRecipient>();
  if (includeAllUsers) {
    for (const r of loaded.recipients) {
      targetMap.set(r.email.toLowerCase(), r);
    }
  } else if (Array.isArray(body.targetEmails)) {
    for (const raw of body.targetEmails) {
      if (typeof raw !== 'string') continue;
      const email = raw.trim().toLowerCase();
      if (!isValidEmailAddress(email) || targetMap.has(email)) continue;
      targetMap.set(email, knownByEmail.get(email) || { uid: email, email, displayName: 'there' });
    }
  }

  if (Array.isArray(body.extraEmails)) {
    for (const raw of body.extraEmails) {
      if (typeof raw !== 'string') continue;
      const email = raw.trim().toLowerCase();
      if (!isValidEmailAddress(email) || targetMap.has(email)) continue;
      targetMap.set(email, knownByEmail.get(email) || { uid: email, email, displayName: 'there' });
    }
  }

  const targets = Array.from(targetMap.values());
  if (targets.length === 0) {
    sendJson(res, 400, {
      error:
        loaded.error ||
        'No recipients selected. Select at least one user, choose All Users, or add email addresses manually.',
    });
    return;
  }

  // Build optional attachment + HTML media embed
  const emailAttachments: Array<{
    filename: string;
    content: Buffer;
    contentType?: string;
    cid?: string;
  }> = [];
  let mediaEmbed:
    | { type: 'image' | 'video'; url?: string; name?: string; inlineCid?: string }
    | undefined;

  if (mediaType) {
    if (mediaDataUrl) {
      const match = mediaDataUrl.match(/^data:([^;]+);base64,(.+)$/);
      if (match) {
        const mime = match[1];
        const buf = Buffer.from(match[2], 'base64');
        if (buf.length > 0 && buf.length <= 5 * 1024 * 1024) {
          const cid = mediaType === 'image' ? 'haxchat-broadcast-image' : undefined;
          emailAttachments.push({
            filename: mediaName,
            content: buf,
            contentType: mime,
            ...(cid ? { cid } : {}),
          });
          mediaEmbed = {
            type: mediaType,
            name: mediaName,
            ...(cid ? { inlineCid: cid } : {}),
            ...(mediaUrl ? { url: mediaUrl } : {}),
          };
        }
      }
    } else if (mediaUrl) {
      mediaEmbed = {
        type: mediaType,
        url: mediaUrl,
        name: mediaName,
      };
    }
  }

  const [brand, smtp] = await Promise.all([resolveBrandConfig(), resolveSmtpConfig()]);
  if (!smtp.configured) {
    sendJson(res, 400, {
      error: `SMTP is not configured (missing: ${smtp.missing.join(', ')}).`,
    });
    return;
  }

  let sent = 0;
  let failed = 0;
  const results: Array<{ email: string; sent: boolean; error?: string }> = [];

  const BATCH_SIZE = 5;
  const personalizeEmailText = (
    template: string,
    recipient: BroadcastRecipient,
    maxLength: number,
  ): string => {
    const rawDisplay = (recipient.displayName || '').trim();
    const rawUsername = (recipient.username || '').trim().replace(/^@+/, '');
    const hasRealDisplay =
      rawDisplay.length > 0 &&
      rawDisplay.toLowerCase() !== 'there' &&
      rawDisplay.toLowerCase() !== 'haxchat user';
    const name = hasRealDisplay ? rawDisplay : rawUsername || 'there';
    const firstName = name.split(/\s+/)[0] || name;
    const handle = rawUsername ? `@${rawUsername}` : name;
    return template
      .replace(/\{\{?\s*first_?name\s*\}?\}/gi, firstName)
      .replace(/\{\{?\s*username\s*\}?\}/gi, handle)
      .replace(/\{\{?\s*name\s*\}?\}/gi, name)
      .trim()
      .slice(0, maxLength);
  };

  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const batch = targets.slice(i, i + BATCH_SIZE);
    await Promise.all(
      batch.map(async (recipient) => {
        const rawDisplay = (recipient.displayName || '').trim();
        const rawUsername = (recipient.username || '').trim().replace(/^@+/, '');
        const resolvedName =
          rawDisplay && rawDisplay.toLowerCase() !== 'there'
            ? rawDisplay
            : rawUsername || 'there';
        const personalizedSubject = personalizeEmailText(subject, recipient, 180) || subject;
        const personalizedMessage = personalizeEmailText(message, recipient, 2000) || message;

        const built = buildEmailPayload({
          category: 'admin_custom',
          recipientName: resolvedName,
          customSubject: personalizedSubject,
          messageBody: personalizedMessage,
          referenceId: '',
          statusLabel: '',
          brand,
          media: mediaEmbed,
        });
        const delivery = await deliverEmailViaSmtp({
          smtp,
          toEmail: recipient.email,
          subject: built.subject,
          text: built.text,
          html: built.html,
          bodyPreview: built.bodyPreview,
          attachments: emailAttachments,
        });
        if (delivery.sent) {
          sent += 1;
          results.push({ email: recipient.email, sent: true });
        } else {
          failed += 1;
          results.push({ email: recipient.email, sent: false, error: delivery.errorMessage });
        }
      }),
    );
  }

  sendJson(res, 200, {
    ok: failed < targets.length,
    source: loaded.source,
    total: targets.length,
    sent,
    failed,
    results,
  });
}
