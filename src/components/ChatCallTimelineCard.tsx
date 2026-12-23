import { Phone, PhoneIncoming, PhoneMissed, PhoneOff, PhoneOutgoing, Video } from 'lucide-react';
import type { CallLogMeta } from '../lib/preferences';
import { formatCallDuration } from '../lib/validation';

function formatClock(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return '';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function formatDayShort(ms?: number): string {
  if (!ms || !Number.isFinite(ms)) return '';
  const d = new Date(ms);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return 'Today';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function ChatCallTimelineCard({
  log,
  currentUid,
  onCallBack,
}: {
  log: CallLogMeta;
  currentUid: string;
  onCallBack: (callType: 'voice' | 'video') => void;
}) {
  const isOutgoing = log.callerUid === currentUid;
  const isVideo = log.callType === 'video';
  const isMissed = log.status === 'missed' && !isOutgoing;
  const isRejected = log.status === 'rejected';
  const isNoAnswer = (log.status === 'missed' && isOutgoing) || (isRejected && isOutgoing);
  const isActive = log.status === 'ringing' || log.status === 'accepted';

  let title = isVideo ? 'Video call' : 'Voice call';
  let bubbleClasses = isOutgoing
    ? 'border-[#39E879]/35 bg-[#10261D] text-[#F2F7F4]'
    : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]';
  let iconBgClasses = isOutgoing ? 'bg-[#39E879]/18 text-[#39E879]' : 'bg-[var(--accent)]/15 text-[var(--accent)]';
  let Icon = isOutgoing ? PhoneOutgoing : PhoneIncoming;

  if (isMissed) {
    title = isVideo ? 'Missed video call' : 'Missed voice call';
    bubbleClasses = 'border-[var(--danger)]/40 bg-[var(--danger-bg)] text-[var(--text)]';
    iconBgClasses = 'bg-[var(--danger)]/20 text-[var(--danger)]';
    Icon = PhoneMissed;
  } else if (isRejected || isNoAnswer) {
    title = isOutgoing
      ? isRejected
        ? `Declined ${isVideo ? 'video' : 'voice'} call`
        : `No answer (${isVideo ? 'video' : 'voice'})`
      : `Declined ${isVideo ? 'video' : 'voice'} call`;
    bubbleClasses = isOutgoing
      ? 'border-amber-500/40 bg-[#1B1D14] text-[#F2F7F4]'
      : 'border-amber-500/40 bg-amber-500/10 text-[var(--text)]';
    iconBgClasses = 'bg-amber-500/20 text-amber-400';
    Icon = PhoneOff;
  } else if (isActive) {
    title = log.status === 'accepted'
      ? `Ongoing ${isVideo ? 'video' : 'voice'} call`
      : `Calling (${isVideo ? 'video' : 'voice'})…`;
    Icon = isVideo ? Video : Phone;
  }

  const startStr = formatClock(log.startedAtMs);
  const endStr = formatClock(log.endedAtMs);
  const dayStr = formatDayShort(log.startedAtMs);

  const details: string[] = [];
  details.push(isOutgoing ? 'Outgoing' : 'Incoming');
  if (log.durationSeconds > 0) details.push(formatCallDuration(log.durationSeconds));
  if (startStr) details.push(`Started ${startStr}`);
  if (endStr) details.push(`Cut ${endStr}`);
  const subtitle = details.join(' · ');

  return (
    <div className={`my-1.5 flex w-full ${isOutgoing ? 'justify-end' : 'justify-start'}`}>
      <button
        type="button"
        onClick={() => onCallBack(log.callType)}
        className={`flex max-w-[88%] items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 text-left transition hover:scale-[1.01] hover:brightness-105 active:scale-[0.99] sm:max-w-[340px] ${bubbleClasses}`}
        title="Tap to call back"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${iconBgClasses}`}>
            <Icon className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold">
              {title}
              {dayStr ? (
                <span className={`ml-1.5 font-normal ${isOutgoing ? 'text-white/60' : 'text-[var(--text-muted)]'}`}>
                  · {dayStr}
                </span>
              ) : null}
            </p>
            <p className={`mt-0.5 truncate font-mono-tabular text-[10px] ${isOutgoing ? 'text-white/65' : 'text-[var(--text-muted)]'}`}>
              {subtitle || (isVideo ? 'Video call' : 'Voice call')}
            </p>
          </div>
        </div>
        <span
          className={`inline-flex h-8 shrink-0 items-center gap-1 rounded-xl border px-2.5 text-[10px] font-bold ${
            isOutgoing
              ? 'border-[#39E879]/40 bg-[#39E879]/15 text-[#39E879]'
              : 'border-[var(--border)] bg-[var(--surface-2)] text-[var(--text)]'
          }`}
        >
          {isVideo ? <Video className="h-3.5 w-3.5" /> : <Phone className="h-3.5 w-3.5" />}
          Call
        </span>
      </button>
    </div>
  );
}
