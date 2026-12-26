import {
  Bell,
  Camera,
  CheckCircle2,
  Contact,
  Loader2,
  Mic,
  ShieldCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  PERMISSION_CATALOG,
  formatPermissionStateLabel,
  getBrowserPermissionRecoveryGuide,
  markPermissionsPromptDismissedThisSession,
  markPermissionsSetupCompleted,
  queryAllPermissions,
  requestSinglePermission,
  type AppPermissionName,
  type AppPermissionState,
} from '../lib/permissions';
import { setGlobalNotificationsEnabled } from '../lib/preferences';

interface PermissionsPromptModalProps {
  uid: string;
  open: boolean;
  onClose: () => void;
  onUpdated?: (states: Record<AppPermissionName, AppPermissionState>) => void;
  onlyPermission?: AppPermissionName;
  onlyPermissions?: AppPermissionName[];
}

const PERM_ICONS: Record<AppPermissionName, typeof Bell> = {
  notifications: Bell,
  microphone: Mic,
  camera: Camera,
  contacts: Contact,
};

export function PermissionsPromptModal({
  uid,
  open,
  onClose,
  onUpdated,
  onlyPermission,
  onlyPermissions,
}: PermissionsPromptModalProps) {
  const [states, setStates] = useState<Record<AppPermissionName, AppPermissionState>>({
    notifications: 'not_requested',
    microphone: 'not_requested',
    camera: 'not_requested',
    contacts: 'not_requested',
  });
  const [loadingInitial, setLoadingInitial] = useState(false);
  const [requesting, setRequesting] = useState<AppPermissionName | 'all' | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoadingInitial(true);
    try {
      const next = await queryAllPermissions(uid);
      setStates(next);
      onUpdated?.(next);
    } finally {
      setLoadingInitial(false);
    }
  }, [uid, onUpdated]);

  useEffect(() => {
    if (!open) return;
    setFeedback(null);
    void refresh();
  }, [open, refresh]);

  if (!open) return null;

  const handleRequestOne = async (name: AppPermissionName) => {
    setFeedback(null);
    setRequesting(name);
    try {
      const result = await requestSinglePermission(name, uid);
      if (name === 'notifications' && result === 'granted') {
        setGlobalNotificationsEnabled(true);
      }
      const next = await queryAllPermissions(uid);
      next[name] = result;
      setStates(next);
      onUpdated?.(next);
      if (result === 'denied') {
        setFeedback(getBrowserPermissionRecoveryGuide(name));
      } else if (result === 'unsupported' && name === 'contacts') {
        setFeedback('Device Contact Picker is only supported on compatible mobile browsers like Android Chrome.');
      }
    } finally {
      setRequesting(null);
    }
  };

  const allowedList: AppPermissionName[] | null =
    onlyPermissions && onlyPermissions.length > 0
      ? onlyPermissions
      : onlyPermission
        ? [onlyPermission]
        : null;

  const visibleCatalog = allowedList
    ? PERMISSION_CATALOG.filter((m) => allowedList.includes(m.name))
    : PERMISSION_CATALOG;

  const handleAllowAll = async () => {
    setFeedback(null);
    setRequesting('all');
    try {
      const next: Record<AppPermissionName, AppPermissionState> = { ...states };
      const order: AppPermissionName[] = allowedList
        ? allowedList
        : ['notifications', 'microphone', 'camera', 'contacts'];
      for (const perm of order) {
        if (next[perm] === 'granted' || next[perm] === 'unsupported') continue;
        const result = await requestSinglePermission(perm, uid);
        if (perm === 'notifications' && result === 'granted') {
          setGlobalNotificationsEnabled(true);
        }
        next[perm] = result;
        setStates({ ...next });
      }
      onUpdated?.(next);
      const deniedList = order.filter((p) => next[p] === 'denied');
      if (deniedList.length === 0) {
        markPermissionsSetupCompleted(uid);
        setFeedback('All available permissions have been checked.');
        window.setTimeout(() => onClose(), 550);
      } else {
        setFeedback(
          `Blocked: ${deniedList.join(', ')}. You can allow them anytime from your browser site settings.`,
        );
      }
    } finally {
      setRequesting(null);
    }
  };

  const handleLater = () => {
    markPermissionsPromptDismissedThisSession(uid);
    if (visibleCatalog.every((m) => states[m.name] === 'granted' || states[m.name] === 'unsupported')) {
      markPermissionsSetupCompleted(uid);
    }
    onClose();
  };

  const allResolved = visibleCatalog.every(
    (m) => states[m.name] === 'granted' || states[m.name] === 'unsupported',
  );

  const isSingleContacts = allowedList?.length === 1 && allowedList[0] === 'contacts';
  const isNotifsAndContacts =
    allowedList?.length === 2 &&
    allowedList.includes('notifications') &&
    allowedList.includes('contacts');

  return (
    <div className="fixed inset-0 z-[105] flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="haxchat-perms-title"
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] shadow-2xl"
      >
        {/* Header */}
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-start gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[var(--accent)]/15 text-[var(--accent)]">
              <ShieldCheck className="h-5 w-5" aria-hidden="true" />
            </span>
            <div>
              <h2 id="haxchat-perms-title" className="font-display text-lg font-bold leading-snug">
                {isSingleContacts
                  ? 'Allow Contacts Permission'
                  : isNotifsAndContacts
                    ? 'Enable Notifications & Contacts'
                    : 'Enable App Permissions'}
              </h2>
              <p className="mt-0.5 text-xs text-[var(--text-muted)]">
                {isSingleContacts
                  ? 'Find friends who already use HAXCHAT by phone number and message them directly. Other permissions stay optional in Settings.'
                  : isNotifsAndContacts
                    ? 'Get popup message & call notifications directly on your phone, and find friends by phone number. Mic & Camera stay optional in Settings.'
                    : 'Allow notifications, audio, video, and contacts for full HAXCHAT calling and alerts.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={handleLater}
            aria-label="Close permissions prompt"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--surface-2)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Permission rows */}
        <div className="flex-1 space-y-2.5 overflow-y-auto px-5 py-4">
          {visibleCatalog.map((meta) => {
            const Icon = PERM_ICONS[meta.name];
            const st = states[meta.name];
            const isBusy = requesting === meta.name || (requesting === 'all' && st === 'not_requested');
            return (
              <div
                key={meta.name}
                className="flex items-start justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg)] p-3.5"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                      st === 'granted'
                        ? 'bg-[var(--accent)]/15 text-[var(--accent)]'
                        : st === 'denied'
                          ? 'bg-[var(--danger-bg)] text-[var(--danger)]'
                          : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                    }`}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[var(--text)]">{meta.label}</p>
                    <p className="mt-0.5 text-xs leading-relaxed text-[var(--text-muted)]">
                      {meta.purpose}
                    </p>
                    <p
                      className={`mt-1 font-mono-tabular text-[11px] font-semibold ${
                        st === 'granted'
                          ? 'text-[var(--accent)]'
                          : st === 'denied'
                            ? 'text-[var(--danger)]'
                            : 'text-[var(--text-muted)]'
                      }`}
                    >
                      {loadingInitial ? 'Checking…' : formatPermissionStateLabel(st)}
                    </p>
                  </div>
                </div>

                {st === 'granted' ? (
                  <CheckCircle2 className="mt-2 h-5 w-5 shrink-0 text-[var(--accent)]" aria-label="Allowed" />
                ) : st === 'unsupported' ? (
                  <span className="mt-1 shrink-0 rounded-lg border border-[var(--border)] px-2.5 py-1 text-[10px] font-semibold text-[var(--text-muted)]">
                    N/A
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={requesting !== null}
                    onClick={() => void handleRequestOne(meta.name)}
                    className="mt-0.5 inline-flex min-h-[34px] shrink-0 items-center justify-center gap-1 rounded-lg bg-[var(--accent)]/15 px-3 text-xs font-semibold text-[var(--accent)] transition hover:bg-[var(--accent)]/25 disabled:opacity-50"
                  >
                    {isBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : st === 'denied' ? 'Retry' : 'Allow'}
                  </button>
                )}
              </div>
            );
          })}

          {feedback && (
            <p
              role="status"
              className="rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--text)]"
            >
              {feedback}
            </p>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex shrink-0 flex-col-reverse gap-2 border-t border-[var(--border-subtle)] px-5 py-4 sm:flex-row sm:justify-end">
          <button
            type="button"
            disabled={requesting !== null}
            onClick={handleLater}
            className="min-h-[42px] rounded-xl border border-[var(--border)] px-4 text-xs font-semibold text-[var(--text-muted)] transition hover:bg-[var(--surface-2)] hover:text-[var(--text)] disabled:opacity-50"
          >
            {allResolved ? 'Done' : 'Maybe Later'}
          </button>
          {!allResolved && (
            <button
              type="button"
              disabled={requesting !== null}
              onClick={() => void handleAllowAll()}
              className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-5 text-xs font-bold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {requesting === 'all' && <Loader2 className="h-4 w-4 animate-spin" />}
              {isSingleContacts
                ? 'Allow Contacts'
                : isNotifsAndContacts
                  ? 'Allow Both'
                  : 'Allow All Permissions'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
