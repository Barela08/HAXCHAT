import { doc, getDoc } from 'firebase/firestore';
import {
  ArrowLeft,
  BadgeCheck,
  Copy,
  Edit3,
  FileUp,
  Info,
  MessageSquare,
  Phone,
  Search,
  Share2,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar } from '../components/Avatar';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import {
  fetchConsentHistory,
  getLatestConsentMap,
  recordConsentEvent,
} from '../lib/consentService';
import { useContactAliases } from '../lib/contactAliases';
import {
  fetchAllNativeContacts,
  hasNativeContactsBridge,
  matchContactsAgainstPhoneIndex,
  parseBulkPhoneText,
  parseVcfContacts,
  useDiscoveredContacts,
  type ContactMatchProgress,
  type DiscoveredContact,
  type UnmatchedContactPreview,
} from '../lib/contactDiscovery';
import { db } from '../lib/firebase';
import { getBrowserPermissionRecoveryGuide } from '../lib/permissions';
import {
  SUPPORTED_COUNTRY_CODES,
  hashPhoneSha256,
  sanitizeLocalPhoneDigits,
  supportsContactPickerApi,
  validatePhoneNumber,
} from '../lib/privacy';
import type { PhoneIndexEntry } from '../lib/types';

interface SinglePhoneResult {
  e164: string;
  matchedUser?: DiscoveredContact;
}

interface NavigatorWithContacts extends Navigator {
  contacts?: {
    select: (
      properties: string[],
      options?: { multiple?: boolean },
    ) => Promise<Array<{ name?: string[]; tel?: string[] }>>;
  };
}

