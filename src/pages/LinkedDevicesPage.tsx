import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Laptop,
  Loader2,
  QrCode,
  ScanLine,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { QrScannerModal } from '../components/QrScannerModal';
import { useAuth } from '../contexts/AuthContext';
import { useConfirm } from '../contexts/ConfirmContext';
import { useToast } from '../contexts/ToastContext';
import { db } from '../lib/firebase';
import { checkClientRateLimit, parseHaxchatQrPayload } from '../lib/rateLimit';
import type { LinkedDevice } from '../lib/types';
import { formatRelativeTime } from '../lib/validation';

const PAIR_CODE_REGEX = /^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
const PAIR_TTL_MS = 5 * 60 * 1000;

interface PendingApproval {
  pairId: string;
  pairingCode: string;
  pairedVia: 'qr' | 'code';
  deviceName: string;
  browser: string;
  platform: string;
}

interface PairingSessionDoc {
  code?: string;
  pairToken?: string;
  deviceName?: string;
  browser?: string;
  platform?: string;
  status?: 'pending' | 'approved';
  createdAt?: { toMillis?: () => number };
}

function normalizePairingCode(raw?: string): string {
  if (!raw) return '';
  const clean = raw.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  if (clean.length === 8) return `${clean.slice(0, 4)}-${clean.slice(4)}`;
  return raw.trim().toUpperCase();
}

