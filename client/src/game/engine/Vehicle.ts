/**
 * Physics-only car model (no three.js — unit-testable in node).
 *
 * Built on Rapier's DynamicRayCastVehicleController: a dynamic chassis body with four
 * raycast wheels (suspension + tyre friction). Extra arcade forces (aero drag, rolling
 * resistance, engine braking, downforce, mild stability assist) are applied as impulses.
 *
 * Conventions (see types.ts header):
 *  - Y up, forward = -Z in local space, yaw = rotation about +Y (CCW from above).
 *    forward world vector = (-sin yaw, 0, -cos yaw).
 *  - +steer input (D / right arrow) turns the car RIGHT => yaw DECREASES (clockwise from above).
 *  - Public positions (constructor, teleport, getState().position) are GROUND-LEVEL
 *    footprint positions (same convention as LevelDefinition.start: y = 0 on flat ground).
 *    Internally the chassis centre sits RIDE_HEIGHT above that.
 *
 * Call `await RAPIER.init()` once before constructing.
 */
import RAPIER from '@dimforge/rapier3d-compat';
import type { Gear, Vec3, VehicleState } from '../types';

export interface VehicleInput {
  throttle: number; // 0..1
  brake: number; // 0..1  (brake, or reverse once nearly stopped)
  steer: number; // -1 (left) .. 1 (right)
  handbrake: boolean;
}

// ---------------------------------------------------------------------------
// Tuning
// ---------------------------------------------------------------------------
export const VEHICLE_SPEC = {
  mass: 1200,
  /** Chassis collider half extents (1.9 w x 0.9 h x 4.4 l). */
  half: { x: 0.95, y: 0.45, z: 2.2 },
  /** Centre of mass relative to chassis box centre: low + slightly forward (engine). */
  com: { x: 0, y: -0.38, z: -0.15 },
  inertia: { x: 2300, y: 2600, z: 650 }, // pitch, yaw, roll
  wheelRadius: 0.34,
  wheelX: 0.8,
  wheelY: -0.2,
  wheelFrontZ: -1.35,
  wheelRearZ: 1.3,
  suspensionRest: 0.3,
  suspensionTravel: 0.25,
  suspensionStiffness: 32,
  suspensionCompression: 2.4,
  suspensionRelaxation: 3.2,
  maxSuspensionForce: 40000,
  frictionSlipFront: 1.9,
  frictionSlipRear: 2.0,
  sideFrictionStiffness: 1.0,
  handbrakeRearGrip: 0.45,
  // Drivetrain (AWD, 35% front / 65% rear)
  frontDriveShare: 0.35,
  maxDriveForce: 6400, // N (traction-limited launch)
  enginePower: 122000, // W
  topSpeed: 53, // m/s where drive force reaches 0 (taper) => ~180 km/h effective
  topSpeedTaper: 7, // m/s band over which drive force fades to 0
  reverseForce: 4200,
  reverseTopSpeed: 6.95, // m/s (25 km/h)
  brakeForce: 13500, // N total at full brake
  brakeFrontShare: 0.65,
  handbrakeForce: 6000, // N per rear wheel
  // Resistances
  aeroDrag: 0.42, // N per (m/s)^2
  rollingResistance: 180, // N
  engineBrakeBase: 320, // N
  engineBrakePerMs: 13, // N per m/s
  downforce: 0.6, // N per (m/s)^2
  // Steering
  maxSteerLow: 0.6, // rad at standstill
  maxSteerHigh: 0.12, // rad asymptote at speed
  steerSpeedFalloffKmh: 45,
  steerRate: 3.0, // normalized units / s toward target (low speed)
  steerRateHigh: 1.8, // at high speed
  steerReturnRate: 4.5, // normalized units / s when centering
  steerEase: 9, // 1/s — ease-out gain as the wheel approaches its target
  steerAccel: 34, // normalized units / s^2 — ease-in (no twitch on key taps)
  // Driver assists (easy, forgiving handling for keyboard players)
  wheelbase: 2.65, // m (wheelFrontZ..wheelRearZ)
  /** Steering lock is capped so a full-lock turn never asks for more than this lateral g. */
  assistLatAccel: 15.5, // m/s^2
  yawAssistGain: 3.2, // 1/s — pulls the yaw rate toward what the steering asks for
  yawAssistMax: 2.2, // rad/s^2 cap on the assist
  slipAssistGain: 2.4, // 1/s — bleeds off sideways slide
  slipAssistMax: 7, // m/s^2 cap on the assist
  // Pedal smoothing (keys are on/off — these ramps make them feel analog)
  throttleRiseLow: 2.8, // 1/s at parking speed (gentle creep)
  throttleRiseHigh: 6.0, // 1/s above ~40 km/h
  throttleFall: 9.0,
  brakeRise: 5.5,
  brakeFall: 12.0,
} as const;

