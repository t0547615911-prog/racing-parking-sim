/**
 * Game engine: renderer, fixed-step Rapier simulation, vehicle, cockpit camera, level runtime glue.
 * Implements GameController (types.ts). No React here.
 */
import * as THREE from 'three';
import { DEV_TOOLS_AVAILABLE } from '../../devtools/flags';
import RAPIER from '@dimforge/rapier3d-compat';
import type {
  ControlPreferences,
  DebugInfo,
  DevControls,
  GameController,
  GameOptions,
  GameSnapshot,
  GraphicsQuality,
  LevelDefinition,
  ObjectiveSnapshot,
  VehicleState,
} from '../types';
import type { BuiltWorld, CockpitRig } from '../contracts';
import { buildWorld } from '../environment/buildWorld';
import { createCockpit } from '../environment/premiumCockpit';
import { LevelRuntime } from '../levels/LevelRuntime';
import { Vehicle } from './Vehicle';
import { Input, type InputSnapshot } from './Input';
import { CameraRig } from './CameraRig';
import { EngineAudio } from './Audio';

const STEP = 1 / 60;
// Physics is cheap relative to rendering: allow catching up to 0.5 s of real time per frame
// so slow renderers (software GL, weak GPUs) stay real-time instead of slow-motion.
const MAX_SUBSTEPS = 30;
const COLLISION_DEBOUNCE = 0.6;
/** Contact force (N) against static/kinematic/heavy bodies that counts as a collision. */
export const COLLISION_FORCE_THRESHOLD = 14000;
/** Lower threshold for light dynamic props (cones etc., mass < 200 kg). */
export const LIGHT_PROP_FORCE_THRESHOLD = 300;
const SNAPSHOT_INTERVAL = 1 / 15;

let rapierReady: Promise<void> | null = null;
function initRapier(): Promise<void> {
  if (!rapierReady) rapierReady = RAPIER.init().then(() => undefined);
  return rapierReady;
}

const PIXEL_RATIO_CAP: Record<GraphicsQuality, number> = { low: 1, medium: 1.5, high: 2 };

export class Game implements GameController {
  dev: DevControls | null = null;

  private container: HTMLElement;
  private options: GameOptions;
  private quality: GraphicsQuality;
  private renderer: THREE.WebGLRenderer | null = null;
  private resizeObs: ResizeObserver | null = null;
  private raf = 0;
  private lastTime = -1;
  private acc = 0;
  private disposed = false;

  // per-level
  private scene: THREE.Scene | null = null;
  private world: RAPIER.World | null = null;
  private eventQueue: RAPIER.EventQueue | null = null;
  private built: BuiltWorld | null = null;
  private vehicle: Vehicle | null = null;
  private cockpit: CockpitRig | null = null;
  private runtime: LevelRuntime | null = null;
  private level: LevelDefinition | null = null;
  private fallbackObjects: THREE.Object3D[] = [];

  private rig: CameraRig;
  private input = new Input();
  private inputSnap: InputSnapshot = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private audio = new EngineAudio();

  private started = false;
  private fpsFrames = 0;
  private fpsWindowStart = -1;
  private paused = false;
  private finished = false;
  private simTime = 0;
  private lastCollisionAt = -Infinity;
  private lastActiveCp = -2;
  private lastParkingState = '';
  private snapshotTimer = 0;
  private sunOffset = new THREE.Vector3(60, 100, 40);

  // interpolation
  private prevPos = new THREE.Vector3();
  private currPos = new THREE.Vector3();
  private prevQuat = new THREE.Quaternion();
  private currQuat = new THREE.Quaternion();

  // debug
  private fps = 60;
  private frameMs = 0;
  private physicsDebug = false;
  private debugLines: THREE.LineSegments | null = null;

  constructor(container: HTMLElement, options: GameOptions) {
    this.container = container;
    this.options = options;
    this.quality = options.quality;
    this.rig = new CameraRig(1);
    this.input.onReset = () => {
      if (this.started && !this.paused && !this.finished) this.resetVehicle();
    };
    this.input.onPause = () => {
      if (this.started && !this.paused && !this.finished) this.options.callbacks.onPauseRequest();
    };
    // DEV_TOOLS_AVAILABLE is a compile-time constant: false in production builds, so this
    // whole branch (and makeDevControls) is dead-code-eliminated from the shipped bundle.
    if (DEV_TOOLS_AVAILABLE && options.devMode) {
      this.dev = this.makeDevControls();
      // window.__RPS__ is exposed by the UI only while developer mode is actually active (?dev=1 / Ctrl+Shift+D).
    }
  }

