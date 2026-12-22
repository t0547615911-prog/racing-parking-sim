/**
 * LevelRuntime — pure objective logic (race checkpoints / parking detection, timers, scoring).
 * No three / rapier imports: unit-testable in node.
 */
import type { LevelRuntimeApi } from '../contracts';
import type {
  CheckpointDef,
  LevelDefinition,
  LevelResult,
  ObjectiveSnapshot,
  ObjectiveStatus,
  ParkingSnapshot,
  VehicleState,
} from '../types';

/** Checkpoint detection tolerances. */
export const GATE_LATERAL_MARGIN = 0.5;
export const GATE_DEPTH = 4;
export const PARK_STOP_SPEED = 0.5;

/** Smallest absolute angular difference between two yaws (0..PI). */
export function angleDiff(a: number, b: number): number {
  let d = (a - b) % (Math.PI * 2);
  if (d < 0) d += Math.PI * 2;
  return d > Math.PI ? Math.PI * 2 - d : d;
}

export function computeStars(
  completed: boolean,
  time: number,
  parTime: number,
  collisions: number,
  precision: number | null,
): number {
  if (!completed) return 0;
  const precOk = precision === null || precision >= 0.7;
  if (time <= parTime && collisions === 0 && precOk) return 3;
  if (time <= parTime * 1.4 && collisions <= 1) return 2;
  return 1;
}

export class LevelRuntime implements LevelRuntimeApi {
  readonly level: LevelDefinition;
  private status: ObjectiveStatus = 'ready';
  private elapsed = 0;
  private collisions = 0;
  private cpIndex = 0;
  private lap = 1;
  private readonly laps: number;
  private readonly checkpoints: CheckpointDef[];
  private lastPassed: CheckpointDef | null = null;
  private hold = 0;
  private parking: ParkingSnapshot | undefined;
  private lastPrecision = 0;
  private message = '';
  private failReason: string | undefined;
  private result: LevelResult | null = null;
  private last: ObjectiveSnapshot;

  constructor(level: LevelDefinition) {
    this.level = level;
    this.checkpoints = level.type === 'race' ? (level.checkpoints ?? []) : [];
    this.laps = level.type === 'race' ? Math.max(1, Math.floor(level.laps ?? 1)) : 1;
    if (level.type === 'parking') {
      this.parking = { inSpot: false, aligned: false, stopped: true, distance: 0, angleError: 0, holdProgress: 0 };
    }
    this.message = level.objective;
    this.last = this.buildSnapshot();
  }

  start(): void {
    if (this.status !== 'ready') return;
    this.status = 'running';
    this.message = this.level.type === 'race' ? this.raceMessage() : this.level.objective;
    this.last = this.buildSnapshot();
  }

  update(dt: number, vehicle: VehicleState): ObjectiveSnapshot {
    if (this.status !== 'running') return this.last;
    const step = Number.isFinite(dt) && dt > 0 ? Math.min(dt, 0.25) : 0;
    this.elapsed += step;

    if (this.level.type === 'race') this.updateRace(vehicle);
    else this.updateParking(step, vehicle);

    if (this.status === 'running') {
      const limit = this.level.timeLimit;
      if (limit > 0 && this.elapsed >= limit) this.fail("Time's up!");
    }
    this.last = this.buildSnapshot();
    return this.last;
  }

  registerCollision(): void {
    if (this.status !== 'running') return;
    this.collisions++;
    const max = this.level.maxCollisions;
    if (max !== undefined && this.collisions > max) {
      this.fail('Too many collisions');
    } else if (max !== undefined) {
      this.message = `Collision! ${Math.max(0, max - this.collisions)} left`;
    }
    this.last = this.buildSnapshot();
  }

  snapshot(): ObjectiveSnapshot {
    return this.last;
  }

  getRespawn(): { position: { x: number; y: number; z: number }; rotationY: number } {
    const cp = this.lastPassed;
    if (cp) return { position: { x: cp.position.x, y: 0, z: cp.position.z }, rotationY: cp.rotationY };
    const s = this.level.start;
    return { position: { x: s.position.x, y: s.position.y, z: s.position.z }, rotationY: s.rotationY };
  }