function formatSyncTime(ts: number | null): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export function FindContactsPage() {
  const { user, profile } = useAuth();
  const { showToast } = useToast();
  const navigate = useNavigate();
  const vcfInputRef = useRef<HTMLInputElement | null>(null);

  const uid = user?.uid || '';
  const { resolveName, saveAlias, clearAlias, aliases } = useContactAliases(uid);
  const { discovered, lastSyncAt, mergeMatches, clearAll } = useDiscoveredContacts(uid);

  const [contactConsent, setContactConsent] = useState(false);
  const [consentPreviouslyGranted, setConsentPreviouslyGranted] = useState(false);
  const [pickerLoading, setPickerLoading] = useState(false);
  const [syncProgress, setSyncProgress] = useState<ContactMatchProgress | null>(null);
  const [pickerError, setPickerError] = useState<string | null>(null);
  const [lastSummary, setLastSummary] = useState<{
    checked: number;
    found: number;
    truncated: boolean;
  } | null>(null);
  // Unmatched contacts are held STRICTLY in memory for this view only (never stored).
  const [unmatchedPreview, setUnmatchedPreview] = useState<UnmatchedContactPreview[]>([]);
  const [handleInput, setHandleInput] = useState('');

  // Direct Phone Number Lookup & Bulk Paste (works on desktop & mobile)
  const [phoneCountryCode, setPhoneCountryCode] = useState('+91');
  const [phoneDigits, setPhoneDigits] = useState('');
  const [bulkNumbersText, setBulkNumbersText] = useState('');
  const [checkingPhone, setCheckingPhone] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [phoneResult, setPhoneResult] = useState<SinglePhoneResult | null>(null);

  // Rename Contact modal
  const [renaming, setRenaming] = useState<{ peerUid: string; originalName: string; username: string } | null>(null);
  const [aliasDraft, setAliasDraft] = useState('');

  const nativeSupported = hasNativeContactsBridge();
  const apiSupported = supportsContactPickerApi();

  // Check if user already granted contact_discovery consent previously so returning users don't re-tick
  useEffect(() => {
    if (!uid) return;
    let active = true;
    fetchConsentHistory(uid)
      .then((records) => {
        if (!active) return;
        const latest = getLatestConsentMap(records);
        if (latest.contact_discovery?.status === 'granted') {
          setConsentPreviouslyGranted(true);
          setContactConsent(true);
        }
      })
      .catch(() => {
        // Leave unchecked on fetch failure
      });
    return () => {
      active = false;
    };
  }, [uid]);

  const ensureConsentRecorded = async () => {
    if (!uid || consentPreviouslyGranted) return;
    try {
      await recordConsentEvent({
        uid,
        purposeId: 'contact_discovery',
        status: 'granted',
        action: 'grant',
        method: 'contacts_prompt',
      });
      setConsentPreviouslyGranted(true);
    } catch {
      // Do not block local lookup if audit log write fails transiently
    }
  };

  const runBatchMatch = async (rawItems: Array<{ name: string; phones: string[] }>) => {
    setSyncProgress({ checked: 0, total: 0, found: 0 });
    setLastSummary(null);
    setUnmatchedPreview([]);
    try {
      const result = await matchContactsAgainstPhoneIndex(
        rawItems,
        uid,
        phoneCountryCode,
        (prog) => setSyncProgress(prog),
      );
      if (result.matched.length > 0) {
        mergeMatches(result.matched, true);
        // Save phonebook display names as local aliases automatically when user hasn't customized one
        for (const m of result.matched) {
          if (m.localName && !aliases[m.uid]) {
            saveAlias(m.uid, m.localName);
          }
        }
      } else {
        mergeMatches([], true);
      }
      setUnmatchedPreview(result.unmatched.slice(0, 40));
      setLastSummary({
        checked: result.checkedCount,
        found: result.matched.length,
        truncated: result.truncated,
      });

      if (result.checkedCount === 0) {
        showToast('No valid phone numbers were found to check.', 'info');
      } else if (result.matched.length > 0) {
        showToast(
          `Found ${result.matched.length} contact${result.matched.length === 1 ? '' : 's'} registered on HAXCHAT!`,
          'success',
        );
      } else {
        showToast(`Checked ${result.checkedCount} numbers — none are opted in on HAXCHAT yet.`, 'info');
      }
    } finally {
      setSyncProgress(null);
    }
  };

  const handleCheckSinglePhone = async (e: FormEvent) => {
    e.preventDefault();
    setPhoneError(null);
    setPhoneResult(null);
    const digits = sanitizeLocalPhoneDigits(phoneDigits);
    const vErr = validatePhoneNumber(phoneCountryCode, digits);
    if (vErr) {
      setPhoneError(vErr);
      return;
    }
    const e164 = `${phoneCountryCode}${digits}`;
    setCheckingPhone(true);
    try {
      const phoneHash = await hashPhoneSha256(e164);
      const snap = await getDoc(doc(db, 'phoneIndex', phoneHash));
      if (snap.exists()) {
        const entry = snap.data() as PhoneIndexEntry;
        if (entry.uid && entry.uid !== uid) {
          const discoveredEntry: DiscoveredContact = {
            uid: entry.uid,
            username: entry.username,
            displayName: entry.displayName || entry.username,
            photoURL: entry.photoURL || undefined,
            matchedAt: Date.now(),
          };
          mergeMatches([discoveredEntry], false);
          setPhoneResult({ e164, matchedUser: discoveredEntry });
          showToast('Registered on HAXCHAT! You can message them directly.', 'success');
          return;
        }
      }
      setPhoneResult({ e164 });
      showToast('No opted-in HAXCHAT account found for this number.', 'info');
    } catch {
      setPhoneError('Could not check that phone number right now.');
    } finally {
      setCheckingPhone(false);
    }
  };

  const handlePickContacts = async () => {
    setPickerError(null);
    // 1. Native Android/iOS Capacitor app: read ALL contacts automatically (no selecting!)
    if (nativeSupported) {
      setPickerLoading(true);
      try {
        const res = await fetchAllNativeContacts();
        if (res.status === 'ok') {
          setContactConsent(true);
          await ensureConsentRecorded();
          await runBatchMatch(res.contacts);
          return;
        }
        if (res.status === 'denied') {
          setPickerError('Please allow Contacts permission in your phone settings to auto-scan all contacts.');
          return;
        }
      } finally {
        setPickerLoading(false);
      }
    }

    // 2. Android Chrome / Edge Web Contact Picker API
    const nav = navigator as NavigatorWithContacts;
    if (!apiSupported || !nav.contacts) {
      setPickerError(
        'Device Contact Picker is supported on Android Chrome/Edge. Use Import .vcf File or Paste Multiple Numbers below on this browser.',
      );
      return;
    }
    setPickerLoading(true);
    try {
      const picked = await nav.contacts.select(['name', 'tel'], { multiple: true });
      if (picked.length === 0) return;
      setContactConsent(true);
      await ensureConsentRecorded();
      const rawItems = picked.map((item) => ({
        name: item.name?.[0] || 'Contact',
        phones: item.tel || [],
      }));
      await runBatchMatch(rawItems);
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setPickerError(getBrowserPermissionRecoveryGuide('contacts'));
      } else {
        setPickerError('Contact selection was cancelled or unavailable on this device.');
      }
    } finally {
      setPickerLoading(false);
    }
  };

  const handleBulkPasteScan = async (e: FormEvent) => {
    e.preventDefault();
    setPickerError(null);
    const parsed = parseBulkPhoneText(bulkNumbersText);
    if (parsed.length === 0) {
      setPickerError('Paste at least one phone number (one per line or comma-separated).');
      return;
    }
    setPickerLoading(true);
    try {
      setContactConsent(true);
      await ensureConsentRecorded();
      await runBatchMatch(parsed);
      setBulkNumbersText('');
    } finally {
      setPickerLoading(false);
    }
  };

  const handleVcfFileSelected = async (e: ChangeEvent<HTMLInputElement>) => {
    setPickerError(null);
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) {
      setPickerError('Please choose a .vcf file smaller than 10 MB.');
      return;
    }
    setPickerLoading(true);
    try {
      const text = await file.text();
      const parsed = parseVcfContacts(text, 2000);
      if (parsed.length === 0) {
        setPickerError('No contacts with phone numbers were found inside that .vcf file.');
        return;
      }
      setContactConsent(true);
      await ensureConsentRecorded();
      await runBatchMatch(parsed);
    } catch {
      setPickerError('Could not read that contact file. Make sure it is a valid .vcf export.');
    } finally {
      setPickerLoading(false);
    }
  };

  const handleMessageDiscovered = (c: DiscoveredContact) => {
    if (c.localName && !aliases[c.uid]) {
      saveAlias(c.uid, c.localName);
    }
    navigate(`/app/chats?start=${encodeURIComponent(c.username)}`);
  };

  const openRename = (c: DiscoveredContact) => {
    setRenaming({
      peerUid: c.uid,
      originalName: c.displayName,
      username: c.username,
    });
    setAliasDraft(aliases[c.uid] || c.localName || c.displayName);
  };

  const handleSaveRename = (e: FormEvent) => {
    e.preventDefault();
    if (!renaming) return;
    saveAlias(renaming.peerUid, aliasDraft);
    showToast(`Name saved locally for @${renaming.username}.`, 'success');
    setRenaming(null);
  };

  const handleInvite = async (name: string) => {
    const url = `https://haxchat.nileshbarela.site/u/${profile?.username || ''}`;
    const text = `Join me on HAXCHAT by HackifyPro: ${url}`;
    try {
      if (navigator.share) {
        await navigator.share({ title: 'Invite to HAXCHAT', text, url });
      } else {
        await navigator.clipboard.writeText(text);
        showToast(`Invite message for ${name} copied.`, 'success');
      }
    } catch {
      try {
        await navigator.clipboard.writeText(text);
        showToast(`Invite message for ${name} copied.`, 'success');
      } catch {
        showToast('Could not copy invite link.', 'error');
      }
    }
  };

  const handleClearSaved = () => {
    clearAll();
    setUnmatchedPreview([]);
    setLastSummary(null);
    showToast('Cleared saved registered contacts from this device.', 'info');
  };

  const renderDiscoveredRow = (c: DiscoveredContact) => {
    const shownName = resolveName(c.uid, c.localName || c.displayName);
    const showAccountName =
      c.displayName && shownName.toLowerCase() !== c.displayName.toLowerCase();

    return (
      <li key={c.uid} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Avatar name={shownName} photoURL={c.photoURL} size="sm" />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <p className="truncate text-sm font-semibold text-[var(--text)]">{shownName}</p>
              <span className="inline-flex items-center gap-1 rounded-full bg-[var(--accent)]/15 px-2 py-0.5 text-[10px] font-semibold text-[var(--accent)]">
                <BadgeCheck className="h-3 w-3" aria-hidden="true" />
                On HAXCHAT
              </span>
            </div>
            <p className="truncate text-xs text-[var(--text-muted)]">
              @{c.username}
              {showAccountName ? ` · Account: ${c.displayName}` : ''}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => openRename(c)}
            aria-label={`Rename ${shownName}`}
            title="Rename contact locally"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--accent)]"
          >
            <Edit3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() =>
              navigate(`/app/calls?target=${encodeURIComponent(c.username)}&type=voice`)
            }
            aria-label={`Call ${shownName}`}
            title="Voice call"
            className="inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:border-[var(--accent)] hover:text-[var(--text)]"
          >
            <Phone className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleMessageDiscovered(c)}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-xs font-semibold text-[var(--accent-fg)]"
          >
            <MessageSquare className="h-3.5 w-3.5" /> Message
          </button>
        </div>
      </li>
    );
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <button
          type="button"
          onClick={() => navigate('/app/contacts')}
          aria-label="Back to Contacts"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <div>
          <h1 className="font-display text-lg font-bold tracking-tight">Find Contacts</h1>
          <p className="text-xs text-[var(--text-muted)]">
            Sync once to see saved contacts registered on HAXCHAT
          </p>
        </div>
      </header>

      <div className="mx-auto w-full max-w-2xl space-y-6 p-4 sm:p-6">
        {/* Saved Discovered Contacts — stays visible without re-selecting */}
        {discovered.length > 0 && (
          <section className="rounded-2xl border border-[var(--accent)]/30 bg-[var(--surface)] p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-bold text-[var(--text)]">
                  Registered on HAXCHAT ({discovered.length})
                </h2>
                <p className="text-xs text-[var(--text-muted)]">
                  Saved locally on this device so you can connect anytime without re-selecting.
                  {lastSyncAt ? ` Last synced ${formatSyncTime(lastSyncAt)}.` : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={handleClearSaved}
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-muted)] hover:border-[var(--danger)] hover:text-[var(--danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                Clear
              </button>
            </div>
            <ul className="mt-3 divide-y divide-[var(--border-subtle)]">
              {discovered.map((c) => renderDiscoveredRow(c))}
            </ul>
          </section>
        )}

        {/* Sync All Contacts (Select All once OR Import .vcf) */}
        <section className="space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5 sm:p-6">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <div className="text-xs leading-relaxed text-[var(--text-muted)]">
              <h2 className="font-display text-base font-bold text-[var(--text)]">
                Sync Your Phone Contacts
              </h2>
              <p className="mt-1">
                Every number is hashed privately in your browser (SHA-256) and matched against opted-in HAXCHAT accounts.
                Only registered friends are saved on your device — raw phone numbers and non-users are{' '}
                <strong className="text-[var(--text)]">never uploaded or stored</strong>.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3 text-xs leading-relaxed text-[var(--text-muted)]">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--accent)]" aria-hidden="true" />
            <span>
              {nativeSupported ? (
                <>
                  <strong className="text-[var(--text)]">Auto-sync enabled:</strong> Tap Sync All Contacts once to scan your full phonebook automatically — no selecting one by one.
                </>
              ) : (
                <>
                  Browsers don&apos;t allow reading your phonebook silently in the background.{' '}
                  <strong className="text-[var(--text)]">
                    {apiSupported
                      ? 'Tap "Select All" once inside your phone’s contact picker'
                      : 'Import a .vcf contact file or paste multiple numbers'}
                  </strong>{' '}
                  — up to 2,000 numbers are checked at once and registered accounts stay listed automatically.
                </>
              )}
            </span>
          </div>

          {pickerError && (
            <p role="alert" className="rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]">
              {pickerError}
            </p>
          )}

          <input
            ref={vcfInputRef}
            type="file"
            accept=".vcf,text/vcard,text/x-vcard"
            onChange={(e) => void handleVcfFileSelected(e)}
            className="hidden"
          />

          <div className="flex flex-wrap gap-2">
            {(nativeSupported || apiSupported) && (
              <button
                type="button"
                onClick={() => void handlePickContacts()}
                disabled={pickerLoading}
                className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-50"
              >
                <UserPlus className="h-4 w-4" aria-hidden="true" />
                {pickerLoading ? 'Scanning…' : 'Sync All Contacts'}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setPickerError(null);
                vcfInputRef.current?.click();
              }}
              disabled={pickerLoading}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 text-xs font-semibold disabled:opacity-50 ${
                nativeSupported || apiSupported
                  ? 'border border-[var(--border)] hover:border-[var(--accent)] hover:bg-[var(--surface-2)]'
                  : 'bg-[var(--accent)] text-[var(--accent-fg)]'
              }`}
            >
              <FileUp className="h-4 w-4" aria-hidden="true" />
              Import .vcf Contacts
            </button>
            <button
              type="button"
              onClick={() => void handleInvite('your friend')}
              className="inline-flex min-h-[42px] items-center gap-2 rounded-xl border border-[var(--border)] px-4 text-xs font-semibold hover:bg-[var(--surface-2)]"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" /> Invite via Link
            </button>
          </div>

          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            {contactConsent || consentPreviouslyGranted
              ? 'Contact discovery permission is active. '
              : 'By syncing, you allow private SHA-256 matching of your chosen contacts. '}
            Manage anytime in{' '}
            <Link to="/app/settings/permissions" className="text-[var(--accent)] hover:underline">
              Settings → Permissions
            </Link>
            . Only accounts that enabled phone discovery in Onboarding/Settings can be matched.
          </p>

          <form onSubmit={(e) => void handleBulkPasteScan(e)} className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
            <label htmlFor="bulk-numbers-input" className="block text-xs font-semibold text-[var(--text)]">
              Or paste multiple numbers at once
            </label>
            <textarea
              id="bulk-numbers-input"
              rows={3}
              value={bulkNumbersText}
              onChange={(e) => setBulkNumbersText(e.target.value)}
              placeholder={'Rahul 9876543210\n+919123456789\nAmit 9988776655'}
              className="w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] p-3 font-mono-tabular text-xs focus:border-[var(--accent)] focus:outline-none"
            />
            <button
              type="submit"
              disabled={pickerLoading || !bulkNumbersText.trim()}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-xs font-semibold hover:border-[var(--accent)] disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" aria-hidden="true" />
              Check All Pasted Numbers
            </button>
          </form>

          {syncProgress && syncProgress.total > 0 && (
            <div className="space-y-1.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3">
              <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
                <span>
                  Checking {syncProgress.checked} / {syncProgress.total} contacts…
                </span>
                <span className="font-semibold text-[var(--accent)]">
                  {syncProgress.found} on HAXCHAT
                </span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-2)]">
                <div
                  className="h-full bg-[var(--accent)] transition-all duration-150"
                  style={{
                    width: `${Math.min(100, Math.round((syncProgress.checked / syncProgress.total) * 100))}%`,
                  }}
                />
              </div>
            </div>
          )}

          {lastSummary && (
            <p className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3.5 py-2.5 text-xs text-[var(--text-muted)]">
              Checked <strong className="text-[var(--text)]">{lastSummary.checked}</strong> unique number
              {lastSummary.checked === 1 ? '' : 's'} — found{' '}
              <strong className="text-[var(--accent)]">{lastSummary.found}</strong> registered on HAXCHAT.
              {lastSummary.truncated ? ' (First 2,000 unique numbers checked per sync.)' : ''}
            </p>
          )}

          {unmatchedPreview.length > 0 && (
            <div className="border-t border-[var(--border-subtle)] pt-4">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                Not on HAXCHAT Yet ({unmatchedPreview.length}) — not stored
              </h3>
              <ul className="mt-2 divide-y divide-[var(--border-subtle)]">
                {unmatchedPreview.map((u) => (
                  <li key={u.e164} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-[var(--text)]">{u.name}</p>
                      <p className="truncate text-xs text-[var(--text-muted)]">Invite to join HAXCHAT</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleInvite(u.name)}
                      className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                    >
                      <Copy className="h-3.5 w-3.5" /> Invite
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>

        {/* Direct Phone Number Check — works on desktop & mobile */}
        <section className="space-y-3 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          <div className="flex items-center gap-2">
            <Phone className="h-4 w-4 text-[var(--accent)]" aria-hidden="true" />
            <h2 className="font-display text-base font-bold">Check Single Phone Number</h2>
          </div>
          <p className="text-xs text-[var(--text-muted)]">
            Enter a mobile number to check if they are on HAXCHAT and message them right away.
          </p>
          <form onSubmit={handleCheckSinglePhone} className="flex flex-col gap-2 sm:flex-row">
            <div className="flex flex-1 gap-2">
              <select
                aria-label="Country code"
                value={phoneCountryCode}
                onChange={(e) => setPhoneCountryCode(e.target.value)}
                className="min-h-[44px] rounded-xl border border-[var(--border)] bg-[var(--bg)] px-2.5 text-sm"
              >
                {SUPPORTED_COUNTRY_CODES.map((c) => (
                  <option key={c.code} value={c.code}>{c.code}</option>
                ))}
              </select>
              <input
                type="tel"
                inputMode="numeric"
                value={phoneDigits}
                onChange={(e) => setPhoneDigits(sanitizeLocalPhoneDigits(e.target.value))}
                placeholder={phoneCountryCode === '+91' ? '10-digit mobile number' : 'Phone number'}
                className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 font-mono-tabular text-sm focus:border-[var(--accent)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={checkingPhone}
              className="min-h-[44px] shrink-0 rounded-xl bg-[var(--accent)] px-5 text-xs font-semibold text-[var(--accent-fg)] disabled:opacity-50"
            >
              {checkingPhone ? 'Checking…' : 'Check Number'}
            </button>
          </form>
          {phoneError && (
            <p role="alert" className="rounded-lg bg-[var(--danger-bg)] px-3 py-2 text-xs text-[var(--danger)]">
              {phoneError}
            </p>
          )}
          {phoneResult && (
            <ul className="divide-y divide-[var(--border-subtle)] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] px-3.5">
              {phoneResult.matchedUser ? (
                renderDiscoveredRow(phoneResult.matchedUser)
              ) : (
                <li className="flex items-center justify-between gap-3 py-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-[var(--text)]">
                      {phoneResult.e164}
                    </p>
                    <p className="truncate text-xs text-[var(--text-muted)]">Not on HAXCHAT yet</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleInvite(phoneResult.e164)}
                    className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-xl border border-[var(--border)] px-3 text-xs font-semibold hover:border-[var(--accent)]"
                  >
                    <Copy className="h-3.5 w-3.5" /> Invite
                  </button>
                </li>
              )}
            </ul>
          )}
        </section>

        {/* Manual @username lookup */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = handleInput.trim().replace(/^@+/, '');
            if (clean) navigate(`/app/profile/${encodeURIComponent(clean)}`);
          }}
          className="flex gap-2"
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={handleInput}
              onChange={(e) => setHandleInput(e.target.value)}
              placeholder="Or search directly by @username…"
              className="min-h-[44px] w-full rounded-xl border border-[var(--border)] bg-[var(--surface)] pl-10 pr-4 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="min-h-[44px] rounded-xl bg-[var(--surface-2)] px-4 text-sm font-semibold hover:border-[var(--accent)]"
          >
            Find
          </button>
        </form>
      </div>

      {/* Rename Contact Modal */}
      {renaming && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleSaveRename}
            role="dialog"
            aria-modal="true"
            className="w-full max-w-sm space-y-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-6"
          >
            <div>
              <h2 className="font-display text-lg font-bold">Rename Contact</h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                Only visible to you on your HAXCHAT account. Original: {renaming.originalName} (@{renaming.username})
              </p>
            </div>
            <input
              type="text"
              autoFocus
              maxLength={60}
              value={aliasDraft}
              onChange={(e) => setAliasDraft(e.target.value)}
              placeholder="Enter custom name…"
              className="min-h-[42px] w-full rounded-xl border border-[var(--border)] bg-[var(--bg)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
            />
            <div className="flex flex-wrap justify-end gap-2">
              {aliases[renaming.peerUid] && (
                <button
                  type="button"
                  onClick={() => {
                    clearAlias(renaming.peerUid);
                    showToast('Reset to original account name.', 'info');
                    setRenaming(null);
                  }}
                  className="mr-auto min-h-[38px] rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text)]"
                >
                  Reset
                </button>
              )}
              <button
                type="button"
                onClick={() => setRenaming(null)}
                className="min-h-[38px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="min-h-[38px] rounded-xl bg-[var(--accent)] px-4 text-xs font-semibold text-[var(--accent-fg)]"
              >
                Save Name
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
