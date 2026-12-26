import { collection, deleteDoc, doc, getDoc, onSnapshot, query, serverTimestamp, updateDoc, where, writeBatch } from 'firebase/firestore';
import jsQR from 'jsqr';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Bell,
  BellOff,
  Bug,
  ChevronRight,
  Copy,
  Download,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Info,
  KeyRound,
  Laptop,
  LifeBuoy,
  Lock,
  LogOut,
  Mail,
  MessageSquare,
  MessageSquareWarning,
  Monitor,
  Moon,
  Music,
  Palette,
  Phone,
  Play,
  QrCode,
  ScanLine,
  Shield,
  Square,
  Star,
  Sun,
  Trash2,
  Unlock,
  Upload,
  User,
} from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AvatarUpload } from '../components/AvatarUpload';
import { ChatEventLegend } from '../components/ChatEventIndicators';
import { MessageStatusLegend } from '../components/MessageStatusIcon';
import { PermissionsPromptModal } from '../components/PermissionsPromptModal';
import { QrScannerModal } from '../components/QrScannerModal';
import { WallpaperAdjustControls } from '../components/WallpaperAdjustControls';
import { useAppLock } from '../contexts/AppLockContext';
import { useAuth } from '../contexts/AuthContext';
import { useConfirm } from '../contexts/ConfirmContext';
import { AboutLogo } from '../components/AboutLogo';
import { useTheme } from '../contexts/ThemeContext';
import { AUTO_LOCK_OPTIONS, type AutoLockTimeout } from '../lib/appLock';
import {
  fetchConsentHistory,
  getLatestConsentMap,
  recordConsentEvent,
  removePhoneIndex,
  syncPhoneIndex,
} from '../lib/consentService';
import { db } from '../lib/firebase';
import {
  PERMISSION_CATALOG,
  clearContactsAck,
  formatPermissionStateLabel,
  getBrowserPermissionRecoveryGuide,
  queryAllPermissions,
  requestSinglePermission,
  type AppPermissionName,
  type AppPermissionState,
} from '../lib/permissions';
import {
  CONSENT_PURPOSES,
  PRIVACY_NOTICE_VERSION,
  SUPPORTED_COUNTRY_CODES,
  sanitizeLocalPhoneDigits,
  validatePhoneNumber,
  type ConsentPurposeId,
} from '../lib/privacy';
import { checkClientRateLimit, parseHaxchatQrPayload } from '../lib/rateLimit';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_PRIVACY_SETTINGS,
  SUPPORT_EMAILS,
  SUPPORT_PHONE,
  SUPPORT_PHONE_TEL,
  type BlockEntry,
  type ConsentRecord,
  type NotificationSettings,
  type PrivacySettings,
  type SupportThread,
  type ThemePreference,
  type UserChatMeta,
  type VisibilityOption,
} from '../lib/types';
import {
  CHAT_WALLPAPERS,
  DEFAULT_MESSAGE_TUNE_NAME,
  RINGTONE_PRESETS,
  clearAllPerChatWallpapers,
  countPerChatWallpapers,
  getChatWallpaper,
  getCustomRingtoneBlobUrl,
  getCustomRingtoneMeta,
  getSelectedRingtone,
  isGlobalNotificationsEnabled,
  playMessageAlertChime,
  playRingtonePattern,
  removeCustomRingtone,
  saveCustomRingtone,
  setChatWallpaper,
  setGlobalNotificationsEnabled,
  setSelectedRingtone,
  type ChatWallpaperSetting,
  type CustomRingtoneMeta,
  type RingtoneId,
} from '../lib/preferences';
import { validatePassword } from '../lib/validation';

