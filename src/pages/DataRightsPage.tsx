import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  where,
} from 'firebase/firestore';
import {
  ArrowLeft,
  Download,
  FileText,
  Scale,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { fetchConsentHistory } from '../lib/consentService';
import { db } from '../lib/firebase';
import type { DataRightsRequest, DataRightsRequestType } from '../lib/types';
import { generateSafeId } from '../lib/validation';

const REQUEST_TYPE_LABELS: Record<DataRightsRequestType, string> = {
  access_export: 'Access / Export My Data',
  correction: 'Correction of Inaccurate Data',
  completion: 'Completion of Incomplete Data',
  erasure: 'Erasure / Deletion Request',
  consent_withdrawal: 'Withdrawal of Consent Follow-up',
  nomination: 'Nomination Right (DPDP Sec. 14)',
};

export function DataRightsPage() {
  const { user, profile, privateInfo, deleteAccount } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const uid = user?.uid || '';

  const [requests, setRequests] = useState<DataRightsRequest[]>([]);
  const [requestType, setRequestType] = useState<DataRightsRequestType>('correction');
  const [details, setDetails] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Deliberate unchecked deletion workflow
  const [showDeleteBox, setShowDeleteBox] = useState(false);
  const [delAckChecked, setDelAckChecked] = useState(false);
  const [delConfirmText, setDelConfirmText] = useState('');
  const [delPassword, setDelPassword] = useState('');
  const [delBusy, setDelBusy] = useState(false);

  const hasPasswordProvider = Boolean(user?.providerData.some((p) => p.providerId === 'password'));

  useEffect(() => {
    if (!uid) return;
    const q = query(
      collection(db, 'dataRightsRequests'),
      where('uid', '==', uid),
      orderBy('createdAt', 'desc'),
      limit(30),
    );
    const unsub = onSnapshot(
      q,
      (snap) => setRequests(snap.docs.map((d) => d.data() as DataRightsRequest)),
      () => {},
    );
    return unsub;
  }, [uid]);

  const handleExportJson = async () => {
    if (!uid) return;
    setExporting(true);
    try {
      const [consents, blocksSnap, devicesSnap, chatsSnap] = await Promise.all([
        fetchConsentHistory(uid).catch(() => []),
        getDocs(query(collection(db, 'users', uid, 'blocks'), limit(100))).catch(() => null),
        getDocs(query(collection(db, 'users', uid, 'linkedDevices'), limit(50))).catch(() => null),
        getDocs(query(collection(db, 'users', uid, 'chats'), limit(100))).catch(() => null),
      ]);

      const exportBundle = {
        exportedAt: new Date().toISOString(),
        service: 'HAXCHAT by HackifyPro',
        publicProfile: profile,
        privateInfo: privateInfo
          ? {
              uid: privateInfo.uid,
              email: privateInfo.email,
              phoneCountryCode: privateInfo.phoneCountryCode || null,
              phoneNumber: privateInfo.phoneNumber || null,
              phoneVisibility: privateInfo.phoneVisibility || 'nobody',
              notificationSettings: privateInfo.notificationSettings || null,
              e2eeStatus: privateInfo.e2eeStatus || 'pending',
            }
          : null,
        consentHistory: consents.map((c) => ({
          consentId: c.consentId,
          purposeId: c.purposeId,
          noticeVersion: c.noticeVersion,
          status: c.status,
          action: c.action,
          method: c.method,
          timestamp: c.timestamp?.toDate?.()?.toISOString() || null,
        })),
        blockedAccounts: blocksSnap ? blocksSnap.docs.map((d) => d.data()) : [],
        linkedDevices: devicesSnap ? devicesSnap.docs.map((d) => d.data()) : [],
        chatMetadata: chatsSnap ? chatsSnap.docs.map((d) => d.data()) : [],
        notes:
          'This export contains your account profile, private settings, consent audit records, blocks, linked devices, and inbox metadata. Full message threads remain readable inside each conversation.',
      };

      const blob = new Blob([JSON.stringify(exportBundle, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `haxchat-data-export-${profile?.username || 'account'}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      // Log export request record transparently
      const requestId = generateSafeId('drr');
      await setDoc(doc(db, 'dataRightsRequests', requestId), {
        requestId,
        uid,
        username: profile?.username || 'user',
        email: user?.email || '',
        requestType: 'access_export',
        details: 'Self-service JSON account data export generated in browser.',
        status: 'completed',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      showToast('Your account data JSON has been downloaded.', 'success');
    } catch {
      showToast('Unable to export your data right now. Please try again.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleSubmitRequest = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid || !profile) return;
    const cleanDetails = details.trim();
    if (cleanDetails.length < 10) {
      showToast('Please describe your request (at least 10 characters).', 'error');
      return;
    }
    setSubmitting(true);
    try {
      const requestId = generateSafeId('drr');
      await setDoc(doc(db, 'dataRightsRequests', requestId), {
        requestId,
        uid,
        username: profile.username,
        email: user?.email || '',
        requestType,
        details: cleanDetails.slice(0, 1500),
        status: 'submitted',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      setDetails('');
      showToast('Data rights request submitted. Track its status below.', 'success');
    } catch {
      showToast('Could not submit request. Please try again.', 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmDelete = async (e: FormEvent) => {
    e.preventDefault();
    if (!delAckChecked) {
      showToast('Tick the confirmation box after reading what will be deleted.', 'error');
      return;
    }
    if (delConfirmText !== 'DELETE') {
      showToast('Type DELETE in capital letters to proceed.', 'error');
      return;
    }
    setDelBusy(true);
    try {
      await deleteAccount(hasPasswordProvider ? delPassword : undefined);
      navigate('/', { replace: true });
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Account deletion failed.', 'error');
    } finally {
      setDelBusy(false);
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
          <h1 className="font-display text-lg font-bold tracking-tight">Data Rights Centre</h1>
          <p className="text-xs text-[var(--text-muted)]">
            DPDP Act, 2023 rights for your HAXCHAT account · Powered by HackifyPro
          </p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-4xl space-y-6 p-4 sm:p-6">
        {/* Quick actions */}
        <div className="grid gap-4 sm:grid-cols-2">
          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-center gap-2 text-[var(--accent)]">
              <Download className="h-5 w-5" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-[var(--text)]">Export My Data</h2>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
              Download a JSON summary of your public profile, private contact info, immutable consent log, blocked accounts, linked devices, and chat metadata.
            </p>
            <button
              type="button"
              onClick={() => void handleExportJson()}
              disabled={exporting}
              className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              {exporting ? 'Preparing Export…' : 'Download JSON Export'}
            </button>
          </section>

          <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
            <div className="flex items-center gap-2 text-[var(--accent-2)]">
              <Scale className="h-5 w-5" aria-hidden="true" />
              <h2 className="font-display text-base font-bold text-[var(--text)]">Consent &amp; Grievances</h2>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[var(--text-muted)]">
              Withdraw optional permissions anytime in Privacy Settings, or file a formal privacy grievance with a trackable reference ID.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Link
                to="/app/settings/privacy"
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--border)] px-3.5 text-xs font-semibold hover:border-[var(--accent)]"
              >
                Manage Consents
              </Link>
              <Link
                to="/app/settings/privacy/grievance"
                className="inline-flex min-h-[40px] items-center rounded-xl border border-[var(--border)] px-3.5 text-xs font-semibold hover:border-[var(--accent)]"
              >
                Submit Grievance
              </Link>
            </div>
          </section>
        </div>

        {/* Submit a Formal Data Rights Request */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <div className="flex items-center gap-2">
            <FileText className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold">Submit a Data Rights Request</h2>
          </div>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            Use this form for correction, completion, erasure follow-up, consent withdrawal assistance, or nomination requests (Section 14, DPDP Act 2023). Note: automated legal verification of nominees is subject to legal review.
          </p>

          <form onSubmit={handleSubmitRequest} className="mt-4 space-y-4">
            <div>
              <label htmlFor="drr-type" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Request Type
              </label>
              <select
                id="drr-type"
                value={requestType}
                onChange={(e) => setRequestType(e.target.value as DataRightsRequestType)}
                className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              >
                {(Object.keys(REQUEST_TYPE_LABELS) as DataRightsRequestType[]).map((key) => (
                  <option key={key} value={key}>
                    {REQUEST_TYPE_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="drr-details" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">
                Request Details
              </label>
              <textarea
                id="drr-details"
                rows={4}
                maxLength={1500}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="Describe what data should be corrected, completed, erased, or nominated…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm focus:border-[var(--accent)] focus:outline-none"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Submit Request'}
            </button>
          </form>
        </section>

        {/* Request Status History */}
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
          <h2 className="font-display text-base font-bold">My Request History ({requests.length})</h2>
          {requests.length === 0 ? (
            <p className="mt-2 text-xs text-[var(--text-muted)]">No data rights requests submitted yet.</p>
          ) : (
            <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
              {requests.map((r) => (
                <li key={r.requestId} className="space-y-1 py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{REQUEST_TYPE_LABELS[r.requestType]}</p>
                    <span className="rounded-full border border-[var(--border)] bg-[var(--bg)] px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-wide text-[var(--text-muted)]">
                      {r.status.replace('_', ' ')}
                    </span>
                  </div>
                  <p className="text-xs text-[var(--text-muted)]">{r.details}</p>
                  {r.adminNotes && (
                    <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg)] px-3 py-2 text-xs text-[var(--text)]">
                      <strong>Admin response:</strong> {r.adminNotes}
                    </p>
                  )}
                  <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                    Ref: {r.requestId} · {r.createdAt?.toDate?.()?.toLocaleString() || 'Pending timestamp'}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Deliberate Account & Data Deletion Workflow */}
        <section className="rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-6">
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--danger)]" aria-hidden="true" />
            <div>
              <h2 className="font-display text-base font-bold text-[var(--danger)]">
                Account &amp; Personal Data Deletion
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                Review carefully before deleting your account:
              </p>
              <ul className="mt-2 list-disc space-y-1 pl-4 text-xs leading-relaxed text-[var(--text-muted)]">
                <li><strong className="text-[var(--text)]">Deleted immediately:</strong> Public profile, unique @username reservation, private contact info (email &amp; phone), SHA-256 phone discovery hash, and Firebase Authentication login.</li>
                <li><strong className="text-[var(--text)]">Retained / requires review:</strong> Messages you sent inside other participants&apos; conversations, community ownership records (transfer or delete communities first), and immutable consent/grievance audit logs retained for compliance accountability.</li>
                <li><strong className="text-[var(--text)]">Sessions &amp; recovery:</strong> All active sessions become invalid and permanent account recovery is not possible.</li>
              </ul>
            </div>
          </div>

          {!showDeleteBox ? (
            <button
              type="button"
              onClick={() => {
                setDelAckChecked(false); // Always unchecked
                setDelConfirmText('');
                setDelPassword('');
                setShowDeleteBox(true);
              }}
              className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--danger-bg)] px-4 text-xs font-semibold text-[var(--danger)]"
            >
              <Trash2 className="h-4 w-4" /> Proceed to Account Deletion
            </button>
          ) : (
            <form onSubmit={handleConfirmDelete} className="mt-4 space-y-3 border-t border-[var(--border-subtle)] pt-4">
              <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
                <input
                  type="checkbox"
                  checked={delAckChecked}
                  onChange={(e) => setDelAckChecked(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--danger)]"
                />
                <span>
                  I understand what is deleted immediately, what may be retained for operational/legal accountability, and that this permanent action cannot be undone.
                </span>
              </label>

              {hasPasswordProvider && (
                <input
                  type="password"
                  value={delPassword}
                  onChange={(e) => setDelPassword(e.target.value)}
                  placeholder="Enter your current password to reauthenticate"
                  required
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
                />
              )}

              <input
                type="text"
                value={delConfirmText}
                onChange={(e) => setDelConfirmText(e.target.value)}
                placeholder="Type DELETE to confirm"
                required
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowDeleteBox(false)}
                  className="min-h-[42px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={delBusy || !delAckChecked || delConfirmText !== 'DELETE'}
                  className="min-h-[42px] rounded-xl bg-[var(--danger)] px-4 text-xs font-semibold text-white disabled:opacity-50"
                >
                  {delBusy ? 'Deleting…' : 'Permanently Delete Account'}
                </button>
              </div>
            </form>
          )}
        </section>
      </div>
    </div>
  );
}
