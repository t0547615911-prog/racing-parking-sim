/**
 * PremiumCockpit — the complete interior, ready to parent to the game's eye anchor.
 *
 * Drop-in compatible with racing-parking-sim's `CockpitRig` contract
 * (root / setSteering / setGauges / dispose) and adds an optional richer API:
 *   update(telemetry, dt)   full telemetry (throttle, brake, g-forces, lap data …)
 *   setLighting({...})      backlight / interior reflection level (day ↔ night, garage)
 *   setTrim(id), setPaint(id), setDisplayLayout(layout)
 *
 * Frame: origin = driver's eye, forward = -Z, left-hand drive (car centre-line at +0.37 m).
 */
import * as THREE from 'three';
import { CockpitMaterials, PAINT_PRESETS, TRIM_PRESETS, type PaintPreset, type TrimPreset } from '../materials/library';
import { bakeAO, ensureAOAttribute } from '../materials/bakedAO';
import { SteeringWheel, type RimStyle } from './SteeringWheel';
import { buildCabin, EYE_X, type CabinBuild } from './Cabin';
import { CockpitMirrors } from './Mirrors';
import { VirtualCockpitDisplay, type DisplayLayout } from '../display/VirtualCockpitDisplay';
import {
  DEFAULT_INSTRUMENT_SPEC,
  sanitizeTelemetry,
  type CockpitTelemetry,
  type InstrumentSpec,
  type QualityLevel,
} from '../types';

export interface PremiumCockpitOptions {
  quality?: QualityLevel;
  trim?: string | TrimPreset;
  paint?: string | PaintPreset;
  rimStyle?: RimStyle;
  spec?: InstrumentSpec;
  displayLayout?: DisplayLayout;
  /** Bake ambient occlusion at build time (default: true except on 'low'). */
  bakeAO?: boolean;
  /** Live mirrors (default: true except on 'low'). */
  mirrors?: boolean;
  /** Wheel position relative to the eye, metres (default: 0, -0.318, -0.535). */
  wheelPosition?: THREE.Vector3Like;
  /** Steering column angle (wheel plane tilt), degrees. Default 22. */
  wheelTiltDeg?: number;
}

const DISPLAY_RES: Record<QualityLevel, [number, number]> = {
  low: [800, 300],
  medium: [1200, 450],
  high: [1600, 600],
  ultra: [2048, 768],
};

export class PremiumCockpit {
  readonly root = new THREE.Group();
  readonly materials: CockpitMaterials;
  readonly wheel: SteeringWheel;
  readonly display: VirtualCockpitDisplay;
  readonly quality: QualityLevel;
  readonly cabin: CabinBuild;
  readonly mirrors: CockpitMirrors | null;
  /** Soft cool light from the instrument display (only noticeable at night). */
  readonly displayGlow: THREE.PointLight;
  /** Build statistics (ms). */
  readonly stats = { buildMs: 0, aoMs: 0, triangles: 0, drawCalls: 0 };

  private telemetry: CockpitTelemetry = sanitizeTelemetry(null);
  private lastGaugeTime = 0;
  private time = 0;
  private backlight = 0;
  private eyeMarker = new THREE.Object3D();
  private disposed = false;

