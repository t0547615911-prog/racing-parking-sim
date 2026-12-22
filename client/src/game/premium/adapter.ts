/**
 * Game adapter — drop-in replacement for racing-parking-sim's
 * `client/src/game/environment/cockpit.ts :: createCockpit(quality): CockpitRig`.
 *
 * The game currently calls (Game.ts):
 *     cockpit.setSteering(v.steerAngle * 8);          // road-wheel angle × 8
 *     cockpit.setGauges(state.speedKmh, state.rpm, state.gear);
 * so the adapter converts the "× 8" value back to a road-wheel angle and applies a real steering
 * ratio. Nothing else in the game has to change for a first integration.
 *
 * For the full experience call `rig.premium.update(telemetryFromVehicle(...), dt)` once per frame
 * instead of setSteering/setGauges (throttle/brake bars, g-meter, lap timer, objective text …).
 */
import type * as THREE from 'three';
import { PremiumCockpit, type PremiumCockpitOptions } from './cockpit/PremiumCockpit';
import type { CockpitTelemetry, QualityLevel } from './types';

/** Structural copy of the game's CockpitRig (contracts.ts) so this package has no game imports. */
export interface CockpitRigLike {
  root: THREE.Group;
  setSteering(angle: number): void;
  setGauges(speedKmh: number, rpm: number, gear: string): void;
  dispose(): void;
}

export interface PremiumCockpitRig extends CockpitRigLike {
  /** Full API: update(), setLighting(), setTrim(), setPaint(), setDisplayLayout(), stats … */
  readonly premium: PremiumCockpit;
}

export interface GameCockpitOptions extends PremiumCockpitOptions {
  /** Factor the game multiplies the road-wheel angle by before calling setSteering (Game.ts: 8). */
  gameSteerFactor?: number;
  /**
   * Steering-wheel degrees per road-wheel degree. The game's lock is 0.6 rad at standstill, so
   * 13:1 gives ≈ 1.25 turns each way (the road car: ~15:1 with less lock).
   */
  steeringRatio?: number;
}

/**
 * Drop-in `createCockpit(quality)`. `quality` accepts the game's 'low' | 'medium' | 'high'
 * (plus 'ultra' for the prototype).
 */
export function createCockpit(quality: QualityLevel, opts: GameCockpitOptions = {}): PremiumCockpitRig {
  const { gameSteerFactor = 8, steeringRatio = 13, ...rest } = opts;
  const premium = new PremiumCockpit({ ...rest, quality });
  const k = steeringRatio / gameSteerFactor;
  return {
    root: premium.root,
    premium,
    setSteering: (angle: number) => premium.setSteering(angle * k),
    setGauges: (speedKmh: number, rpm: number, gear: string) => premium.setGauges(speedKmh, rpm, gear),
    dispose: () => premium.dispose(),
  };
}

/** Subset of the game's VehicleState (types.ts) used for the richer telemetry. */
export interface VehicleStateLike {
  speedKmh: number;
  rpm: number;
  gear: string;
  throttle: number;
  brake: number;
  handbrake: boolean;
  /** Signed speed along the car's forward axis, m/s. */
  forwardSpeed?: number;
}

export interface TelemetryExtras {
  /** Road-wheel angle in rad (Vehicle.steerAngle). */
  roadWheelAngle?: number;
  steeringRatio?: number;
  /** Body-frame accelerations in m/s² (+lat = right, +long = forward). */
  accelLat?: number;
  accelLong?: number;
  lap?: number;
  totalLaps?: number;
  lapTime?: number;
  bestLapTime?: number;
  /** Short objective text shown on the display, e.g. "PARK IN BAY 3" or "CHECKPOINT 4/9". */
  objective?: string;
  headlights?: boolean;
}

/** Map the game's VehicleState (+ optional extras) to CockpitTelemetry for `premium.update()`. */
export function telemetryFromVehicle(v: VehicleStateLike, x: TelemetryExtras = {}): Partial<CockpitTelemetry> {
  const t: Partial<CockpitTelemetry> = {
    speedKmh: v.speedKmh,
    rpm: v.rpm,
    gear: v.gear,
    throttle: v.throttle,
    brake: v.brake,
    handbrake: v.handbrake,
  };
  if (x.roadWheelAngle !== undefined) t.steeringWheelAngle = x.roadWheelAngle * (x.steeringRatio ?? 13);
  if (x.accelLat !== undefined) t.accelLat = x.accelLat;
  if (x.accelLong !== undefined) t.accelLong = x.accelLong;
  if (x.lap !== undefined) t.lap = x.lap;
  if (x.totalLaps !== undefined) t.totalLaps = x.totalLaps;
  if (x.lapTime !== undefined) t.lapTime = x.lapTime;
  if (x.bestLapTime !== undefined) t.bestLapTime = x.bestLapTime;
  if (x.objective !== undefined) t.objective = x.objective;
  if (x.headlights !== undefined) t.headlights = x.headlights;
  return t;
}