  // -------------------------------------------------------------------------
  async init(): Promise<void> {
    await initRapier();
    if (this.disposed) return;
    const q = this.quality;
    const renderer = new THREE.WebGLRenderer({ antialias: q !== 'low', powerPreference: 'high-performance' });
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = q !== 'low';
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PIXEL_RATIO_CAP[q]));
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    this.container.appendChild(renderer.domElement);
    this.renderer = renderer;
    this.resize();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObs = new ResizeObserver(() => this.resize());
      this.resizeObs.observe(this.container);
    }
    this.input.attach();
    this.audio.attach();
    this.lastTime = -1;
    this.raf = requestAnimationFrame(this.frame);
  }

  private resize(): void {
    if (!this.renderer) return;
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.renderer.setSize(w, h, false);
    this.rig.setAspect(w / h);
  }

  // -------------------------------------------------------------------------
  private disposeLevel(): void {
    this.removeDebugLines();
    try {
      this.built?.dispose();
    } catch (e) {
      console.warn('[Game] builtWorld.dispose failed', e);
    }
    this.built = null;
    try {
      if (this.cockpit) {
        this.cockpit.root.removeFromParent();
        this.cockpit.dispose();
      }
    } catch (e) {
      console.warn('[Game] cockpit.dispose failed', e);
    }
    this.cockpit = null;
    for (const o of this.fallbackObjects) {
      o.removeFromParent();
      o.traverse((c) => {
        const m = c as THREE.Mesh;
        m.geometry?.dispose?.();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
        else mat?.dispose?.();
      });
    }
    this.fallbackObjects = [];
    this.vehicle?.dispose();
    this.vehicle = null;
    this.rig.carGroup.removeFromParent();
    try {
      this.eventQueue?.free();
    } catch {
      /* ignore */
    }
    this.eventQueue = null;
    try {
      this.world?.free();
    } catch {
      /* ignore */
    }
    this.world = null;
    this.scene = null;
    this.runtime = null;
  }

  async loadLevel(level: LevelDefinition): Promise<void> {
    await initRapier();
    if (this.disposed) return;
    this.disposeLevel();
    this.level = level;
    this.started = false;
    this.paused = false;
    this.finished = false;
    this.simTime = 0;
    this.acc = 0;
    this.lastCollisionAt = -Infinity;
    this.lastActiveCp = -2;
    this.lastParkingState = '';
    this.snapshotTimer = 0;
    this.input.clear();

    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    world.timestep = STEP;
    this.world = world;
    this.eventQueue = new RAPIER.EventQueue(true);
    const scene = new THREE.Scene();
    this.scene = scene;

    if (this.renderer) {
      try {
        this.built = buildWorld(level, { scene, renderer: this.renderer, world, rapier: RAPIER, quality: this.quality });
      } catch (e) {
        console.error('[Game] buildWorld failed; using fallback ground', e);
        this.built = null;
        this.buildFallback(level, scene, world);
      }
    } else {
      this.buildFallback(level, scene, world);
    }
    const sun = this.built?.sun ?? null;
    if (sun) {
      this.sunOffset.copy(sun.position).sub(sun.target.position);
      if (this.sunOffset.lengthSq() < 1) this.sunOffset.set(60, 100, 40);
      if (!sun.target.parent) scene.add(sun.target);
    }

    this.vehicle = new Vehicle(world, level.start.position, level.start.rotationY);
    this.vehicle.setHeld(true);
    scene.add(this.rig.carGroup);
    try {
      const cockpit: CockpitRig = createCockpit(this.quality);
      this.cockpit = cockpit;
      this.rig.eyeAnchor.add(cockpit.root);
      cockpit.root.position.set(0, 0, 0);
    } catch (e) {
      console.error('[Game] createCockpit failed', e);
      this.cockpit = null;
    }
    this.runtime = new LevelRuntime(level);
    this.rig.resetMotion();
    this.syncPose(true);
    this.applyCarTransform(1);
    if (this.physicsDebug) this.ensureDebugLines();
    this.applyLevelVisuals(this.runtime.snapshot());
    this.render();
  }

  private buildFallback(level: LevelDefinition, scene: THREE.Scene, world: RAPIER.World): void {
    const size = level.groundSize || 400;
    world.createCollider(RAPIER.ColliderDesc.cuboid(size / 2, 0.5, size / 2).setTranslation(0, -0.5, 0).setFriction(1));
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(size, size), new THREE.MeshStandardMaterial({ color: 0x555a60 }));
    ground.rotation.x = -Math.PI / 2;
    const hemi = new THREE.HemisphereLight(0xddeeff, 0x445566, 2);
    scene.background = new THREE.Color(0x8fb3d9);
    scene.add(ground, hemi);
    this.fallbackObjects.push(ground, hemi);
  }

  start(): void {
    if (!this.runtime || !this.vehicle) return;
    this.runtime.start();
    this.started = true;
    this.paused = false;
    this.finished = false;
    this.vehicle.setHeld(false);
    this.input.clear();
  }

  pause(): void {
    this.paused = true;
    this.input.clear();
    this.audio.update(0, 0, false);
  }

  resume(): void {
    this.paused = false;
    this.input.clear();
    this.lastTime = -1;
    this.acc = 0;
  }

  isPaused(): boolean {
    return this.paused;
  }

  resetVehicle(): void {
    if (!this.runtime || !this.vehicle) return;
    let r = this.runtime.getRespawn();
    if (!r || !r.position) r = this.level!.start;
    this.vehicle.teleport(r.position, r.rotationY, 0.15);
    this.afterTeleport();
  }

  async restartLevel(): Promise<void> {
    if (!this.level) return;
    await this.loadLevel(this.level);
    this.start();
  }

  setQuality(q: GraphicsQuality): void {
    this.quality = q;
    if (!this.renderer) return;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, PIXEL_RATIO_CAP[q]));
    const shadows = q !== 'low';
    if (this.renderer.shadowMap.enabled !== shadows) {
      this.renderer.shadowMap.enabled = shadows;
      this.scene?.traverse((o) => {
        const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
        if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
        else if (m) m.needsUpdate = true;
      });
    }
    this.resize();
  }

  setSound(enabled: boolean, volume: number): void {
    this.audio.setSound(enabled, volume);
  }

  setControlPreferences(prefs: ControlPreferences): void {
    this.input.setPreferences(prefs);
  }

  getSnapshot(): GameSnapshot | null {
    if (!this.vehicle || !this.runtime) return null;
    return {
      vehicle: this.vehicle.getState(),
      objective: { ...this.runtime.snapshot() },
      debug: this.getDebugInfo(),
    };
  }

  private getDebugInfo(): DebugInfo {
    const info = this.renderer?.info.render;
    return {
      fps: Math.round(this.fps),
      frameMs: Math.round(this.frameMs * 100) / 100,
      bodies: this.world ? this.world.bodies.len() : 0,
      colliders: this.world ? this.world.colliders.len() : 0,
      drawCalls: info?.calls ?? 0,
      triangles: info?.triangles ?? 0,
      physicsDebug: this.physicsDebug,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.input.detach();
    this.audio.dispose();
    this.disposeLevel();
    this.resizeObs?.disconnect();
    this.resizeObs = null;
    if (this.renderer) {
      this.renderer.domElement.remove();
      this.renderer.dispose();
      this.renderer = null;
    }
    if (DEV_TOOLS_AVAILABLE && this.options.devMode) {
      try {
        const w = window as any;
        if (w.__RPS__ && w.__RPS__.game === this) delete w.__RPS__;
      } catch {
        /* ignore */
      }
    }
  }

  // -------------------------------------------------------------------------
  // Loop
  // -------------------------------------------------------------------------
  private frame = (now: number): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.frame);
    const t0 = performance.now();
    let dt = this.lastTime < 0 ? STEP : (now - this.lastTime) / 1000;
    this.lastTime = now;
    if (!(dt > 0)) dt = STEP;
    if (dt > 0.5) dt = 0.5;
    // Real frames-per-second: count frames over ~1 s windows (not a smoothed 1/dt).
    this.fpsFrames++;
    if (this.fpsWindowStart < 0) this.fpsWindowStart = now;
    if (now - this.fpsWindowStart >= 1000) {
      this.fps = (this.fpsFrames * 1000) / (now - this.fpsWindowStart);
      this.fpsFrames = 0;
      this.fpsWindowStart = now;
    }

    if (!this.world || !this.vehicle || !this.runtime) {
      this.render();
      return;
    }
    if (!this.paused) {
      this.acc += dt;
      let steps = 0;
      while (this.acc >= STEP && steps < MAX_SUBSTEPS) {
        this.physicsStep();
        this.acc -= STEP;
        steps++;
        if (!this.world) return; // disposed by a callback
      }
      if (steps >= MAX_SUBSTEPS) this.acc = 0;
      this.perFrame(dt);
      this.render();
    } else {
      this.audio.update(0, 0, false);
      this.render();
    }
    this.frameMs += (performance.now() - t0 - this.frameMs) * 0.1;
  };

  private physicsStep(): void {
    const world = this.world!;
    const v = this.vehicle!;
    const rt = this.runtime!;
    const live = this.started && !this.finished;
    v.setHeld(!live);
    if (live) v.setInput(this.input.read(this.inputSnap));
    else v.setInput({ throttle: 0, brake: 0, steer: 0, handbrake: false });

    try {
      this.built?.update(STEP, this.simTime);
    } catch (e) {
      console.warn('[Game] builtWorld.update failed', e);
    }
    v.step(STEP);
    this.prevPos.copy(this.currPos);
    this.prevQuat.copy(this.currQuat);
    world.step(this.eventQueue ?? undefined);
    this.simTime += STEP;
    this.syncPose(false);
    this.drainContacts();

    if (this.started) {
      const snap = rt.update(STEP, v.getState());
      this.checkStatus(snap);
    }
  }

  private drainContacts(): void {
    const eq = this.eventQueue;
    const world = this.world;
    const v = this.vehicle;
    if (!eq || !world || !v) return;
    const chassis = v.chassisCollider.handle;
    let hit = 0;
    eq.drainContactForceEvents((ev) => {
      const h1 = ev.collider1();
      const h2 = ev.collider2();
      if (h1 !== chassis && h2 !== chassis) return;
      const other = world.getCollider(h1 === chassis ? h2 : h1);
      if (!other || other.isSensor()) return;
      const dir = ev.maxForceDirection();
      const force = ev.totalForceMagnitude();
      const parent = other.parent();
      const light = !!parent && parent.isDynamic() && parent.mass() < 200;
      // floor-like contacts (bottoming out / landing) are not collisions
      if (!light && Math.abs(dir.y) > 0.75) return;
      const thr = light ? LIGHT_PROP_FORCE_THRESHOLD : COLLISION_FORCE_THRESHOLD;
      if (force > thr) hit = Math.max(hit, force / thr);
    });
    if (hit > 0 && this.simTime - this.lastCollisionAt >= COLLISION_DEBOUNCE) {
      this.lastCollisionAt = this.simTime;
      this.rig.shake(Math.min(1, 0.25 + hit * 0.1));
      if (this.started && !this.finished) this.runtime?.registerCollision();
    }
  }

  private checkStatus(snap: ObjectiveSnapshot): void {
    if (this.finished || !this.runtime) return;
    if (snap.status === 'completed' || snap.status === 'failed') {
      this.finished = true;
      this.vehicle?.setHeld(true);
      const result = this.runtime.getResult();
      if (result) {
        const cb = snap.status === 'completed' ? this.options.callbacks.onLevelComplete : this.options.callbacks.onLevelFailed;
        try {
          cb.call(this.options.callbacks, result);
        } catch (e) {
          console.error('[Game] result callback failed', e);
        }
      }
      this.applyLevelVisuals(snap);
    }
  }

  private perFrame(dt: number): void {
    const v = this.vehicle!;
    const rt = this.runtime!;
    // dev forceComplete() may change status outside of update()
    const snap = rt.snapshot();
    if (this.started) this.checkStatus(snap);
    const state: VehicleState = v.getState();

    this.applyCarTransform(Math.min(1, this.acc / STEP));
    this.rig.update(dt, state);
    if (this.cockpit) {
      try {
        this.cockpit.setSteering(v.steerAngle * 5 + v.steering * 1.4);
        this.cockpit.setGauges(state.speedKmh, state.rpm, state.gear);
      } catch {
        /* ignore */
      }
    }
    this.applyLevelVisuals(snap);
    this.followSun();
    this.updateDebugLines();
    this.audio.update(state.rpm, state.throttle, this.started && !this.paused);

    this.snapshotTimer += dt;
    if (this.snapshotTimer >= SNAPSHOT_INTERVAL) {
      this.snapshotTimer = 0;
      try {
        this.options.callbacks.onSnapshot({ vehicle: state, objective: { ...snap }, debug: this.getDebugInfo() });
      } catch (e) {
        console.warn('[Game] onSnapshot failed', e);
      }
    }
  }

  private applyLevelVisuals(snap: ObjectiveSnapshot): void {
    const built = this.built;
    const level = this.level;
    if (!built || !level) return;
    try {
      if (level.type === 'race') {
        const cp = snap.status === 'completed' ? -1 : snap.checkpointIndex;
        if (cp !== this.lastActiveCp) {
          this.lastActiveCp = cp;
          built.setActiveCheckpoint(cp);
        }
      } else {
        const p = snap.parking;
        const st: 'idle' | 'inside' | 'aligned' | 'done' =
          snap.status === 'completed' ? 'done' : p?.inSpot && p.aligned ? 'aligned' : p?.inSpot ? 'inside' : 'idle';
        if (st !== this.lastParkingState) {
          this.lastParkingState = st;
          built.setParkingState(st);
        }
      }
    } catch (e) {
      console.warn('[Game] level visual update failed', e);
    }
  }

  private followSun(): void {
    const sun = this.built?.sun;
    if (!sun) return;
    const p = this.rig.carGroup.position;
    sun.target.position.set(p.x, 0, p.z);
    sun.position.set(p.x + this.sunOffset.x, this.sunOffset.y, p.z + this.sunOffset.z);
    sun.target.updateMatrixWorld();
  }

  private syncPose(resetPrev: boolean): void {
    const v = this.vehicle;
    if (!v) return;
    const t = v.body.translation();
    const r = v.body.rotation();
    this.currPos.set(t.x, t.y, t.z);
    this.currQuat.set(r.x, r.y, r.z, r.w);
    if (resetPrev) {
      this.prevPos.copy(this.currPos);
      this.prevQuat.copy(this.currQuat);
    }
  }

  private applyCarTransform(alpha: number): void {
    const g = this.rig.carGroup;
    g.position.lerpVectors(this.prevPos, this.currPos, alpha);
    g.quaternion.slerpQuaternions(this.prevQuat, this.currQuat, alpha);
  }

  private afterTeleport(): void {
    this.syncPose(true);
    this.applyCarTransform(1);
    this.rig.resetMotion();
    this.acc = 0;
  }

  private render(): void {
    if (!this.renderer || !this.scene) return;
    try {
      this.cockpit?.renderMirrors?.(this.renderer, this.scene);
    } catch (e) {
      console.warn('[Game] mirror render failed', e);
    }
    this.renderer.render(this.scene, this.rig.camera);
  }

  // -------------------------------------------------------------------------
  // Physics debug lines
  // -------------------------------------------------------------------------
  private ensureDebugLines(): void {
    if (this.debugLines || !this.scene) return;
    const geo = new THREE.BufferGeometry();
    const mat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthTest: true });
    this.debugLines = new THREE.LineSegments(geo, mat);
    this.debugLines.frustumCulled = false;
    this.debugLines.renderOrder = 999;
    this.scene.add(this.debugLines);
  }

  private removeDebugLines(): void {
    if (!this.debugLines) return;
    this.debugLines.removeFromParent();
    this.debugLines.geometry.dispose();
    (this.debugLines.material as THREE.Material).dispose();
    this.debugLines = null;
  }

  private updateDebugLines(): void {
    if (!this.physicsDebug || !this.world) return;
    this.ensureDebugLines();
    const lines = this.debugLines;
    if (!lines) return;
    const { vertices, colors } = this.world.debugRender();
    const geo = lines.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute | undefined;
    if (pos && pos.array.length === vertices.length) {
      (pos.array as Float32Array).set(vertices);
      pos.needsUpdate = true;
      const col = geo.getAttribute('color') as THREE.BufferAttribute;
      (col.array as Float32Array).set(colors);
      col.needsUpdate = true;
    } else {
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(vertices), 3));
      geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(colors), 4));
    }
  }

  // -------------------------------------------------------------------------
  // Dev controls
  // -------------------------------------------------------------------------
  private makeDevControls(): DevControls {
    return {
      completeLevel: () => {
        this.runtime?.forceComplete();
      },
      teleportToCheckpoint: (index: number) => {
        const cps = this.level?.checkpoints;
        if (!cps || !this.vehicle || !this.runtime) return;
        const i = Math.max(0, Math.min(cps.length - 1, Math.floor(index)));
        const cp = cps[i];
        const yaw = cp.rotationY;
        const pos = { x: cp.position.x + Math.sin(yaw) * 12, y: cp.position.y, z: cp.position.z + Math.cos(yaw) * 12 };
        this.vehicle.teleport(pos, yaw, 0.1);
        this.afterTeleport();
        this.runtime.skipToCheckpoint(i);
      },
      winRace: () => {
        this.runtime?.forceComplete();
      },
      autoPark: () => {
        const spot = this.level?.parkingSpot;
        if (!spot || !this.vehicle) return;
        this.vehicle.teleport(spot.position, spot.rotationY, 0.02);
        this.vehicle.setInput({ throttle: 0, brake: 0, steer: 0, handbrake: false });
        this.input.clear();
        this.afterTeleport();
      },
      setPhysicsDebug: (on: boolean) => {
        this.physicsDebug = !!on;
        if (!this.physicsDebug) this.removeDebugLines();
        else this.ensureDebugLines();
      },
    };
  }
}
