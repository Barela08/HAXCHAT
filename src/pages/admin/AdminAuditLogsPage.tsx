import { collection, getDocs } from 'firebase/firestore';
import { RefreshCw, Search } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { db } from '../../lib/firebase';
import type { AdminAuditLog } from '../../lib/types';
import { toDateSafe } from '../../lib/validation';

const PAGE_SIZE = 20;

export function AdminAuditLogsPage() {
  const [logs, setLogs] = useState<AdminAuditLog[]>([]);
  const [queryText, setQueryText] = useState('');
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const snap = await getDocs(collection(db, 'adminAuditLogs'));
      const list = snap.docs
        .map((d) => d.data() as AdminAuditLog)
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
      setLogs(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to fetch audit logs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filtered = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.action.toLowerCase().includes(q) ||
        l.actorEmail.toLowerCase().includes(q) ||
        l.summary.toLowerCase().includes(q) ||
        l.targetId.toLowerCase().includes(q),
    );
  }, [logs, queryText]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const paged = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Audit Logs</h1>
          <p className="text-sm text-[var(--text-muted)]">Append-only trail of sensitive administrator operations (cannot be edited or deleted).</p>
        </div>
        <button
          type="button"
          onClick={() => void loadLogs()}
          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-2)]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-2.5 text-sm text-[var(--danger)]">{error}</p>}

      <div className="relative">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
        <input
          type="search"
          value={queryText}
          onChange={(e) => { setQueryText(e.target.value); setPage(1); }}
          placeholder="Search action, actor email, target ID, or summary…"
          className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-10 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
        />
      </div>

      <div className="overflow-x-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[680px] text-left text-sm">
          <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-2)] text-xs uppercase tracking-wider text-[var(--text-muted)]">
            <tr>
              <th className="px-4 py-3 font-semibold">Timestamp</th>
              <th className="px-4 py-3 font-semibold">Action</th>
              <th className="px-4 py-3 font-semibold">Actor</th>
              <th className="px-4 py-3 font-semibold">Summary</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-subtle)]">
            {paged.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-sm text-[var(--text-muted)]">
                  {loading ? 'Loading audit logs…' : 'No audit entries recorded yet.'}
                </td>
              </tr>
            ) : (
              paged.map((l) => (
                <tr key={l.logId} className="hover:bg-[var(--surface-2)]/40">
                  <td className="px-4 py-3 font-mono-tabular text-xs text-[var(--text-muted)]">
                    {toDateSafe(l.createdAt)?.toLocaleString() || '—'}
                  </td>
                  <td className="px-4 py-3 font-mono-tabular text-xs font-semibold text-[var(--accent)]">
                    {l.action}
                  </td>
                  <td className="px-4 py-3 text-xs text-[var(--text)]">{l.actorEmail}</td>
                  <td className="px-4 py-3 text-xs text-[var(--text-muted)]">{l.summary}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
          <span>
            Page {page} of {totalPages} ({filtered.length} entries)
          </span>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="min-h-[36px] rounded-lg border border-[var(--border)] px-3 font-medium disabled:opacity-40"
            >
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="min-h-[36px] rounded-lg border border-[var(--border)] px-3 font-medium disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
