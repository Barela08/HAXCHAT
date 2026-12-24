import { collection, getCountFromServer, getDocs, limit, query } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  Cloud,
  Database,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { db } from '../../lib/firebase';
import { syncAllFirebaseToSupabase, type TableSyncResult } from '../../lib/supabaseMirror';

interface HybridStatusResponse {
  supabaseConfigured: boolean;
  secretKeySource?: string;
  secretKeyFormat?: 'missing' | 'legacy_jwt' | 'sb_secret' | 'sb_publishable' | 'other';
  rtdbConfigured: boolean;
  cronConfigured: boolean;
  bucket: string;
  storageAccessible: boolean;
  storageError?: string | null;
  missingEnv: string[];
  counts: Record<string, number | null>;
  tableErrors?: Record<string, string>;
}

interface MirrorRowMeta {
  label: string;
  firebasePath: string;
  supabaseTable: string;
  countableCollection?: string;
}

const MIRROR_ROWS: MirrorRowMeta[] = [
  { label: 'Users', firebasePath: 'users', supabaseTable: 'users', countableCollection: 'users' },
  { label: 'User Private Info', firebasePath: 'users/{uid}/private', supabaseTable: 'user_private_info' },
  { label: 'Usernames', firebasePath: 'usernames', supabaseTable: 'usernames', countableCollection: 'usernames' },
  { label: 'User Chats Inbox', firebasePath: 'users/{uid}/chats', supabaseTable: 'user_chats' },
  { label: 'Blocked Users', firebasePath: 'users/{uid}/blocks', supabaseTable: 'blocks' },
  { label: 'Linked Devices', firebasePath: 'users/{uid}/linkedDevices', supabaseTable: 'linked_devices' },
  { label: 'Device Pairing', firebasePath: 'devicePairingSessions', supabaseTable: 'device_pairing_sessions' },
  { label: 'Chats', firebasePath: 'conversations', supabaseTable: 'chats', countableCollection: 'conversations' },
  { label: 'Participants', firebasePath: 'conversations/{cid}.participants', supabaseTable: 'conversation_participants' },
  { label: 'Messages', firebasePath: 'conversations/{cid}/messages', supabaseTable: 'messages' },
  { label: 'Updates (24h Stories)', firebasePath: 'stories', supabaseTable: 'updates', countableCollection: 'stories' },
  { label: 'Calls', firebasePath: 'calls', supabaseTable: 'calls', countableCollection: 'calls' },
  { label: 'Communities', firebasePath: 'communities', supabaseTable: 'communities', countableCollection: 'communities' },
  { label: 'Community Members', firebasePath: 'communities/{cid}/members', supabaseTable: 'community_members' },
  { label: 'Community Channels', firebasePath: 'communities/{cid}/channels', supabaseTable: 'community_channels' },
  { label: 'Channel Messages', firebasePath: 'communities/{cid}/channels/{ch}/messages', supabaseTable: 'channel_messages' },
  { label: 'Reports', firebasePath: 'reports', supabaseTable: 'reports', countableCollection: 'reports' },
  { label: 'Admins', firebasePath: 'admins', supabaseTable: 'admins', countableCollection: 'admins' },
  { label: 'Admin Audit Logs', firebasePath: 'adminAuditLogs', supabaseTable: 'admin_audit_logs', countableCollection: 'adminAuditLogs' },
  { label: 'App Config', firebasePath: 'appConfig', supabaseTable: 'app_config', countableCollection: 'appConfig' },
  { label: 'Support Chats', firebasePath: 'supportChats', supabaseTable: 'support_chats', countableCollection: 'supportChats' },
  { label: 'Support Messages', firebasePath: 'supportChats/{uid}/messages', supabaseTable: 'support_messages' },
  { label: 'User Consent', firebasePath: 'users/{uid}/consent', supabaseTable: 'user_consent' },
  { label: 'Data Rights', firebasePath: 'dataRightsRequests', supabaseTable: 'data_rights_requests', countableCollection: 'dataRightsRequests' },
  { label: 'Grievances / Complaints', firebasePath: 'grievances', supabaseTable: 'grievances', countableCollection: 'grievances' },
  { label: 'Phone Index', firebasePath: 'phoneIndex', supabaseTable: 'phone_index' },
  { label: 'Feedback', firebasePath: 'feedback', supabaseTable: 'feedback', countableCollection: 'feedback' },
  { label: 'Email Logs', firebasePath: 'emailLogs', supabaseTable: 'email_logs', countableCollection: 'emailLogs' },
];

