import type { Timestamp } from 'firebase/firestore';

export type ThemePreference = 'dark' | 'light' | 'system';

export type VisibilityOption = 'everyone' | 'contacts' | 'nobody';

export type StoryAudience = 'everyone' | 'except' | 'only' | 'private';

export interface PrivacySettings {
  onlineVisibility: VisibilityOption;
  lastSeenVisibility: VisibilityOption;
  photoVisibility: VisibilityOption;
  bioVisibility: VisibilityOption;
  phoneVisibility?: 'nobody' | 'contacts';
  storyAudience: StoryAudience;
  storyAllowedUids?: string[];
  storyExcludedUids?: string[];
}

export interface NotificationSettings {
  messages: boolean;
  groupMessages?: boolean;
  calls: boolean;
  communities: boolean;
  stories: boolean;
  contactActivity?: boolean;
  securityAlerts?: boolean;
  promotional?: boolean;
  inApp?: boolean;
  push?: boolean;
  sound?: boolean;
  vibration?: boolean;
  messagePreview?: boolean;
}

export type AccountStatus = 'active' | 'disabled' | 'suspended' | 'banned';

export interface UserPublicProfile {
  uid: string;
  username: string;
  usernameLowercase: string;
  displayName: string;
  photoURL?: string;
  bio?: string;
  accountStatus: AccountStatus;
  adminVerified?: boolean;
  onboardingCompleted?: boolean;
  searchable?: boolean;
  privacySettings?: PrivacySettings;
  isOnline?: boolean;
  lastSeenAt?: Timestamp | null;
  deletionStatus?: 'pending' | 'cancelled' | null;
  deletionRequestedAt?: Timestamp | null;
  deletionScheduledFor?: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface UserPrivateInfo {
  uid: string;
  email: string;
  phoneCountryCode?: string;
  phoneNumber?: string;
  phoneHash?: string;
  phoneVisibility?: 'nobody' | 'contacts';
  notificationSettings?: NotificationSettings;
  e2eeStatus?: 'pending';
  activeSessionId?: string;
  activeSessionUpdatedAt?: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ConsentRecord {
  consentId: string;
  uid: string;
  purposeId:
    | 'core_service_notice'
    | 'age_policy_ack'
    | 'promotional_comms'
    | 'contact_discovery'
    | 'optional_analytics'
    | 'personalized_recommendations';
  noticeVersion: string;
  status: 'granted' | 'withdrawn' | 'not_granted';
  action: 'grant' | 'withdraw' | 'decline';
  method: 'registration_form' | 'google_setup' | 'privacy_settings' | 'contacts_prompt' | 'data_rights';
  timestamp: Timestamp | null;
  withdrawnAt?: Timestamp | null;
}

export type DataRightsRequestType =
  | 'access_export'
  | 'correction'
  | 'completion'
  | 'erasure'
  | 'consent_withdrawal'
  | 'nomination';

export type DataRightsStatus = 'submitted' | 'in_review' | 'completed' | 'rejected';

export interface DataRightsRequest {
  requestId: string;
  uid: string;
  username: string;
  email?: string;
  requestType: DataRightsRequestType;
  details: string;
  status: DataRightsStatus;
  adminNotes?: string;
  reviewedBy?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type GrievanceCategory =
  | 'privacy_issue'
  | 'incorrect_data'
  | 'consent_problem'
  | 'deletion_request'
  | 'security_incident'
  | 'other';

export type GrievanceStatus = 'open' | 'acknowledged' | 'in_review' | 'resolved' | 'closed';

export interface GrievanceResponseEntry {
  authorRole: 'user' | 'admin';
  authorName: string;
  message: string;
  createdAtIso: string;
}

export interface GrievanceRecord {
  grievanceId: string;
  referenceId: string;
  uid: string;
  username: string;
  contactEmail?: string;
  category: GrievanceCategory;
  subject: string;
  description: string;
  status: GrievanceStatus;
  responses?: GrievanceResponseEntry[];
  reviewedBy?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type FeedbackCategory =
  | 'general'
  | 'bug'
  | 'feature'
  | 'design'
  | 'performance'
  | 'other';

export type FeedbackStatus = 'new' | 'reviewed' | 'resolved';

export interface FeedbackRecord {
  feedbackId: string;
  referenceId: string;
  uid: string;
  username: string;
  displayName?: string;
  contactEmail?: string;
  category: FeedbackCategory;
  rating: number;
  subject?: string;
  message: string;
  status: FeedbackStatus;
  adminReply?: string;
  reviewedBy?: string;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type EmailLogCategory =
  | 'welcome'
  | 'otp'
  | 'feedback_ack'
  | 'feedback_reply'
  | 'complaint_ack'
  | 'complaint_update'
  | 'support_reply'
  | 'admin_test'
  | 'admin_custom';

export type EmailLogStatus = 'sent' | 'not_configured' | 'failed';

export interface EmailLogRecord {
  logId: string;
  triggeredByUid: string;
  toEmail: string;
  recipientName?: string;
  category: EmailLogCategory;
  subject: string;
  bodyPreview?: string;
  referenceId?: string;
  status: EmailLogStatus;
  smtpHost?: string;
  messageId?: string;
  errorMessage?: string;
  createdAt: Timestamp | null;
}

export interface PhoneIndexEntry {
  phoneHash: string;
  uid: string;
  username: string;
  displayName: string;
  photoURL?: string;
  updatedAt: Timestamp | null;
}

export interface UsernameReservation {
  uid: string;
  username: string;
  displayName: string;
  photoURL?: string;
  bio?: string;
  searchable: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export type MessageType = 'text' | 'image' | 'video' | 'gif' | 'audio' | 'document' | 'voice' | 'system';

export interface UserChatMeta {
  ownerUid: string;
  conversationId: string;
  peerUid: string;
  peerUsername: string;
  peerDisplayName: string;
  peerPhotoURL?: string;
  lastMessageText?: string;
  lastMessageSenderId?: string;
  lastMessageType?: MessageType;
  unreadCount: number;
  pinned: boolean;
  archived: boolean;
  muted: boolean;
  clearedAt?: Timestamp | null;
  hiddenMessageIds?: string[];
  updatedAt: Timestamp | null;
}

export interface BlockEntry {
  blockerUid: string;
  blockedUid: string;
  blockedUsername?: string;
  createdAt: Timestamp | null;
}

export type ConversationRequestStatus = 'pending' | 'accepted' | 'declined';

export interface Conversation {
  conversationId: string;
  participants: [string, string];
  createdBy: string;
  requestStatus?: ConversationRequestStatus;
  requestInitiatorUid?: string;
  initiatorMessageCount?: number;
  lastMessageText?: string;
  lastMessageSenderId?: string;
  lastMessageType?: MessageType;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ParticipantState {
  uid: string;
  isTyping: boolean;
  lastReadAt?: Timestamp | null;
  lastDeliveredAt?: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface ReplyRef {
  messageId: string;
  senderId: string;
  senderName: string;
  snippet: string;
}

export interface AttachmentMeta {
  name: string;
  mimeType: string;
  size: number;
  category?: 'photo' | 'video' | 'gif' | 'audio' | 'document' | 'voice';
  dataUrl?: string;
  downloadUrl?: string;
  storagePath?: string;
  durationSeconds?: number;
}

export interface Message {
  messageId: string;
  conversationId: string;
  senderId: string;
  messageType: MessageType;
  text: string;
  replyTo?: ReplyRef | null;
  attachment?: AttachmentMeta | null;
  reactions?: Record<string, string>;
  forwarded: boolean;
  edited: boolean;
  deleted: boolean;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface Story {
  storyId: string;
  authorUid: string;
  authorUsername: string;
  authorDisplayName: string;
  authorPhotoURL?: string;
  storyType: 'text' | 'image' | 'video';
  text?: string;
  backgroundColor?: string;
  imageDataUrl?: string;
  videoUrl?: string;
  mediaMimeType?: string;
  storagePath?: string;
  gradient?: string;
  fontStyle?: 'display' | 'sans' | 'mono' | 'serif';
  mediaFilter?: 'none' | 'warm' | 'cool' | 'vivid' | 'mono' | 'vintage' | 'glow' | 'contrast';
  sticker?: string;
  textPosition?: 'top' | 'center' | 'bottom';
  audioUrl?: string;
  audioTitle?: string;
  audioArtist?: string;
  audioStoragePath?: string;
  audioStartSec?: number;
  durationSec?: number;
  audience: StoryAudience;
  allowedUids?: string[];
  excludedUids?: string[];
  mentionedUids?: string[];
  mentionedUsernames?: string[];
  resharedFromStoryId?: string;
  resharedFromAuthorUid?: string;
  resharedFromAuthorUsername?: string;
  resharedFromAuthorDisplayName?: string;
  resharedText?: string;
  expiresAt: Timestamp | null;
  createdAt: Timestamp | null;
}

export interface StoryView {
  viewerUid: string;
  viewerUsername: string;
  viewerDisplayName: string;
  viewedAt: Timestamp | null;
}

export interface StoryReply {
  replyId: string;
  storyId: string;
  senderUid: string;
  senderUsername: string;
  text: string;
  createdAt: Timestamp | null;
}

export interface StoryMentionDoc {
  storyId: string;
  authorUid: string;
  authorUsername: string;
  recipientUid: string;
  mentionedUsername: string;
  createdAt: Timestamp | null;
}

export type CallType = 'voice' | 'video';
export type CallStatus = 'ringing' | 'accepted' | 'rejected' | 'ended' | 'missed';

export interface CallRecord {
  callId: string;
  callerUid: string;
  callerUsername: string;
  callerDisplayName?: string;
  calleeUid: string;
  calleeUsername: string;
  calleeDisplayName?: string;
  callType: CallType;
  status: CallStatus;
  offer?: { type: string; sdp: string } | null;
  answer?: { type: string; sdp: string } | null;
  durationSeconds: number;
  conferenceId?: string;
  conferencePeers?: string[];
  isMesh?: boolean;
  deletedBy?: string[];
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
  endedAt?: Timestamp | null;
}

export type CommunityRole = 'owner' | 'admin' | 'moderator' | 'member';
export type SpaceKind = 'community' | 'group' | 'channel';
export type CommunityJoinMode = 'open' | 'approval';

export interface Community {
  communityId: string;
  name: string;
  description?: string;
  kind?: SpaceKind;
  iconColor?: string;
  photoURL?: string;
  ownerUid: string;
  isPublic: boolean;
  joinMode?: CommunityJoinMode;
  inviteCode: string;
  memberCount: number;
  isLive?: boolean;
  liveTitle?: string;
  liveStartedBy?: string;
  liveStartedAt?: Timestamp | null;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface CommunityJoinRequest {
  uid: string;
  username: string;
  displayName: string;
  photoURL?: string;
  status: 'pending';
  requestedAt: Timestamp | null;
}

export interface CommunityRef {
  communityId: string;
  name: string;
  kind: SpaceKind;
  iconColor?: string;
  photoURL?: string;
  role: CommunityRole;
  isPublic: boolean;
  updatedAt: Timestamp | null;
}

export interface CommunityMember {
  uid: string;
  username: string;
  displayName: string;
  role: CommunityRole;
  joinedAt: Timestamp | null;
}

export interface CommunityChannel {
  channelId: string;
  name: string;
  description?: string;
  type: 'announcement' | 'subgroup';
  createdBy: string;
  createdAt: Timestamp | null;
}

export interface ChannelMessage {
  messageId: string;
  senderUid: string;
  senderUsername: string;
  senderDisplayName: string;
  text: string;
  attachment?: AttachmentMeta | null;
  createdAt: Timestamp | null;
}

export type ReportStatus = 'open' | 'reviewing' | 'resolved' | 'dismissed';

export interface ReportRecord {
  reportId: string;
  reporterUid: string;
  targetType: 'user' | 'community' | 'message';
  targetId: string;
  reason: string;
  details?: string;
  status: ReportStatus;
  moderatorNotes?: string;
  reviewedBy?: string;
  reviewedAt?: Timestamp | null;
  createdAt: Timestamp | null;
}

export type AuditTargetType = 'user' | 'report' | 'community' | 'pwa' | 'platform' | 'admin' | 'privacy' | 'grievance' | 'feedback' | 'email';

export type NotificationType = 'message' | 'call' | 'community' | 'story' | 'security' | 'system';

export type NotificationEventType =
  | 'new_message'
  | 'group_message'
  | 'reply'
  | 'reaction'
  | 'mention'
  | 'delivery_read'
  | 'incoming_call'
  | 'video_call'
  | 'missed_call'
  | 'call_ended'
  | 'contact_request'
  | 'accepted_contact'
  | 'community_invite'
  | 'community_join_request'
  | 'community_announcement'
  | 'community_update'
  | 'new_story'
  | 'story_mention'
  | 'security_alert'
  | 'new_login'
  | 'password_update'
  | 'email_verification'
  | 'account_protection'
  | 'admin_announcement'
  | 'report_update'
  | 'account_warning';

export interface NotificationRecord {
  notificationId: string;
  recipientUid: string;
  actorUid?: string;
  actorUsername?: string;
  type: NotificationType;
  eventType?: NotificationEventType;
  eventId?: string;
  targetType?: string;
  targetId?: string;
  title: string;
  body: string;
  link?: string;
  read: boolean;
  readAt?: Timestamp | null;
  createdAt: Timestamp | null;
}

export interface LinkedDevice {
  deviceId: string;
  ownerUid: string;
  deviceName: string;
  browser: string;
  platform: string;
  status: 'active' | 'revoked';
  pairedVia: 'qr' | 'code' | 'web';
  lastActiveAt: Timestamp | null;
  createdAt: Timestamp | null;
}

export interface SupportThread {
  ownerUid: string;
  username: string;
  displayName: string;
  photoURL?: string;
  status: 'open' | 'resolved';
  lastMessageText?: string;
  lastSenderRole?: 'user' | 'admin' | 'ai';
  aiPaused?: boolean;
  adminUnreadCount: number;
  userUnreadCount: number;
  createdAt: Timestamp | null;
  updatedAt: Timestamp | null;
}

export interface SupportMessage {
  messageId: string;
  senderUid: string;
  senderRole: 'user' | 'admin' | 'ai';
  senderName: string;
  text: string;
  mediaType?: 'image' | 'video';
  mediaUrl?: string;
  mediaName?: string;
  createdAt: Timestamp | null;
}

export interface AdminAuditLog {
  logId: string;
  actorUid: string;
  actorEmail: string;
  action: string;
  targetType: AuditTargetType;
  targetId: string;
  summary: string;
  createdAt: Timestamp | null;
}

export interface PwaConfig {
  appName: string;
  version: string;
  description: string;
  releaseNotes?: string;
  maintenanceBanner?: string;
  androidInstructions?: string;
  iosInstructions?: string;
  desktopInstructions?: string;
  troubleshootingNotes?: string;
  installEnabled?: boolean;
  updatedBy?: string;
  updatedAt?: Timestamp | null;
}

export interface PlatformConfig {
  appName?: string;
  companyName?: string;
  tagline?: string;
  alertSenderName?: string;
  siteUrl?: string;
  maintenanceMode: boolean;
  maintenanceMessage?: string;
  registrationsOpen?: boolean;
  requireEmailVerification?: boolean;
  supportEmail?: string;
  updatedBy?: string;
  updatedAt?: Timestamp | null;
}

export const DEFAULT_PWA_CONFIG: PwaConfig = {
  appName: 'HAXCHAT',
  version: '1.1.0',
  description:
    'Install HAXCHAT by HackifyPro directly from your browser for a fast, full-screen messaging experience across Android, iPhone, iPad, Windows, macOS, and Linux.',
  releaseNotes:
    '• Added Help & Support live chat directly inside your account.\n• Added Linked Devices web pairing with QR code and 8-character code.\n• Added Email OTP verification workflow.\n• Improved responsive layouts across mobile, tablet, and desktop screens.',
  maintenanceBanner: '',
  androidInstructions:
    '1. Open haxchat.nileshbarela.site in Chrome or Edge on Android.\n2. Tap the Install App button above, or open the browser menu (⋮).\n3. Choose "Install app" or "Add to Home screen" and confirm.',
  iosInstructions:
    '1. Open haxchat.nileshbarela.site in Safari (required on iPhone and iPad).\n2. Tap the Share button (square with arrow pointing up).\n3. Scroll down and tap "Add to Home Screen", then tap "Add".',
  desktopInstructions:
    '1. Open haxchat.nileshbarela.site in Chrome, Edge, or Brave on Windows, macOS, or Linux.\n2. Click the Install App button above or the install icon in the address bar.\n3. Confirm installation to launch HAXCHAT in its own window.',
  troubleshootingNotes:
    '• If the Install button does not appear, confirm you are on HTTPS and not inside an in-app browser (like Instagram or Facebook webviews).\n• To refresh to the latest version, close all HAXCHAT tabs and reopen, or clear site data in your browser settings.\n• On iOS, Safari does not support one-click install prompts; always use Share → Add to Home Screen.',
  installEnabled: true,
};

export const SUPPORT_PHONE = '+91 7414935405';
export const SUPPORT_PHONE_TEL = '+917414935405';
export const SUPPORT_EMAILS = ['hackifypro@gmail.com', 'barelanilesh483@gmail.com'] as const;

export const DEFAULT_PLATFORM_CONFIG: PlatformConfig = {
  appName: 'HAXCHAT',
  companyName: 'HackifyPro',
  tagline: 'Connect Freely. Communicate Securely.',
  alertSenderName: 'HackifyPro Alert',
  siteUrl: 'https://haxchat.nileshbarela.site',
  maintenanceMode: false,
  maintenanceMessage: '',
  registrationsOpen: true,
  requireEmailVerification: true,
  supportEmail: 'hackifypro@gmail.com',
};

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  onlineVisibility: 'contacts',
  lastSeenVisibility: 'nobody',
  photoVisibility: 'contacts',
  bioVisibility: 'everyone',
  phoneVisibility: 'nobody',
  storyAudience: 'everyone',
};

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  messages: true,
  groupMessages: true,
  calls: true,
  communities: true,
  stories: true,
  contactActivity: true,
  securityAlerts: true,
  promotional: false, // DPDP: optional promotional consent ALWAYS starts OFF
  inApp: true,
  push: false,
  sound: true,
  vibration: true,
  messagePreview: false, // Privacy-by-default: hide private content on lock-screen alerts
};
