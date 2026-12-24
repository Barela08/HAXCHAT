/**
 * ES Module entry point for HAXCHAT's hybrid Firebase RTDB + Supabase data service.
 * Re-exports the full TypeScript implementation from ./dataService.ts so imports
 * using './lib/dataService.js' work cleanly across bundlers and tools.
 */
export {
  dataService,
  flushPendingSyncQueue,
  getActiveUpdates,
  getHybridHealth,
  getMessages,
  getUserChats,
  hardDeleteAccount,
  hardDeleteMedia,
  hardDeleteMessage,
  hardDeleteUpdate,
  isRtdbConfigured,
  isSupabaseConfigured,
  saveChat,
  saveMessage,
  saveUpdate,
  saveUser,
  SUPABASE_MEDIA_BUCKET,
  uploadMediaToSupabase,
} from './dataService.ts';
