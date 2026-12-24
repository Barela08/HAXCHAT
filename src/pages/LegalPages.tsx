import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AboutLogo } from '../components/AboutLogo';
import { PublicLayout } from '../components/PublicLayout';
import {
  ACTUAL_PROCESSORS,
  COOKIE_AND_STORAGE_POLICY,
  DATA_INVENTORY,
  INDIAN_LANGUAGE_OPTIONS,
  PRIVACY_NOTICE_EFFECTIVE_DATE,
  PRIVACY_NOTICE_VERSION,
} from '../lib/privacy';
import { SUPPORT_EMAILS, SUPPORT_PHONE, SUPPORT_PHONE_TEL } from '../lib/types';

export function AboutPage() {
  return (
    <PublicLayout>
      <article className="mx-auto max-w-3xl px-4 py-16 sm:px-6 lg:px-8">
        <div className="mb-8 flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <AboutLogo size="lg" />
          <Link
            to="/brand"
            className="inline-flex items-center gap-2 rounded-xl border border-[#00C8D7]/35 bg-[#080C0B] px-4 py-2 text-xs font-semibold text-[#7AEFF8] transition hover:border-[#39E879]/60 hover:text-[#39E879]"
          >
            Brand &amp; Design System
          </Link>
        </div>
        <p className="text-xs font-medium text-[var(--text-muted)]">About · A product of HackifyPro</p>
        <h1 className="mt-3 font-display text-3xl font-bold tracking-tight sm:text-4xl">
          About HAXCHAT
        </h1>
        <p className="mt-5 text-base leading-relaxed text-[var(--text-muted)]">
          HAXCHAT is an independent, responsive web messaging platform developed by <strong className="text-[var(--text)]">HackifyPro</strong>. Our goal is straightforward: deliver direct messaging, groups, broadcast channels, status updates, and browser calling in a clean interface with zero bloat and transparent security boundaries.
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
            <li>Account creation with unique @username reservation, Email/Password, Google Sign-In, email OTP verification, and password reset.</li>
            <li>Real-time 1:1 messaging with message request controls, replies, reactions, edits, deletes, typing state, blocking, and abuse reporting.</li>
            <li>24-hour text and image updates with audience controls, viewer tracking, and direct replies.</li>
            <li>WebRTC voice and video calls with call history and clear STUN-only connectivity disclosures.</li>
            <li>Role-based communities (Owner, Admin, Moderator, Member) with announcement and subgroup channels.</li>
            <li>Separate QR code profile sharing, profile link sharing, and camera/image QR scanning.</li>
            <li>Privacy-first DPDP Act, 2023 controls: zero-preselected consents, immutable consent history, Data Rights Centre, and Grievance Redressal.</li>
          </ul>
        </section>

        <section className="mt-10 border-t border-[var(--border-subtle)] pt-8">
          <h2 className="font-display text-xl font-semibold">Pending &amp; Infrastructure Notes</h2>
          <ul className="mt-3 space-y-2 text-sm leading-relaxed text-[var(--text-muted)]">
            <li>Full audited Signal-protocol end-to-end encryption (currently pending — messages are stored in Firestore protected by participant-only rules).</li>
            <li>Global TURN relay servers for strict NAT calling networks (paid infrastructure not enabled).</li>
            <li>Background Web Push notifications (requires Firebase Web Push VAPID certificate configuration) and scheduled story expiration purge.</li>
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
            <a href={`tel:${SUPPORT_PHONE_TEL}`} className="font-mono-tabular text-[var(--accent)] underline-offset-4 hover:underline">
              {SUPPORT_PHONE}
            </a>
          </p>
        </section>
      </article>
    </PublicLayout>
  );
}

