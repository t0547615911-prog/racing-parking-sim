/**
 * Cockpit-only camera rig (no third-person / free camera).
 *
 * carGroup (synced to the chassis transform, interpolated by Game)
 *   └─ eyeAnchor (driver eye, left-hand drive)
 *        ├─ cockpit.root (added by Game, at origin)
 *        └─ camera (small dynamic offsets: g-force lean, pitch, vibration, look-into-turn, shake)
 */
import * as THREE from 'three';
import { RIDE_HEIGHT } from './Vehicle';
import type { VehicleState } from '../types';

/** Driver eye in chassis-centre space (chassis centre is RIDE_HEIGHT above ground). */
export const EYE_OFFSET = new THREE.Vector3(-0.37, 1.15 - RIDE_HEIGHT, 0.15);

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

export class CameraRig {
  readonly camera: THREE.PerspectiveCamera;
  readonly carGroup = new THREE.Group();
  readonly eyeAnchor = new THREE.Group();

  private lastFwdSpeed = 0;
  private lastYaw = 0;
  private hasLast = false;
  private longAcc = 0; // smoothed m/s^2 (+ = accelerating)
  private latAcc = 0; // smoothed m/s^2 (+ = pushed toward the right side of the car, i.e. turning left)
  private lookYaw = 0;
  private shakeAmt = 0;
  private time = 0;

  constructor(aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(70, aspect, 0.05, 1500);
    this.camera.rotation.order = 'YXZ';
    this.carGroup.name = 'car';
    this.eyeAnchor.name = 'eyeAnchor';
    this.eyeAnchor.position.copy(EYE_OFFSET);
    this.carGroup.add(this.eyeAnchor);
    this.eyeAnchor.add(this.camera);
  }

  setAspect(aspect: number): void {
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
  }

  /** Impact shake, intensity 0..1. */
  shake(intensity: number): void {
    this.shakeAmt = Math.min(1, Math.max(this.shakeAmt, intensity));
  }

  /** Reset motion history (after teleport / level load). */
  resetMotion(): void {
    this.hasLast = false;
    this.longAcc = 0;
    this.latAcc = 0;
    this.lookYaw = 0;
    this.shakeAmt = 0;
    this.camera.position.set(0, 0, 0);
    this.camera.rotation.set(0, 0, 0);
  }

  /** Per-render-frame update of head motion. */
  update(dt: number, s: VehicleState): void {
    if (dt <= 0) return;
    this.time += dt;
    if (this.hasLast) {
      const rawLong = (s.forwardSpeed - this.lastFwdSpeed) / dt;
      let dyaw = s.rotationY - this.lastYaw;
      if (dyaw > Math.PI) dyaw -= Math.PI * 2;
      if (dyaw < -Math.PI) dyaw += Math.PI * 2;
      const yawRate = dyaw / dt;
      const rawLat = s.forwardSpeed * yawRate; // centripetal; + when turning left
      const k = 1 - Math.exp(-dt * 5);
      this.longAcc += (clamp(rawLong, -15, 15) - this.longAcc) * k;
      this.latAcc += (clamp(rawLat, -15, 15) - this.latAcc) * k;
    }
    this.hasLast = true;
    this.lastFwdSpeed = s.forwardSpeed;
    this.lastYaw = s.rotationY;

    const speed = Math.abs(s.forwardSpeed);
    // look into the turn (+steering = right => negative yaw)
    const lookTarget = -s.steering * 0.07 * clamp(speed / 6, 0.3, 1);
    this.lookYaw += (lookTarget - this.lookYaw) * (1 - Math.exp(-dt * 4));

    // tiny speed vibration
    const vib = 0.0007 * clamp(speed / 40, 0, 1.2);
    const vx = Math.sin(this.time * 37.1) * vib + Math.sin(this.time * 23.7) * vib * 0.5;
    const vy = Math.sin(this.time * 41.3 + 1.3) * vib;

    // impact shake (decays)
    let sx = 0;
    let sy = 0;
    let sr = 0;
    if (this.shakeAmt > 0.001) {
      const a = this.shakeAmt;
      sx = Math.sin(this.time * 61) * 0.025 * a;
      sy = Math.sin(this.time * 53 + 0.7) * 0.02 * a;
      sr = Math.sin(this.time * 47 + 2.1) * 0.012 * a;
      this.shakeAmt *= Math.exp(-dt * 6);
    } else this.shakeAmt = 0;

    const cam = this.camera;
    // head is thrown toward the outside of the turn (latAcc + => turning left => lean right)
    cam.position.x = clamp(this.latAcc * 0.004, -0.045, 0.045) + vx + sx;
    cam.position.y = vy + sy - clamp(Math.abs(this.latAcc) * 0.0008, 0, 0.01);
    cam.position.z = clamp(this.longAcc * 0.0035, -0.035, 0.035); // accelerate => head back (+Z)
    cam.rotation.y = this.lookYaw;
    cam.rotation.x = clamp(this.longAcc * 0.0018, -0.025, 0.02) + sy * 0.5; // brake => pitch down
    cam.rotation.z = clamp(this.latAcc * 0.0015, -0.02, 0.02) + sr;
  }

  dispose(): void {
    this.carGroup.removeFromParent();
  }
}
