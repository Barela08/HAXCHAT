// DPDP Act 2023 & Rules 2025 privacy utilities, constants, and phone helpers for HAXCHAT by HackifyPro

export const PRIVACY_NOTICE_VERSION = '2026-12-v1';
export const PRIVACY_NOTICE_EFFECTIVE_DATE = 'December 2026';

export type ConsentPurposeId =
  | 'core_service_notice'
  | 'age_policy_ack'
  | 'promotional_comms'
  | 'contact_discovery'
  | 'optional_analytics'
  | 'personalized_recommendations';

export type ConsentStatus = 'granted' | 'withdrawn' | 'not_granted';

export interface ConsentPurposeDefinition {
  id: ConsentPurposeId;
  title: string;
  description: string;
  required: boolean;
  defaultChecked: false;
  consequenceIfWithdrawn: string;
  category: 'acknowledgement' | 'optional';
}

export const CONSENT_PURPOSES: readonly ConsentPurposeDefinition[] = [
  {
    id: 'core_service_notice',
    title: 'Privacy Notice & Terms Acknowledgement',
    description:
      'I have read the HAXCHAT Privacy Notice (v2026-12-v1) and Terms of Service explaining how essential account data (display name, @username, email, and messages you send) is processed to operate core messaging.',
    required: true,
    defaultChecked: false,
    consequenceIfWithdrawn:
      'Essential account processing is required to keep a HAXCHAT account active. To stop it completely, request Account Deletion from Settings → Data Rights.',
    category: 'acknowledgement',
  },
  {
    id: 'age_policy_ack',
    title: 'Age & Children’s Data Policy Confirmation',
    description:
      'I confirm that I am 18 years of age or older, or using HAXCHAT only with verifiable parent/guardian consent as required under India’s DPDP Act, 2023. (Note: Automated legal age verification is flagged for legal review.)',
    required: true,
    defaultChecked: false,
    consequenceIfWithdrawn:
      'Accounts without confirmed eligibility cannot remain active under the current policy. Contact HackifyPro support for guardian-consent questions.',
    category: 'acknowledgement',
  },
  {
    id: 'promotional_comms',
    title: 'Promotional & Product Updates (Optional)',
    description:
      'Receive optional emails or announcements from HackifyPro about new HAXCHAT features and product news.',
    required: false,
    defaultChecked: false,
    consequenceIfWithdrawn:
      'You will immediately stop receiving optional promotional or product update emails. Essential security and OTP emails continue as needed.',
    category: 'optional',
  },
  {
    id: 'contact_discovery',
    title: 'Contact Discovery & Phone Matching (Optional)',
    description:
      'Allow HAXCHAT to store a one-way SHA-256 hash of your optional phone number so contacts who also opt in can find your @username. Raw phone numbers are never shared publicly.',
    required: false,
    defaultChecked: false,
    consequenceIfWithdrawn:
      'Your phone hash index entry is removed so nobody can discover you by phone number. Others can still find you via @username if Searchable is enabled.',
    category: 'optional',
  },
  {
    id: 'optional_analytics',
    title: 'Optional Diagnostics & Usage Analytics (Optional)',
    description:
      'Allow privacy-preserving aggregate diagnostics (feature reliability and latency counts, never message contents) to help HackifyPro improve HAXCHAT.',
    required: false,
    defaultChecked: false,
    consequenceIfWithdrawn:
      'Optional diagnostics collection stops immediately. Core messaging, updates, calls, and communities continue normally.',
    category: 'optional',
  },
  {
    id: 'personalized_recommendations',
    title: 'Personalized Community Recommendations (Optional)',
    description:
      'Allow suggestions of public communities based on your optional in-app interactions. Turned off by default.',
    required: false,
    defaultChecked: false,
    consequenceIfWithdrawn:
      'Recommendations stop immediately. You can still browse and join public communities manually in Search and Communities.',
    category: 'optional',
  },
] as const;

export const OPTIONAL_CONSENT_IDS: readonly ConsentPurposeId[] = [
  'promotional_comms',
  'contact_discovery',
  'optional_analytics',
  'personalized_recommendations',
];

/** Always returns an unchecked map — zero preselected consent guarantee. */
export function createEmptyConsentSelection(): Record<ConsentPurposeId, boolean> {
  return {
    core_service_notice: false,
    age_policy_ack: false,
    promotional_comms: false,
    contact_discovery: false,
    optional_analytics: false,
    personalized_recommendations: false,
  };
}

export const SUPPORTED_COUNTRY_CODES = [
  { code: '+91', label: 'India (+91)' },
  { code: '+1', label: 'US / Canada (+1)' },
  { code: '+44', label: 'UK (+44)' },
  { code: '+61', label: 'Australia (+61)' },
  { code: '+971', label: 'UAE (+971)' },
  { code: '+65', label: 'Singapore (+65)' },
] as const;