export function PrivacyPage() {
  const [selectedLang, setSelectedLang] = useState('en');

  return (
    <PublicLayout>
      <article className="mx-auto max-w-4xl px-4 py-14 sm:px-6 lg:px-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[var(--text-muted)]">
              Privacy Notice · HAXCHAT by HackifyPro · India DPDP Act, 2023 &amp; Rules, 2025
            </p>
            <h1 className="mt-2 font-display text-3xl font-bold tracking-tight sm:text-4xl">
              Privacy Notice &amp; Data Protection Policy
            </h1>
            <p className="mt-2 font-mono-tabular text-xs text-[var(--text-muted)]">
              Version: {PRIVACY_NOTICE_VERSION} · Last updated: {PRIVACY_NOTICE_EFFECTIVE_DATE}
            </p>
          </div>

          <div className="shrink-0">
            <label htmlFor="privacy-lang" className="mb-1 block text-[11px] font-medium text-[var(--text-muted)]">
              Notice Language
            </label>
            <select
              id="privacy-lang"
              value={selectedLang}
              onChange={(e) => setSelectedLang(e.target.value)}
              className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs text-[var(--text)]"
            >
              {INDIAN_LANGUAGE_OPTIONS.map((lang) => (
                <option key={lang.code} value={lang.code}>
                  {lang.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        {selectedLang !== 'en' && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-[var(--text)]">
            A verified human-translated notice in this Indian language is not yet published. Displaying the active English notice below to avoid inaccurate machine-translated legal text.
          </div>
        )}

        <div className="mt-6 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-xs leading-relaxed text-[var(--text-muted)]">
          <strong className="text-[var(--text)]">Transparency note:</strong> Technical controls described below support alignment with India&apos;s Digital Personal Data Protection Act, 2023 and phased Rules, 2025. Publishing this notice does <strong>not</strong> constitute formal legal certification; statutory obligations and phased commencement dates remain subject to qualified legal review.
        </div>

        <div className="mt-10 space-y-8 text-sm leading-relaxed text-[var(--text-muted)]">
          <section id="data-collected" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">1. Personal Data We Collect</h2>
            <p className="mt-2">
              We collect only what is needed to operate your HAXCHAT account: display name, unique @username, email address, optional bio, optional uploaded avatar (compressed client-side), optional phone number (stored privately, never required), communication content you actively send, moderation reports, consent logs, and privacy/grievance tickets.
            </p>
          </section>

          <section id="purposes" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">2. Specific Purposes of Processing</h2>
            <p className="mt-2">
              Your data is processed for: (a) creating and securing your account via Email OTP or Google Sign-In, (b) delivering 1:1 chats, 24-hour updates, WebRTC calls, and communities, (c) preventing abuse and enforcing rate limits, (d) recording your DPDP consent choices and responding to data rights/grievance requests, and (e) optional features only when you separately opt in.
            </p>
          </section>

          <section id="contact-discovery" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">3. Features Using Personal Data</h2>
            <p className="mt-2">
              Profile display uses only your chosen public handle fields. Private email and optional phone numbers remain isolated in owner-only storage (`users/{'{uid}'}/private/info`). Contact discovery is strictly opt-in using one-way SHA-256 hashes of phone numbers you explicitly pick.
            </p>
          </section>

          <section id="legal-basis" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">4. Legal Basis &amp; Consent vs. Other Grounds</h2>
            <p className="mt-2">
              Essential authentication, delivery of messages you choose to send, security enforcement, and accountability logs operate to provide the requested service and fulfill safety/legal obligations. Optional promotional emails, phone contact discovery, optional diagnostics/analytics, and personalized community recommendations rely solely on your separate, unchecked, affirmative consent.
            </p>
          </section>

          <section id="data-inventory" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">5. Data Inventory &amp; Retention Schedule</h2>
            <div className="mt-3 overflow-x-auto rounded-xl border border-[var(--border)]">
              <table className="w-full min-w-[640px] border-collapse text-left text-xs">
                <thead className="bg-[var(--surface)] text-[var(--text)]">
                  <tr>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Category</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Fields</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Purpose / Basis</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Retention</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {DATA_INVENTORY.map((row) => (
                    <tr key={row.category}>
                      <td className="p-3 font-medium text-[var(--text)]">{row.category}</td>
                      <td className="p-3">{row.fields}</td>
                      <td className="p-3">{row.purpose} ({row.legalBasis})</td>
                      <td className="p-3">{row.retention}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">6. Actual Service Processors &amp; Third-Party Sharing</h2>
            <p className="mt-2">
              HAXCHAT does <strong className="text-[var(--text)]">not</strong> sell your personal data or run third-party ad networks. Data is processed only by the actual infrastructure providers below:
            </p>
            <div className="mt-3 overflow-x-auto rounded-xl border border-[var(--border)]">
              <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                <thead className="bg-[var(--surface)] text-[var(--text)]">
                  <tr>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Processor</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Role</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Data Involved</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Infrastructure Region</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {ACTUAL_PROCESSORS.map((p) => (
                    <tr key={p.name}>
                      <td className="p-3 font-medium text-[var(--text)]">{p.name}</td>
                      <td className="p-3">{p.role}</td>
                      <td className="p-3">{p.dataShared}</td>
                      <td className="p-3">{p.location}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">7. Cross-Border / International Transfers</h2>
            <p className="mt-2">
              Firebase Authentication, Firestore, Gmail SMTP, and public STUN servers operated by Google may process technical metadata or encrypted transport packets outside India. Any transfer restrictions notified by the Government of India under the DPDP Act, 2023 remain subject to ongoing legal review.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">8. Security Safeguards &amp; Encryption Status</h2>
            <p className="mt-2">
              Data in transit is protected with HTTPS/TLS. Firestore Security Rules isolate private email/phone data strictly to the account owner and restrict 1:1 chats strictly to participants. Full Signal-protocol end-to-end encryption is <strong className="text-[var(--text)]">currently pending</strong> and clearly labeled in Settings.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">9. Your Rights (Data Principal Rights)</h2>
            <p className="mt-2">
              You have rights to request access/export, correction, completion, erasure, consent withdrawal, grievance redressal, and nomination. Manage them directly when signed in via{' '}
              <Link to="/app/settings/privacy" className="text-[var(--accent)] hover:underline">Settings → Privacy</Link>,{' '}
              <Link to="/app/settings/data-rights" className="text-[var(--accent)] hover:underline">Data Rights Centre</Link>, and{' '}
              <Link to="/app/settings/privacy/grievance" className="text-[var(--accent)] hover:underline">Grievance Redressal</Link>.
            </p>
          </section>

          <section id="withdrawal" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">10. Withdrawal of Consent &amp; Consequences</h2>
            <p className="mt-2">
              Optional consents can be withdrawn individually at any time inside <strong className="text-[var(--text)]">Settings → Privacy</strong> without affecting core messaging, updates, calls, or communities. Withdrawing Contact Discovery immediately deletes your phone hash index entry. Withdrawn consent is never silently re-enabled.
            </p>
          </section>

          <section id="deletion" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">11. Account &amp; Data Deletion</h2>
            <p className="mt-2">
              Permanent account deletion is available inside <strong className="text-[var(--text)]">Settings → Data Rights Centre</strong> after reauthentication and deliberate confirmation. Deletion removes your username reservation, public profile, private contact document, phone hash index, and Firebase Authentication account. Immutable consent/grievance logs may be retained for compliance accountability.
            </p>
          </section>

          <section id="children-policy" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">12. Children&apos;s Data Policy</h2>
            <p className="mt-2">
              Under India&apos;s DPDP Act, 2023, processing personal data of individuals under 18 requires verifiable parent/guardian consent. During registration, users must explicitly confirm eligibility via an unchecked box. <strong className="text-[var(--text)]">Legal review required:</strong> Automated verifiable parental consent workflows are not yet deployed; accounts reported as belonging to minors without verified guardian consent will be restricted upon review.
            </p>
          </section>

          <section id="storage-policy" className="scroll-mt-20">
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">13. Cookie &amp; Device Storage Policy</h2>
            <p className="mt-2">
              HAXCHAT does not use advertising or cross-site tracking cookies. Essential browser storage is limited to the items listed below:
            </p>
            <div className="mt-3 overflow-x-auto rounded-xl border border-[var(--border)]">
              <table className="w-full min-w-[580px] border-collapse text-left text-xs">
                <thead className="bg-[var(--surface)] text-[var(--text)]">
                  <tr>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Storage Key</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Mechanism</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Purpose</th>
                    <th className="border-b border-[var(--border)] p-3 font-semibold">Expiry</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--border-subtle)]">
                  {COOKIE_AND_STORAGE_POLICY.map((item) => (
                    <tr key={item.key}>
                      <td className="p-3 font-mono-tabular text-[var(--text)]">{item.key}</td>
                      <td className="p-3">{item.kind}</td>
                      <td className="p-3">{item.purpose}</td>
                      <td className="p-3">{item.expiry}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">14. Notice Updates &amp; Version Tracking</h2>
            <p className="mt-2">
              Material changes to this notice increment the notice version (currently <span className="font-mono-tabular text-[var(--text)]">{PRIVACY_NOTICE_VERSION}</span>) and are linked directly to your immutable consent audit records.
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">15. Privacy Contact &amp; Grievance Officer Contact</h2>
            <p className="mt-2">
              Operated by <strong className="text-[var(--text)]">HackifyPro</strong>. We do not list a fabricated statutory DPO appointment; contact the team directly for privacy inquiries or complaints:
            </p>
            <p className="mt-2">
              Email:{' '}
              {SUPPORT_EMAILS.map((email, idx) => (
                <span key={email}>
                  {idx > 0 && ' · '}
                  <a href={`mailto:${email}`} className="text-[var(--accent)] hover:underline">
                    {email}
                  </a>
                </span>
              ))}
              <br />
              Help Phone:{' '}
              <a href={`tel:${SUPPORT_PHONE_TEL}`} className="font-mono-tabular text-[var(--accent)] hover:underline">
                {SUPPORT_PHONE}
              </a>
            </p>
          </section>

          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">16. Right to Approach Data Protection Board</h2>
            <p className="mt-2">
              If your privacy grievance is not satisfactorily resolved through our grievance redressal channel, you may exercise rights available under the Digital Personal Data Protection Act, 2023 once corresponding statutory bodies and rules come into effect.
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
          Terms of Service &amp; Community Guidelines
        </h1>
        <p className="mt-3 text-xs text-[var(--text-muted)]">Last updated: {PRIVACY_NOTICE_EFFECTIVE_DATE}</p>

        <div className="mt-8 space-y-8 text-sm leading-relaxed text-[var(--text-muted)]">
          <section>
            <h2 className="font-display text-lg font-semibold text-[var(--text)]">1. Eligibility &amp; Accounts</h2>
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
              You may delete your account anytime inside Settings → Data Rights Centre. We reserve the right to restrict accounts or content that violate these guidelines.
            </p>
          </section>
        </div>
      </article>
    </PublicLayout>
  );
}
