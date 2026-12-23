import { doc, onSnapshot } from 'firebase/firestore';
import QRCode from 'qrcode';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  HelpCircle,
  Info,
  Monitor,
  Share2,
  Smartphone,
  TabletSmartphone,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { ThemeToggle } from '../components/ThemeToggle';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { db } from '../lib/firebase';
import { DEFAULT_PWA_CONFIG, type PwaConfig } from '../lib/types';

type PlatformTab = 'android' | 'ios' | 'desktop';

function detectInitialPlatform(): PlatformTab {
  if (typeof navigator === 'undefined') return 'desktop';
  const ua = navigator.userAgent.toLowerCase();
  if (/iphone|ipad|ipod/.test(ua)) return 'ios';
  if (/android/.test(ua)) return 'android';
  return 'desktop';
}

export function InstallCenterPage() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [config, setConfig] = useState<PwaConfig>(DEFAULT_PWA_CONFIG);
  const [activeTab, setActiveTab] = useState<PlatformTab>(() => detectInitialPlatform());
  const [installFeedback, setInstallFeedback] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [installQrUrl, setInstallQrUrl] = useState<string>('');

  const shareUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/haxchatinstall`
      : 'https://haxchat.nileshbarela.site/haxchatinstall';

  useEffect(() => {
    QRCode.toDataURL(shareUrl, {
      width: 220,
      margin: 2,
      color: { dark: '#080D0B', light: '#FFFFFF' },
    })
      .then(setInstallQrUrl)
      .catch(() => {});
  }, [shareUrl]);

  const handleCopyInstallUrl = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      setInstallFeedback(`Copy this link and open in Chrome or Safari: ${shareUrl}`);
    }
  };

  const handleShareInstallUrl = async () => {
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Install ${config.appName}`,
          text: `Download and install ${config.appName} directly — no login required.`,
          url: shareUrl,
        });
        return;
      }
    } catch {
      // fall through to copy
    }
    await handleCopyInstallUrl();
  };

  useEffect(() => {
    const unsub = onSnapshot(
      doc(db, 'appConfig', 'pwa'),
      (snap) => {
        if (snap.exists()) {
          setConfig({ ...DEFAULT_PWA_CONFIG, ...(snap.data() as Partial<PwaConfig>) });
        }
      },
      () => {
        // Silently keep defaults if config document has not been published yet
      },
    );
    return unsub;
  }, []);

  const handleInstall = async () => {
    setInstallFeedback(null);
    if (!isInstallable) {
      setInstallFeedback(
        isIOS
          ? 'On iPhone and iPad, tap Share in Safari and select "Add to Home Screen".'
          : 'Follow the step-by-step instructions below to install HAXCHAT from your browser menu.',
      );
      return;
    }
    const accepted = await install();
    if (accepted) {
      setInstallFeedback('HAXCHAT installation started. Launch it from your home screen or applications menu.');
    } else {
      setInstallFeedback('Installation prompt dismissed. You can install anytime from this page or your browser menu.');
    }
  };

  const instructionsMap: Record<PlatformTab, string> = {
    android: config.androidInstructions || DEFAULT_PWA_CONFIG.androidInstructions || '',
    ios: config.iosInstructions || DEFAULT_PWA_CONFIG.iosInstructions || '',
    desktop: config.desktopInstructions || DEFAULT_PWA_CONFIG.desktopInstructions || '',
  };

  const platformTabs: { id: PlatformTab; label: string; icon: typeof Smartphone }[] = [
    { id: 'android', label: 'Android', icon: Smartphone },
    { id: 'ios', label: 'iPhone & iPad', icon: TabletSmartphone },
    { id: 'desktop', label: 'Windows / macOS / Linux', icon: Monitor },
  ];

  return (
    <div className="flex min-h-[100dvh] flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 border-b border-[var(--border-subtle)] bg-[var(--surface)]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-3 px-4 py-3.5 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <HaxchatLogo size={30} />
            <div className="min-w-0">
              <h1 className="truncate font-display text-base font-bold tracking-tight sm:text-xl">
                Download {config.appName}
              </h1>
              <p className="truncate text-xs text-[var(--text-muted)]">
                Version {config.version} · No login required to install
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <Link
              to="/"
              className="hidden min-h-[36px] items-center rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--accent)] sm:inline-flex"
            >
              Open Web App
            </Link>
            <ThemeToggle />
          </div>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6">
        {config.maintenanceBanner?.trim() && (
          <div className="flex items-start gap-3 rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm text-[var(--text)]">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
            <p className="leading-relaxed">{config.maintenanceBanner}</p>
          </div>
        )}

        {/* Hero Install Card */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:p-8">
          <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--bg)]">
                <HaxchatLogo size={42} />
              </div>
              <div>
                <h2 className="font-display text-2xl font-extrabold tracking-tight">
                  {config.appName}
                </h2>
                <p className="mt-0.5 font-mono-tabular text-xs text-[var(--accent)]">
                  Version {config.version} · Direct App Install (No Login Needed)
                </p>
                <p className="mt-2 max-w-lg text-sm leading-relaxed text-[var(--text-muted)]">
                  {config.description}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 flex-col gap-2 sm:items-end">
              {isInstalled ? (
                <div className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/12 px-5 text-sm font-semibold text-[var(--accent)]">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Already Installed
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleInstall()}
                  disabled={config.installEnabled === false}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  <Download className="h-4 w-4" aria-hidden="true" />
                  Install HAXCHAT
                </button>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleShareInstallUrl()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)]"
                >
                  <Share2 className="h-3.5 w-3.5 text-[var(--accent)]" />
                  Share Install Link
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopyInstallUrl()}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)]"
                >
                  {copiedUrl ? <Check className="h-3.5 w-3.5 text-[var(--accent)]" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedUrl ? 'Copied' : 'Copy'}
                </button>
              </div>
              <span className="text-[11px] text-[var(--text-muted)]">
                {isInstalled
                  ? 'Running in standalone app mode'
                  : isInstallable
                    ? 'Ready for one-click install on this browser'
                    : isIOS
                      ? 'Use Safari Share → Add to Home Screen'
                      : 'Browser menu installation supported'}
              </span>
            </div>
          </div>

          {!isInstalled && !isInstallable && (
            <div className="mt-5 flex flex-col gap-3 rounded-xl border border-[var(--accent)]/25 bg-[var(--bg)] p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                {isIOS
                  ? 'On iPhone/iPad: open this page in Safari, tap Share, then choose "Add to Home Screen".'
                  : 'Not seeing the automatic install popup? Open this page directly in Chrome or Edge, tap the browser menu (⋮), and select "Install app" or "Add to Home screen".'}
              </p>
              <Link
                to="/login"
                className="inline-flex min-h-[38px] shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3.5 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)] sm:hidden"
              >
                Open Web App
              </Link>
            </div>
          )}

          {installFeedback && (
            <p role="status" className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 py-2.5 text-sm text-[var(--text)]">
              {installFeedback}
            </p>
          )}
        </section>

        {/* Web App vs APK info + Public QR */}
        <div className="grid gap-6 md:grid-cols-12">
          <section className="flex items-start gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 md:col-span-8">
            <Info className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-2)]" aria-hidden="true" />
            <div className="text-sm">
              <h3 className="font-display font-semibold text-[var(--text)]">
                Direct Web App Install — No Account Required
              </h3>
              <p className="mt-1 leading-relaxed text-[var(--text-muted)]">
                Share this install link or scan the QR code on any Android, iPhone, iPad, Windows, macOS, or Linux device. Anyone can open and install HAXCHAT directly to their home screen without logging in or registering first.
              </p>
              <p className="mt-2 font-mono-tabular text-xs break-all text-[var(--accent)]">
                {shareUrl}
              </p>
            </div>
          </section>

          <section className="flex flex-col items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-center md:col-span-4">
            {installQrUrl && (
              <img
                src={installQrUrl}
                alt="QR code to open HAXCHAT install page"
                className="h-32 w-32 rounded-xl border border-[var(--border)] bg-white p-1.5"
              />
            )}
            <p className="mt-2.5 text-xs font-semibold text-[var(--text)]">Scan to Install</p>
            <p className="text-[11px] text-[var(--text-muted)]">Works without login</p>
          </section>
        </div>

        {/* Platform Installation Instructions */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="font-display text-lg font-bold">Installation Guides by Device</h2>
          <div className="mt-4 flex gap-2 overflow-x-auto pb-1">
            {platformTabs.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => setActiveTab(id)}
                className={`inline-flex min-h-[42px] shrink-0 items-center gap-2 rounded-xl border px-4 text-sm font-medium whitespace-nowrap transition ${
                  activeTab === id
                    ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                    : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {label}
              </button>
            ))}
          </div>

          <div className="mt-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4">
            <p className="whitespace-pre-line text-sm leading-relaxed text-[var(--text)]">
              {instructionsMap[activeTab]}
            </p>
          </div>
        </section>

        {/* Release Notes & Troubleshooting */}
        <div className="grid gap-6 md:grid-cols-2">
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <h2 className="font-display text-base font-bold">Release Notes (v{config.version})</h2>
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[var(--text-muted)]">
              {config.releaseNotes || 'No release notes published for this version.'}
            </p>
          </section>

          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center gap-2">
              <HelpCircle className="h-4 w-4 text-[var(--accent-2)]" aria-hidden="true" />
              <h2 className="font-display text-base font-bold">Updates &amp; Troubleshooting</h2>
            </div>
            <p className="mt-3 whitespace-pre-line text-sm leading-relaxed text-[var(--text-muted)]">
              {config.troubleshootingNotes}
            </p>
          </section>
        </div>

        <p className="pb-4 text-center text-xs text-[var(--text-muted)]">
          © {new Date().getFullYear()} {config.appName} · A product of HackifyPro
        </p>
      </div>
    </div>
  );
}
