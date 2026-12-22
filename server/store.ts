import type { DatabaseSync, StatementSync } from 'node:sqlite';
import type {
  GraphicsQuality,
  LevelCatalogEntry,
  LevelResult,
  PlayerInfo,
  PlayerSettings,
  ProgressRecord,
} from '../client/src/game/types.ts';
import { openDatabase, transaction } from './db.ts';
import { normalizeControls, SERVER_DEFAULT_SETTINGS } from './validate.ts';

/**
 * Persistence boundary. HTTP handlers only talk to this interface, so an
 * optional cloud mirror (e.g. a remote sync adapter) can later be added as a
 * decorator: `createMirroredStore(local, remote)` that delegates reads/writes to
 * the local SQLite store and enqueues writes for the remote, without touching
 * routes or the client.
 */
export interface Store {
  ensurePlayer(playerId: string): PlayerInfo;
  listLevels(): LevelCatalogEntry[];
  levelExists(levelId: number): boolean;
  getProgress(playerId: string): ProgressRecord[];
  recordResult(playerId: string, result: LevelResult): ProgressRecord;
  getSettings(playerId: string): PlayerSettings;
  saveSettings(playerId: string, settings: PlayerSettings): PlayerSettings;
  close(): void;
}

interface ProgressRow {
  level_id: number;
  completed: number;
  best_score: number;
  best_time: number | null;
  stars: number;
  attempts: number;
  completions: number;
  updated_at: string;
}

interface SettingsRow {
  graphics_quality: string;
  sound_enabled: number;
  sound_volume: number;
  controls_json: string;
}

/**
 * Pure best-only merge (mirrored in client/src/api/client.ts for offline mode):
 * attempts always +1; completion is sticky; best score / time / stars only improve
 * and only from completed, non-dev-assisted runs.
 */
export function mergeProgress(prev: ProgressRecord | null, r: LevelResult, now: string): ProgressRecord {
  const base: ProgressRecord = prev ?? {
    levelId: r.levelId,
    completed: false,
    bestScore: 0,
    bestTime: null,
    stars: 0,
    attempts: 0,
    updatedAt: now,
  };
  const next: ProgressRecord = { ...base, attempts: base.attempts + 1, updatedAt: now };
  if (r.completed) {
    next.completed = true;
    if (!r.devAssisted) {
      next.bestScore = Math.max(base.bestScore, Math.round(r.score));
      next.bestTime = base.bestTime === null ? r.timeSeconds : Math.min(base.bestTime, r.timeSeconds);
      next.stars = Math.max(base.stars, Math.round(r.stars));
    }
  }
  return next;
}

function rowToProgress(row: ProgressRow): ProgressRecord {
  return {
    levelId: Number(row.level_id),
    completed: Number(row.completed) === 1,
    bestScore: Number(row.best_score),
    bestTime: row.best_time === null ? null : Number(row.best_time),
    stars: Number(row.stars),
    attempts: Number(row.attempts),
    updatedAt: String(row.updated_at),
  };
}

function rowToSettings(row: SettingsRow | undefined): PlayerSettings {
  if (!row) return structuredClone(SERVER_DEFAULT_SETTINGS);
  let controlsRaw: unknown = null;
  try {
    controlsRaw = JSON.parse(row.controls_json);
  } catch {
    controlsRaw = null;
  }
  const q = row.graphics_quality;
  return {
    graphicsQuality: q === 'low' || q === 'medium' || q === 'high' ? (q as GraphicsQuality) : 'high',
    soundEnabled: Number(row.sound_enabled) === 1,
    soundVolume: Number(row.sound_volume),
    controls: normalizeControls(controlsRaw),
  };
}

