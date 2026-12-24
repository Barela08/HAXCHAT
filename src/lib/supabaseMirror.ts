import type { User } from 'firebase/auth';
import { collection, getDocs, limit, query } from 'firebase/firestore';
import { auth, db } from './firebase';

/**
 * Converts Firestore Timestamps, Dates, and nested objects into clean JSON-safe
 * ISO strings/values for Supabase PostgreSQL mirroring.
 */
export function toIso(val: unknown, fallback?: string): string {
  if (!val) return fallback ?? new Date().toISOString();
  if (typeof val === 'string') {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : fallback ?? new Date().toISOString();
  }
  if (typeof val === 'number' && Number.isFinite(val)) {
    return new Date(val).toISOString();
  }
  if (val instanceof Date) return val.toISOString();
  if (typeof val === 'object' && 'toDate' in val && typeof (val as { toDate?: unknown }).toDate === 'function') {
    try {
      return ((val as { toDate: () => Date }).toDate()).toISOString();
    } catch {
      return fallback ?? new Date().toISOString();
    }
  }
  if (typeof val === 'object' && 'seconds' in val && typeof (val as { seconds?: unknown }).seconds === 'number') {
    return new Date((val as { seconds: number }).seconds * 1000).toISOString();
  }
  return fallback ?? new Date().toISOString();
}

export function stripLargeInlineMedia(val: unknown): string | null {
  if (typeof val !== 'string' || !val.trim()) return null;
  // Keep URLs and reasonably sized data strings; prevent oversized payloads from failing batch sync
  return val.length <= 450_000 ? val : null;
}

/**
 * Non-blocking helper to mirror a single document change to Supabase PostgreSQL.
 * Never throws or interrupts user actions if Supabase is offline or pending setup.
 */
export async function mirrorRecordToSupabase(
  table: string,
  record: Record<string, unknown>,
): Promise<{ ok: boolean; syncedCount: number; error?: string }> {
  const user = auth.currentUser;
  if (!user) return { ok: false, syncedCount: 0, error: 'Unauthenticated' };
  try {
    const token = await user.getIdToken();
    const res = await fetch('/api/hybrid/mirror', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ table, records: [record] }),
    });
    if (!res.ok) return { ok: false, syncedCount: 0, error: `HTTP ${res.status}` };
    const data = (await res.json()) as { ok?: boolean; syncedCount?: number; error?: string };
    return {
      ok: Boolean(data.ok),
      syncedCount: data.syncedCount ?? 0,
      error: data.error,
    };
  } catch (err) {
    return { ok: false, syncedCount: 0, error: err instanceof Error ? err.message : 'Network error' };
  }
}

export interface TableSyncResult {
  table: string;
  firebaseCount: number;
  syncedCount: number;
  status: 'synced' | 'empty' | 'skipped' | 'error';
  error?: string;
}

async function sendBatch(
  token: string,
  table: string,
  records: Record<string, unknown>[],
): Promise<{ ok: boolean; syncedCount: number; error?: string }> {
  if (records.length === 0) return { ok: true, syncedCount: 0 };
  let total = 0;
  for (let i = 0; i < records.length; i += 100) {
    const chunk = records.slice(i, i + 100);
    const res = await fetch('/api/hybrid/mirror', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ table, records: chunk }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      configured?: boolean;
      syncedCount?: number;
      error?: string;
      message?: string;
    };
    if (!res.ok || data.ok === false) {
      return { ok: false, syncedCount: total, error: data.error || data.message || `HTTP ${res.status}` };
    }
    total += data.syncedCount ?? chunk.length;
  }
  return { ok: true, syncedCount: total };
}

/**
 * Admin one-click full backfill: reads EVERY major collection from Cloud Firestore
 * and mirrors them cleanly into Supabase PostgreSQL via `/api/hybrid/mirror`.
 */
