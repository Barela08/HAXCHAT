import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  EmailAuthProvider,
  onAuthStateChanged,
  reauthenticateWithCredential,
  reauthenticateWithPopup,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { getCached, removeCached, setCached } from '../lib/appCache';
import { recordRegistrationConsents, removePhoneIndex, syncPhoneIndex } from '../lib/consentService';
import { mirrorRecordToSupabase, stripLargeInlineMedia, toIso } from '../lib/supabaseMirror';
import { mapAuthError } from '../lib/errors';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from '../lib/firebase';
import { ensureWelcomeSupportMessage, sendWelcomeEmailOnce } from '../lib/welcomeOnboarding';
import type { ConsentPurposeId } from '../lib/privacy';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_PRIVACY_SETTINGS,
  type AuditTargetType,
  type NotificationSettings,
  type PrivacySettings,
  type UserPrivateInfo,
  type UserPublicProfile,
} from '../lib/types';
import { normalizeUsername, validateDisplayName, validateUsername } from '../lib/validation';

export const ADMIN_BOOTSTRAP_EMAIL = 'barelanilesh483@gmail.com';
export const ADMIN_BOOTSTRAP_EMAILS = ['barelanilesh483@gmail.com', 'hackifypro@gmail.com'];

const SESSION_ID_KEY = 'haxchat_active_session_id';
const WEB_LINKED_KEY = 'haxchat_web_linked';
const LINKED_DEVICE_ID_KEY = 'haxchat_linked_device_id';

