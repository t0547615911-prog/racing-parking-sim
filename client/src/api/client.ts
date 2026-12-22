import type {
  LevelCatalogEntry,
  LevelResult,
  PlayerInfo,
  PlayerSettings,
  ProgressRecord,
} from '../game/types';
import { DEFAULT_SETTINGS } from '../game/types';
import catalogJson from '../../../shared/levelCatalog.json';

/**
 * Persistence client. Every method resolves (never rejects): on any network /
 * server failure it flips `online` to false and serves from localStorage.
 * Successful responses are mirrored into localStorage so offline mode shows the
 * latest known state. Results submitted while offline are queued and replayed
 * on the next successful request.
 */

const KEY_PLAYER_ID = 'rps.playerId';
const KEY_CREATED_AT = 'rps.createdAt';
const KEY_PROGRESS = 'rps.progress';
const KEY_SETTINGS = 'rps.settings';
const KEY_PENDING = 'rps.pendingResults';
const MAX_PENDING = 50;

const config = { baseUrl: '', timeoutMs: 4000 };
let online = true;
let memoryPlayerId: string | null = null;
let flushing: Promise<void> | null = null;

/** Test/integration hook (e.g. absolute base URL in Node). Not needed in the browser. */
export function configureApi(opts: { baseUrl?: string; timeoutMs?: number }): void {
  if (opts.baseUrl !== undefined) config.baseUrl = opts.baseUrl.replace(/\/$/, '');
  if (opts.timeoutMs !== undefined) config.timeoutMs = opts.timeoutMs;
}

// ---------------------------------------------------------------------------
// localStorage helpers (all failure-tolerant)
// ---------------------------------------------------------------------------

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

function readJson<T>(key: string): T | null {
  try {
    const raw = storage()?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown): void {
  try {
    storage()?.setItem(key, JSON.stringify(value));
  } catch {
    /* quota / private mode: ignore */
  }
}

function randomId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {
    /* insecure context */
  }
  const hex = (n: number) =>
    Array.from({ length: n }, () => Math.floor(Math.random() * 16).toString(16)).join('');
  return `${hex(8)}-${hex(4)}-4${hex(3)}-${hex(4)}-${hex(12)}`;
}

const PLAYER_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

