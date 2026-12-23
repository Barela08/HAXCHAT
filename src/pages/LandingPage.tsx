import {
  ArrowRight,
  Lock,
  MessageSquare,
  Phone,
  QrCode,
  ShieldCheck,
  Smartphone,
  Users,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { HaxchatLogo } from '../components/HaxchatLogo';
import { PublicLayout } from '../components/PublicLayout';
import { PWAInstallButton } from '../components/PWAInstallButton';

export function LandingPage() {
  const { user } = useAuth();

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
              An independent messaging platform for real-time direct chats, 24-hour updates, role-based communities, and WebRTC voice or video calling — built as an installable web app.
            </p>

            <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:items-center">
              <Link
                to={user ? '/app/chats' : '/register'}
                className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 py-3 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                {user ? 'Open Dashboard' : 'Create Account'}
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </Link>
              <Link
                to="/login"
                className="inline-flex min-h-[48px] items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-6 py-3 text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] whitespace-nowrap"
              >
                Already have an account? Login
              </Link>
            </div>

            <div className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-[var(--text-muted)]">
              <span className="whitespace-nowrap">Free web access</span>
              <span aria-hidden="true">·</span>
              <span className="whitespace-nowrap">Installable PWA</span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="whitespace-nowrap">Unique @username profiles</span>
            </div>
          </div>

          {/* Architectural Brand Anchor */}
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 lg:col-span-5">
            <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-5">
              <HaxchatLogo size={38} showWordmark showCredit />
              <span className="text-xs font-medium text-[var(--text-muted)]">Five focused views</span>
            </div>

            <div className="my-8 space-y-5">
              <div className="flex items-start gap-3.5">
                <MessageSquare className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text)]">Direct Messaging</h2>
                  <p className="mt-0.5 text-sm text-[var(--text-muted)]">
                    Real-time 1:1 chats with replies, reactions, edits, typing state, and participant-only access rules.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3.5">
                <Users className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent-2)]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text)]">Communities & Channels</h2>
                  <p className="mt-0.5 text-sm text-[var(--text-muted)]">
                    Announcement channels and member subgroups enforced by Owner, Admin, and Moderator roles.
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-3.5">
                <Phone className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-[var(--text)]">WebRTC Voice & Video</h2>
                  <p className="mt-0.5 text-sm text-[var(--text-muted)]">
                    Direct browser-to-browser calls signalled through Firestore using public STUN servers.
                  </p>
                </div>
              </div>
            </div>

            <div className="border-t border-[var(--border-subtle)] pt-4 text-xs text-[var(--text-muted)]">
              Official domain: haxchat.nileshbarela.site
            </div>
          </div>
        </div>
      </section>

      {/* Capabilities Section */}
      <section id="features" className="border-t border-[var(--border-subtle)] bg-[var(--surface)] py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <h2 className="font-display text-3xl font-bold tracking-tight text-[var(--text)]">
              Built for clear, distraction-free communication
            </h2>
            <p className="mt-3 text-base text-[var(--text-muted)]">
              Every workspace inside HAXCHAT is backed by live Firebase Authentication and Cloud Firestore — no mock contacts or simulated feeds.
            </p>
          </div>

          <div className="mt-12 grid gap-8 md:grid-cols-2">
            <article className="border-t border-[var(--border)] pt-6">
              <p className="font-mono-tabular text-xs text-[var(--text-muted)]">01. Direct Messaging</p>
              <h3 className="mt-2 font-display text-xl font-semibold text-[var(--text)]">Real-time conversations by @username</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Find people by their unique handle without exposing private email addresses. Reply, react, edit, delete, forward, pin, archive, mute, block, or report directly from the conversation screen.
              </p>
            </article>

            <article className="border-t border-[var(--border)] pt-6">
              <p className="font-mono-tabular text-xs text-[var(--text-muted)]">02. 24-Hour Updates</p>
              <h3 className="mt-2 font-display text-xl font-semibold text-[var(--text)]">Share text and photo updates</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Post short text updates or compressed image stories with audience visibility controls, viewer lists, and direct replies. Authors can delete their updates at any time.
              </p>
            </article>

            <article id="communities" className="border-t border-[var(--border)] pt-6">
              <p className="font-mono-tabular text-xs text-[var(--text-muted)]">03. Communities</p>
              <h3 className="mt-2 font-display text-xl font-semibold text-[var(--text)]">Structured groups with real roles</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Create public or invite-code communities featuring announcement channels for staff and subgroup channels for all members. Permissions are enforced inside Firestore Security Rules.
              </p>
            </article>

            <article className="border-t border-[var(--border)] pt-6">
              <p className="font-mono-tabular text-xs text-[var(--text-muted)]">04. Calling & QR Profiles</p>
              <h3 className="mt-2 font-display text-xl font-semibold text-[var(--text)]">Browser calling and safe QR sharing</h3>
              <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
                Initiate voice or video calls with mute, camera toggle, duration tracking, and call history. Share or scan safe public profile QR codes containing only your handle link.
              </p>
            </article>
          </div>
        </div>
      </section>

      {/* Security Transparency Section */}
      <section id="security" className="py-20">
        <div className="mx-auto max-w-6xl px-4 sm:px-6 lg:px-8">
          <div className="grid items-start gap-12 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <ShieldCheck className="h-7 w-7 text-[var(--accent)]" aria-hidden="true" />
              <h2 className="mt-4 font-display text-3xl font-bold tracking-tight text-[var(--text)]">
                Honest security and privacy design
              </h2>
              <p className="mt-3 text-base leading-relaxed text-[var(--text-muted)]">
                HAXCHAT prioritizes transparency over buzzwords. We document exactly which protections are active today and which capabilities are still pending.
              </p>
            </div>

            <div className="grid gap-6 sm:grid-cols-2 lg:col-span-7">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <Lock className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
                <h3 className="mt-3 font-display text-base font-semibold text-[var(--text)]">Strict data isolation</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-muted)]">
                  Private emails live in owner-only subcollections. Only the two participants in a conversation can read or write its messages.
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <QrCode className="h-5 w-5 text-[var(--accent-2)]" aria-hidden="true" />
                <h3 className="mt-3 font-display text-base font-semibold text-[var(--text)]">Safe QR identifiers</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-muted)]">
                  Profile QR codes encode only your public handle URL — never emails, tokens, passwords, or private keys.
                </p>
              </div>
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 sm:col-span-2">
                <h3 className="font-display text-base font-semibold text-[var(--text)]">Current technical disclosures</h3>
                <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[var(--text-muted)]">
                  <li>End-to-end encryption (Signal Protocol) is marked <strong className="text-[var(--text)]">pending</strong> and is not claimed as active.</li>
                  <li>WebRTC calling uses public STUN servers; networks behind strict symmetric NATs require a TURN relay to connect reliably.</li>
                  <li>Automated background deletion of expired 24-hour stories requires server-side scheduled functions, which are not enabled on the free tier.</li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* PWA Install CTA */}
      <section className="border-t border-[var(--border-subtle)] bg-[var(--surface)] py-16">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-6 px-4 sm:px-6 md:flex-row md:items-center lg:px-8">
          <div className="max-w-xl">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-[var(--text-muted)]">
              <Smartphone className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              Progressive Web App
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold text-[var(--text)]">
              Ready on mobile, tablet, and desktop
            </h2>
            <p className="mt-2 text-sm text-[var(--text-muted)]">
              Install HAXCHAT to your home screen for standalone window mode, fast launches, and an honest offline fallback screen.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <PWAInstallButton variant="primary" />
            <Link
              to="/install"
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-[var(--border)] px-5 py-2.5 text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--surface-2)] whitespace-nowrap"
            >
              Installation Guide
            </Link>
          </div>
        </div>
      </section>
    </PublicLayout>
  );
}