export async function syncAllFirebaseToSupabase(
  user: User,
  onProgress?: (msg: string, results: TableSyncResult[]) => void,
): Promise<TableSyncResult[]> {
  const token = await user.getIdToken();
  const results: TableSyncResult[] = [];

  const runTable = async (
    label: string,
    table: string,
    loader: () => Promise<Record<string, unknown>[]>,
  ) => {
    onProgress?.(`Syncing ${label}…`, [...results]);
    try {
      const records = await loader();
      if (records.length === 0) {
        results.push({ table, firebaseCount: 0, syncedCount: 0, status: 'empty' });
        return;
      }
      const res = await sendBatch(token, table, records);
      results.push({
        table,
        firebaseCount: records.length,
        syncedCount: res.syncedCount,
        status: res.ok ? 'synced' : 'error',
        error: res.error,
      });
    } catch (err) {
      results.push({
        table,
        firebaseCount: 0,
        syncedCount: 0,
        status: 'error',
        error: err instanceof Error ? err.message : 'Read error',
      });
    }
  };

  // 1. Users
  let userIds: string[] = [];
  await runTable('Users', 'users', async () => {
    const snap = await getDocs(query(collection(db, 'users'), limit(500)));
    userIds = snap.docs.map((d) => d.id);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.uid || d.id,
        username: x.username || null,
        username_lowercase: x.usernameLowercase || (x.username ? String(x.username).toLowerCase() : null),
        display_name: x.displayName || x.username || '',
        photo_url: stripLargeInlineMedia(x.photoURL),
        bio: x.bio || '',
        account_status: x.accountStatus || 'active',
        admin_verified: Boolean(x.adminVerified),
        privacy_settings: x.privacySettings || {},
        is_online: Boolean(x.isOnline),
        last_seen_at: x.lastSeenAt ? toIso(x.lastSeenAt) : null,
        created_at: toIso(x.createdAt),
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  // 2. Usernames
  await runTable('Usernames', 'usernames', async () => {
    const snap = await getDocs(query(collection(db, 'usernames'), limit(500)));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        username_lowercase: d.id.toLowerCase(),
        uid: x.uid,
        username: x.username || d.id,
        display_name: x.displayName || '',
        photo_url: stripLargeInlineMedia(x.photoURL),
        bio: x.bio || '',
        searchable: x.searchable !== false,
        created_at: toIso(x.createdAt),
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  // 3. Conversations & Messages
  let convIds: string[] = [];
  await runTable('Chats', 'chats', async () => {
    const snap = await getDocs(query(collection(db, 'conversations'), limit(300)));
    convIds = snap.docs.map((d) => d.id);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.conversationId || d.id,
        participants: Array.isArray(x.participants) ? x.participants : [],
        created_by: x.createdBy || '',
        is_group: false,
        request_status: x.requestStatus || null,
        request_initiator_uid: x.requestInitiatorUid || null,
        initiator_message_count: Number(x.initiatorMessageCount || 0),
        last_message_text: x.lastMessageText || null,
        last_message_sender_id: x.lastMessageSenderId || null,
        last_message_type: x.lastMessageType || 'text',
        last_message_at: toIso(x.updatedAt),
        created_at: toIso(x.createdAt),
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  await runTable('Messages', 'messages', async () => {
    const rows: Record<string, unknown>[] = [];
    for (const cid of convIds.slice(0, 80)) {
      try {
        const snap = await getDocs(query(collection(db, 'conversations', cid, 'messages'), limit(100)));
        for (const d of snap.docs) {
          const x = d.data();
          rows.push({
            id: x.messageId || d.id,
            chat_id: x.conversationId || cid,
            sender_id: x.senderId || '',
            message_type: x.messageType || 'text',
            text: x.text || '',
            media_url: x.attachment?.downloadUrl || null,
            media_path: x.attachment?.storagePath || null,
            media_mime: x.attachment?.mimeType || null,
            media_size: typeof x.attachment?.size === 'number' ? x.attachment.size : null,
            attachment: x.attachment || null,
            reply_to: x.replyTo || null,
            reactions: x.reactions || {},
            forwarded: Boolean(x.forwarded),
            edited: Boolean(x.edited),
            deleted: Boolean(x.deleted),
            created_at: toIso(x.createdAt),
            updated_at: toIso(x.updatedAt),
          });
        }
      } catch {
        // Admin may not be a participant of private DM conversations under Firestore rules
      }
    }
    return rows;
  });

  // 4. Stories / Updates (only active + valid TTL rows)
  await runTable('Updates (Stories)', 'updates', async () => {
    const snap = await getDocs(query(collection(db, 'stories'), limit(300)));
    return snap.docs.map((d) => {
      const x = d.data();
      const createdAt = toIso(x.createdAt);
      const fallbackExp = new Date(Date.parse(createdAt) + 24 * 60 * 60 * 1000).toISOString();
      const exp = x.expiresAt ? toIso(x.expiresAt, fallbackExp) : fallbackExp;
      return {
        id: x.storyId || d.id,
        author_uid: x.authorUid || '',
        author_username: x.authorUsername || '',
        author_display_name: x.authorDisplayName || '',
        author_photo_url: stripLargeInlineMedia(x.authorPhotoURL),
        story_type: x.storyType || 'text',
        text: x.text || '',
        background_color: x.backgroundColor || null,
        media_url: x.videoUrl || stripLargeInlineMedia(x.imageDataUrl),
        media_path: x.storagePath || null,
        media_mime: x.mediaMimeType || null,
        audio_url: stripLargeInlineMedia(x.audioUrl),
        audio_path: x.audioStoragePath || null,
        audio_title: x.audioTitle || null,
        audio_artist: x.audioArtist || null,
        audio_start_sec: typeof x.audioStartSec === 'number' ? x.audioStartSec : null,
        gradient: x.gradient || null,
        font_style: x.fontStyle || null,
        media_filter: x.mediaFilter || null,
        sticker: x.sticker || null,
        text_position: x.textPosition || null,
        audience: x.audience || 'everyone',
        allowed_uids: Array.isArray(x.allowedUids) ? x.allowedUids : [],
        excluded_uids: Array.isArray(x.excludedUids) ? x.excludedUids : [],
        duration_sec: typeof x.durationSec === 'number' ? Math.round(x.durationSec) : null,
        created_at: createdAt,
        expires_at: Date.parse(exp) > Date.parse(createdAt) ? exp : fallbackExp,
        updated_at: createdAt,
      };
    });
  });

  // 5. Communities, Members & Channels
  let commIds: string[] = [];
  await runTable('Communities', 'communities', async () => {
    const snap = await getDocs(query(collection(db, 'communities'), limit(300)));
    commIds = snap.docs.map((d) => d.id);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.communityId || d.id,
        name: x.name || 'Community',
        description: x.description || '',
        kind: x.kind || 'community',
        icon_color: x.iconColor || null,
        photo_url: stripLargeInlineMedia(x.photoURL),
        owner_uid: x.ownerUid || '',
        is_public: x.isPublic !== false,
        invite_code: x.inviteCode || null,
        member_count: Number(x.memberCount || 1),
        is_live: Boolean(x.isLive),
        live_title: x.liveTitle || null,
        live_started_by: x.liveStartedBy || null,
        live_started_at: x.liveStartedAt ? toIso(x.liveStartedAt) : null,
        created_at: toIso(x.createdAt),
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  await runTable('Community Members', 'community_members', async () => {
    const rows: Record<string, unknown>[] = [];
    for (const cid of commIds.slice(0, 60)) {
      const snap = await getDocs(query(collection(db, 'communities', cid, 'members'), limit(200)));
      for (const d of snap.docs) {
        const x = d.data();
        rows.push({
          id: `${cid}__${x.uid || d.id}`,
          community_id: cid,
          uid: x.uid || d.id,
          username: x.username || '',
          display_name: x.displayName || '',
          role: x.role || 'member',
          joined_at: toIso(x.joinedAt),
        });
      }
    }
    return rows;
  });

  await runTable('Community Channels', 'community_channels', async () => {
    const rows: Record<string, unknown>[] = [];
    for (const cid of commIds.slice(0, 60)) {
      const snap = await getDocs(query(collection(db, 'communities', cid, 'channels'), limit(100)));
      for (const d of snap.docs) {
        const x = d.data();
        rows.push({
          id: x.channelId || d.id,
          community_id: cid,
          name: x.name || 'general',
          description: x.description || '',
          type: x.type || 'subgroup',
          created_by: x.createdBy || '',
          created_at: toIso(x.createdAt),
        });
      }
    }
    return rows;
  });

  // 6. Reports
  await runTable('Reports', 'reports', async () => {
    const snap = await getDocs(query(collection(db, 'reports'), limit(300)));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.reportId || d.id,
        reporter_uid: x.reporterUid || '',
        target_type: x.targetType || 'user',
        target_id: x.targetId || '',
        reason: x.reason || '',
        details: x.details || '',
        status: x.status || 'open',
        moderator_notes: x.moderatorNotes || null,
        reviewed_by: x.reviewedBy || null,
        reviewed_at: x.reviewedAt ? toIso(x.reviewedAt) : null,
        created_at: toIso(x.createdAt),
      };
    });
  });

  // 7. Admins & Audit Logs
  await runTable('Admins', 'admins', async () => {
    const snap = await getDocs(query(collection(db, 'admins'), limit(100)));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        uid: x.uid || d.id,
        email: x.email || null,
        role: x.role || 'admin',
        created_at: toIso(x.createdAt),
      };
    });
  });

  await runTable('Admin Audit Logs', 'admin_audit_logs', async () => {
    const snap = await getDocs(query(collection(db, 'adminAuditLogs'), limit(300)));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.logId || d.id,
        actor_uid: x.actorUid || '',
        actor_email: x.actorEmail || '',
        action: x.action || '',
        target_type: x.targetType || 'admin',
        target_id: x.targetId || '',
        summary: x.summary || '',
        created_at: toIso(x.createdAt),
      };
    });
  });

  // 8. App Config (pwa & platform)
  await runTable('App Config', 'app_config', async () => {
    const snap = await getDocs(collection(db, 'appConfig'));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: d.id,
        payload: x,
        updated_by: x.updatedBy || null,
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  // 9. Support Chats & Messages
  let supportOwners: string[] = [];
  await runTable('Support Chats', 'support_chats', async () => {
    const snap = await getDocs(query(collection(db, 'supportChats'), limit(200)));
    supportOwners = snap.docs.map((d) => d.id);
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        owner_uid: x.ownerUid || d.id,
        username: x.username || '',
        display_name: x.displayName || '',
        photo_url: stripLargeInlineMedia(x.photoURL),
        status: x.status || 'open',
        last_message_text: x.lastMessageText || null,
        last_sender_role: x.lastSenderRole || null,
        admin_unread_count: Number(x.adminUnreadCount || 0),
        user_unread_count: Number(x.userUnreadCount || 0),
        created_at: toIso(x.createdAt),
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  await runTable('Support Messages', 'support_messages', async () => {
    const rows: Record<string, unknown>[] = [];
    for (const ownerUid of supportOwners.slice(0, 60)) {
      const snap = await getDocs(query(collection(db, 'supportChats', ownerUid, 'messages'), limit(100)));
      for (const d of snap.docs) {
        const x = d.data();
        rows.push({
          id: x.messageId || d.id,
          owner_uid: ownerUid,
          sender_uid: x.senderUid || '',
          sender_role: x.senderRole || 'user',
          sender_name: x.senderName || '',
          text: x.text || '',
          created_at: toIso(x.createdAt),
        });
      }
    }
    return rows;
  });

  // 10. Data Rights, Grievances, Feedback, Email Logs
  await runTable('Data Rights Requests', 'data_rights_requests', async () => {
    const snap = await getDocs(query(collection(db, 'dataRightsRequests'), limit(200)));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.requestId || d.id,
        uid: x.uid || '',
        username: x.username || '',
        email: x.email || null,
        request_type: x.requestType || 'access_export',
        details: x.details || '',
        status: x.status || 'submitted',
        admin_notes: x.adminNotes || null,
        reviewed_by: x.reviewedBy || null,
        created_at: toIso(x.createdAt),
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  await runTable('Grievances / Complaints', 'grievances', async () => {
    const snap = await getDocs(query(collection(db, 'grievances'), limit(200)));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.grievanceId || d.id,
        reference_id: x.referenceId || d.id,
        uid: x.uid || '',
        username: x.username || '',
        contact_email: x.contactEmail || null,
        category: x.category || 'other',
        subject: x.subject || '',
        description: x.description || '',
        status: x.status || 'open',
        responses: Array.isArray(x.responses) ? x.responses : [],
        reviewed_by: x.reviewedBy || null,
        created_at: toIso(x.createdAt),
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  await runTable('Feedback', 'feedback', async () => {
    const snap = await getDocs(query(collection(db, 'feedback'), limit(200)));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.feedbackId || d.id,
        reference_id: x.referenceId || d.id,
        uid: x.uid || '',
        username: x.username || '',
        display_name: x.displayName || null,
        contact_email: x.contactEmail || null,
        category: x.category || 'general',
        rating: Number(x.rating || 5),
        subject: x.subject || null,
        message: x.message || '',
        status: x.status || 'new',
        admin_reply: x.adminReply || null,
        reviewed_by: x.reviewedBy || null,
        created_at: toIso(x.createdAt),
        updated_at: toIso(x.updatedAt),
      };
    });
  });

  await runTable('Email Logs', 'email_logs', async () => {
    const snap = await getDocs(query(collection(db, 'emailLogs'), limit(200)));
    return snap.docs.map((d) => {
      const x = d.data();
      return {
        id: x.logId || d.id,
        triggered_by_uid: x.triggeredByUid || '',
        to_email: x.toEmail || '',
        recipient_name: x.recipientName || null,
        category: x.category || 'admin_test',
        subject: x.subject || '',
        body_preview: x.bodyPreview || null,
        reference_id: x.referenceId || null,
        status: x.status || 'not_configured',
        smtp_host: x.smtpHost || null,
        message_id: x.messageId || null,
        error_message: x.errorMessage || null,
        created_at: toIso(x.createdAt),
      };
    });
  });

  // 11. Per-user inbox metadata (current admin's own docs + visible linked devices)
  if (userIds.includes(user.uid)) {
    await runTable('Linked Devices (Mine)', 'linked_devices', async () => {
      const snap = await getDocs(query(collection(db, 'users', user.uid, 'linkedDevices'), limit(50)));
      return snap.docs.map((d) => {
        const x = d.data();
        return {
          device_id: x.deviceId || d.id,
          owner_uid: user.uid,
          device_name: x.deviceName || '',
          browser: x.browser || '',
          platform: x.platform || '',
          status: x.status || 'active',
          paired_via: x.pairedVia || 'web',
          last_active_at: toIso(x.lastActiveAt),
          created_at: toIso(x.createdAt),
        };
      });
    });
  }

  onProgress?.('Sync complete.', [...results]);
  return results;
}
