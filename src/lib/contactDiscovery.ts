import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { db } from './firebase';
import { hashPhoneSha256, normalizePickedPhone } from './privacy';
import type { PhoneIndexEntry } from './types';

/**
 * Privacy-first discovered contact record stored ONLY in owner-scoped localStorage.
 * NEVER stores raw phone numbers or non-HAXCHAT numbers.
 */
export interface DiscoveredContact {
  uid: string;
  username: string;
  displayName: string;
  photoURL?: string;
  localName?: string;
  matchedAt: number;
}

export interface RawContactInput {
  name: string;
  phones: string[];
}

export interface UnmatchedContactPreview {
  name: string;
  e164: string;
}

export interface ContactMatchResult {
  matched: DiscoveredContact[];
  unmatched: UnmatchedContactPreview[];
  checkedCount: number;
  truncated: boolean;
}

export interface ContactMatchProgress {
  checked: number;
  total: number;
  found: number;
}

const STORAGE_EVENT = 'haxchat:discovered-contacts-updated';
const MAX_UNIQUE_NUMBERS_PER_SYNC = 2000;
const BATCH_CONCURRENCY = 20;

function getStorageKey(ownerUid: string): string {
  return `haxchat_discovered_contacts_v1:${ownerUid}`;
}

function getSyncMetaKey(ownerUid: string): string {
  return `haxchat_discovered_sync_at_v1:${ownerUid}`;
}

function sanitizeDiscoveredEntry(raw: unknown): DiscoveredContact | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const item = raw as Record<string, unknown>;
  const uid = typeof item.uid === 'string' ? item.uid.trim() : '';
  const username = typeof item.username === 'string' ? item.username.trim() : '';
  const displayName = typeof item.displayName === 'string' ? item.displayName.trim() : '';
  if (!uid || !username) return null;
  return {
    uid,
    username,
    displayName: displayName || username,
    photoURL: typeof item.photoURL === 'string' && item.photoURL.trim() ? item.photoURL.trim() : undefined,
    localName:
      typeof item.localName === 'string' && item.localName.trim() && item.localName.trim() !== 'Contact'
        ? item.localName.trim().slice(0, 60)
        : undefined,
    matchedAt: typeof item.matchedAt === 'number' && Number.isFinite(item.matchedAt) ? item.matchedAt : Date.now(),
  };
}

export function loadDiscoveredContacts(ownerUid: string): DiscoveredContact[] {
  if (!ownerUid || typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(getStorageKey(ownerUid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: DiscoveredContact[] = [];
    const seen = new Set<string>();
    for (const entry of parsed) {
      const clean = sanitizeDiscoveredEntry(entry);
      if (clean && !seen.has(clean.uid)) {
        seen.add(clean.uid);
        out.push(clean);
      }
    }
    return out.sort((a, b) => (a.localName || a.displayName).localeCompare(b.localName || b.displayName));
  } catch {
    return [];
  }
}

export function loadLastContactSyncAt(ownerUid: string): number | null {
  if (!ownerUid || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(getSyncMetaKey(ownerUid));
    if (!raw) return null;
    const num = Number(raw);
    return Number.isFinite(num) && num > 0 ? num : null;
  } catch {
    return null;
  }
}

function emitUpdate(ownerUid: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STORAGE_EVENT, { detail: { ownerUid } }));
  }
}

