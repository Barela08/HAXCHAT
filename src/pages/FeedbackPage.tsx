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
  Loader2,
  MailCheck,
  MessageSquareHeart,
  Send,
  Star,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { sendAndLogEmail } from '../lib/emailService';
import { db } from '../lib/firebase';
import type { FeedbackCategory, FeedbackRecord, FeedbackStatus } from '../lib/types';
import { generateSafeId } from '../lib/validation';

const FEEDBACK_CATEGORIES: Array<{ id: FeedbackCategory; label: string }> = [
  { id: 'general', label: 'General Feedback' },
  { id: 'feature', label: 'Feature Suggestion' },
  { id: 'bug', label: 'Bug / Glitch' },
  { id: 'design', label: 'Design & Usability' },
  { id: 'performance', label: 'Speed & Performance' },
  { id: 'other', label: 'Other' },
];

const STATUS_STYLE: Record<FeedbackStatus, { label: string; cls: string }> = {
  new: { label: 'Received', cls: 'border-sky-500/35 bg-sky-500/12 text-sky-400' },
  reviewed: { label: 'Reviewed', cls: 'border-amber-500/35 bg-amber-500/12 text-amber-400' },
  resolved: { label: 'Resolved', cls: 'border-[var(--accent)]/40 bg-[var(--accent)]/12 text-[var(--accent)]' },
};

