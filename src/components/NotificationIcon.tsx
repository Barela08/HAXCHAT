import {
  AlertTriangle,
  AtSign,
  BellRing,
  CheckCheck,
  CirclePlay,
  Flag,
  Heart,
  LockKeyhole,
  MailCheck,
  Megaphone,
  MessageCircle,
  MessagesSquare,
  MonitorSmartphone,
  PhoneCall,
  PhoneMissed,
  PhoneOff,
  Reply,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  Video,
} from 'lucide-react';
import type { NotificationEventType, NotificationType } from '../lib/types';

interface IconSpec {
  icon: typeof MessageCircle;
  toneClass: string;
}

const EVENT_ICON_MAP: Record<NotificationEventType, IconSpec> = {
  new_message: { icon: MessageCircle, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  group_message: { icon: MessagesSquare, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  reply: { icon: Reply, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  reaction: { icon: Heart, toneClass: 'text-[#E14B68] bg-[#E14B68]/12' },
  mention: { icon: AtSign, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  delivery_read: { icon: CheckCheck, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  incoming_call: { icon: PhoneCall, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  video_call: { icon: Video, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  missed_call: { icon: PhoneMissed, toneClass: 'text-[var(--danger)] bg-[var(--danger-bg)]' },
  call_ended: { icon: PhoneOff, toneClass: 'text-[var(--text-muted)] bg-[var(--surface-2)]' },
  contact_request: { icon: UserPlus, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  accepted_contact: { icon: UserCheck, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  community_invite: { icon: Users, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  community_join_request: { icon: UserPlus, toneClass: 'text-amber-600 dark:text-amber-400 bg-amber-500/12' },
  community_announcement: { icon: Megaphone, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  community_update: { icon: BellRing, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  new_story: { icon: CirclePlay, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  story_mention: { icon: AtSign, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  security_alert: { icon: ShieldAlert, toneClass: 'text-[var(--danger)] bg-[var(--danger-bg)]' },
  new_login: { icon: MonitorSmartphone, toneClass: 'text-amber-600 dark:text-amber-400 bg-amber-500/12' },
  password_update: { icon: LockKeyhole, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  email_verification: { icon: MailCheck, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  account_protection: { icon: ShieldCheck, toneClass: 'text-[#168C53] dark:text-[#39E879] bg-[#168C53]/12 dark:bg-[#39E879]/12' },
  admin_announcement: { icon: BellRing, toneClass: 'text-[#00A9B8] dark:text-[#00C8D7] bg-[#00A9B8]/12 dark:bg-[#00C8D7]/12' },
  report_update: { icon: Flag, toneClass: 'text-amber-600 dark:text-amber-400 bg-amber-500/12' },
  account_warning: { icon: AlertTriangle, toneClass: 'text-[var(--danger)] bg-[var(--danger-bg)]' },
};

const TYPE_FALLBACK_MAP: Record<NotificationType, NotificationEventType> = {
  message: 'new_message',
  call: 'incoming_call',
  community: 'community_update',
  story: 'new_story',
  security: 'security_alert',
  system: 'admin_announcement',
};

export function NotificationIcon({
  type,
  eventType,
}: {
  type: NotificationType;
  eventType?: NotificationEventType;
}) {
  const key = eventType && EVENT_ICON_MAP[eventType] ? eventType : TYPE_FALLBACK_MAP[type] || 'admin_announcement';
  const spec = EVENT_ICON_MAP[key];
  const Icon = spec.icon;
  return (
    <span
      className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${spec.toneClass}`}
      aria-hidden="true"
    >
      <Icon className="h-[18px] w-[18px]" />
    </span>
  );
}
