import {
  ArrowRight,
  Download,
  Lock,
  MessageSquare,
  Phone,
  QrCode,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { Navigate, Link } from 'react-router-dom';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { PWAInstallButton } from '../components/PWAInstallButton';
import { PublicLayout } from '../components/PublicLayout';
import { useAuth } from '../contexts/AuthContext';

export function LandingPage() {
  const { user, authReady, needsProfileSetup } = useAuth();

  // If already logged in, open the app straight away
  if (authReady && user && !needsProfileSetup) {
    return <Navigate to={user.emailVerified ? '/app/chats' : '/verify-otp'} replace />;
  }

  return (
    <PublicLayout>
      {/* Hero Section */}
      <section className="mx-auto max-w-6xl px-4 pb-20 pt-14 sm:px-6 md:pt-20 lg:px-8">
        <div className="grid items-stretch gap-12 lg:grid-cols-12">
          <div className="flex flex-col justify-center lg:col-span-7">
            <p className="text-sm font-medium text-[var(--text-muted)]">
              HAXCHAT <span aria-hidden="true">·</span> Powered by HackifyPro
            </p>
            <h1
              className="mt-4 font-display font-extrabold tracking-tight text-[var(--text)]"
              style={{ fontSize: 'clamp(2.4rem, 4.8vw, 3.85rem)', lineHeight: 1.08, textWrap: 'balance' }}
            >
              Connect Freely. Communicate Securely.
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-[var(--text-muted)] sm:text-lg">
              Fast, private messaging for 1:1 chats, 24-hour updates, groups, channels, and voice or video calling — powered by HackifyPro.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <Link
                to="/login"
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-7 py-3 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                Login
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/register"
                className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-7 py-3 text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] whitespace-nowrap"
              >
                Register
              </Link>
              <Link
                to="/install"
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-6 py-3 text-sm font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/18 whitespace-nowrap"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                Install App
              </Link>
              <PWAInstallButton variant="compact" className="min-h-[48px]" />
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[var(--text-muted)]">
              <span className="whitespace-nowrap">Unique @username profiles</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">Real-time chat &amp; calling</span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="whitespace-nowrap">Linked web devices</span>
            </div>
          </div>

          <div className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 lg:col-span-5">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-5">
              <HaxchatLogo size={38} showWordmark showCredit />
            </div>

            <div className="my-8 space-y-5">
              <div className="flex items-start gap-3.5">
                <MessageSquare className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text)]">Direct Messaging</h2>
                  <p className="mt-0.5 text-sm text-[var(--text-muted)]">
                    Real-time 1:1 chats with replies, reactions, edits, typing status, and media sharing.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3.5">
                <Users className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-2)]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text)]">Communities &amp; Channels</h2>
                  <p className="mt-0.5 text-sm text-[var(--text-muted)]">
                    Announcement channels and group rooms with Owner, Admin, and Moderator roles.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3.5">
                <Phone className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text)]">Voice &amp; Video Calls</h2>
                  <p className="mt-0.5 text-sm text-[var(--text-muted)]">
                    Call directly from your browser with mute, camera toggle, and full call history.
                  </p>
                </div>
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-muted)]">
              haxchat.nileshbarela.site
            </div>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section id="features" className="border-t border-[var(--border-subtle)] bg-[var(--surface)] py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-bold tracking-tight text-[var(--text)]">
              Everything you need to stay connected
            </h2>
            <p className="mt-3 text-base text-[var(--text-muted)]">
              Built for fast everyday conversations without clutter.
            </p>
          </div>

          <div className="mt-12 grid gap-8 md:grid-cols-2">
            <article className="border-t border-[var(--border)] pt-6">
              <p className="font-mono-tabular text-xs text-[var(--text-muted)]">01</p>
              <h3 className="mt-2 font-display text-xl font-semibold text-[var(--text)]">Real-time chat by @username</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Find friends by handle without sharing your email address. Reply, react, edit, forward, pin, archive, mute, or block right inside each chat.
              </p>
            </article>

            <article className="border-t border-[var(--border)] pt-6">
              <p className="font-mono-tabular text-xs text-[var(--text-muted)]">02</p>
              <h3 className="mt-2 font-display text-xl font-semibold text-[var(--text)]">24-hour updates</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Share text and photo updates with privacy controls, view counts, and instant replies.
              </p>
            </article>

            <article id="communities" className="border-t border-[var(--border)] pt-6">
              <p className="font-mono-tabular text-xs text-[var(--text-muted)]">03</p>
              <h3 className="mt-2 font-display text-xl font-semibold text-[var(--text)]">Communities &amp; channels</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Join public communities or create private invite-code groups with announcement feeds and discussion channels.
              </p>
            </article>

            <article className="border-t border-[var(--border)] pt-6">
              <p className="font-mono-tabular text-xs text-[var(--text-muted)]">04</p>
              <h3 className="mt-2 font-display text-xl font-semibold text-[var(--text)]">Calls, QR profiles &amp; linked devices</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Start voice or video calls, share your profile via QR code, scan friends&apos; codes with your camera, and pair browsers via Linked Devices.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* Privacy & Security Section */}
      <section id="security" className="py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-start gap-12 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <ShieldCheck className="h-7 w-7 text-[var(--accent)]" aria-hidden="true" />
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-[var(--text)]">
                Private by default
              </h2>
              <p className="mt-3 text-base leading-relaxed text-[var(--text-muted)]">
                Your email stays private, your conversations stay strictly between participants, and your QR code only shares your public handle.
              </p>
            </div>

            <div className="grid gap-6 sm:grid-cols-2 lg:col-span-7">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <Lock className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
                <h3 className="mt-3 font-display text-base font-semibold text-[var(--text)]">Participant-only chats</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-muted)]">
                  Only the people in a direct conversation can read or send messages inside it.
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <QrCode className="h-5 w-5 text-[var(--accent-2)]" aria-hidden="true" />
                <h3 className="mt-3 font-display text-base font-semibold text-[var(--text)]">Safe QR sharing</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-muted)]">
                  Profile QR codes contain only your public @username link — never your email or password.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
