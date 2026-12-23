import { collection, doc, getDocs, serverTimestamp, updateDoc } from 'firebase/firestore';
import { RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { db } from '../../lib/firebase';
import type { ReportRecord, ReportStatus } from '../../lib/types';

export function AdminReportsPage() {
  const { user, logAdminAudit } = useAuth();
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState<'all' | ReportStatus>('all');
  const [selected, setSelected] = useState<ReportRecord | null>(null);
  const [nextStatus, setNextStatus] = useState<ReportStatus>('reviewing');
  const [notes, setNotes] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadReports = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const snap = await getDocs(collection(db, 'reports'));
      const list = snap.docs
        .map((d) => d.data() as ReportRecord)
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      setReports(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load reports.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadReports();
  }, [loadReports]);

  const filtered = useMemo(() => {
    if (statusFilter === 'all') return reports;
    return reports.filter((r) => r.status === statusFilter);
  }, [reports, statusFilter]);

  const handleSaveTriage = async () => {
    if (!selected || !user) return;
    setSaving(true);
    setMessage(null);
    setError(null);
    try {
      await updateDoc(doc(db, 'reports', selected.reportId), {
        status: nextStatus,
        moderatorNotes: notes.trim().slice(0, 1000),
        reviewedBy: user.uid,
        reviewedAt: serverTimestamp(),
      });
      await logAdminAudit(
        `report_${nextStatus}`,
        'report',
        selected.reportId,
        `Marked report ${selected.reportId} as ${nextStatus}`,
      );
      setMessage(`Report ${selected.reportId} updated to ${nextStatus}.`);
      setSelected(null);
      await loadReports();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update report.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Abuse Reports &amp; Moderation</h1>
          <p className="text-sm text-[var(--text-muted)]">Review user-submitted reports and record moderation outcomes.</p>
        </div>
        <div className="flex gap-2">
          <select
            aria-label="Filter reports by status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | ReportStatus)}
            className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs"
          >
            <option value="all">All statuses</option>
            <option value="open">Open</option>
            <option value="reviewing">Reviewing</option>
            <option value="resolved">Resolved</option>
            <option value="dismissed">Dismissed</option>
          </select>
          <button
            type="button"
            onClick={() => void loadReports()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {message && <p role="status" className="rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-4 py-2.5 text-sm text-[var(--accent)]">{message}</p>}
      {error && <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-2.5 text-sm text-[var(--danger)]">{error}</p>}

      <div className="grid gap-6 lg:grid-cols-12">
        <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] lg:col-span-7">
          <table className="w-full min-w-[520px] text-left text-sm">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-2)] text-xs uppercase tracking-wider text-[var(--text-muted)]">
              <tr>
                <th className="px-4 py-3 font-semibold">Reason</th>
                <th className="px-4 py-3 font-semibold">Target</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 text-right font-semibold">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">
                    {loading ? 'Loading reports…' : 'No reports match this filter.'}
                  </td>
                </tr>
              ) : (
                filtered.map((r) => (
                  <tr key={r.reportId} className="hover:bg-[var(--surface-2)]/50">
                    <td className="px-4 py-3 font-medium text-[var(--text)]">{r.reason}</td>
                    <td className="px-4 py-3 text-xs text-[var(--text-muted)]">
                      {r.targetType}: <span className="font-mono-tabular">{r.targetId.slice(0, 18)}</span>
                    </td>
                    <td className="px-4 py-3">
                      <span className="inline-block rounded-lg bg-[var(--surface-2)] px-2.5 py-1 text-xs font-semibold capitalize">
                        {r.status}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => {
                          setSelected(r);
                          setNextStatus(r.status);
                          setNotes(r.moderatorNotes || '');
                        }}
                        className="min-h-[34px] rounded-lg border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <aside className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 lg:col-span-5">
          {!selected ? (
            <p className="text-sm text-[var(--text-muted)]">Select a report to view details and record a moderation decision.</p>
          ) : (
            <div className="space-y-4">
              <div>
                <h2 className="font-display text-lg font-bold">{selected.reason}</h2>
                <p className="mt-1 font-mono-tabular text-xs text-[var(--text-muted)]">ID: {selected.reportId}</p>
              </div>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5 text-xs leading-relaxed text-[var(--text-muted)]">
                <p><strong className="text-[var(--text)]">Target type:</strong> {selected.targetType}</p>
                <p className="mt-1 break-all"><strong className="text-[var(--text)]">Target ID:</strong> {selected.targetId}</p>
                <p className="mt-1 break-all"><strong className="text-[var(--text)]">Reporter UID:</strong> {selected.reporterUid}</p>
                <p className="mt-2 text-[var(--text)]">{selected.details || 'No additional details provided.'}</p>
              </div>
              <div>
                <label htmlFor="report-status" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Status</label>
                <select
                  id="report-status"
                  value={nextStatus}
                  onChange={(e) => setNextStatus(e.target.value as ReportStatus)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
                >
                  <option value="open">Open</option>
                  <option value="reviewing">Reviewing</option>
                  <option value="resolved">Resolved</option>
                  <option value="dismissed">Dismissed</option>
                </select>
              </div>
              <div>
                <label htmlFor="report-notes" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Moderator Notes</label>
                <textarea
                  id="report-notes"
                  rows={3}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={1000}
                  placeholder="Document reasoning for this outcome…"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
                />
              </div>
              <button
                type="button"
                onClick={() => void handleSaveTriage()}
                disabled={saving}
                className="min-h-[44px] w-full rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
              >
                {saving ? 'Saving Decision…' : 'Save Moderation Decision'}
              </button>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}