/** Strips spaces, dashes, parentheses; keeps digits only. */
export function sanitizeLocalPhoneDigits(raw: string): string {
  return raw.replace(/\D/g, '').slice(0, 15);
}

/** Validates optional phone input with country code (default +91). Returns null when valid. */
export function validatePhoneNumber(countryCode: string, localDigits: string): string | null {
  const cc = countryCode.trim();
  if (!/^\+\d{1,4}$/.test(cc)) return 'Select a valid country code.';
  const digits = sanitizeLocalPhoneDigits(localDigits);
  if (!digits) return 'Enter a phone number or click Skip for now.';
  if (cc === '+91') {
    if (digits.length !== 10 || !/^[6-9]\d{9}$/.test(digits)) {
      return 'Enter a valid 10-digit Indian mobile number.';
    }
    return null;
  }
  if (digits.length < 7 || digits.length > 15) {
    return 'Enter a valid phone number (7 to 15 digits).';
  }
  return null;
}

/** Returns canonical E.164 string (e.g. +919876543210). */
export function normalizePhoneE164(countryCode: string, localDigits: string): string {
  const cc = countryCode.trim().startsWith('+') ? countryCode.trim() : `+${countryCode.trim()}`;
  const digits = sanitizeLocalPhoneDigits(localDigits);
  return `${cc}${digits}`;
}

/**
 * Normalizes an arbitrary contact phone string picked from Contact Picker API into E.164.
 * Falls back to defaultCountryCode (+91) when no leading '+' is present.
 */
