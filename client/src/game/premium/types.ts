/**
 * Premium cockpit — public data contracts.
 *
 * This package (src/premium/**) depends ONLY on `three`. It never imports game code, so it can be
 * copied verbatim into racing-parking-sim (client/src/game/premium/) and wired up through the
 * small adapter in ./adapter.ts.
 *
 * Coordinate frame of everything the cockpit builds (same as the game's CockpitRig contract):
 *   origin = driver's eye, forward = -Z, up = +Y, left-hand drive (car centreline at +X).
 */

/** Same levels as the game's GraphicsQuality plus an 'ultra' tier for capable GPUs. */
export type QualityLevel = 'low' | 'medium' | 'high' | 'ultra';

export type DriveMode = 'comfort' | 'dynamic' | 'performance';

/** Everything the cockpit and its instrument display can visualise. Only the first block is required. */
export interface CockpitTelemetry {
  /** |speed| in km/h. */
  speedKmh: number;
  rpm: number;
  /** 'R' | 'N' | '1'..'7' (the game currently uses 1..5). */
  gear: string;
  /** 0..1 */
  throttle: number;
  /** 0..1 */
  brake: number;
  /** Steering-wheel rotation in radians, + = clockwise as seen by the driver (turning right). */
  steeringWheelAngle: number;

  handbrake?: boolean;
  /** Body-frame acceleration in m/s². + = pushed to the right / accelerating forward. */
  accelLat?: number;
  accelLong?: number;
  driveMode?: DriveMode;
  /** True while the engine is on the rev limiter. */
  limiter?: boolean;
  /** Seconds. Race information, if any. */
  lapTime?: number;
  bestLapTime?: number | null;
  lap?: number;
  totalLaps?: number;
  /** Free-form objective line for the display, e.g. "CHECKPOINT 3/8" or "PARK IN BAY 4". */
  objective?: string;
  outsideTempC?: number;
  oilTempC?: number;
  coolantTempC?: number;
  /** 0..1 */
  fuel?: number;
  /** Local clock shown on the display, minutes since midnight. */
  clockMinutes?: number;
  headlights?: boolean;
}

/** Static vehicle characteristics the instruments are scaled to. */
export interface InstrumentSpec {
  idleRpm: number;
  /** Start of the red zone. */
  redlineRpm: number;
  /** End of the rev-counter scale. */
  maxRpm: number;
  maxSpeedKmh: number;
  /** Number of forward gears (for the gear indicator / shift strategy). */
  gears: number;
}

/** R8-V10-performance-class defaults (naturally aspirated 5.2 V10, 7-speed DCT). */
export const DEFAULT_INSTRUMENT_SPEC: InstrumentSpec = {
  idleRpm: 1100,
  redlineRpm: 8500,
  maxRpm: 9000,
  maxSpeedKmh: 340,
  gears: 7,
};

export function sanitizeTelemetry(t: Partial<CockpitTelemetry> | null | undefined): CockpitTelemetry {
  const n = (v: unknown, d = 0) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    ...(t ?? {}),
    speedKmh: Math.abs(n(t?.speedKmh)),
    rpm: Math.max(0, n(t?.rpm)),
    gear: typeof t?.gear === 'string' && t.gear.length ? t.gear : 'N',
    throttle: Math.min(1, Math.max(0, n(t?.throttle))),
    brake: Math.min(1, Math.max(0, n(t?.brake))),
    steeringWheelAngle: n(t?.steeringWheelAngle),
  };
}
