import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Copy,
  Download,
  Flag,
  MessageSquare,
  Phone,
  QrCode,
  Share2,
  UserX,
  Video,
} from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { AvatarUpload } from '../components/AvatarUpload';
import { LinkifiedText } from '../components/LinkifiedText';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import { db } from '../lib/firebase';
import type { UsernameReservation } from '../lib/types';
import { generateSafeId, normalizeUsername } from '../lib/validation';

export function ProfilePage() {
  const { username: paramUsername } = useParams();
  const { user, profile, updateProfileData, changeUsername } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();

  const isViewingSelf =
    !paramUsername ||
    normalizeUsername(paramUsername) === (profile?.usernameLowercase || '');

  const [publicUser, setPublicUser] = useState<UsernameReservation | null>(null);
  const [loadingPublic, setLoadingPublic] = useState(false);
  const [notFound, setNotFound] = useState(false);

  // Own profile editor
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [newUsername, setNewUsername] = useState(profile?.username || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || '');
  const [saving, setSaving] = useState(false);
  const [qrUrl, setQrUrl] = useState('');

  // Report modal
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState('Harassment or spam');
  const [reportDetails, setReportDetails] = useState('');

  const targetUsername = isViewingSelf
    ? profile?.username || ''
    : publicUser?.username || '';
  const shareUrl = `https://haxchat.nileshbarela.site/u/${targetUsername}`;

  useEffect(() => {
    if (profile) {
      setDisplayName(profile.displayName || '');
      setNewUsername(profile.username || '');
      setBio(profile.bio || '');
      setPhotoURL(profile.photoURL || '');
    }
  }, [profile]);

  useEffect(() => {
    if (!targetUsername) return;
    QRCode.toDataURL(shareUrl, {
      width: 260,
      margin: 2,
      color: { dark: '#080D0B', light: '#FFFFFF' },
    })
      .then(setQrUrl)
      .catch(() => {});
  }, [targetUsername, shareUrl]);

  useEffect(() => {
    if (isViewingSelf || !paramUsername) return;
    let active = true;
    const lower = normalizeUsername(paramUsername);
    setLoadingPublic(true);
    setNotFound(false);
    getDoc(doc(db, 'usernames', lower))
      .then((snap) => {
        if (!active) return;
        if (!snap.exists()) {
          setNotFound(true);
          setPublicUser(null);
        } else {
          setPublicUser(snap.data() as UsernameReservation);
        }
      })
      .catch(() => {
        if (active) setNotFound(true);
      })
      .finally(() => {
        if (active) setLoadingPublic(false);
      });
    return () => {
      active = false;
    };
  }, [isViewingSelf, paramUsername]);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!profile) return;
    setSaving(true);
    try {
      if (newUsername.toLowerCase() !== profile.usernameLowercase) {
        await changeUsername(newUsername);
      }
      await updateProfileData({ displayName, bio, photoURL });
      showToast('Profile saved.', 'success');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to save profile.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleShareProfileLink = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: `${targetUsername} on HAXCHAT`, url: shareUrl });
      } else {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Profile link copied.', 'success');
      }
    } catch {
      try {
        await navigator.clipboard.writeText(shareUrl);
        showToast('Profile link copied.', 'success');
      } catch {
        showToast('Could not copy link.', 'error');
      }
    }
  };

  const handleShareQrCode = async () => {
    if (!qrUrl) return;
    try {
      const res = await fetch(qrUrl);
      const blob = await res.blob();
      const file = new File([blob], `haxchat-qr-${targetUsername || 'profile'}.png`, {
        type: 'image/png',
      });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `@${targetUsername} QR Code` });
        return;
      }
    } catch {
      // Fallback to direct PNG download below
    }
    const a = document.createElement('a');
    a.href = qrUrl;
    a.download = `haxchat-qr-${targetUsername || 'profile'}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('QR code PNG saved for sharing.', 'success');
  };

  const handleBlock = async () => {
    if (!user || !publicUser) return;
    try {
      await setDoc(doc(db, 'users', user.uid, 'blocks', publicUser.uid), {
        blockerUid: user.uid,
        blockedUid: publicUser.uid,
        blockedUsername: publicUser.username,
        createdAt: serverTimestamp(),
      });
      showToast(`Blocked @${publicUser.username}.`, 'success');
    } catch {
      showToast('Unable to block user.', 'error');
    }
  };

  const handleSubmitReport = async (e: FormEvent) => {
    e.preventDefault();
    if (!user || !publicUser) return;
    const reportId = generateSafeId('rep');
    try {
      await setDoc(doc(db, 'reports', reportId), {
        reportId,
        reporterUid: user.uid,
        targetType: 'user',
        targetId: publicUser.uid,
        reason: reportReason.slice(0, 80),
        details: reportDetails.trim().slice(0, 1000),
        status: 'open',
        createdAt: serverTimestamp(),
      });
      setShowReport(false);
      setReportDetails('');
      showToast('Report submitted for moderation.', 'success');
    } catch {
      showToast('Could not submit report.', 'error');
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
          <ArrowLeft className="h-4 w-4" />
        </button>
        <h1 className="font-display text-lg font-bold tracking-tight">
          {isViewingSelf ? 'My Profile' : `@${normalizeUsername(paramUsername || '')}`}
        </h1>
      </header>

      <div className="mx-auto w-full max-w-4xl p-4 sm:p-6">
        {!isViewingSelf ? (
          loadingPublic ? (
            <div className="animate-pulse rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8">
              <div className="mx-auto h-20 w-20 rounded-full bg-[var(--surface-2)]" />
              <div className="mx-auto mt-4 h-5 w-44 rounded bg-[var(--surface-2)]" />
            </div>
          ) : notFound || !publicUser ? (
            <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
              <UserX className="mx-auto h-10 w-10 text-[var(--text-muted)]" />
              <h2 className="mt-3 font-display text-lg font-bold">User not found</h2>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                No account matches @{normalizeUsername(paramUsername || '')}.
              </p>
              <Link to="/app/search" className="mt-5 inline-flex min-h-[42px] items-center rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]">
                Search Users
              </Link>
            </div>
          ) : (
            <div className="mx-auto max-w-lg rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
              <Avatar name={publicUser.displayName} photoURL={publicUser.photoURL} size="xl" />
              <h2 className="mt-4 font-display text-2xl font-bold">{publicUser.displayName}</h2>
              <p className="text-sm text-[var(--accent)]">@{publicUser.username}</p>
              {publicUser.bio && (
                <p className="mt-3 text-sm leading-relaxed text-[var(--text-muted)]">
                  <LinkifiedText text={publicUser.bio} />
                </p>
              )}
              <p className="mt-3 text-xs text-[var(--text-muted)]">
                Public handle profile — private email is never displayed.
              </p>

              <div className="mt-6 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <button
                  type="button"
                  onClick={() => navigate(`/app/chats?start=${encodeURIComponent(publicUser.username)}`)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] px-3 text-xs font-semibold text-[var(--accent-fg)]"
                >
                  <MessageSquare className="h-4 w-4" /> Message
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/app/calls?target=${encodeURIComponent(publicUser.username)}&type=voice`)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  <Phone className="h-4 w-4" /> Voice
                </button>
                <button
                  type="button"
                  onClick={() => navigate(`/app/calls?target=${encodeURIComponent(publicUser.username)}&type=video`)}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  <Video className="h-4 w-4" /> Video
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareProfileLink()}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  <Share2 className="h-4 w-4" /> Share Link
                </button>
              </div>

              <div className="mt-5 flex items-center justify-center gap-4 border-t border-[var(--border-subtle)] pt-4 text-xs">
                <button
                  type="button"
                  onClick={() => void handleBlock()}
                  className="inline-flex items-center gap-1 font-medium text-[var(--danger)] hover:underline"
                >
                  <Ban className="h-3.5 w-3.5" /> Block User
                </button>
                <button
                  type="button"
                  onClick={() => setShowReport(true)}
                  className="inline-flex items-center gap-1 font-medium text-[var(--text-muted)] hover:text-[var(--text)] hover:underline"
                >
                  <Flag className="h-3.5 w-3.5" /> Report User
                </button>
              </div>
            </div>
          )
        ) : (
          <div className="grid gap-6 md:grid-cols-12">
            <form
              onSubmit={handleSave}
              className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 md:col-span-7"
            >
              <div className="flex items-center gap-4">
                <Avatar name={displayName || 'User'} photoURL={photoURL} size="lg" />
                <div>
                  <h2 className="flex items-center gap-1.5 font-display text-lg font-bold">
                    {profile?.displayName}
                    {profile?.adminVerified && <CheckCircle2 className="h-4 w-4 text-[var(--accent-2)]" />}
                  </h2>
                  <p className="text-xs text-[var(--text-muted)]">@{profile?.username}</p>
                </div>
              </div>

              <div>
                <label htmlFor="prof-name" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Display Name</label>
                <input
                  id="prof-name"
                  type="text"
                  maxLength={60}
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
                />
              </div>

              <div>
                <label htmlFor="prof-handle" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Unique Username</label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-[var(--text-muted)]">@</span>
                  <input
                    id="prof-handle"
                    type="text"
                    maxLength={24}
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
                    className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] pl-8 pr-3.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <span className="mb-2 block text-xs font-medium text-[var(--text-muted)]">Profile Photo</span>
                <AvatarUpload
                  name={displayName || profile?.displayName || 'User'}
                  value={photoURL}
                  onChange={setPhotoURL}
                  size="lg"
                />
              </div>

              <div>
                <label htmlFor="prof-bio" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Bio</label>
                <textarea
                  id="prof-bio"
                  rows={3}
                  maxLength={240}
                  value={bio}
                  onChange={(e) => setBio(e.target.value)}
                  className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={saving}
                className="min-h-[44px] rounded-xl bg-[var(--accent)] px-6 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50"
              >
                {saving ? 'Saving…' : 'Save Profile'}
              </button>
            </form>

            <aside className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center md:col-span-5">
              <h2 className="font-display text-base font-bold">Shareable Handle QR</h2>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Encodes only your public URL — never email or keys.
              </p>
              {qrUrl && (
                <img
                  src={qrUrl}
                  alt={`QR code for @${profile?.username}`}
                  className="mx-auto mt-4 h-48 w-48 rounded-xl border border-[var(--border)] bg-white p-2"
                />
              )}
              <p className="mt-3 font-mono-tabular text-xs text-[var(--accent)]">@{profile?.username}</p>
              <div className="mt-4 flex flex-col gap-2">
                <Link
                  to="/app/share/qr"
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)]"
                >
                  <QrCode className="h-3.5 w-3.5" /> Share QR Code
                </Link>
                <a
                  href={qrUrl}
                  download={`haxchat-qr-${profile?.username || 'profile'}.png`}
                  className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  <Download className="h-3.5 w-3.5" /> Save QR PNG
                </a>
                <Link
                  to="/app/share/link"
                  className="inline-flex min-h-[42px] w-full items-center justify-center gap-1.5 rounded-xl border border-[var(--border)] text-xs font-semibold hover:bg-[var(--surface-2)]"
                >
                  <Copy className="h-3.5 w-3.5" /> Share Profile Link
                </Link>
              </div>
            </aside>
          </div>
        )}
      </div>

      {showReport && publicUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleSubmitReport} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <h2 className="font-display text-lg font-bold">Report @{publicUser.username}</h2>
            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
            >
              <option>Harassment or spam</option>
              <option>Impersonation</option>
              <option>Harmful or abusive content</option>
              <option>Scam or phishing</option>
            </select>
            <textarea
              rows={3}
              maxLength={1000}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Optional context for moderators…"
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowReport(false)} className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-sm">Cancel</button>
              <button type="submit" className="min-h-[40px] rounded-xl bg-[var(--danger)] px-4 text-sm font-semibold text-white">Submit Report</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