export function FeedbackPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const uid = user?.uid || '';

  const [history, setHistory] = useState<FeedbackRecord[]>([]);
  const [rating, setRating] = useState<number>(5);
  const [category, setCategory] = useState<FeedbackCategory>('general');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [thankYou, setThankYou] = useState<{
    referenceId: string;
    rating: number;
    emailSent: boolean;
    emailStatus: 'sent' | 'not_configured' | 'failed';
    emailTo: string;
  } | null>(null);

  useEffect(() => {
    if (!uid) return;
    // Avoid composite orderBy index requirement; sort client-side
    const q = query(collection(db, 'feedback'), where('uid', '==', uid), limit(30));
    return onSnapshot(
      q,
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as FeedbackRecord)
          .sort((a, b) => (b.createdAt?.toMillis?.() ?? Date.now()) - (a.createdAt?.toMillis?.() ?? Date.now()));
        setHistory(list);
      },
      () => {},
    );
  }, [uid]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !profile) return;
    const cleanMsg = message.trim();
    if (cleanMsg.length < 5) {
      showToast('Please write at least 5 characters of feedback.', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const feedbackId = generateSafeId('fbk');
      const referenceId = `HX-FBK-${Date.now().toString(36).toUpperCase()}`;
      const contactEmail = (user.email || '').trim().slice(0, 254);

      const payload: Record<string, unknown> = {
        feedbackId,
        referenceId,
        uid: user.uid,
        username: profile.username,
        displayName: (profile.displayName || profile.username).slice(0, 60),
        contactEmail,
        category,
        rating,
        message: cleanMsg.slice(0, 2000),
        status: 'new',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (subject.trim()) {
        payload.subject = subject.trim().slice(0, 120);
      }

      await setDoc(doc(db, 'feedback', feedbackId), payload);

      const emailRes = await sendAndLogEmail(user, {
        category: 'feedback_ack',
        toEmail: contactEmail,
        recipientName: profile.displayName || profile.username,
        referenceId,
        rating,
        message: cleanMsg.slice(0, 1500),
      });

      setThankYou({
        referenceId,
        rating,
        emailSent: emailRes.sent,
        emailStatus: emailRes.status,
        emailTo: contactEmail,
      });
      setSubject('');
      setMessage('');
      setRating(5);
      showToast('Thank you for your feedback!', 'success');
    } catch {
      showToast('Could not submit feedback right now. Please try again.', 'error');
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
            <h1 className="font-display text-lg font-bold tracking-tight">Send Feedback</h1>
            <p className="text-xs text-[var(--text-muted)]">
              Tell HackifyPro what you love or what we should improve
            </p>
          </div>
        </div>
        <Link
          to="/app/settings/privacy/grievance"
          className="inline-flex min-h-[38px] items-center rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)]"
        >
          Complaints &amp; Status
        </Link>
      </header>

      <div className="mx-auto w-full max-w-3xl space-y-6 p-4 sm:p-6">
        {thankYou ? (
          <section className="rounded-2xl border border-[var(--accent)]/45 bg-[var(--surface)] p-6 text-center sm:p-8">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[var(--accent)]/15 text-[var(--accent)]">
              <CheckCircle2 className="h-8 w-8" aria-hidden="true" />
            </div>
            <h2 className="mt-4 font-display text-2xl font-extrabold text-[var(--text)]">
              Thank you for your feedback!
            </h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[var(--text-muted)]">
              We have received your {thankYou.rating}-star feedback and saved it for the HackifyPro team to review.
            </p>
            <div className="mx-auto mt-4 inline-flex items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 py-2 font-mono-tabular text-xs font-semibold text-[var(--accent)]">
              Reference ID: {thankYou.referenceId}
            </div>
            <div className="mx-auto mt-3 flex max-w-md items-center justify-center gap-2 rounded-xl bg-[var(--surface-2)] px-4 py-2.5 text-xs text-[var(--text-muted)]">
              <MailCheck className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
              <span>
                {thankYou.emailSent
                  ? `A thank-you email has been sent to ${thankYou.emailTo}.`
                  : `Your thank-you email for ${thankYou.emailTo} has been logged in the admin panel.`}
              </span>
            </div>
            <div className="mt-6 flex flex-wrap justify-center gap-2.5">
              <button
                type="button"
                onClick={() => setThankYou(null)}
                className="min-h-[42px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
              >
                Send More Feedback
              </button>
              <Link
                to="/app/help"
                className="inline-flex min-h-[42px] items-center rounded-xl border border-[var(--border)] px-5 text-sm font-semibold text-[var(--text)] hover:bg-[var(--surface-2)]"
              >
                Back to Support
              </Link>
            </div>
          </section>
        ) : (
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
            <div className="flex items-center gap-2.5">
              <MessageSquareHeart className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
              <h2 className="font-display text-base font-bold">Share your thoughts</h2>
            </div>
            <p className="mt-1 text-xs text-[var(--text-muted)]">
              A thank-you confirmation will appear here and an email receipt will be sent to{' '}
              <strong className="text-[var(--text)]">{user?.email || 'your email'}</strong>.
            </p>

            <form onSubmit={handleSubmit} className="mt-5 space-y-4">
              <div>
                <p className="mb-2 text-xs font-semibold text-[var(--text-muted)]">Your rating</p>
                <div className="flex items-center gap-2">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <button
                      key={star}
                      type="button"
                      onClick={() => setRating(star)}
                      aria-label={`Rate ${star} out of 5`}
                      className={`flex h-11 w-11 items-center justify-center rounded-xl border transition ${
                        star <= rating
                          ? 'border-amber-400/60 bg-amber-400/15 text-amber-400'
                          : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:border-amber-400/40'
                      }`}
                    >
                      <Star className={`h-5 w-5 ${star <= rating ? 'fill-current' : ''}`} />
                    </button>
                  ))}
                  <span className="ml-1 font-mono-tabular text-xs font-semibold text-[var(--text-muted)]">
                    {rating}/5
                  </span>
                </div>
              </div>

              <div>
                <label htmlFor="fbk-cat" className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                  Category
                </label>
                <select
                  id="fbk-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as FeedbackCategory)}
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm text-[var(--text)]"
                >
                  {FEEDBACK_CATEGORIES.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="fbk-subj" className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                  Subject (optional)
                </label>
                <input
                  id="fbk-subj"
                  type="text"
                  maxLength={120}
                  value={subject}
                  onChange={(e) => setSubject(e.target.value)}
                  placeholder="Short title for your feedback"
                  className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <div>
                <label htmlFor="fbk-msg" className="mb-1 block text-xs font-semibold text-[var(--text-muted)]">
                  Message
                </label>
                <textarea
                  id="fbk-msg"
                  rows={4}
                  maxLength={2000}
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  placeholder="Tell us what worked well or what we should fix or add…"
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3.5 text-sm text-[var(--text)] focus:border-[var(--accent)] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-6 text-sm font-bold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {submitting ? 'Sending Feedback…' : 'Submit Feedback'}
              </button>
            </form>
          </section>
        )}

        {/* My Feedback History */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <h2 className="font-display text-base font-bold">My Feedback ({history.length})</h2>
          {history.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--text-muted)]">
              You have not submitted any feedback yet.
            </p>
          ) : (
            <ul className="mt-4 space-y-3">
              {history.map((item) => {
                const st = STATUS_STYLE[item.status] || STATUS_STYLE.new;
                return (
                  <li
                    key={item.feedbackId}
                    className="space-y-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-amber-400">
                          <Star className="h-3.5 w-3.5 fill-current" />
                          {item.rating}/5
                        </span>
                        <span className="text-sm font-semibold text-[var(--text)]">
                          {item.subject || FEEDBACK_CATEGORIES.find((c) => c.id === item.category)?.label || item.category}
                        </span>
                      </div>
                      <span className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${st.cls}`}>
                        {st.label}
                      </span>
                    </div>
                    <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                      Ref: {item.referenceId} · {item.createdAt?.toDate?.()?.toLocaleString() || 'Just now'}
                    </p>
                    <p className="text-xs leading-relaxed text-[var(--text-muted)]">{item.message}</p>
                    {item.adminReply && (
                      <div className="rounded-lg border border-[var(--accent)]/30 bg-[var(--accent)]/8 px-3 py-2 text-xs">
                        <p className="font-semibold text-[var(--accent)]">Reply from HackifyPro Team</p>
                        <p className="mt-0.5 text-[var(--text)]">{item.adminReply}</p>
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
