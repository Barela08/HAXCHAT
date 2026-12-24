import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  generateSaltHex,
  getDefaultLockConfig,
  getLockEventName,
  getLockoutRemainingSeconds,
  hashPasscode,
  hasPasscodeConfigured,
  isLockoutActive,
  MAX_LOCK_ATTEMPTS,
  readLockConfig,
  registerFailedAttempt,
  registerSuccessfulAttempt,
  writeLockConfig,
  type AutoLockTimeout,
  type LockMode,
  type StoredLockConfig,
} from '../lib/appLock';
import { useAuth } from './AuthContext';

export interface SetupModalOptions {
  purpose: 'app_lock' | 'chat_lock' | 'change';
  chatIdToLock?: string;
  chatName?: string;
  onSuccess?: () => void;
}

export interface VerifyModalOptions {
  title: string;
  subtitle?: string;
  confirmLabel?: string;
  onSuccess: () => void;
  onCancel?: () => void;
}

type ActiveModal =
  | { type: 'setup'; options: SetupModalOptions }
  | { type: 'verify'; options: VerifyModalOptions }
  | null;

interface VerifyResult {
  ok: boolean;
  error?: string;
  lockoutSeconds?: number;
}

interface AppLockContextValue {
  config: StoredLockConfig;
  hasPasscode: boolean;
  appLockEnabled: boolean;
  isAppLocked: boolean;
  lockedChatIds: string[];
  vaultUnlocked: boolean;
  isChatLocked: (conversationId: string) => boolean;
  isChatUnlockedInSession: (conversationId: string) => boolean;
  lockAppNow: () => void;
  lockVaultNow: () => void;
  markAppUnlocked: () => void;
  markVaultUnlocked: () => void;
  markChatUnlocked: (conversationId: string) => void;
  verifyAttempt: (input: string) => Promise<VerifyResult>;
  savePasscode: (
    mode: LockMode,
    passcode: string,
    opts?: { enableAppLock?: boolean; lockChatId?: string },
  ) => Promise<void>;
  setAppLockEnabled: (enabled: boolean) => void;
  setAutoLockTimeout: (timeout: AutoLockTimeout) => void;
  addLockedChat: (conversationId: string) => void;
  removeLockedChat: (conversationId: string) => void;
  disableAllLocks: () => void;
  activeModal: ActiveModal;
  openSetupModal: (options: SetupModalOptions) => void;
  openVerifyModal: (options: VerifyModalOptions) => void;
  closeModal: (cancelled?: boolean) => void;
  forgotResetAndSignOut: () => Promise<void>;
}

const AppLockContext = createContext<AppLockContextValue | null>(null);