/** Chassis-centre height above ground when settled (measured in tests). */
export const RIDE_HEIGHT = 0.77;
/** Extra lift used when (re)spawning so wheels never start below the ground. */
export const SPAWN_LIFT = 0.06;

const QF_WHEEL_RAYS = RAPIER.QueryFilterFlags.EXCLUDE_SENSORS | RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC;

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const moveToward = (v: number, t: number, d: number) => (v < t ? Math.min(t, v + d) : Math.max(t, v - d));

interface Q {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** Rotate (vx,vy,vz) by quaternion q, writing into out. */
function rotate(q: Q, vx: number, vy: number, vz: number, out: Vec3): Vec3 {
  const tx = 2 * (q.y * vz - q.z * vy);
  const ty = 2 * (q.z * vx - q.x * vz);
  const tz = 2 * (q.x * vy - q.y * vx);
  out.x = vx + q.w * tx + (q.y * tz - q.z * ty);
  out.y = vy + q.w * ty + (q.z * tx - q.x * tz);
  out.z = vz + q.w * tz + (q.x * ty - q.y * tx);
  return out;
}

export function yawQuat(yaw: number): Q {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

/** Yaw (radians, types.ts convention) from a body rotation quaternion. */
export function yawFromQuat(q: Q): number {
  const f = rotate(q, 0, 0, -1, { x: 0, y: 0, z: 0 });
  return Math.atan2(-f.x, -f.z);
}

const GEAR_TOP_KMH = [32, 62, 96, 136, 1000];

export class Vehicle {
  readonly body: RAPIER.RigidBody;
  readonly chassisCollider: RAPIER.Collider;
  readonly controller: RAPIER.DynamicRayCastVehicleController;
  readonly world: RAPIER.World;

  private input: VehicleInput = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private held = false;
  private steer = 0; // smoothed -1..1
  private steerVel = 0; // normalized units / s
  private thrS = 0; // smoothed pedals 0..1
  private brkS = 0;
  private _steerAngle = 0; // road-wheel angle, + = right
  private reverse = false;
  private appliedThrottle = 0;
  private appliedBrake = 0;
  private rpm = 850;
  private gear: Gear = 'N';
  private wheelsOnGround = 0;
  private disposed = false;

  // scratch
  private readonly fwd: Vec3 = { x: 0, y: 0, z: -1 };
  private readonly up: Vec3 = { x: 0, y: 1, z: 0 };
  private readonly right: Vec3 = { x: 1, y: 0, z: 0 };
  private readonly imp = { x: 0, y: 0, z: 0 };

  constructor(world: RAPIER.World, position: Vec3, yaw: number) {
    const S = VEHICLE_SPEC;
    this.world = world;
    const bodyDesc = RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(position.x, position.y + RIDE_HEIGHT + SPAWN_LIFT, position.z)
      .setRotation(yawQuat(yaw))
      .setLinearDamping(0.0)
      .setAngularDamping(0.6)
      .setCanSleep(false)
      .setCcdEnabled(true);
    this.body = world.createRigidBody(bodyDesc);

    const colDesc = RAPIER.ColliderDesc.cuboid(S.half.x, S.half.y, S.half.z)
      .setMassProperties(S.mass, S.com, S.inertia, { x: 0, y: 0, z: 0, w: 1 })
      .setFriction(0.35)
      .setRestitution(0.05)
      .setActiveEvents(RAPIER.ActiveEvents.CONTACT_FORCE_EVENTS)
      .setContactForceEventThreshold(400);
    this.chassisCollider = world.createCollider(colDesc, this.body);

    const c = world.createVehicleController(this.body);
    this.controller = c;
    try {
      c.indexUpAxis = 1;
      c.setIndexForwardAxis = 2; // (Rapier's setter name) — only affects currentVehicleSpeed / wheelRotation sign
    } catch {
      /* ignore */
    }
    const dir = { x: 0, y: -1, z: 0 };
    // axle +X => tyre forward = normal x axle = -Z (car forward)
    const axle = { x: 1, y: 0, z: 0 };
    const pts = [
      { x: -S.wheelX, y: S.wheelY, z: S.wheelFrontZ }, // 0 FL
      { x: S.wheelX, y: S.wheelY, z: S.wheelFrontZ }, // 1 FR
      { x: -S.wheelX, y: S.wheelY, z: S.wheelRearZ }, // 2 RL
      { x: S.wheelX, y: S.wheelY, z: S.wheelRearZ }, // 3 RR
    ];
    for (let i = 0; i < 4; i++) {
      c.addWheel(pts[i], dir, axle, S.suspensionRest, S.wheelRadius);
      c.setWheelSuspensionStiffness(i, S.suspensionStiffness);
      c.setWheelSuspensionCompression(i, S.suspensionCompression);
      c.setWheelSuspensionRelaxation(i, S.suspensionRelaxation);
      c.setWheelMaxSuspensionTravel(i, S.suspensionTravel);
      c.setWheelMaxSuspensionForce(i, S.maxSuspensionForce);
      c.setWheelFrictionSlip(i, i < 2 ? S.frictionSlipFront : S.frictionSlipRear);
      c.setWheelSideFrictionStiffness(i, S.sideFrictionStiffness);
    }
  }

  setInput(i: Partial<VehicleInput>): void {
    if (i.throttle !== undefined) this.input.throttle = clamp(i.throttle || 0, 0, 1);
    if (i.brake !== undefined) this.input.brake = clamp(i.brake || 0, 0, 1);
    if (i.steer !== undefined) this.input.steer = clamp(i.steer || 0, -1, 1);
    if (i.handbrake !== undefined) this.input.handbrake = !!i.handbrake;
  }

  /** When held, all input is ignored and the brakes are fully applied (pre-start / post-finish). */
  setHeld(held: boolean): void {
    this.held = held;
  }

  isHeld(): boolean {
    return this.held;
  }

  /** Road-wheel steering angle in radians (+ = right). */
  get steerAngle(): number {
    return this._steerAngle;
  }

  /** Smoothed steering -1..1. */
  get steering(): number {
    return this.steer;
  }

  /** Advance the vehicle controller. Call BEFORE world.step(), with the same dt as world.timestep. */
  step(dt: number): void {
    if (this.disposed || dt <= 0) return;
    const S = VEHICLE_SPEC;
    const b = this.body;
    const c = this.controller;
    const q = b.rotation();
    const lv = b.linvel();
    const fwd = rotate(q, 0, 0, -1, this.fwd);
    const up = rotate(q, 0, 1, 0, this.up);
    const fwdSpeed = lv.x * fwd.x + lv.y * fwd.y + lv.z * fwd.z;
    const speed = Math.hypot(lv.x, lv.y, lv.z);
    const absFwd = Math.abs(fwdSpeed);
    const kmh = absFwd * 3.6;

    const held = this.held;
    const hb = held ? false : this.input.handbrake;

    // ---- pedals: short ramps so on/off keys behave like smooth analog pedals ----
    if (held) {
      this.thrS = 0;
      this.brkS = 0;
    } else {
      const lowT = clamp(kmh / 40, 0, 1);
      const thrRise = S.throttleRiseLow + (S.throttleRiseHigh - S.throttleRiseLow) * lowT;
      const tIn = this.input.throttle;
      const bIn = this.input.brake;
      this.thrS = moveToward(this.thrS, tIn, (tIn > this.thrS ? thrRise : S.throttleFall) * dt);
      this.brkS = moveToward(this.brkS, bIn, (bIn > this.brkS ? S.brakeRise : S.brakeFall) * dt);
    }
    const thr = this.thrS;
    const brk = this.brkS;

    // ---- steering: eased (accel-limited in, exponential out), self-centering, speed-sensitive ----
    const target = held ? 0 : this.input.steer;
    const centering = target === 0 || Math.sign(target) !== Math.sign(this.steer) || Math.abs(target) < Math.abs(this.steer);
    const speedT = clamp(kmh / 150, 0, 1);
    const rate = centering ? S.steerReturnRate : S.steerRate + (S.steerRateHigh - S.steerRate) * speedT;
    const wantVel = clamp((target - this.steer) * S.steerEase, -rate, rate);
    this.steerVel = moveToward(this.steerVel, wantVel, S.steerAccel * dt);
    this.steer = clamp(this.steer + this.steerVel * dt, -1, 1);
    if (Math.abs(target - this.steer) < 0.002 && Math.abs(this.steerVel) < 0.05) {
      this.steer = target;
      this.steerVel = 0;
    }
    // Lock: full at parking speed, then limited so a full-lock turn stays inside the tyres' grip
    // (the car turns as hard as it safely can instead of ploughing or spinning).
    const speedLock = S.maxSteerHigh + (S.maxSteerLow - S.maxSteerHigh) * Math.exp(-kmh / S.steerSpeedFalloffKmh);
    const gripLock = Math.atan((S.wheelbase * S.assistLatAccel) / Math.max(absFwd * absFwd, 1));
    const maxAngle = hb ? speedLock : Math.min(speedLock, Math.max(gripLock, 0.012));
    this._steerAngle = this.steer * maxAngle;

    // ---- drive / brake / reverse logic ----
    let drive = 0; // N total, + forward
    let brake = 0; // 0..1
    let engineBraking = true;
    if (held) {
      brake = 1;
      this.reverse = false;
    } else if (thr > 0 && brk > 0) {
      brake = brk;
    } else if (thr > 0) {
      if (fwdSpeed < -1) {
        brake = thr; // stop the reverse roll first
      } else {
        this.reverse = false;
        drive = thr * this.forwardForce(Math.max(0, fwdSpeed));
        engineBraking = false;
      }
    } else if (brk > 0) {
      if (fwdSpeed > 1) {
        brake = brk;
      } else {
        this.reverse = true;
        const v = Math.max(0, -fwdSpeed);
        // soft launch in reverse so backing into a bay is easy to meter
        drive = -brk * S.reverseForce * clamp((S.reverseTopSpeed - v) / 1.5, 0, 1) * (0.5 + 0.5 * clamp(v / 2.5, 0, 1));
        engineBraking = false;
      }
    }
    this.appliedThrottle = drive > 0 ? thr : drive < 0 ? brk : 0;
    this.appliedBrake = brake;

    // Hold still when idle and nearly stopped (no creeping).
    const idleHold = !held && thr === 0 && brk === 0 && speed < 0.4;

    const fDrive = drive * S.frontDriveShare * 0.5;
    const rDrive = drive * (1 - S.frontDriveShare) * 0.5;
    const fBrake = brake * S.brakeForce * S.brakeFrontShare * 0.5 * dt;
    const rBrake = brake * S.brakeForce * (1 - S.brakeFrontShare) * 0.5 * dt;
    const holdImp = idleHold ? 1500 * dt : 0;
    const hbImp = hb ? S.handbrakeForce * dt : 0;

    // Rapier: positive wheel steering turns LEFT (rotation about +Y), our + is right.
    c.setWheelSteering(0, -this._steerAngle);
    c.setWheelSteering(1, -this._steerAngle);
    c.setWheelSteering(2, 0);
    c.setWheelSteering(3, 0);
    for (let i = 0; i < 2; i++) {
      c.setWheelEngineForce(i, fDrive);
      c.setWheelBrake(i, Math.max(fBrake, holdImp));
      c.setWheelFrictionSlip(i, S.frictionSlipFront);
    }
    for (let i = 2; i < 4; i++) {
      c.setWheelEngineForce(i, hb ? 0 : rDrive);
      c.setWheelBrake(i, Math.max(rBrake, holdImp, hbImp));
      c.setWheelFrictionSlip(i, hb ? S.frictionSlipRear * S.handbrakeRearGrip : S.frictionSlipRear);
    }

    c.updateVehicle(dt, QF_WHEEL_RAYS);

    let ground = 0;
    for (let i = 0; i < 4; i++) if (c.wheelIsInContact(i)) ground++;
    this.wheelsOnGround = ground;

    // ---- resistances (impulses at COM) ----
    const imp = this.imp;
    imp.x = 0;
    imp.y = 0;
    imp.z = 0;
    if (speed > 0.01) {
      const aero = S.aeroDrag * speed * speed;
      imp.x -= (lv.x / speed) * aero * dt;
      imp.y -= (lv.y / speed) * aero * dt;
      imp.z -= (lv.z / speed) * aero * dt;
    }
    if (ground > 0 && absFwd > 0.01) {
      let resist = S.rollingResistance * (ground / 4);
      if (engineBraking && !this.reverse) resist += S.engineBrakeBase + S.engineBrakePerMs * absFwd;
      // fade near zero to avoid jitter
      resist *= Math.min(1, absFwd / 0.6);
      const s = -Math.sign(fwdSpeed) * resist * dt;
      imp.x += fwd.x * s;
      imp.y += fwd.y * s;
      imp.z += fwd.z * s;
    }
    if (ground > 0) {
      // downforce along -up
      const df = S.downforce * absFwd * absFwd * dt;
      imp.x -= up.x * df;
      imp.y -= up.y * df;
      imp.z -= up.z * df;
    }
    if (imp.x !== 0 || imp.y !== 0 || imp.z !== 0) b.applyImpulse(imp, true);

    // ---- driving assists: follow the steering, kill slides (off while the handbrake is pulled) ----
    if (!held && !hb && ground >= 3 && up.y > 0.9 && absFwd > 1.5) {
      const fade = clamp((absFwd - 1.5) / 4, 0, 1);
      const av = b.angvel();
      const yawRate = av.x * up.x + av.y * up.y + av.z * up.z;
      // kinematic (bicycle) yaw rate for the current steering; + steer = right = negative yaw
      const wantYaw = (-fwdSpeed * Math.tan(this._steerAngle)) / S.wheelbase;
      const yawAcc = clamp((wantYaw - yawRate) * S.yawAssistGain, -S.yawAssistMax, S.yawAssistMax) * fade;
      const ti = yawAcc * S.inertia.y * dt;
      b.applyTorqueImpulse({ x: up.x * ti, y: up.y * ti, z: up.z * ti }, true);
      // sideways slide beyond a small natural slip angle is bled off
      const right = rotate(q, 1, 0, 0, this.right);
      const lat = lv.x * right.x + lv.y * right.y + lv.z * right.z;
      const free = 0.35 + absFwd * 0.04;
      const excess = Math.abs(lat) > free ? lat - Math.sign(lat) * free : 0;
      if (excess !== 0) {
        const acc = clamp(-excess * S.slipAssistGain, -S.slipAssistMax, S.slipAssistMax) * fade;
        const li = acc * S.mass * dt;
        b.applyImpulse({ x: right.x * li, y: right.y * li, z: right.z * li }, true);
      }
    }

    // ---- stability assist: self-right when tilted, damp roll/pitch when airborne ----
    const tiltSin = Math.hypot(up.z, up.x); // |up x Y|
    if (up.y < 0.94 || ground < 2) {
      // torque axis = up x worldUp = (-up.z, 0, up.x)
      const k = (up.y < 0.5 ? 9000 : 4500) * dt;
      const av = b.angvel();
      const damp = 1800 * dt;
      // only damp roll/pitch, keep yaw
      b.applyTorqueImpulse(
        { x: -up.z * k - av.x * damp, y: 0, z: up.x * k - av.z * damp },
        true,
      );
      void tiltSin;
    }

    this.updateGearbox(fwdSpeed, thr, brk, dt);
  }

  private forwardForce(v: number): number {
    const S = VEHICLE_SPEC;
    let f = Math.min(S.maxDriveForce, S.enginePower / Math.max(v, 1));
    const taperStart = S.topSpeed - S.topSpeedTaper;
    if (v > taperStart) f *= clamp((S.topSpeed - v) / S.topSpeedTaper, 0, 1);
    return f;
  }

  private updateGearbox(fwdSpeed: number, thr: number, brk: number, dt: number) {
    const kmh = Math.abs(fwdSpeed) * 3.6;
    let target = 850;
    if (this.held && kmh < 1) {
      this.gear = 'N';
      target = 850;
    } else if (this.reverse && (fwdSpeed < -0.2 || brk > 0)) {
      this.gear = 'R';
      target = 1000 + (kmh / 25) * 3800 + brk * 300;
    } else if (kmh < 1 && thr === 0) {
      this.gear = 'N';
      target = 850;
    } else {
      let g = 0;
      while (g < 4 && kmh >= GEAR_TOP_KMH[g]) g++;
      const lo = g === 0 ? 0 : GEAR_TOP_KMH[g - 1];
      const hi = g === 4 ? 190 : GEAR_TOP_KMH[g];
      const frac = clamp((kmh - lo) / (hi - lo), 0, 1);
      this.gear = String(g + 1) as Gear;
      const base = g === 0 ? 1000 : 2600;
      target = base + frac * (6400 - base) + thr * 400;
    }
    // smooth (fast enough to show shifts)
    const a = 1 - Math.exp(-dt * 12);
    this.rpm += (target - this.rpm) * a;
  }

  /** Place the car at a ground-level position with yaw, upright and stopped. */
  teleport(pos: Vec3, yaw: number, lift = SPAWN_LIFT): void {
    if (this.disposed) return;
    const b = this.body;
    b.setTranslation({ x: pos.x, y: pos.y + RIDE_HEIGHT + lift, z: pos.z }, true);
    b.setRotation(yawQuat(yaw), true);
    b.setLinvel({ x: 0, y: 0, z: 0 }, true);
    b.setAngvel({ x: 0, y: 0, z: 0 }, true);
    b.resetForces(true);
    b.resetTorques(true);
    this.steer = 0;
    this.steerVel = 0;
    this.thrS = 0;
    this.brkS = 0;
    this._steerAngle = 0;
    this.reverse = false;
    for (let i = 0; i < 4; i++) {
      this.controller.setWheelSteering(i, 0);
      this.controller.setWheelEngineForce(i, 0);
    }
  }

  /** Chassis-centre world position (for rendering). */
  getChassisPosition(): Vec3 {
    const t = this.body.translation();
    return { x: t.x, y: t.y, z: t.z };
  }

  getChassisRotation(): Q {
    const r = this.body.rotation();
    return { x: r.x, y: r.y, z: r.z, w: r.w };
  }

  getState(): VehicleState {
    const b = this.body;
    const t = b.translation();
    const q = b.rotation();
    const lv = b.linvel();
    const fwd = rotate(q, 0, 0, -1, { x: 0, y: 0, z: 0 });
    const fwdSpeed = lv.x * fwd.x + lv.y * fwd.y + lv.z * fwd.z;
    // ground-level footprint position: chassis centre minus ride height along the car's up axis
    const up = rotate(q, 0, 1, 0, { x: 0, y: 0, z: 0 });
    return {
      position: { x: t.x - up.x * RIDE_HEIGHT, y: t.y - up.y * RIDE_HEIGHT, z: t.z - up.z * RIDE_HEIGHT },
      rotationY: Math.atan2(-fwd.x, -fwd.z),
      velocity: { x: lv.x, y: lv.y, z: lv.z },
      forwardSpeed: fwdSpeed,
      speedKmh: Math.hypot(lv.x, lv.y, lv.z) * 3.6,
      gear: this.gear,
      rpm: Math.round(this.rpm),
      steering: this.steer,
      throttle: this.appliedThrottle,
      brake: this.appliedBrake,
      handbrake: !this.held && this.input.handbrake,
      wheelsOnGround: this.wheelsOnGround,
    };
  }

  /** World up vector of the chassis (y ~ 1 when upright). */
  getUp(): Vec3 {
    return rotate(this.body.rotation(), 0, 1, 0, { x: 0, y: 0, z: 0 });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    try {
      this.world.removeVehicleController(this.controller);
    } catch {
      /* world may already be freed */
    }
    try {
      this.world.removeRigidBody(this.body);
    } catch {
      /* ignore */
    }
  }
}
