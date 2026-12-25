import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  getSupabaseAdminKeyCandidates,
  getSupabaseServerConfig,
  isSupabaseKeyRejectedError,
} from '../_supabaseAdmin.js';

export interface SupportAiGlobalSettings {
  enabled: boolean;
  updatedAt: string | null;
  updatedBy: string | null;
  persisted: boolean;
}

const APP_CONFIG_ID = 'support_ai';
const CACHE_TTL_MS = 15_000;

let cached: { value: SupportAiGlobalSettings; loadedAt: number } | null = null;
let fallbackState: SupportAiGlobalSettings = {
  enabled: true,
  updatedAt: null,
  updatedBy: null,
  persisted: false,
};

function getCandidateClients(): SupabaseClient[] {
  const cfg = getSupabaseServerConfig();
  if (!cfg.supabaseUrl) return [];
  const candidates = getSupabaseAdminKeyCandidates().filter((c) => c.format !== 'sb_publishable');
  return candidates.map((c) =>
    createClient(cfg.supabaseUrl, c.value, {
      auth: { autoRefreshToken: false, persistSession: false },
    }),
  );
}

export function invalidateSupportAiSettingsCache(): void {
  cached = null;
}

/**
 * Load global Charlie AI ON/OFF flag from Supabase `app_config` (id = 'support_ai').
 * Defaults to `enabled: true` so Charlie replies immediately unless an Admin turns it OFF.
 */
export async function getSupportAiGlobalSettings(forceFresh = false): Promise<SupportAiGlobalSettings> {
  if (!forceFresh && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return cached.value;
  }

  try {
    const clients = getCandidateClients();
    for (const client of clients) {
      const { data, error } = await client
        .from('app_config')
        .select('payload, updated_at, updated_by')
        .eq('id', APP_CONFIG_ID)
        .maybeSingle();

      if (error) {
        if (isSupabaseKeyRejectedError(error.message)) continue;
        break;
      }

      if (data && data.payload && typeof data.payload === 'object') {
        const p = data.payload as Record<string, unknown>;
        const value: SupportAiGlobalSettings = {
          enabled: p.enabled !== false,
          updatedAt: typeof data.updated_at === 'string' ? data.updated_at : null,
          updatedBy: typeof data.updated_by === 'string' ? data.updated_by : null,
          persisted: true,
        };
        fallbackState = value;
        cached = { value, loadedAt: Date.now() };
        return value;
      }

      const value: SupportAiGlobalSettings = {
        enabled: fallbackState.enabled,
        updatedAt: fallbackState.updatedAt,
        updatedBy: fallbackState.updatedBy,
        persisted: true,
      };
      cached = { value, loadedAt: Date.now() };
      return value;
    }
  } catch {
    // Fall back safely to in-memory state (defaults to enabled: true)
  }

  cached = { value: fallbackState, loadedAt: Date.now() };
  return fallbackState;
}

/**
 * Persist global Charlie AI ON/OFF flag to Supabase `app_config` (id = 'support_ai').
 * Always updates in-memory state so the toggle takes effect immediately in this instance.
 */
export async function setSupportAiGlobalEnabled(
  enabled: boolean,
  updatedByUid: string,
): Promise<SupportAiGlobalSettings & { warning?: string }> {
  const nowIso = new Date().toISOString();
  const next: SupportAiGlobalSettings = {
    enabled: Boolean(enabled),
    updatedAt: nowIso,
    updatedBy: updatedByUid,
    persisted: false,
  };

  let warning: string | undefined;
  try {
    const clients = getCandidateClients();
    if (clients.length === 0) {
      warning = 'Supabase admin client is not configured; applied in memory for this instance.';
    } else {
      let lastErr: string | undefined;
      for (const client of clients) {
        const { error } = await client
          .from('app_config')
          .upsert(
            {
              id: APP_CONFIG_ID,
              payload: { enabled: next.enabled },
              updated_by: updatedByUid,
              updated_at: nowIso,
            },
            { onConflict: 'id' },
          );
        if (!error) {
          next.persisted = true;
          lastErr = undefined;
          break;
        }
        lastErr = error.message;
        if (!isSupabaseKeyRejectedError(error.message)) break;
      }
      if (lastErr) {
        warning = `${lastErr} (applied in memory for this instance)`;
      }
    }
  } catch (err) {
    warning = err instanceof Error ? err.message : 'Database save failed; applied in memory.';
  }

  fallbackState = next;
  cached = { value: next, loadedAt: Date.now() };
  return warning ? { ...next, warning } : next;
}
