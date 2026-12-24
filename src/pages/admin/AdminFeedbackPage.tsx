import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  Mail,
  MessageSquareHeart,
  MessageSquareWarning,
  Search,
  Send,
  Star,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { sendAndLogEmail } from '../../lib/emailService';
import { db } from '../../lib/firebase';
import type {
  FeedbackRecord,
  FeedbackStatus,
  GrievanceRecord,
  GrievanceStatus,
} from '../../lib/types';

function formatStatus(status: string): string {
  return status.replace(/_/g, ' ');
}

export function AdminFeedbackPage() {
  const { user, logAdminAudit } = useAuth();
  const { showToast } = useToast();

  const [tab, setTab] = useState<'feedback' | 'complaints'>('feedback');
  const [feedbackList, setFeedbackList] = useState<FeedbackRecord[]>([]);
  const [grievances, setGrievances] = useState<GrievanceRecord[]>([]);
  const [loadingFeedback, setLoadingFeedback] = useState(true);
  const [loadingGrievances, setLoadingGrievances] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [searchText, setSearchText] = useState('');
  const [feedbackFilter, setFeedbackFilter] = useState<'all' | FeedbackStatus>('all');
  const [complaintFilter, setComplaintFilter] = useState<'all' | GrievanceStatus>('all');

  const [feedbackDrafts, setFeedbackDrafts] = useState<Record<string, string>>({});
  const [complaintDrafts, setComplaintDrafts] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
    const unsubFeedback = onSnapshot(
      query(collection(db, 'feedback'), limit(100)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as FeedbackRecord)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
        setFeedbackList(items);
        setLoadingFeedback(false);
      },
      (err) => {
        setErrorMsg(err.message || 'Unable to load feedback records.');
        setLoadingFeedback(false);
      },
    );

    const unsubGrievances = onSnapshot(
      query(collection(db, 'grievances'), limit(100)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as GrievanceRecord)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
        setGrievances(items);
        setLoadingGrievances(false);
      },
      (err) => {
        setErrorMsg(err.message || 'Unable to load complaints.');
        setLoadingGrievances(false);
      },
    );

    return () => {
      unsubFeedback();
      unsubGrievances();
    };
  }, []);

  const stats = useMemo(() => {
    const newFeedback = feedbackList.filter((f) => f.status === 'new').length;
    const openComplaints = grievances.filter(
      (g) => g.status === 'open' || g.status === 'acknowledged' || g.status === 'in_review',
    ).length;
    const resolvedComplaints = grievances.filter(
      (g) => g.status === 'resolved' || g.status === 'closed',
    ).length;
    return {
      newFeedback,
      totalFeedback: feedbackList.length,
      openComplaints,
      resolvedComplaints,
    };
  }, [feedbackList, grievances]);

  const filteredFeedback = useMemo(() => {
    const needle = searchText.trim().toLowerCase();
    return feedbackList.filter((f) => {
      if (feedbackFilter !== 'all' && f.status !== feedbackFilter) return false;
      if (!needle) return true;
      return (
        (f.referenceId || '').toLowerCase().includes(needle) ||
        (f.username || '').toLowerCase().includes(needle) ||
        (f.contactEmail || '').toLowerCase().includes(needle) ||
        (f.subject || '').toLowerCase().includes(needle) ||
        (f.message || '').toLowerCase().includes(needle)
      );
    });
  }, [feedbackList, feedbackFilter, searchText]);

  const filteredComplaints = useMemo(() => {
    const needle = searchText.trim().toLowerCase();
    return grievances.filter((g) => {
      if (complaintFilter !== 'all' && g.status !== complaintFilter) return false;
      if (!needle) return true;
      return (
        (g.referenceId || '').toLowerCase().includes(needle) ||
        (g.username || '').toLowerCase().includes(needle) ||
        (g.contactEmail || '').toLowerCase().includes(needle) ||
        (g.subject || '').toLowerCase().includes(needle) ||
        (g.description || '').toLowerCase().includes(needle)
      );
    });
  }, [grievances, complaintFilter, searchText]);

  const handleUpdateFeedback = async (
    item: FeedbackRecord,
    nextStatus: FeedbackStatus,
    sendEmail: boolean,
  ) => {
    if (!user) return;
    const replyText = (feedbackDrafts[item.feedbackId] ?? item.adminReply ?? '').trim().slice(0, 1500);
    setBusyId(item.feedbackId);
    try {
      await updateDoc(doc(db, 'feedback', item.feedbackId), {
        status: nextStatus,
        adminReply: replyText,
        reviewedBy: user.uid,
        updatedAt: serverTimestamp(),
      });

      let emailNote = '';
      if (sendEmail && item.contactEmail) {
        const res = await sendAndLogEmail(user, {
          category: 'feedback_reply',
          toEmail: item.contactEmail,
          recipientName: item.displayName || item.username,
          referenceId: item.referenceId,
          subject: item.subject || `Re: Feedback ${item.referenceId}`,
          statusLabel: formatStatus(nextStatus).toUpperCase(),
          message:
            replyText ||
            `Thank you for your feedback (${item.referenceId}). Its status has been updated to ${formatStatus(nextStatus)}.`,
        });
        emailNote = res.sent
          ? ' Reply email sent.'
          : res.status === 'not_configured'
            ? ' Reply email logged (SMTP not configured).'
            : ' Email failed — check Email Logs.';
      }

      await logAdminAudit(
        'feedback_updated',
        'feedback',
        item.feedbackId,
        `Updated feedback ${item.referenceId} (@${item.username}) to ${nextStatus}${sendEmail ? ' + emailed user' : ''}`,
      );
      showToast(`Feedback ${item.referenceId} saved.${emailNote}`, 'success');
    } catch {
      showToast('Failed to update feedback record.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleUpdateComplaint = async (g: GrievanceRecord, nextStatus: GrievanceStatus) => {
    if (!user) return;
    const replyText = (complaintDrafts[g.grievanceId] || '').trim().slice(0, 1000);
    const nextResponses = replyText
      ? [
          ...(g.responses || []),
          {
            authorRole: 'admin' as const,
            authorName: user.email || 'HackifyPro Team',
            message: replyText,
            createdAtIso: new Date().toISOString(),
          },
        ]
      : g.responses || [];

    setBusyId(g.grievanceId);
    try {
      await updateDoc(doc(db, 'grievances', g.grievanceId), {
        status: nextStatus,
        responses: nextResponses,
        reviewedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setComplaintDrafts((prev) => ({ ...prev, [g.grievanceId]: '' }));

      let emailNote = '';
      if (g.contactEmail) {
        const res = await sendAndLogEmail(user, {
          category: 'complaint_update',
          toEmail: g.contactEmail,
          recipientName: g.username,
          referenceId: g.referenceId,
          subject: g.subject,
          statusLabel: formatStatus(nextStatus).toUpperCase(),
          message:
            replyText ||
            `Your complaint (${g.referenceId}) status has been updated to ${formatStatus(nextStatus)}.`,
        });
        emailNote = res.sent
          ? ' Update email sent.'
          : res.status === 'not_configured'
            ? ' Update email logged (SMTP not configured).'
            : ' Email failed — check Email Logs.';
      }

      await logAdminAudit(
        'grievance_updated',
        'grievance',
        g.grievanceId,
        `Updated complaint ${g.referenceId} (@${g.username}) to ${nextStatus}`,
      );
      showToast(`Complaint ${g.referenceId} updated to ${formatStatus(nextStatus)}.${emailNote}`, 'success');
    } catch {
      showToast('Failed to update complaint status.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-bold tracking-tight">Feedback &amp; Complaints</h1>
        <p className="mt-1 text-sm text-[var(--text-muted)]">
          Review user feedback ratings, manage complaints, and automatically send email updates.
        </p>
      </div>

      {/* KPI Summary */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryCard icon={MessageSquareHeart} label="New Feedback" value={stats.newFeedback} sub="Awaiting review" />
        <SummaryCard icon={Star} label="Total Feedback" value={stats.totalFeedback} sub="Recent 100 entries" />
        <SummaryCard icon={MessageSquareWarning} label="Open Complaints" value={stats.openComplaints} sub="Open / In Review" />
        <SummaryCard icon={CheckCircle2} label="Resolved Complaints" value={stats.resolvedComplaints} sub="Resolved / Closed" />
      </section>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3.5 text-sm text-[var(--danger)]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Tabs + Search */}
      <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setTab('feedback')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-4 text-sm font-medium ${
              tab === 'feedback'
                ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
            }`}
          >
            <MessageSquareHeart className="h-4 w-4" />
            Feedback ({feedbackList.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('complaints')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-4 text-sm font-medium ${
              tab === 'complaints'
                ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
            }`}
          >
            <MessageSquareWarning className="h-4 w-4" />
            Complaints ({grievances.length})
          </button>
        </div>

        <div className="relative w-full md:max-w-xs">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Search reference, @user, email…"
            className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-9 pr-3 text-sm"
          />
        </div>
      </div>

      {/* Feedback Tab */}
      {tab === 'feedback' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(['all', 'new', 'reviewed', 'resolved'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setFeedbackFilter(st)}
                className={`min-h-[34px] rounded-full border px-3.5 text-xs font-semibold capitalize ${
                  feedbackFilter === st
                    ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {loadingFeedback ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-sm text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading feedback…
            </div>
          ) : filteredFeedback.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center text-sm text-[var(--text-muted)]">
              No feedback entries match this view.
            </div>
          ) : (
            filteredFeedback.map((item) => {
              const busy = busyId === item.feedbackId;
              return (
                <article
                  key={item.feedbackId}
                  className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-semibold text-[var(--text)]">
                          {item.subject || `${formatStatus(item.category)} feedback`}
                        </h3>
                        <span className="inline-flex items-center gap-0.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-2 py-0.5 text-xs font-semibold text-amber-400">
                          {Array.from({ length: 5 }).map((_, i) => (
                            <Star
                              key={i}
                              className={`h-3 w-3 ${i < item.rating ? 'fill-amber-400 text-amber-400' : 'text-[var(--text-muted)]/40'}`}
                            />
                          ))}
                        </span>
                      </div>
                      <p className="mt-1 font-mono-tabular text-xs text-[var(--text-muted)]">
                        Ref: {item.referenceId} · @{item.username} · {item.contactEmail || 'no email'} ·{' '}
                        {item.createdAt?.toDate?.()?.toLocaleString() || 'Just now'}
                      </p>
                    </div>
                    <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1 text-[11px] font-semibold uppercase text-[var(--accent)]">
                      {item.status}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
                    {item.message}
                  </p>

                  <div className="space-y-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3">
                    <label className="block text-[11px] font-medium text-[var(--text-muted)]">
                      Admin Reply (visible on user&apos;s Feedback page &amp; emailed when clicked)
                    </label>
                    <textarea
                      rows={2}
                      value={feedbackDrafts[item.feedbackId] ?? item.adminReply ?? ''}
                      onChange={(e) =>
                        setFeedbackDrafts((prev) => ({ ...prev, [item.feedbackId]: e.target.value }))
                      }
                      placeholder="Write a thank-you note or reply to this user…"
                      className="w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] p-2.5 text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleUpdateFeedback(item, 'reviewed', false)}
                      className="min-h-[38px] rounded-xl border border-[var(--border)] px-3.5 text-xs font-semibold hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      Mark Reviewed
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleUpdateFeedback(item, 'resolved', false)}
                      className="min-h-[38px] rounded-xl border border-[var(--border)] px-3.5 text-xs font-semibold hover:border-[var(--accent)] disabled:opacity-50"
                    >
                      Mark Resolved
                    </button>
                    <button
                      type="button"
                      disabled={busy || !item.contactEmail}
                      onClick={() =>
                        void handleUpdateFeedback(
                          item,
                          item.status === 'new' ? 'reviewed' : item.status,
                          true,
                        )
                      }
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                      Save &amp; Email Reply
                    </button>
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}

      {/* Complaints Tab */}
      {tab === 'complaints' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            {(['all', 'open', 'acknowledged', 'in_review', 'resolved', 'closed'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setComplaintFilter(st)}
                className={`min-h-[34px] rounded-full border px-3.5 text-xs font-semibold capitalize ${
                  complaintFilter === st
                    ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
                }`}
              >
                {formatStatus(st)}
              </button>
            ))}
          </div>

          {loadingGrievances ? (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-sm text-[var(--text-muted)]">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading complaints…
            </div>
          ) : filteredComplaints.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-10 text-center text-sm text-[var(--text-muted)]">
              No complaints match this view.
            </div>
          ) : (
            filteredComplaints.map((g) => {
              const busy = busyId === g.grievanceId;
              return (
                <article
                  key={g.grievanceId}
                  className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h3 className="font-semibold text-[var(--text)]">
                        {g.subject} — @{g.username}
                      </h3>
                      <p className="mt-0.5 font-mono-tabular text-xs text-[var(--text-muted)]">
                        Ref: {g.referenceId} · {formatStatus(g.category)} · {g.contactEmail || 'no email'} ·{' '}
                        {g.createdAt?.toDate?.()?.toLocaleString() || 'Just now'}
                      </p>
                    </div>
                    <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1 text-[11px] font-semibold uppercase text-[var(--accent)]">
                      {formatStatus(g.status)}
                    </span>
                  </div>

                  <p className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--text)]">
                    {g.description}
                  </p>

                  {g.responses && g.responses.length > 0 && (
                    <div className="space-y-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs">
                      <p className="text-[11px] font-semibold uppercase tracking-wide text-[var(--text-muted)]">
                        Response History
                      </p>
                      {g.responses.map((resp, idx) => (
                        <p key={idx} className="text-[var(--text-muted)]">
                          <strong className="text-[var(--text)]">{resp.authorName}:</strong> {resp.message}
                        </p>
                      ))}
                    </div>
                  )}

                  <textarea
                    rows={2}
                    value={complaintDrafts[g.grievanceId] || ''}
                    onChange={(e) =>
                      setComplaintDrafts((prev) => ({ ...prev, [g.grievanceId]: e.target.value }))
                    }
                    placeholder="Optional reply message (appended to history and emailed automatically)…"
                    className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs"
                  />

                  <div className="flex flex-wrap gap-2">
                    {(['acknowledged', 'in_review', 'resolved', 'closed'] as GrievanceStatus[]).map((st) => (
                      <button
                        key={st}
                        type="button"
                        disabled={busy}
                        onClick={() => void handleUpdateComplaint(g, st)}
                        className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3.5 text-xs font-semibold disabled:opacity-50 ${
                          st === 'resolved'
                            ? 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
                            : 'border border-[var(--border)] hover:border-[var(--accent)]'
                        }`}
                      >
                        {st === 'resolved' && <Send className="h-3.5 w-3.5" />}
                        Set {formatStatus(st)}
                      </button>
                    ))}
                  </div>
                </article>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}

function SummaryCard({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: typeof Star;
  label: string;
  value: number;
  sub: string;
}) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
      <div className="flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--text-muted)]">{label}</span>
        <Icon className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
      </div>
      <p className="mt-2 font-display text-3xl font-extrabold font-mono-tabular text-[var(--text)]">
        {value}
      </p>
      <p className="mt-1 text-xs text-[var(--text-muted)]">{sub}</p>
    </div>
  );
}