export function normalizePickedPhone(rawPhone: string, defaultCountryCode = '+91'): string | null {
  const trimmed = rawPhone.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('+') || trimmed.startsWith('00')) {
    let digits = trimmed.replace(/^(?:\+|00)/, '').replace(/\D/g, '');
    if (digits.startsWith('910') && digits.length === 13 && /^[6-9]/.test(digits.slice(3))) {
      digits = `91${digits.slice(3)}`;
    }
    if (digits.length < 8 || digits.length > 15) return null;
    return `+${digits}`;
  }
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 10 && defaultCountryCode === '+91' && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0') && defaultCountryCode === '+91') {
    const stripped = digits.slice(1);
    if (/^[6-9]\d{9}$/.test(stripped)) return `+91${stripped}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits.slice(2))) {
    return `+${digits}`;
  }
  if (digits.length === 13 && digits.startsWith('910') && /^[6-9]/.test(digits.slice(3))) {
    return `+91${digits.slice(3)}`;
  }
  if (digits.length >= 7 && digits.length <= 15) {
    const cc = defaultCountryCode.replace(/\D/g, '');
    return `+${cc}${digits}`;
  }
  return null;
}

const PHONE_HASH_DOMAIN_TAG = 'haxchat-dpdp-v1:';

/**
 * Computes a lowercase hex SHA-256 hash of an E.164 phone number using Web Crypto.
 * Domain-tagged so hashes are not identical to unsalted rainbow tables of raw phone numbers.
 */
export async function hashPhoneSha256(e164Phone: string): Promise<string> {
  const payload = `${PHONE_HASH_DOMAIN_TAG}${e164Phone.trim()}`;
  const bytes = new TextEncoder().encode(payload);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const arr = Array.from(new Uint8Array(digest));
  return arr.map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface DataInventoryItem {
  category: string;
  fields: string;
  purpose: string;
  legalBasis: string;
  storageLocation: string;
  retention: string;
}

export const DATA_INVENTORY: readonly DataInventoryItem[] = [
  {
    category: 'Account Identity',
    fields: 'Display name, unique @username, optional bio, optional compressed avatar',
    purpose: 'Core account profile and handle-based messaging',
    legalBasis: 'Necessary to provide the requested service & Privacy Notice acknowledgement',
    storageLocation: 'Cloud Firestore (`users/{uid}`, `usernames/{handle}`)',
    retention: 'Until account deletion by the user',
  },
  {
    category: 'Private Contact Details',
    fields: 'Email address, optional phone number (country code + number)',
    purpose: 'Login, OTP verification, security notices, optional opt-in contact matching',
    legalBasis: 'Account authentication / Optional affirmative consent for phone matching',
    storageLocation: 'Owner-only Firestore (`users/{uid}/private/info`) + optional opt-in SHA-256 hash (`phoneIndex/{hash}`)',
    retention: 'Until removed by user or account deletion; phone hash deleted immediately on withdrawal',
  },
  {
    category: 'Messages & Updates',
    fields: '1:1 chat messages, attachments metadata, reactions, 24-hour status updates, community messages',
    purpose: 'Deliver communication features initiated by the user',
    legalBasis: 'User-initiated communication',
    storageLocation: 'Cloud Firestore (`conversations`, `stories`, `communities`)',
    retention: 'Messages retained until deleted; stories expire after 24 hours (automated server purge pending)',
  },
  {
    category: 'Consent & Data Rights Logs',
    fields: 'Purpose ID, notice version, status, action, server timestamp, method, rights/grievance tickets',
    purpose: 'Demonstrate DPDP consent choices and resolve privacy/grievance requests',
    legalBasis: 'Legal obligation & accountability',
    storageLocation: 'Cloud Firestore (`userConsent/{uid}/records`, `dataRightsRequests`, `grievances`)',
    retention: 'Append-only audit trail retained as required for compliance accountability (legal review pending)',
  },
  {
    category: 'Local Browser Storage',
    fields: 'Theme preference, client-side rate-limit counters, recent search terms, static PWA shell cache',
    purpose: 'Smooth UI, abuse throttling, offline shell loading',
    legalBasis: 'Strictly necessary / local user preference',
    storageLocation: 'Browser `localStorage` & Cache Storage (never private message contents)',
    retention: 'Until cleared via Settings → Storage or browser settings',
  },
];

export interface ActualProcessor {
  name: string;
  role: string;
  dataShared: string;
  location: string;
}

export const ACTUAL_PROCESSORS: readonly ActualProcessor[] = [
  {
    name: 'Google Firebase Authentication',
    role: 'Account authentication & Google Sign-In',
    dataShared: 'Email address, UID, verification state, auth tokens',
    location: 'Google Cloud infrastructure (international transfers may occur)',
  },
  {
    name: 'Google Cloud Firestore',
    role: 'Primary application database',
    dataShared: 'Profiles, messages, stories, communities, consent logs, grievances',
    location: 'Database region `asia-southeast1` / Google Cloud infrastructure',
  },
  {
    name: 'Gmail SMTP (Email OTP Server)',
    role: 'Sending transactional email OTP verification codes',
    dataShared: 'Recipient email address and one-time verification code',
    location: 'Google Mail infrastructure',
  },
  {
    name: 'Public WebRTC STUN Servers (Google STUN)',
    role: 'Peer-to-peer NAT traversal for voice & video calls',
    dataShared: 'Transient network IP/ICE candidates during call setup (no media recorded)',
    location: 'Global STUN endpoints',
  },
];

export interface StorageDisclosureRow {
  key: string;
  kind: 'localStorage' | 'Cache Storage' | 'Firebase Auth IndexedDB';
  purpose: string;
  essential: boolean;
  expiry: string;
}

export const COOKIE_AND_STORAGE_POLICY: readonly StorageDisclosureRow[] = [
  {
    key: 'haxchat_theme',
    kind: 'localStorage',
    purpose: 'Remembers your selected Dark / Light / System appearance theme',
    essential: true,
    expiry: 'Persistent until cleared',
  },
  {
    key: 'haxchat_recent_searches',
    kind: 'localStorage',
    purpose: 'Stores your recent in-app handle searches locally on your device',
    essential: false,
    expiry: 'Clearable anytime in Settings → Storage',
  },
  {
    key: 'haxchat_rl_*',
    kind: 'localStorage',
    purpose: 'Client-side sliding-window rate-limit timestamps to prevent accidental spam bursts',
    essential: true,
    expiry: 'Automatic sliding window reset (minutes)',
  },
  {
    key: 'firebaseLocalStorageDb',
    kind: 'Firebase Auth IndexedDB',
    purpose: 'Keeps you signed in securely across refreshes via Firebase Authentication SDK',
    essential: true,
    expiry: 'Until Sign Out or session revocation',
  },
  {
    key: 'haxchat-shell-*',
    kind: 'Cache Storage',
    purpose: 'Caches static HTML/CSS/JS/icon shell files for PWA launch (never private messages)',
    essential: true,
    expiry: 'Cleared on app update or Settings → Storage',
  },
];

export const INDIAN_LANGUAGE_OPTIONS = [
  { code: 'en', label: 'English (Active)', available: true },
  { code: 'hi', label: 'हिन्दी — Hindi (Translation Pending)', available: false },
  { code: 'mr', label: 'मराठी — Marathi (Translation Pending)', available: false },
  { code: 'gu', label: 'ગુજરાતી — Gujarati (Translation Pending)', available: false },
  { code: 'ta', label: 'தமிழ் — Tamil (Translation Pending)', available: false },
  { code: 'te', label: 'తెలుగు — Telugu (Translation Pending)', available: false },
  { code: 'bn', label: 'বাংলা — Bengali (Translation Pending)', available: false },
] as const;

export function supportsContactPickerApi(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof window !== 'undefined' &&
    'contacts' in navigator &&
    'ContactsManager' in window
  );
}