  forceComplete(): void {
    if (this.status === 'completed' || this.status === 'failed') return;
    if (this.status === 'ready') this.status = 'running';
    if (this.level.type === 'race') {
      this.cpIndex = this.checkpoints.length;
      this.lap = this.laps;
      this.lastPrecision = 0;
    } else {
      this.lastPrecision = 1;
      if (this.parking) this.parking = { ...this.parking, holdProgress: 1, inSpot: true, aligned: true, stopped: true };
    }
    this.complete(true);
    this.last = this.buildSnapshot();
  }

  skipToCheckpoint(index: number): void {
    if (this.level.type !== 'race' || this.status === 'completed' || this.status === 'failed') return;
    const n = this.checkpoints.length;
    if (n === 0) return;
    const i = Math.max(0, Math.min(n - 1, Math.floor(index)));
    this.cpIndex = i;
    this.lastPassed = i > 0 ? this.checkpoints[i - 1] : this.lap > 1 ? this.checkpoints[n - 1] : null;
    this.message = this.raceMessage();
    this.last = this.buildSnapshot();
  }

  getResult(): LevelResult | null {
    return this.result;
  }

  // ---------------------------------------------------------------- race
  private updateRace(v: VehicleState): void {
    const n = this.checkpoints.length;
    if (n === 0) {
      this.complete(false);
      return;
    }
    const cp = this.checkpoints[this.cpIndex];
    if (!cp) return;
    if (this.insideGate(cp, v.position.x, v.position.z)) {
      this.lastPassed = cp;
      this.cpIndex++;
      if (this.cpIndex >= n) {
        if (this.lap >= this.laps) {
          this.complete(false);
          return;
        }
        this.lap++;
        this.cpIndex = 0;
        this.message = this.lap === this.laps ? `Final lap! Lap ${this.lap}/${this.laps}` : `Lap ${this.lap}/${this.laps}`;
        return;
      }
      this.message = this.raceMessage();
    }
  }

  private insideGate(cp: CheckpointDef, x: number, z: number): boolean {
    const dx = x - cp.position.x;
    const dz = z - cp.position.z;
    const fx = -Math.sin(cp.rotationY);
    const fz = -Math.cos(cp.rotationY);
    const along = dx * fx + dz * fz;
    const lateral = dx * -fz + dz * fx; // right vector = (cos, 0, -sin) == (-fz, fx)
    return Math.abs(along) <= GATE_DEPTH && Math.abs(lateral) <= cp.width / 2 + GATE_LATERAL_MARGIN;
  }

  private raceMessage(): string {
    const n = this.checkpoints.length;
    const isFinish = this.cpIndex === n - 1 && this.lap === this.laps;
    const base = isFinish ? 'Cross the finish line!' : `Checkpoint ${this.cpIndex + 1}/${n}`;
    return this.laps > 1 ? `${base} · Lap ${this.lap}/${this.laps}` : base;
  }

  // ---------------------------------------------------------------- parking
  private updateParking(dt: number, v: VehicleState): void {
    const spot = this.level.parkingSpot;
    if (!spot) return;
    const dx = v.position.x - spot.position.x;
    const dz = v.position.z - spot.position.z;
    // bay-local frame: local x = right axis, local z = backward axis (yaw rotation inverse)
    const c = Math.cos(spot.rotationY);
    const s = Math.sin(spot.rotationY);
    const lx = dx * c - dz * s;
    const lz = dx * s + dz * c;
    const inSpot = Math.abs(lx) <= spot.width / 2 && Math.abs(lz) <= spot.length / 2;
    let angleError = angleDiff(v.rotationY, spot.rotationY);
    if (spot.allowReverseHeading) angleError = Math.min(angleError, angleDiff(v.rotationY, spot.rotationY + Math.PI));
    const distance = Math.hypot(dx, dz);
    const aligned = distance <= spot.positionTolerance && angleError <= spot.angleTolerance;
    const speed = Math.abs(Number.isFinite(v.forwardSpeed) ? v.forwardSpeed : 0);
    const stopped = speed < PARK_STOP_SPEED;
    const holdSec = Math.max(0.01, spot.holdSeconds);

    if (inSpot && aligned && stopped) this.hold += dt;
    else this.hold = 0;
    const holdProgress = Math.min(1, this.hold / holdSec);
    this.lastPrecision = this.precisionOf(distance, angleError);
    this.parking = { inSpot, aligned, stopped, distance, angleError, holdProgress };

    if (inSpot && aligned && stopped) {
      this.message = `Aligned – hold still ${Math.max(0, holdSec - this.hold).toFixed(1)}s`;
    } else if (inSpot && aligned) {
      this.message = 'Stop the car to park';
    } else if (inSpot) {
      this.message = angleError > spot.angleTolerance ? 'Straighten up the car' : 'Center the car in the bay';
    } else if (distance < 15 && speed > 4) {
      this.message = 'Too fast to park – slow down';
    } else if (!spot.allowReverseHeading && distance < 12 && angleDiff(v.rotationY, spot.rotationY + Math.PI) < Math.PI / 3) {
      this.message = 'Reverse into the bay';
    } else {
      this.message = this.level.objective;
    }

    if (this.hold >= holdSec) this.complete(false);
  }

