import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  CheckCircle2,
  Laptop,
  Loader2,
  Plus,
  QrCode,
  ScanLine,
  ShieldCheck,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QrScannerModal } from '../components/QrScannerModal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { db } from '../lib/firebase';
import { checkClientRateLimit, parseDeviceLabel, parseHaxchatQrPayload } from '../lib/rateLimit';
import type { LinkedDevice } from '../lib/types';
import { formatRelativeTime, generateSafeId } from '../lib/validation';

interface PendingApproval {
  pairId: string;
  pairingCode: string;
  deviceName: string;
  browser: string;
  platform: string;
  expiresAt: number;
}

export function LinkedDevicesPage() {
  const { user } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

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

  const lookupPairing = async (params: { pairId?: string; code?: string }) => {
    if (!user) return;
    setError(null);
    const rl = checkClientRateLimit('device_link', uid);
    if (!rl.allowed) {
      setError(rl.message || 'Too many requests. Wait a moment.');
      return;
    }

    setLookingUp(true);
    try {
      const token = await user.getIdToken();
      const qs = new URLSearchParams();
      if (params.pairId) qs.set('pairId', params.pairId);
      if (params.code) qs.set('code', params.code.trim().toUpperCase());
      const res = await fetch(`/api/devices/pair/lookup?${qs.toString()}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not find that pairing code.');
        return;
      }
      setPending(data as PendingApproval);
    } catch {
      setError('Network error while checking pairing code.');
    } finally {
      setLookingUp(false);
    }
  };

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
    try {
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
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Could not approve that device.');
        setPending(null);
        return;
      }

      const deviceId = String(data.deviceId || generateSafeId('dev'));
      await setDoc(doc(db, 'users', uid, 'linkedDevices', deviceId), {
        deviceId,
        ownerUid: uid,
        deviceName: String(data.deviceName || pending.deviceName).slice(0, 80),
        browser: String(data.browser || pending.browser).slice(0, 40),
        platform: String(data.platform || pending.platform).slice(0, 40),
        status: 'active',
        pairedVia: data.pairedVia === 'code' ? 'code' : 'qr',
        lastActiveAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });

      setPending(null);
      setManualCode('');
      showToast(`Linked ${data.deviceName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save linked device.');
    } finally {
      setApproving(false);
    }
  };

  const handleLinkThisBrowser = async () => {
    if (!uid) return;
    const rl = checkClientRateLimit('device_link', `${uid}_self`);
    if (!rl.allowed) {
      setError(rl.message || 'Please wait before adding another device.');
      return;
    }
    try {
      const label = parseDeviceLabel(navigator.userAgent);
      const deviceId = generateSafeId('dev');
      await setDoc(doc(db, 'users', uid, 'linkedDevices', deviceId), {
        deviceId,
        ownerUid: uid,
        deviceName: label.deviceName,
        browser: label.browser,
        platform: label.platform,
        status: 'active',
        pairedVia: 'web',
        lastActiveAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      });
      showToast(`Registered ${label.deviceName}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not register this browser.');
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
            Pair another browser using the live camera scanner or an 8-character code from <Link to="/link-device" className="text-[var(--accent)] hover:underline">/link-device</Link>.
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
      <div className="grid gap-4 md:grid-cols-2">
        <form onSubmit={handleManualSubmit} className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex items-center gap-2">
            <QrCode className="h-5 w-5 text-[var(--accent)]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold">Enter Pairing Code</h2>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Open <span className="font-mono-tabular text-[var(--text)]">/link-device</span> on your laptop or desktop and type the code shown there.
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value.toUpperCase())}
              placeholder="XXXX-XXXX"
              maxLength={9}
              aria-label="8-character pairing code"
              className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 font-mono-tabular text-sm uppercase tracking-wider focus:border-[var(--accent)] focus:outline-none"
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

        <div className="flex flex-col justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-5 w-5 text-[var(--accent-2)]" aria-hidden="true" />
              <h2 className="font-display text-base font-bold">This Browser</h2>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
              Record this current browser session in your linked devices registry so you can monitor all authorized devices in one place.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void handleLinkThisBrowser()}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)]"
            >
              <Plus className="h-3.5 w-3.5" />
              Register Current Device
            </button>
            <Link
              to="/link-device"
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
            >
              Open Web QR Page
            </Link>
          </div>
        </div>
      </div>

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
            No linked devices recorded yet. Scan a QR code from <Link to="/link-device" className="text-[var(--accent)] hover:underline">/link-device</Link> or register this browser above.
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
        subtitle="Scan a HAXCHAT /link-device QR to pair a browser, or scan a user's profile QR to open their handle."
        onClose={() => setScannerOpen(false)}
        onDetect={handleQrDetect}
      />
    </div>
  );
}
