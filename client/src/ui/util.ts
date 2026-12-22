import { LEVELS } from '../game/levels/levels';
import { DEFAULT_SETTINGS } from '../game/types';
import type {
  GameController,
  LevelDefinition,
  LevelResult,
  LevelType,
  PlayerSettings,
  ProgressRecord,
} from '../game/types';

/** All levels sorted by id (defensive copy). */
export function allLevels(): LevelDefinition[] {
  const list = Array.isArray(LEVELS) ? LEVELS.slice() : [];
  return list.sort((a, b) => a.id - b.id);
}

export function findLevel(id: number): LevelDefinition | null {
  return allLevels().find((l) => l.id === id) ?? null;
}

export function trackOf(type: LevelType): LevelDefinition[] {
  return allLevels().filter((l) => l.type === type);
}

export type ProgressMap = Map<number, ProgressRecord>;

export function toProgressMap(list: ProgressRecord[]): ProgressMap {
  const m: ProgressMap = new Map();
  for (const r of list) if (r && typeof r.levelId === 'number') m.set(r.levelId, r);
  return m;
}

/**
 * Racing (1..5) and parking (6..10) each unlock sequentially: the first level of each track
 * is always unlocked, level N needs the previous level of the same track completed.
 * Dev mode unlocks everything.
 */
export function isUnlocked(id: number, progress: ProgressMap, devActive: boolean): boolean {
  if (devActive) return true;
  const level = findLevel(id);
  if (!level) return id === 1 || id === 6;
  const track = trackOf(level.type);
  const idx = track.findIndex((l) => l.id === id);
  if (idx <= 0) return true;
  return !!progress.get(track[idx - 1].id)?.completed;
}

/** Lowest-id unlocked, not-yet-completed level (or level 1). */
export function pickPlayLevel(progress: ProgressMap, devActive: boolean): number {
  for (const l of allLevels()) {
    if (isUnlocked(l.id, progress, devActive) && !progress.get(l.id)?.completed) return l.id;
  }
  return allLevels()[0]?.id ?? 1;
}

export function nextLevelId(id: number): number | null {
  const levels = allLevels();
  const idx = levels.findIndex((l) => l.id === id);
  if (idx < 0 || idx >= levels.length - 1) return null;
  return levels[idx + 1].id;
}

export function prevLevelId(id: number): number | null {
  const levels = allLevels();
  const idx = levels.findIndex((l) => l.id === id);
  if (idx <= 0) return null;
  return levels[idx - 1].id;
}

/** Optimistically fold a result into the progress list (server/localStorage stays authoritative). */
export function mergeResult(list: ProgressRecord[], r: LevelResult): ProgressRecord[] {
  const out = list.filter((p) => p.levelId !== r.levelId);
  const prev = list.find((p) => p.levelId === r.levelId);
  const countsForBest = r.completed && !r.devAssisted;
  const rec: ProgressRecord = {
    levelId: r.levelId,
    completed: !!prev?.completed || r.completed,
    bestScore: Math.max(prev?.bestScore ?? 0, countsForBest ? r.score : 0),
    bestTime:
      countsForBest && (prev?.bestTime == null || r.timeSeconds < prev.bestTime)
        ? r.timeSeconds
        : prev?.bestTime ?? null,
    stars: Math.max(prev?.stars ?? 0, countsForBest ? r.stars : 0),
    attempts: prev?.attempts ?? 0,
    updatedAt: new Date().toISOString(),
  };
  out.push(rec);
  return out.sort((a, b) => a.levelId - b.levelId);
}

export function upsertRecord(list: ProgressRecord[], rec: ProgressRecord): ProgressRecord[] {
  const out = list.filter((p) => p.levelId !== rec.levelId);
  out.push(rec);
  return out.sort((a, b) => a.levelId - b.levelId);
}

export function normalizeSettings(s: Partial<PlayerSettings> | null | undefined): PlayerSettings {
  const src = s ?? {};
  const q = src.graphicsQuality;
  const c: Partial<PlayerSettings['controls']> = src.controls ?? {};
  return {
    graphicsQuality: q === 'low' || q === 'medium' || q === 'high' ? q : DEFAULT_SETTINGS.graphicsQuality,
    soundEnabled: typeof src.soundEnabled === 'boolean' ? src.soundEnabled : DEFAULT_SETTINGS.soundEnabled,
    soundVolume: clamp(num(src.soundVolume, DEFAULT_SETTINGS.soundVolume), 0, 1),
    controls: {
      steeringSensitivity: clamp(
        num(c.steeringSensitivity, DEFAULT_SETTINGS.controls.steeringSensitivity),
        0.5,
        1.5,
      ),
      invertSteering: typeof c.invertSteering === 'boolean' ? c.invertSteering : false,
      speedUnit: c.speedUnit === 'mph' ? 'mph' : 'kmh',
    },
  };
}

/** Push quality / sound / control preferences into the engine (optional methods guarded). */
export function applySettingsToGame(game: GameController, s: PlayerSettings): void {
  const q = new URLSearchParams(window.location.search).get('quality');
  safe(() => game.setQuality(q === 'low' || q === 'medium' || q === 'high' ? q : s.graphicsQuality));
  safe(() => game.setSound?.(s.soundEnabled, s.soundVolume));
  safe(() => game.setControlPreferences?.(s.controls));
}

export function safe(fn: () => void): void {
  try {
    fn();
  } catch (e) {
    console.warn('[ui] engine call failed', e);
  }
}

export function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

/** mm:ss.t */
export function formatTime(seconds: number | null | undefined): string {
  if (seconds == null || !Number.isFinite(seconds)) return '--:--.-';
  const s = Math.max(0, seconds);
  const tenths = Math.floor(s * 10);
  const m = Math.floor(tenths / 600);
  const sec = Math.floor((tenths % 600) / 10);
  const t = tenths % 10;
  return `${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${t}`;
}

export function starString(stars: number): string {
  const n = clamp(Math.round(num(stars, 0)), 0, 3);
  return '★'.repeat(n) + '☆'.repeat(3 - n);
}

export const KMH_TO_MPH = 0.621371;

export function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
