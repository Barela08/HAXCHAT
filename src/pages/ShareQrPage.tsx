import QRCode from 'qrcode';
import { ArrowLeft, Download, Link2, QrCode, ScanLine, Share2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QrScannerModal } from '../components/QrScannerModal';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { checkClientRateLimit, parseHaxchatQrPayload } from '../lib/rateLimit';

export function ShareQrPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const [qrDataUrl, setQrDataUrl] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [scannerOpen, setScannerOpen] = useState(false);

  const username = profile?.username || '';
  const profileUrl = username ? `https://haxchat.nileshbarela.site/u/${username}` : '';

  useEffect(() => {
    if (!profileUrl) return;
    QRCode.toDataURL(profileUrl, {
      width: 360,
      margin: 2,
      color: { dark: '#080D0B', light: '#FFFFFF' },
    })
      .then((url) => {
        setQrDataUrl(url);
        setError(null);
      })
      .catch(() => setError('Could not generate QR code image.'));
  }, [profileUrl]);

  const handleShareQr = async () => {
    if (!qrDataUrl) return;
    try {
      const res = await fetch(qrDataUrl);
      const blob = await res.blob();
      const file = new File([blob], `haxchat-qr-${username || 'profile'}.png`, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `@${username} on HAXCHAT` });
        return;
      }
    } catch {
      // Fall through to PNG save
    }
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `haxchat-qr-${username || 'profile'}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('QR code PNG saved for sharing.', 'success');
  };

  const handleDetected = (raw: string) => {
    setScannerOpen(false);
    const rl = checkClientRateLimit('qr_scan', user?.uid || 'qr');
    if (!rl.allowed) {
      showToast(rl.message || 'Scanning too quickly. Please wait.', 'error');
      return;
    }
    const parsed = parseHaxchatQrPayload(raw);
    if (parsed?.kind === 'profile') {
      navigate(`/u/${parsed.username}`);
    } else if (parsed?.kind === 'link_device') {
      navigate('/app/linked-devices');
    } else {
      showToast('That QR code is not a valid HAXCHAT profile or device code.', 'error');
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => navigate(-1)}
          aria-label="Go back"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight">Share QR Code</h1>
          <p className="text-xs text-[var(--text-muted)]">Encodes only your public @username URL</p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-xl space-y-6 p-4 sm:p-6">
        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center sm:p-8">
          {error ? (
            <p role="alert" className="text-sm text-[var(--danger)]">{error}</p>
          ) : qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt={`HAXCHAT QR code for @${username}`}
              className="mx-auto h-64 w-64 rounded-2xl border border-[var(--border)] bg-white p-3"
            />
          ) : (
            <div className="mx-auto flex h-64 w-64 animate-pulse items-center justify-center rounded-2xl bg-[var(--surface-2)]">
              <QrCode className="h-10 w-10 text-[var(--text-muted)]" aria-hidden="true" />
            </div>
          )}

          <p className="mt-4 font-display text-lg font-bold">{profile?.displayName}</p>
          <p className="font-mono-tabular text-sm text-[var(--accent)]">@{username}</p>

          <div className="mt-5 grid gap-2.5 sm:grid-cols-2">
            <button
              type="button"
              disabled={!qrDataUrl}
              onClick={() => void handleShareQr()}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" /> Share QR Code
            </button>
            <a
              href={qrDataUrl || undefined}
              download={`haxchat-qr-${username || 'profile'}.png`}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-sm font-semibold hover:border-[var(--accent)]"
            >
              <Download className="h-4 w-4" aria-hidden="true" /> Save QR PNG
            </a>
          </div>

          <button
            type="button"
            onClick={() => setScannerOpen(true)}
            className="mt-3 inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
          >
            <ScanLine className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            Scan Someone&apos;s QR Code
          </button>

          <div className="mt-5 border-t border-[var(--border-subtle)] pt-4 text-xs">
            <Link to="/app/share/link" className="inline-flex items-center gap-1.5 font-semibold text-[var(--accent)] hover:underline">
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" /> Share Profile Link Instead
            </Link>
          </div>
        </section>
      </div>

      <QrScannerModal open={scannerOpen} onClose={() => setScannerOpen(false)} onDetect={handleDetected} />
    </div>
  );
}