export function LinkedDevicesPage() {
  const { user } = useAuth();
  const confirmAction = useConfirm();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const autoCheckedRef = useRef(false);

  const [devices, setDevices] = useState<LinkedDevice[]>([]);
  const [loading, setLoading] = useState(true);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [lookingUp, setLookingUp] = useState(false);
  const [approving, setApproving] = useState(false);
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [error, setError] = useState<string | null>(null);

  const uid = user?.uid || '';

  useEffect(() => {
    if (!uid) return;
    const unsub = onSnapshot(
      collection(db, 'users', uid, 'linkedDevices'),
      (snap) => {
        const list = snap.docs
          .map((d) => d.data() as LinkedDevice)
          .sort((a, b) => (b.lastActiveAt?.toMillis?.() ?? 0) - (a.lastActiveAt?.toMillis?.() ?? 0));
        setDevices(list);
        setLoading(false);
      },
      () => setLoading(false),
    );
    return unsub;
  }, [uid]);

  const [pendingMode, setPendingMode] = useState<'firestore' | 'api'>('firestore');

  const lookupPairing = useCallback(async (params: { pairId?: string; code?: string }) => {
    if (!user) return;
    setError(null);
    const rl = checkClientRateLimit('device_link', uid);
    if (!rl.allowed) {
      setError(rl.message || 'Too many requests. Wait a moment.');
      return;
    }

    const formatted = normalizePairingCode(params.code);
    if (!PAIR_CODE_REGEX.test(formatted) && !params.pairId) {
      setError('Enter a valid 8-character pairing code (example: ABCD-2345).');
      return;
    }

    setLookingUp(true);
    try {
      let resolvedViaApi = false;
      if (PAIR_CODE_REGEX.test(formatted)) {
        try {
          const snap = await getDoc(doc(db, 'devicePairingSessions', formatted));
          if (snap.exists()) {
            const data = snap.data() as PairingSessionDoc;
            if (data.status !== 'pending') {
              setError('This pairing code was already used. Generate a new QR code on the other browser.');
              return;
            }
            if (params.pairId && data.pairToken && data.pairToken !== params.pairId) {
              setError('That QR link does not match the active pairing session. Please rescan the latest QR.');
              return;
            }
            const createdAtMs = data.createdAt?.toMillis?.() ?? 0;
            if (createdAtMs > 0 && Date.now() > createdAtMs + PAIR_TTL_MS + 15_000) {
              setError('This pairing code has expired. Tap Refresh Code on the other browser.');
              return;
            }
            setPendingMode('firestore');
            setPending({
              pairId: String(data.pairToken || params.pairId || ''),
              pairingCode: formatted,
              pairedVia: params.pairId ? 'qr' : 'code',
              deviceName: String(data.deviceName || 'Web Browser'),
              browser: String(data.browser || 'Browser'),
              platform: String(data.platform || 'Web'),
            });
            return;
          }
          resolvedViaApi = true;
        } catch (fsErr) {
          const errCode =
            typeof fsErr === 'object' && fsErr !== null && 'code' in fsErr
              ? String((fsErr as { code: unknown }).code)
              : '';
          if (errCode !== 'permission-denied') {
            throw fsErr;
          }
          resolvedViaApi = true;
        }
      } else {
        resolvedViaApi = true;
      }

      if (resolvedViaApi) {
        const token = await user.getIdToken();
        const qs = new URLSearchParams();
        if (params.pairId) qs.set('pairId', params.pairId);
        if (formatted) qs.set('code', formatted);
        const res = await fetch(`/api/devices/pair/lookup?${qs.toString()}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/json')) {
          const data = (await res.json()) as {
            pairId: string;
            pairingCode: string;
            deviceName?: string;
            browser?: string;
            platform?: string;
          };
          setPendingMode('api');
          setPending({
            pairId: data.pairId,
            pairingCode: data.pairingCode,
            pairedVia: params.pairId ? 'qr' : 'code',
            deviceName: String(data.deviceName || 'Web Browser'),
            browser: String(data.browser || 'Browser'),
            platform: String(data.platform || 'Web'),
          });
          return;
        }
        if (res.status === 404 && contentType.includes('application/json')) {
          setError('Pairing code not found or expired. Refresh the QR code on the other browser and try again.');
          return;
        }
        setError('Could not verify pairing code right now. Make sure the latest database security rules are published and try again.');
      }
    } catch {
      setError('Network error while checking pairing code.');
    } finally {
      setLookingUp(false);
    }
  }, [user, uid]);

  // Auto-open approval dialog when arriving from a direct /app/linked-devices?pair=...&code=... link
  useEffect(() => {
    if (!user || autoCheckedRef.current) return;
    const pairParam = searchParams.get('pair')?.trim() || '';
    const codeParam = searchParams.get('code')?.trim() || '';
    if (!pairParam && !codeParam) return;
    autoCheckedRef.current = true;
    const next = new URLSearchParams(searchParams);
    next.delete('pair');
    next.delete('code');
    setSearchParams(next, { replace: true });
    void lookupPairing({ pairId: pairParam || undefined, code: codeParam || undefined });
  }, [user, searchParams, setSearchParams, lookupPairing]);

  const handleQrDetect = (raw: string) => {
    setScannerOpen(false);
    const parsed = parseHaxchatQrPayload(raw);
    if (!parsed) {
      setError('That QR code is not a valid HAXCHAT pairing code or public profile link.');
      return;
    }
    if (parsed.kind === 'profile') {
      showToast(`Opened profile @${parsed.username}`);
      navigate(`/app/profile/${parsed.username}`);
      return;
    }
    void lookupPairing({ pairId: parsed.pairId, code: parsed.code });
  };

  const handleManualSubmit = (e: FormEvent) => {
    e.preventDefault();
    const cleaned = manualCode.trim().toUpperCase();
    if (!cleaned) {
      setError('Enter the 8-character pairing code shown on the other browser.');
      return;
    }
    void lookupPairing({ code: cleaned });
  };

  const handleConfirmApprove = async () => {
    if (!pending || !user || !uid) return;
    setError(null);
    setApproving(true);
    const bytes = new Uint8Array(10);
    crypto.getRandomValues(bytes);
    const deviceId = `dev_${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;
    const devRef = doc(db, 'users', uid, 'linkedDevices', deviceId);
    let wroteFirestoreDoc = false;
    try {
      await setDoc(devRef, {
        deviceId,
        ownerUid: uid,
        deviceName: String(pending.deviceName || 'Web Browser').slice(0, 80),
        browser: String(pending.browser || 'Browser').slice(0, 40),
        platform: String(pending.platform || 'Web').slice(0, 40),
        status: 'active',
        pairedVia: pending.pairedVia,
        lastActiveAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
      wroteFirestoreDoc = true;

      if (pendingMode === 'api') {
        const token = await user.getIdToken();
        const res = await fetch('/api/devices/pair/approve', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            pairId: pending.pairId,
            code: pending.pairingCode,
            deviceId,
          }),
        });
        if (!res.ok) {
          throw new Error('Could not complete pairing approval. Please refresh the QR code and try again.');
        }
      } else {
        await updateDoc(doc(db, 'devicePairingSessions', pending.pairingCode), {
          status: 'approved',
          approvedDeviceId: deviceId,
          approvedAt: serverTimestamp(),
        });
      }

      setPending(null);
      setManualCode('');
      showToast(`Linked ${pending.deviceName}`);
    } catch (err) {
      if (wroteFirestoreDoc) {
        await deleteDoc(devRef).catch(() => {});
      }
      const errCode =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      if (errCode === 'permission-denied') {
        setError('This pairing code has expired or was already used. Refresh the QR code on the other browser and try again.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to save linked device.');
      }
      setPending(null);
    } finally {
      setApproving(false);
    }
  };

  const handleRevoke = async (device: LinkedDevice) => {
    if (!uid) return;
    try {
      await updateDoc(doc(db, 'users', uid, 'linkedDevices', device.deviceId), {
        status: 'revoked',
        lastActiveAt: serverTimestamp(),
      });
      showToast(`Revoked ${device.deviceName}`);
    } catch {
      showToast('Could not revoke device.', 'error');
    }
  };

  const handleRemove = async (device: LinkedDevice) => {
    if (!uid) return;
    const ok = await confirmAction({
      title: `Remove ${device.deviceName}?`,
      message: 'Kya aap is linked device ko delete karna chahte hain?',
      confirmLabel: 'Yes, Remove',
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'linkedDevices', device.deviceId));
      showToast(`Removed ${device.deviceName}`);
    } catch {
      showToast('Could not remove device.', 'error');
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text)]">
            Linked Devices &amp; QR Scanner
          </h1>
          <p className="text-sm text-[var(--text-muted)]">
            Pair another browser using the live camera scanner or an 8-character pairing code.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setScannerOpen(true)}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
        >
          <ScanLine className="h-4 w-4" aria-hidden="true" />
          Scan QR Code
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-3 text-sm text-[var(--danger)]">
          {error}
        </div>
      )}

      {/* Link controls */}
      <form onSubmit={handleManualSubmit} className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <div className="flex items-center gap-2">
          <QrCode className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
          <h2 className="font-display text-base font-bold">Enter Pairing Code</h2>
        </div>
        <p className="text-xs text-[var(--text-muted)]">
          Enter the 8-character pairing code displayed on your other browser to approve it.
        </p>
        <div className="flex max-w-md gap-2">
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value.toUpperCase())}
            placeholder="XXXX-XXXX"
            maxLength={9}
            aria-label="8-character pairing code"
            className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 font-mono-tabular text-sm uppercase tracking-wider focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={lookingUp}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-sm font-semibold text-[var(--text)] hover:border-[var(--accent)] disabled:opacity-50"
          >
            {lookingUp && <Loader2 className="h-4 w-4 animate-spin" />}
            Verify
          </button>
        </div>
      </form>

      {/* Linked Devices List */}
      <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
        <h2 className="font-display text-base font-bold">Your Linked Devices ({devices.length})</h2>
        <p className="mt-0.5 text-xs text-[var(--text-muted)]">
          Synced live with your HAXCHAT account.
        </p>

        {loading ? (
          <div className="flex items-center gap-2 py-8 text-sm text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
            Loading devices…
          </div>
        ) : devices.length === 0 ? (
          <div className="py-10 text-center text-sm text-[var(--text-muted)]">
            No linked devices recorded yet. Scan a pairing QR code or enter a pairing code above.
          </div>
        ) : (
          <ul className="mt-4 divide-y divide-[var(--border-subtle)]">
            {devices.map((device) => {
              const isMobile = /android|ios/i.test(device.platform);
              const Icon = isMobile ? Smartphone : Laptop;
              return (
                <li key={device.deviceId} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--surface-2)] text-[var(--accent)]">
                      <Icon className="h-5 w-5" aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-[var(--text)]">
                        {device.deviceName}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        {device.status === 'active' ? 'Active' : 'Revoked'} · Paired via {device.pairedVia.toUpperCase()} · {formatRelativeTime(device.lastActiveAt?.toMillis?.() ?? null)}
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {device.status === 'active' && (
                      <button
                        type="button"
                        onClick={() => void handleRevoke(device)}
                        className="min-h-[38px] rounded-xl border border-[var(--danger)]/40 px-3 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                      >
                        Revoke
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleRemove(device)}
                      aria-label={`Remove ${device.deviceName}`}
                      className="flex h-[38px] w-[38px] items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Pending approval confirmation dialog */}
      {pending && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm device link"
        >
          <div className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center gap-3">
              <CheckCircle2 className="h-7 w-7 text-[var(--accent)]" />
              <div>
                <h2 className="font-display text-lg font-bold">Approve Linked Device?</h2>
                <p className="text-xs text-[var(--text-muted)]">Code {pending.pairingCode}</p>
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4 text-sm">
              <p className="font-semibold text-[var(--text)]">{pending.deviceName}</p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Browser: {pending.browser} · Platform: {pending.platform}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPending(null)}
                className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] text-sm font-semibold hover:bg-[var(--surface-2)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={approving}
                onClick={() => void handleConfirmApprove()}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-60"
              >
                {approving && <Loader2 className="h-4 w-4 animate-spin" />}
                Approve Device
              </button>
            </div>
          </div>
        </div>
      )}

      <QrScannerModal
        open={scannerOpen}
        title="Scan Device or Profile QR"
        subtitle="Scan a HAXCHAT device pairing QR to link a browser, or scan a user's profile QR to open their handle."
        onClose={() => setScannerOpen(false)}
        onDetect={handleQrDetect}
      />
    </div>
  );
}