export function AdminDatabaseSyncPage() {
  const { user, logAdminAudit } = useAuth();
  const { showToast } = useToast();

  const [status, setStatus] = useState<HybridStatusResponse | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [firebaseCounts, setFirebaseCounts] = useState<Record<string, number | null>>({});
  const [syncing, setSyncing] = useState(false);
  const [syncProgress, setSyncProgress] = useState('');
  const [syncResults, setSyncResults] = useState<Record<string, TableSyncResult>>({});
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const loadFirebaseCounts = useCallback(async () => {
    const countable = MIRROR_ROWS.filter((r) => Boolean(r.countableCollection));
    const entries = await Promise.all(
      countable.map(async (row): Promise<[string, number | null]> => {
        const colName = row.countableCollection!;
        try {
          const snap = await getCountFromServer(collection(db, colName));
          return [row.supabaseTable, snap.data().count];
        } catch {
          try {
            const fallback = await getDocs(query(collection(db, colName), limit(500)));
            return [row.supabaseTable, fallback.size];
          } catch {
            return [row.supabaseTable, null];
          }
        }
      }),
    );
    setFirebaseCounts(Object.fromEntries(entries));
  }, []);

  const loadStatus = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setStatusError(null);
    try {
      const token = await user.getIdToken();
      const [statusRes] = await Promise.all([
        fetch('/api/hybrid/status', {
          headers: { Authorization: `Bearer ${token}` },
        }),
        loadFirebaseCounts(),
      ]);

      if (!statusRes.ok) {
        setStatus(null);
        setStatusError(
          statusRes.status === 404
            ? 'Hybrid status endpoint is not available on this host yet. Redeploy after pushing the latest build.'
            : `Unable to load database sync status (HTTP ${statusRes.status}).`,
        );
        return;
      }

      const data = (await statusRes.json()) as HybridStatusResponse;
      setStatus(data);
    } catch (err) {
      setStatus(null);
      setStatusError(err instanceof Error ? err.message : 'Unable to reach sync status service.');
    } finally {
      setLoading(false);
    }
  }, [user, loadFirebaseCounts]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSyncAll = async () => {
    if (!user || syncing || !status?.supabaseConfigured) return;
    setSyncing(true);
    setSyncProgress('Starting Firebase → Supabase mirror…');
    try {
      const results = await syncAllFirebaseToSupabase(user, (msg, partial) => {
        setSyncProgress(msg);
        const mapped: Record<string, TableSyncResult> = {};
        for (const item of partial) mapped[item.table] = item;
        setSyncResults(mapped);
      });

      const mapped: Record<string, TableSyncResult> = {};
      let syncedRows = 0;
      let errorCount = 0;
      for (const item of results) {
        mapped[item.table] = item;
        syncedRows += item.syncedCount;
        if (item.status === 'error') errorCount += 1;
      }
      setSyncResults(mapped);
      setLastSyncedAt(new Date().toLocaleTimeString());

      await logAdminAudit(
        'hybrid_sync',
        'platform',
        'supabase_mirror',
        `Synced ${syncedRows} records across ${results.length} tables from Firebase to Supabase (${errorCount} error(s))`,
      );

      if (errorCount > 0) {
        showToast(
          `Synced ${syncedRows} rows with ${errorCount} table issue(s). Check the table below.`,
          'error',
        );
      } else {
        showToast(`Successfully mirrored ${syncedRows} records to Supabase.`, 'success');
      }

      await loadStatus();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sync failed. Please try again.', 'error');
    } finally {
      setSyncing(false);
      setSyncProgress('');
    }
  };

  const summary = useMemo(() => {
    const firebaseTotal = Object.values(firebaseCounts).reduce<number>(
      (acc, v) => acc + (typeof v === 'number' ? v : 0),
      0,
    );
    const supabaseTotal = status?.counts
      ? Object.values(status.counts).reduce<number>((acc, v) => acc + (typeof v === 'number' ? v : 0), 0)
      : 0;
    const syncedTables = status?.counts
      ? MIRROR_ROWS.filter((r) => status.counts[r.supabaseTable] !== null && status.counts[r.supabaseTable] !== undefined).length
      : 0;
    return { firebaseTotal, supabaseTotal, syncedTables };
  }, [firebaseCounts, status]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight text-[var(--text)]">
            Database &amp; Sync
          </h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">
            Dual Firebase &amp; Supabase architecture across all 28 HAXCHAT collections with automatic failover.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || syncing}
            onClick={() => void loadStatus()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            disabled={loading || syncing || !status?.supabaseConfigured}
            onClick={() => void handleSyncAll()}
            className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {syncing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <ArrowRightLeft className="h-4 w-4" />
            )}
            {syncing ? 'Syncing…' : 'Sync All Firebase → Supabase'}
          </button>
        </div>
      </div>

      {statusError && (
        <div className="flex items-start gap-3 rounded-2xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-4 text-sm text-[var(--danger)]">
          <XCircle className="mt-0.5 h-5 w-5 shrink-0" />
          <span>{statusError}</span>
        </div>
      )}

      {!loading && status && !status.supabaseConfigured && (
        <div className="flex items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-[var(--text)]">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
          <div className="space-y-1.5">
            <p className="font-semibold text-amber-300">Supabase server connection is pending setup</p>
            <p className="text-[var(--text-muted)]">
              The app continues running normally on Firebase with zero interruption. To activate dual-sync and Supabase
              mirroring, run <span className="font-mono text-xs text-[var(--text)]">supabase/schema.sql</span> in your
              Supabase SQL Editor and configure these server environment variables in Vercel:
            </p>
            {status.missingEnv.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-1">
                {status.missingEnv.map((name) => (
                  <span
                    key={name}
                    className="rounded-lg border border-amber-500/40 bg-[var(--surface)] px-2.5 py-1 font-mono text-xs font-semibold text-amber-300"
                  >
                    {name}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {!loading && status && status.supabaseConfigured && summary.syncedTables === 0 && (() => {
        const sampleErr = status.tableErrors?.users || status.storageError || '';
        const isKeyError = /rejected|invalid api key|unregistered api key|invalid compact jws|invalid jwt|sb_publishable|authorization/i.test(sampleErr);
        return (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-[var(--text)]">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
            <div className="space-y-1">
              <p className="font-semibold text-amber-300">
                {isKeyError
                  ? `Supabase rejected ${status.secretKeySource || 'SUPABASE_SECRET_KEY'} (format: ${status.secretKeyFormat || 'unknown'})`
                  : `Supabase tables not created yet (0/${MIRROR_ROWS.length} reachable)`}
              </p>
              {isKeyError ? (
                <p className="text-[var(--text-muted)]">
                  Open Vercel → <span className="font-semibold text-[var(--text)]">Environment Variables</span> and verify{' '}
                  <span className="font-mono text-xs text-[var(--text)]">SUPABASE_SECRET_KEY</span> matches the active Secret key (
                  <span className="font-mono text-xs text-[var(--text)]">sb_secret_...</span>) or Legacy{' '}
                  <span className="font-mono text-xs text-[var(--text)]">service_role</span> JWT (
                  <span className="font-mono text-xs text-[var(--text)]">eyJ...</span>) from the exact same Supabase project as{' '}
                  <span className="font-mono text-xs text-[var(--text)]">SUPABASE_URL</span>, then redeploy.
                </p>
              ) : (
                <p className="text-[var(--text-muted)]">
                  Open your Supabase Dashboard → <span className="font-semibold text-[var(--text)]">SQL Editor</span>, paste
                  and run <span className="font-mono text-xs text-[var(--text)]">supabase/schema.sql</span>, then click{' '}
                  <span className="font-semibold text-[var(--text)]">Refresh</span> and{' '}
                  <span className="font-semibold text-[var(--text)]">Sync All Firebase → Supabase</span>.
                </p>
              )}
              {sampleErr && (
                <p className="pt-1 font-mono text-xs text-amber-200/90">
                  Sample error: {sampleErr}
                </p>
              )}
            </div>
          </div>
        );
      })()}

      {syncing && syncProgress && (
        <div className="flex items-center gap-3 rounded-2xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-4 py-3 text-sm text-[var(--text)]">
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-[var(--accent)]" />
          <span>{syncProgress}</span>
        </div>
      )}

      {/* Status Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <StatusCard
          icon={<Cloud className="h-4 w-4" />}
          title="Cloud Firestore"
          ok={true}
          label="Connected"
          sub={`${summary.firebaseTotal} tracked docs`}
        />
        <StatusCard
          icon={<Database className="h-4 w-4" />}
          title="Firebase RTDB"
          ok={Boolean(status?.rtdbConfigured)}
          label={statusError ? 'Unavailable' : status?.rtdbConfigured ? 'Configured' : 'Env Pending'}
          sub={statusError ? 'Check API status' : status?.rtdbConfigured ? 'Dual-write active' : 'Set FIREBASE_DATABASE_URL'}
        />
        <StatusCard
          icon={<Database className="h-4 w-4" />}
          title="Supabase DB"
          ok={Boolean(status?.supabaseConfigured)}
          label={statusError ? 'Unavailable' : status?.supabaseConfigured ? 'Connected' : 'Env Pending'}
          sub={
            statusError
              ? 'Check API status'
              : status?.supabaseConfigured
                ? `${summary.supabaseTotal} mirrored rows`
                : 'Fallback to Firebase'
          }
        />
        <StatusCard
          icon={<HardDrive className="h-4 w-4" />}
          title="Media Storage"
          ok={Boolean(status?.storageAccessible)}
          label={statusError ? 'Unavailable' : status?.storageAccessible ? 'Ready' : status?.supabaseConfigured ? 'Bucket Error' : 'Pending'}
          sub={status?.storageError || status?.bucket || 'haxchat-media'}
        />
        <StatusCard
          icon={<Clock className="h-4 w-4" />}
          title="24h Cleanup Cron"
          ok={Boolean(status?.cronConfigured)}
          label={statusError ? 'Unavailable' : status?.cronConfigured ? 'Protected' : 'Set CRON_SECRET'}
          sub="Daily story expiry"
        />
      </div>

      {/* Collection Mirror Table */}
      <section className="overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)]">
        <div className="flex flex-col gap-2 border-b border-[var(--border-subtle)] px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text)]">
              28-Table Mirror Overview
            </h2>
            <p className="text-xs text-[var(--text-muted)]">
              Side-by-side record counts between Firebase collections and Supabase PostgreSQL tables.
              {lastSyncedAt ? ` Last sync run at ${lastSyncedAt}.` : ''}
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 self-start rounded-lg border border-[var(--border)] bg-[var(--surface-2)] px-2.5 py-1 text-xs font-medium text-[var(--text-muted)] sm:self-auto">
            <ShieldCheck className="h-3.5 w-3.5 text-[var(--accent)]" />
            {status?.supabaseConfigured ? `${summary.syncedTables}/28 tables reachable` : 'RLS enforced in schema.sql'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[680px] text-left text-sm">
            <thead className="border-b border-[var(--border-subtle)] bg-[var(--surface-2)] text-xs font-semibold uppercase tracking-wide text-[var(--text-muted)]">
              <tr>
                <th className="px-5 py-3">Collection</th>
                <th className="px-4 py-3">Supabase Table</th>
                <th className="px-4 py-3 text-right">Firebase</th>
                <th className="px-4 py-3 text-right">Supabase</th>
                <th className="px-5 py-3 text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border-subtle)]">
              {MIRROR_ROWS.map((row) => {
                const fbCount = firebaseCounts[row.supabaseTable];
                const sbCount = status?.counts?.[row.supabaseTable];
                const syncResult = syncResults[row.supabaseTable];

                let badgeLabel = 'Pending';
                let badgeClass = 'border-amber-500/35 bg-amber-500/10 text-amber-300';

                if (syncResult?.status === 'error') {
                  badgeLabel = 'Error';
                  badgeClass = 'border-[var(--danger)]/40 bg-[var(--danger-bg)] text-[var(--danger)]';
                } else if (syncResult?.status === 'synced') {
                  badgeLabel = `Synced (${syncResult.syncedCount})`;
                  badgeClass = 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]';
                } else if (status?.supabaseConfigured) {
                  if (sbCount === null || sbCount === undefined) {
                    badgeLabel = 'Run schema.sql';
                    badgeClass = 'border-amber-500/35 bg-amber-500/10 text-amber-300';
                  } else if (typeof fbCount === 'number' && sbCount >= fbCount) {
                    badgeLabel = fbCount === 0 && sbCount === 0 ? 'Empty' : 'Synced';
                    badgeClass =
                      fbCount === 0 && sbCount === 0
                        ? 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]'
                        : 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]';
                  } else if (sbCount === 0 && (fbCount === null || fbCount === undefined)) {
                    badgeLabel = 'Empty';
                    badgeClass = 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text-muted)]';
                  } else if (sbCount > 0) {
                    badgeLabel = 'Synced';
                    badgeClass = 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]';
                  } else {
                    badgeLabel = 'Needs Sync';
                    badgeClass = 'border-amber-500/35 bg-amber-500/10 text-amber-300';
                  }
                }

                return (
                  <tr key={row.supabaseTable} className="transition hover:bg-[var(--surface-2)]/50">
                    <td className="px-5 py-3">
                      <p className="font-medium text-[var(--text)]">{row.label}</p>
                      <p className="font-mono text-[11px] text-[var(--text-muted)]">{row.firebasePath}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-[var(--text-muted)]">
                      {row.supabaseTable}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[var(--text)]">
                      {typeof fbCount === 'number' ? fbCount : '—'}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-[var(--text)]">
                      {typeof sbCount === 'number' ? sbCount : '—'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <span
                        title={syncResult?.error || status?.tableErrors?.[row.supabaseTable]}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-semibold ${badgeClass}`}
                      >
                        {badgeLabel}
                      </span>
                      {syncResult?.status === 'error' && syncResult.error && (
                        <p className="mt-1 max-w-[260px] ml-auto truncate font-mono text-[10px] text-[var(--danger)]/90">
                          {syncResult.error}
                        </p>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Setup Summary Card */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-sm font-bold text-[var(--text)]">Hybrid Failover Setup Checklist</h2>
        <ul className="mt-3 space-y-2 text-xs leading-relaxed text-[var(--text-muted)]">
          <li>
            1. Open your Supabase SQL Editor and run <span className="font-mono text-[var(--text)]">supabase/schema.sql</span>{' '}
            to create all 28 tables, RLS policies, the <span className="font-mono text-[var(--text)]">haxchat-media</span>{' '}
            bucket, and the <span className="font-mono text-[var(--text)]">active_updates</span> view (safe to re-run).
          </li>
          <li>
            2. Add <span className="font-mono text-[var(--text)]">SUPABASE_URL</span>,{' '}
            <span className="font-mono text-[var(--text)]">SUPABASE_SECRET_KEY</span> (server-only),{' '}
            <span className="font-mono text-[var(--text)]">VITE_SUPABASE_URL</span>,{' '}
            <span className="font-mono text-[var(--text)]">VITE_SUPABASE_PUBLISHABLE_KEY</span>,{' '}
            <span className="font-mono text-[var(--text)]">FIREBASE_DATABASE_URL</span>,{' '}
            <span className="font-mono text-[var(--text)]">VITE_FIREBASE_DATABASE_URL</span>, and{' '}
            <span className="font-mono text-[var(--text)]">CRON_SECRET</span> in Vercel Environment Variables.
          </li>
          <li>
            3. Redeploy on Vercel, return here, and click{' '}
            <strong className="text-[var(--text)]">Sync All Firebase → Supabase</strong> to backfill existing data.
            Runtime reads/writes automatically fall over between Firebase and Supabase using{' '}
            <span className="font-mono text-[var(--text)]">src/lib/dataService.js</span>.
          </li>
        </ul>
      </section>
    </div>
  );
}

function StatusCard({
  icon,
  title,
  ok,
  label,
  sub,
}: {
  icon: React.ReactNode;
  title: string;
  ok: boolean;
  label: string;
  sub: string;
}) {
  return (
    <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4">
      <div className="flex items-center justify-between text-[var(--text-muted)]">
        <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
          {icon}
          {title}
        </span>
        {ok ? (
          <CheckCircle2 className="h-4 w-4 text-[var(--accent)]" />
        ) : (
          <AlertTriangle className="h-4 w-4 text-amber-400" />
        )}
      </div>
      <p className={`mt-2 font-display text-base font-bold ${ok ? 'text-[var(--text)]' : 'text-amber-300'}`}>
        {label}
      </p>
      <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">{sub}</p>
    </div>
  );
}
