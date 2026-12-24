import type { User } from 'firebase/auth';
import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import type { EmailLogCategory, EmailLogStatus } from './types';
import { checkClientRateLimit } from './rateLimit';
import { generateSafeId } from './validation';

export interface SendEmailRequest {
  category: EmailLogCategory;
  toEmail?: string;
  recipientName?: string;
  subject?: string;
  message?: string;
  statusLabel?: string;
  referenceId?: string;
  rating?: number;
}

export interface SendEmailResult {
  sent: boolean;
  status: EmailLogStatus;
  logId: string | null;
  toEmail: string;
  subject: string;
  smtpHost?: string;
  messageId?: string;
  errorMessage?: string;
}

export async function logEmailRecordOnly(params: {
  triggeredByUid: string;
  toEmail: string;
  recipientName?: string;
  category: EmailLogCategory;
  subject: string;
  bodyPreview?: string;
  referenceId?: string;
  status: EmailLogStatus;
  smtpHost?: string;
  messageId?: string;
  errorMessage?: string;
}): Promise<string | null> {
  const toEmail = params.toEmail.trim().slice(0, 254);
  if (!params.triggeredByUid || !toEmail) return null;
  const logId = generateSafeId('eml');
  const payload: Record<string, unknown> = {
    logId,
    triggeredByUid: params.triggeredByUid,
    toEmail,
    category: params.category,
    subject: params.subject.trim().slice(0, 180) || 'HAXCHAT Notification',
    status: params.status,
    createdAt: serverTimestamp(),
  };
  if (params.recipientName) payload.recipientName = params.recipientName.trim().slice(0, 80);
  if (params.bodyPreview) payload.bodyPreview = params.bodyPreview.trim().slice(0, 1500);
  if (params.referenceId) payload.referenceId = params.referenceId.trim().slice(0, 64);
  if (params.smtpHost) payload.smtpHost = params.smtpHost.trim().slice(0, 120);
  if (params.messageId) payload.messageId = params.messageId.trim().slice(0, 200);
  if (params.errorMessage) payload.errorMessage = params.errorMessage.trim().slice(0, 400);

  try {
    await setDoc(doc(db, 'emailLogs', logId), payload);
    return logId;
  } catch {
    return null;
  }
}

export async function sendAndLogEmail(
  user: User,
  req: SendEmailRequest,
): Promise<SendEmailResult> {
  const fallbackTo = (req.toEmail || user.email || '').trim();
  const fallbackSubject = req.subject?.trim() || 'HAXCHAT Notification';

  let sent = false;
  let status: EmailLogStatus = 'not_configured';
  let toEmail = fallbackTo;
  let subject = fallbackSubject;
  let bodyPreview = (req.message || '').trim().slice(0, 1500);
  let smtpHost: string | undefined;
  let messageId: string | undefined;
  let errorMessage: string | undefined;

  const clientLimit = checkClientRateLimit('email_send', user.uid);
  if (!clientLimit.allowed) {
    return {
      sent: false,
      status: 'failed',
      logId: null,
      toEmail: fallbackTo,
      subject: fallbackSubject,
      errorMessage:
        clientLimit.message ||
        `Please wait ${clientLimit.retryAfterSeconds}s before sending another email.`,
    };
  }

  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/email/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(req),
    });
    const contentType = res.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      const data = (await res.json()) as {
        sent?: boolean;
        status?: EmailLogStatus;
        toEmail?: string;
        subject?: string;
        bodyPreview?: string;
        smtpHost?: string;
        messageId?: string;
        errorMessage?: string;
        error?: string;
      };
      if (res.status === 429) {
        return {
          sent: false,
          status: 'failed',
          logId: null,
          toEmail: data.toEmail || fallbackTo,
          subject: data.subject || fallbackSubject,
          errorMessage: data.error || 'Rate limit reached. Please wait and try again.',
        };
      }
      sent = Boolean(data.sent);
      if (data.status === 'sent' || data.status === 'not_configured' || data.status === 'failed') {
        status = data.status;
      } else {
        status = res.ok && sent ? 'sent' : 'failed';
      }
      if (data.toEmail) toEmail = data.toEmail;
      if (data.subject) subject = data.subject;
      if (data.bodyPreview) bodyPreview = data.bodyPreview;
      if (data.smtpHost) smtpHost = data.smtpHost;
      if (data.messageId) messageId = data.messageId;
      if (data.errorMessage || data.error) errorMessage = data.errorMessage || data.error;
    } else if (res.status === 429) {
      return {
        sent: false,
        status: 'failed',
        logId: null,
        toEmail: fallbackTo,
        subject: fallbackSubject,
        errorMessage: 'Too many email requests. Please wait a moment and try again.',
      };
    } else {
      status = 'not_configured';
      errorMessage =
        res.status === 404
          ? 'Email API route (/api/email/send) is not deployed on this host yet. Redeploy the latest code to Vercel with /api functions enabled.'
          : `Email API endpoint returned HTTP ${res.status}.`;
    }
  } catch (err) {
    status = 'failed';
    errorMessage = err instanceof Error ? err.message : 'Unable to reach email service.';
  }

  const logId = await logEmailRecordOnly({
    triggeredByUid: user.uid,
    toEmail,
    recipientName: req.recipientName,
    category: req.category,
    subject,
    bodyPreview,
    referenceId: req.referenceId,
    status,
    smtpHost,
    messageId,
    errorMessage,
  });

  return { sent, status, logId, toEmail, subject, smtpHost, messageId, errorMessage };
}
