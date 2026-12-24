import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
} from 'firebase/firestore';
import { FileCheck2, MessageSquareWarning, ShieldCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { sendAndLogEmail } from '../../lib/emailService';
import { db } from '../../lib/firebase';
import { PRIVACY_NOTICE_VERSION } from '../../lib/privacy';
import type {
  DataRightsRequest,
  DataRightsStatus,
  GrievanceRecord,
  GrievanceStatus,
} from '../../lib/types';

export function AdminPrivacyPage() {
  const { user, logAdminAudit } = useAuth();
  const { showToast } = useToast();
  const [tab, setTab] = useState<'requests' | 'grievances'>('requests');
  const [requests, setRequests] = useState<DataRightsRequest[]>([]);
  const [grievances, setGrievances] = useState<GrievanceRecord[]>([]);
  const [noteDrafts, setNoteDrafts] = useState<Record<string, string>>({});
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    const unsubReq = onSnapshot(
      query(collection(db, 'dataRightsRequests'), limit(50)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as DataRightsRequest)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
        setRequests(items);
      },
      (err) => {
        showToast(err.message || 'Unable to load data rights requests.', 'error');
      },
    );
    const unsubGrv = onSnapshot(
      query(collection(db, 'grievances'), limit(50)),
      (snap) => {
        const items = snap.docs
          .map((d) => d.data() as GrievanceRecord)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
        setGrievances(items);
      },
      (err) => {
        showToast(err.message || 'Unable to load grievances.', 'error');
      },
    );
    return () => {
      unsubReq();
      unsubGrv();
    };
  }, [showToast]);

  const updateDataRightsStatus = async (req: DataRightsRequest, status: DataRightsStatus) => {
    if (!user) return;
    const notes = (noteDrafts[req.requestId] ?? req.adminNotes ?? '').trim().slice(0, 1000);
    try {
      await updateDoc(doc(db, 'dataRightsRequests', req.requestId), {
        status,
        adminNotes: notes,
        reviewedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      await logAdminAudit(
        'privacy_request_updated',
        'privacy',
        req.requestId,
        `Set data rights request ${req.requestId} (@${req.username}) to ${status}`,
      );
      showToast(`Request updated to ${status}.`, 'success');
    } catch {
      showToast('Failed to update data rights request.', 'error');
    }
  };

  const updateGrievance = async (g: GrievanceRecord, status: GrievanceStatus) => {
    if (!user) return;
    const replyText = (replyDrafts[g.grievanceId] || '').trim().slice(0, 1000);
    const nextResponses = replyText
      ? [
          ...(g.responses || []),
          {
            authorRole: 'admin' as const,
            authorName: user.email || 'HackifyPro Privacy Team',
            message: replyText,
            createdAtIso: new Date().toISOString(),
          },
        ]
      : g.responses || [];
    try {
      await updateDoc(doc(db, 'grievances', g.grievanceId), {
        status,
        responses: nextResponses,
        reviewedBy: user.uid,
        updatedAt: serverTimestamp(),
      });
      setReplyDrafts((prev) => ({ ...prev, [g.grievanceId]: '' }));
      let emailNote = '';
      if (g.contactEmail) {
        const res = await sendAndLogEmail(user, {
          category: 'complaint_update',
          toEmail: g.contactEmail,
          recipientName: g.username,
          referenceId: g.referenceId,
          subject: g.subject,
          statusLabel: status.replace(/_/g, ' ').toUpperCase(),
          message:
            replyText ||
            `Your complaint (${g.referenceId}) status has been updated to ${status.replace(/_/g, ' ')}.`,
        });
        emailNote = res.sent
          ? ' Email sent.'
          : res.status === 'not_configured'
            ? ' Email logged (SMTP not configured).'
            : ' Email failed.';
      }
      await logAdminAudit(
        'grievance_updated',
        'grievance',
        g.grievanceId,
        `Updated grievance ${g.referenceId} (@${g.username}) to ${status}`,
      );
      showToast(`Grievance ${g.referenceId} updated.${emailNote}`, 'success');
    } catch {
      showToast('Failed to update grievance.', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Privacy &amp; Grievances</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Review DPDP Act, 2023 data rights requests and user grievances. Active notice version:{' '}
            <span className="font-mono-tabular text-[var(--text)]">{PRIVACY_NOTICE_VERSION}</span>
          </p>
        </div>
        <div className="inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs text-[var(--text-muted)]">
          <ShieldCheck className="h-4 w-4 text-[var(--accent)]" />
          No access to private chat keys or contents
        </div>
      </div>

      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => setTab('requests')}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-4 text-sm font-medium ${
            tab === 'requests'
              ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          <FileCheck2 className="h-4 w-4" /> Data Rights ({requests.length})
        </button>
        <button
          type="button"
          onClick={() => setTab('grievances')}
          className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl border px-4 text-sm font-medium ${
            tab === 'grievances'
              ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)]'
          }`}
        >
          <MessageSquareWarning className="h-4 w-4" /> Grievances ({grievances.length})
        </button>
      </div>

      {tab === 'requests' && (
        <div className="space-y-4">
          {requests.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--text-muted)]">
              No data rights requests in queue.
            </div>
          ) : (
            requests.map((r) => (
              <div key={r.requestId} className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[var(--text)]">
                      {r.requestType.replace('_', ' ')} — @{r.username}
                    </p>
                    <p className="font-mono-tabular text-xs text-[var(--text-muted)]">
                      {r.requestId} · {r.email || 'no email'} · {r.createdAt?.toDate?.()?.toLocaleString() || 'Pending'}
                    </p>
                  </div>
                  <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1 text-xs font-medium uppercase text-[var(--accent)]">
                    {r.status.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-sm text-[var(--text-muted)]">{r.details}</p>
                <input
                  type="text"
                  value={noteDrafts[r.requestId] ?? r.adminNotes ?? ''}
                  onChange={(e) => setNoteDrafts((p) => ({ ...p, [r.requestId]: e.target.value }))}
                  placeholder="Response note visible to the user…"
                  className="min-h-[40px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  {(['in_review', 'completed', 'rejected'] as DataRightsStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => void updateDataRightsStatus(r, st)}
                      className="min-h-[36px] rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                    >
                      Mark {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {tab === 'grievances' && (
        <div className="space-y-4">
          {grievances.length === 0 ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center text-sm text-[var(--text-muted)]">
              No grievances in queue.
            </div>
          ) : (
            grievances.map((g) => (
              <div key={g.grievanceId} className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[var(--text)]">
                      {g.subject} — @{g.username}
                    </p>
                    <p className="font-mono-tabular text-xs text-[var(--text-muted)]">
                      Ref: {g.referenceId} · {g.category.replace('_', ' ')} · {g.contactEmail || 'no email'}
                    </p>
                  </div>
                  <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-3 py-1 text-xs font-medium uppercase text-[var(--accent)]">
                    {g.status.replace('_', ' ')}
                  </span>
                </div>
                <p className="text-sm text-[var(--text-muted)]">{g.description}</p>
                {g.responses && g.responses.length > 0 && (
                  <div className="space-y-1.5 rounded-xl bg-[var(--bg)] p-3 text-xs">
                    {g.responses.map((resp, idx) => (
                      <p key={idx} className="text-[var(--text-muted)]">
                        <strong className="text-[var(--text)]">{resp.authorName}:</strong> {resp.message}
                      </p>
                    ))}
                  </div>
                )}
                <textarea
                  rows={2}
                  value={replyDrafts[g.grievanceId] || ''}
                  onChange={(e) => setReplyDrafts((p) => ({ ...p, [g.grievanceId]: e.target.value }))}
                  placeholder="Optional response message appended to grievance history…"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-xs"
                />
                <div className="flex flex-wrap gap-2">
                  {(['acknowledged', 'in_review', 'resolved', 'closed'] as GrievanceStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => void updateGrievance(g, st)}
                      className="min-h-[36px] rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                    >
                      Set {st.replace('_', ' ')}
                    </button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
}
