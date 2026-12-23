import { collection, deleteDoc, doc, onSnapshot, query } from 'firebase/firestore';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  Bell,
  Copy,
  Download,
  HardDrive,
  Lock,
  LogOut,
  Monitor,
  Moon,
  QrCode,
  ScanLine,
  Shield,
  Sun,
  Trash2,
  User,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AvatarUpload } from '../components/AvatarUpload';
import { MessageStatusLegend } from '../components/MessageStatusIcon';
import { QrScannerModal } from '../components/QrScannerModal';
import { useAuth } from '../contexts/AuthContext';
import { useTheme } from '../contexts/ThemeContext';
import { db } from '../lib/firebase';
import { checkClientRateLimit, parseHaxchatQrPayload } from '../lib/rateLimit';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_PRIVACY_SETTINGS,
  type BlockEntry,
  type NotificationSettings,
  type PrivacySettings,
  type ThemePreference,
  type VisibilityOption,
} from '../lib/types';
import { validatePassword } from '../lib/validation';

export function SettingsPage() {
  const {
    user,
    profile,
    privateInfo,
    updateProfileData,
    updateNotifications,
    changeUsername,
    changePassword,
    deleteAccount,
    logout,
  } = useAuth();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const { section: routeSection } = useParams<{ section?: string }>();

  type SettingsSection = 'account' | 'privacy' | 'security' | 'appearance' | 'notifications' | 'storage' | 'qr' | 'about';
  const validSections: SettingsSection[] = ['account', 'privacy', 'security', 'appearance', 'notifications', 'storage', 'qr', 'about'];
  const initialSection: SettingsSection =
    routeSection && validSections.includes(routeSection as SettingsSection)
      ? (routeSection as SettingsSection)
      : 'account';

  const [section, setSection] = useState<SettingsSection>(initialSection);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchable, setSearchable] = useState<boolean>(profile?.searchable !== false);
  const [storageInfo, setStorageInfo] = useState<{ usage?: number; quota?: number } | null>(null);

  useEffect(() => {
    if (routeSection && validSections.includes(routeSection as SettingsSection)) {
      setSection(routeSection as SettingsSection);
    }
  }, [routeSection]);

  useEffect(() => {
    if (section === 'storage' && navigator.storage?.estimate) {
      navigator.storage
        .estimate()
        .then((est) => setStorageInfo({ usage: est.usage, quota: est.quota }))
        .catch(() => {});
    }
  }, [section]);

  // Account fields
  const [displayName, setDisplayName] = useState(profile?.displayName || '');
  const [bio, setBio] = useState(profile?.bio || '');
  const [photoURL, setPhotoURL] = useState(profile?.photoURL || '');
  const [newUsername, setNewUsername] = useState(profile?.username || '');
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');

  // Privacy & Blocked
  const [privacy, setPrivacy] = useState<PrivacySettings>(profile?.privacySettings || DEFAULT_PRIVACY_SETTINGS);
  const [blocked, setBlocked] = useState<BlockEntry[]>([]);

  // Notifications
  const [notifs, setNotifs] = useState<NotificationSettings>(
    privateInfo?.notificationSettings || DEFAULT_NOTIFICATION_SETTINGS,
  );
  const [browserNotifState, setBrowserNotifState] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );

  // QR
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [cameraScanOpen, setCameraScanOpen] = useState(false);
  const qrFileRef = useRef<HTMLInputElement>(null);

  // Delete account modal
  const [showDelete, setShowDelete] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePass, setDeletePass] = useState('');

  const uid = user?.uid || '';
  const hasPasswordProvider = Boolean(user?.providerData.some((p) => p.providerId === 'password'));
  const profileShareUrl = `https://haxchat.nileshbarela.site/u/${profile?.username || ''}`;

  useEffect(() => {
    setDisplayName(profile?.displayName || '');
    setBio(profile?.bio || '');
    setPhotoURL(profile?.photoURL || '');
    setNewUsername(profile?.username || '');
    setSearchable(profile?.searchable !== false);
    if (profile?.privacySettings) setPrivacy(profile.privacySettings);
  }, [profile]);

  useEffect(() => {
    if (privateInfo?.notificationSettings) setNotifs(privateInfo.notificationSettings);
  }, [privateInfo]);

  useEffect(() => {
    if (!uid) return;
    const unsub = onSnapshot(query(collection(db, 'users', uid, 'blocks')), (snap) => {
      setBlocked(snap.docs.map((d) => d.data() as BlockEntry));
    });
    return unsub;
  }, [uid]);

  useEffect(() => {
    if (!profile?.username) return;
    QRCode.toDataURL(profileShareUrl, {
      width: 280,
      margin: 2,
      color: { dark: '#080D0B', light: '#FFFFFF' },
    })
      .then(setQrDataUrl)
      .catch(() => {});
  }, [profile?.username, profileShareUrl]);

  const flash = (msg: string, isError = false) => {
    if (isError) {
      setErrorMsg(msg);
      setStatusMsg(null);
    } else {
      setStatusMsg(msg);
      setErrorMsg(null);
    }
  };

  const handleSaveProfile = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await updateProfileData({ displayName, bio, photoURL });
      flash('Profile updated.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Update failed.', true);
    }
  };

  const handleChangeUsername = async (e: FormEvent) => {
    e.preventDefault();
    try {
      await changeUsername(newUsername);
      flash(`Username updated to @${newUsername}.`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not change username.', true);
    }
  };

  const handleChangePassword = async (e: FormEvent) => {
    e.preventDefault();
    const pErr = validatePassword(newPass);
    if (pErr) return flash(pErr, true);
    try {
      await changePassword(curPass, newPass);
      setCurPass('');
      setNewPass('');
      flash('Password changed successfully.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to change password.', true);
    }
  };

  const handleSavePrivacy = async () => {
    try {
      await updateProfileData({ privacySettings: privacy, searchable });
      flash('Privacy and discovery settings saved.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to save privacy settings.', true);
    }
  };

  const handleClearLocalCache = async () => {
    try {
      localStorage.removeItem('haxchat_recent_searches');
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(keys.map((k) => caches.delete(k)));
      }
      if (navigator.storage?.estimate) {
        const est = await navigator.storage.estimate();
        setStorageInfo({ usage: est.usage, quota: est.quota });
      }
      flash('Local cache and recent search history cleared safely. Your account remains signed in.');
    } catch {
      flash('Unable to clear some browser caches on this device.', true);
    }
  };

  const handleSaveNotifs = async () => {
    try {
      await updateNotifications(notifs);
      flash('Notification preferences saved.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Failed to save notifications.', true);
    }
  };

  const requestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      flash('Browser notifications are not supported on this device.', true);
      return;
    }
    const perm = await Notification.requestPermission();
    setBrowserNotifState(perm);
    flash(perm === 'granted' ? 'Browser notifications enabled.' : `Permission status: ${perm}`);
  };

  const handleQrImageScan = async (file: File | undefined) => {
    if (!file) return;
    setScanResult(null);
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = jsQR(imgData.data, imgData.width, imgData.height);
      if (!code?.data) {
        setScanResult('No valid QR code found in that image.');
        return;
      }
      const parsed = parseHaxchatQrPayload(code.data);
      if (parsed?.kind === 'profile') {
        navigate(`/u/${parsed.username}`);
      } else if (parsed?.kind === 'link_device') {
        navigate('/app/linked-devices');
      } else {
        setScanResult('That QR code does not link to a HAXCHAT profile or device.');
      }
    } catch {
      setScanResult('Could not read the QR image.');
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleCameraQrDetect = (raw: string) => {
    setCameraScanOpen(false);
    const rl = checkClientRateLimit('qr_scan', uid || 'settings');
    if (!rl.allowed) {
      setScanResult(rl.message || 'Scanning too fast. Wait a moment.');
      return;
    }
    const parsed = parseHaxchatQrPayload(raw);
    if (parsed?.kind === 'profile') {
      navigate(`/u/${parsed.username}`);
    } else if (parsed?.kind === 'link_device') {
      navigate('/app/linked-devices');
    } else {
      setScanResult('That QR code is not a valid HAXCHAT profile or device link.');
    }
  };

  const handleDeleteAccount = async (e: FormEvent) => {
    e.preventDefault();
    if (deleteConfirmText !== 'DELETE') {
      return flash('Type DELETE to confirm permanent account deletion.', true);
    }
    try {
      await deleteAccount(hasPasswordProvider ? deletePass : undefined);
      navigate('/', { replace: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Account deletion failed.', true);
    }
  };

  const navTabs = [
    { id: 'account', label: 'Account', icon: User },
    { id: 'privacy', label: 'Privacy', icon: Shield },
    { id: 'security', label: 'Security', icon: Lock },
    { id: 'appearance', label: 'Appearance', icon: Sun },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'storage', label: 'Storage', icon: HardDrive },
    { id: 'qr', label: 'QR Profile', icon: QrCode },
    { id: 'about', label: 'About', icon: Download },
  ] as const;

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)]">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <h1 className="font-display text-xl font-bold tracking-tight">Settings</h1>
      </header>

      <div className="mx-auto grid w-full max-w-5xl flex-1 gap-6 p-4 sm:p-6 md:grid-cols-12">
        {/* Settings sub-navigation */}
        <nav aria-label="Settings sections" className="flex gap-1.5 overflow-x-auto md:col-span-4 md:flex-col md:overflow-visible lg:col-span-3">
          {navTabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setSection(id);
                setStatusMsg(null);
                setErrorMsg(null);
                navigate(`/app/settings/${id}`, { replace: true });
              }}
              className={`flex min-h-[42px] shrink-0 items-center gap-2.5 rounded-xl px-3.5 text-sm font-medium whitespace-nowrap transition ${
                section === id
                  ? 'bg-[var(--accent)]/14 text-[var(--accent)]'
                  : 'text-[var(--text-muted)] hover:bg-[var(--surface)] hover:text-[var(--text)]'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              {label}
            </button>
          ))}
        </nav>

        {/* Settings panel */}
        <div className="space-y-6 md:col-span-8 lg:col-span-9">
          {statusMsg && (
            <p role="status" className="rounded-xl border border-[var(--accent)]/40 bg-[var(--surface)] px-4 py-2.5 text-sm text-[var(--accent)]">
              {statusMsg}
            </p>
          )}
          {errorMsg && (
            <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 py-2.5 text-sm text-[var(--danger)]">
              {errorMsg}
            </p>
          )}

          {section === 'account' && (
            <div className="space-y-6">
              <form onSubmit={handleSaveProfile} className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex items-center justify-between gap-4">
                  <div>
                    <h2 className="font-display text-lg font-bold">{profile?.displayName}</h2>
                    <p className="text-xs text-[var(--text-muted)]">
                      @{profile?.username} · {user?.emailVerified ? 'Email verified' : 'Pending verification'}
                    </p>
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
                  <label htmlFor="set-name" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Display Name</label>
                  <input id="set-name" type="text" value={displayName} onChange={(e) => setDisplayName(e.target.value)} maxLength={60} className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm" />
                </div>
                <div>
                  <label htmlFor="set-bio" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Bio</label>
                  <textarea id="set-bio" value={bio} onChange={(e) => setBio(e.target.value)} maxLength={240} rows={3} className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm" />
                </div>
                <button type="submit" className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]">Save Profile</button>
              </form>

              <form onSubmit={handleChangeUsername} className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <h2 className="font-display text-base font-bold">Change Username</h2>
                <div className="flex gap-2">
                  <input type="text" value={newUsername} onChange={(e) => setNewUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))} className="min-h-[42px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm" />
                  <button type="submit" className="min-h-[42px] rounded-xl border border-[var(--border)] px-4 text-sm font-semibold hover:bg-[var(--surface-2)]">Update</button>
                </div>
              </form>

              {hasPasswordProvider && (
                <form onSubmit={handleChangePassword} className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                  <h2 className="font-display text-base font-bold">Change Password</h2>
                  <input type="password" value={curPass} onChange={(e) => setCurPass(e.target.value)} placeholder="Current password" className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm" />
                  <input type="password" value={newPass} onChange={(e) => setNewPass(e.target.value)} placeholder="New password (8+ chars, letters & numbers)" className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm" />
                  <button type="submit" className="min-h-[42px] rounded-xl border border-[var(--border)] px-4 text-sm font-semibold hover:bg-[var(--surface-2)]">Update Password</button>
                </form>
              )}

              <div className="rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-6">
                <h2 className="font-display text-base font-bold text-[var(--danger)]">Account Deletion</h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  Permanently removes your username reservation, private info, public profile, and Firebase Authentication login. This cannot be undone.
                </p>
                <button
                  type="button"
                  onClick={() => setShowDelete(true)}
                  className="mt-4 inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--danger-bg)] px-4 text-sm font-semibold text-[var(--danger)]"
                >
                  <Trash2 className="h-4 w-4" />
                  Delete My Account
                </button>
              </div>
            </div>
          )}

          {section === 'privacy' && (
            <div className="space-y-6">
              <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <h2 className="font-display text-lg font-bold">Visibility Controls</h2>
                {(
                  [
                    ['onlineVisibility', 'Online status visibility'],
                    ['lastSeenVisibility', 'Last seen visibility'],
                    ['photoVisibility', 'Profile photo visibility'],
                    ['bioVisibility', 'Bio visibility'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key} className="flex items-center justify-between gap-4">
                    <label htmlFor={`priv-${key}`} className="text-sm">{label}</label>
                    <select
                      id={`priv-${key}`}
                      value={privacy[key]}
                      onChange={(e) => setPrivacy({ ...privacy, [key]: e.target.value as VisibilityOption })}
                      className="min-h-[38px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                    >
                      <option value="everyone">Everyone</option>
                      <option value="contacts">Contacts</option>
                      <option value="nobody">Nobody</option>
                    </select>
                  </div>
                ))}
                <label className="flex items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-4 text-sm">
                  <span>Allow people to find me via Search</span>
                  <input
                    type="checkbox"
                    checked={searchable}
                    onChange={(e) => setSearchable(e.target.checked)}
                    className="h-4 w-4 accent-[var(--accent)]"
                  />
                </label>
                <button type="button" onClick={() => void handleSavePrivacy()} className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]">
                  Save Privacy Settings
                </button>
              </div>

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-base font-bold">Blocked Users</h2>
                  <Link to="/app/blocked" className="text-xs font-semibold text-[var(--accent)] hover:underline">
                    Manage All
                  </Link>
                </div>
                {blocked.length === 0 ? (
                  <p className="mt-2 text-sm text-[var(--text-muted)]">You have not blocked anyone.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
                    {blocked.map((b) => (
                      <li key={b.blockedUid} className="flex items-center justify-between py-2.5 text-sm">
                        <span>@{b.blockedUsername || b.blockedUid}</span>
                        <button
                          type="button"
                          onClick={() => void deleteDoc(doc(db, 'users', uid, 'blocks', b.blockedUid))}
                          className="text-xs font-semibold text-[var(--accent)] hover:underline"
                        >
                          Unblock
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}

          {section === 'security' && (
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
              <h2 className="font-display text-lg font-bold">Security & Session</h2>
              <div className="space-y-3 text-sm text-[var(--text-muted)]">
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4">
                  <p className="font-semibold text-[var(--text)]">Message Privacy</p>
                  <p className="mt-1 text-xs leading-relaxed">
                    Private messages are transmitted over HTTPS and restricted strictly to conversation participants.
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4">
                  <p className="font-semibold text-[var(--text)]">Email Verification</p>
                  <p className="mt-1 text-xs">
                    {user?.email} — {user?.emailVerified ? 'Verified' : 'Not verified'}
                  </p>
                </div>
                <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4">
                  <p className="font-semibold text-[var(--text)]">Current Device</p>
                  <p className="mt-1 break-all text-xs">{navigator.userAgent}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => void logout().then(() => navigate('/login'))}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[var(--border)] px-5 text-sm font-semibold hover:bg-[var(--surface-2)]"
              >
                <LogOut className="h-4 w-4" />
                Sign Out
              </button>
            </div>
          )}

          {section === 'appearance' && (
            <div className="space-y-6">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <h2 className="font-display text-lg font-bold">Theme</h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">Your selection is saved on this device.</p>
                <div className="mt-4 grid gap-3 sm:grid-cols-3">
                  {(
                    [
                      ['dark', 'Dark', Moon],
                      ['light', 'Light', Sun],
                      ['system', 'System', Monitor],
                    ] as const
                  ).map(([val, label, Icon]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setPreference(val as ThemePreference)}
                      className={`flex min-h-[72px] flex-col items-center justify-center gap-2 rounded-xl border text-sm font-semibold transition ${
                        preference === val
                          ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                          : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      <Icon className="h-5 w-5" />
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <h2 className="font-display text-lg font-bold">Message Status Indicators</h2>
                <p className="mt-1 mb-4 text-xs text-[var(--text-muted)]">
                  Signature HAXCHAT delivery signals designed by HackifyPro.
                </p>
                <MessageStatusLegend />
              </div>
            </div>
          )}

          {section === 'notifications' && (
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
              <h2 className="font-display text-lg font-bold">Notifications</h2>
              <p className="text-xs text-[var(--text-muted)]">
                Browser permission status: <strong className="text-[var(--text)]">{browserNotifState}</strong>. Push delivery via FCM background service tokens is pending Firebase Web Push certificate setup.
              </p>
              <button
                type="button"
                onClick={() => void requestBrowserNotifications()}
                className="min-h-[42px] rounded-xl border border-[var(--border)] px-4 text-sm font-semibold hover:bg-[var(--surface-2)]"
              >
                Enable Browser Notifications
              </button>
              <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                {(
                  [
                    ['messages', 'Message alerts'],
                    ['calls', 'Incoming call alerts'],
                    ['communities', 'Community activity'],
                    ['stories', 'New updates'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key} className="flex items-center justify-between text-sm">
                    <span>{label}</span>
                    <input
                      type="checkbox"
                      checked={notifs[key]}
                      onChange={(e) => setNotifs({ ...notifs, [key]: e.target.checked })}
                      className="h-4 w-4 accent-[var(--accent)]"
                    />
                  </label>
                ))}
              </div>
              <button type="button" onClick={() => void handleSaveNotifs()} className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]">
                Save Preferences
              </button>
            </div>
          )}

          {section === 'storage' && (
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
              <h2 className="font-display text-lg font-bold">Local Storage &amp; Cache</h2>
              <p className="text-sm leading-relaxed text-[var(--text-muted)]">
                Your chats and profile are stored securely in the cloud. Your browser only caches interface assets and recent search terms locally.
              </p>
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4 text-sm">
                <p className="font-medium text-[var(--text)]">
                  Estimated browser usage:{' '}
                  <span className="font-mono-tabular text-[var(--accent)]">
                    {storageInfo?.usage !== undefined
                      ? `${(storageInfo.usage / (1024 * 1024)).toFixed(2)} MB`
                      : 'Unavailable on this browser'}
                  </span>
                </p>
                {storageInfo?.quota !== undefined && (
                  <p className="mt-1 text-xs text-[var(--text-muted)]">
                    Browser quota: {(storageInfo.quota / (1024 * 1024 * 1024)).toFixed(2)} GB
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => void handleClearLocalCache()}
                className="min-h-[44px] rounded-xl border border-[var(--border)] px-5 text-sm font-semibold hover:bg-[var(--surface-2)]"
              >
                Clear Local Cache &amp; Search History
              </button>
            </div>
          )}

          {section === 'qr' && (
            <div className="grid gap-6 md:grid-cols-2">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
                <h2 className="font-display text-lg font-bold">Your Profile QR</h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Contains only your safe public URL — never email or keys.
                </p>
                {qrDataUrl && (
                  <img src={qrDataUrl} alt={`QR code for @${profile?.username}`} className="mx-auto mt-4 h-52 w-52 rounded-xl border border-[var(--border)] bg-white p-2" />
                )}
                <p className="mt-3 font-mono-tabular text-xs text-[var(--text-muted)]">@{profile?.username}</p>
                <div className="mt-4 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(profileShareUrl);
                      flash('Profile link copied.');
                    }}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl border border-[var(--border)] text-xs font-semibold"
                  >
                    <Copy className="h-3.5 w-3.5" /> Copy Link
                  </button>
                  <a
                    href={qrDataUrl}
                    download={`haxchat-${profile?.username || 'profile'}.png`}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)]"
                  >
                    <Download className="h-3.5 w-3.5" /> Save PNG
                  </a>
                </div>
              </div>

              <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
                <ScanLine className="h-10 w-10 text-[var(--accent-2)]" aria-hidden="true" />
                <h2 className="mt-3 font-display text-lg font-bold">Scan a QR Code</h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Scan a friend&apos;s profile QR with your camera or upload a screenshot. For linking a web browser, open Linked Devices.
                </p>
                <div className="mt-5 flex w-full max-w-xs flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      setScanResult(null);
                      setCameraScanOpen(true);
                    }}
                    className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                  >
                    Scan with Camera
                  </button>
                  <input ref={qrFileRef} type="file" accept="image/*" className="hidden" onChange={(e) => void handleQrImageScan(e.target.files?.[0])} />
                  <button
                    type="button"
                    onClick={() => qrFileRef.current?.click()}
                    className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-5 text-sm font-semibold hover:border-[var(--accent)]"
                  >
                    Choose QR Image
                  </button>
                  <Link
                    to="/app/linked-devices"
                    className="inline-flex min-h-[40px] items-center justify-center rounded-xl text-xs font-semibold text-[var(--accent)] hover:underline"
                  >
                    Open Linked Devices &amp; Pairing →
                  </Link>
                </div>
                {scanResult && <p className="mt-3 text-xs text-[var(--danger)]">{scanResult}</p>}
              </div>
              <QrScannerModal
                open={cameraScanOpen}
                title="Scan HAXCHAT QR Code"
                subtitle="Point your camera at a HAXCHAT profile QR or device pairing QR."
                onClose={() => setCameraScanOpen(false)}
                onDetect={handleCameraQrDetect}
              />
            </div>
          )}

          {section === 'about' && (
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-sm text-[var(--text-muted)]">
              <h2 className="font-display text-lg font-bold text-[var(--text)]">About HAXCHAT</h2>
              <p>HAXCHAT Web App · Version 1.0.0</p>
              <p>Developed by <strong className="text-[var(--text)]">HackifyPro</strong></p>
              <p>Official domain: https://haxchat.nileshbarela.site</p>
              <p>Email: <a href="mailto:hackifypro@gmail.com" className="text-[var(--accent)] hover:underline">hackifypro@gmail.com</a> · <a href="mailto:barelanilesh483@gmail.com" className="text-[var(--accent)] hover:underline">barelanilesh483@gmail.com</a></p>
              <p>Help Phone: <a href="tel:+917414935405" className="font-mono-tabular text-[var(--accent)] hover:underline">+91 7414935405</a></p>
              <div className="flex flex-wrap gap-4 border-t border-[var(--border-subtle)] pt-4">
                <Link to="/app/help" className="font-semibold text-[var(--accent)] hover:underline">Help &amp; Support Chat</Link>
                <Link to="/privacy" className="text-[var(--accent)] hover:underline">Privacy Policy</Link>
                <Link to="/terms" className="text-[var(--accent)] hover:underline">Terms of Service</Link>
                <Link to="/about" className="text-[var(--accent)] hover:underline">Platform Details</Link>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Delete Account Confirmation Modal */}
      {showDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleDeleteAccount} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-6">
            <h2 className="font-display text-lg font-bold text-[var(--danger)]">Confirm Permanent Deletion</h2>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Your username reservation, profile, private settings, and authentication account will be deleted. Type <strong className="text-[var(--text)]">DELETE</strong> below to confirm.
            </p>
            {hasPasswordProvider && (
              <input
                type="password"
                value={deletePass}
                onChange={(e) => setDeletePass(e.target.value)}
                placeholder="Enter your current password"
                required
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            )}
            <input
              type="text"
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder="Type DELETE"
              required
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
            />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowDelete(false)} className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-sm font-medium">Cancel</button>
              <button type="submit" className="min-h-[40px] rounded-xl bg-[var(--danger)] px-4 text-sm font-semibold text-white">Permanently Delete</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
