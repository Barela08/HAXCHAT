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
    label: 'Notifications',
    purpose: 'Show real-time alerts for new messages and incoming calls while HAXCHAT is open.',
    whenRequested: 'Only when you tap Enable Notifications in Settings or Notifications.',
  },
  {
    name: 'camera',
    label: 'Camera',
    purpose: 'Used for video calls and scanning HAXCHAT QR codes.',
    whenRequested: 'Only when you start a video call or open the QR camera scanner.',
  },
  {
    name: 'microphone',
    label: 'Microphone',
    purpose: 'Used for voice calls, video calls, and voice notes.',
    whenRequested: 'Only when you place/answer a call or record a voice message.',
  },
  {
    name: 'contacts',
    label: 'Device Contacts',
    purpose: 'Opt-in discovery using the browser Contact Picker API (Android Chrome/supported browsers only).',
    whenRequested: 'Only when you give affirmative consent and tap Select Contacts on the Contacts page.',
  },
] as const;

export async function queryPermissionState(name: AppPermissionName): Promise<AppPermissionState> {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') {
    return 'unsupported';
  }

  if (name === 'contacts') {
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

export async function queryAllPermissions(): Promise<Record<AppPermissionName, AppPermissionState>> {
  const [notifications, camera, microphone, contacts] = await Promise.all([
    queryPermissionState('notifications'),
    queryPermissionState('camera'),
    queryPermissionState('microphone'),
    queryPermissionState('contacts'),
  ]);
  return { notifications, camera, microphone, contacts };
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