function generateSessionId(): string {
  return `sess_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

interface RegisterParams {
  displayName: string;
  username: string;
  email: string;
  password: string;
  consents?: Record<ConsentPurposeId, boolean>;
}

interface AuthContextValue {
  user: User | null;
  profile: UserPublicProfile | null;
  privateInfo: UserPrivateInfo | null;
  authReady: boolean;
  needsProfileSetup: boolean;
  profileError: string | null;
  isAdmin: boolean;
  adminChecking: boolean;
  logAdminAudit: (action: string, targetType: AuditTargetType, targetId: string, summary: string) => Promise<void>;
  checkUsernameAvailable: (username: string) => Promise<boolean>;
  registerWithEmail: (params: RegisterParams) => Promise<void>;
  loginWithEmail: (email: string, password: string, options?: { asLinkedDevice?: boolean }) => Promise<void>;
  loginWithGoogle: (options?: { asLinkedDevice?: boolean }) => Promise<{ needsSetup: boolean }>;
  completeGoogleProfile: (
    displayName: string,
    username: string,
    consents?: Record<ConsentPurposeId, boolean>,
  ) => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshUser: () => Promise<boolean>;
  sendResetEmail: (email: string) => Promise<void>;
  logout: () => Promise<void>;
  updateProfileData: (data: {
    displayName?: string;
    bio?: string;
    photoURL?: string;
    privacySettings?: PrivacySettings;
    onboardingCompleted?: boolean;
    searchable?: boolean;
  }) => Promise<void>;
  updatePhoneInfo: (params: {
    countryCode: string;
    phoneNumber: string;
    phoneVisibility: 'nobody' | 'contacts';
    indexForDiscovery?: boolean;
  }) => Promise<void>;
  removePhoneInfo: () => Promise<void>;
  updateNotifications: (settings: NotificationSettings) => Promise<void>;
  changeUsername: (newUsername: string) => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<void>;
  requestAccountDeletion: (currentPassword?: string) => Promise<void>;
  withdrawAccountDeletion: () => Promise<void>;
  deleteAccount: (currentPassword?: string, options?: { skipReauth?: boolean }) => Promise<void>;
  reloadProfile: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserPublicProfile | null>(null);
  const [privateInfo, setPrivateInfo] = useState<UserPrivateInfo | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [needsProfileSetup, setNeedsProfileSetup] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminChecking, setAdminChecking] = useState(true);
  const activeUidRef = useRef<string | null>(null);
  const claimingSessionRef = useRef(false);
  const claimGraceUntilRef = useRef(0);
  const confirmedSessionIdRef = useRef<string | null>(null);

  const clearLocalSessionKeys = useCallback((clearSessionId = false) => {
    try {
      localStorage.removeItem(WEB_LINKED_KEY);
      localStorage.removeItem(LINKED_DEVICE_ID_KEY);
      if (clearSessionId) {
        localStorage.removeItem(SESSION_ID_KEY);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const claimPrimarySession = useCallback(
    async (uid: string, asLinkedDevice = false) => {
      if (asLinkedDevice) {
        // Paired /webhaxchat linked devices run concurrently alongside the primary phone
        // and never overwrite the primary activeSessionId.
        return;
      }

      // Direct login on /login always claims the single primary session and clears any stale linked flag.
      // Clear stale SESSION_ID_KEY before writing so an earlier snapshot can never trigger a false logout.
      clearLocalSessionKeys(true);
      confirmedSessionIdRef.current = null;
      claimingSessionRef.current = true;
      claimGraceUntilRef.current = Date.now() + 8000;

      const newSessionId = generateSessionId();
      try {
        await updateDoc(doc(db, 'users', uid, 'private', 'info'), {
          activeSessionId: newSessionId,
          activeSessionUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        // Persist locally ONLY after the server accepted our session ID so stale/failed writes never mismatch
        try {
          localStorage.setItem(SESSION_ID_KEY, newSessionId);
        } catch {
          // ignore storage errors
        }
        confirmedSessionIdRef.current = newSessionId;
        try {
          sessionStorage.removeItem('haxchat_logout_reason');
        } catch {
          // ignore storage errors
        }
      } catch {
        // Keep local SESSION_ID_KEY cleared so onSnapshot adopts the server session instead of logging the user out
        confirmedSessionIdRef.current = null;
      } finally {
        claimGraceUntilRef.current = Date.now() + 4000;
        claimingSessionRef.current = false;
      }
    },
    [clearLocalSessionKeys],
  );

  const checkAdminRole = useCallback(async (firebaseUser: User | null) => {
    if (!firebaseUser) {
      setIsAdmin(false);
      setAdminChecking(false);
      return;
    }
    setAdminChecking(true);
    const uid = firebaseUser.uid;
    try {
      if (!firebaseUser.emailVerified) {
        setIsAdmin(false);
        return;
      }
      const emailLower = (firebaseUser.email || '').toLowerCase();
      if (ADMIN_BOOTSTRAP_EMAILS.includes(emailLower)) {
        setIsAdmin(true);
        return;
      }
      const adminSnap = await getDoc(doc(db, 'admins', uid));
      if (activeUidRef.current !== uid) return;
      setIsAdmin(adminSnap.exists());
    } catch {
      if (activeUidRef.current !== uid) return;
      setIsAdmin(false);
    } finally {
      if (activeUidRef.current === uid) setAdminChecking(false);
    }
  }, []);

  const logAdminAudit = useCallback(
    async (action: string, targetType: AuditTargetType, targetId: string, summary: string) => {
      const current = auth.currentUser;
      if (!current || !current.email) return;
      const logId = `log_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const safeTargetId = String(targetId).slice(0, 128) || 'system';
      const safeSummary = String(summary).slice(0, 300);
      await setDoc(doc(db, 'adminAuditLogs', logId), {
        logId,
        actorUid: current.uid,
        actorEmail: current.email,
        action: action.slice(0, 64),
        targetType,
        targetId: safeTargetId,
        summary: safeSummary,
        createdAt: serverTimestamp(),
      });
    },
    [],
  );

  const loadProfileForUser = useCallback(async (firebaseUser: User) => {
    setProfileError(null);
    const uid = firebaseUser.uid;
    // Instant stale-while-revalidate paint from cache so reloads feel instantaneous
    const cachedProfile = getCached<UserPublicProfile>(`profile:${uid}`, 1000 * 60 * 60 * 24);
    const cachedPrivate = getCached<UserPrivateInfo>(`private:${uid}`, 1000 * 60 * 60 * 24);
    if (cachedProfile && activeUidRef.current === uid) {
      setProfile((prev) => prev || cachedProfile);
      setNeedsProfileSetup(false);
    }
    if (cachedPrivate && activeUidRef.current === uid) {
      setPrivateInfo((prev) => prev || cachedPrivate);
    }
    try {
      const pubRef = doc(db, 'users', uid);
      const pubSnap = await getDoc(pubRef);
      if (activeUidRef.current !== uid) return;

      if (!pubSnap.exists()) {
        setProfile(null);
        setPrivateInfo(null);
        removeCached(`profile:${uid}`);
        removeCached(`private:${uid}`);
        setNeedsProfileSetup(true);
        return;
      }

      const pubData = pubSnap.data() as UserPublicProfile;
      setProfile(pubData);
      setCached(`profile:${uid}`, pubData);
      setNeedsProfileSetup(false);

      const privRef = doc(db, 'users', uid, 'private', 'info');
      const privSnap = await getDoc(privRef);
      if (activeUidRef.current !== uid) return;
      if (privSnap.exists()) {
        const privData = privSnap.data() as UserPrivateInfo;
        setPrivateInfo(privData);
        setCached(`private:${uid}`, privData);
        // Non-blocking FK-safe mirror so Admin → Email All Users can load user emails without IAM
        void mirrorRecordToSupabase('users', {
          id: pubData.uid || uid,
          username: pubData.username || null,
          username_lowercase: pubData.usernameLowercase || (pubData.username ? pubData.username.toLowerCase() : null),
          display_name: pubData.displayName || pubData.username || '',
          photo_url: stripLargeInlineMedia(pubData.photoURL),
          bio: pubData.bio || '',
          account_status: pubData.accountStatus || 'active',
          admin_verified: Boolean(pubData.adminVerified),
          privacy_settings: pubData.privacySettings || {},
          is_online: Boolean(pubData.isOnline),
          last_seen_at: pubData.lastSeenAt ? toIso(pubData.lastSeenAt) : null,
          created_at: toIso(pubData.createdAt),
          updated_at: toIso(pubData.updatedAt),
        }).then((res) => {
          if (!res.ok) return;
          const safeEmail = (privData.email || firebaseUser.email || '').trim().toLowerCase();
          if (!safeEmail) return;
          void mirrorRecordToSupabase('user_private_info', {
            uid,
            email: safeEmail,
            phone_country_code: privData.phoneCountryCode || null,
            phone_number: privData.phoneNumber || null,
            phone_hash: privData.phoneHash || null,
            phone_visibility: privData.phoneVisibility === 'contacts' ? 'contacts' : 'nobody',
            notification_settings: privData.notificationSettings || {},
            e2ee_status: privData.e2eeStatus || 'pending',
            updated_at: toIso(privData.updatedAt),
          });
        });
      } else {
        setPrivateInfo(null);
      }
    } catch (err) {
      if (activeUidRef.current !== uid) return;
      setProfileError(err instanceof Error ? err.message : 'Unable to load profile.');
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (firebaseUser) => {
      activeUidRef.current = firebaseUser?.uid ?? null;
      setUser(firebaseUser);
      if (!firebaseUser) {
        confirmedSessionIdRef.current = null;
        setProfile(null);
        setPrivateInfo(null);
        setNeedsProfileSetup(false);
        setProfileError(null);
        setIsAdmin(false);
        setAdminChecking(false);
        setAuthReady(true);
        return;
      }
      await Promise.all([loadProfileForUser(firebaseUser), checkAdminRole(firebaseUser)]);
      setAuthReady(true);
    });
    return unsub;
  }, [loadProfileForUser, checkAdminRole]);

  // Update lightweight online/lastSeen presence when signed in & verified
  useEffect(() => {
    if (!authReady || !user || !profile) return;
    const uid = user.uid;
    const setOnlineState = async (online: boolean) => {
      try {
        await updateDoc(doc(db, 'users', uid), {
          isOnline: online,
          lastSeenAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // Ignore transient offline errors during presence heartbeats
      }
    };
    void setOnlineState(true);
    const onVisibility = () => {
      void setOnlineState(document.visibilityState === 'visible');
    };
    const onBeforeUnload = () => {
      void setOnlineState(false);
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
      void setOnlineState(false);
    };
  }, [authReady, user, profile?.uid]);

  // Keep local session ID synchronized with server without forcibly logging out
  // already signed-in devices, tabs, or PWAs. Only explicit revocation of a
  // paired /webhaxchat Linked Device triggers remote sign-out.
  useEffect(() => {
    if (!authReady || !user || !profile) return;
    const uid = user.uid;

    let isWebLinked = false;
    let linkedDeviceId = '';
    try {
      isWebLinked = localStorage.getItem(WEB_LINKED_KEY) === '1';
      linkedDeviceId = localStorage.getItem(LINKED_DEVICE_ID_KEY) || '';
    } catch {
      isWebLinked = false;
    }

    if (isWebLinked) {
      if (!linkedDeviceId) return;
      const devRef = doc(db, 'users', uid, 'linkedDevices', linkedDeviceId);
      const unsub = onSnapshot(
        devRef,
        (snap) => {
          if (snap.metadata.fromCache || claimingSessionRef.current || Date.now() < claimGraceUntilRef.current) {
            return;
          }
          const data = snap.data() as { status?: string; ownerUid?: string } | undefined;
          if (data?.ownerUid && data.ownerUid !== uid) {
            clearLocalSessionKeys(false);
            return;
          }
          if (snap.exists() && data?.status === 'revoked') {
            clearLocalSessionKeys(false);
            try {
              sessionStorage.setItem('haxchat_logout_reason', 'revoked');
            } catch {
              // ignore storage errors
            }
            window.dispatchEvent(
              new CustomEvent('haxchat:force_logout', { detail: { reason: 'revoked' } }),
            );
            void signOut(auth);
          }
        },
        () => {
          // Ignore transient listener errors
        },
      );
      return unsub;
    }

    const privRef = doc(db, 'users', uid, 'private', 'info');
    const unsub = onSnapshot(
      privRef,
      (snap) => {
        if (
          !snap.exists() ||
          snap.metadata.fromCache ||
          snap.metadata.hasPendingWrites ||
          claimingSessionRef.current ||
          Date.now() < claimGraceUntilRef.current
        ) {
          return;
        }
        const data = snap.data() as UserPrivateInfo;
        if (data.activeSessionId) {
          confirmedSessionIdRef.current = data.activeSessionId;
          try {
            localStorage.setItem(SESSION_ID_KEY, data.activeSessionId);
          } catch {
            // ignore
          }
        }
        setPrivateInfo(data);
        setCached(`private:${uid}`, data);
      },
      () => {
        // Ignore transient errors — never log out on network blips
      },
    );
    return unsub;
  }, [authReady, user, profile?.uid, clearLocalSessionKeys]);

  // Deliver a one-time personalized Welcome message in Help & Support once a new user verifies email.
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !profile?.uid) return;
    void ensureWelcomeSupportMessage(user, {
      uid: profile.uid,
      username: profile.username,
      displayName: profile.displayName,
      photoURL: profile.photoURL,
    });
  }, [authReady, user, user?.emailVerified, profile?.uid, profile?.username, profile?.displayName, profile?.photoURL]);

  const checkUsernameAvailable = useCallback(async (username: string): Promise<boolean> => {
    const lower = normalizeUsername(username);
    if (validateUsername(lower)) return false;
    try {
      const snap = await getDoc(doc(db, 'usernames', lower));
      return !snap.exists();
    } catch {
      return false;
    }
  }, []);

  const createProfileDocuments = useCallback(
    async (firebaseUser: User, displayName: string, username: string) => {
      const cleanName = displayName.trim();
      const cleanUsername = username.trim().replace(/^@+/, '');
      const usernameLower = cleanUsername.toLowerCase();
      const uid = firebaseUser.uid;
      const photoURL = firebaseUser.photoURL || '';
      const email = firebaseUser.email || '';

      await runTransaction(db, async (tx) => {
        const unameRef = doc(db, 'usernames', usernameLower);
        const existingUname = await tx.get(unameRef);
        if (existingUname.exists()) {
          throw new Error('That username was just taken. Please pick another unique username.');
        }

        const userRef = doc(db, 'users', uid);
        const existingUser = await tx.get(userRef);
        if (existingUser.exists()) {
          throw new Error('A profile already exists for this account.');
        }

        const privRef = doc(db, 'users', uid, 'private', 'info');

        tx.set(unameRef, {
          uid,
          username: cleanUsername,
          displayName: cleanName,
          photoURL,
          bio: '',
          searchable: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        tx.set(userRef, {
          uid,
          username: cleanUsername,
          usernameLowercase: usernameLower,
          displayName: cleanName,
          photoURL,
          bio: '',
          accountStatus: 'active',
          onboardingCompleted: false,
          searchable: true,
          privacySettings: DEFAULT_PRIVACY_SETTINGS,
          isOnline: true,
          lastSeenAt: serverTimestamp(),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });

        const initialSessionId = generateSessionId();
        try {
          localStorage.setItem(SESSION_ID_KEY, initialSessionId);
        } catch {
          // ignore
        }

        tx.set(privRef, {
          uid,
          email,
          notificationSettings: DEFAULT_NOTIFICATION_SETTINGS,
          e2eeStatus: 'pending',
          activeSessionId: initialSessionId,
          activeSessionUpdatedAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      });

      await updateProfile(firebaseUser, { displayName: cleanName });
      await loadProfileForUser(firebaseUser);
      void sendWelcomeEmailOnce(firebaseUser, cleanName);
      void ensureWelcomeSupportMessage(firebaseUser, {
        uid,
        username: cleanUsername,
        displayName: cleanName,
        photoURL,
      });
    },
    [loadProfileForUser],
  );

  const registerWithEmail = useCallback(
    async ({ displayName, username, email, password, consents }: RegisterParams) => {
      const nameErr = validateDisplayName(displayName);
      if (nameErr) throw new Error(nameErr);
      const userErr = validateUsername(username);
      if (userErr) throw new Error(userErr);

      const available = await checkUsernameAvailable(username);
      if (!available) {
        throw new Error('That username is already taken. Please choose another.');
      }

      const isDbTimeoutError = (err: unknown): boolean => {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code: unknown }).code)
            : '';
        const msg = err instanceof Error ? err.message : '';
        return (
          code === 'auth/timeout' ||
          (code === 'auth/internal-error' && /db_timeout|timeout/i.test(msg)) ||
          /db_timeout/i.test(msg)
        );
      };

      let cred;
      try {
        cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      } catch (err) {
        if (isDbTimeoutError(err)) {
          try {
            await setPersistence(auth, browserLocalPersistence).catch(() =>
              setPersistence(auth, browserSessionPersistence),
            );
            cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
          } catch (retryErr) {
            throw new Error(mapAuthError(retryErr));
          }
        } else {
          throw new Error(mapAuthError(err));
        }
      }

      try {
        await createProfileDocuments(cred.user, displayName, username);
        if (consents) {
          await recordRegistrationConsents({
            uid: cred.user.uid,
            selections: consents,
            method: 'registration_form',
          });
        }
        try {
          await sendEmailVerification(cred.user);
        } catch {
          // Keep the created account so the user can resend the verification link/OTP from /verify-otp
        }
      } catch (err) {
        // Attempt rollback of orphan Auth account if profile creation fails
        try {
          await deleteUser(cred.user);
        } catch {
          // If rollback fails, user remains signed in to complete setup
        }
        throw new Error(mapAuthError(err));
      }
    },
    [checkUsernameAvailable, createProfileDocuments],
  );

  const loginWithEmail = useCallback(
    async (email: string, password: string, options?: { asLinkedDevice?: boolean }) => {
      const trimmedEmail = email.trim();
      const attemptSignIn = async () => signInWithEmailAndPassword(auth, trimmedEmail, password);
      const isDbTimeoutError = (err: unknown): boolean => {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code: unknown }).code)
            : '';
        const msg = err instanceof Error ? err.message : '';
        return (
          code === 'auth/timeout' ||
          (code === 'auth/internal-error' && /db_timeout|timeout/i.test(msg)) ||
          /db_timeout/i.test(msg)
        );
      };

      const isDirectLogin = !options?.asLinkedDevice;
      if (isDirectLogin) {
        clearLocalSessionKeys(true);
        confirmedSessionIdRef.current = null;
        claimingSessionRef.current = true;
        claimGraceUntilRef.current = Date.now() + 8000;
      }

      try {
        let cred;
        try {
          cred = await attemptSignIn();
        } catch (firstErr) {
          if (!isDbTimeoutError(firstErr)) throw firstErr;
          // Retry with persistent storage first so reloads never log the user out
          try {
            await setPersistence(auth, browserLocalPersistence);
          } catch {
            await setPersistence(auth, browserSessionPersistence).catch(() => {});
          }
          cred = await attemptSignIn();
        }
        await claimPrimarySession(cred.user.uid, Boolean(options?.asLinkedDevice));
      } catch (err) {
        if (isDirectLogin) {
          claimingSessionRef.current = false;
        }
        throw new Error(mapAuthError(err));
      }
    },
    [claimPrimarySession, clearLocalSessionKeys],
  );

  const loginWithGoogle = useCallback(
    async (options?: { asLinkedDevice?: boolean }): Promise<{ needsSetup: boolean }> => {
      const isDirectLogin = !options?.asLinkedDevice;
      if (isDirectLogin) {
        clearLocalSessionKeys(true);
        confirmedSessionIdRef.current = null;
        claimingSessionRef.current = true;
        claimGraceUntilRef.current = Date.now() + 8000;
      }

      let cred;
      try {
        cred = await signInWithPopup(auth, googleProvider);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (/db_timeout/i.test(msg)) {
          try {
            await setPersistence(auth, browserLocalPersistence).catch(() =>
              setPersistence(auth, browserSessionPersistence),
            );
            cred = await signInWithPopup(auth, googleProvider);
          } catch (retryErr) {
            if (isDirectLogin) claimingSessionRef.current = false;
            throw new Error(mapAuthError(retryErr));
          }
        } else {
          if (isDirectLogin) claimingSessionRef.current = false;
          throw new Error(mapAuthError(err));
        }
      }
      const pubSnap = await getDoc(doc(db, 'users', cred.user.uid));
      if (!pubSnap.exists()) {
        if (isDirectLogin) claimingSessionRef.current = false;
        setNeedsProfileSetup(true);
        return { needsSetup: true };
      }
      await claimPrimarySession(cred.user.uid, Boolean(options?.asLinkedDevice));
      await loadProfileForUser(cred.user);
      return { needsSetup: false };
    },
    [loadProfileForUser, claimPrimarySession, clearLocalSessionKeys],
  );

  const completeGoogleProfile = useCallback(
    async (
      displayName: string,
      username: string,
      consents?: Record<ConsentPurposeId, boolean>,
    ) => {
      const current = auth.currentUser;
      if (!current) throw new Error('Please sign in first.');
      const nameErr = validateDisplayName(displayName);
      if (nameErr) throw new Error(nameErr);
      const userErr = validateUsername(username);
      if (userErr) throw new Error(userErr);

      const available = await checkUsernameAvailable(username);
      if (!available) throw new Error('That username is already taken.');
      await createProfileDocuments(current, displayName, username);
      if (consents) {
        await recordRegistrationConsents({
          uid: current.uid,
          selections: consents,
          method: 'google_setup',
        });
      }
    },
    [checkUsernameAvailable, createProfileDocuments],
  );

  const resendVerificationEmail = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) throw new Error('No signed-in account found.');
    try {
      await sendEmailVerification(current);
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }, []);

  const refreshUser = useCallback(async (): Promise<boolean> => {
    const current = auth.currentUser;
    if (!current) return false;
    await reload(current);
    // Refresh ID token so Firestore rules see updated email_verified claim
    await current.getIdToken(true);
    setUser(auth.currentUser);
    if (auth.currentUser) {
      await Promise.all([loadProfileForUser(auth.currentUser), checkAdminRole(auth.currentUser)]);
    }
    return Boolean(auth.currentUser?.emailVerified);
  }, [loadProfileForUser, checkAdminRole]);

  const sendResetEmail = useCallback(async (email: string) => {
    try {
      await sendPasswordResetEmail(auth, email.trim());
    } catch (err) {
      const code =
        typeof err === 'object' && err !== null && 'code' in err
          ? String((err as { code: unknown }).code)
          : '';
      // Avoid disclosing whether an email address belongs to an existing account
      if (code === 'auth/user-not-found') return;
      throw new Error(mapAuthError(err));
    }
  }, []);

  const logout = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (uid) {
      removeCached(`profile:${uid}`);
      removeCached(`private:${uid}`);
      try {
        await updateDoc(doc(db, 'users', uid), {
          isOnline: false,
          lastSeenAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } catch {
        // ignore
      }
    }
    clearLocalSessionKeys(true);
    try {
      sessionStorage.removeItem('haxchat_logout_reason');
    } catch {
      // ignore storage errors
    }
    confirmedSessionIdRef.current = null;
    claimingSessionRef.current = false;
    await signOut(auth);
    setProfile(null);
    setPrivateInfo(null);
    setNeedsProfileSetup(false);
    setIsAdmin(false);
  }, [clearLocalSessionKeys]);

  const updateProfileData = useCallback(
    async (data: {
      displayName?: string;
      bio?: string;
      photoURL?: string;
      privacySettings?: PrivacySettings;
      onboardingCompleted?: boolean;
      searchable?: boolean;
    }) => {
      const current = auth.currentUser;
      if (!current || !profile) throw new Error('Not signed in.');
      const path = `users/${current.uid}`;
      const batch = writeBatch(db);
      const userUpdate: Record<string, unknown> = { updatedAt: serverTimestamp() };
      const unameUpdate: Record<string, unknown> = { updatedAt: serverTimestamp() };

      if (data.displayName !== undefined) {
        const err = validateDisplayName(data.displayName);
        if (err) throw new Error(err);
        userUpdate.displayName = data.displayName.trim();
        unameUpdate.displayName = data.displayName.trim();
      }
      if (data.bio !== undefined) {
        const bioTrimmed = data.bio.trim().slice(0, 240);
        userUpdate.bio = bioTrimmed;
        unameUpdate.bio = bioTrimmed;
      }
      if (data.photoURL !== undefined) {
        const trimmed = data.photoURL.trim();
        const isAllowedPhoto =
          trimmed === '' ||
          /^https?:\/\//i.test(trimmed) ||
          /^data:image\/(jpeg|png|webp|gif);base64,/i.test(trimmed);
        if (!isAllowedPhoto || trimmed.length > 120000) {
          throw new Error('Please upload a smaller valid image photo.');
        }
        userUpdate.photoURL = trimmed;
        unameUpdate.photoURL = trimmed;
      }
      if (data.privacySettings !== undefined) {
        userUpdate.privacySettings = data.privacySettings;
      }
      if (typeof data.onboardingCompleted === 'boolean') {
        userUpdate.onboardingCompleted = data.onboardingCompleted;
      }
      if (typeof data.searchable === 'boolean') {
        userUpdate.searchable = data.searchable;
        unameUpdate.searchable = data.searchable;
      }

      batch.update(doc(db, 'users', current.uid), userUpdate);
      if (Object.keys(unameUpdate).length > 1) {
        batch.update(doc(db, 'usernames', profile.usernameLowercase), unameUpdate);
      }
      try {
        await batch.commit();
        if (data.displayName !== undefined) {
          await updateProfile(current, { displayName: data.displayName.trim() });
        }
        await loadProfileForUser(current);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [profile, loadProfileForUser],
  );

  const updateNotifications = useCallback(async (settings: NotificationSettings) => {
    const current = auth.currentUser;
    if (!current) throw new Error('Not signed in.');
    const path = `users/${current.uid}/private/info`;
    try {
      await updateDoc(doc(db, 'users', current.uid, 'private', 'info'), {
        notificationSettings: settings,
        updatedAt: serverTimestamp(),
      });
      await loadProfileForUser(current);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }, [loadProfileForUser]);

  const updatePhoneInfo = useCallback(
    async (params: {
      countryCode: string;
      phoneNumber: string;
      phoneVisibility: 'nobody' | 'contacts';
      indexForDiscovery?: boolean;
    }) => {
      const current = auth.currentUser;
      if (!current || !profile) throw new Error('Not signed in.');
      const digits = params.phoneNumber.replace(/\D/g, '');
      const path = `users/${current.uid}/private/info`;
      try {
        const nextHash = await syncPhoneIndex({
          uid: current.uid,
          username: profile.username,
          displayName: profile.displayName,
          photoURL: profile.photoURL,
          countryCode: params.countryCode,
          localDigits: digits,
          previousHash: privateInfo?.phoneHash,
          enabled: Boolean(params.indexForDiscovery && digits),
        });
        await updateDoc(doc(db, 'users', current.uid, 'private', 'info'), {
          phoneCountryCode: params.countryCode,
          phoneNumber: digits,
          phoneHash: nextHash || '',
          phoneVisibility: params.phoneVisibility,
          updatedAt: serverTimestamp(),
        });
        await loadProfileForUser(current);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [profile, privateInfo?.phoneHash, loadProfileForUser],
  );

  const removePhoneInfo = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) throw new Error('Not signed in.');
    const path = `users/${current.uid}/private/info`;
    try {
      await removePhoneIndex(privateInfo?.phoneHash);
      await updateDoc(doc(db, 'users', current.uid, 'private', 'info'), {
        phoneCountryCode: '',
        phoneNumber: '',
        phoneHash: '',
        phoneVisibility: 'nobody',
        updatedAt: serverTimestamp(),
      });
      await loadProfileForUser(current);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }, [privateInfo?.phoneHash, loadProfileForUser]);

  const changeUsername = useCallback(
    async (newUsername: string) => {
      const current = auth.currentUser;
      if (!current || !profile) throw new Error('Not signed in.');
      const err = validateUsername(newUsername);
      if (err) throw new Error(err);
      const cleanUsername = newUsername.trim().replace(/^@+/, '');
      const newLower = cleanUsername.toLowerCase();
      if (newLower === profile.usernameLowercase) return;

      await runTransaction(db, async (tx) => {
        const newRef = doc(db, 'usernames', newLower);
        const existingNew = await tx.get(newRef);
        if (existingNew.exists()) {
          throw new Error('That username is already taken.');
        }
        const oldRef = doc(db, 'usernames', profile.usernameLowercase);
        tx.set(newRef, {
          uid: current.uid,
          username: cleanUsername,
          displayName: profile.displayName,
          photoURL: profile.photoURL || '',
          bio: profile.bio || '',
          searchable: true,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        tx.delete(oldRef);
        tx.update(doc(db, 'users', current.uid), {
          username: cleanUsername,
          usernameLowercase: newLower,
          updatedAt: serverTimestamp(),
        });
      });
      await loadProfileForUser(current);
    },
    [profile, loadProfileForUser],
  );

  const changePassword = useCallback(async (currentPassword: string, newPassword: string) => {
    const current = auth.currentUser;
    if (!current || !current.email) throw new Error('Not signed in with email/password.');
    try {
      const cred = EmailAuthProvider.credential(current.email, currentPassword);
      await reauthenticateWithCredential(current, cred);
      await updatePassword(current, newPassword);
    } catch (err) {
      throw new Error(mapAuthError(err));
    }
  }, []);

  const requestAccountDeletion = useCallback(
    async (currentPassword?: string) => {
      const current = auth.currentUser;
      if (!current) throw new Error('Not signed in.');
      const usesGoogle = current.providerData.some((p) => p.providerId === 'google.com');

      try {
        if (usesGoogle && !currentPassword) {
          await reauthenticateWithPopup(current, googleProvider);
        } else if (current.email && currentPassword) {
          const cred = EmailAuthProvider.credential(current.email, currentPassword);
          await reauthenticateWithCredential(current, cred);
        }
      } catch (err) {
        throw new Error(mapAuthError(err));
      }

      const scheduledFor = Timestamp.fromMillis(Date.now() + 24 * 60 * 60 * 1000);
      await updateDoc(doc(db, 'users', current.uid), {
        deletionStatus: 'pending',
        deletionRequestedAt: serverTimestamp(),
        deletionScheduledFor: scheduledFor,
        updatedAt: serverTimestamp(),
      });
      await loadProfileForUser(current);
    },
    [loadProfileForUser],
  );

  const withdrawAccountDeletion = useCallback(async () => {
    const current = auth.currentUser;
    if (!current) throw new Error('Not signed in.');
    await updateDoc(doc(db, 'users', current.uid), {
      deletionStatus: null,
      deletionRequestedAt: null,
      deletionScheduledFor: null,
      updatedAt: serverTimestamp(),
    });
    await loadProfileForUser(current);
  }, [loadProfileForUser]);

  const deleteAccount = useCallback(
    async (currentPassword?: string, options?: { skipReauth?: boolean }) => {
      const current = auth.currentUser;
      if (!current) throw new Error('Not signed in.');
      const usesGoogle = current.providerData.some((p) => p.providerId === 'google.com');

      if (!options?.skipReauth) {
        try {
          if (usesGoogle && !currentPassword) {
            await reauthenticateWithPopup(current, googleProvider);
          } else if (current.email && currentPassword) {
            const cred = EmailAuthProvider.credential(current.email, currentPassword);
            await reauthenticateWithCredential(current, cred);
          }
        } catch (err) {
          throw new Error(mapAuthError(err));
        }
      }

      const uid = current.uid;
      const usernameLower = profile?.usernameLowercase;

      try {
        if (privateInfo?.phoneHash) {
          await removePhoneIndex(privateInfo.phoneHash);
        }
        if (usernameLower) {
          await deleteDoc(doc(db, 'usernames', usernameLower));
        }
        await deleteDoc(doc(db, 'users', uid, 'private', 'info'));
        await deleteDoc(doc(db, 'users', uid));
      } catch {
        // Proceed with auth deletion even if optional subdocs were absent
      }

      try {
        await deleteUser(current);
      } catch (err) {
        throw new Error(mapAuthError(err));
      }

      removeCached(`profile:${uid}`);
      removeCached(`private:${uid}`);
      setUser(null);
      setProfile(null);
      setPrivateInfo(null);
      setNeedsProfileSetup(false);
    },
    [profile, privateInfo?.phoneHash],
  );

  const reloadProfile = useCallback(async () => {
    if (auth.currentUser) {
      await loadProfileForUser(auth.currentUser);
    }
  }, [loadProfileForUser]);

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        privateInfo,
        authReady,
        needsProfileSetup,
        profileError,
        isAdmin,
        adminChecking,
        logAdminAudit,
        checkUsernameAvailable,
        registerWithEmail,
        loginWithEmail,
        loginWithGoogle,
        completeGoogleProfile,
        resendVerificationEmail,
        refreshUser,
        sendResetEmail,
        logout,
        updateProfileData,
        updatePhoneInfo,
        removePhoneInfo,
        updateNotifications,
        changeUsername,
        changePassword,
        requestAccountDeletion,
        withdrawAccountDeletion,
        deleteAccount,
        reloadProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
