/**
 * Driver head / camera motion for the cockpit view.
 *
 * Head is a damped spring driven by the car's body-frame accelerations (lean out of corners,
 * pushed back on launch, nod under braking), looks into the corner from yaw rate, gets a brief
 * kick on gear changes and a fine speed-dependent road vibration. Optional free-look (mouse).
 * Pure three.js; usable by the game's CameraRig as a replacement for its update().
 */
import * as THREE from 'three';

export interface HeadInputs {
  accelLong: number; // m/s², + accelerating
  accelLat: number; // m/s², + = centripetal to the right (turning right)
  yawRate: number; // rad/s, + = turning right
  speed: number; // m/s
  rpm: number;
  roughness?: number; // 0 smooth tarmac … 1 grass/gravel
}

class Spring {
  x = 0;
  v = 0;
  constructor(public k: number, public zeta: number) {}
  step(target: number, dt: number) {
    const c = 2 * this.zeta * Math.sqrt(this.k);
    this.v += ((target - this.x) * this.k - this.v * c) * dt;
    this.x += this.v * dt;
    return this.x;
  }
}

export class DriverHead {
  readonly head = new THREE.Group();
  readonly camera: THREE.PerspectiveCamera;
  /** Free-look offsets (radians), e.g. from mouse drag. Eased back to 0 when released. */
  lookYaw = 0;
  lookPitch = 0;
  basePitch = THREE.MathUtils.degToRad(-3.5);
  intensity = 1;
  private sx = new Spring(60, 0.7);
  private sy = new Spring(80, 0.75);
  private sz = new Spring(55, 0.7);
  private sYaw = new Spring(14, 1.0);
  private sRoll = new Spring(40, 0.8);
  private sPitch = new Spring(50, 0.75);
  private kick = 0;
  private t = 0;

  constructor(fov = 58, aspect = 16 / 9) {
    this.camera = new THREE.PerspectiveCamera(fov, aspect, 0.03, 6000);
    this.camera.rotation.order = 'YXZ';
    this.head.name = 'driverHead';
    this.head.add(this.camera);
  }

  shiftKick(dir: number): void {
    this.kick = dir > 0 ? 1 : -0.6;
  }

  update(dt: number, s: HeadInputs): void {
    if (dt <= 0) return;
    this.t += dt;
    const k = this.intensity;
    const clamp = THREE.MathUtils.clamp;
    // head pushed to the outside of the corner, back under acceleration, forward under braking
    const px = this.sx.step(clamp(-s.accelLat * 0.0032, -0.045, 0.045) * k, dt);
    const pz = this.sz.step(clamp(s.accelLong * 0.0028, -0.04, 0.03) * k + this.kick * 0.006, dt);
    const py = this.sy.step(-Math.abs(s.accelLat) * 0.0006 * k, dt);
    this.kick *= Math.exp(-dt * 14);
    // look into the corner
    const yaw = this.sYaw.step(clamp(-s.yawRate * 0.11, -0.1, 0.1) * k, dt);
    const roll = this.sRoll.step(clamp(s.accelLat * 0.0016, -0.018, 0.018) * k, dt);
    const pitch = this.sPitch.step(clamp(-s.accelLong * 0.0013, -0.02, 0.025) * k, dt);
    // vibration: road texture + engine
    const rough = 1 + (s.roughness ?? 0) * 6;
    const amp = (0.00035 * clamp(s.speed / 40, 0, 1.4) * rough + 0.00006 * clamp(s.rpm / 8000, 0, 1)) * k;
    const vx = (Math.sin(this.t * 37.3) + 0.5 * Math.sin(this.t * 71.9 + 1.7)) * amp;
    const vy = (Math.sin(this.t * 43.1 + 0.6) + 0.5 * Math.sin(this.t * 97.3)) * amp * 1.4;
    this.head.position.set(px + vx, py + vy, pz);
    this.camera.rotation.set(this.basePitch + pitch + this.lookPitch, yaw + this.lookYaw, roll);
  }

  setAspect(a: number): void {
    this.camera.aspect = a;
    this.camera.updateProjectionMatrix();
  }
}
