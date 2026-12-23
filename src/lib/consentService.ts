import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from './firebase';
import {
  CONSENT_PURPOSES,
  PRIVACY_NOTICE_VERSION,
  hashPhoneSha256,
  normalizePhoneE164,
  type ConsentPurposeId,
  type ConsentStatus,
} from './privacy';
import type { ConsentRecord } from './types';
import { generateSafeId } from './validation';

/** Writes one immutable append-only consent audit record with server timestamp. */
export async function recordConsentEvent(params: {
  uid: string;
  purposeId: ConsentPurposeId;
  status: ConsentStatus;
  action: 'grant' | 'withdraw' | 'decline';
  method: ConsentRecord['method'];
}): Promise<void> {
  const consentId = generateSafeId('cns');
  const payload: Record<string, unknown> = {
    consentId,
    uid: params.uid,
    purposeId: params.purposeId,
    noticeVersion: PRIVACY_NOTICE_VERSION,
    status: params.status,
    action: params.action,
    method: params.method,
    timestamp: serverTimestamp(),
  };
  if (params.action === 'withdraw') {
    payload.withdrawnAt = serverTimestamp();
  }
  await setDoc(doc(db, 'userConsent', params.uid, 'records', consentId), payload);
}

/** Batch-records all consent choices at registration or Google profile setup. */
export async function recordRegistrationConsents(params: {
  uid: string;
  selections: Record<ConsentPurposeId, boolean>;
  method: 'registration_form' | 'google_setup';
}): Promise<void> {
  const batch = writeBatch(db);
  for (const purpose of CONSENT_PURPOSES) {
    const granted = Boolean(params.selections[purpose.id]);
    const consentId = generateSafeId('cns');
    batch.set(doc(db, 'userConsent', params.uid, 'records', consentId), {
      consentId,
      uid: params.uid,
      purposeId: purpose.id,
      noticeVersion: PRIVACY_NOTICE_VERSION,
      status: granted ? 'granted' : 'not_granted',
      action: granted ? 'grant' : 'decline',
      method: params.method,
      timestamp: serverTimestamp(),
    });
  }
  await batch.commit();
}

/** Fetches the user's immutable consent history (most recent first, bounded). */
export async function fetchConsentHistory(uid: string): Promise<ConsentRecord[]> {
  const q = query(
    collection(db, 'userConsent', uid, 'records'),
    orderBy('timestamp', 'desc'),
    limit(100),
  );
  const snap = await getDocs(q);
  return snap.docs.map((d) => d.data() as ConsentRecord);
}

/** Computes the latest effective record for each purpose from descending history. */
export function getLatestConsentMap(
  records: ConsentRecord[],
): Partial<Record<ConsentPurposeId, ConsentRecord>> {
  const map: Partial<Record<ConsentPurposeId, ConsentRecord>> = {};
  for (const rec of records) {
    if (!map[rec.purposeId]) {
      map[rec.purposeId] = rec;
    }
  }
  return map;
}

/** Creates or updates the opt-in SHA-256 phone discovery index document. */
export async function syncPhoneIndex(params: {
  uid: string;
  username: string;
  displayName: string;
  photoURL?: string;
  countryCode: string;
  localDigits: string;
  previousHash?: string;
  enabled: boolean;
}): Promise<string | undefined> {
  if (params.previousHash) {
    try {
      await deleteDoc(doc(db, 'phoneIndex', params.previousHash));
    } catch {
      // Ignore if previous index doc was already absent
    }
  }
  if (!params.enabled || !params.localDigits.trim()) {
    return undefined;
  }
  const e164 = normalizePhoneE164(params.countryCode, params.localDigits);
  const phoneHash = await hashPhoneSha256(e164);
  await setDoc(doc(db, 'phoneIndex', phoneHash), {
    phoneHash,
    uid: params.uid,
    username: params.username,
    displayName: params.displayName,
    photoURL: params.photoURL || '',
    updatedAt: serverTimestamp(),
  });
  return phoneHash;
}

export async function removePhoneIndex(phoneHash: string | undefined): Promise<void> {
  if (!phoneHash) return;
  try {
    await deleteDoc(doc(db, 'phoneIndex', phoneHash));
  } catch {
    // Ignore if missing
  }
}