  private precisionOf(distance: number, angleError: number): number {
    const spot = this.level.parkingSpot;
    if (!spot) return 0;
    const p =
      1 -
      0.5 * (distance / Math.max(1e-6, spot.positionTolerance)) -
      0.5 * (angleError / Math.max(1e-6, spot.angleTolerance));
    return Math.max(0, Math.min(1, p));
  }

  // ---------------------------------------------------------------- scoring / finish
  private scoreNow(includeBase: boolean): number {
    const sc = this.level.scoring;
    const timeBonus = Math.max(0, this.level.parTime - this.elapsed) * sc.timeBonusPerSecond;
    const precision = this.level.type === 'parking' ? sc.precisionBonus * this.lastPrecision : 0;
    const raw = (includeBase ? sc.base : 0) + timeBonus - this.collisions * sc.collisionPenalty + precision;
    return Math.max(0, Math.floor(raw));
  }

  private complete(devAssisted: boolean): void {
    this.status = 'completed';
    const score = this.scoreNow(true);
    const stars = computeStars(
      true,
      this.elapsed,
      this.level.parTime,
      this.collisions,
      this.level.type === 'parking' ? this.lastPrecision : null,
    );
    this.message = this.level.type === 'race' ? 'Finish! Race complete' : 'Parked! Level complete';
    this.result = {
      levelId: this.level.id,
      completed: true,
      score,
      timeSeconds: Math.round(this.elapsed * 100) / 100,
      collisions: this.collisions,
      stars,
      ...(devAssisted ? { devAssisted: true } : {}),
    };
  }

  private fail(reason: string): void {
    this.status = 'failed';
    this.failReason = reason;
    this.message = reason;
    this.result = {
      levelId: this.level.id,
      completed: false,
      score: 0,
      timeSeconds: Math.round(this.elapsed * 100) / 100,
      collisions: this.collisions,
      stars: 0,
      failReason: reason,
    };
  }

  private buildSnapshot(): ObjectiveSnapshot {
    const limit = this.level.timeLimit;
    const n = this.checkpoints.length;
    let score: number;
    if (this.result) score = this.result.score;
    else if (this.status === 'running') score = this.scoreNow(false) + Math.floor(this.level.scoring.base * this.progress());
    else score = 0;
    const snap: ObjectiveSnapshot = {
      status: this.status,
      elapsed: this.elapsed,
      timeLeft: limit > 0 ? Math.max(0, limit - this.elapsed) : null,
      checkpointIndex: Math.min(this.cpIndex, n),
      checkpointCount: n,
      lap: this.lap,
      laps: this.laps,
      collisions: this.collisions,
      score,
      message: this.message,
    };
    if (this.parking) snap.parking = { ...this.parking };
    if (this.failReason) snap.failReason = this.failReason;
    return snap;
  }

  /** 0..1 progress toward completion (for the live score estimate). */
  private progress(): number {
    if (this.level.type === 'race') {
      const n = this.checkpoints.length;
      if (n === 0) return 0;
      return Math.min(1, ((this.lap - 1) * n + this.cpIndex) / (n * this.laps));
    }
    return this.parking ? this.parking.holdProgress : 0;
  }
}
