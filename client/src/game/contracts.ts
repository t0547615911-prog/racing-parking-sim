/**
 * MODULE CONTRACTS — owned by PM. Signatures each agent must export.
 * These reference three/rapier types, so they live apart from types.ts (which is pure data).
 */
import type * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import type {
  GraphicsQuality,
  LevelDefinition,
  ObjectiveSnapshot,
  LevelResult,
  VehicleState,
} from './types';

export type Rapier = typeof RAPIER;

// ---------------------------------------------------------------------------
// ENVIRONMENT (Agent 3) — client/src/game/environment/buildWorld.ts
//   export function buildWorld(level: LevelDefinition, ctx: WorldBuildContext): BuiltWorld
// ---------------------------------------------------------------------------
export interface WorldBuildContext {
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  world: RAPIER.World;
  rapier: Rapier;
  quality: GraphicsQuality;
}

export interface BuiltWorld {
  /** Per-frame update: traffic movement, blinking lights, cone sync, etc. */
  update(dt: number, elapsed: number): void;
  /** Highlight the next race checkpoint (others dimmed, passed ones hidden). -1 = none. */
  setActiveCheckpoint(index: number): void;
  /** Visual feedback on the parking bay. */
  setParkingState(state: 'idle' | 'inside' | 'aligned' | 'done'): void;
  /** Directional sun light (or null indoors) so the engine can make shadows follow the car. */
  sun: THREE.DirectionalLight | null;
  /** Remove all meshes, lights and Rapier bodies/colliders this builder created. */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// COCKPIT (Agent 3) — client/src/game/environment/cockpit.ts
//   export function createCockpit(quality: GraphicsQuality): CockpitRig
// The engine parents `root` to the camera rig (car body space): origin = driver eye
// position; the car's forward is -Z. Interior must be visible from the eye at FOV ~70.
// ---------------------------------------------------------------------------
export interface CockpitRig {
  root: THREE.Group;
  /** steering wheel rotation in radians (+ = turned right). */
  setSteering(angle: number): void;
  /** Update analog gauges on the dashboard. */
  setGauges(speedKmh: number, rpm: number, gear: string): void;
  /** Optional: refresh live mirror textures. Called by the engine right before the main render. */
  renderMirrors?(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void;
  dispose(): void;
}

// ---------------------------------------------------------------------------
// LEVELS (Agent 4)
//   client/src/game/levels/levels.ts   export const LEVELS: LevelDefinition[]; export function getLevel(id: number): LevelDefinition
//   client/src/game/levels/LevelRuntime.ts  export class LevelRuntime implements LevelRuntimeApi
// Pure TypeScript — must NOT import three or rapier (unit-testable in node).
// ---------------------------------------------------------------------------
export interface LevelRuntimeApi {
  readonly level: LevelDefinition;
  /** status -> 'running', timers start. */
  start(): void;
  /** Advance logic. Returns the latest snapshot. No-op (returns last) if not running. */
  update(dt: number, vehicle: VehicleState): ObjectiveSnapshot;
  /** Engine reports a chassis impact above threshold (already debounced by engine). */
  registerCollision(): void;
  snapshot(): ObjectiveSnapshot;
  /** Where to respawn on reset (last passed checkpoint or start). */
  getRespawn(): { position: { x: number; y: number; z: number }; rotationY: number };
  /** Dev: mark complete now (devAssisted = true). */
  forceComplete(): void;
  /** Dev: race only — mark checkpoints before `index` as passed. */
  skipToCheckpoint(index: number): void;
  /** Non-null once status is completed/failed. */
  getResult(): LevelResult | null;
}

// ---------------------------------------------------------------------------
// ENGINE (Agent 2) — client/src/game/engine/Game.ts
//   export class Game implements GameController (see types.ts)
//   constructor(container: HTMLElement, options: GameOptions)
// Also: engine/Vehicle.ts, engine/Input.ts, engine/CameraRig.ts (internal).
// ---------------------------------------------------------------------------
