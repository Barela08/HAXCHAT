import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import { ArrowLeft, Mail, MessageSquareWarning, Phone } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { db } from '../lib/firebase';
import {
  SUPPORT_EMAILS,
  SUPPORT_PHONE,
  SUPPORT_PHONE_TEL,
  type GrievanceCategory,
  type GrievanceRecord,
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

export function GrievancePage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const uid = user?.uid || '';

  const [grievances, setGrievances] = useState<GrievanceRecord[]>([]);
  const [category, setCategory] = useState<GrievanceCategory>('privacy_issue');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!uid) return;
    const q = query(
      collection(db, 'grievances'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => setGrievances(snap.docs.map((d) => d.data() as GrievanceRecord)),
      () => {},
    );
    return unsub;
  }, [uid]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    if (subject.trim().length < 4) {
      showToast('Enter a short subject (at least 4 characters).', 'error');
      return;
    }
    if (description.trim().length < 15) {
      showToast('Please describe the grievance in at least 15 characters.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const grievanceId = generateSafeId('grv');
      const referenceId = `HX-GRV-${Date.now().toString(36).toUpperCase()}`;
      await setDoc(doc(db, 'grievances', grievanceId), {
        grievanceId,
        referenceId,
        uid,
        username: profile.username,
        contactEmail: user?.email || '',
        category,
        subject: subject.trim().slice(0, 120),
        description: description.trim().slice(0, 2000),
        status: 'open',
        responses: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setSubject('');
      setDescription('');
      showToast(`Grievance submitted. Reference ID: ${referenceId}`, 'success');
    } catch {
      showToast('Unable to submit grievance right now.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <Link
          to="/app/settings/privacy"
          aria-label="Back to Privacy Settings"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight">Grievance Redressal</h1>
          <p className="text-xs text-[var(--text-muted)]">
            HAXCHAT privacy &amp; data protection complaints · HackifyPro
          </p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6">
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
            <h2 className="font-display text-base font-bold">Submit a Grievance</h2>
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
              {submitting ? 'Submitting…' : 'Submit Grievance'}
            </button>
          </form>
        </section>

        {/* Grievance Tracker */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="font-display text-base font-bold">My Grievances ({grievances.length})</h2>
          {grievances.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--text-muted)]">No grievances submitted yet.</p>
          ) : (
            <ul className="mt-3 space-y-4">
              {grievances.map((g) => (
                <li
                  key={g.grievanceId}
                  className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{g.subject}</p>
                    <span className="rounded-full border border-[var(--border)] bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-[var(--accent)]">
                      {g.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    Reference: {g.referenceId} · {CATEGORY_LABELS[g.category]} ·{' '}
                    {g.createdAt?.toDate?.()?.toLocaleString() || 'Pending'}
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
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
