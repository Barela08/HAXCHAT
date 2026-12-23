import { PublicLayout } from '../components/PublicLayout';

export function AboutPage() {
  return (
    <PublicLayout>
      <article className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <p className="text-xs font-medium text-[var(--text-muted)]">About · A product of HackifyPro</p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">
          About HAXCHAT
        </h1>
        <p className="mt-5 text-base leading-relaxed text-[var(--text-muted)]">
          HAXCHAT is an independent, responsive web messaging platform developed by <strong className="text-[var(--text)]">HackifyPro</strong>. Our goal is straightforward: deliver direct messaging, status updates, communities, and browser calling in a clean interface with zero bloat and transparent security boundaries.
        </p>

        <section className="mt-10 border-t border-[var(--border-subtle)] pt-8">
          <h2 className="font-display text-xl font-semibold">Brand Philosophy</h2>
          <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
            “Connect Freely. Communicate Securely.” HAXCHAT operates on a zero-budget free-tier architecture using Firebase Authentication, Cloud Firestore, WebRTC with public STUN servers, and Progressive Web App standards.
          </p>
        </section>

        <section className="mt-10 border-t border-[var(--border-subtle)] pt-8">
          <h2 className="font-display text-xl font-semibold">Current Capabilities</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
            <li>Account creation with unique @username reservation, Email/Password, Google Sign-In, email verification, and password reset.</li>
            <li>Real-time 1:1 messaging with replies, reactions, edits, deletes, typing state, pinning, archiving, muting, blocking, and abuse reporting.</li>
            <li>24-hour text and image updates with audience controls, viewer tracking, and direct replies.</li>
            <li>WebRTC voice and video calls with call history and clear STUN-only connectivity disclosures.</li>
            <li>Role-based communities (Owner, Admin, Moderator, Member) with announcement and subgroup channels.</li>
            <li>QR code public profile sharing and camera/image scanning.</li>
          </ul>
        </section>

        <section className="mt-10 border-t border-[var(--border-subtle)] pt-8">
          <h2 className="font-display text-xl font-semibold">Pending & Infrastructure Notes</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
            <li>Full audited Signal-protocol end-to-end encryption (currently pending — messages are stored in Firestore protected by participant-only rules).</li>
            <li>Global TURN relay servers for strict NAT calling networks (paid infrastructure not enabled).</li>
            <li>Scheduled server-side cleanup of expired stories and push notification backend tokens.</li>
          </ul>
        </section>

        <section className="mt-10 border-t border-[var(--border-subtle)] pt-8 text-sm leading-relaxed text-[var(--text-muted)]">
          <p>
            Official website:{' '}
            <a href="https://haxchat.nileshbarela.site" className="text-[var(--accent)] underline-offset-4 hover:underline">
              https://haxchat.nileshbarela.site
            </a>
          </p>
          <p className="mt-1">
            Email:{' '}
            <a href="mailto:hackifypro@gmail.com" className="text-[var(--accent)] underline-offset-4 hover:underline">
              hackifypro@gmail.com
            </a>{' '}
            ·{' '}
            <a href="mailto:barelanilesh483@gmail.com" className="text-[var(--accent)] underline-offset-4 hover:underline">
              barelanilesh483@gmail.com
            </a>
          </p>
          <p className="mt-1">
            Help Phone:{' '}
            <a href="tel:+917414935405" className="font-mono-tabular text-[var(--accent)] underline-offset-4 hover:underline">
              +91 7414935405
            </a>
          </p>
        </section>
      </article>
    </PublicLayout>
  );
}

export function PrivacyPage() {
  return (
    <PublicLayout>
      <article className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <p className="text-xs font-medium text-[var(--text-muted)]">Legal · Powered by HackifyPro</p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">
          Privacy Policy
        </h1>
        <p className="mt-3 text-xs text-[var(--text-muted)]">Last updated: December 2026</p>

        <div className="mt-8 space-y-8 text-sm leading-relaxed text-[var(--text-muted)]">
          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">1. Information We Collect</h2>
            <p className="mt-2">
              When you create a HAXCHAT account, we collect your display name, unique username, email address, optional bio and profile image, and communication data you actively send (messages, updates, community posts, call signaling records, and abuse reports).
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">2. Public vs. Private Data Isolation</h2>
            <p className="mt-2">
              Your email address and notification settings are stored inside an owner-only private Firestore subcollection and are never exposed on your public profile or QR code. Only your chosen display name, username, bio, and optional avatar are shown to other users.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">3. Encryption Status</h2>
            <p className="mt-2">
              Data in transit is protected by HTTPS/TLS. Full Signal-protocol end-to-end encryption is not currently active and is clearly marked as pending inside Settings. Access to direct messages is enforced by Cloud Firestore Security Rules limiting reads and writes strictly to the two conversation participants.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">4. Account Deletion & Retention</h2>
            <p className="mt-2">
              You can permanently delete your HAXCHAT account directly from <strong className="text-[var(--text)]">Settings → Account Deletion</strong>. Deletion removes your username reservation, private info document, public profile document, and Firebase Authentication account after reauthentication. Messages you previously sent inside other users&apos; conversations remain unless deleted individually beforehand.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">5. Local Browser Storage & PWA</h2>
            <p className="mt-2">
              HAXCHAT stores your theme preference locally. The service worker caches only static application shell files (HTML, CSS, JS, icons) and never caches private message contents or credentials.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">6. Notice & Contact</h2>
            <p className="mt-2">
              For privacy questions or account support, reach out at{' '}
              <a href="mailto:hackifypro@gmail.com" className="text-[var(--accent)] hover:underline">hackifypro@gmail.com</a>,{' '}
              <a href="mailto:barelanilesh483@gmail.com" className="text-[var(--accent)] hover:underline">barelanilesh483@gmail.com</a>,
              or call <a href="tel:+917414935405" className="font-mono-tabular text-[var(--accent)] hover:underline">+91 7414935405</a>.
            </p>
          </section>
        </div>
      </article>
    </PublicLayout>
  );
}

export function TermsPage() {
  return (
    <PublicLayout>
      <article className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <p className="text-xs font-medium text-[var(--text-muted)]">Legal · Powered by HackifyPro</p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">
          Terms of Service & Community Guidelines
        </h1>
        <p className="mt-3 text-xs text-[var(--text-muted)]">Last updated: December 2026</p>

        <div className="mt-8 space-y-8 text-sm leading-relaxed text-[var(--text-muted)]">
          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">1. Eligibility & Accounts</h2>
            <p className="mt-2">
              You are responsible for maintaining the security of your login credentials and for verifying your email address before using messaging, updates, calls, or communities. Impersonating other individuals, organizations, or HackifyPro staff is prohibited.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">2. Acceptable Use</h2>
            <p className="mt-2">
              Do not use HAXCHAT for harassment, spam, malware distribution, illegal content, unauthorized scraping, or attempts to bypass Firestore Security Rules. Users may block accounts and submit abuse reports at any time.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">3. Service Availability</h2>
            <p className="mt-2">
              HAXCHAT is provided by HackifyPro on a best-effort basis using free-tier cloud infrastructure. Daily Firestore quota limits and public STUN calling connectivity constraints may occasionally affect availability.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">4. Termination</h2>
            <p className="mt-2">
              You may delete your account anytime inside Settings. We reserve the right to restrict accounts or content that violate these guidelines.
            </p>
          </section>
        </div>
      </article>
    </PublicLayout>
  );
}
