import type {
  ControlPreferences,
  GraphicsQuality,
  LevelResult,
  PlayerSettings,
} from '../client/src/game/types.ts';

export const PLAYER_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

/** Server-side copy of DEFAULT_SETTINGS (kept local so the server never executes client code). */
export const SERVER_DEFAULT_SETTINGS: PlayerSettings = {
  graphicsQuality: 'high',
  soundEnabled: true,
  soundVolume: 0.6,
  controls: { steeringSensitivity: 1, invertSteering: false, speedUnit: 'kmh' },
};

export type Validation<T> = { ok: true; value: T } | { ok: false; error: string };

const QUALITIES: readonly GraphicsQuality[] = ['low', 'medium', 'high'];
const SPEED_UNITS: readonly ControlPreferences['speedUnit'][] = ['kmh', 'mph'];

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

const fail = (error: string): { ok: false; error: string } => ({ ok: false, error });

export function validateLevelResult(body: unknown, levelExists: (id: number) => boolean): Validation<LevelResult> {
  if (!isPlainObject(body)) return fail('body must be a JSON object');
  const { levelId, completed, score, timeSeconds, collisions, stars, failReason, devAssisted } = body;

  if (typeof levelId !== 'number' || !Number.isInteger(levelId) || levelId < 1 || levelId > 10) {
    return fail('levelId must be an integer 1..10');
  }
  if (!levelExists(levelId)) return fail(`unknown levelId ${levelId}`);
  if (typeof completed !== 'boolean') return fail('completed must be a boolean');
  if (!isFiniteNumber(score) || score < 0) return fail('score must be a finite non-negative number');
  if (!isFiniteNumber(timeSeconds) || timeSeconds < 0) return fail('timeSeconds must be a finite non-negative number');
  if (!isFiniteNumber(collisions) || collisions < 0) return fail('collisions must be a finite non-negative number');
  if (!isFiniteNumber(stars) || stars < 0 || stars > 3) return fail('stars must be a number 0..3');
  if (failReason !== undefined && failReason !== null && typeof failReason !== 'string') {
    return fail('failReason must be a string');
  }
  if (devAssisted !== undefined && devAssisted !== null && typeof devAssisted !== 'boolean') {
    return fail('devAssisted must be a boolean');
  }
  if (score > 1e9 || timeSeconds > 1e7 || collisions > 1e6) return fail('value out of range');

  const value: LevelResult = {
    levelId,
    completed,
    score: Math.round(score),
    timeSeconds,
    collisions: Math.round(collisions),
    stars: Math.round(stars),
    devAssisted: devAssisted === true,
  };
  if (typeof failReason === 'string') value.failReason = failReason.slice(0, 200);
  return { ok: true, value };
}

export function validateSettings(body: unknown): Validation<PlayerSettings> {
  if (!isPlainObject(body)) return fail('body must be a JSON object');
  const { graphicsQuality, soundEnabled, soundVolume, controls } = body;

  if (typeof graphicsQuality !== 'string' || !QUALITIES.includes(graphicsQuality as GraphicsQuality)) {
    return fail('graphicsQuality must be one of low|medium|high');
  }
  if (typeof soundEnabled !== 'boolean') return fail('soundEnabled must be a boolean');
  if (!isFiniteNumber(soundVolume)) return fail('soundVolume must be a finite number');
  if (!isPlainObject(controls)) return fail('controls must be an object');

  const { steeringSensitivity, invertSteering, speedUnit } = controls;
  if (!isFiniteNumber(steeringSensitivity)) return fail('controls.steeringSensitivity must be a finite number');
  if (typeof invertSteering !== 'boolean') return fail('controls.invertSteering must be a boolean');
  if (typeof speedUnit !== 'string' || !SPEED_UNITS.includes(speedUnit as ControlPreferences['speedUnit'])) {
    return fail('controls.speedUnit must be kmh|mph');
  }

  return {
    ok: true,
    value: {
      graphicsQuality: graphicsQuality as GraphicsQuality,
      soundEnabled,
      soundVolume: clamp(soundVolume, 0, 1),
      controls: {
        steeringSensitivity: clamp(steeringSensitivity, 0.5, 1.5),
        invertSteering,
        speedUnit: speedUnit as ControlPreferences['speedUnit'],
      },
    },
  };
}

/** Lenient parse of a stored controls_json blob: anything invalid falls back to defaults. */
export function normalizeControls(raw: unknown): ControlPreferences {
  const d = SERVER_DEFAULT_SETTINGS.controls;
  const c = isPlainObject(raw) ? raw : {};
  return {
    steeringSensitivity: isFiniteNumber(c.steeringSensitivity)
      ? clamp(c.steeringSensitivity, 0.5, 1.5)
      : d.steeringSensitivity,
    invertSteering: typeof c.invertSteering === 'boolean' ? c.invertSteering : d.invertSteering,
    speedUnit: c.speedUnit === 'mph' || c.speedUnit === 'kmh' ? c.speedUnit : d.speedUnit,
  };
}
