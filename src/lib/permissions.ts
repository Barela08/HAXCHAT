// Central contextual browser permission manager for HAXCHAT by HackifyPro

export type AppPermissionName = 'notifications' | 'camera' | 'microphone' | 'contacts';

export type AppPermissionState =
  | 'not_requested'
  | 'granted'
  | 'denied'
  | 'unsupported'
  | 'restricted';

export interface PermissionMeta {
  name: AppPermissionName;
  label: string;
  purpose: string;
  whenRequested: string;
}

export const PERMISSION_CATALOG: readonly PermissionMeta[] = [
  {
    name: 'notifications',
    label: 'Mobile & System Notifications',
    purpose: 'Receive popup notifications on your phone/device for new messages and incoming calls — even when you switch apps.',
    whenRequested: 'Requested when you finish signing in, or anytime in Settings.',
  },
  {
    name: 'microphone',
    label: 'Audio / Microphone',
    purpose: 'Used for voice calls, video calls, and voice notes.',
    whenRequested: 'Requested when you start a call or record audio, or in Settings.',
  },
  {
    name: 'camera',
    label: 'Video / Camera',
    purpose: 'Used for video calls, Go Live, and scanning HAXCHAT QR codes.',
    whenRequested: 'Requested when you start a video call, go live, or scan a QR.',
  },
  {
    name: 'contacts',
    label: 'Contacts',
    purpose: 'Sync your saved mobile contacts in one step so friends already on HAXCHAT appear automatically in New Chat.',
    whenRequested: 'Requested when you tap Sync Contacts or after sign-in (full automatic read on mobile app; Select All once on Android Chrome).',
  },
] as const;

const PERMS_PROMPT_KEY_PREFIX = 'haxchat_permissions_prompted_v2:';
const PERMS_SESSION_DISMISS_PREFIX = 'haxchat_permissions_session_dismissed_v1:';
const CONTACTS_ACK_KEY_PREFIX = 'haxchat_contacts_perm_ack_v1:';

export function hasPermissionsSetupCompleted(uid: string): boolean {
  if (!uid || typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(`${PERMS_PROMPT_KEY_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function markPermissionsSetupCompleted(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${PERMS_PROMPT_KEY_PREFIX}${uid}`, '1');
  } catch {
    // ignore storage errors
  }
}