export function createSqliteStore(db: DatabaseSync = openDatabase()): Store {
  const s = {
    upsertPlayer: db.prepare(`
      INSERT INTO players (id, created_at, last_seen_at) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at`),
    getPlayer: db.prepare('SELECT id, created_at FROM players WHERE id = ?'),
    insertDefaultSettings: db.prepare(`
      INSERT OR IGNORE INTO settings (player_id, graphics_quality, sound_enabled, sound_volume, controls_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)`),
    getSettings: db.prepare(
      'SELECT graphics_quality, sound_enabled, sound_volume, controls_json FROM settings WHERE player_id = ?',
    ),
    upsertSettings: db.prepare(`
      INSERT INTO settings (player_id, graphics_quality, sound_enabled, sound_volume, controls_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(player_id) DO UPDATE SET
        graphics_quality = excluded.graphics_quality,
        sound_enabled = excluded.sound_enabled,
        sound_volume = excluded.sound_volume,
        controls_json = excluded.controls_json,
        updated_at = excluded.updated_at`),
    listLevels: db.prepare(
      'SELECT id, slug, name, type, difficulty, completion_criteria FROM levels ORDER BY id',
    ),
    levelExists: db.prepare('SELECT 1 AS ok FROM levels WHERE id = ?'),
    listProgress: db.prepare(`
      SELECT level_id, completed, best_score, best_time, stars, attempts, completions, updated_at
      FROM progress WHERE player_id = ? ORDER BY level_id`),
    getProgress: db.prepare(`
      SELECT level_id, completed, best_score, best_time, stars, attempts, completions, updated_at
      FROM progress WHERE player_id = ? AND level_id = ?`),
    upsertProgress: db.prepare(`
      INSERT INTO progress (player_id, level_id, completed, best_score, best_time, stars, attempts, completions, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(player_id, level_id) DO UPDATE SET
        completed = excluded.completed,
        best_score = excluded.best_score,
        best_time = excluded.best_time,
        stars = excluded.stars,
        attempts = excluded.attempts,
        completions = excluded.completions,
        updated_at = excluded.updated_at`),
    insertRun: db.prepare(`
      INSERT INTO level_runs (player_id, level_id, completed, score, time_seconds, collisions, stars, dev_assisted, fail_reason, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
  } satisfies Record<string, StatementSync>;

  const d = SERVER_DEFAULT_SETTINGS;
  let closed = false;

  const ensurePlayerRows = (playerId: string, now: string): void => {
    s.upsertPlayer.run(playerId, now, now);
    s.insertDefaultSettings.run(
      playerId,
      d.graphicsQuality,
      d.soundEnabled ? 1 : 0,
      d.soundVolume,
      JSON.stringify(d.controls),
      now,
    );
  };

  return {
    ensurePlayer(playerId) {
      const now = new Date().toISOString();
      return transaction(db, () => {
        ensurePlayerRows(playerId, now);
        const p = s.getPlayer.get(playerId) as { id: string; created_at: string };
        return {
          id: p.id,
          createdAt: p.created_at,
          settings: rowToSettings(s.getSettings.get(playerId) as SettingsRow | undefined),
        };
      });
    },

    listLevels() {
      return (s.listLevels.all() as Record<string, unknown>[]).map((r) => ({
        id: Number(r.id),
        slug: String(r.slug),
        name: String(r.name),
        type: r.type as LevelCatalogEntry['type'],
        difficulty: r.difficulty as LevelCatalogEntry['difficulty'],
        completionCriteria: String(r.completion_criteria),
      }));
    },

    levelExists(levelId) {
      return s.levelExists.get(levelId) !== undefined;
    },

    getProgress(playerId) {
      return (s.listProgress.all(playerId) as unknown as ProgressRow[]).map(rowToProgress);
    },

    recordResult(playerId, r) {
      const now = new Date().toISOString();
      return transaction(db, () => {
        ensurePlayerRows(playerId, now);
        const row = s.getProgress.get(playerId, r.levelId) as ProgressRow | undefined;
        const prev = row ? rowToProgress(row) : null;
        const next = mergeProgress(prev, r, now);
        const completions = Number(row?.completions ?? 0) + (r.completed ? 1 : 0);
        s.upsertProgress.run(
          playerId,
          r.levelId,
          next.completed ? 1 : 0,
          next.bestScore,
          next.bestTime,
          next.stars,
          next.attempts,
          completions,
          now,
        );
        s.insertRun.run(
          playerId,
          r.levelId,
          r.completed ? 1 : 0,
          Math.round(r.score),
          r.timeSeconds,
          Math.round(r.collisions),
          Math.round(r.stars),
          r.devAssisted ? 1 : 0,
          r.failReason ?? null,
          now,
        );
        return next;
      });
    },

    getSettings(playerId) {
      return rowToSettings(s.getSettings.get(playerId) as SettingsRow | undefined);
    },

    saveSettings(playerId, settings) {
      const now = new Date().toISOString();
      return transaction(db, () => {
        ensurePlayerRows(playerId, now);
        s.upsertSettings.run(
          playerId,
          settings.graphicsQuality,
          settings.soundEnabled ? 1 : 0,
          settings.soundVolume,
          JSON.stringify(settings.controls),
          now,
        );
        return rowToSettings(s.getSettings.get(playerId) as SettingsRow | undefined);
      });
    },

    close() {
      if (closed) return;
      closed = true;
      try {
        db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      } catch {
        /* best effort */
      }
      db.close();
    },
  };
}