export function saveDiscoveredContacts(
  ownerUid: string,
  list: DiscoveredContact[],
  updateSyncTimestamp = true,
): void {
  if (!ownerUid || typeof localStorage === 'undefined') return;
  const deduped = new Map<string, DiscoveredContact>();
  for (const item of list) {
    const clean = sanitizeDiscoveredEntry(item);
    if (clean && clean.uid !== ownerUid) {
      deduped.set(clean.uid, clean);
    }
  }
  const sorted = Array.from(deduped.values()).sort((a, b) =>
    (a.localName || a.displayName).localeCompare(b.localName || b.displayName),
  );
  try {
    localStorage.setItem(getStorageKey(ownerUid), JSON.stringify(sorted));
    if (updateSyncTimestamp) {
      localStorage.setItem(getSyncMetaKey(ownerUid), String(Date.now()));
    }
    emitUpdate(ownerUid);
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function mergeDiscoveredContacts(
  ownerUid: string,
  incoming: DiscoveredContact[],
  updateSyncTimestamp = true,
): DiscoveredContact[] {
  const existing = loadDiscoveredContacts(ownerUid);
  const byUid = new Map<string, DiscoveredContact>();
  for (const item of existing) {
    byUid.set(item.uid, item);
  }
  for (const item of incoming) {
    if (!item.uid || item.uid === ownerUid) continue;
    const prev = byUid.get(item.uid);
    byUid.set(item.uid, {
      uid: item.uid,
      username: item.username,
      displayName: item.displayName || prev?.displayName || item.username,
      photoURL: item.photoURL || prev?.photoURL,
      localName: item.localName || prev?.localName,
      matchedAt: item.matchedAt || Date.now(),
    });
  }
  const merged = Array.from(byUid.values()).sort((a, b) =>
    (a.localName || a.displayName).localeCompare(b.localName || b.displayName),
  );
  saveDiscoveredContacts(ownerUid, merged, updateSyncTimestamp);
  return merged;
}

export function clearDiscoveredContacts(ownerUid: string): void {
  if (!ownerUid || typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(getStorageKey(ownerUid));
    localStorage.removeItem(getSyncMetaKey(ownerUid));
    emitUpdate(ownerUid);
  } catch {
    // Ignore storage errors
  }
}

export function useDiscoveredContacts(ownerUid: string): {
  discovered: DiscoveredContact[];
  lastSyncAt: number | null;
  mergeMatches: (incoming: DiscoveredContact[], updateSyncTimestamp?: boolean) => DiscoveredContact[];
  clearAll: () => void;
} {
  const [discovered, setDiscovered] = useState<DiscoveredContact[]>(() =>
    loadDiscoveredContacts(ownerUid),
  );
  const [lastSyncAt, setLastSyncAt] = useState<number | null>(() =>
    loadLastContactSyncAt(ownerUid),
  );

  useEffect(() => {
    const refresh = () => {
      setDiscovered(loadDiscoveredContacts(ownerUid));
      setLastSyncAt(loadLastContactSyncAt(ownerUid));
    };
    refresh();
    window.addEventListener(STORAGE_EVENT, refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener(STORAGE_EVENT, refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [ownerUid]);

  return {
    discovered,
    lastSyncAt,
    mergeMatches: (incoming, updateSyncTimestamp = true) =>
      mergeDiscoveredContacts(ownerUid, incoming, updateSyncTimestamp),
    clearAll: () => clearDiscoveredContacts(ownerUid),
  };
}

function decodeQuotedPrintableUtf8(value: string): string {
  try {
    const bytes: number[] = [];
    for (let i = 0; i < value.length; i++) {
      const ch = value[i];
      if (ch === '=' && /^[0-9A-Fa-f]{2}$/.test(value.slice(i + 1, i + 3))) {
        bytes.push(parseInt(value.slice(i + 1, i + 3), 16));
        i += 2;
      } else {
        bytes.push(value.charCodeAt(i));
      }
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(bytes));
  } catch {
    return value;
  }
}

/**
 * Lightweight in-browser vCard (.vcf) parser (supports vCard 2.1, 3.0, 4.0).
 * Runs 100% locally in memory; raw phone numbers are never uploaded anywhere.
 */
export function parseVcfContacts(vcfText: string, maxCards = 500): RawContactInput[] {
  if (!vcfText.trim()) return [];
  // Unfold RFC 6350 folded lines and soft quoted-printable wraps
  const normalized = vcfText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/=\n/g, '')
    .replace(/\n[ \t]/g, '');

  const blocks = normalized.split(/BEGIN:VCARD/i).slice(1);
  const results: RawContactInput[] = [];

  for (const block of blocks) {
    if (results.length >= maxCards) break;
    const endIdx = block.search(/END:VCARD/i);
    const body = endIdx >= 0 ? block.slice(0, endIdx) : block;
    const lines = body.split('\n');

    let fnName = '';
    let nFallback = '';
    const phones: string[] = [];

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;

      const meta = line.slice(0, colonIdx);
      const rawValue = line.slice(colonIdx + 1).trim();
      if (!rawValue) continue;

      // Strip optional vCard grouping prefix like "item1.TEL"
      const propName = meta.split(';')[0].replace(/^[^.]+\./, '').toUpperCase();
      const isQuotedPrintable = /ENCODING=QUOTED-PRINTABLE/i.test(meta);

      if (propName === 'FN' && !fnName) {
        fnName = (isQuotedPrintable ? decodeQuotedPrintableUtf8(rawValue) : rawValue)
          .replace(/\\,/g, ',')
          .replace(/\\;/g, ';')
          .trim();
      } else if (propName === 'N' && !nFallback) {
        const decoded = isQuotedPrintable ? decodeQuotedPrintableUtf8(rawValue) : rawValue;
        const parts = decoded
          .split(';')
          .map((p) => p.replace(/\\,/g, ',').trim())
          .filter(Boolean);
        if (parts.length > 0) {
          // N is Family;Given;Middle;Prefix;Suffix
          nFallback = parts.length >= 2 ? `${parts[1]} ${parts[0]}`.trim() : parts[0];
        }
      } else if (propName === 'TEL') {
        const cleanTel = rawValue.replace(/^tel:/i, '').trim();
        if (cleanTel) phones.push(cleanTel);
      }
    }

    if (phones.length > 0) {
      results.push({
        name: (fnName || nFallback || 'Contact').slice(0, 60),
        phones,
      });
    }
  }

  return results;
}

interface NativeContactPhoneEntry {
  number?: string;
}

interface NativeContactRecord {
  displayName?: string;
  name?: { display?: string; given?: string; family?: string };
  phones?: NativeContactPhoneEntry[];
  phoneNumbers?: NativeContactPhoneEntry[];
}

interface NativeContactsPlugin {
  checkPermissions?: () => Promise<{ contacts?: string }>;
  requestPermissions?: () => Promise<{ contacts?: string }>;
  getContacts?: (options?: {
    projection?: { name?: boolean; phones?: boolean };
  }) => Promise<{ contacts?: NativeContactRecord[] }>;
}

function getNativeContactsPlugin(): NativeContactsPlugin | null {
  if (typeof window === 'undefined') return null;
  const win = window as Window & {
    Capacitor?: { Plugins?: { Contacts?: NativeContactsPlugin } };
  };
  const plugin = win.Capacitor?.Plugins?.Contacts;
  return plugin && typeof plugin.getContacts === 'function' ? plugin : null;
}

export function hasNativeContactsBridge(): boolean {
  return Boolean(getNativeContactsPlugin());
}

export async function isNativeContactsGranted(): Promise<boolean> {
  const plugin = getNativeContactsPlugin();
  if (!plugin || typeof plugin.checkPermissions !== 'function') return false;
  try {
    const res = await plugin.checkPermissions();
    return res?.contacts === 'granted';
  } catch {
    return false;
  }
}

/**
 * Reads ALL phonebook contacts directly in one shot inside a native Capacitor app
 * (Android/iOS) without requiring manual one-by-one selection.
 */
export async function fetchAllNativeContacts(): Promise<{
  status: 'ok' | 'denied' | 'unsupported';
  contacts: RawContactInput[];
}> {
  const plugin = getNativeContactsPlugin();
  if (!plugin || typeof plugin.getContacts !== 'function') {
    return { status: 'unsupported', contacts: [] };
  }
  try {
    if (typeof plugin.requestPermissions === 'function') {
      const perm = await plugin.requestPermissions();
      if (perm?.contacts === 'denied') {
        return { status: 'denied', contacts: [] };
      }
      if (perm?.contacts && perm.contacts !== 'granted') {
        return { status: 'denied', contacts: [] };
      }
    }
    const res = await plugin.getContacts({ projection: { name: true, phones: true } });
    const rawList = Array.isArray(res?.contacts) ? res.contacts : [];
    const contacts: RawContactInput[] = [];
    for (const item of rawList) {
      const rawPhones = item.phones || item.phoneNumbers || [];
      const phones = rawPhones
        .map((p) => (typeof p?.number === 'string' ? p.number.trim() : ''))
        .filter(Boolean);
      if (phones.length === 0) continue;
      const name =
        item.name?.display?.trim() ||
        [item.name?.given, item.name?.family].filter(Boolean).join(' ').trim() ||
        item.displayName?.trim() ||
        'Contact';
      contacts.push({ name: name.slice(0, 60), phones });
    }
    return { status: 'ok', contacts };
  } catch {
    return { status: 'denied', contacts: [] };
  }
}

/**
 * Parses bulk pasted lines (e.g. "Rahul 9876543210" or comma/newline separated numbers)
 * entirely in memory without storing raw numbers.
 */
export function parseBulkPhoneText(text: string): RawContactInput[] {
  const lines = text.split(/[\r\n,;]+/);
  const results: RawContactInput[] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/(?:\+|00)?[\d][\d\s().-]{6,18}\d/);
    if (!match) continue;
    const phone = match[0].trim();
    const namePart = line.replace(match[0], '').replace(/[:|-]+/g, ' ').trim();
    results.push({
      name: (namePart || 'Contact').slice(0, 60),
      phones: [phone],
    });
  }
  return results;
}

/**
 * Normalizes and hashes picked/imported phone numbers in the browser using SHA-256,
 * then checks `phoneIndex/{hash}` in bounded parallel batches.
 * NEVER stores raw phone numbers or non-HAXCHAT numbers.
 */
export async function matchContactsAgainstPhoneIndex(
  items: RawContactInput[],
  ownerUid: string,
  defaultCountryCode = '+91',
  onProgress?: (progress: ContactMatchProgress) => void,
): Promise<ContactMatchResult> {
  const uniqueEntries: Array<{ name: string; e164: string }> = [];
  const seenE164 = new Set<string>();
  let truncated = false;

  for (const item of items) {
    const cleanName = item.name?.trim() || 'Contact';
    for (const rawTel of item.phones || []) {
      const e164 = normalizePickedPhone(rawTel, defaultCountryCode);
      if (!e164 || seenE164.has(e164)) continue;
      if (uniqueEntries.length >= MAX_UNIQUE_NUMBERS_PER_SYNC) {
        truncated = true;
        break;
      }
      seenE164.add(e164);
      uniqueEntries.push({ name: cleanName, e164 });
    }
    if (truncated) break;
  }

  const matchedByUid = new Map<string, DiscoveredContact>();
  const unmatched: UnmatchedContactPreview[] = [];
  let checked = 0;

  onProgress?.({ checked: 0, total: uniqueEntries.length, found: 0 });

  for (let i = 0; i < uniqueEntries.length; i += BATCH_CONCURRENCY) {
    const chunk = uniqueEntries.slice(i, i + BATCH_CONCURRENCY);
    const chunkResults = await Promise.all(
      chunk.map(async (entry) => {
        try {
          const phoneHash = await hashPhoneSha256(entry.e164);
          const snap = await getDoc(doc(db, 'phoneIndex', phoneHash));
          if (snap.exists()) {
            const data = snap.data() as PhoneIndexEntry;
            if (data.uid && data.uid !== ownerUid) {
              return { entry, found: data };
            }
          }
        } catch {
          // Skip unreadable or transient lookup silently
        }
        return { entry, found: null };
      }),
    );

    for (const res of chunkResults) {
      checked += 1;
      if (res.found) {
        const localName =
          res.entry.name && res.entry.name !== 'Contact' && res.entry.name !== res.entry.e164
            ? res.entry.name.slice(0, 60)
            : undefined;
        const existing = matchedByUid.get(res.found.uid);
        matchedByUid.set(res.found.uid, {
          uid: res.found.uid,
          username: res.found.username,
          displayName: res.found.displayName || res.found.username,
          photoURL: res.found.photoURL || undefined,
          localName: localName || existing?.localName,
          matchedAt: Date.now(),
        });
      } else {
        unmatched.push(res.entry);
      }
    }

    onProgress?.({
      checked,
      total: uniqueEntries.length,
      found: matchedByUid.size,
    });
  }

  const matched = Array.from(matchedByUid.values()).sort((a, b) =>
    (a.localName || a.displayName).localeCompare(b.localName || b.displayName),
  );

  return {
    matched,
    unmatched,
    checkedCount: uniqueEntries.length,
    truncated,
  };
}