export function AppLockProvider({ children }: { children: ReactNode }) {
  const { user, logout } = useAuth();
  const uid = user?.uid || '';

  const [config, setConfig] = useState<StoredLockConfig>(() =>
    uid ? readLockConfig(uid) : getDefaultLockConfig(),
  );
  const [isAppLocked, setIsAppLocked] = useState<boolean>(() => {
    if (!uid) return false;
    const cfg = readLockConfig(uid);
    return cfg.appLockEnabled && hasPasscodeConfigured(cfg);
  });
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [unlockedChats, setUnlockedChats] = useState<string[]>([]);
  const [activeModal, setActiveModal] = useState<ActiveModal>(null);

  const hiddenAtRef = useRef<number | null>(null);
  const lastActivityRef = useRef<number>(Date.now());
  const prevUidRef = useRef<string>(uid);

  // Sync config when authenticated user changes
  useEffect(() => {
    if (prevUidRef.current === uid) return;
    prevUidRef.current = uid;
    if (!uid) {
      setConfig(getDefaultLockConfig());
      setIsAppLocked(false);
      setVaultUnlocked(false);
      setUnlockedChats([]);
      setActiveModal(null);
      return;
    }
    const next = readLockConfig(uid);
    setConfig(next);
    setIsAppLocked(next.appLockEnabled && hasPasscodeConfigured(next));
    setVaultUnlocked(false);
    setUnlockedChats([]);
  }, [uid]);

  // Keep synced across browser tabs
  useEffect(() => {
    if (!uid) return;
    const eventName = getLockEventName();
    const sync = () => {
      const next = readLockConfig(uid);
      setConfig(next);
      if (!next.appLockEnabled || !hasPasscodeConfigured(next)) {
        setIsAppLocked(false);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === `haxchat_lock_v1:${uid}`) sync();
    };
    window.addEventListener(eventName, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(eventName, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, [uid]);

  const persist = useCallback(
    (next: StoredLockConfig) => {
      setConfig(next);
      if (uid) writeLockConfig(uid, next);
    },
    [uid],
  );

  const lockAppNow = useCallback(() => {
    if (!hasPasscodeConfigured(config)) return;
    setIsAppLocked(true);
    setVaultUnlocked(false);
    setUnlockedChats([]);
    setActiveModal(null);
  }, [config]);

  const lockVaultNow = useCallback(() => {
    setVaultUnlocked(false);
    setUnlockedChats([]);
  }, []);

  // Auto-lock on backgrounding / returning or inactivity
  useEffect(() => {
    if (!uid || !hasPasscodeConfigured(config)) return;
    const timeoutSetting = config.autoLockTimeout;
    if (timeoutSetting === 'manual') return;

    const timeoutMs = timeoutSetting === 'immediate' ? 0 : Number(timeoutSetting) * 1000;

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now();
        if (timeoutSetting === 'immediate') {
          if (config.appLockEnabled) setIsAppLocked(true);
          setVaultUnlocked(false);
          setUnlockedChats([]);
        }
      } else if (document.visibilityState === 'visible') {
        const hiddenAt = hiddenAtRef.current;
        hiddenAtRef.current = null;
        if (hiddenAt !== null && Date.now() - hiddenAt >= timeoutMs) {
          if (config.appLockEnabled) setIsAppLocked(true);
          setVaultUnlocked(false);
          setUnlockedChats([]);
        }
      }
    };

    const bumpActivity = () => {
      lastActivityRef.current = Date.now();
    };

    const events = ['pointerdown', 'keydown', 'touchstart'] as const;
    events.forEach((ev) => window.addEventListener(ev, bumpActivity, { passive: true }));
    document.addEventListener('visibilitychange', onVisibilityChange);

    let intervalId: number | undefined;
    if (timeoutMs > 0) {
      intervalId = window.setInterval(() => {
        if (Date.now() - lastActivityRef.current >= timeoutMs) {
          if (config.appLockEnabled && !isAppLocked) {
            setIsAppLocked(true);
          }
          if (vaultUnlocked || unlockedChats.length > 0) {
            setVaultUnlocked(false);
            setUnlockedChats([]);
          }
        }
      }, 15_000);
    }

    return () => {
      events.forEach((ev) => window.removeEventListener(ev, bumpActivity));
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (intervalId !== undefined) window.clearInterval(intervalId);
    };
  }, [uid, config, isAppLocked, vaultUnlocked, unlockedChats.length]);

  const verifyAttempt = useCallback(
    async (input: string): Promise<VerifyResult> => {
      const latest = uid ? readLockConfig(uid) : config;
      if (isLockoutActive(latest)) {
        const secs = getLockoutRemainingSeconds(latest);
        return {
          ok: false,
          lockoutSeconds: secs,
          error: `Too many wrong attempts. Try again in ${secs}s.`,
        };
      }
      if (!hasPasscodeConfigured(latest)) {
        return { ok: false, error: 'No passcode is set yet.' };
      }
      try {
        const match = await verifyPasscodeSafe(latest, input);
        if (match) {
          const updated = registerSuccessfulAttempt(latest);
          persist(updated);
          return { ok: true };
        }
        const updated = registerFailedAttempt(latest);
        persist(updated);
        if (isLockoutActive(updated)) {
          const secs = getLockoutRemainingSeconds(updated);
          return {
            ok: false,
            lockoutSeconds: secs,
            error: `Too many wrong attempts. Try again in ${secs}s.`,
          };
        }
        const remaining = Math.max(0, MAX_LOCK_ATTEMPTS - updated.failedAttempts);
        return {
          ok: false,
          error: `Wrong ${latest.mode === 'pin' ? 'PIN' : 'password'}. ${remaining} ${remaining === 1 ? 'try' : 'tries'} left.`,
        };
      } catch {
        return { ok: false, error: 'Could not verify passcode in this browser.' };
      }
    },
    [uid, config, persist],
  );

  const savePasscode = useCallback(
    async (
      mode: LockMode,
      passcode: string,
      opts?: { enableAppLock?: boolean; lockChatId?: string },
    ) => {
      if (!uid) throw new Error('Please sign in first.');
      const saltHex = generateSaltHex(16);
      const hashHex = await hashPasscode(passcode, saltHex);
      const base = readLockConfig(uid);
      const nextLockedChats = opts?.lockChatId
        ? Array.from(new Set([...base.lockedChatIds, opts.lockChatId]))
        : base.lockedChatIds;
      const next: StoredLockConfig = {
        ...base,
        version: 1,
        mode,
        saltHex,
        hashHex,
        appLockEnabled: opts?.enableAppLock ?? base.appLockEnabled,
        lockedChatIds: nextLockedChats,
        failedAttempts: 0,
        lockedUntilMs: 0,
        updatedAtMs: Date.now(),
      };
      persist(next);
      lastActivityRef.current = Date.now();
      setIsAppLocked(false);
    },
    [uid, persist],
  );

  const setAppLockEnabled = useCallback(
    (enabled: boolean) => {
      const latest = uid ? readLockConfig(uid) : config;
      const next: StoredLockConfig = {
        ...latest,
        appLockEnabled: enabled && hasPasscodeConfigured(latest),
        updatedAtMs: Date.now(),
      };
      persist(next);
      if (!next.appLockEnabled) setIsAppLocked(false);
    },
    [uid, config, persist],
  );

  const setAutoLockTimeout = useCallback(
    (timeout: AutoLockTimeout) => {
      const latest = uid ? readLockConfig(uid) : config;
      persist({ ...latest, autoLockTimeout: timeout, updatedAtMs: Date.now() });
    },
    [uid, config, persist],
  );

  const addLockedChat = useCallback(
    (conversationId: string) => {
      if (!conversationId) return;
      const latest = uid ? readLockConfig(uid) : config;
      if (latest.lockedChatIds.includes(conversationId)) return;
      persist({
        ...latest,
        lockedChatIds: [...latest.lockedChatIds, conversationId],
        updatedAtMs: Date.now(),
      });
      setUnlockedChats((prev) => prev.filter((id) => id !== conversationId));
    },
    [uid, config, persist],
  );

  const removeLockedChat = useCallback(
    (conversationId: string) => {
      if (!conversationId) return;
      const latest = uid ? readLockConfig(uid) : config;
      if (!latest.lockedChatIds.includes(conversationId)) return;
      persist({
        ...latest,
        lockedChatIds: latest.lockedChatIds.filter((id) => id !== conversationId),
        updatedAtMs: Date.now(),
      });
      setUnlockedChats((prev) => prev.filter((id) => id !== conversationId));
    },
    [uid, config, persist],
  );

  const disableAllLocks = useCallback(() => {
    persist(getDefaultLockConfig());
    setIsAppLocked(false);
    setVaultUnlocked(false);
    setUnlockedChats([]);
  }, [persist]);

  const markAppUnlocked = useCallback(() => {
    lastActivityRef.current = Date.now();
    setIsAppLocked(false);
  }, []);

  const markVaultUnlocked = useCallback(() => {
    lastActivityRef.current = Date.now();
    setVaultUnlocked(true);
  }, []);

  const markChatUnlocked = useCallback((conversationId: string) => {
    lastActivityRef.current = Date.now();
    setUnlockedChats((prev) => (prev.includes(conversationId) ? prev : [...prev, conversationId]));
  }, []);

  const isChatLocked = useCallback(
    (conversationId: string) => config.lockedChatIds.includes(conversationId),
    [config.lockedChatIds],
  );

  const isChatUnlockedInSession = useCallback(
    (conversationId: string) =>
      vaultUnlocked || unlockedChats.includes(conversationId) || !config.lockedChatIds.includes(conversationId),
    [vaultUnlocked, unlockedChats, config.lockedChatIds],
  );

  const openSetupModal = useCallback((options: SetupModalOptions) => {
    setActiveModal({ type: 'setup', options });
  }, []);

  const openVerifyModal = useCallback((options: VerifyModalOptions) => {
    setActiveModal({ type: 'verify', options });
  }, []);

  const closeModal = useCallback(
    (cancelled = false) => {
      setActiveModal((cur) => {
        if (cancelled && cur?.type === 'verify') {
          cur.options.onCancel?.();
        }
        return null;
      });
    },
    [],
  );

  const forgotResetAndSignOut = useCallback(async () => {
    if (uid) {
      persist(getDefaultLockConfig());
    }
    setIsAppLocked(false);
    setVaultUnlocked(false);
    setUnlockedChats([]);
    setActiveModal(null);
    await logout();
  }, [uid, persist, logout]);

  const value = useMemo<AppLockContextValue>(
    () => ({
      config,
      hasPasscode: hasPasscodeConfigured(config),
      appLockEnabled: config.appLockEnabled && hasPasscodeConfigured(config),
      isAppLocked: isAppLocked && config.appLockEnabled && hasPasscodeConfigured(config),
      lockedChatIds: config.lockedChatIds,
      vaultUnlocked,
      isChatLocked,
      isChatUnlockedInSession,
      lockAppNow,
      lockVaultNow,
      markAppUnlocked,
      markVaultUnlocked,
      markChatUnlocked,
      verifyAttempt,
      savePasscode,
      setAppLockEnabled,
      setAutoLockTimeout,
      addLockedChat,
      removeLockedChat,
      disableAllLocks,
      activeModal,
      openSetupModal,
      openVerifyModal,
      closeModal,
      forgotResetAndSignOut,
    }),
    [
      config,
      isAppLocked,
      vaultUnlocked,
      isChatLocked,
      isChatUnlockedInSession,
      lockAppNow,
      lockVaultNow,
      markAppUnlocked,
      markVaultUnlocked,
      markChatUnlocked,
      verifyAttempt,
      savePasscode,
      setAppLockEnabled,
      setAutoLockTimeout,
      addLockedChat,
      removeLockedChat,
      disableAllLocks,
      activeModal,
      openSetupModal,
      openVerifyModal,
      closeModal,
      forgotResetAndSignOut,
    ],
  );

  return <AppLockContext.Provider value={value}>{children}</AppLockContext.Provider>;
}

async function verifyPasscodeSafe(config: StoredLockConfig, input: string): Promise<boolean> {
  const { verifyPasscodeAgainstConfig } = await import('../lib/appLock');
  return verifyPasscodeAgainstConfig(config, input);
}

export function useAppLock(): AppLockContextValue {
  const ctx = useContext(AppLockContext);
  if (!ctx) throw new Error('useAppLock must be used inside AppLockProvider');
  return ctx;
}
