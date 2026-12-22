import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { LevelCatalogEntry } from '../client/src/game/types.ts';
import { CATALOG_PATH, defaultDbPath } from './paths.ts';

/**
 * Ordered schema migrations. Index i upgrades user_version i -> i+1.
 * Never edit a shipped migration; append a new one instead.
 */
const MIGRATIONS: readonly string[] = [
  /* v1 */ `
  CREATE TABLE IF NOT EXISTS players (
    id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
    graphics_quality TEXT NOT NULL DEFAULT 'high' CHECK (graphics_quality IN ('low', 'medium', 'high')),
    sound_enabled INTEGER NOT NULL DEFAULT 1 CHECK (sound_enabled IN (0, 1)),
    sound_volume REAL NOT NULL DEFAULT 0.6 CHECK (sound_volume >= 0 AND sound_volume <= 1),
    controls_json TEXT NOT NULL DEFAULT '{}',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS levels (
    id INTEGER PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('race', 'parking')),
    difficulty TEXT NOT NULL,
    completion_criteria TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS progress (
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    level_id INTEGER NOT NULL REFERENCES levels(id),
    completed INTEGER NOT NULL DEFAULT 0 CHECK (completed IN (0, 1)),
    best_score INTEGER NOT NULL DEFAULT 0,
    best_time REAL,
    stars INTEGER NOT NULL DEFAULT 0 CHECK (stars BETWEEN 0 AND 3),
    attempts INTEGER NOT NULL DEFAULT 0,
    completions INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (player_id, level_id)
  );

  CREATE TABLE IF NOT EXISTS level_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
    level_id INTEGER NOT NULL REFERENCES levels(id),
    completed INTEGER NOT NULL CHECK (completed IN (0, 1)),
    score INTEGER NOT NULL,
    time_seconds REAL NOT NULL,
    collisions INTEGER NOT NULL,
    stars INTEGER NOT NULL,
    dev_assisted INTEGER NOT NULL DEFAULT 0 CHECK (dev_assisted IN (0, 1)),
    fail_reason TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_progress_level ON progress(level_id);
  CREATE INDEX IF NOT EXISTS idx_progress_player_completed ON progress(player_id, completed);
  CREATE INDEX IF NOT EXISTS idx_levels_type ON levels(type);
  CREATE INDEX IF NOT EXISTS idx_runs_player_level ON level_runs(player_id, level_id, created_at);
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

/** Run `fn` inside BEGIN IMMEDIATE / COMMIT, rolling back on error. */
export function transaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw err;
  }
}

function migrate(db: DatabaseSync): void {
  const row = db.prepare('PRAGMA user_version').get() as { user_version: number } | undefined;
  const current = Number(row?.user_version ?? 0);
  if (current > SCHEMA_VERSION) {
    throw new Error(`Database schema v${current} is newer than this server (v${SCHEMA_VERSION}).`);
  }
  for (let v = current; v < SCHEMA_VERSION; v++) {
    transaction(db, () => {
      db.exec(MIGRATIONS[v]);
      db.exec(`PRAGMA user_version = ${v + 1}`);
    });
  }
}

export function loadCatalog(): LevelCatalogEntry[] {
  const parsed = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8')) as unknown;
  if (!Array.isArray(parsed)) throw new Error('shared/levelCatalog.json must be an array');
  return parsed as LevelCatalogEntry[];
}

function seedLevels(db: DatabaseSync, catalog: LevelCatalogEntry[]): void {
  const upsert = db.prepare(`
    INSERT INTO levels (id, slug, name, type, difficulty, completion_criteria)
    VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      slug = excluded.slug,
      name = excluded.name,
      type = excluded.type,
      difficulty = excluded.difficulty,
      completion_criteria = excluded.completion_criteria
  `);
  transaction(db, () => {
    for (const l of catalog) {
      upsert.run(l.id, l.slug, l.name, l.type, l.difficulty, l.completionCriteria);
    }
  });
}

/** Open (creating if needed), configure, migrate and seed the SQLite database. */
export function openDatabase(dbPath: string = defaultDbPath()): DatabaseSync {
  if (dbPath !== ':memory:') fs.mkdirSync(path.dirname(path.resolve(dbPath)), { recursive: true });
  const db = new DatabaseSync(dbPath, { timeout: 5000 });
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  migrate(db);
  seedLevels(db, loadCatalog());
  return db;
}
