import { collection, getDocs, limit, onSnapshot, query } from 'firebase/firestore';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Eye,
  Image as ImageIcon,
  Loader2,
  Mail,
  RefreshCw,
  Search,
  Send,
  Server,
  Settings,
  Users,
  Video,
  X,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SmtpConfigForm, type SmtpConfigStatus } from '../../components/admin/SmtpConfigForm';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import {
  prepareAdminBroadcastMedia,
  type BroadcastMediaAttachment,
} from '../../lib/adminBroadcastMedia';
import { sendAndLogEmail } from '../../lib/emailService';
import { db } from '../../lib/firebase';
import type { EmailLogCategory, EmailLogRecord, EmailLogStatus } from '../../lib/types';

interface SmtpStatus {
  configured: boolean;
  source?: 'database' | 'env' | 'none';
  smtpHost?: string | null;
  smtpPort?: number | null;
  fromAddress?: string | null;
  host?: string | null;
  from?: string | null;
  missing?: string[];
  rateLimiting?: string;
}

const CATEGORY_LABELS: Record<EmailLogCategory, string> = {
  welcome: 'Welcome Email',
  otp: 'OTP Verification',
  feedback_ack: 'Feedback Thank-You',
  feedback_reply: 'Feedback Reply',
  complaint_ack: 'Complaint Confirmation',
  complaint_update: 'Complaint Update',
  support_reply: 'Support Reply',
  admin_test: 'Admin Test',
  admin_custom: 'Admin Custom',
};

const CATEGORY_OPTIONS: Array<{ value: 'all' | EmailLogCategory; label: string }> = [
  { value: 'all', label: 'All Categories' },
  { value: 'welcome', label: 'Welcome Email' },
  { value: 'otp', label: 'OTP Verification' },
  { value: 'feedback_ack', label: 'Feedback Thank-You' },
  { value: 'feedback_reply', label: 'Feedback Reply' },
  { value: 'complaint_ack', label: 'Complaint Confirmation' },
  { value: 'complaint_update', label: 'Complaint Update' },
  { value: 'support_reply', label: 'Support Reply' },
  { value: 'admin_test', label: 'Admin Test' },
  { value: 'admin_custom', label: 'Admin Custom' },
];

const STATUS_BADGE: Record<EmailLogStatus, { label: string; className: string }> = {
  sent: {
    label: 'Sent',
    className: 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]',
  },
  not_configured: {
    label: 'Pending / No SMTP',
    className: 'border-amber-500/40 bg-amber-500/12 text-amber-400',
  },
  failed: {
    label: 'Failed',
    className: 'border-[var(--danger)]/40 bg-[var(--danger-bg)] text-[var(--danger)]',
  },
};

function formatDate(record: EmailLogRecord): string {
  const dt = record.createdAt?.toDate?.();
  return dt ? dt.toLocaleString() : 'Just now';
}

