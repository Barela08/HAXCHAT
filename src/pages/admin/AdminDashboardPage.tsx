import { collection, doc, getDoc, getDocs } from 'firebase/firestore';
import {
  AlertCircle,
  Ban,
  Download,
  Flag,
  RefreshCw,
  UserCheck,
  Users,
  UsersRound,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { db } from '../../lib/firebase';
import { DEFAULT_PWA_CONFIG, type Community, type PwaConfig, type ReportRecord, type UserPublicProfile } from '../../lib/types';

type DateRange = '7d' | '30d' | 'all';

export function AdminDashboardPage() {
  const [users, setUsers] = useState<UserPublicProfile[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [pwaConfig, setPwaConfig] = useState<PwaConfig>(DEFAULT_PWA_CONFIG);
  const [dateRange, setDateRange] = useState<DateRange>('30d');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [uSnap, cSnap, rSnap, pSnap] = await Promise.all([
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'communities')),
        getDocs(collection(db, 'reports')),
        getDoc(doc(db, 'appConfig', 'pwa')),
      ]);
      setUsers(uSnap.docs.map((d) => d.data() as UserPublicProfile));
      setCommunities(cSnap.docs.map((d) => d.data() as Community));
      setReports(rSnap.docs.map((d) => d.data() as ReportRecord));
      if (pSnap.exists()) {
        setPwaConfig({ ...DEFAULT_PWA_CONFIG, ...(pSnap.data() as Partial<PwaConfig>) });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const metrics = useMemo(() => {
    const now = Date.now();
    const cutoff =
      dateRange === '7d'
        ? now - 7 * 86_400_000
        : dateRange === '30d'
          ? now - 30 * 86_400_000
          : 0;

    const totalUsers = users.length;
    const verifiedUsers = users.filter((u) => u.adminVerified).length;
    const activeUsers = users.filter((u) => u.accountStatus === 'active').length;
    const suspendedUsers = users.filter((u) => u.accountStatus !== 'active').length;
    const newRegistrations = users.filter((u) => {
      const ms = u.createdAt?.toMillis?.() ?? 0;
      return cutoff === 0 || ms >= cutoff;
    }).length;
    const openReports = reports.filter((r) => r.status === 'open' || r.status === 'reviewing').length;

    return { totalUsers, verifiedUsers, activeUsers, suspendedUsers, newRegistrations, openReports };
  }, [users, reports, dateRange]);

  const chartData = useMemo(
    () => [
      { label: 'Active', value: metrics.activeUsers, color: 'var(--accent)' },
      { label: 'Verified', value: metrics.verifiedUsers, color: 'var(--accent-2)' },
      { label: 'Suspended/Ban', value: metrics.suspendedUsers, color: 'var(--danger)' },
      { label: 'Communities', value: communities.length, color: '#60A5FA' },
      { label: 'Open Reports', value: metrics.openReports, color: '#F59E0B' },
    ],
    [metrics, communities.length],
  );

  const maxChartVal = Math.max(1, ...chartData.map((d) => d.value));

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight">Dashboard Overview</h1>
          <p className="text-sm text-[var(--text-muted)]">
            Live metrics fetched directly from Cloud Firestore — zero placeholder counts.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Registration date range"
            value={dateRange}
            onChange={(e) => setDateRange(e.target.value as DateRange)}
            className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-medium"
          >
            <option value="7d">Last 7 days</option>
            <option value="30d">Last 30 days</option>
            <option value="all">All time</option>
          </select>
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold hover:bg-[var(--surface-2)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-start gap-2.5 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3.5 text-sm text-[var(--danger)]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={Users} label="Registered Users" value={metrics.totalUsers} sub={`${metrics.newRegistrations} in selected range`} />
        <StatCard icon={UserCheck} label="Active / Admin-Verified" value={metrics.activeUsers} sub={`${metrics.verifiedUsers} marked verified`} />
        <StatCard icon={Ban} label="Suspended / Banned" value={metrics.suspendedUsers} sub="Restricted accounts" />
        <StatCard icon={Flag} label="Open Reports" value={metrics.openReports} sub={`${reports.length} total reports`} />
      </section>

      {/* Secondary Row: Bar Chart + Communities/PWA */}
      <div className="grid gap-6 lg:grid-cols-12">
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 lg:col-span-7">
          <h2 className="font-display text-base font-bold">Platform Distribution</h2>
          <p className="mt-0.5 text-xs text-[var(--text-muted)]">Real-time record counts across HAXCHAT collections.</p>
          <div className="mt-5 space-y-3.5" role="img" aria-label="Bar chart of live platform counts">
            {chartData.map((bar) => (
              <div key={bar.label} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[var(--text)]">{bar.label}</span>
                  <span className="font-mono-tabular text-[var(--text-muted)]">{bar.value}</span>
                </div>
                <div className="h-3 w-full overflow-hidden rounded-full bg-[var(--bg)]">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.max(bar.value > 0 ? 6 : 0, Math.round((bar.value / maxChartVal) * 100))}%`,
                      backgroundColor: bar.color,
                    }}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="space-y-4 lg:col-span-5">
          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <UsersRound className="h-5 w-5 text-[var(--accent-2)]" aria-hidden="true" />
                <h2 className="font-display text-base font-bold">Communities</h2>
              </div>
              <Link to="/admin/communities" className="text-xs font-semibold text-[var(--accent)] hover:underline">
                Manage
              </Link>
            </div>
            <p className="mt-3 font-display text-3xl font-extrabold font-mono-tabular">{communities.length}</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              {communities.filter((c) => c.isPublic).length} public · {communities.filter((c) => !c.isPublic).length} private
            </p>
          </div>

          <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Download className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
                <h2 className="font-display text-base font-bold">PWA Release</h2>
              </div>
              <Link to="/admin/pwa" className="text-xs font-semibold text-[var(--accent)] hover:underline">
                Configure
              </Link>
            </div>
            <p className="mt-3 font-display text-2xl font-extrabold font-mono-tabular">v{pwaConfig.version}</p>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              Install prompt: {pwaConfig.installEnabled !== false ? 'Enabled' : 'Paused'}
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  sub,
}: {
  icon: typeof Users;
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
