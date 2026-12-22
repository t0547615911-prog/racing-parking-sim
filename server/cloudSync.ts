import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PlayerSettings, ProgressRecord } from '../client/src/game/types.ts';
import { ROOT_DIR } from './paths.ts';

/**
 * Optional, best-effort Supabase mirror. SQLite stays the source of truth:
 * every call here is fire-and-forget, time-boxed (5 s) and never throws.
 * The key is only ever held in memory on the server; never logged or returned.
 */

export type CloudKeyType = 'service_role' | 'anon';

export interface CloudSyncStatus {
  enabled: boolean;
  keyType: CloudKeyType | null;
  lastSyncAt: string | null;
  lastError: string | null;
  pending: number;
}

export interface CloudSync {
  status(): CloudSyncStatus;
  mirrorPlayer(p: { id: string; createdAt: string; lastSeenAt: string }): void;
  mirrorProgress(playerId: string, rec: ProgressRecord): void;
  mirrorSettings(playerId: string, s: PlayerSettings, updatedAt: string): void;
  /** Wait (bounded) for in-flight upserts, e.g. on shutdown. */
  flush(timeoutMs?: number): Promise<void>;
}

interface CloudConfig {
  url: string;
  key: string;
  keyType: CloudKeyType;
}

const PLACEHOLDER_KEYS = new Set(['your-anon-key', 'your-service-role-key']);
const TIMEOUT_MS = 5000;
const LOG_INTERVAL_MS = 60_000;

/** Load repo-root `.env.local` (or $RPS_ENV_FILE) into process.env if present. */
export function loadEnvLocal(): void {
  const file = process.env.RPS_ENV_FILE || path.join(ROOT_DIR, '.env.local');
  if (!fs.existsSync(file)) return;
  try {
    process.loadEnvFile(file);
  } catch (err) {
    console.warn(`[cloudSync] could not load ${path.basename(file)}: ${(err as Error).message}`);
  }
}

export function resolveCloudConfig(env: NodeJS.ProcessEnv = process.env): CloudConfig | null {
  if (env.RPS_CLOUD_SYNC === 'off') return null;
  const url = (env.SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL || '').trim();
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = (env.SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '').trim();
  const key = serviceKey || anonKey;
  if (!url || !key || PLACEHOLDER_KEYS.has(key)) return null;
  if (!/^https?:\/\//.test(url)) return null;
  return { url, key, keyType: serviceKey ? 'service_role' : 'anon' };
}

const DISABLED: CloudSync = {
  status: () => ({ enabled: false, keyType: null, lastSyncAt: null, lastError: null, pending: 0 }),
  mirrorPlayer: () => {},
  mirrorProgress: () => {},
  mirrorSettings: () => {},
  flush: async () => {},
};

export function createCloudSync(config: CloudConfig | null = resolveCloudConfig()): CloudSync {
  if (!config) return DISABLED;

  let clientPromise: Promise<SupabaseClient> | null = null;
  const getClient = (): Promise<SupabaseClient> => {
    clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
      createClient(config.url, config.key, { auth: { persistSession: false, autoRefreshToken: false } }),
    );
    return clientPromise;
  };

  let lastSyncAt: string | null = null;
  let lastError: string | null = null;
  let lastLogAt = 0;
  const inFlight = new Set<Promise<void>>();

  const scrub = (msg: string): string => msg.split(config.key).join('***').slice(0, 300);

  const upsert = (table: string, row: Record<string, unknown>, onConflict: string): void => {
    const p = (async () => {
      try {
        const client = await getClient();
        const { error } = await client
          .from(table)
          .upsert(row, { onConflict })
          .abortSignal(AbortSignal.timeout(TIMEOUT_MS));
        if (error) throw new Error(error.message || 'upsert failed');
        lastSyncAt = new Date().toISOString();
        lastError = null;
      } catch (err) {
        lastError = scrub(`${table}: ${(err as Error)?.message ?? String(err)}`);
        const now = Date.now();
        if (now - lastLogAt >= LOG_INTERVAL_MS) {
          lastLogAt = now;
          console.warn(`[cloudSync] mirror failed (further errors suppressed for 60s): ${lastError}`);
        }
      }
    })();
    inFlight.add(p);
    void p.finally(() => inFlight.delete(p));
  };

  console.log(`[cloudSync] enabled (keyType=${config.keyType})`);

  return {
    status: () => ({ enabled: true, keyType: config.keyType, lastSyncAt, lastError, pending: inFlight.size }),
    mirrorPlayer(p) {
      upsert('rps_players', { id: p.id, created_at: p.createdAt, last_seen_at: p.lastSeenAt }, 'id');
    },
    mirrorProgress(playerId, rec) {
      upsert(
        'rps_progress',
        {
          player_id: playerId,
          level_id: rec.levelId,
          completed: rec.completed,
          best_score: rec.bestScore,
          best_time: rec.bestTime,
          stars: rec.stars,
          attempts: rec.attempts,
          updated_at: rec.updatedAt,
        },
        'player_id,level_id',
      );
    },
    mirrorSettings(playerId, s, updatedAt) {
      upsert(
        'rps_settings',
        {
          player_id: playerId,
          graphics_quality: s.graphicsQuality,
          sound_enabled: s.soundEnabled,
          sound_volume: s.soundVolume,
          controls: s.controls,
          updated_at: updatedAt,
        },
        'player_id',
      );
    },
    async flush(timeoutMs = TIMEOUT_MS) {
      if (inFlight.size === 0) return;
      await Promise.race([
        Promise.allSettled([...inFlight]),
        new Promise((r) => setTimeout(r, timeoutMs).unref()),
      ]);
    },
  };
}