export function SettingsPage() {
  const {
    user,
    profile,
    privateInfo,
    updateProfileData,
    updatePhoneInfo,
    removePhoneInfo,
    updateNotifications,
    changeUsername,
    changePassword,
    requestAccountDeletion,
    logout,
  } = useAuth();
  const confirmAction = useConfirm();
  const {
    config: lockConfig,
    hasPasscode,
    appLockEnabled,
    lockedChatIds,
    lockAppNow,
    setAppLockEnabled,
    setAutoLockTimeout,
    disableAllLocks,
    openSetupModal,
    openVerifyModal,
  } = useAppLock();
  const { preference, setPreference } = useTheme();
  const navigate = useNavigate();
  const { section: routeSection } = useParams<{ section?: string }>();

  type SettingsSection =
    | 'account'
    | 'privacy'
    | 'permissions'
    | 'security'
    | 'appearance'
    | 'notifications'
    | 'storage'
    | 'qr'
    | 'help'
    | 'about';
  const validSections: SettingsSection[] = [
    'account',
    'privacy',
    'permissions',
    'security',
    'appearance',
    'notifications',
    'storage',
    'qr',
    'help',
    'about',
  ];
  const initialSection: SettingsSection | null =
    routeSection && validSections.includes(routeSection as SettingsSection)
      ? (routeSection as SettingsSection)
      : null;

  const [section, setSection] = useState<SettingsSection | null>(initialSection);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [searchable, setSearchable] = useState<boolean>(profile?.searchable !== false);
  const [storageInfo, setStorageInfo] = useState<{ usage?: number; quota?: number } | null>(null);

  useEffect(() => {
    if (routeSection && validSections.includes(routeSection as SettingsSection)) {
      setSection(routeSection as SettingsSection);
    } else if (!routeSection) {
      setSection(null);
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
  const [phoneCountryCode, setPhoneCountryCode] = useState(privateInfo?.phoneCountryCode || '+91');
  const [phoneLocal, setPhoneLocal] = useState(privateInfo?.phoneNumber || '');
  const [phoneVisibility, setPhoneVisibility] = useState<'nobody' | 'contacts'>(
    privateInfo?.phoneVisibility || 'nobody',
  );
  const [curPass, setCurPass] = useState('');
  const [newPass, setNewPass] = useState('');

  // Privacy, Consent Dashboard, Permissions & Blocked
  const [privacy, setPrivacy] = useState<PrivacySettings>(profile?.privacySettings || DEFAULT_PRIVACY_SETTINGS);
  const [blocked, setBlocked] = useState<BlockEntry[]>([]);
  const [consentHistory, setConsentHistory] = useState<ConsentRecord[]>([]);
  const [loadingConsents, setLoadingConsents] = useState(false);
  const [pendingWithdraw, setPendingWithdraw] = useState<ConsentPurposeId | null>(null);
  const [permStates, setPermStates] = useState<Record<AppPermissionName, AppPermissionState>>({
    notifications: 'not_requested',
    camera: 'not_requested',
    microphone: 'not_requested',
    contacts: 'not_requested',
  });
  const [permsModalOpen, setPermsModalOpen] = useState(false);

  // Notifications
  const [notifs, setNotifs] = useState<NotificationSettings>({
    ...DEFAULT_NOTIFICATION_SETTINGS,
    ...(privateInfo?.notificationSettings || {}),
  });
  const [mutedChats, setMutedChats] = useState<UserChatMeta[]>([]);
  const [browserNotifState, setBrowserNotifState] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [masterNotifsOn, setMasterNotifsOn] = useState<boolean>(() => isGlobalNotificationsEnabled());
  const [ringtoneId, setRingtoneId] = useState<RingtoneId>(() => getSelectedRingtone());
  const [customRingtoneMeta, setCustomRingtoneMeta] = useState<CustomRingtoneMeta | null>(() =>
    getCustomRingtoneMeta(),
  );
  const [previewingRingtone, setPreviewingRingtone] = useState<RingtoneId | null>(null);
  const [wallpaper, setWallpaper] = useState<ChatWallpaperSetting>(() => getChatWallpaper());
  const [wpOverrideCount, setWpOverrideCount] = useState<number>(() => countPerChatWallpapers());
  const wallpaperInputRef = useRef<HTMLInputElement>(null);
  const ringtoneInputRef = useRef<HTMLInputElement>(null);
  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewBlobUrlRef = useRef<string | null>(null);

  const stopPreviewAudio = () => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current.currentTime = 0;
      previewAudioRef.current = null;
    }
    if (previewBlobUrlRef.current) {
      URL.revokeObjectURL(previewBlobUrlRef.current);
      previewBlobUrlRef.current = null;
    }
  };

  useEffect(() => {
    return () => {
      stopPreviewAudio();
      if (previewCtxRef.current && previewCtxRef.current.state !== 'closed') {
        void previewCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const previewRingtone = (id: RingtoneId) => {
    stopPreviewAudio();
    if (previewingRingtone === id) {
      setPreviewingRingtone(null);
      return;
    }
    if (id === 'silent') return;
    if (id === 'custom') {
      void getCustomRingtoneBlobUrl().then((url) => {
        if (!url) return flash('Upload a custom ringtone audio file first.', true);
        previewBlobUrlRef.current = url;
        const audio = new Audio(url);
        previewAudioRef.current = audio;
        setPreviewingRingtone('custom');
        audio.onended = () => {
          stopPreviewAudio();
          setPreviewingRingtone((cur) => (cur === 'custom' ? null : cur));
        };
        void audio.play().catch(() => {
          stopPreviewAudio();
          setPreviewingRingtone(null);
          flash('Could not play that audio file in this browser.', true);
        });
      });
      return;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      if (!previewCtxRef.current || previewCtxRef.current.state === 'closed') {
        previewCtxRef.current = new AudioCtx();
      }
      setPreviewingRingtone(id);
      playRingtonePattern(previewCtxRef.current, id);
      window.setTimeout(() => {
        setPreviewingRingtone((cur) => (cur === id ? null : cur));
      }, 1500);
    } catch {
      // ignore
    }
  };

  const handleRingtoneUpload = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('audio/') && !/\.(mp3|wav|ogg|m4a|webm|aac)$/i.test(file.name)) {
      flash('Please select an audio file (MP3, WAV, OGG, M4A, or WebM).', true);
      return;
    }
    try {
      const meta = await saveCustomRingtone(file);
      setCustomRingtoneMeta(meta);
      setRingtoneId('custom');
      flash(`Custom call ringtone saved: ${meta.name}`);
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not save custom ringtone.', true);
    }
  };

  const handleRemoveCustomRingtone = async () => {
    stopPreviewAudio();
    await removeCustomRingtone();
    setCustomRingtoneMeta(null);
    setRingtoneId(getSelectedRingtone());
    setPreviewingRingtone(null);
    flash('Custom call ringtone removed.');
  };

  const handleWallpaperUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxW = 1080;
        const scale = img.width > maxW ? maxW / img.width : 1;
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.width * scale);
        canvas.height = Math.round(img.height * scale);
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
        const next: ChatWallpaperSetting = { presetId: 'custom', customDataUrl: dataUrl };
        setWallpaper(next);
        setChatWallpaper(next);
        flash('Custom chat wallpaper applied.');
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  // QR
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [scanResult, setScanResult] = useState<string | null>(null);
  const [cameraScanOpen, setCameraScanOpen] = useState(false);
  const qrFileRef = useRef<HTMLInputElement>(null);

  // Delete account modal
  const [showDelete, setShowDelete] = useState(false);
  const [deleteAck, setDeleteAck] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState('');
  const [deletePass, setDeletePass] = useState('');

  // Bug Report & Review/Feedback modals
  const [showBugModal, setShowBugModal] = useState(false);
  const [bugArea, setBugArea] = useState('Chats & Messaging');
  const [bugTitle, setBugTitle] = useState('');
  const [bugDetails, setBugDetails] = useState('');
  const [submittingBug, setSubmittingBug] = useState(false);

  const [showFeedbackModal, setShowFeedbackModal] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState(0);
  const [feedbackText, setFeedbackText] = useState('');
  const [submittingFeedback, setSubmittingFeedback] = useState(false);

  const uid = user?.uid || '';
  const hasPasswordProvider = Boolean(user?.providerData.some((p) => p.providerId === 'password'));
  const profileShareUrl = `https://haxchat.nileshbarela.site/u/${profile?.username || ''}`;

  const hydratedProfileUidRef = useRef<string | null>(null);
  const hydratedPrivateUidRef = useRef<string | null>(null);

  useEffect(() => {
    if (!profile?.uid) return;
    if (hydratedProfileUidRef.current !== profile.uid) {
      hydratedProfileUidRef.current = profile.uid;
      setDisplayName(profile.displayName || '');
      setBio(profile.bio || '');
      setPhotoURL(profile.photoURL || '');
      setNewUsername(profile.username || '');
      setSearchable(profile.searchable !== false);
    }
    if (profile.privacySettings) setPrivacy(profile.privacySettings);
  }, [profile]);

  useEffect(() => {
    if (!privateInfo?.uid) return;
    if (privateInfo.notificationSettings) setNotifs(privateInfo.notificationSettings);
    if (hydratedPrivateUidRef.current !== privateInfo.uid) {
      hydratedPrivateUidRef.current = privateInfo.uid;
      setPhoneCountryCode(privateInfo.phoneCountryCode || '+91');
      setPhoneLocal(privateInfo.phoneNumber || '');
      setPhoneVisibility(privateInfo.phoneVisibility || 'nobody');
    }
  }, [privateInfo]);

  useEffect(() => {
    if (!uid) return;
    const unsub = onSnapshot(query(collection(db, 'users', uid, 'blocks')), (snap) => {
      setBlocked(snap.docs.map((d) => d.data() as BlockEntry));
    });
    return unsub;
  }, [uid]);

  useEffect(() => {
    if (!uid || (section !== 'permissions' && section !== 'notifications')) return;
    const syncPerms = () => {
      void queryAllPermissions(uid).then(setPermStates);
    };
    syncPerms();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') syncPerms();
    };
    window.addEventListener('focus', syncPerms);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', syncPerms);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [uid, section]);

  useEffect(() => {
    if (!uid || (section !== 'privacy' && section !== 'notifications')) return;
    if (section === 'privacy') {
      setLoadingConsents(true);
      void fetchConsentHistory(uid)
        .then(setConsentHistory)
        .catch(() => {})
        .finally(() => setLoadingConsents(false));
    }
    if (section === 'notifications') {
      const qMuted = query(collection(db, 'users', uid, 'chats'), where('muted', '==', true));
      const unsubMuted = onSnapshot(
        qMuted,
        (snap) => setMutedChats(snap.docs.map((d) => d.data() as UserChatMeta)),
        () => setMutedChats([]),
      );
      return unsubMuted;
    }
  }, [uid, section]);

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

  const latestConsents = getLatestConsentMap(consentHistory);

  const handleSavePhone = async (e: FormEvent) => {
    e.preventDefault();
    const digits = sanitizeLocalPhoneDigits(phoneLocal);
    if (!digits) {
      await removePhoneInfo();
      flash('Optional phone number removed and discovery index deleted.');
      return;
    }
    const pErr = validatePhoneNumber(phoneCountryCode, digits);
    if (pErr) return flash(pErr, true);
    const hasDiscoveryConsent = latestConsents.contact_discovery?.status === 'granted';
    try {
      await updatePhoneInfo({
        countryCode: phoneCountryCode,
        phoneNumber: digits,
        phoneVisibility,
        indexForDiscovery: hasDiscoveryConsent,
      });
      flash('Private phone settings saved. Your raw number is never shown publicly.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Unable to save phone number.', true);
    }
  };

  const handleConsentToggle = async (purposeId: ConsentPurposeId, nextEnabled: boolean) => {
    if (!uid || !profile) return;
    if (!nextEnabled) {
      setPendingWithdraw(purposeId);
      return;
    }
    try {
      await recordConsentEvent({
        uid,
        purposeId,
        status: 'granted',
        action: 'grant',
        method: 'privacy_settings',
      });
      if (purposeId === 'contact_discovery' && privateInfo?.phoneNumber) {
        await syncPhoneIndex({
          uid,
          username: profile.username,
          displayName: profile.displayName,
          photoURL: profile.photoURL,
          countryCode: privateInfo.phoneCountryCode || '+91',
          localDigits: privateInfo.phoneNumber,
          previousHash: privateInfo.phoneHash,
          enabled: true,
        });
      }
      setConsentHistory(await fetchConsentHistory(uid));
      flash('Consent recorded with timestamp.');
    } catch {
      flash('Could not record consent update.', true);
    }
  };

  const confirmWithdrawConsent = async () => {
    if (!uid || !pendingWithdraw) return;
    const targetPurpose = pendingWithdraw;
    setPendingWithdraw(null);
    try {
      await recordConsentEvent({
        uid,
        purposeId: targetPurpose,
        status: 'withdrawn',
        action: 'withdraw',
        method: 'privacy_settings',
      });
      if (targetPurpose === 'contact_discovery' && privateInfo?.phoneHash) {
        await removePhoneIndex(privateInfo.phoneHash);
      }
      setConsentHistory(await fetchConsentHistory(uid));
      flash('Consent withdrawn and logged. It will never be reactivated automatically.');
    } catch {
      flash('Could not withdraw consent right now.', true);
    }
  };

  const handleShareQrCode = async () => {
    if (!qrDataUrl) return;
    try {
      const res = await fetch(qrDataUrl);
      const blob = await res.blob();
      const file = new File([blob], `haxchat-qr-${profile?.username || 'profile'}.png`, {
        type: 'image/png',
      });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: `@${profile?.username} QR Code` });
        return;
      }
    } catch {
      // Fallback to direct download below
    }
    const a = document.createElement('a');
    a.href = qrDataUrl;
    a.download = `haxchat-qr-${profile?.username || 'profile'}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    flash('QR code PNG saved for sharing.');
  };

  const handleShareProfileLink = async () => {
    try {
      if (navigator.share) {
        await navigator.share({ title: `@${profile?.username} on HAXCHAT`, url: profileShareUrl });
      } else {
        await navigator.clipboard.writeText(profileShareUrl);
        flash('Profile link copied.');
      }
    } catch {
      try {
        await navigator.clipboard.writeText(profileShareUrl);
        flash('Profile link copied.');
      } catch {
        flash('Could not copy link.', true);
      }
    }
  };

  const requestBrowserNotifications = async () => {
    if (typeof Notification === 'undefined') {
      flash('Browser notifications are not supported on this device.', true);
      return;
    }
    const perm = await Notification.requestPermission();
    setBrowserNotifState(perm);
    setPermStates(await queryAllPermissions(uid));
    if (perm === 'granted' && user) {
      void import('../lib/pushNotifications').then((m) => m.syncWebPushSubscription(user));
    }
    flash(
      perm === 'granted'
        ? 'Browser notifications enabled.'
        : perm === 'denied'
          ? getBrowserPermissionRecoveryGuide('notifications')
          : `Permission status: ${perm}`,
      perm === 'denied',
    );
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
    if (!deleteAck) {
      return flash('Tick the confirmation checkbox after reviewing what will be deleted.', true);
    }
    if (deleteConfirmText !== 'DELETE') {
      return flash('Type DELETE to confirm account deletion.', true);
    }
    try {
      await requestAccountDeletion(hasPasswordProvider ? deletePass : undefined);
      setShowDelete(false);
      navigate('/app/chats', { replace: true });
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not schedule account deletion.', true);
    }
  };

  const sendSupportTaggedMessage = async (fullText: string) => {
    if (!user || !profile) throw new Error('Please sign in first.');
    const rate = checkClientRateLimit('chat_message', user.uid);
    if (!rate.allowed) throw new Error(rate.message || 'Sending too fast. Please wait a moment.');

    const msgId = `smsg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const threadRef = doc(db, 'supportChats', user.uid);
    const msgRef = doc(db, 'supportChats', user.uid, 'messages', msgId);
    const snippet = fullText.slice(0, 200);
    const safeDisplayName = (profile.displayName || profile.username || 'User').slice(0, 60);
    const safePhoto = (profile.photoURL || '').slice(0, 120000);
    const existingSnap = await getDoc(threadRef);
    const batch = writeBatch(db);

    if (!existingSnap.exists()) {
      batch.set(threadRef, {
        ownerUid: user.uid,
        username: profile.username,
        displayName: safeDisplayName,
        photoURL: safePhoto,
        status: 'open',
        lastMessageText: snippet,
        lastSenderRole: 'user',
        adminUnreadCount: 1,
        userUnreadCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const existing = existingSnap.data() as SupportThread;
      batch.update(threadRef, {
        displayName: safeDisplayName,
        photoURL: safePhoto,
        status: 'open',
        lastMessageText: snippet,
        lastSenderRole: 'user',
        adminUnreadCount: Math.min(9999, (existing.adminUnreadCount || 0) + 1),
        userUnreadCount: 0,
        updatedAt: serverTimestamp(),
      });
    }

    batch.set(msgRef, {
      messageId: msgId,
      senderUid: user.uid,
      senderRole: 'user',
      senderName: safeDisplayName,
      text: fullText.slice(0, 2000),
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  };

  const handleSubmitBug = async (e: FormEvent) => {
    e.preventDefault();
    const title = bugTitle.trim();
    const details = bugDetails.trim();
    if (!title || !details) return flash('Please enter both a bug title and description.', true);
    setSubmittingBug(true);
    try {
      const text = `[BUG REPORT]\nArea: ${bugArea}\nTitle: ${title}\n\n${details}`;
      await sendSupportTaggedMessage(text);
      setBugTitle('');
      setBugDetails('');
      setShowBugModal(false);
      flash('Bug report sent! You can also follow updates inside HAXCHAT Support in Chats.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not send bug report right now.', true);
    } finally {
      setSubmittingBug(false);
    }
  };

  const handleSubmitFeedback = async (e: FormEvent) => {
    e.preventDefault();
    if (feedbackRating < 1) return flash('Please select a star rating first.', true);
    const details = feedbackText.trim();
    if (!details) return flash('Please write a short review or suggestion.', true);
    setSubmittingFeedback(true);
    try {
      const stars = '★'.repeat(feedbackRating) + '☆'.repeat(5 - feedbackRating);
      const text = `[REVIEW & FEEDBACK ${stars} (${feedbackRating}/5)]\n\n${details}`;
      await sendSupportTaggedMessage(text);
      setFeedbackText('');
      setFeedbackRating(0);
      setShowFeedbackModal(false);
      flash('Thank you! Your review & feedback has been sent to HackifyPro.');
    } catch (err) {
      flash(err instanceof Error ? err.message : 'Could not send feedback right now.', true);
    } finally {
      setSubmittingFeedback(false);
    }
  };

  const navTabs = [
    { id: 'account', label: 'Account', icon: User },
    { id: 'privacy', label: 'Privacy', icon: Shield },
    { id: 'permissions', label: 'Permissions', icon: KeyRound },
    { id: 'security', label: 'App Lock & Security', icon: Lock },
    { id: 'appearance', label: 'Appearance', icon: Sun },
    { id: 'notifications', label: 'Notifications', icon: Bell },
    { id: 'storage', label: 'Storage', icon: HardDrive },
    { id: 'qr', label: 'QR Profile', icon: QrCode },
    { id: 'help', label: 'Help & Feedback', icon: LifeBuoy },
    { id: 'about', label: 'About', icon: Info },
  ] as const;

  const activeTabMeta = navTabs.find((t) => t.id === section);

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        {section && (
          <button
            type="button"
            onClick={() => {
              setSection(null);
              setStatusMsg(null);
              setErrorMsg(null);
              navigate('/app/settings', { replace: true });
            }}
            aria-label="Back to Settings menu"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)] md:hidden"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
        <h1 className="font-display text-xl font-bold tracking-tight">
          <span className="hidden md:inline">Settings</span>
          <span className="md:hidden">{activeTabMeta ? activeTabMeta.label : 'Settings'}</span>
        </h1>
      </header>

      <div className="mx-auto grid w-full max-w-5xl flex-1 gap-6 p-4 sm:p-6 md:grid-cols-12">
        {/* Vertical side navigation on desktop; full-width options list on mobile when no section is open */}
        <nav
          aria-label="Settings sections"
          className={`flex-col gap-1.5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-2 md:col-span-4 md:flex md:self-start lg:col-span-3 ${
            section ? 'hidden' : 'flex'
          }`}
        >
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
              className={`flex min-h-[46px] w-full items-center justify-between gap-2.5 rounded-xl px-3.5 text-left text-sm font-medium transition ${
                section === id
                  ? 'bg-[var(--accent)]/14 text-[var(--accent)]'
                  : 'text-[var(--text)] hover:bg-[var(--surface-2)] md:text-[var(--text-muted)] md:hover:text-[var(--text)]'
              }`}
            >
              <span className="flex min-w-0 items-center gap-3">
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{label}</span>
              </span>
              <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)] md:hidden" aria-hidden="true" />
            </button>
          ))}
          <Link
            to="/app/linked-devices"
            className="flex min-h-[46px] w-full items-center justify-between gap-2.5 rounded-xl px-3.5 text-left text-sm font-medium text-[var(--text)] transition hover:bg-[var(--surface-2)] md:text-[var(--text-muted)] md:hover:text-[var(--text)]"
          >
            <span className="flex min-w-0 items-center gap-3">
              <Laptop className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Linked Devices</span>
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)] md:hidden" aria-hidden="true" />
          </Link>
        </nav>

        {/* Settings panel — hidden on mobile until an option is selected */}
        <div
          className={`space-y-6 md:col-span-8 md:block lg:col-span-9 ${
            section ? 'block' : 'hidden'
          }`}
        >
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

          {!section && (
            <div className="hidden min-h-[280px] flex-col items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-8 text-center md:flex">
              <Shield className="h-10 w-10 text-[var(--accent)]/70" aria-hidden="true" />
              <h2 className="mt-3 font-display text-lg font-bold text-[var(--text)]">
                Choose a Setting
              </h2>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-[var(--text-muted)]">
                Select any option from the menu on the left to manage your account, privacy, permissions, security, and preferences.
              </p>
            </div>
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
                  <input type="text" value={newUsername} onChange={(e) => setNewUsername(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))} className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm" />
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

              <form onSubmit={handleSavePhone} className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex items-center gap-2">
                  <Phone className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  <h2 className="font-display text-base font-bold">Optional Private Phone Number</h2>
                </div>
                <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                  Stored privately in owner-only settings and never displayed publicly. Phone matching uses a one-way SHA-256 hash only when you opt in to Contact Discovery inside Privacy Settings.
                </p>
                <div className="flex gap-2">
                  <select
                    aria-label="Country code"
                    value={phoneCountryCode}
                    onChange={(e) => setPhoneCountryCode(e.target.value)}
                    className="min-h-[42px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 text-sm"
                  >
                    {SUPPORTED_COUNTRY_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </select>
                  <input
                    type="tel"
                    inputMode="numeric"
                    value={phoneLocal}
                    onChange={(e) => setPhoneLocal(sanitizeLocalPhoneDigits(e.target.value))}
                    placeholder={phoneCountryCode === '+91' ? '10-digit mobile number' : 'Phone number'}
                    className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 font-mono-tabular text-sm"
                  />
                </div>
                <div className="flex items-center justify-between gap-4 text-xs">
                  <label htmlFor="phone-vis" className="text-[var(--text-muted)]">Phone visibility</label>
                  <select
                    id="phone-vis"
                    value={phoneVisibility}
                    onChange={(e) => setPhoneVisibility(e.target.value as 'nobody' | 'contacts')}
                    className="min-h-[38px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs"
                  >
                    <option value="nobody">Hidden (Recommended default)</option>
                    <option value="contacts">Opted-in contacts only</option>
                  </select>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button type="submit" className="min-h-[40px] rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]">
                    Save Phone
                  </button>
                  {privateInfo?.phoneNumber && (
                    <button
                      type="button"
                      onClick={() => void removePhoneInfo().then(() => flash('Phone number removed.'))}
                      className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold text-[var(--danger)] hover:bg-[var(--danger-bg)]"
                    >
                      Remove Phone
                    </button>
                  )}
                </div>
              </form>

              <div className="rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-6">
                <h2 className="font-display text-base font-bold text-[var(--danger)]">Account Deletion</h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  Schedules your account for permanent deletion after <strong>24 hours</strong>. During that window you can only contact help or withdraw deletion.
                </p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDeleteAck(false);
                      setDeleteConfirmText('');
                      setDeletePass('');
                      setShowDelete(true);
                    }}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--danger-bg)] px-4 text-sm font-semibold text-[var(--danger)]"
                  >
                    <Trash2 className="h-4 w-4" />
                    Delete My Account
                  </button>
                  <Link
                    to="/app/settings/data-rights"
                    className="inline-flex min-h-[42px] items-center rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
                  >
                    Open Data Rights Centre →
                  </Link>
                </div>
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

              {/* DPDP Consent Dashboard */}
              <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold">Consent Dashboard (DPDP Act, 2023)</h2>
                    <p className="text-xs text-[var(--text-muted)]">
                      Active Notice Version:{' '}
                      <span className="font-mono-tabular text-[var(--text)]">{PRIVACY_NOTICE_VERSION}</span>. Every change is appended to your immutable audit trail.
                    </p>
                  </div>
                  <Link to="/privacy" className="text-xs font-semibold text-[var(--accent)] hover:underline">
                    Read Full Notice
                  </Link>
                </div>

                {loadingConsents ? (
                  <p className="text-xs text-[var(--text-muted)]">Loading consent history…</p>
                ) : (
                  <div className="space-y-3">
                    {CONSENT_PURPOSES.filter((p) => !p.required).map((purpose) => {
                      const latest = latestConsents[purpose.id];
                      const isGranted = latest?.status === 'granted';
                      const tsLabel = latest?.timestamp?.toDate?.()?.toLocaleString() || 'Not recorded yet';
                      return (
                        <div
                          key={purpose.id}
                          className="flex flex-col gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4 sm:flex-row sm:items-start sm:justify-between"
                        >
                          <div className="space-y-1">
                            <p className="text-sm font-semibold text-[var(--text)]">{purpose.title}</p>
                            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                              {purpose.description}
                            </p>
                            <p className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
                              Status:{' '}
                              <strong className={isGranted ? 'text-[var(--accent)]' : 'text-[var(--text)]'}>
                                {latest?.status ? latest.status.replace('_', ' ') : 'off (default)'}
                              </strong>{' '}
                              · Updated: {tsLabel}
                              {latest?.method ? ` · via ${latest.method.replace('_', ' ')}` : ''}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void handleConsentToggle(purpose.id, !isGranted)}
                            className={`min-h-[38px] shrink-0 rounded-xl border px-3.5 text-xs font-semibold transition ${
                              isGranted
                                ? 'border-[var(--accent)] bg-[var(--accent)]/12 text-[var(--accent)]'
                                : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-muted)] hover:text-[var(--text)]'
                            }`}
                          >
                            {isGranted ? 'ON — Withdraw' : 'OFF — Enable'}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap gap-2 border-t border-[var(--border-subtle)] pt-4">
                  <Link
                    to="/app/settings/data-rights"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
                  >
                    <FileText className="h-3.5 w-3.5" /> Data Rights Centre
                  </Link>
                  <Link
                    to="/app/settings/privacy/grievance"
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:border-[var(--accent)]"
                  >
                    <MessageSquareWarning className="h-3.5 w-3.5" /> Grievance Redressal
                  </Link>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
                <div>
                  <h2 className="font-display text-base font-bold">App Permissions</h2>
                  <p className="text-xs text-[var(--text-muted)]">
                    All Notifications, Camera, Microphone, and Contacts controls live in Permissions.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSection('permissions');
                    navigate('/app/settings/permissions', { replace: true });
                  }}
                  className="min-h-[38px] shrink-0 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                >
                  Open Permissions →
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
                          onClick={() => {
                            void confirmAction({
                              title: `Unblock @${b.blockedUsername || 'user'}?`,
                              message: 'Kya aap is user ko unblock karna chahte hain?',
                              confirmLabel: 'Yes, Unblock',
                              danger: false,
                            }).then((ok) => {
                              if (ok) void deleteDoc(doc(db, 'users', uid, 'blocks', b.blockedUid));
                            });
                          }}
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

          {section === 'permissions' && (
            <div className="space-y-6">
              <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-lg font-bold">All App Permissions</h2>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      Manage Notifications, Audio/Microphone, Video/Camera, and Contacts access from one place.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setPermsModalOpen(true)}
                    className="min-h-[40px] shrink-0 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                  >
                    Allow / Manage All
                  </button>
                </div>

                {/* Master Notification Alerts Toggle */}
                <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
                  <div className="flex items-center gap-3">
                    {masterNotifsOn ? (
                      <Bell className="h-5 w-5 text-[var(--accent)]" />
                    ) : (
                      <BellOff className="h-5 w-5 text-[var(--danger)]" />
                    )}
                    <div>
                      <p className="text-sm font-bold text-[var(--text)]">
                        {masterNotifsOn ? 'All Notification Alerts ON' : 'All Notification Alerts OFF'}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        Pause or resume sound chimes, heads-up banners, and browser alerts anytime.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !masterNotifsOn;
                      setMasterNotifsOn(next);
                      setGlobalNotificationsEnabled(next);
                      flash(next ? 'Notifications turned ON.' : 'Notifications turned OFF.');
                    }}
                    className={`min-h-[38px] shrink-0 rounded-xl px-4 text-xs font-bold transition ${
                      masterNotifsOn
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'border border-[var(--danger)]/40 bg-[var(--danger-bg)] text-[var(--danger)]'
                    }`}
                  >
                    {masterNotifsOn ? 'ON' : 'OFF'}
                  </button>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {PERMISSION_CATALOG.map((meta) => {
                    const st = permStates[meta.name];
                    const isOn = st === 'granted';
                    const handleTogglePerm = async () => {
                      if (meta.name === 'contacts' && isOn) {
                        clearContactsAck(uid);
                        const next = await queryAllPermissions(uid);
                        setPermStates(next);
                        flash('Contacts access turned OFF in HAXCHAT. To revoke OS-level access, update your device Settings.');
                        return;
                      }
                      const res = await requestSinglePermission(meta.name, uid);
                      if (meta.name === 'notifications' && res === 'granted') {
                        setMasterNotifsOn(true);
                        setGlobalNotificationsEnabled(true);
                      }
                      const next = await queryAllPermissions(uid);
                      next[meta.name] = res;
                      setPermStates(next);
                      if (res === 'denied') {
                        flash(getBrowserPermissionRecoveryGuide(meta.name));
                      } else if (res === 'granted') {
                        flash(`${meta.label} allowed.`);
                      }
                    };
                    return (
                      <div key={meta.name} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-sm font-semibold text-[var(--text)]">{meta.label}</span>
                          {st === 'unsupported' ? (
                            <span className="font-mono-tabular rounded-md bg-[var(--surface-2)] px-2 py-0.5 text-[10px] font-semibold text-[var(--text-muted)]">
                              N/A
                            </span>
                          ) : (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={isOn}
                              aria-label={`Toggle ${meta.label}`}
                              onClick={() => void handleTogglePerm()}
                              className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                                isOn ? 'bg-[var(--accent)]' : 'bg-[var(--surface-2)] ring-1 ring-[var(--border)]'
                              }`}
                            >
                              <span
                                className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                                  isOn ? 'translate-x-6' : 'translate-x-1'
                                }`}
                              />
                            </button>
                          )}
                        </div>
                        <p className="mt-1 font-mono-tabular text-[11px] font-semibold text-[var(--text-muted)]">
                          {formatPermissionStateLabel(st)}
                        </p>
                        <p className="mt-1 leading-relaxed text-[var(--text-muted)]">{meta.whenRequested}</p>
                        {st === 'denied' && (
                          <p className="mt-2 rounded-lg bg-[var(--danger-bg)] p-2 text-[11px] text-[var(--danger)]">
                            {getBrowserPermissionRecoveryGuide(meta.name)}
                          </p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-4">
                  <button
                    type="button"
                    disabled={browserNotifState === 'denied' || browserNotifState === 'unsupported'}
                    onClick={() => void requestBrowserNotifications()}
                    className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-xs font-semibold hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-50"
                  >
                    {browserNotifState === 'granted' ? 'Browser Notifications Active' : 'Enable Browser Notifications'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSection('notifications');
                      navigate('/app/settings/notifications', { replace: true });
                    }}
                    className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
                  >
                    Ringtone &amp; Alert Controls →
                  </button>
                </div>
              </div>
            </div>
          )}

          {section === 'security' && (
            <div className="space-y-6">
              {/* App Lock Controls */}
              <div className="space-y-5 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/14 text-[var(--accent)]">
                      <Lock className="h-5 w-5" aria-hidden="true" />
                    </span>
                    <div>
                      <h2 className="font-display text-lg font-bold">App Lock</h2>
                      <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                        Protect HAXCHAT with a quick 4–6 digit PIN or custom password on this device.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (!appLockEnabled) {
                        if (hasPasscode) {
                          setAppLockEnabled(true);
                          flash('App Lock turned ON.');
                        } else {
                          openSetupModal({
                            purpose: 'app_lock',
                            onSuccess: () => flash('App Lock is now ON!'),
                          });
                        }
                      } else {
                        openVerifyModal({
                          title: 'Turn off App Lock',
                          subtitle: 'Confirm your current passcode to disable App Lock.',
                          confirmLabel: 'Turn Off',
                          onSuccess: () => {
                            setAppLockEnabled(false);
                            flash('App Lock turned OFF.');
                          },
                        });
                      }
                    }}
                    className={`min-h-[40px] shrink-0 rounded-xl px-4 text-xs font-bold transition ${
                      appLockEnabled
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]'
                        : 'border border-[var(--border)] bg-[var(--bg)] text-[var(--text)] hover:border-[var(--accent)]'
                    }`}
                  >
                    {appLockEnabled ? 'ON · Turn Off' : 'OFF · Turn On'}
                  </button>
                </div>

                {(appLockEnabled || hasPasscode) && (
                  <div className="space-y-4 border-t border-[var(--border-subtle)] pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <label htmlFor="auto-lock-select" className="text-sm font-semibold text-[var(--text)]">
                          Auto-lock timer
                        </label>
                        <p className="text-xs text-[var(--text-muted)]">
                          {AUTO_LOCK_OPTIONS.find((o) => o.value === lockConfig.autoLockTimeout)?.description}
                        </p>
                      </div>
                      <select
                        id="auto-lock-select"
                        value={lockConfig.autoLockTimeout}
                        onChange={(e) => {
                          setAutoLockTimeout(e.target.value as AutoLockTimeout);
                          flash('Auto-lock timer updated.');
                        }}
                        className="min-h-[40px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-medium"
                      >
                        {AUTO_LOCK_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {appLockEnabled && (
                        <button
                          type="button"
                          onClick={lockAppNow}
                          className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] hover:bg-[var(--accent-hover)]"
                        >
                          <Lock className="h-3.5 w-3.5" />
                          Lock App Now
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          openVerifyModal({
                            title: 'Verify Passcode',
                            subtitle: 'Enter your current passcode to set a new one.',
                            confirmLabel: 'Continue',
                            onSuccess: () => {
                              openSetupModal({
                                purpose: 'change',
                                onSuccess: () => flash('Lock passcode updated.'),
                              });
                            },
                          });
                        }}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-xs font-semibold hover:border-[var(--accent)]"
                      >
                        <KeyRound className="h-3.5 w-3.5" />
                        Change {lockConfig.mode === 'pin' ? 'PIN' : 'Password'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          openVerifyModal({
                            title: 'Remove All Locks',
                            subtitle: 'This turns off App Lock and unlocks every locked chat on this device.',
                            confirmLabel: 'Remove Locks',
                            onSuccess: () => {
                              disableAllLocks();
                              flash('App Lock and all chat locks removed.');
                            },
                          });
                        }}
                        className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-4 text-xs font-semibold text-[var(--danger)]"
                      >
                        <Unlock className="h-3.5 w-3.5" />
                        Reset Lock Passcode
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Chat Lock Info & Quick Status */}
              <div className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-base font-bold">Chat Lock</h2>
                    <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                      {lockedChatIds.length === 0
                        ? 'No locked chats yet. Open any chat, tap the ⋮ menu, and select "Lock chat".'
                        : `${lockedChatIds.length} locked ${lockedChatIds.length === 1 ? 'chat' : 'chats'} hidden safely inside the "Locked chats" section in Chats.`}
                    </p>
                  </div>
                  <Link
                    to="/app/chats"
                    className="inline-flex min-h-[38px] shrink-0 items-center rounded-xl border border-[var(--border)] bg-[var(--bg)] px-4 text-xs font-semibold hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    Open Chats →
                  </Link>
                </div>
                <p className="rounded-xl bg-[var(--bg)] px-3.5 py-2.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                  Locked chats hide message previews in notifications and use the same passcode as App Lock.
                  {hasPasscode ? ` Current mode: ${lockConfig.mode === 'pin' ? 'PIN' : 'Password'}.` : ''}
                </p>
              </div>

              {/* Existing Session & Account Security */}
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

              {/* Chat Wallpaper Picker */}
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="flex items-center gap-2 font-display text-lg font-bold">
                      <Palette className="h-5 w-5 text-[var(--accent)]" />
                      Chat Wallpaper (All Chats)
                    </h2>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      Applied to all chats by default. To customize a single chat only, open that chat &rarr; menu &rarr; Chat wallpaper.
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      ref={wallpaperInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        handleWallpaperUpload(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => wallpaperInputRef.current?.click()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      Upload Photo
                    </button>
                  </div>
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {CHAT_WALLPAPERS.map((wp) => {
                    const active = wallpaper.presetId === wp.id;
                    return (
                      <button
                        key={wp.id}
                        type="button"
                        onClick={() => {
                          const next: ChatWallpaperSetting = { presetId: wp.id };
                          setWallpaper(next);
                          setChatWallpaper(next);
                          flash(`All-chats wallpaper set to ${wp.name}.`);
                        }}
                        className={`group flex flex-col overflow-hidden rounded-xl border text-left transition ${
                          active
                            ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40'
                            : 'border-[var(--border)] hover:border-[var(--accent)]/60'
                        }`}
                      >
                        <div className="h-16 w-full" style={wp.previewStyle} />
                        <span className="truncate bg-[var(--bg)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text)]">
                          {wp.name}
                        </span>
                      </button>
                    );
                  })}
                  {wallpaper.customDataUrl && (
                    <button
                      type="button"
                      onClick={() => {
                        const next: ChatWallpaperSetting = {
                          presetId: 'custom',
                          customDataUrl: wallpaper.customDataUrl,
                        };
                        setWallpaper(next);
                        setChatWallpaper(next);
                        flash('Custom photo wallpaper selected for all chats.');
                      }}
                      className={`group flex flex-col overflow-hidden rounded-xl border text-left transition ${
                        wallpaper.presetId === 'custom'
                          ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40'
                          : 'border-[var(--border)] hover:border-[var(--accent)]/60'
                      }`}
                    >
                      <div
                        className="h-16 w-full bg-cover bg-center"
                        style={{ backgroundImage: `url("${wallpaper.customDataUrl}")` }}
                      />
                      <span className="truncate bg-[var(--bg)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text)]">
                        Custom Photo
                      </span>
                    </button>
                  )}
                </div>
                <div className="mt-4">
                  <WallpaperAdjustControls
                    value={wallpaper}
                    onChange={(next) => {
                      setWallpaper(next);
                      setChatWallpaper(next);
                    }}
                  />
                </div>
                <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-4">
                  {wallpaper.presetId !== 'default' && (
                    <button
                      type="button"
                      onClick={() => {
                        const next: ChatWallpaperSetting = { presetId: 'default', dim: 12 };
                        setWallpaper(next);
                        setChatWallpaper(next);
                        flash('Global wallpaper reset to HAXCHAT Default.');
                      }}
                      className="min-h-[38px] rounded-xl border border-[var(--border)] px-3.5 text-xs font-semibold text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]"
                    >
                      Reset to HAXCHAT Default
                    </button>
                  )}
                  {wpOverrideCount > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        clearAllPerChatWallpapers();
                        setWpOverrideCount(0);
                        flash('Cleared custom single-chat wallpapers — this wallpaper now applies to every chat.');
                      }}
                      className="min-h-[38px] rounded-xl border border-[var(--accent)]/40 bg-[var(--accent)]/10 px-3.5 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--accent)]/18"
                    >
                      Apply to Every Chat ({wpOverrideCount} custom overridden)
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <h2 className="font-display text-lg font-bold">Message Status Indicators</h2>
                <p className="mt-1 mb-4 text-xs text-[var(--text-muted)]">
                  Signature HAXCHAT delivery signals designed by HackifyPro.
                </p>
                <MessageStatusLegend />
              </div>

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <h2 className="font-display text-lg font-bold">Chat Events &amp; Security Banners</h2>
                <p className="mt-1 mb-4 text-xs text-[var(--text-muted)]">
                  Visual indicators for deleted messages and blocked/unblocked contact states.
                </p>
                <ChatEventLegend />
              </div>
            </div>
          )}

          {section === 'notifications' && (
            <div className="space-y-6">
              <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold">Notifications &amp; Ringtone</h2>
                    <p className="text-xs text-[var(--text-muted)]">
                      Unread counts appear directly on each sender&apos;s chat, and call activity stays inside Calls.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSection('permissions');
                      navigate('/app/settings/permissions', { replace: true });
                    }}
                    className="text-xs font-semibold text-[var(--accent)] hover:underline"
                  >
                    Manage Permissions →
                  </button>
                </div>

                {/* Master Notifications ON/OFF switch */}
                <div className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border)] bg-[var(--bg)] p-4">
                  <div className="flex items-center gap-3">
                    {masterNotifsOn ? (
                      <Bell className="h-5 w-5 text-[var(--accent)]" />
                    ) : (
                      <BellOff className="h-5 w-5 text-[var(--danger)]" />
                    )}
                    <div>
                      <p className="text-sm font-bold text-[var(--text)]">
                        {masterNotifsOn ? 'All Notifications ON' : 'All Notifications OFF'}
                      </p>
                      <p className="text-xs text-[var(--text-muted)]">
                        Turn off anytime to pause heads-up banners, OS alerts, and call notifications.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const next = !masterNotifsOn;
                      setMasterNotifsOn(next);
                      setGlobalNotificationsEnabled(next);
                      flash(next ? 'Notifications turned ON.' : 'Notifications turned OFF.');
                    }}
                    className={`min-h-[38px] shrink-0 rounded-xl px-4 text-xs font-bold transition ${
                      masterNotifsOn
                        ? 'bg-[var(--accent)] text-[var(--accent-fg)]'
                        : 'border border-[var(--danger)]/40 bg-[var(--danger-bg)] text-[var(--danger)]'
                    }`}
                  >
                    {masterNotifsOn ? 'ON' : 'OFF'}
                  </button>
                </div>

                {/* Fixed Default Message Alert Tune (Locked) */}
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Lock className="h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
                      <h3 className="text-sm font-bold text-[var(--text)]">Message Alert Tune</h3>
                      <span className="rounded-md bg-[var(--accent)]/12 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--accent)]">
                        Default · Fixed
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[var(--text-muted)]">
                      {DEFAULT_MESSAGE_TUNE_NAME} — HAXCHAT uses one standard message tone that cannot be changed.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => playMessageAlertChime()}
                    aria-label="Preview default message tune"
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3 text-xs font-semibold text-[var(--text)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                  >
                    <Play className="h-3.5 w-3.5" />
                    Preview
                  </button>
                </div>

                {/* Incoming Call Ringtone Picker + Custom Upload */}
                <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Music className="h-4 w-4 text-[var(--accent)]" />
                      <h3 className="text-sm font-bold text-[var(--text)]">Incoming Call Ringtone</h3>
                    </div>
                    <div>
                      <input
                        ref={ringtoneInputRef}
                        type="file"
                        accept="audio/*,.mp3,.wav,.ogg,.m4a,.webm,.aac"
                        className="hidden"
                        onChange={(e) => {
                          void handleRingtoneUpload(e.target.files?.[0]);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => ringtoneInputRef.current?.click()}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[var(--accent)]/14 px-3 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/24"
                      >
                        <Upload className="h-3.5 w-3.5" />
                        Upload Custom Ringtone
                      </button>
                    </div>
                  </div>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    Choose a built-in ringtone or upload your own MP3, WAV, OGG, or M4A audio file (up to 8 MB) for incoming calls.
                  </p>

                  {customRingtoneMeta && (
                    <div
                      className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 ${
                        ringtoneId === 'custom'
                          ? 'border-[var(--accent)] bg-[var(--accent)]/12'
                          : 'border-[var(--border-subtle)] bg-[var(--surface)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setRingtoneId('custom');
                          setSelectedRingtone('custom');
                          flash(`Ringtone set to ${customRingtoneMeta.name}.`);
                        }}
                        className="min-w-0 flex-1 text-left"
                      >
                        <p className="truncate text-xs font-bold text-[var(--accent)]">
                          Custom: {customRingtoneMeta.name}
                        </p>
                        <p className="truncate text-[10px] text-[var(--text-muted)]">
                          {(customRingtoneMeta.size / 1024).toFixed(0)} KB · Uploaded audio
                          {ringtoneId === 'custom' ? ' · Active' : ''}
                        </p>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => previewRingtone('custom')}
                          aria-label="Preview custom ringtone"
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                        >
                          {previewingRingtone === 'custom' ? (
                            <Square className="h-3.5 w-3.5 fill-current" />
                          ) : (
                            <Play className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRemoveCustomRingtone()}
                          aria-label="Remove custom ringtone"
                          className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="grid gap-2 sm:grid-cols-2">
                    {RINGTONE_PRESETS.map((tone) => {
                      const selected = ringtoneId === tone.id;
                      const playing = previewingRingtone === tone.id;
                      return (
                        <div
                          key={tone.id}
                          className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition ${
                            selected
                              ? 'border-[var(--accent)] bg-[var(--accent)]/10'
                              : 'border-[var(--border-subtle)] bg-[var(--surface)]'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setRingtoneId(tone.id);
                              setSelectedRingtone(tone.id);
                              flash(`Ringtone set to ${tone.name}.`);
                            }}
                            className="min-w-0 flex-1 text-left"
                          >
                            <p className={`truncate text-xs font-bold ${selected ? 'text-[var(--accent)]' : 'text-[var(--text)]'}`}>
                              {tone.name}
                            </p>
                            <p className="truncate text-[10px] text-[var(--text-muted)]">{tone.description}</p>
                          </button>
                          {tone.id !== 'silent' && (
                            <button
                              type="button"
                              onClick={() => previewRingtone(tone.id)}
                              aria-label={`Preview ${tone.name}`}
                              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
                            >
                              {playing ? <Square className="h-3.5 w-3.5 fill-current" /> : <Play className="h-3.5 w-3.5" />}
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>

                {browserNotifState === 'denied' && (
                  <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] p-3 text-xs leading-relaxed text-[var(--danger)]">
                    {getBrowserPermissionRecoveryGuide('notifications')}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={browserNotifState === 'denied' || browserNotifState === 'unsupported'}
                    onClick={() => void requestBrowserNotifications()}
                    className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)] disabled:opacity-50"
                  >
                    {browserNotifState === 'granted' ? 'Browser Notifications Active' : 'Enable Browser Notifications'}
                  </button>
                </div>

                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Delivery Controls
                  </h3>
                  {(
                    [
                      ['inApp', 'In-app notifications', 'Show real-time alerts while using HAXCHAT'],
                      ['push', 'Push notifications', 'Display browser alerts when granted by your device'],
                      ['sound', 'Alert sound', 'Play notification chime when supported'],
                      ['vibration', 'Vibration', 'Subtle vibration on supported mobile browsers'],
                      ['messagePreview', 'Show message preview', 'Keep OFF to hide private message text on lock-screen alerts'],
                    ] as const
                  ).map(([key, label, hint]) => (
                    <label key={key} className="flex items-start justify-between gap-4 text-sm">
                      <div>
                        <span className="block font-medium text-[var(--text)]">{label}</span>
                        <span className="block text-[11px] text-[var(--text-muted)]">{hint}</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={key === 'messagePreview' ? Boolean(notifs.messagePreview) : notifs[key] !== false}
                        onChange={(e) => setNotifs({ ...notifs, [key]: e.target.checked })}
                        className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    </label>
                  ))}
                </div>

                <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Notification Categories
                  </h3>
                  {(
                    [
                      ['messages', 'Messages', 'Direct 1:1 chat alerts'],
                      ['groupMessages', 'Group messages', 'Relevant community room & subgroup messages'],
                      ['calls', 'Calls', 'Incoming voice, video, and missed call alerts'],
                      ['communities', 'Communities', 'Invitations and community announcements'],
                      ['stories', 'Stories / Updates', 'New 24-hour updates and mentions'],
                      ['contactActivity', 'Contact activity', 'Message requests and accepted requests'],
                    ] as const
                  ).map(([key, label, hint]) => (
                    <label key={key} className="flex items-start justify-between gap-4 text-sm">
                      <div>
                        <span className="block font-medium text-[var(--text)]">{label}</span>
                        <span className="block text-[11px] text-[var(--text-muted)]">{hint}</span>
                      </div>
                      <input
                        type="checkbox"
                        checked={notifs[key] !== false}
                        onChange={(e) => setNotifs({ ...notifs, [key]: e.target.checked })}
                        className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                      />
                    </label>
                  ))}

                  <div className="flex items-start justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3 text-sm">
                    <div>
                      <span className="block font-medium text-[var(--text)]">Security alerts (Protected)</span>
                      <span className="block text-[11px] text-[var(--text-muted)]">
                        Essential account protection, login, and password alerts cannot be silently disabled.
                      </span>
                    </div>
                    <span className="font-mono-tabular shrink-0 text-[11px] font-semibold text-[var(--accent)]">ALWAYS ON</span>
                  </div>

                  <label className="flex items-start justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3 text-sm">
                    <div>
                      <span className="block font-medium text-[var(--text)]">Promotional communications (Optional)</span>
                      <span className="block text-[11px] text-[var(--text-muted)]">
                        Starts OFF by default under DPDP Act, 2023. Optional product updates only when explicitly enabled.
                      </span>
                    </div>
                    <input
                      type="checkbox"
                      checked={Boolean(notifs.promotional)}
                      onChange={(e) => setNotifs({ ...notifs, promotional: e.target.checked })}
                      className="mt-1 h-4 w-4 shrink-0 accent-[var(--accent)]"
                    />
                  </label>
                </div>

                <button type="button" onClick={() => void handleSaveNotifs()} className="min-h-[44px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)]">
                  Save Preferences
                </button>
              </div>

              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <h3 className="font-display text-base font-bold">Muted Conversations ({mutedChats.length})</h3>
                {mutedChats.length === 0 ? (
                  <p className="mt-2 text-xs text-[var(--text-muted)]">No muted conversations.</p>
                ) : (
                  <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
                    {mutedChats.map((chat) => (
                      <li key={chat.conversationId} className="flex items-center justify-between py-2.5 text-sm">
                        <span className="truncate font-medium">
                          {chat.peerDisplayName} <span className="text-xs text-[var(--text-muted)]">@{chat.peerUsername}</span>
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void updateDoc(doc(db, 'users', uid, 'chats', chat.conversationId), {
                              muted: false,
                              updatedAt: serverTimestamp(),
                            }).then(() => flash(`Unmuted @${chat.peerUsername}.`))
                          }
                          className="text-xs font-semibold text-[var(--accent)] hover:underline"
                        >
                          Unmute
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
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
                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => void handleShareQrCode()}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] text-xs font-semibold text-[var(--accent-fg)]"
                  >
                    <QrCode className="h-3.5 w-3.5" /> Share QR Code
                  </button>
                  <a
                    href={qrDataUrl}
                    download={`haxchat-qr-${profile?.username || 'profile'}.png`}
                    className="inline-flex min-h-[40px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] text-xs font-semibold hover:bg-[var(--surface-2)]"
                  >
                    <Download className="h-3.5 w-3.5" /> Save QR PNG
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleShareProfileLink()}
                    className="inline-flex min-h-[42px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] text-xs font-semibold hover:bg-[var(--surface-2)]"
                  >
                    <Copy className="h-3.5 w-3.5" /> Share Profile Link
                  </button>
                </div>
              </div>

              <div className="flex flex-col items-center justify-center rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-center">
                <ScanLine className="h-10 w-10 text-[var(--accent-2)]" aria-hidden="true" />
                <h2 className="mt-3 font-display text-lg font-bold">Scan a QR Code</h2>
                <p className="mt-2 max-w-sm text-xs text-[var(--text-muted)]">
                  Scan a friend&apos;s profile QR with your camera or upload a screenshot.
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

          {section === 'help' && (
            <div className="space-y-4">
              <div className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
                <h2 className="font-display text-lg font-bold text-[var(--text)]">Help &amp; Feedback</h2>
                <p className="mt-1 text-xs text-[var(--text-muted)]">
                  Get live help, report a bug, or share your review and suggestions directly with HackifyPro.
                </p>

                <div className="mt-5 grid gap-4 md:grid-cols-3">
                  {/* Option 1: Live Help & Support */}
                  <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-5">
                    <div className="space-y-2">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--accent)]/12 text-[var(--accent)]">
                        <MessageSquare className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <h3 className="font-display text-base font-bold text-[var(--text)]">Help &amp; Support</h3>
                      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                        Chat live with our support team. Your conversation also appears pinned inside Chats.
                      </p>
                    </div>
                    <Link
                      to="/app/help"
                      className="inline-flex min-h-[42px] w-full items-center justify-center rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
                    >
                      Open Live Support
                    </Link>
                  </div>

                  {/* Option 2: Report a Bug */}
                  <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-5">
                    <div className="space-y-2">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-[var(--danger)]/12 text-[var(--danger)]">
                        <Bug className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <h3 className="font-display text-base font-bold text-[var(--text)]">Report a Bug</h3>
                      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                        Found something broken or stuck? Tell us the exact issue so we can fix it fast.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowBugModal(true)}
                      className="inline-flex min-h-[42px] w-full items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--text)] transition hover:border-[var(--danger)]/50 hover:text-[var(--danger)]"
                    >
                      Report a Bug
                    </button>
                  </div>

                  {/* Option 3: Review & Feedback */}
                  <div className="flex flex-col justify-between gap-4 rounded-2xl border border-[var(--border)] bg-[var(--bg)] p-5">
                    <div className="space-y-2">
                      <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                        <Star className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <h3 className="font-display text-base font-bold text-[var(--text)]">Review &amp; Feedback</h3>
                      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
                        Rate HAXCHAT and share ideas for features or improvements you want next.
                      </p>
                    </div>
                    <Link
                      to="/app/feedback"
                      className="inline-flex min-h-[42px] w-full items-center justify-center rounded-xl border border-[var(--border)] bg-[var(--surface)] px-4 text-xs font-semibold text-[var(--text)] transition hover:border-amber-400/50 hover:text-amber-300"
                    >
                      Open Feedback Form
                    </Link>
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <a
                  href={`tel:${SUPPORT_PHONE_TEL}`}
                  className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm transition hover:border-[var(--accent)]"
                >
                  <Phone className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  <span className="min-w-0">
                    <span className="block text-[11px] text-[var(--text-muted)]">Support Phone</span>
                    <span className="font-mono-tabular font-semibold text-[var(--text)]">{SUPPORT_PHONE}</span>
                  </span>
                </a>
                <a
                  href={`mailto:${SUPPORT_EMAILS[0]}`}
                  className="flex items-center gap-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 text-sm transition hover:border-[var(--accent)]"
                >
                  <Mail className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
                  <span className="min-w-0 truncate">
                    <span className="block text-[11px] text-[var(--text-muted)]">Support Email</span>
                    <span className="font-semibold text-[var(--text)]">{SUPPORT_EMAILS[0]}</span>
                  </span>
                </a>
              </div>
            </div>
          )}

          {section === 'about' && (
            <div className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6 text-sm text-[var(--text-muted)]">
              <div className="pb-2">
                <AboutLogo size="sm" />
              </div>
              <h2 className="font-display text-lg font-bold text-[var(--text)]">About HAXCHAT</h2>
              <p>HAXCHAT Web App · Version 1.1.0</p>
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

      {/* Consent Withdrawal Confirmation Modal */}
      {pendingWithdraw && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <h2 className="font-display text-lg font-bold">Withdraw Optional Consent?</h2>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              {CONSENT_PURPOSES.find((p) => p.id === pendingWithdraw)?.consequenceIfWithdrawn}
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingWithdraw(null)}
                className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-xs font-medium"
              >
                Keep Enabled
              </button>
              <button
                type="button"
                onClick={() => void confirmWithdrawConsent()}
                className="min-h-[40px] rounded-xl bg-[var(--danger)] px-4 text-xs font-semibold text-white"
              >
                Withdraw Consent
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Account Confirmation Modal */}
      {showDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleDeleteAccount} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--danger)]/40 bg-[var(--surface)] p-6">
            <h2 className="font-display text-lg font-bold text-[var(--danger)]">Schedule Account Deletion (24h)</h2>
            <p className="text-xs leading-relaxed text-[var(--text-muted)]">
              Your username reservation, profile, private settings, phone hash index, and authentication account will be scheduled to auto-delete in 24 hours. During the 24-hour window you can withdraw deletion or contact support. Type <strong className="text-[var(--text)]">DELETE</strong> below to confirm.
            </p>
            <label className="flex cursor-pointer items-start gap-2.5 text-xs leading-relaxed text-[var(--text-muted)]">
              <input
                type="checkbox"
                checked={deleteAck}
                onChange={(e) => setDeleteAck(e.target.checked)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--danger)]"
              />
              <span>I understand my account will be deleted automatically after 24 hours unless I withdraw the request.</span>
            </label>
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
              <button type="submit" disabled={!deleteAck || deleteConfirmText !== 'DELETE'} className="min-h-[40px] rounded-xl bg-[var(--danger)] px-4 text-sm font-semibold text-white disabled:opacity-50">Schedule Deletion (24h)</button>
            </div>
          </form>
        </div>
      )}

      {/* Report a Bug Modal */}
      {showBugModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleSubmitBug} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center gap-2.5">
              <Bug className="h-5 w-5 text-[var(--danger)]" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-[var(--text)]">Report a Bug</h2>
            </div>
            <div>
              <label htmlFor="bug-area" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">App Area</label>
              <select
                id="bug-area"
                value={bugArea}
                onChange={(e) => setBugArea(e.target.value)}
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3 text-sm"
              >
                <option value="Chats & Messaging">Chats &amp; Messaging</option>
                <option value="Voice & Video Calls">Voice &amp; Video Calls</option>
                <option value="Updates & Stories">Updates &amp; Stories</option>
                <option value="Groups, Communities & Channels">Groups, Communities &amp; Channels</option>
                <option value="Linked Devices & Login">Linked Devices &amp; Login</option>
                <option value="Settings & Permissions">Settings &amp; Permissions</option>
                <option value="Other">Other</option>
              </select>
            </div>
            <div>
              <label htmlFor="bug-title" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Bug Title</label>
              <input
                id="bug-title"
                type="text"
                required
                maxLength={120}
                value={bugTitle}
                onChange={(e) => setBugTitle(e.target.value)}
                placeholder="Short summary of the bug"
                className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm"
              />
            </div>
            <div>
              <label htmlFor="bug-details" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">What happened?</label>
              <textarea
                id="bug-details"
                required
                rows={4}
                maxLength={1600}
                value={bugDetails}
                onChange={(e) => setBugDetails(e.target.value)}
                placeholder="Describe what went wrong and how to reproduce it…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowBugModal(false)} className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-sm font-medium">Cancel</button>
              <button type="submit" disabled={submittingBug} className="min-h-[40px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50">
                {submittingBug ? 'Sending…' : 'Submit Bug'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Review & Feedback Modal */}
      {showFeedbackModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form onSubmit={handleSubmitFeedback} role="dialog" aria-modal="true" className="w-full max-w-md space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6">
            <div className="flex items-center gap-2.5">
              <Star className="h-5 w-5 text-amber-400" aria-hidden="true" />
              <h2 className="font-display text-lg font-bold text-[var(--text)]">Review &amp; Feedback</h2>
            </div>
            <div>
              <span className="mb-2 block text-xs font-medium text-[var(--text-muted)]">Rate HAXCHAT</span>
              <div className="flex items-center gap-2">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    aria-label={`Rate ${star} out of 5 stars`}
                    onClick={() => setFeedbackRating(star)}
                    className={`flex h-10 w-10 items-center justify-center rounded-xl border transition ${
                      star <= feedbackRating
                        ? 'border-amber-400/60 bg-amber-400/15 text-amber-400'
                        : 'border-[var(--border)] bg-[var(--bg)] text-[var(--text-muted)]'
                    }`}
                  >
                    <Star className={`h-5 w-5 ${star <= feedbackRating ? 'fill-current' : ''}`} />
                  </button>
                ))}
                <span className="ml-2 font-mono-tabular text-xs font-semibold text-[var(--text-muted)]">
                  {feedbackRating > 0 ? `${feedbackRating}/5` : 'Select rating'}
                </span>
              </div>
            </div>
            <div>
              <label htmlFor="feedback-text" className="mb-1 block text-xs font-medium text-[var(--text-muted)]">Your review or suggestions</label>
              <textarea
                id="feedback-text"
                required
                rows={4}
                maxLength={1600}
                value={feedbackText}
                onChange={(e) => setFeedbackText(e.target.value)}
                placeholder="Share what you like or what we should improve…"
                className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 text-sm"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowFeedbackModal(false)} className="min-h-[40px] rounded-xl border border-[var(--border)] px-4 text-sm font-medium">Cancel</button>
              <button type="submit" disabled={submittingFeedback} className="min-h-[40px] rounded-xl bg-[var(--accent)] px-5 text-sm font-semibold text-[var(--accent-fg)] disabled:opacity-50">
                {submittingFeedback ? 'Sending…' : 'Send Feedback'}
              </button>
            </div>
          </form>
        </div>
      )}

      <PermissionsPromptModal
        uid={uid}
        open={permsModalOpen}
        onClose={() => setPermsModalOpen(false)}
        onUpdated={(next) => {
          setPermStates(next);
          if (typeof Notification !== 'undefined') setBrowserNotifState(Notification.permission);
        }}
      />
    </div>
  );
}
