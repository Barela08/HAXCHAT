import { createClient } from '@supabase/supabase-js';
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
import {
  formatSupabaseStorageError,
  getSupabaseAdminKeyCandidates,
  getSupabaseServerConfig,
  isSupabaseKeyRejectedError,
} from '../_supabaseAdmin.js';

interface BroadcastRecipient {
  uid: string;
  email: string;
  displayName: string;
  username?: string;
}

function isPlaceholderName(name: string | undefined): boolean {
  if (!name) return true;
  const trimmed = name.trim().toLowerCase();
  return !trimmed || trimmed === 'there' || trimmed === 'haxchat user';
}

function upsertRecipient(map: Map<string, BroadcastRecipient>, next: BroadcastRecipient): void {
  const email = (next.email || '').trim().toLowerCase();
  if (!isValidEmailAddress(email)) return;
  const existing = map.get(email);
  if (!existing) {
    map.set(email, {
      uid: (next.uid || email).trim().slice(0, 128),
      email,
      displayName: (next.displayName || '').trim().slice(0, 80) || 'there',
      ...(next.username?.trim() ? { username: next.username.trim().replace(/^@+/, '').slice(0, 40) } : {}),
    });
    return;
  }
  const betterName =
    isPlaceholderName(existing.displayName) && !isPlaceholderName(next.displayName)
      ? next.displayName.trim().slice(0, 80)
      : existing.displayName;
  const betterUsername =
    !existing.username && next.username?.trim()
      ? next.username.trim().replace(/^@+/, '').slice(0, 40)
      : existing.username;
  const betterUid =
    existing.uid === email && next.uid && next.uid !== email
      ? next.uid.trim().slice(0, 128)
      : existing.uid;
  map.set(email, {
    uid: betterUid,
    email,
    displayName: betterName,
    ...(betterUsername ? { username: betterUsername } : {}),
  });
}