  constructor(opts: PremiumCockpitOptions = {}) {
    const t0 = performance.now();
    const q = (this.quality = opts.quality ?? 'high');
    const trim = typeof opts.trim === 'object' ? opts.trim : TRIM_PRESETS.find((t) => t.id === opts.trim) ?? TRIM_PRESETS[0];
    const paint = typeof opts.paint === 'object' ? opts.paint : PAINT_PRESETS.find((p) => p.id === opts.paint) ?? PAINT_PRESETS[0];
    this.root.name = 'premiumCockpit';
    this.materials = new CockpitMaterials(q, trim, paint);

    // ---- cabin (in car-centred coordinates, shifted so the root origin = eye)
    this.cabin = buildCabin(this.materials, q);
    this.cabin.group.position.x = -EYE_X;
    this.root.add(this.cabin.group);
    this.root.add(this.eyeMarker);

    // ---- steering wheel
    this.wheel = new SteeringWheel({ materials: this.materials, quality: q, rimStyle: opts.rimStyle ?? 'performance' });
    const wp = opts.wheelPosition ?? { x: 0, y: -0.318, z: -0.535 };
    this.wheel.root.position.set(wp.x, wp.y, wp.z);
    this.wheel.root.rotation.x = -THREE.MathUtils.degToRad(opts.wheelTiltDeg ?? 22);
    this.root.add(this.wheel.root);

    // ---- instrument display
    const [w, h] = DISPLAY_RES[q];
    this.display = new VirtualCockpitDisplay({
      width: w,
      height: h,
      spec: opts.spec ?? DEFAULT_INSTRUMENT_SPEC,
      accent: trim.accent,
      layout: opts.displayLayout ?? 'performance',
      maxFps: q === 'low' ? 20 : 30,
    });
    const dm = this.cabin.displayMesh.material as THREE.MeshBasicMaterial;
    dm.map = this.display.texture;
    dm.needsUpdate = true;

    this.displayGlow = new THREE.PointLight(0xcfe0ff, 0, 0.9, 2);
    this.displayGlow.position.set(0, -0.19, -0.7);
    this.displayGlow.castShadow = false;
    this.root.add(this.displayGlow);

    // ---- every mesh with a patched material needs the AO attribute
    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const mats = Array.isArray(m.material) ? m.material : [m.material];
      if (mats.some((mm) => (mm as THREE.MeshStandardMaterial).isMeshStandardMaterial)) ensureAOAttribute(m.geometry);
    });

    // ---- ambient occlusion bake
    const doBake = opts.bakeAO ?? q !== 'low';
    if (doBake) {
      const a0 = performance.now();
      const isInst = (m: THREE.Mesh) => (m as THREE.InstancedMesh).isInstancedMesh === true;
      const statics = [...this.cabin.staticMeshes, ...this.wheel.staticMeshes].filter((m) => !isInst(m) && !/bonnet|cowlPanel|sideMirror/i.test(m.name));
      const rays = q === 'medium' ? 14 : q === 'ultra' ? 32 : 22;
      bakeAO(this.root, statics, statics, { voxel: q === 'medium' ? 0.026 : 0.02, rays, maxDistance: 0.3, strength: 0.92, floor: 0.12 });
      const spin = this.wheel.spinningMeshes.filter((m) => !isInst(m));
      bakeAO(this.wheel.root, spin, spin, { voxel: 0.004, rays: Math.max(12, rays - 6), maxDistance: 0.06, strength: 0.85, floor: 0.25 });
      this.stats.aoMs = performance.now() - a0;
    }

    // ---- live mirrors
    const mirrorsOn = (opts.mirrors ?? q !== 'low') && q !== 'low';
    this.mirrors = mirrorsOn ? new CockpitMirrors(this.cabin.mirrors, q, this.eyeMarker, this.root) : null;

    this.root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        this.stats.drawCalls += Array.isArray(m.material) ? m.material.length : 1;
        const g = m.geometry;
        const tri = g.index ? g.index.count / 3 : g.getAttribute('position').count / 3;
        this.stats.triangles += (m as THREE.InstancedMesh).isInstancedMesh ? tri * (m as THREE.InstancedMesh).count : tri;
      }
    });
    this.stats.buildMs = performance.now() - t0;
    this.display.playStartup();
  }

  // ------------------------------------------------------------------ CockpitRig contract
  /** Steering-wheel rotation in radians (+ = right). */
  setSteering(angle: number): void {
    this.telemetry.steeringWheelAngle = Number.isFinite(angle) ? angle : 0;
    this.wheel.setAngle(this.telemetry.steeringWheelAngle);
  }

  /** Minimal gauge update (the game calls this every frame). Also advances display + mirrors. */
  setGauges(speedKmh: number, rpm: number, gear: string): void {
    const now = performance.now() / 1000;
    const dt = this.lastGaugeTime ? Math.min(0.1, now - this.lastGaugeTime) : 1 / 60;
    this.lastGaugeTime = now;
    this.update({ ...this.telemetry, speedKmh, rpm, gear }, dt);
  }

  // ------------------------------------------------------------------ extended API
  /** Full telemetry update. Call once per frame (instead of setGauges/setSteering if you have the data). */
  update(t: Partial<CockpitTelemetry>, dt: number): void {
    if (this.disposed) return;
    const s = sanitizeTelemetry({ ...this.telemetry, ...t });
    this.telemetry = s;
    this.time += dt;
    this.wheel.setAngle(s.steeringWheelAngle);
    this.display.update(s, dt);
    this.wheel.setBacklight(this.backlight, s.rpm > 300, this.time);
    this.mirrors?.tick();
  }

  getTelemetry(): Readonly<CockpitTelemetry> {
    return this.telemetry;
  }

  /**
   * Lighting context. backlight 0 (bright day) … 1 (night): button/label backlight, display glow.
   * interior: reflection strength of interior trim (1 outdoors, ~0.4 in a garage/tunnel).
   */
  setLighting(o: { backlight?: number; interior?: number; displayBrightness?: number }): void {
    if (o.backlight !== undefined) {
      this.backlight = THREE.MathUtils.clamp(o.backlight, 0, 1);
      for (const m of this.cabin.backlit) m.emissiveIntensity = 0.5 * this.backlight;
      for (const m of this.cabin.ventDisplays) m.color.setScalar(0.45 + 0.5 * (1 - this.backlight * 0.5));
      this.displayGlow.intensity = 0.08 * this.backlight;
      this.materials.ambientLed.visible = this.backlight > 0.15;
    }
    if (o.interior !== undefined) this.materials.setInteriorReflection(o.interior);
    const b = o.displayBrightness ?? (o.backlight !== undefined ? 1.15 - 0.35 * this.backlight : undefined);
    if (b !== undefined) (this.cabin.displayMesh.material as THREE.MeshBasicMaterial).color.setScalar(b);
  }

  setTrim(id: string): void {
    const t = TRIM_PRESETS.find((p) => p.id === id);
    if (t) this.materials.setTrim(t);
  }

  setPaint(id: string): void {
    const p = PAINT_PRESETS.find((pp) => pp.id === id);
    if (p) this.materials.setPaint(p);
  }

  setDisplayLayout(layout: DisplayLayout): void {
    this.display.setLayout(layout);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mirrors?.dispose();
    this.display.dispose();
    this.wheel.dispose();
    for (const d of this.cabin.disposables) d.dispose();
    this.materials.dispose();
    this.root.removeFromParent();
  }
}