export function hasPermissionsPromptDismissedThisSession(uid: string): boolean {
  if (!uid || typeof window === 'undefined') return true;
  try {
    return sessionStorage.getItem(`${PERMS_SESSION_DISMISS_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

export function markPermissionsPromptDismissedThisSession(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    sessionStorage.setItem(`${PERMS_SESSION_DISMISS_PREFIX}${uid}`, '1');
  } catch {
    // ignore storage errors
  }
}

export function hasContactsAck(uid: string): boolean {
  if (!uid || typeof window === 'undefined') return false;
  try {
    return localStorage.getItem(`${CONTACTS_ACK_KEY_PREFIX}${uid}`) === '1';
  } catch {
    return false;
  }
}

function setContactsAck(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    localStorage.setItem(`${CONTACTS_ACK_KEY_PREFIX}${uid}`, '1');
  } catch {
    // ignore
  }
}

export function clearContactsAck(uid: string): void {
  if (!uid || typeof window === 'undefined') return;
  try {
    localStorage.removeItem(`${CONTACTS_ACK_KEY_PREFIX}${uid}`);
  } catch {
    // ignore
  }
}

export async function queryPermissionState(name: AppPermissionName): Promise<AppPermissionState> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'unsupported';
  }

  if (name === 'contacts') {
    const win = window as Window & {
      Capacitor?: { Plugins?: { Contacts?: { checkPermissions?: () => Promise<{ contacts?: string }> } } };
    };
    const nativeContacts = win.Capacitor?.Plugins?.Contacts;
    if (nativeContacts && typeof nativeContacts.checkPermissions === 'function') {
      try {
        const res = await nativeContacts.checkPermissions();
        if (res?.contacts === 'granted') return 'granted';
        if (res?.contacts === 'denied') return 'denied';
        return 'not_requested';
      } catch {
        // fall through to web API
      }
    }
    const supported = 'contacts' in navigator && 'ContactsManager' in window;
    return supported ? 'not_requested' : 'unsupported';
  }

  if (name === 'notifications') {
    if (typeof Notification === 'undefined') return 'unsupported';
    if (Notification.permission === 'granted') return 'granted';
    if (Notification.permission === 'denied') return 'denied';
    return 'not_requested';
  }

  if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return 'unsupported';
  }

  if (navigator.permissions && typeof navigator.permissions.query === 'function') {
    try {
      // TypeScript DOM PermissionName union varies across browsers
      const result = await navigator.permissions.query({
        name: name as PermissionName,
      });
      if (result.state === 'granted') return 'granted';
      if (result.state === 'denied') return 'denied';
      return 'not_requested';
    } catch {
      return 'not_requested';
    }
  }

  return 'not_requested';
}

export async function queryAllPermissions(uid?: string): Promise<Record<AppPermissionName, AppPermissionState>> {
  const [notifications, camera, microphone, contacts] = await Promise.all([
    queryPermissionState('notifications'),
    queryPermissionState('camera'),
    queryPermissionState('microphone'),
    queryPermissionState('contacts'),
  ]);
  const resolvedContacts: AppPermissionState =
    contacts === 'not_requested' && uid && hasContactsAck(uid) ? 'granted' : contacts;
  return { notifications, camera, microphone, contacts: resolvedContacts };
}

export async function requestSinglePermission(
  name: AppPermissionName,
  uid?: string,
): Promise<AppPermissionState> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'unsupported';
  }

  if (name === 'notifications') {
    if (typeof Notification === 'undefined') return 'unsupported';
    try {
      const result = await Notification.requestPermission();
      return result === 'granted' ? 'granted' : result === 'denied' ? 'denied' : 'not_requested';
    } catch {
      return queryPermissionState('notifications');
    }
  }

  if (name === 'microphone' || name === 'camera') {
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      return 'unsupported';
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        name === 'microphone' ? { audio: true } : { video: true },
      );
      // Immediately release hardware tracks so mic/camera lights turn off
      stream.getTracks().forEach((track) => track.stop());
      return 'granted';
    } catch (err) {
      const domName = err instanceof DOMException ? err.name : '';
      if (domName === 'NotAllowedError' || domName === 'PermissionDeniedError') {
        return 'denied';
      }
      if (domName === 'NotFoundError' || domName === 'NotSupportedError') {
        return 'unsupported';
      }
      return 'not_requested';
    }
  }

  // Native Capacitor Contacts plugin (reads full address book once allowed — no manual picking)
  const win = window as Window & {
    Capacitor?: {
      Plugins?: {
        Contacts?: {
          requestPermissions?: () => Promise<{ contacts?: string }>;
        };
      };
    };
  };
  const nativeContacts = win.Capacitor?.Plugins?.Contacts;
  if (nativeContacts && typeof nativeContacts.requestPermissions === 'function') {
    try {
      const res = await nativeContacts.requestPermissions();
      if (res?.contacts === 'granted') {
        if (uid) {
          setContactsAck(uid);
          // Read full address book immediately in one shot so matches appear in New Chat
          try {
            const { fetchAllNativeContacts, matchContactsAgainstPhoneIndex, mergeDiscoveredContacts } =
              await import('./contactDiscovery');
            const all = await fetchAllNativeContacts();
            if (all.status === 'ok' && all.contacts.length > 0) {
              const matchedRes = await matchContactsAgainstPhoneIndex(all.contacts, uid);
              if (matchedRes.matched.length > 0) {
                mergeDiscoveredContacts(uid, matchedRes.matched, true);
              }
            }
          } catch {
            // Non-blocking: ContactsPage/ChatsPage can re-sync later
          }
        }
        return 'granted';
      }
      if (res?.contacts === 'denied') return 'denied';
      return 'not_requested';
    } catch {
      // fall through to web picker
    }
  }

  // Contacts via browser Contact Picker API (Android Chrome/Edge — tap "Select All" once)
  const navWithContacts = navigator as Navigator & {
    contacts?: {
      select?: (
        props: string[],
        opts?: { multiple?: boolean },
      ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
    };
  };
  if (
    navWithContacts.contacts &&
    typeof navWithContacts.contacts.select === 'function' &&
    'ContactsManager' in window
  ) {
    try {
      const picked = await navWithContacts.contacts.select(['name', 'tel'], { multiple: true });
      if (!Array.isArray(picked) || picked.length === 0) {
        return 'not_requested';
      }
      if (uid) {
        setContactsAck(uid);
        try {
          const { matchContactsAgainstPhoneIndex, mergeDiscoveredContacts } = await import(
            './contactDiscovery'
          );
          const inputs = picked
            .map((p) => ({
              name: Array.isArray(p?.name) && typeof p.name[0] === 'string' ? p.name[0] : 'Contact',
              phones: Array.isArray(p?.tel) ? p.tel.filter((t): t is string => typeof t === 'string') : [],
            }))
            .filter((item) => item.phones.length > 0);
          if (inputs.length > 0) {
            const matchedRes = await matchContactsAgainstPhoneIndex(inputs, uid);
            mergeDiscoveredContacts(uid, matchedRes.matched, true);
          }
        } catch {
          // Non-blocking: keep permission state intact
        }
      }
      return 'granted';
    } catch (err) {
      const domName = err instanceof DOMException ? err.name : '';
      if (domName === 'SecurityError' || domName === 'NotAllowedError') {
        return 'denied';
      }
      return 'not_requested';
    }
  }
  return 'unsupported';
}

export function getBrowserPermissionRecoveryGuide(name: AppPermissionName): string {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  const permLabel =
    name === 'notifications'
      ? 'Notifications'
      : name === 'camera'
        ? 'Camera'
        : name === 'microphone'
          ? 'Microphone'
          : 'Contacts';

  if (/iphone|ipad|ipod/.test(ua)) {
    return `On iPhone/iPad Safari, open Settings → Safari → ${permLabel} (or tap "aA" → Website Settings in the address bar) and set it to Allow, then reload HAXCHAT.`;
  }
  if (/firefox/.test(ua)) {
    return `In Firefox, click the shield/lock icon left of the address bar → Connection / Permissions → clear the blocked ${permLabel} setting, then try again.`;
  }
  if (/edg\//.test(ua)) {
    return `In Microsoft Edge, click the lock/tune icon in the address bar → Permissions for this site → set ${permLabel} to Allow, then reload.`;
  }
  return `In Chrome or Brave, click the tune/lock icon left of the address bar → Site settings → set ${permLabel} to Allow, then refresh HAXCHAT.`;
}

export function formatPermissionStateLabel(state: AppPermissionState): string {
  switch (state) {
    case 'granted':
      return 'Allowed';
    case 'denied':
      return 'Blocked';
    case 'unsupported':
      return 'Unsupported on this browser';
    case 'restricted':
      return 'Restricted';
    default:
      return 'Not requested yet';
  }
}