async function loadAllUserEmails(): Promise<{
  recipients: BroadcastRecipient[];
  source: 'supabase' | 'supabase-logs' | 'firebase-auth' | 'none';
  error?: string;
  notice?: string;
}> {
  const map = new Map<string, BroadcastRecipient>();
  let gotPrimarySupabase = false;
  let supabaseDiag: string | undefined;

  // 1. Primary: Try all Supabase server key candidates (requires zero IAM permissions)
  const cfg = getSupabaseServerConfig();
  const candidates = getSupabaseAdminKeyCandidates();
  if (cfg.supabaseUrl && candidates.length > 0) {
    for (const cand of candidates) {
      if (cand.format === 'sb_publishable') {
        supabaseDiag = `${cand.name} is a publishable key; configure a service_role JWT or sb_secret key.`;
        continue;
      }
      try {
        const supabase = createClient(cfg.supabaseUrl, cand.value, {
          auth: { persistSession: false, autoRefreshToken: false },
        });
        const [privateRes, userRes] = await Promise.all([
          supabase.from('user_private_info').select('uid, email').limit(1000),
          supabase.from('users').select('id, display_name, username, email').limit(1000),
        ]);

        const firstErr = privateRes.error?.message || userRes.error?.message;
        if (firstErr && isSupabaseKeyRejectedError(firstErr)) {
          supabaseDiag = formatSupabaseStorageError(firstErr, 'Supabase rejected server API key.');
          continue;
        }

        const userMeta = new Map<string, { displayName: string; username?: string }>();
        if (!userRes.error && Array.isArray(userRes.data)) {
          for (const u of userRes.data) {
            const uid = u.id ? String(u.id) : '';
            const displayName =
              typeof u.display_name === 'string' && u.display_name.trim() ? u.display_name.trim() : 'there';
            const username =
              typeof u.username === 'string' && u.username.trim() ? u.username.trim() : undefined;
            if (uid) {
              userMeta.set(uid, { displayName, username });
            }
            const uEmail = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
            if (isValidEmailAddress(uEmail)) {
              gotPrimarySupabase = true;
              upsertRecipient(map, { uid: uid || uEmail, email: uEmail, displayName, username });
            }
          }
        }

        if (!privateRes.error && Array.isArray(privateRes.data)) {
          for (const row of privateRes.data) {
            const email = typeof row.email === 'string' ? row.email.trim().toLowerCase() : '';
            if (!isValidEmailAddress(email)) continue;
            gotPrimarySupabase = true;
            const meta = userMeta.get(String(row.uid));
            upsertRecipient(map, {
              uid: String(row.uid || email),
              email,
              displayName: meta?.displayName || 'there',
              username: meta?.username,
            });
          }
        } else if (privateRes.error) {
          supabaseDiag = formatSupabaseStorageError(
            privateRes.error.message,
            'Could not read user_private_info from Supabase.',
          );
        }

        // Secondary Supabase sources if user_private_info is empty or not synced yet
        if (!gotPrimarySupabase) {
          const [emailLogsRes, feedbackRes, grievanceRes, dataRightsRes] = await Promise.all([
            supabase.from('email_logs').select('to_email, recipient_name').limit(1000),
            supabase.from('feedback').select('uid, username, display_name, contact_email').limit(500),
            supabase.from('grievances').select('uid, username, contact_email').limit(500),
            supabase.from('data_rights_requests').select('uid, username, email').limit(500),
          ]);

          if (!emailLogsRes.error && Array.isArray(emailLogsRes.data)) {
            for (const row of emailLogsRes.data) {
              upsertRecipient(map, {
                uid: String(row.to_email || ''),
                email: String(row.to_email || ''),
                displayName: typeof row.recipient_name === 'string' ? row.recipient_name : 'there',
              });
            }
          }
          if (!feedbackRes.error && Array.isArray(feedbackRes.data)) {
            for (const row of feedbackRes.data) {
              const meta = row.uid ? userMeta.get(String(row.uid)) : undefined;
              upsertRecipient(map, {
                uid: String(row.uid || row.contact_email || ''),
                email: String(row.contact_email || ''),
                displayName:
                  (typeof row.display_name === 'string' && row.display_name.trim()) ||
                  meta?.displayName ||
                  'there',
                username:
                  (typeof row.username === 'string' && row.username.trim()) || meta?.username,
              });
            }
          }
          if (!grievanceRes.error && Array.isArray(grievanceRes.data)) {
            for (const row of grievanceRes.data) {
              const meta = row.uid ? userMeta.get(String(row.uid)) : undefined;
              upsertRecipient(map, {
                uid: String(row.uid || row.contact_email || ''),
                email: String(row.contact_email || ''),
                displayName: meta?.displayName || 'there',
                username:
                  (typeof row.username === 'string' && row.username.trim()) || meta?.username,
              });
            }
          }
          if (!dataRightsRes.error && Array.isArray(dataRightsRes.data)) {
            for (const row of dataRightsRes.data) {
              const meta = row.uid ? userMeta.get(String(row.uid)) : undefined;
              upsertRecipient(map, {
                uid: String(row.uid || row.email || ''),
                email: String(row.email || ''),
                displayName: meta?.displayName || 'there',
                username:
                  (typeof row.username === 'string' && row.username.trim()) || meta?.username,
              });
            }
          }
        }

        // Key worked (not auth-rejected), so stop iterating candidates
        break;
      } catch (err) {
        supabaseDiag =
          err instanceof Error ? formatSupabaseStorageError(err.message, 'Supabase lookup failed.') : 'Supabase lookup failed.';
      }
    }
  } else {
    supabaseDiag = 'Supabase server credentials are not configured on this deployment.';
  }

  if (gotPrimarySupabase && map.size > 0) {
    return { recipients: Array.from(map.values()), source: 'supabase' };
  }

  // 2. Fallback: Firebase Admin Auth listUsers() (works when IAM/ADC credentials are present)
  try {
    const auth = getFirebaseAdminAuth();
    let addedFromAuth = false;
    let nextPageToken: string | undefined;
    do {
      const page = await auth.listUsers(1000, nextPageToken);
      for (const u of page.users) {
        const email = (u.email || '').trim().toLowerCase();
        if (!isValidEmailAddress(email)) continue;
        addedFromAuth = true;
        upsertRecipient(map, {
          uid: u.uid,
          email,
          displayName: (u.displayName || '').trim() || 'there',
        });
      }
      nextPageToken = page.pageToken;
    } while (nextPageToken && map.size < 2000);

    if (addedFromAuth && map.size > 0) {
      return { recipients: Array.from(map.values()), source: 'firebase-auth' };
    }
  } catch {
    // Expected on Vercel without Google ADC/IAM permissions
  }

  if (map.size > 0) {
    return {
      recipients: Array.from(map.values()),
      source: 'supabase-logs',
      notice:
        'Loaded emails from Email Logs/Feedback because user_private_info is not synced yet. Click Sync All in Database & Sync to include every registered account.',
    };
  }

  return {
    recipients: [],
    source: 'none',
    error:
      supabaseDiag ||
      'No synced emails found in Supabase yet. Run supabase/schema.sql and click Sync All in Database & Sync.',
  };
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
      notice: loaded.notice || null,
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
    upsertRecipient(knownByEmail, r);
  }

  // Merge verified admin-supplied fallback metadata (e.g., from Firestore emailLogs/feedback)
  const fallbackList: BroadcastRecipient[] = [];
  if (Array.isArray(body.fallbackRecipients)) {
    for (const raw of body.fallbackRecipients.slice(0, 1000)) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const email = typeof item.email === 'string' ? item.email.trim().toLowerCase() : '';
      if (!isValidEmailAddress(email)) continue;
      const rec: BroadcastRecipient = {
        uid: typeof item.uid === 'string' && item.uid.trim() ? item.uid.trim().slice(0, 128) : email,
        email,
        displayName: typeof item.displayName === 'string' ? item.displayName.trim().slice(0, 80) : 'there',
        ...(typeof item.username === 'string' && item.username.trim()
          ? { username: item.username.trim().replace(/^@+/, '').slice(0, 40) }
          : {}),
      };
      fallbackList.push(rec);
      upsertRecipient(knownByEmail, rec);
    }
  }

  const targetMap = new Map<string, BroadcastRecipient>();
  if (includeAllUsers) {
    for (const r of loaded.recipients) {
      upsertRecipient(targetMap, r);
    }
    for (const r of fallbackList) {
      upsertRecipient(targetMap, r);
    }
  } else if (Array.isArray(body.targetEmails)) {
    for (const raw of body.targetEmails.slice(0, 1000)) {
      if (typeof raw !== 'string') continue;
      const email = raw.trim().toLowerCase();
      if (!isValidEmailAddress(email) || targetMap.has(email)) continue;
      targetMap.set(email, knownByEmail.get(email) || { uid: email, email, displayName: 'there' });
    }
  }

  if (Array.isArray(body.extraEmails)) {
    for (const raw of body.extraEmails.slice(0, 500)) {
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
