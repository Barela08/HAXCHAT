import {
  collection,
  doc,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  CheckCircle2,
  Mail,
  MailCheck,
  MessageSquareWarning,
  Phone,
  Search,
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { sendAndLogEmail } from '../lib/emailService';
import { db } from '../lib/firebase';
import {
  SUPPORT_EMAILS,
  SUPPORT_PHONE,
  SUPPORT_PHONE_TEL,
  type GrievanceCategory,
  type GrievanceRecord,
  type GrievanceStatus,
} from '../lib/types';
import { generateSafeId } from '../lib/validation';

const CATEGORY_LABELS: Record<GrievanceCategory, string> = {
  privacy_issue: 'Privacy Concern',
  incorrect_data: 'Incorrect Personal Data',
  consent_problem: 'Consent or Withdrawal Issue',
  deletion_request: 'Account / Data Deletion Issue',
  security_incident: 'Security Incident Report',
  other: 'Other Data Protection Complaint',
};

const STATUS_STEPS: Array<{ id: GrievanceStatus; label: string }> = [
  { id: 'open', label: 'Submitted' },
  { id: 'acknowledged', label: 'Acknowledged' },
  { id: 'in_review', label: 'In Review' },
  { id: 'resolved', label: 'Resolved' },
];

function getStatusStepIndex(status: GrievanceStatus): number {
  if (status === 'closed') return 3;
  const idx = STATUS_STEPS.findIndex((s) => s.id === status);
  return idx >= 0 ? idx : 0;
}

export function GrievancePage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const uid = user?.uid || '';

  const [grievances, setGrievances] = useState<GrievanceRecord[]>([]);
  const [category, setCategory] = useState<GrievanceCategory>('privacy_issue');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [searchRef, setSearchRef] = useState('');
  const [thankYou, setThankYou] = useState<{
    referenceId: string;
    subject: string;
    emailSent: boolean;
    emailTo: string;
  } | null>(null);

  useEffect(() => {
    if (!uid) return;
    // Omit composite orderBy so user complaints always load without manual Firestore indexes
    const q = query(collection(db, 'grievances'), where('uid', '==', uid), limit(40));
    const unsub = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as GrievanceRecord)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
        setGrievances(list);
      },
      () => {},
    );
    return unsub;
  }, [uid]);

  const filteredGrievances = useMemo(() => {
    const q = searchRef.trim().toLowerCase();
    if (!q) return grievances;
    return grievances.filter(
      (g) =>
        g.referenceId.toLowerCase().includes(q) ||
        g.subject.toLowerCase().includes(q) ||
        g.status.toLowerCase().includes(q),
    );
  }, [grievances, searchRef]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !uid || !profile) return;
    if (subject.trim().length < 4) {
      showToast('Enter a short subject (at least 4 characters).', 'error');
      return;
    }
    if (description.trim().length < 15) {
      showToast('Please describe the complaint in at least 15 characters.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const grievanceId = generateSafeId('grv');
      const referenceId = `HX-GRV-${Date.now().toString(36).toUpperCase()}`;
      const cleanSubject = subject.trim().slice(0, 120);
      const cleanDesc = description.trim().slice(0, 2000);
      const contactEmail = (user.email || '').trim().slice(0, 254);

      await setDoc(doc(db, 'grievances', grievanceId), {
        grievanceId,
        referenceId,
        uid,
        username: profile.username,
        contactEmail,
        category,
        subject: cleanSubject,
        description: cleanDesc,
        status: 'open',
        responses: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      const emailRes = await sendAndLogEmail(user, {
        category: 'complaint_ack',
        toEmail: contactEmail,
        recipientName: profile.displayName || profile.username,
        referenceId,
        subject: cleanSubject,
        message: cleanDesc.slice(0, 1200),
      });

      setThankYou({
        referenceId,
        subject: cleanSubject,
        emailSent: emailRes.sent,
        emailTo: contactEmail,
      });
      setSubject('');
      setDescription('');
      showToast(`Complaint submitted. Reference ID: ${referenceId}`, 'success');
    } catch {
      showToast('Unable to submit complaint right now.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <div className="flex items-center gap-3">
          <Link
            to="/app/help"
            aria-label="Back to Help and Support"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="font-display text-lg font-bold tracking-tight">Complaints &amp; Status</h1>
            <p className="text-xs text-[var(--text-muted)]">
              Submit a complaint and track live status updates · HackifyPro
            </p>
          </div>
        </div>
        <Link
          to="/app/feedback"
          className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)]"
        >
          Send Feedback
        </Link>
      </header>

      <div className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6">
        {/* Thank You Confirmation Card */}
        {thankYou && (
          <section className="rounded-2xl border border-[var(--accent)]/45 bg-[var(--surface)] p-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-[var(--accent)]/15 text-[var(--accent)]">
              <CheckCircle2 className="h-7 w-7" aria-hidden="true" />
            </div>
            <h2 className="mt-3 font-display text-xl font-extrabold text-[var(--text)]">
              Thank you — your complaint is registered
            </h2>
            <p className="mx-auto mt-1 max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
              We have received &ldquo;{thankYou.subject}&rdquo;. Track its live progress below anytime.
            </p>
            <div className="mx-auto mt-3 inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2 font-mono-tabular text-xs font-semibold text-[var(--accent)]">
              Tracking ID: {thankYou.referenceId}
            </div>
            <p className="mt-2.5 flex items-center justify-center gap-1.5 text-xs text-[var(--text-muted)]">
              <MailCheck className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
              {thankYou.emailSent
                ? `Confirmation email sent to ${thankYou.emailTo}.`
                : `Confirmation receipt for ${thankYou.emailTo} logged in the admin panel.`}
            </p>
            <button
              type="button"
              onClick={() => setThankYou(null)}
              className="mt-4 min-h-[38px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
            >
              Dismiss
            </button>
          </section>
        )}

        {/* Official Contact Card (No invented DPO) */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 text-sm">
          <h2 className="font-display text-base font-bold">Official Privacy &amp; Grievance Contact</h2>
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
            Complaints submitted here are reviewed by the <strong className="text-[var(--text)]">HackifyPro</strong> team operating HAXCHAT. We do not claim a separately appointed statutory Data Protection Officer (DPO) — formal statutory designation requirements are flagged for legal review.
          </p>
          <div className="mt-3 flex flex-wrap gap-4 text-xs">
            {SUPPORT_EMAILS.map((email) => (
              <a
                key={email}
                href={`mailto:${email}`}
                className="inline-flex items-center gap-1.5 text-[var(--accent)] hover:underline"
              >
                <Mail className="h-3.5 w-3.5" /> {email}
              </a>
            ))}
            <a
              href={`tel:${SUPPORT_PHONE_TEL}`}
              className="inline-flex items-center gap-1.5 font-mono-tabular text-[var(--accent)] hover:underline"
            >
              <Phone className="h-3.5 w-3.5" /> {SUPPORT_PHONE}
            </a>
          </div>
        </section>

        {/* Submit Grievance */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex items-center gap-2">
            <MessageSquareWarning className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold">Submit a Complaint / Grievance</h2>
          </div>

          <form onSubmit={handleSubmit} className="mt-4 space-y-4">
            <div>
              <label htmlFor="grv-cat" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Category
              </label>
              <select
                id="grv-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as GrievanceCategory)}
                className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              >
                {(Object.keys(CATEGORY_LABELS) as GrievanceCategory[]).map((key) => (
                  <option key={key} value={key}>
                    {CATEGORY_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="grv-subj" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Subject
              </label>
              <input
                id="grv-subj"
                type="text"
                maxLength={120}
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                placeholder="Short summary of your complaint"
                className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="grv-desc" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Description
              </label>
              <textarea
                id="grv-desc"
                rows={4}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Provide dates, affected settings, or steps needed to resolve the issue…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Submit Complaint'}
            </button>
          </form>
        </section>

        {/* Complaint Status Tracker */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h2 className="font-display text-base font-bold">
              My Complaints &amp; Status ({filteredGrievances.length})
            </h2>
            {grievances.length > 0 && (
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
                <input
                  type="search"
                  value={searchRef}
                  onChange={(e) => setSearchRef(e.target.value)}
                  placeholder="Search tracking ID or status…"
                  className="min-h-[38px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-9 pr-3 text-xs focus:border-[var(--accent)] focus:outline-none"
                />
              </div>
            )}
          </div>

          {filteredGrievances.length === 0 ? (
            <p className="mt-3 text-xs text-[var(--text-muted)]">
              {grievances.length === 0 ? 'No complaints submitted yet.' : 'No complaints match your search.'}
            </p>
          ) : (
            <ul className="mt-4 space-y-4">
              {filteredGrievances.map((g) => {
                const stepIdx = getStatusStepIndex(g.status);
                return (
                  <li
                    key={g.grievanceId}
                    className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-sm font-semibold">{g.subject}</p>
                      <span className="rounded-full border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                        {g.status.replace('_', ' ')}
                      </span>
                    </div>

                    {/* Visual Status Progress */}
                    <div className="grid grid-cols-4 gap-1.5 pt-1">
                      {STATUS_STEPS.map((step, idx) => {
                        const done = idx <= stepIdx;
                        return (
                          <div key={step.id} className="space-y-1 text-center">
                            <div
                              className={`h-1.5 rounded-full ${
                                done ? 'bg-[var(--accent)]' : 'bg-[var(--surface-2)]'
                              }`}
                            />
                            <p
                              className={`text-[10px] font-medium ${
                                done ? 'text-[var(--text)]' : 'text-[var(--text-muted)]'
                              }`}
                            >
                              {step.id === 'resolved' && g.status === 'closed' ? 'Closed' : step.label}
                            </p>
                          </div>
                        );
                      })}
                    </div>

                    <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      Tracking ID: {g.referenceId} · {CATEGORY_LABELS[g.category]} ·{' '}
                      {g.createdAt?.toDate?.()?.toLocaleString() || 'Just now'}
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">{g.description}</p>
                    {g.responses && g.responses.length > 0 && (
                      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2">
                        <p className="text-[11px] font-semibold text-[var(--text)]">Response History</p>
                        {g.responses.map((resp, idx) => (
                          <div key={idx} className="rounded-lg bg-[var(--surface)] px-3 py-2 text-xs">
                            <p className="font-semibold text-[var(--text)]">
                              {resp.authorName} ({resp.authorRole})
                              <span className="ml-2 font-mono-tabular font-normal text-[var(--text-muted)]">
                                {new Date(resp.createdAtIso).toLocaleString()}
                              </span>
                            </p>
                            <p className="mt-0.5 text-[var(--text-muted)]">{resp.message}</p>
                          </div>
                        ))}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
