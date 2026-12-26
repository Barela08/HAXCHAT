import { collection, deleteDoc, doc, getDoc, onSnapshot, query, serverTimestamp, setDoc } from 'firebase/firestore';
import { ArrowLeft, Ban, ShieldCheck } from 'lucide-react';
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { useConfirm } from '../contexts/ConfirmContext';
import { useToast } from '../contexts/ToastContext';
import { db } from '../lib/firebase';
import type { BlockEntry, UsernameReservation } from '../lib/types';
import { normalizeUsername } from '../lib/validation';

export function BlockedUsersPage() {
  const { user } = useAuth();
  const confirmAction = useConfirm();
  const { showToast } = useToast();
  const [blocks, setBlocks] = useState<BlockEntry[]>([]);
  const [handleInput, setHandleInput] = useState('');
  const [busy, setBusy] = useState(false);
  const uid = user?.uid || '';

  useEffect(() => {
    if (!uid) return;
    const unsub = onSnapshot(query(collection(db, 'users', uid, 'blocks')), (snap) => {
      setBlocks(snap.docs.map((d) => d.data() as BlockEntry));
    });
    return unsub;
  }, [uid]);

  const handleBlockByUsername = async (e: FormEvent) => {
    e.preventDefault();
    if (!uid) return;
    const lower = normalizeUsername(handleInput);
    if (!lower) return;
    setBusy(true);
    try {
      const snap = await getDoc(doc(db, 'usernames', lower));
      if (!snap.exists()) {
        showToast(`No user found with handle @${lower}.`, 'error');
        return;
      }
      const target = snap.data() as UsernameReservation;
      if (target.uid === uid) {
        showToast('You cannot block your own account.', 'error');
        return;
      }
      await setDoc(doc(db, 'users', uid, 'blocks', target.uid), {
        blockerUid: uid,
        blockedUid: target.uid,
        blockedUsername: target.username,
        createdAt: serverTimestamp(),
      });
      setHandleInput('');
      showToast(`Blocked @${target.username}.`, 'success');
    } catch {
      showToast('Could not block that user.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleUnblock = async (entry: BlockEntry) => {
    if (!uid) return;
    const ok = await confirmAction({
      title: `Unblock @${entry.blockedUsername || 'user'}?`,
      message: 'Kya aap is user ko unblock karna chahte hain?',
      confirmLabel: 'Yes, Unblock',
      danger: false,
    });
    if (!ok) return;
    try {
      await deleteDoc(doc(db, 'users', uid, 'blocks', entry.blockedUid));
      showToast(`Unblocked @${entry.blockedUsername || 'user'}.`, 'success');
    } catch {
      showToast('Failed to unblock user.', 'error');
    }
  };

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface)] px-4 py-3.5 sm:px-6">
        <Link
          to="/app/contacts"
          aria-label="Back to Contacts"
          className="flex h-9 w-9 items-center justify-center rounded-xl border border-[var(--border)] text-[var(--text-muted)] hover:bg-[var(--surface-2)]"
        >
          <ArrowLeft className="h-4 w-4" />
        </Link>
        <h1 className="font-display text-lg font-bold tracking-tight">Blocked Users</h1>
      </header>

      <div className="mx-auto w-full max-w-2xl space-y-6 p-4 sm:p-6">
        <form onSubmit={handleBlockByUsername} className="flex gap-2">
          <input
            type="text"
            value={handleInput}
            onChange={(e) => setHandleInput(e.target.value)}
            placeholder="Block user by @username…"
            className="min-h-[44px] flex-1 rounded-xl border border-[var(--border)] bg-[var(--surface)] px-3.5 text-sm focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={busy || !handleInput.trim()}
            className="min-h-[44px] rounded-xl bg-[var(--danger)] px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            Block
          </button>
        </form>

        <section className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-5">
          {blocks.length === 0 ? (
            <div className="py-8 text-center">
              <ShieldCheck className="mx-auto h-10 w-10 text-[var(--accent)]" />
              <p className="mt-3 font-display text-base font-bold">No blocked accounts</p>
              <p className="mt-1 text-sm text-[var(--text-muted)]">
                Accounts you block will appear here and cannot message you in chats.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[var(--border-subtle)]">
              {blocks.map((b) => (
                <li key={b.blockedUid} className="flex items-center justify-between gap-3 py-3">
                  <div className="flex items-center gap-2.5 text-sm">
                    <Ban className="h-4 w-4 text-[var(--danger)]" />
                    <span className="font-medium">@{b.blockedUsername || b.blockedUid.slice(0, 10)}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleUnblock(b)}
                    className="min-h-[36px] rounded-xl border border-[var(--border)] px-3 text-xs font-semibold text-[var(--accent)] hover:bg-[var(--surface-2)]"
                  >
                    Unblock
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
