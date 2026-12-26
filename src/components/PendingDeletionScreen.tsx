import { Clock, LifeBuoy, Loader2, RotateCcw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useToast } from '../contexts/ToastContext';
import type { UserPublicProfile } from '../lib/types';
import { toDateSafe, toMillisSafe } from '../lib/validation';
import { HaxchatLogo } from './HaxchatLogo';

interface PendingDeletionScreenProps {
  profile: UserPublicProfile;
}

function formatRemaining(ms: number): string {
  const clamped = Math.max(0, ms);
  const totalSeconds = Math.floor(clamped / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return [hours, minutes, seconds].map((n) => String(n).padStart(2, '0')).join(':');
}

export function PendingDeletionScreen({ profile }: PendingDeletionScreenProps) {
  const { withdrawAccountDeletion, deleteAccount } = useAuth();
  const { showToast } = useToast();

  const scheduledMs = useMemo(
    () => toMillisSafe(profile.deletionScheduledFor),
    [profile.deletionScheduledFor],
  );
  const scheduledDate = useMemo(
    () => toDateSafe(profile.deletionScheduledFor),
    [profile.deletionScheduledFor],
  );

  const [remainingMs, setRemainingMs] = useState(() => Math.max(0, scheduledMs - Date.now()));
  const [withdrawing, setWithdrawing] = useState(false);
  const [finalizing, setFinalizing] = useState(false);
  const [finalizeError, setFinalizeError] = useState<string | null>(null);
  const autoAttemptedRef = useRef(false);

  useEffect(() => {
    setRemainingMs(Math.max(0, scheduledMs - Date.now()));
    const timer = window.setInterval(() => {
      setRemainingMs(Math.max(0, scheduledMs - Date.now()));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [scheduledMs]);

  useEffect(() => {
    if (!scheduledMs || remainingMs > 0 || autoAttemptedRef.current || withdrawing) return;
    autoAttemptedRef.current = true;
    setFinalizing(true);
    setFinalizeError(null);
    void deleteAccount(undefined, { skipReauth: true }).catch((err) => {
      setFinalizing(false);
      setFinalizeError(
        err instanceof Error
          ? err.message
          : 'Please contact support or sign in again to finish removing your login account.',
      );
    });
  }, [remainingMs, scheduledMs, deleteAccount, withdrawing]);

  const handleWithdraw = async () => {
    setWithdrawing(true);
    setFinalizeError(null);
    try {
      await withdrawAccountDeletion();
      showToast('Account deletion cancelled. Welcome back!', 'success');
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : 'Could not cancel account deletion.',
        'error',
      );
    } finally {
      setWithdrawing(false);
    }
  };

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-[var(--bg)] p-4 text-[var(--text)]">
      <div className="w-full max-w-md rounded-2xl border border-amber-500/35 bg-[var(--surface)] p-6 text-center shadow-xl sm:p-7">
        <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-full border border-[var(--accent)]/40 bg-[#091815]">
          <HaxchatLogo size={34} />
        </div>

        <h1 className="mt-4 font-display text-xl font-bold tracking-tight text-[var(--text)]">
          Account Scheduled for Deletion
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[var(--text-muted)]">
          Your HAXCHAT account (<strong className="text-[var(--text)]">@{profile.username}</strong>) is scheduled to be permanently deleted in 24 hours.
        </p>

        <div className="mt-5 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3.5">
          <div className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-400">
            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
            {finalizing ? 'Deleting Account…' : 'Time Remaining'}
          </div>
          <p
            aria-live="polite"
            className="mt-1 font-mono-tabular text-3xl font-extrabold tracking-tight text-[var(--text)]"
          >
            {finalizing ? (
              <span className="inline-flex items-center gap-2 text-lg">
                <Loader2 className="h-5 w-5 animate-spin text-amber-400" aria-hidden="true" />
                Finalizing deletion…
              </span>
            ) : (
              formatRemaining(remainingMs)
            )}
          </p>
          {scheduledDate && remainingMs > 0 && (
            <p className="mt-1 text-[11px] text-[var(--text-muted)]">
              Auto-deletes on {scheduledDate.toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
            </p>
          )}
        </div>

        {finalizeError && (
          <p
            role="alert"
            className="mt-4 rounded-xl border border-[var(--danger)]/40 bg-[var(--danger-bg)] px-3.5 py-2.5 text-xs text-[var(--danger)]"
          >
            {finalizeError}
          </p>
        )}

        {/* Strictly two actions: Contact Help and Withdraw Delete Account */}
        <div className="mt-6 flex flex-col gap-3">
          <Link
            to="/app/help"
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[var(--accent)] px-4 text-sm font-semibold text-[var(--accent-fg)] transition hover:bg-[var(--accent-hover)]"
          >
            <LifeBuoy className="h-4 w-4" aria-hidden="true" />
            Contact Help
          </Link>
          <button
            type="button"
            disabled={withdrawing || finalizing}
            onClick={() => void handleWithdraw()}
            className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[var(--border)] bg-[var(--surface-2)] px-4 text-sm font-semibold text-[var(--text)] transition hover:bg-[var(--border)]/40 disabled:opacity-50"
          >
            {withdrawing ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="h-4 w-4 text-[#1CD8AD]" aria-hidden="true" />
            )}
            {withdrawing ? 'Cancelling Deletion…' : 'Withdraw Delete Account'}
          </button>
        </div>

        <p className="mt-4 text-[11px] text-[var(--text-muted)]">
          HAXCHAT · A product of HackifyPro
        </p>
      </div>
    </div>
  );
}