function playerId(): string {
  const s = storage();
  try {
    const existing = s?.getItem(KEY_PLAYER_ID);
    if (existing && PLAYER_ID_RE.test(existing)) return existing;
  } catch {
    /* fall through */
  }
  memoryPlayerId ??= randomId();
  try {
    s?.setItem(KEY_PLAYER_ID, memoryPlayerId);
    if (!s?.getItem(KEY_CREATED_AT)) s?.setItem(KEY_CREATED_AT, new Date().toISOString());
  } catch {
    /* ignore */
  }
  return memoryPlayerId;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function normalizeSettings(s: Partial<PlayerSettings> | null | undefined): PlayerSettings {
  const d = DEFAULT_SETTINGS;
  const c: Partial<PlayerSettings['controls']> = s?.controls ?? {};
  const q = s?.graphicsQuality;
  return {
    graphicsQuality: q === 'low' || q === 'medium' || q === 'high' ? q : d.graphicsQuality,
    soundEnabled: typeof s?.soundEnabled === 'boolean' ? s.soundEnabled : d.soundEnabled,
    soundVolume:
      typeof s?.soundVolume === 'number' && Number.isFinite(s.soundVolume)
        ? clamp(s.soundVolume, 0, 1)
        : d.soundVolume,
    controls: {
      steeringSensitivity:
        typeof c.steeringSensitivity === 'number' && Number.isFinite(c.steeringSensitivity)
          ? clamp(c.steeringSensitivity, 0.5, 1.5)
          : d.controls.steeringSensitivity,
      invertSteering: typeof c.invertSteering === 'boolean' ? c.invertSteering : d.controls.invertSteering,
      speedUnit: c.speedUnit === 'mph' || c.speedUnit === 'kmh' ? c.speedUnit : d.controls.speedUnit,
    },
  };
}

type ProgressMap = Record<string, ProgressRecord>;

const localProgress = (): ProgressMap => readJson<ProgressMap>(KEY_PROGRESS) ?? {};
const localSettings = (): PlayerSettings => normalizeSettings(readJson<PlayerSettings>(KEY_SETTINGS));

/** Best-only merge; mirrors server/store.ts mergeProgress. */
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

function applyLocalResult(r: LevelResult): ProgressRecord {
  const map = localProgress();
  const rec = mergeProgress(map[String(r.levelId)] ?? null, r, new Date().toISOString());
  map[String(r.levelId)] = rec;
  writeJson(KEY_PROGRESS, map);
  return rec;
}

// ---------------------------------------------------------------------------
// HTTP
// ---------------------------------------------------------------------------

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), config.timeoutMs);
  try {
    const res = await fetch(`${config.baseUrl}${path}`, {
      method,
      headers: {
        'X-Player-Id': playerId(),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = (await res.json()) as T;
    online = true;
    return data;
  } catch (err) {
    online = false;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Replay results that were recorded while offline (best effort, in order). */
function flushPending(): Promise<void> {
  flushing ??= (async () => {
    try {
      let queue = readJson<LevelResult[]>(KEY_PENDING) ?? [];
      while (queue.length > 0) {
        await request<ProgressRecord>('POST', '/api/progress', queue[0]);
        queue = queue.slice(1);
        writeJson(KEY_PENDING, queue);
      }
    } catch {
      /* stay queued */
    } finally {
      flushing = null;
    }
  })();
  return flushing;
}

const hasPending = () => (readJson<LevelResult[]>(KEY_PENDING)?.length ?? 0) > 0;

function enqueuePending(r: LevelResult): void {
  const queue = readJson<LevelResult[]>(KEY_PENDING) ?? [];
  queue.push(r);
  writeJson(KEY_PENDING, queue.slice(-MAX_PENDING));
}

// ---------------------------------------------------------------------------
// Public API (contract: docs/ARCHITECTURE.md)
// ---------------------------------------------------------------------------

export const api = {
  async getPlayer(): Promise<PlayerInfo> {
    try {
      const info = await request<PlayerInfo>('GET', '/api/player');
      writeJson(KEY_SETTINGS, info.settings);
      try {
        storage()?.setItem(KEY_CREATED_AT, info.createdAt);
      } catch {
        /* ignore */
      }
      return { ...info, settings: normalizeSettings(info.settings) };
    } catch {
      let createdAt = new Date().toISOString();
      try {
        createdAt = storage()?.getItem(KEY_CREATED_AT) || createdAt;
      } catch {
        /* ignore */
      }
      return { id: playerId(), createdAt, settings: localSettings() };
    }
  },

  async getLevels(): Promise<LevelCatalogEntry[]> {
    try {
      const levels = await request<LevelCatalogEntry[]>('GET', '/api/levels');
      if (Array.isArray(levels) && levels.length > 0) return levels;
    } catch {
      /* fall back */
    }
    return (catalogJson as LevelCatalogEntry[]).map((l) => ({ ...l }));
  },

  async getProgress(): Promise<ProgressRecord[]> {
    try {
      if (hasPending()) await flushPending();
      const rows = await request<ProgressRecord[]>('GET', '/api/progress');
      if (!hasPending()) {
        const map: ProgressMap = {};
        for (const r of rows) map[String(r.levelId)] = r;
        writeJson(KEY_PROGRESS, map);
      }
      return rows;
    } catch {
      return Object.values(localProgress()).sort((a, b) => a.levelId - b.levelId);
    }
  },

  async submitResult(r: LevelResult): Promise<ProgressRecord | null> {
    let local: ProgressRecord | null = null;
    try {
      local = applyLocalResult(r);
    } catch {
      local = null;
    }
    try {
      if (hasPending()) await flushPending();
      const rec = await request<ProgressRecord>('POST', '/api/progress', r);
      const map = localProgress();
      map[String(rec.levelId)] = rec;
      writeJson(KEY_PROGRESS, map);
      return rec;
    } catch (err) {
      // Network failure / timeout => queue for later. HTTP 4xx (invalid result) is not retried.
      if (!(err instanceof Error && /^HTTP 4\d\d$/.test(err.message))) enqueuePending(r);
      return local;
    }
  },

  async getSettings(): Promise<PlayerSettings> {
    try {
      const s = normalizeSettings(await request<PlayerSettings>('GET', '/api/settings'));
      writeJson(KEY_SETTINGS, s);
      return s;
    } catch {
      return localSettings();
    }
  },

  async saveSettings(s: PlayerSettings): Promise<PlayerSettings> {
    const local = normalizeSettings(s);
    writeJson(KEY_SETTINGS, local);
    try {
      const saved = normalizeSettings(await request<PlayerSettings>('PUT', '/api/settings', local));
      writeJson(KEY_SETTINGS, saved);
      return saved;
    } catch {
      return local;
    }
  },

  isOnline(): boolean {
    return online;
  },
};
