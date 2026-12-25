import { collection, doc, getDoc, getDocs, serverTimestamp, writeBatch } from 'firebase/firestore';
import {
  AlertCircle,
  Ban,
  Database,
  Download,
  Flag,
  LifeBuoy,
  Loader2,
  Mail,
  MessageSquareHeart,
  MessageSquareWarning,
  RefreshCw,
  UserCheck,
  Users,
  UsersRound,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { GeminiAiStatusCard } from '../../components/admin/GeminiAiStatusCard';
import { useAuth } from '../../contexts/AuthContext';
import { useToast } from '../../contexts/ToastContext';
import { db } from '../../lib/firebase';
import {
  DEFAULT_PLATFORM_CONFIG,
  DEFAULT_PWA_CONFIG,
  type Community,
  type PwaConfig,
  type ReportRecord,
  type UserPublicProfile,
} from '../../lib/types';

const STARTER_COMMUNITIES = [
  {
    id: 'hackifypro_official',
    name: 'HackifyPro Official',
    description: 'Official announcements, release notes, and platform updates from HackifyPro.',
    iconColor: '#10B981',
    inviteCode: 'HXPRO1',
  },
  {
    id: 'haxchat_community',
    name: 'HAXCHAT Community',
    description: 'Connect with other HAXCHAT users, share feedback, and get onboarding help.',
    iconColor: '#0EA5E9',
    inviteCode: 'HXCOMM',
  },
  {
    id: 'haxchat_security',
    name: 'Security & Privacy Hub',
    description: 'Best practices for safe QR sharing, browser security, and account protection.',
    iconColor: '#8B5CF6',
    inviteCode: 'HXSAFE',
  },
];

type DateRange = '7d' | '30d' | 'all';

export function AdminDashboardPage() {
  const { user, profile, logAdminAudit } = useAuth();
  const { showToast } = useToast();
  const [users, setUsers] = useState<UserPublicProfile[]>([]);
  const [communities, setCommunities] = useState<Community[]>([]);
  const [reports, setReports] = useState<ReportRecord[]>([]);
  const [pwaConfig, setPwaConfig] = useState<PwaConfig>(DEFAULT_PWA_CONFIG);
  const [extraStats, setExtraStats] = useState({
    feedbackTotal: 0,
    feedbackNew: 0,
    complaintsTotal: 0,
    complaintsOpen: 0,
    supportTotal: 0,
    supportOpen: 0,
    emailsTotal: 0,
    emailsSent: 0,
  });
  const [dateRange, setDateRange] = useState<DateRange>('30d');
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [uRes, cRes, rRes, pRes, fRes, gRes, sRes, eRes] = await Promise.allSettled([
        getDocs(collection(db, 'users')),
        getDocs(collection(db, 'communities')),
        getDocs(collection(db, 'reports')),
        getDoc(doc(db, 'appConfig', 'pwa')),
        getDocs(collection(db, 'feedback')),
        getDocs(collection(db, 'grievances')),
        getDocs(collection(db, 'supportChats')),
        getDocs(collection(db, 'emailLogs')),
      ]);

      if (uRes.status === 'fulfilled') {
        setUsers(uRes.value.docs.map((d) => d.data() as UserPublicProfile));
      } else {
        setError('Unable to load user metrics.');
      }
      if (cRes.status === 'fulfilled') {
        setCommunities(cRes.value.docs.map((d) => d.data() as Community));
      }
      if (rRes.status === 'fulfilled') {
        setReports(rRes.value.docs.map((d) => d.data() as ReportRecord));
      }
      if (pRes.status === 'fulfilled' && pRes.value.exists()) {
        setPwaConfig({ ...DEFAULT_PWA_CONFIG, ...(pRes.value.data() as Partial<PwaConfig>) });
      }

      const fDocs = fRes.status === 'fulfilled' ? fRes.value.docs.map((d) => d.data() as { status?: string }) : [];
      const gDocs = gRes.status === 'fulfilled' ? gRes.value.docs.map((d) => d.data() as { status?: string }) : [];
      const sDocs = sRes.status === 'fulfilled' ? sRes.value.docs.map((d) => d.data() as { status?: string }) : [];
      const eDocs = eRes.status === 'fulfilled' ? eRes.value.docs.map((d) => d.data() as { status?: string }) : [];

      setExtraStats({
        feedbackTotal: fDocs.length,
        feedbackNew: fDocs.filter((x) => x.status === 'new').length,
        complaintsTotal: gDocs.length,
        complaintsOpen: gDocs.filter((x) => x.status !== 'resolved' && x.status !== 'closed').length,
        supportTotal: sDocs.length,
        supportOpen: sDocs.filter((x) => x.status !== 'resolved').length,
        emailsTotal: eDocs.length,
        emailsSent: eDocs.filter((x) => x.status === 'sent').length,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load dashboard metrics.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleSeedStarterData = async () => {
    if (!user || !user.emailVerified) {
      showToast('Sign in with a verified admin account first.', 'error');
      return;
    }
    setSeeding(true);
    setError(null);
    let createdCount = 0;

    try {
      const uid = user.uid;
      const adminUsername = profile?.username || 'hackifypro_admin';
      const adminDisplayName = profile?.displayName || 'HackifyPro Admin';

      const configBatch = writeBatch(db);
      const [pwaSnap, platformSnap] = await Promise.all([
        getDoc(doc(db, 'appConfig', 'pwa')),
        getDoc(doc(db, 'appConfig', 'platform')),
      ]);

      if (!pwaSnap.exists()) {
        configBatch.set(doc(db, 'appConfig', 'pwa'), {
          ...DEFAULT_PWA_CONFIG,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
        createdCount++;
      }
      if (!platformSnap.exists()) {
        configBatch.set(doc(db, 'appConfig', 'platform'), {
          ...DEFAULT_PLATFORM_CONFIG,
          updatedBy: uid,
          updatedAt: serverTimestamp(),
        });
        createdCount++;
      }
      if (createdCount > 0) {
        await configBatch.commit();
      }

      for (const item of STARTER_COMMUNITIES) {
        const commRef = doc(db, 'communities', item.id);
        const existing = await getDoc(commRef);
        if (existing.exists()) continue;

        const batch = writeBatch(db);
        batch.set(commRef, {
          communityId: item.id,
          name: item.name,
          description: item.description,
          iconColor: item.iconColor,
          ownerUid: uid,
          isPublic: true,
          inviteCode: item.inviteCode,
          memberCount: 1,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'communities', item.id, 'members', uid), {
          uid,
          username: adminUsername,
          displayName: adminDisplayName,
          role: 'owner',
          joinedAt: serverTimestamp(),
        });
        batch.set(doc(db, 'communities', item.id, 'channels', `${item.id}_ann`), {
          channelId: `${item.id}_ann`,
          name: 'announcements',
          description: 'Official updates from HackifyPro administrators.',
          type: 'announcement',
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
        batch.set(doc(db, 'communities', item.id, 'channels', `${item.id}_gen`), {
          channelId: `${item.id}_gen`,
          name: 'general',
          description: 'Community discussion channel.',
          type: 'subgroup',
          createdBy: uid,
          createdAt: serverTimestamp(),
        });
        await batch.commit();
        createdCount++;
      }

      if (createdCount > 0) {
        await logAdminAudit(
          'seed_starter_data',
          'platform',
          'starter_bundle',
          `Initialized ${createdCount} missing starter record(s) (platform configs & official HackifyPro communities).`,
        );
        showToast(`Added ${createdCount} starter record(s) to Firestore.`);
      } else {
        showToast('Starter configs and official communities already exist.');
      }

      await loadData();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to seed starter data.';
      setError(msg);
      showToast(msg, 'error');
    } finally {
      setSeeding(false);
    }
  };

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
      { label: 'Feedback', value: extraStats.feedbackTotal, color: '#34D399' },
      { label: 'Complaints', value: extraStats.complaintsTotal, color: '#FB7185' },
      { label: 'Support Chats', value: extraStats.supportTotal, color: '#A78BFA' },
      { label: 'Emails Logged', value: extraStats.emailsTotal, color: '#38BDF8' },
    ],
    [metrics, communities.length, extraStats],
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

      {/* Quick Operations Row */}
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Link
          to="/admin/support"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 transition hover:border-[var(--accent)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">Support Chats</span>
            <LifeBuoy className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold font-mono-tabular text-[var(--text)]">
            {extraStats.supportOpen}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{extraStats.supportTotal} total threads →</p>
        </Link>
        <Link
          to="/admin/feedback"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 transition hover:border-[var(--accent)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">Feedback</span>
            <MessageSquareHeart className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold font-mono-tabular text-[var(--text)]">
            {extraStats.feedbackNew}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{extraStats.feedbackTotal} total · review →</p>
        </Link>
        <Link
          to="/admin/feedback"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 transition hover:border-[var(--accent)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">Complaints</span>
            <MessageSquareWarning className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold font-mono-tabular text-[var(--text)]">
            {extraStats.complaintsOpen}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{extraStats.complaintsTotal} total · manage →</p>
        </Link>
        <Link
          to="/admin/emails"
          className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 transition hover:border-[var(--accent)]"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-[var(--text-muted)]">Email Logs</span>
            <Mail className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
          </div>
          <p className="mt-2 font-display text-2xl font-extrabold font-mono-tabular text-[var(--text)]">
            {extraStats.emailsTotal}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">{extraStats.emailsSent} delivered →</p>
        </Link>
      </section>

      {/* Gemini AI Support Live Status */}
      <GeminiAiStatusCard showSupportLink />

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

      {/* Explicit Admin Starter Data Setup */}
      <section className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:flex-row sm:items-center sm:justify-between">
        <div className="space-y-1">
          <h2 className="flex items-center gap-2 font-display text-base font-bold">
            <Database className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
            Starter Database Records
          </h2>
          <p className="text-xs leading-relaxed text-[var(--text-muted)]">
            One-click idempotent setup that adds missing PWA/Platform configs and 3 official HackifyPro public communities (<strong className="text-[var(--text)]">HackifyPro Official</strong>, <strong className="text-[var(--text)]">HAXCHAT Community</strong>, <strong className="text-[var(--text)]">Security &amp; Privacy Hub</strong>). Existing records are never overwritten.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void handleSeedStarterData()}
          disabled={seeding || loading}
          className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
        >
          {seeding && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
          {seeding ? 'Seeding…' : 'Seed Starter Data'}
        </button>
      </section>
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