export function AdminEmailsPage() {
  const { user, logAdminAudit } = useAuth();
  const { showToast } = useToast();

  const [logs, setLogs] = useState<EmailLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [logsError, setLogsError] = useState<string | null>(null);

  const [smtpStatus, setSmtpStatus] = useState<SmtpStatus | null>(null);
  const [smtpLoading, setSmtpLoading] = useState(true);
  const [smtpError, setSmtpError] = useState<string | null>(null);
  const [showSmtpForm, setShowSmtpForm] = useState(false);
  const [autoOpenedForm, setAutoOpenedForm] = useState(false);

  const [searchText, setSearchText] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | EmailLogCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | EmailLogStatus>('all');
  const [selectedLog, setSelectedLog] = useState<EmailLogRecord | null>(null);

  const [composeOpen, setComposeOpen] = useState(false);
  const [composeCategory, setComposeCategory] = useState<'admin_test' | 'admin_custom'>('admin_test');
  const [composeTo, setComposeTo] = useState('');
  const prefilledComposeToRef = useRef(false);
  const [composeName, setComposeName] = useState('');
  const [composeSubject, setComposeSubject] = useState('HAXCHAT Admin Test Email');
  const [composeMessage, setComposeMessage] = useState(
    'This is a test email from the HAXCHAT Admin Console confirming email delivery setup.',
  );
  const [sending, setSending] = useState(false);
  const [retryingLogId, setRetryingLogId] = useState<string | null>(null);

  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastLoading, setBroadcastLoading] = useState(false);
  const [broadcastSending, setBroadcastSending] = useState(false);
  const [broadcastRecipientsCount, setBroadcastRecipientsCount] = useState<number>(0);
  const [broadcastRecipients, setBroadcastRecipients] = useState<
    Array<{ uid: string; email: string; displayName: string; username?: string }>
  >([]);
  const [broadcastMode, setBroadcastMode] = useState<'all' | 'selected'>('all');
  const [broadcastUserSearch, setBroadcastUserSearch] = useState('');
  const [selectedBroadcastEmails, setSelectedBroadcastEmails] = useState<string[]>([]);
  const [broadcastMedia, setBroadcastMedia] = useState<BroadcastMediaAttachment | null>(null);
  const [preparingBroadcastMedia, setPreparingBroadcastMedia] = useState(false);
  const [broadcastSource, setBroadcastSource] = useState<string>('none');
  const [broadcastInfoError, setBroadcastInfoError] = useState<string | null>(null);
  const [broadcastInfoNotice, setBroadcastInfoNotice] = useState<string | null>(null);
  const [broadcastExtraEmails, setBroadcastExtraEmails] = useState('');
  const [broadcastSubject, setBroadcastSubject] = useState('Update from HAXCHAT');
  const [broadcastMessage, setBroadcastMessage] = useState('');
  const emailMediaInputRef = useRef<HTMLInputElement | null>(null);

  const fetchSmtpStatus = useCallback(async () => {
    if (!user) return;
    setSmtpLoading(true);
    setSmtpError(null);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/email/status', {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) {
        setSmtpStatus({ configured: false });
        setSmtpError(
          res.status === 404
            ? 'Email API route (/api/email/status) is not deployed on this host yet. Push & redeploy the latest code to Vercel so /api serverless functions run.'
            : res.status === 429
              ? 'Rate limit reached while checking SMTP status. Please wait a moment.'
              : 'Unable to check SMTP status right now.',
        );
        return;
      }
      const data = (await res.json()) as SmtpStatus;
      setSmtpStatus({
        configured: data.configured,
        source: data.source,
        smtpHost: data.smtpHost ?? data.host ?? null,
        smtpPort: data.smtpPort ?? null,
        fromAddress: data.fromAddress ?? data.from ?? null,
        missing: Array.isArray(data.missing) ? data.missing : [],
        rateLimiting: data.rateLimiting,
      });
    } catch {
      setSmtpStatus({ configured: false });
      setSmtpError('Could not reach /api/email/status.');
    } finally {
      setSmtpLoading(false);
    }
  }, [user]);

  const handleSmtpConfigChange = useCallback((cfg: SmtpConfigStatus | null) => {
    if (!cfg) return;
    setSmtpStatus({
      configured: cfg.configured,
      source: cfg.source,
      smtpHost: cfg.host || null,
      smtpPort: cfg.port || null,
      fromAddress: cfg.from || null,
      missing: Array.isArray(cfg.missing) ? cfg.missing : [],
      rateLimiting: 'otp-only',
    });
    setSmtpLoading(false);
    setSmtpError(null);
    if (!cfg.configured) {
      setShowSmtpForm(true);
      setAutoOpenedForm(true);
    }
  }, []);

  useEffect(() => {
    void fetchSmtpStatus();
  }, [fetchSmtpStatus]);

  useEffect(() => {
    if (!smtpLoading && !autoOpenedForm && smtpStatus && !smtpStatus.configured) {
      setShowSmtpForm(true);
      setAutoOpenedForm(true);
    }
  }, [smtpLoading, autoOpenedForm, smtpStatus]);

  useEffect(() => {
    if (user?.email && !prefilledComposeToRef.current) {
      prefilledComposeToRef.current = true;
      setComposeTo((prev) => prev || user.email || '');
    }
  }, [user?.email]);

  useEffect(() => {
    setLoading(true);
    setLogsError(null);
    const unsub = onSnapshot(
      query(collection(db, 'emailLogs'), limit(150)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as EmailLogRecord)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
        setLogs(items);
        setLoading(false);
      },
      (err) => {
        const msg = err.message || 'Unable to load email logs.';
        setLogsError(msg);
        setLoading(false);
        showToast(msg, 'error');
      },
    );
    return () => unsub();
  }, [showToast]);

  const counts = useMemo(() => {
    const sent = logs.filter((l) => l.status === 'sent').length;
    const pending = logs.filter((l) => l.status === 'not_configured').length;
    const failed = logs.filter((l) => l.status === 'failed').length;
    return { total: logs.length, sent, pending, failed };
  }, [logs]);

  const filteredLogs = useMemo(() => {
    const needle = searchText.trim().toLowerCase();
    return logs.filter((log) => {
      if (categoryFilter !== 'all' && log.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && log.status !== statusFilter) return false;
      if (!needle) return true;
      return (
        (log.toEmail || '').toLowerCase().includes(needle) ||
        (log.subject || '').toLowerCase().includes(needle) ||
        (log.referenceId || '').toLowerCase().includes(needle) ||
        (log.recipientName || '').toLowerCase().includes(needle)
      );
    });
  }, [logs, searchText, categoryFilter, statusFilter]);

  const handleOpenCompose = (mode: 'admin_test' | 'admin_custom') => {
    setComposeCategory(mode);
    setComposeTo(user?.email || '');
    setComposeName('');
    setComposeSubject(
      mode === 'admin_test' ? 'HAXCHAT Admin Test Email' : 'Message from HAXCHAT Team',
    );
    setComposeMessage(
      mode === 'admin_test'
        ? 'This is a test email from the HAXCHAT Admin Console confirming email delivery setup.'
        : '',
    );
    setComposeOpen(true);
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const toEmail = composeTo.trim();
    const subject = composeSubject.trim();
    const message = composeMessage.trim();
    if (!toEmail || !subject || !message) {
      showToast('Recipient email, subject, and message are required.', 'error');
      return;
    }

    setSending(true);
    try {
      const result = await sendAndLogEmail(user, {
        category: composeCategory,
        toEmail,
        recipientName: composeName.trim() || undefined,
        subject,
        message,
      });
      await logAdminAudit(
        'email_sent',
        'email',
        result.logId || toEmail,
        `Attempted ${composeCategory} email to ${toEmail} (status: ${result.status})`,
      );
      if (result.sent) {
        showToast(`Email sent to ${result.toEmail}.`, 'success');
        setComposeOpen(false);
      } else if (result.status === 'not_configured') {
        showToast(
          'SMTP is not configured yet. Email was recorded in the log.',
          'info',
        );
        setComposeOpen(false);
      } else {
        showToast(result.errorMessage || 'Email delivery failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send email.', 'error');
    } finally {
      setSending(false);
    }
  };

  const handleRetryLog = async (log: EmailLogRecord) => {
    if (!user) return;
    setRetryingLogId(log.logId);
    try {
      const result = await sendAndLogEmail(user, {
        category: log.category === 'otp' ? 'admin_custom' : log.category,
        toEmail: log.toEmail,
        recipientName: log.recipientName,
        subject: log.subject,
        message: log.bodyPreview || `Retry delivery for: ${log.subject}`,
        referenceId: log.referenceId,
      });
      if (result.sent) {
        showToast(`Email sent to ${result.toEmail}!`, 'success');
      } else {
        showToast(result.errorMessage || 'Email is still pending or failed.', 'error');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Retry failed.', 'error');
    } finally {
      setRetryingLogId(null);
    }
  };

  const filteredBroadcastRecipients = useMemo(() => {
    const q = broadcastUserSearch.trim().toLowerCase();
    if (!q) return broadcastRecipients;
    return broadcastRecipients.filter(
      (r) =>
        r.displayName.toLowerCase().includes(q) ||
        r.email.toLowerCase().includes(q) ||
        (r.username || '').toLowerCase().includes(q),
    );
  }, [broadcastRecipients, broadcastUserSearch]);

  const toggleBroadcastEmail = (email: string) => {
    const lower = email.toLowerCase();
    setSelectedBroadcastEmails((prev) =>
      prev.includes(lower) ? prev.filter((e) => e !== lower) : [...prev, lower],
    );
  };

  const handlePickEmailMedia = async (file: File | undefined) => {
    if (!file) return;
    setPreparingBroadcastMedia(true);
    try {
      const prepared = await prepareAdminBroadcastMedia(file, 'email');
      setBroadcastMedia(prepared);
      showToast(`${prepared.mediaType === 'video' ? 'Video' : 'Photo'} ready for email.`, 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to attach file.', 'error');
    } finally {
      setPreparingBroadcastMedia(false);
      if (emailMediaInputRef.current) emailMediaInputRef.current.value = '';
    }
  };

  const mergeBroadcastRecipients = useCallback(
    (
      primary: Array<{ uid: string; email: string; displayName: string; username?: string }>,
      secondary: Array<{ uid: string; email: string; displayName: string; username?: string }>,
    ) => {
      const emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
      const isPlaceholder = (v?: string) => {
        const s = (v || '').trim().toLowerCase();
        return !s || s === 'there' || s === 'haxchat user';
      };
      const map = new Map<string, { uid: string; email: string; displayName: string; username?: string }>();
      const add = (r: { uid: string; email: string; displayName: string; username?: string }) => {
        const email = (r.email || '').trim().toLowerCase();
        if (!emailRe.test(email)) return;
        const existing = map.get(email);
        if (!existing) {
          map.set(email, {
            uid: (r.uid || email).trim(),
            email,
            displayName: (r.displayName || '').trim() || 'there',
            ...(r.username?.trim() ? { username: r.username.trim().replace(/^@+/, '') } : {}),
          });
          return;
        }
        map.set(email, {
          uid: existing.uid === email && r.uid && r.uid !== email ? r.uid.trim() : existing.uid,
          email,
          displayName:
            isPlaceholder(existing.displayName) && !isPlaceholder(r.displayName)
              ? r.displayName.trim()
              : existing.displayName,
          ...(!existing.username && r.username?.trim()
            ? { username: r.username.trim().replace(/^@+/, '') }
            : existing.username
              ? { username: existing.username }
              : {}),
        });
      };
      for (const r of primary) add(r);
      for (const r of secondary) add(r);
      return Array.from(map.values()).sort((a, b) => a.email.localeCompare(b.email));
    },
    [],
  );

  const loadFirestoreKnownRecipients = useCallback(async () => {
    const out: Array<{ uid: string; email: string; displayName: string; username?: string }> = [];
    const userMeta = new Map<string, { displayName: string; username?: string }>();

    try {
      const [usersSnap, feedbackSnap, grievanceSnap, dataRightsSnap] = await Promise.all([
        getDocs(query(collection(db, 'users'), limit(500))).catch(() => null),
        getDocs(query(collection(db, 'feedback'), limit(300))).catch(() => null),
        getDocs(query(collection(db, 'grievances'), limit(300))).catch(() => null),
        getDocs(query(collection(db, 'dataRightsRequests'), limit(300))).catch(() => null),
      ]);

      if (usersSnap) {
        for (const d of usersSnap.docs) {
          const u = d.data() as Record<string, unknown>;
          const uid = typeof u.uid === 'string' ? u.uid : d.id;
          const displayName =
            typeof u.displayName === 'string' && u.displayName.trim() ? u.displayName.trim() : 'there';
          const username =
            typeof u.username === 'string' && u.username.trim() ? u.username.trim() : undefined;
          userMeta.set(uid, { displayName, username });
        }
      }

      for (const log of logs) {
        if (!log.toEmail) continue;
        const meta = log.triggeredByUid ? userMeta.get(log.triggeredByUid) : undefined;
        out.push({
          uid: log.triggeredByUid || log.toEmail,
          email: log.toEmail,
          displayName: log.recipientName?.trim() || meta?.displayName || 'there',
          username: meta?.username,
        });
      }

      if (feedbackSnap) {
        for (const d of feedbackSnap.docs) {
          const f = d.data() as Record<string, unknown>;
          const email = typeof f.contactEmail === 'string' ? f.contactEmail.trim() : '';
          if (!email) continue;
          const uid = typeof f.uid === 'string' ? f.uid : email;
          const meta = userMeta.get(uid);
          out.push({
            uid,
            email,
            displayName:
              (typeof f.displayName === 'string' && f.displayName.trim()) || meta?.displayName || 'there',
            username: (typeof f.username === 'string' && f.username.trim()) || meta?.username,
          });
        }
      }

      if (grievanceSnap) {
        for (const d of grievanceSnap.docs) {
          const g = d.data() as Record<string, unknown>;
          const email = typeof g.contactEmail === 'string' ? g.contactEmail.trim() : '';
          if (!email) continue;
          const uid = typeof g.uid === 'string' ? g.uid : email;
          const meta = userMeta.get(uid);
          out.push({
            uid,
            email,
            displayName: meta?.displayName || 'there',
            username: (typeof g.username === 'string' && g.username.trim()) || meta?.username,
          });
        }
      }

      if (dataRightsSnap) {
        for (const d of dataRightsSnap.docs) {
          const r = d.data() as Record<string, unknown>;
          const email = typeof r.email === 'string' ? r.email.trim() : '';
          if (!email) continue;
          const uid = typeof r.uid === 'string' ? r.uid : email;
          const meta = userMeta.get(uid);
          out.push({
            uid,
            email,
            displayName: meta?.displayName || 'there',
            username: (typeof r.username === 'string' && r.username.trim()) || meta?.username,
          });
        }
      }
    } catch {
      // Fall back to already loaded emailLogs below
      for (const log of logs) {
        if (!log.toEmail) continue;
        out.push({
          uid: log.triggeredByUid || log.toEmail,
          email: log.toEmail,
          displayName: log.recipientName?.trim() || 'there',
        });
      }
    }

    return out;
  }, [logs]);

  const handleOpenBroadcast = async () => {
    setBroadcastOpen(true);
    setBroadcastInfoError(null);
    setBroadcastInfoNotice(null);
    setBroadcastMode('all');
    setBroadcastUserSearch('');
    setSelectedBroadcastEmails([]);
    setBroadcastMedia(null);
    if (!user) return;
    setBroadcastLoading(true);
    try {
      const token = await user.getIdToken();
      const [apiRes, firestoreKnown] = await Promise.all([
        fetch('/api/admin/broadcast-email', {
          headers: { Authorization: `Bearer ${token}` },
        }).catch(() => null),
        loadFirestoreKnownRecipients(),
      ]);

      let apiRecipients: Array<{ uid: string; email: string; displayName: string; username?: string }> = [];
      let apiSource = 'none';
      let apiError: string | null = null;
      let apiNotice: string | null = null;

      if (apiRes) {
        const data = (await apiRes.json().catch(() => ({}))) as {
          count?: number;
          source?: string;
          recipients?: Array<{ uid: string; email: string; displayName: string; username?: string }>;
          notice?: string | null;
          error?: string | null;
        };
        if (apiRes.ok) {
          apiRecipients = Array.isArray(data.recipients) ? data.recipients : [];
          apiSource = data.source || 'none';
          apiNotice = data.notice || null;
          apiError = data.error || null;
        } else {
          apiError = data.error || 'Unable to load user email list from server.';
        }
      } else {
        apiError = 'Could not reach broadcast email API.';
      }

      const merged = mergeBroadcastRecipients(apiRecipients, firestoreKnown);
      setBroadcastRecipients(merged);
      setBroadcastRecipientsCount(merged.length);

      if (apiSource === 'supabase' || apiSource === 'firebase-auth') {
        setBroadcastSource(apiSource);
        setBroadcastInfoNotice(null);
        setBroadcastInfoError(null);
      } else if (merged.length > 0) {
        setBroadcastSource(apiSource === 'supabase-logs' ? 'supabase + logs' : 'firestore logs');
        setBroadcastInfoNotice(
          apiNotice ||
            `Loaded ${merged.length} known user email(s) from Email Logs, Feedback & Support records. Sync user_private_info in Database & Sync to include every registered account.`,
        );
        setBroadcastInfoError(null);
      } else {
        setBroadcastSource('none');
        setBroadcastInfoError(
          apiError ||
            'Sync user_private_info to Supabase first (run supabase/schema.sql and click Sync All in Database & Sync) so all user emails can be loaded.',
        );
      }
    } finally {
      setBroadcastLoading(false);
    }
  };

  const handleSendBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) return;
    const subject = broadcastSubject.trim();
    const message = broadcastMessage.trim();
    if (!subject || (!message && !broadcastMedia)) {
      showToast('Subject and message (or photo/video) are required.', 'error');
      return;
    }

    const extraEmails = broadcastExtraEmails
      .split(/[\s,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (broadcastMode === 'all' && broadcastRecipientsCount === 0 && extraEmails.length === 0) {
      showToast('Koi recipient email nahi mila. Manual email daalein ya Database & Sync chalayein.', 'error');
      return;
    }

    if (broadcastMode === 'selected' && selectedBroadcastEmails.length === 0 && extraEmails.length === 0) {
      showToast('Kam se kam ek user select karein ya manual email daalein.', 'error');
      return;
    }

    setBroadcastSending(true);
    try {
      const token = await user.getIdToken();
      const res = await fetch('/api/admin/broadcast-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          subject,
          message,
          extraEmails,
          includeAllUsers: broadcastMode === 'all',
          targetEmails: broadcastMode === 'selected' ? selectedBroadcastEmails : [],
          fallbackRecipients: broadcastRecipients.slice(0, 500),
          ...(broadcastMedia
            ? {
                mediaType: broadcastMedia.mediaType,
                mediaUrl: broadcastMedia.mediaUrl,
                mediaDataUrl: broadcastMedia.mediaDataUrl,
                mediaName: broadcastMedia.mediaName,
              }
            : {}),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        total?: number;
        sent?: number;
        failed?: number;
        error?: string;
      };
      if (!res.ok) {
        showToast(data.error || 'Broadcast failed.', 'error');
        return;
      }
      await logAdminAudit(
        'email_broadcast',
        'email',
        `broadcast_${Date.now()}`,
        `Sent email "${subject}" (${broadcastMode}${broadcastMedia ? ` + ${broadcastMedia.mediaType}` : ''}) — ${data.sent ?? 0}/${data.total ?? 0} sent (${data.failed ?? 0} failed).`,
      );
      showToast(
        `Email sent: ${data.sent ?? 0}/${data.total ?? 0} delivered${data.failed ? `, ${data.failed} failed` : ''}.`,
        (data.sent ?? 0) > 0 ? 'success' : 'error',
      );
      if ((data.sent ?? 0) > 0) {
        setBroadcastOpen(false);
        setBroadcastMessage('');
        setBroadcastExtraEmails('');
        setBroadcastMedia(null);
        setSelectedBroadcastEmails([]);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to send broadcast email.', 'error');
    } finally {
      setBroadcastSending(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Emails &amp; Delivery Logs</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Track OTP verifications, feedback thank-you emails, complaint updates, and admin notifications.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowSmtpForm((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:border-[var(--accent)] hover:bg-[var(--surface-2)]"
          >
            <Settings className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            {showSmtpForm ? 'Hide SMTP Form' : 'Configure SMTP'}
          </button>
          <button
            type="button"
            onClick={() => void fetchSmtpStatus()}
            disabled={smtpLoading}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-2)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${smtpLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Check SMTP
          </button>
          <button
            type="button"
            onClick={() => handleOpenCompose('admin_test')}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:border-[var(--accent)]"
          >
            <Mail className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            Send Test
          </button>
          <button
            type="button"
            onClick={() => handleOpenCompose('admin_custom')}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:border-[var(--accent)]"
          >
            <Send className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
            Compose Email
          </button>
          <button
            type="button"
            onClick={() => void handleOpenBroadcast()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <Users className="h-3.5 w-3.5" aria-hidden="true" />
            Send Email / Media
          </button>
        </div>
      </div>

      {/* SMTP Status Banner */}
      <div
        className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center sm:justify-between ${
          smtpStatus?.configured
            ? 'border-[var(--accent)]/40 bg-[var(--accent)]/10'
            : 'border-amber-500/35 bg-amber-500/10'
        }`}
      >
        <div className="flex items-start gap-3">
          <Server
            className={`mt-0.5 h-5 w-5 shrink-0 ${
              smtpStatus?.configured ? 'text-[var(--accent)]' : 'text-amber-400'
            }`}
            aria-hidden="true"
          />
          <div>
            <p className="text-sm font-semibold text-[var(--text)]">
              {smtpLoading
                ? 'Checking SMTP configuration…'
                : smtpStatus?.configured
                  ? `SMTP Connected: ${smtpStatus.smtpHost || 'Active Mail Server'}`
                  : 'SMTP Not Configured'}
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              {smtpStatus?.configured
                ? `Sending from ${smtpStatus.fromAddress || 'configured sender'}${smtpStatus.smtpPort ? ` (port ${smtpStatus.smtpPort})` : ''}${smtpStatus.source === 'database' ? ' via Encrypted Database Config' : smtpStatus.source === 'env' ? ' via Hosting Environment' : ''}.${smtpStatus.rateLimiting === 'otp-only' ? ' Rate limiting applies to OTP / password reset only.' : ''}`
                : smtpError ||
                  (smtpStatus?.missing && smtpStatus.missing.length > 0
                    ? `Missing: ${smtpStatus.missing.join(', ')}. Configure SMTP inside Admin → Settings or add them in Vercel Environment Variables.`
                    : 'Configure SMTP inside Admin → Settings (encrypted in database) to enable inbox delivery.')}
            </p>
          </div>
        </div>
        {!smtpStatus?.configured && (
          <button
            type="button"
            onClick={() => setShowSmtpForm(true)}
            className="inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
          >
            <Settings className="h-3.5 w-3.5" aria-hidden="true" />
            Open SMTP Form
          </button>
        )}
      </div>

      {/* Inline Full SMTP Credentials Form */}
      {showSmtpForm && (
        <SmtpConfigForm
          onStatusChange={handleSmtpConfigChange}
          title="SMTP Setup (App Password & Email Credentials)"
          subtitle="Enter your email ID and App Password right here (encrypted in database), or leave cleared to use your deployment environment variables automatically."
        />
      )}

      {/* KPI Strip */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <KpiCard icon={Mail} label="Total Logged" value={counts.total} sub="Recent 150 records" />
        <KpiCard icon={CheckCircle2} label="Sent" value={counts.sent} sub="Delivered via SMTP" tone="accent" />
        <KpiCard icon={Clock} label="Pending / No SMTP" value={counts.pending} sub="Saved without SMTP" tone="amber" />
        <KpiCard icon={XCircle} label="Failed" value={counts.failed} sub="Errors to inspect" tone="danger" />
      </section>

      {logsError && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3.5 text-sm text-[var(--danger)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{logsError}</span>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 md:flex-row md:items-center">
        <div className="relative flex-1">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search recipient, subject, or reference ID…"
            className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3 text-sm"
          />
        </div>
        <select
          aria-label="Filter by email category"
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value as 'all' | EmailLogCategory)}
          className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-medium"
        >
          {CATEGORY_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filter by email status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'all' | EmailLogStatus)}
          className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-medium"
        >
          <option value="all">All Statuses</option>
          <option value="sent">Sent</option>
          <option value="not_configured">Pending / No SMTP</option>
          <option value="failed">Failed</option>
        </select>
      </div>

      {/* Email Logs Table */}
      <div className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        {loading ? (
          <div className="flex items-center justify-center gap-2 p-12 text-sm text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" /> Loading email logs…
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="p-10 text-center text-sm text-[var(--text-muted)]">
            {logs.length === 0
              ? 'No email records logged yet. Send a test email or submit feedback to verify logging.'
              : 'No email records match your current search or filters.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-[var(--border)] bg-[var(--surface-2)]/60 text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                <tr>
                  <th className="px-4 py-3 font-semibold">Timestamp</th>
                  <th className="px-4 py-3 font-semibold">Recipient</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold">Subject / Reference</th>
                  <th className="px-4 py-3 font-semibold">Status</th>
                  <th className="px-4 py-3 text-right font-semibold">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border)]">
                {filteredLogs.map((log) => {
                  const badge = STATUS_BADGE[log.status] || STATUS_BADGE.not_configured;
                  return (
                    <tr key={log.logId} className="hover:bg-[var(--surface-2)]/40">
                      <td className="whitespace-nowrap px-4 py-3 font-mono-tabular text-xs text-[var(--text-muted)]">
                        {formatDate(log)}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-[var(--text)]">{log.toEmail}</p>
                        {log.recipientName && (
                          <p className="text-xs text-[var(--text-muted)]">{log.recipientName}</p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span className="inline-flex rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text)]">
                          {CATEGORY_LABELS[log.category] || log.category}
                        </span>
                      </td>
                      <td className="max-w-[260px] px-4 py-3">
                        <p className="truncate font-medium text-[var(--text)]">{log.subject}</p>
                        {log.referenceId && (
                          <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                            Ref: {log.referenceId}
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {log.status !== 'sent' && (
                            <button
                              type="button"
                              disabled={retryingLogId === log.logId}
                              onClick={() => void handleRetryLog(log)}
                              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/20 disabled:opacity-50"
                            >
                              {retryingLogId === log.logId ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                              ) : (
                                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                              )}
                              Retry
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedLog(log)}
                            className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Inspect
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Inspect Email Modal */}
      {selectedLog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Email delivery details"
          onClick={() => setSelectedLog(null)}
        >
          <div
            className="w-full max-w-xl space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold">{selectedLog.subject}</h2>
                <p className="mt-0.5 font-mono-tabular text-xs text-[var(--text-muted)]">
                  {selectedLog.logId} · {formatDate(selectedLog)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] hover:bg-[var(--surface-2)]"
                aria-label="Close modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4 text-xs sm:grid-cols-2">
              <DetailRow label="Recipient" value={selectedLog.toEmail} />
              <DetailRow label="Recipient Name" value={selectedLog.recipientName || '—'} />
              <DetailRow label="Category" value={CATEGORY_LABELS[selectedLog.category] || selectedLog.category} />
              <DetailRow label="Status" value={STATUS_BADGE[selectedLog.status]?.label || selectedLog.status} />
              <DetailRow label="Reference ID" value={selectedLog.referenceId || '—'} mono />
              <DetailRow label="SMTP Host" value={selectedLog.smtpHost || '—'} mono />
              <DetailRow label="Message ID" value={selectedLog.messageId || '—'} mono />
              <DetailRow label="Triggered By UID" value={selectedLog.triggeredByUid} mono />
            </div>

            {selectedLog.errorMessage && (
              <div className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3 text-xs text-[var(--danger)]">
                <strong>Delivery Note:</strong> {selectedLog.errorMessage}
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-[var(--text-muted)]">Message Preview</p>
              <div className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 text-sm leading-relaxed text-[var(--text)]">
                {selectedLog.bodyPreview || 'No body preview recorded (e.g., OTP codes are redacted for security).'}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              {selectedLog.status !== 'sent' && (
                <button
                  type="button"
                  disabled={retryingLogId === selectedLog.logId}
                  onClick={() => void handleRetryLog(selectedLog)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-4 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/20 disabled:opacity-50"
                >
                  {retryingLogId === selectedLog.logId ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : (
                    <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  Retry Send
                </button>
              )}
              <button
                type="button"
                onClick={() => setSelectedLog(null)}
                className="min-h-[40px] rounded-xl bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compose / Test Email Modal */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Send email"
          onClick={() => setComposeOpen(false)}
        >
          <form
            onSubmit={handleSendEmail}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 className="font-display text-lg font-bold">
                  {composeCategory === 'admin_test' ? 'Send Test Email' : 'Send Custom Email'}
                </h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Attempts live SMTP delivery and saves an audit entry in Email Logs.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="flex h-9 w-9 items-center justify-center rounded-lg border border-[var(--border)] hover:bg-[var(--surface-2)]"
                aria-label="Close compose modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[var(--text-muted)]">Type</span>
                <select
                  value={composeCategory}
                  onChange={(e) => setComposeCategory(e.target.value as 'admin_test' | 'admin_custom')}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
                >
                  <option value="admin_test">Admin Test Email</option>
                  <option value="admin_custom">Admin Custom Email</option>
                </select>
              </label>
              <label className="space-y-1 text-xs">
                <span className="font-medium text-[var(--text-muted)]">Recipient Name (Optional)</span>
                <input
                  type="text"
                  value={composeName}
                  onChange={(e) => setComposeName(e.target.value)}
                  placeholder="Nilesh"
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-muted)]">Recipient Email</span>
              <input
                type="email"
                required
                value={composeTo}
                onChange={(e) => setComposeTo(e.target.value)}
                placeholder="user@example.com"
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-muted)]">Subject</span>
              <input
                type="text"
                required
                maxLength={140}
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-muted)]">Message</span>
              <textarea
                rows={4}
                required
                maxLength={2000}
                value={composeMessage}
                onChange={(e) => setComposeMessage(e.target.value)}
                placeholder="Write your email message…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
              />
            </label>

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setComposeOpen(false)}
                className="min-h-[42px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={sending}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {sending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {sending ? 'Sending…' : 'Send & Log Email'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Broadcast Email to All Users Modal */}
      {broadcastOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Broadcast email to all users"
          onClick={() => !broadcastSending && setBroadcastOpen(false)}
        >
          <form
            onSubmit={handleSendBroadcast}
            onClick={(e) => e.stopPropagation()}
            className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-xl"
          >
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border)] px-5 pb-3.5 pt-5 sm:px-6">
              <div>
                <h2 className="font-display text-lg font-bold">Send Email / Media</h2>
                <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                  Koi bhi email, photo ya video bhejein — sabhi users ko ya select kiye gaye user(s) ko.
                </p>
              </div>
              <button
                type="button"
                disabled={broadcastSending}
                onClick={() => setBroadcastOpen(false)}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] hover:bg-[var(--surface-2)]"
                aria-label="Close broadcast modal"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 sm:px-6">
            <div className="space-y-2.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setBroadcastMode('all')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      broadcastMode === 'all'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    All Users ({broadcastRecipientsCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setBroadcastMode('selected')}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                      broadcastMode === 'selected'
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'text-[var(--text-muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    Select Users ({selectedBroadcastEmails.length})
                  </button>
                </div>
                {broadcastLoading ? (
                  <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading…
                  </span>
                ) : broadcastSource !== 'none' ? (
                  <span className="text-[11px] text-[var(--text-muted)]">Source: {broadcastSource}</span>
                ) : null}
              </div>

              {broadcastInfoError && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-amber-300">
                  <span>{broadcastInfoError}</span>
                  <Link
                    to="/admin/database"
                    onClick={() => setBroadcastOpen(false)}
                    className="shrink-0 font-semibold underline underline-offset-2 hover:text-amber-200"
                  >
                    Open Database &amp; Sync →
                  </Link>
                </div>
              )}

              {!broadcastInfoError && broadcastInfoNotice && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)]/70 px-2.5 py-2 text-[11px] text-[var(--text-muted)]">
                  <span>{broadcastInfoNotice}</span>
                  <Link
                    to="/admin/database"
                    onClick={() => setBroadcastOpen(false)}
                    className="shrink-0 font-semibold text-[var(--accent)] underline underline-offset-2 hover:opacity-85"
                  >
                    Sync All →
                  </Link>
                </div>
              )}

              {broadcastMode === 'selected' && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                      <input
                        type="search"
                        value={broadcastUserSearch}
                        onChange={(e) => setBroadcastUserSearch(e.target.value)}
                        placeholder="Search name, @username, or email…"
                        className="min-h-[36px] w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-xs focus:border-[var(--accent)] focus:outline-none"
                      />
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedBroadcastEmails(filteredBroadcastRecipients.map((r) => r.email.toLowerCase()))
                      }
                      className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--surface-2)]"
                    >
                      Select All
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedBroadcastEmails([])}
                      className="rounded-lg border border-[var(--border)] px-2.5 py-1.5 text-[11px] font-semibold hover:bg-[var(--surface-2)]"
                    >
                      Clear
                    </button>
                  </div>
                  <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--surface)] p-1.5">
                    {filteredBroadcastRecipients.length === 0 ? (
                      <p className="py-4 text-center text-xs text-[var(--text-muted)]">No matching users.</p>
                    ) : (
                      filteredBroadcastRecipients.map((r) => {
                        const lower = r.email.toLowerCase();
                        const checked = selectedBroadcastEmails.includes(lower);
                        return (
                          <label
                            key={lower}
                            className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 transition ${
                              checked ? 'bg-[var(--accent)]/12' : 'hover:bg-[var(--surface-2)]'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleBroadcastEmail(r.email)}
                              className="h-3.5 w-3.5 accent-[var(--accent)]"
                            />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-semibold text-[var(--text)]">
                                {r.displayName} {r.username ? <span className="font-normal text-[var(--text-muted)]">(@{r.username})</span> : null}
                              </p>
                              <p className="truncate text-[11px] text-[var(--text-muted)]">{r.email}</p>
                            </div>
                          </label>
                        );
                      })
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Photo / Video Attachment */}
            <div className="space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[var(--text-muted)]">Attach Photo or Video (Optional)</span>
                <input
                  ref={emailMediaInputRef}
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={(e) => void handlePickEmailMedia(e.target.files?.[0])}
                />
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={preparingBroadcastMedia || broadcastSending}
                    onClick={() => {
                      if (emailMediaInputRef.current) {
                        emailMediaInputRef.current.accept = 'image/*';
                        emailMediaInputRef.current.click();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 font-semibold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    <ImageIcon className="h-3.5 w-3.5 text-[var(--accent)]" aria-hidden="true" />
                    Photo
                  </button>
                  <button
                    type="button"
                    disabled={preparingBroadcastMedia || broadcastSending}
                    onClick={() => {
                      if (emailMediaInputRef.current) {
                        emailMediaInputRef.current.accept = 'video/*';
                        emailMediaInputRef.current.click();
                      }
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-2.5 py-1.5 font-semibold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    <Video className="h-3.5 w-3.5 text-[#1CD8AD]" aria-hidden="true" />
                    Video
                  </button>
                </div>
              </div>
              {preparingBroadcastMedia && (
                <div className="inline-flex items-center gap-2 text-[var(--accent)]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> Preparing attachment…
                </div>
              )}
              {broadcastMedia && (
                <div className="relative overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--bg)] p-2">
                  <button
                    type="button"
                    onClick={() => setBroadcastMedia(null)}
                    aria-label="Remove attachment"
                    className="absolute right-3 top-3 z-10 flex h-7 w-7 items-center justify-center rounded-full bg-black/75 text-white hover:bg-black"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                  {broadcastMedia.mediaType === 'image' ? (
                    <img
                      src={broadcastMedia.previewUrl}
                      alt={broadcastMedia.mediaName}
                      className="max-h-40 w-full rounded-lg object-contain"
                    />
                  ) : (
                    <video
                      src={broadcastMedia.previewUrl}
                      controls
                      playsInline
                      className="max-h-40 w-full rounded-lg bg-black"
                    />
                  )}
                  <p className="mt-1.5 truncate px-1 text-[11px] text-[var(--text-muted)]">
                    {broadcastMedia.mediaName}
                  </p>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                <span>Insert:</span>
                <button
                  type="button"
                  onClick={() => setBroadcastMessage((prev) => (prev ? `${prev} {name}` : 'Hi {name}, '))}
                  className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent)] hover:border-[var(--accent)]"
                >
                  {'{name}'}
                </button>
                <button
                  type="button"
                  onClick={() => setBroadcastMessage((prev) => (prev ? `${prev} {username}` : '{username} '))}
                  className="rounded-md border border-[var(--border)] bg-[var(--bg)] px-2 py-0.5 font-mono text-[11px] text-[var(--accent)] hover:border-[var(--accent)]"
                >
                  {'{username}'}
                </button>
                <span className="text-[10px]">(Auto-addressed to each user&apos;s name)</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setBroadcastSubject('Welcome to HAXCHAT, {name}!');
                  setBroadcastMessage(
                    'Welcome to HAXCHAT by HackifyPro, {name}!\n\nWe are excited to have you on board. Search @username or sync your contacts to start chatting, making voice & video calls, sharing updates, and joining communities.\n\nIf you ever need help, open Help & Support inside the app and message our team directly.',
                  );
                }}
                className="rounded-lg border border-[var(--accent)]/35 bg-[var(--accent)]/10 px-3 py-1.5 text-[11px] font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/20"
              >
                Use Welcome Email Template
              </button>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-muted)]">Subject</span>
              <input
                type="text"
                required
                maxLength={140}
                value={broadcastSubject}
                onChange={(e) => setBroadcastSubject(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-muted)]">
                Message {broadcastMedia ? '(Optional caption)' : ''}
              </span>
              <textarea
                rows={4}
                required={!broadcastMedia}
                maxLength={2000}
                value={broadcastMessage}
                onChange={(e) => setBroadcastMessage(e.target.value)}
                placeholder="Write any email message, update, or caption… (use {name} anywhere)"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-medium text-[var(--text-muted)]">Extra Emails (Optional, comma-separated)</span>
              <input
                type="text"
                value={broadcastExtraEmails}
                onChange={(e) => setBroadcastExtraEmails(e.target.value)}
                placeholder="user1@gmail.com, user2@gmail.com"
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              />
            </label>

            </div>

            <div className="flex shrink-0 justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-3.5 sm:px-6">
              <button
                type="button"
                disabled={broadcastSending}
                onClick={() => setBroadcastOpen(false)}
                className="min-h-[42px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={broadcastSending || preparingBroadcastMedia}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {broadcastSending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                {broadcastSending
                  ? 'Sending…'
                  : broadcastMode === 'all'
                    ? `Send to All (${broadcastRecipientsCount + broadcastExtraEmails.split(/[\s,;]+/).filter(Boolean).length})`
                    : `Send to ${selectedBroadcastEmails.length + broadcastExtraEmails.split(/[\s,;]+/).filter(Boolean).length} Recipient(s)`}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function KpiCard({
  icon: Icon,
  label,
  value,
  sub,
  tone = 'default',
}: {
  icon: typeof Mail;
  label: string;
  value: number;
  sub: string;
  tone?: 'default' | 'accent' | 'amber' | 'danger';
}) {
  const iconClass =
    tone === 'accent'
      ? 'text-[var(--accent)]'
      : tone === 'amber'
        ? 'text-amber-400'
        : tone === 'danger'
          ? 'text-[var(--danger)]'
          : 'text-[var(--text-muted)]';

  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--text-muted)]">{label}</span>
        <Icon className={`h-4 w-4 ${iconClass}`} aria-hidden="true" />
      </div>
      <p className="mt-2 font-display text-3xl font-extrabold font-mono-tabular text-[var(--text)]">
        {value}
      </p>
      <p className="mt-1 text-xs text-[var(--text-muted)]">{sub}</p>
    </div>
  );
}

function DetailRow({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-medium text-[var(--text-muted)]">{label}</p>
      <p className={`mt-0.5 break-all font-medium text-[var(--text)] ${mono ? 'font-mono-tabular' : ''}`}>
        {value}
      </p>
    </div>
  );
}
