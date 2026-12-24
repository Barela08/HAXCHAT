-- ============================================================================
-- HAXCHAT FULL HYBRID SCHEMA: Supabase PostgreSQL + Storage (haxchat-media)
-- Mirrors EVERY Firebase collection in firebase-blueprint.json 1:1 so
-- Firebase (Firestore / RTDB / Auth / FCM) and Supabase work together with
-- automatic failover and zero errors.
--
-- Safe & Idempotent: uses CREATE TABLE IF NOT EXISTS + ALTER TABLE ADD COLUMN
-- IF NOT EXISTS so re-running never destroys existing rows.
--
-- Security:
--   - Keep SUPABASE_SECRET_KEY (service_role) strictly on the server / Edge Fn.
--   - Never expose SUPABASE_SECRET_KEY to browser code or VITE_* env vars.
--   - RLS is ENABLED on EVERY table and storage policy below.
-- ============================================================================

create extension if not exists pgcrypto;

-- Helper: updated_at trigger
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Helper: current authenticated UID (Firebase Auth JWT sub or Supabase Auth uid)
create or replace function public.current_uid()
returns text language sql stable as $$
  select coalesce(auth.jwt() ->> 'sub', auth.uid()::text);
$$;

-- ---------- 1. Public Users (/users/{uid}) ----------
create table if not exists public.users (
  id text primary key,
  username text unique,
  username_lowercase text unique,
  display_name text not null default '',
  email text,
  photo_url text,
  photo_path text,
  bio text default '',
  fcm_token text,
  account_status text not null default 'active'
    check (account_status in ('active', 'disabled', 'suspended', 'banned')),
  admin_verified boolean not null default false,
  privacy_settings jsonb not null default '{}'::jsonb,
  is_online boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.users add column if not exists username_lowercase text;
alter table public.users add column if not exists admin_verified boolean not null default false;
alter table public.users add column if not exists privacy_settings jsonb not null default '{}'::jsonb;

-- ---------- 2. Private User Info (/users/{uid}/private/info) ----------
create table if not exists public.user_private_info (
  uid text primary key references public.users(id) on delete cascade,
  email text,
  phone_country_code text,
  phone_number text,
  phone_hash text,
  phone_visibility text not null default 'nobody'
    check (phone_visibility in ('nobody', 'contacts')),
  notification_settings jsonb not null default '{}'::jsonb,
  e2ee_status text default 'pending',
  updated_at timestamptz not null default now()
);

-- ---------- 3. Username Reservations (/usernames/{usernameLowercase}) ----------
create table if not exists public.usernames (
  username_lowercase text primary key,
  uid text not null,
  username text not null,
  display_name text not null default '',
  photo_url text,
  bio text default '',
  searchable boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 4. Per-User Chat Inbox Meta (/users/{uid}/chats/{conversationId}) ----------
create table if not exists public.user_chats (
  id text primary key, -- "{owner_uid}__{conversation_id}"
  owner_uid text not null,
  conversation_id text not null,
  peer_uid text not null,
  peer_username text not null default '',
  peer_display_name text not null default '',
  peer_photo_url text,
  last_message_text text,
  last_message_sender_id text,
  last_message_type text default 'text',
  unread_count integer not null default 0,
  pinned boolean not null default false,
  archived boolean not null default false,
  muted boolean not null default false,
  updated_at timestamptz not null default now()
);
create index if not exists idx_user_chats_owner on public.user_chats (owner_uid, updated_at desc);

-- ---------- 5. Blocked Users (/users/{uid}/blocks/{blockedUid}) ----------
create table if not exists public.blocks (
  id text primary key, -- "{blocker_uid}__{blocked_uid}"
  blocker_uid text not null,
  blocked_uid text not null,
  blocked_username text,
  created_at timestamptz not null default now()
);
create index if not exists idx_blocks_blocker on public.blocks (blocker_uid);

-- ---------- 6. Linked Devices (/users/{uid}/linkedDevices/{deviceId}) ----------
create table if not exists public.linked_devices (
  device_id text primary key,
  owner_uid text not null,
  device_name text not null default '',
  browser text not null default '',
  platform text not null default '',
  status text not null default 'active' check (status in ('active', 'revoked')),
  paired_via text not null default 'web' check (paired_via in ('qr', 'code', 'web')),
  last_active_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
create index if not exists idx_linked_devices_owner on public.linked_devices (owner_uid);

-- ---------- 7. Device Pairing Sessions (/devicePairingSessions/{code}) ----------
create table if not exists public.device_pairing_sessions (
  code text primary key,
  pair_token text not null,
  device_name text not null default '',
  browser text not null default '',
  platform text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved')),
  approved_device_id text,
  created_at timestamptz not null default now(),
  approved_at timestamptz
);

-- ---------- 8. Conversations / Chats (/conversations/{conversationId}) ----------
create table if not exists public.chats (
  id text primary key,
  participants text[] not null default '{}',
  created_by text not null,
  is_group boolean not null default false,
  title text,
  photo_url text,
  photo_path text,
  request_status text check (request_status in ('pending', 'accepted', 'declined')),
  request_initiator_uid text,
  initiator_message_count integer not null default 0,
  last_message_text text,
  last_message_sender_id text,
  last_message_type text default 'text',
  last_message_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.chats add column if not exists request_status text;
alter table public.chats add column if not exists request_initiator_uid text;
alter table public.chats add column if not exists initiator_message_count integer not null default 0;
create index if not exists idx_chats_participants_gin on public.chats using gin (participants);
create index if not exists idx_chats_updated_at on public.chats (updated_at desc);

-- ---------- 9. Conversation Participant State ----------
create table if not exists public.conversation_participants (
  id text primary key, -- "{conversation_id}__{uid}"
  conversation_id text not null,
  uid text not null,
  is_typing boolean not null default false,
  last_read_at timestamptz,
  last_delivered_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists idx_conv_participants_conv on public.conversation_participants (conversation_id);

-- ---------- 10. Messages (/conversations/{conversationId}/messages/{messageId}) ----------
create table if not exists public.messages (
  id text primary key,
  chat_id text not null,
  sender_id text not null,
  message_type text not null default 'text'
    check (message_type in ('text', 'image', 'video', 'audio', 'voice', 'gif', 'document', 'system')),
  text text not null default '',
  media_url text,
  media_path text,
  media_mime text,
  media_size bigint,
  attachment jsonb,
  reply_to jsonb,
  reactions jsonb not null default '{}'::jsonb,
  forwarded boolean not null default false,
  edited boolean not null default false,
  deleted boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.messages add column if not exists attachment jsonb;
alter table public.messages add column if not exists forwarded boolean not null default false;
alter table public.messages add column if not exists deleted boolean not null default false;
create index if not exists idx_messages_chat_created on public.messages (chat_id, created_at desc);
create index if not exists idx_messages_sender on public.messages (sender_id);
create index if not exists idx_messages_media_path on public.messages (media_path) where media_path is not null;

-- ---------- 11. Updates / Stories (24h Auto-Expiring) (/stories/{storyId}) ----------
create table if not exists public.updates (
  id text primary key,
  author_uid text not null,
  author_username text not null default '',
  author_display_name text not null default '',
  author_photo_url text,
  story_type text not null default 'text'
    check (story_type in ('text', 'image', 'video', 'audio')),
  text text default '',
  background_color text,
  media_url text,
  media_path text,
  media_mime text,
  media_size bigint,
  audio_url text,
  audio_path text,
  audio_title text,
  audio_artist text,
  audio_start_sec numeric,
  gradient text,
  font_style text,
  media_filter text,
  sticker text,
  text_position text,
  audience text not null default 'everyone'
    check (audience in ('everyone', 'contacts', 'only', 'only_share_with', 'except', 'private')),
  allowed_uids text[] not null default '{}',
  excluded_uids text[] not null default '{}',
  duration_sec integer,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  updated_at timestamptz not null default now(),
  constraint chk_updates_expires_after_created check (expires_at > created_at)
);
alter table public.updates add column if not exists audio_title text;
alter table public.updates add column if not exists audio_artist text;
alter table public.updates add column if not exists audio_start_sec numeric;
alter table public.updates add column if not exists gradient text;
alter table public.updates add column if not exists font_style text;
alter table public.updates add column if not exists media_filter text;
alter table public.updates add column if not exists sticker text;
alter table public.updates add column if not exists text_position text;
create index if not exists idx_updates_expires_at on public.updates (expires_at);
create index if not exists idx_updates_author_expires on public.updates (author_uid, expires_at desc);

-- ---------- 12. Calls (/calls/{callId}) ----------
create table if not exists public.calls (
  id text primary key,
  caller_uid text not null,
  caller_username text not null default '',
  caller_display_name text,
  callee_uid text not null,
  callee_username text not null default '',
  callee_display_name text,
  call_type text not null default 'voice' check (call_type in ('voice', 'video')),
  status text not null default 'ringing' check (status in ('ringing', 'accepted', 'rejected', 'ended', 'missed')),
  offer jsonb,
  answer jsonb,
  duration_seconds integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_calls_caller on public.calls (caller_uid, created_at desc);
create index if not exists idx_calls_callee on public.calls (callee_uid, created_at desc);

-- ---------- 13. Communities (/communities/{communityId}) ----------
create table if not exists public.communities (
  id text primary key,
  name text not null,
  description text default '',
  kind text not null default 'community' check (kind in ('community', 'group', 'channel')),
  icon_color text,
  photo_url text,
  photo_path text,
  owner_uid text not null,
  is_public boolean not null default true,
  invite_code text unique,
  member_count integer not null default 1,
  is_live boolean not null default false,
  live_title text,
  live_started_by text,
  live_started_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 14. Community Members (/communities/{id}/members/{uid}) ----------
create table if not exists public.community_members (
  id text primary key, -- "{community_id}__{uid}"
  community_id text not null,
  uid text not null,
  username text not null default '',
  display_name text not null default '',
  role text not null default 'member' check (role in ('owner', 'admin', 'moderator', 'member')),
  joined_at timestamptz not null default now()
);
create index if not exists idx_comm_members_comm on public.community_members (community_id);

-- ---------- 15. Community Channels (/communities/{id}/channels/{channelId}) ----------
create table if not exists public.community_channels (
  id text primary key,
  community_id text not null,
  name text not null,
  description text default '',
  type text not null default 'subgroup' check (type in ('announcement', 'subgroup')),
  created_by text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_comm_channels_comm on public.community_channels (community_id);

-- ---------- 16. Channel Messages ----------
create table if not exists public.channel_messages (
  id text primary key,
  community_id text not null,
  channel_id text not null,
  sender_uid text not null,
  sender_username text not null default '',
  sender_display_name text not null default '',
  text text not null default '',
  media_url text,
  media_path text,
  attachment jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_channel_msgs_chan on public.channel_messages (channel_id, created_at desc);

-- ---------- 17. Reports (/reports/{reportId}) ----------
create table if not exists public.reports (
  id text primary key,
  reporter_uid text not null,
  target_type text not null check (target_type in ('user', 'community', 'message')),
  target_id text not null,
  reason text not null,
  details text default '',
  status text not null default 'open' check (status in ('open', 'reviewing', 'resolved', 'dismissed')),
  moderator_notes text,
  reviewed_by text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);

-- ---------- 18. Admins (/admins/{uid}) ----------
create table if not exists public.admins (
  uid text primary key,
  email text,
  role text not null default 'admin' check (role in ('owner', 'admin')),
  created_at timestamptz not null default now()
);

-- ---------- 19. Admin Audit Logs (/adminAuditLogs/{logId}) ----------
create table if not exists public.admin_audit_logs (
  id text primary key,
  actor_uid text not null,
  actor_email text not null,
  action text not null,
  target_type text not null,
  target_id text not null,
  summary text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_admin_audit_created on public.admin_audit_logs (created_at desc);

-- ---------- 20. App Config (/appConfig/{configId}: pwa, platform) ----------
create table if not exists public.app_config (
  id text primary key,
  payload jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

-- ---------- 21. Support Chats (/supportChats/{ownerUid}) ----------
create table if not exists public.support_chats (
  owner_uid text primary key,
  username text not null default '',
  display_name text not null default '',
  photo_url text,
  status text not null default 'open' check (status in ('open', 'resolved')),
  last_message_text text,
  last_sender_role text check (last_sender_role in ('user', 'admin')),
  admin_unread_count integer not null default 0,
  user_unread_count integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 22. Support Messages (/supportChats/{ownerUid}/messages/{id}) ----------
create table if not exists public.support_messages (
  id text primary key,
  owner_uid text not null,
  sender_uid text not null,
  sender_role text not null check (sender_role in ('user', 'admin')),
  sender_name text not null default '',
  text text not null,
  created_at timestamptz not null default now()
);
create index if not exists idx_support_msgs_owner on public.support_messages (owner_uid, created_at asc);

-- ---------- 23. User Consent (/userConsent/{uid}/records/{consentId}) ----------
create table if not exists public.user_consent (
  id text primary key,
  uid text not null,
  purpose_id text not null,
  notice_version text not null,
  status text not null check (status in ('granted', 'withdrawn', 'not_granted')),
  action text not null check (action in ('grant', 'withdraw', 'decline')),
  method text not null,
  timestamp timestamptz not null default now(),
  withdrawn_at timestamptz
);
create index if not exists idx_user_consent_uid on public.user_consent (uid, timestamp desc);

-- ---------- 24. Data Rights Requests (/dataRightsRequests/{requestId}) ----------
create table if not exists public.data_rights_requests (
  id text primary key,
  uid text not null,
  username text not null default '',
  email text,
  request_type text not null,
  details text not null,
  status text not null default 'submitted' check (status in ('submitted', 'in_review', 'completed', 'rejected')),
  admin_notes text,
  reviewed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ---------- 25. Grievances / Complaints (/grievances/{grievanceId}) ----------
create table if not exists public.grievances (
  id text primary key,
  reference_id text not null,
  uid text not null,
  username text not null default '',
  contact_email text,
  category text not null,
  subject text not null,
  description text not null,
  status text not null default 'open' check (status in ('open', 'acknowledged', 'in_review', 'resolved', 'closed')),
  responses jsonb not null default '[]'::jsonb,
  reviewed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_grievances_uid on public.grievances (uid, created_at desc);

-- ---------- 26. Opt-In Phone Index (/phoneIndex/{phoneHash}) ----------
create table if not exists public.phone_index (
  phone_hash text primary key,
  uid text not null,
  username text not null default '',
  display_name text not null default '',
  photo_url text,
  updated_at timestamptz not null default now()
);

-- ---------- 27. Feedback (/feedback/{feedbackId}) ----------
create table if not exists public.feedback (
  id text primary key,
  reference_id text not null,
  uid text not null,
  username text not null default '',
  display_name text,
  contact_email text,
  category text not null,
  rating integer not null check (rating between 1 and 5),
  subject text,
  message text not null,
  status text not null default 'new' check (status in ('new', 'reviewed', 'resolved')),
  admin_reply text,
  reviewed_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_feedback_uid on public.feedback (uid, created_at desc);

-- ---------- 28. Transactional Email Logs (/emailLogs/{logId}) ----------
create table if not exists public.email_logs (
  id text primary key,
  triggered_by_uid text not null,
  to_email text not null,
  recipient_name text,
  category text not null,
  subject text not null,
  body_preview text,
  reference_id text,
  status text not null check (status in ('sent', 'not_configured', 'failed')),
  smtp_host text,
  message_id text,
  error_message text,
  created_at timestamptz not null default now()
);
create index if not exists idx_email_logs_created on public.email_logs (created_at desc);

-- ---------- Updated-at Triggers ----------
drop trigger if exists trg_users_updated_at on public.users;
create trigger trg_users_updated_at before update on public.users for each row execute function public.set_updated_at();

drop trigger if exists trg_chats_updated_at on public.chats;
create trigger trg_chats_updated_at before update on public.chats for each row execute function public.set_updated_at();

drop trigger if exists trg_messages_updated_at on public.messages;
create trigger trg_messages_updated_at before update on public.messages for each row execute function public.set_updated_at();

drop trigger if exists trg_updates_updated_at on public.updates;
create trigger trg_updates_updated_at before update on public.updates for each row execute function public.set_updated_at();

-- ---------- ENABLE ROW LEVEL SECURITY (ALL 28 TABLES) ----------
alter table public.users enable row level security;
alter table public.user_private_info enable row level security;
alter table public.usernames enable row level security;
alter table public.user_chats enable row level security;
alter table public.blocks enable row level security;
alter table public.linked_devices enable row level security;
alter table public.device_pairing_sessions enable row level security;
alter table public.chats enable row level security;
alter table public.conversation_participants enable row level security;
alter table public.messages enable row level security;
alter table public.updates enable row level security;
alter table public.calls enable row level security;
alter table public.communities enable row level security;
alter table public.community_members enable row level security;
alter table public.community_channels enable row level security;
alter table public.channel_messages enable row level security;
alter table public.reports enable row level security;
alter table public.admins enable row level security;
alter table public.admin_audit_logs enable row level security;
alter table public.app_config enable row level security;
alter table public.support_chats enable row level security;
alter table public.support_messages enable row level security;
alter table public.user_consent enable row level security;
alter table public.data_rights_requests enable row level security;
alter table public.grievances enable row level security;
alter table public.phone_index enable row level security;
alter table public.feedback enable row level security;
alter table public.email_logs enable row level security;

-- Helper: admin check (service_role bypasses RLS automatically; JWT checks admins table)
create or replace function public.is_admin()
returns boolean language sql stable security definer as $$
  select exists (
    select 1 from public.admins where uid = public.current_uid()
  );
$$;

-- Core policies (owner / participant / admin; server proxy uses SUPABASE_SECRET_KEY)
drop policy if exists "users_select_auth" on public.users;
create policy "users_select_auth" on public.users for select to authenticated using (true);
drop policy if exists "users_write_self" on public.users;
create policy "users_write_self" on public.users for all to authenticated
  using (id = public.current_uid() or public.is_admin())
  with check (id = public.current_uid() or public.is_admin());

drop policy if exists "user_private_owner" on public.user_private_info;
create policy "user_private_owner" on public.user_private_info for all to authenticated
  using (uid = public.current_uid()) with check (uid = public.current_uid());

drop policy if exists "usernames_select_public" on public.usernames;
create policy "usernames_select_public" on public.usernames for select using (searchable = true or uid = public.current_uid());
drop policy if exists "usernames_write_self" on public.usernames;
create policy "usernames_write_self" on public.usernames for all to authenticated
  using (uid = public.current_uid()) with check (uid = public.current_uid());

drop policy if exists "user_chats_owner" on public.user_chats;
create policy "user_chats_owner" on public.user_chats for all to authenticated
  using (owner_uid = public.current_uid()) with check (owner_uid = public.current_uid());

drop policy if exists "blocks_owner" on public.blocks;
create policy "blocks_owner" on public.blocks for all to authenticated
  using (blocker_uid = public.current_uid()) with check (blocker_uid = public.current_uid());

drop policy if exists "linked_devices_owner" on public.linked_devices;
create policy "linked_devices_owner" on public.linked_devices for all to authenticated
  using (owner_uid = public.current_uid()) with check (owner_uid = public.current_uid());

drop policy if exists "chats_participant" on public.chats;
create policy "chats_participant" on public.chats for all to authenticated
  using (public.current_uid() = any(participants) or public.is_admin())
  with check (public.current_uid() = any(participants) or public.is_admin());

drop policy if exists "messages_participant" on public.messages;
create policy "messages_participant" on public.messages for all to authenticated
  using (
    public.is_admin() or exists (
      select 1 from public.chats c where c.id = messages.chat_id and public.current_uid() = any(c.participants)
    )
  )
  with check (
    sender_id = public.current_uid() and exists (
      select 1 from public.chats c where c.id = messages.chat_id and public.current_uid() = any(c.participants)
    )
  );

drop policy if exists "updates_select_active" on public.updates;
create policy "updates_select_active" on public.updates for select to authenticated
  using (
    expires_at > now() and (
      author_uid = public.current_uid()
      or audience = 'everyone'
      or public.is_admin()
      or (audience in ('only', 'only_share_with') and public.current_uid() = any(allowed_uids))
      or (audience in ('except', 'contacts') and not (public.current_uid() = any(excluded_uids)))
    )
  );
drop policy if exists "updates_write_self" on public.updates;
create policy "updates_write_self" on public.updates for all to authenticated
  using (author_uid = public.current_uid() or public.is_admin())
  with check (author_uid = public.current_uid() or public.is_admin());

drop policy if exists "calls_participant" on public.calls;
create policy "calls_participant" on public.calls for all to authenticated
  using (caller_uid = public.current_uid() or callee_uid = public.current_uid())
  with check (caller_uid = public.current_uid() or callee_uid = public.current_uid());

drop policy if exists "communities_read" on public.communities;
create policy "communities_read" on public.communities for select using (is_public = true or owner_uid = public.current_uid() or public.is_admin());
drop policy if exists "communities_write_owner" on public.communities;
create policy "communities_write_owner" on public.communities for all to authenticated
  using (owner_uid = public.current_uid() or public.is_admin())
  with check (owner_uid = public.current_uid() or public.is_admin());

drop policy if exists "app_config_read_public" on public.app_config;
create policy "app_config_read_public" on public.app_config for select using (true);
drop policy if exists "app_config_admin_write" on public.app_config;
create policy "app_config_admin_write" on public.app_config for all to authenticated
  using (public.is_admin()) with check (public.is_admin());

drop policy if exists "feedback_owner_or_admin" on public.feedback;
create policy "feedback_owner_or_admin" on public.feedback for select to authenticated
  using (uid = public.current_uid() or public.is_admin());
drop policy if exists "feedback_insert_self" on public.feedback;
create policy "feedback_insert_self" on public.feedback for insert to authenticated
  with check (uid = public.current_uid());

drop policy if exists "grievances_owner_or_admin" on public.grievances;
create policy "grievances_owner_or_admin" on public.grievances for select to authenticated
  using (uid = public.current_uid() or public.is_admin());
drop policy if exists "grievances_insert_self" on public.grievances;
create policy "grievances_insert_self" on public.grievances for insert to authenticated
  with check (uid = public.current_uid());

drop policy if exists "data_rights_owner_or_admin" on public.data_rights_requests;
create policy "data_rights_owner_or_admin" on public.data_rights_requests for select to authenticated
  using (uid = public.current_uid() or public.is_admin());

drop policy if exists "support_chats_owner_or_admin" on public.support_chats;
create policy "support_chats_owner_or_admin" on public.support_chats for all to authenticated
  using (owner_uid = public.current_uid() or public.is_admin())
  with check (owner_uid = public.current_uid() or public.is_admin());

drop policy if exists "support_msgs_owner_or_admin" on public.support_messages;
create policy "support_msgs_owner_or_admin" on public.support_messages for all to authenticated
  using (owner_uid = public.current_uid() or public.is_admin())
  with check (sender_uid = public.current_uid() or public.is_admin());

drop policy if exists "user_consent_owner" on public.user_consent;
create policy "user_consent_owner" on public.user_consent for select to authenticated
  using (uid = public.current_uid() or public.is_admin());

drop policy if exists "reports_admin_read" on public.reports;
create policy "reports_admin_read" on public.reports for select to authenticated
  using (public.is_admin() or reporter_uid = public.current_uid());

drop policy if exists "admin_audit_admin_only" on public.admin_audit_logs;
create policy "admin_audit_admin_only" on public.admin_audit_logs for select to authenticated
  using (public.is_admin());

drop policy if exists "email_logs_admin_only" on public.email_logs;
create policy "email_logs_admin_only" on public.email_logs for select to authenticated
  using (public.is_admin());

drop policy if exists "admins_read_self" on public.admins;
create policy "admins_read_self" on public.admins for select to authenticated
  using (uid = public.current_uid() or public.is_admin());

-- ---------- Supabase Storage Bucket: haxchat-media ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'haxchat-media',
  'haxchat-media',
  true,
  52428800,
  array[
    'image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif',
    'video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp',
    'audio/mpeg', 'audio/mp4', 'audio/ogg', 'audio/webm', 'audio/wav',
    'application/pdf'
  ]
)
on conflict (id) do update set
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "haxchat_media_read" on storage.objects;
create policy "haxchat_media_read" on storage.objects for select using (bucket_id = 'haxchat-media');

drop policy if exists "haxchat_media_insert_own" on storage.objects;
create policy "haxchat_media_insert_own" on storage.objects for insert to authenticated
  with check (bucket_id = 'haxchat-media' and (storage.foldername(name))[2] = public.current_uid());

drop policy if exists "haxchat_media_delete_own" on storage.objects;
create policy "haxchat_media_delete_own" on storage.objects for delete to authenticated
  using (bucket_id = 'haxchat-media' and (storage.foldername(name))[2] = public.current_uid());

-- ---------- Active (Non-Expired) Updates View ----------
create or replace view public.active_updates as
  select *
  from public.updates
  where expires_at > now()
  order by created_at desc;

-- ---------- Expired Update Media Inspector Function ----------
create or replace function public.list_expired_update_media()
returns table (id text, media_path text, audio_path text, expires_at timestamptz)
language sql security definer as $$
  select u.id, u.media_path, u.audio_path, u.expires_at
  from public.updates u
  where u.expires_at <= now()
  order by u.expires_at asc
  limit 200;
$$;

-- ---------- 29. Server-Only Encrypted Secrets (SMTP Credentials — ZERO Client Access) ----------
-- Only accessible via server-side SUPABASE_SECRET_KEY (service_role bypasses RLS).
-- Payloads are encrypted with AES-256-GCM before storage.
create table if not exists public.server_secrets (
  id text primary key,
  payload_encrypted text not null,
  metadata jsonb not null default '{}'::jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.server_secrets enable row level security;

drop policy if exists "server_secrets_deny_all" on public.server_secrets;
create policy "server_secrets_deny_all" on public.server_secrets
  for all to anon, authenticated
  using (false)
  with check (false);

-- ---------- 30. Server-Only Web Push Subscriptions (Background Mobile Notifications) ----------
create table if not exists public.push_subscriptions (
  id text primary key,
  uid text not null,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  updated_at timestamptz not null default now()
);

create index if not exists idx_push_subscriptions_uid on public.push_subscriptions (uid);

alter table public.push_subscriptions enable row level security;

drop policy if exists "push_subscriptions_deny_all" on public.push_subscriptions;
create policy "push_subscriptions_deny_all" on public.push_subscriptions
  for all to anon, authenticated
  using (false)
  with check (false);

