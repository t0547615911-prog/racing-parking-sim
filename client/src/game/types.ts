/**
 * SHARED CONTRACTS — owned by the Project Manager / Architect.
 * Agents code against these interfaces. Do NOT edit without PM approval;
 * if you need a change, note it in your report and code defensively.
 *
 * Coordinate system: Y up. Ground plane at y = 0. Distances in meters.
 * Vehicle "forward" is -Z in local space when rotationY = 0
 * (rotationY is yaw in radians, counter-clockwise looking down from +Y,
 *  i.e. THREE.Object3D.rotation.y). Forward world vector = (-sin(yaw), 0, -cos(yaw)).
 */

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec2 {
  x: number;
  z: number;
}

export type LevelType = 'race' | 'parking';
export type Difficulty = 'easy' | 'medium' | 'hard' | 'extreme';
export type GraphicsQuality = 'low' | 'medium' | 'high';

/** Visual theme; the environment builder picks sky, lighting, fog, materials from it. */
export type EnvironmentTheme =
  | 'city-day' // L1
  | 'downtown-dusk' // L2
  | 'mountain-pass' // L3 (sharp corners, guard rails)
  | 'industrial-traffic' // L4
  | 'night-championship' // L5
  | 'suburb-lot' // L6
  | 'city-street' // L7
  | 'underground-garage' // L8
  | 'precision-course' // L9
  | 'rooftop-ultimate'; // L10

// ---------------------------------------------------------------------------
// Level definition (pure data; authored by the Level Designer)
// ---------------------------------------------------------------------------

export type PropKind =
  | 'building' // box building with windows; static collider
  | 'wall' // concrete wall; static collider
  | 'barrier' // jersey barrier / guard rail; static collider
  | 'pillar' // garage pillar; static collider
  | 'cone' // traffic cone; DYNAMIC light body if dynamic=true, else static
  | 'parkedCar' // static parked car (box-ish car shape); static collider
  | 'tree' // trunk collider + foliage
  | 'lamp' // street lamp pole (thin collider) + light glow
  | 'curb' // low curb; static collider
  | 'box' // generic box (crates etc.)
  | 'ceiling'; // garage ceiling slab (visual only + collider), position.y = bottom of slab

export interface PropDef {
  kind: PropKind;
  /** Center of the footprint at ground level (y is usually 0; for 'ceiling' it's slab bottom). */
  position: Vec3;
  /** Full extents: x = width, y = height, z = depth (before rotation). Builder supplies sensible defaults per kind. */
  size?: Vec3;
  rotationY?: number;
  color?: string;
  dynamic?: boolean;
}

/** Flat road strip from `from` to `to` (centerline), drawn slightly above ground with lane markings. */
export interface RoadSegment {
  from: Vec2;
  to: Vec2;
  width: number;
  /** 'asphalt' default; 'concrete' for garages/lots. */
  surface?: 'asphalt' | 'concrete';
  /** draw dashed center line (default true for asphalt). */
  centerLine?: boolean;
}

/** Race gate. Car passes it when its center is within width/2 of position (on the gate plane, ±4m along heading). */
export interface CheckpointDef {
  position: Vec3;
  /** Gate faces along this yaw (the direction cars should travel through it). */
  rotationY: number;
  /** Gate width in meters. */
  width: number;
}

export interface ParkingSpotDef {
  /** Center of the bay at ground level. */
  position: Vec3;
  /** Required car yaw when parked. */
  rotationY: number;
  /** Painted bay size (meters). Car is ~1.9 x 4.4 m. */
  width: number;
  length: number;
  /** Max distance (m) of car center from bay center. */
  positionTolerance: number;
  /** Max yaw error (radians). */
  angleTolerance: number;
  /** If true, car may face either way (yaw or yaw+PI). */
  allowReverseHeading?: boolean;
  /** Car must be inside + aligned + |speed| < 0.5 m/s for this many seconds. */
  holdSeconds: number;
}

/** Kinematic moving obstacle (traffic car / sweeper) following a polyline path. */
export interface MovingObstacleDef {
  path: Vec3[];
  /** m/s */
  speed: number;
  size: Vec3;
  color?: string;
  /** true: loop back to first point; false: ping-pong. */
  loop: boolean;
  /** Start offset along path 0..1 */
  phase?: number;
}

export interface ScoringRules {
  /** Points for completing. */
  base: number;
  /** Bonus per second remaining under parTime. */
  timeBonusPerSecond: number;
  /** Points lost per collision. */
  collisionPenalty: number;
  /** Parking: bonus up to this value for precision (distance/angle accuracy). Race: 0. */
  precisionBonus: number;
}

export interface LevelDefinition {
  id: number; // 1..10, must match shared/levelCatalog.json
  slug: string;
  name: string;
  type: LevelType;
  difficulty: Difficulty;
  description: string;
  /** One-line objective shown on HUD. */
  objective: string;
  theme: EnvironmentTheme;
  start: { position: Vec3; rotationY: number };
  /** Seconds. 0 = no limit. Exceeding => failed. */
  timeLimit: number;
  /** Target time for full time bonus scoring. */
  parTime: number;
  /** Race only: ordered checkpoints; the last one is the finish line. */
  checkpoints?: CheckpointDef[];
  /** Race only: number of laps over the checkpoint list (default 1). */
  laps?: number;
  /** Parking only. */
  parkingSpot?: ParkingSpotDef;
  /** Collisions allowed before failing. undefined = unlimited. */
  maxCollisions?: number;
  roads: RoadSegment[];
  props: PropDef[];
  traffic?: MovingObstacleDef[];
  /** Ground plane is a square of this size (meters) centered at origin. */
  groundSize: number;
  /** Indoor levels (garage): no sun, ceiling lights. */
  indoor?: boolean;
  scoring: ScoringRules;
}

// ---------------------------------------------------------------------------
// Runtime state
// ---------------------------------------------------------------------------

export type Gear = 'R' | 'N' | '1' | '2' | '3' | '4' | '5';

export interface VehicleState {
  position: Vec3;
  /** Yaw in radians (see header). */
  rotationY: number;
  velocity: Vec3;
  /** Signed speed along the car's forward axis, m/s (negative = reversing). */
  forwardSpeed: number;
  /** |speed| in km/h. */
  speedKmh: number;
  gear: Gear;
  rpm: number;
  /** -1 (full left) .. 1 (full right), smoothed. */
  steering: number;
  throttle: number; // 0..1
  brake: number; // 0..1
  handbrake: boolean;
  wheelsOnGround: number;
}

export type ObjectiveStatus = 'ready' | 'running' | 'completed' | 'failed';

export interface ParkingSnapshot {
  inSpot: boolean;
  aligned: boolean;
  stopped: boolean;
  /** meters from bay center */
  distance: number;
  /** radians absolute yaw error */
  angleError: number;
  /** 0..1 progress of the hold timer */
  holdProgress: number;
}

export interface ObjectiveSnapshot {
  status: ObjectiveStatus;
  /** Seconds since start. */
  elapsed: number;
  /** null if no time limit. */
  timeLeft: number | null;
  /** Race: index of next checkpoint to pass (0-based) within current lap. */
  checkpointIndex: number;
  checkpointCount: number;
  lap: number; // 1-based
  laps: number;
  parking?: ParkingSnapshot;
  collisions: number;
  /** Live score estimate. */
  score: number;
  /** Short HUD hint, e.g. "Checkpoint 3/8", "Align with the bay". */
  message: string;
  failReason?: string;
}

export interface LevelResult {
  levelId: number;
  completed: boolean;
  score: number;
  timeSeconds: number;
  collisions: number;
  /** 0..3 stars */
  stars: number;
  failReason?: string;
  /** true if completed via developer tools (not saved as a best score). */
  devAssisted?: boolean;
}

export interface DebugInfo {
  fps: number;
  frameMs: number;
  bodies: number;
  colliders: number;
  drawCalls: number;
  triangles: number;
  physicsDebug: boolean;
}

export interface GameSnapshot {
  vehicle: VehicleState;
  objective: ObjectiveSnapshot;
  debug: DebugInfo;
}

// ---------------------------------------------------------------------------
// Engine <-> UI contract (Game class in engine/Game.ts implements GameController)
// ---------------------------------------------------------------------------

export interface GameCallbacks {
  /** ~15 Hz HUD updates. */
  onSnapshot(snapshot: GameSnapshot): void;
  onLevelComplete(result: LevelResult): void;
  onLevelFailed(result: LevelResult): void;
  /** Escape pressed while playing. UI decides to show the pause menu and calls pause(). */
  onPauseRequest(): void;
}

export interface GameOptions {
  quality: GraphicsQuality;
  devMode: boolean;
  callbacks: GameCallbacks;
}

export interface DevControls {
  /** Instantly complete current level (race or parking). */
  completeLevel(): void;
  /** Race: teleport just before checkpoint i, facing through it. */
  teleportToCheckpoint(index: number): void;
  /** Race: auto-win = complete all checkpoints now. */
  winRace(): void;
  /** Parking: place the car perfectly in the bay (stopped) so detection completes it normally. */
  autoPark(): void;
  setPhysicsDebug(on: boolean): void;
}

export interface GameController {
  /** Initialise renderer + Rapier WASM. Must be awaited before loadLevel. */
  init(): Promise<void>;
  loadLevel(level: LevelDefinition): Promise<void>;
  /** Begin simulation for the loaded level (objective status -> running). */
  start(): void;
  pause(): void;
  resume(): void;
  isPaused(): boolean;
  /** R key: put the car back upright at the last checkpoint / start. */
  resetVehicle(): void;
  /** Reload the same level from scratch. */
  restartLevel(): Promise<void>;
  setQuality(q: GraphicsQuality): void;
  getSnapshot(): GameSnapshot | null;
  dispose(): void;
  /** Only non-null when options.devMode is true. */
  dev: DevControls | null;
  /** Optional: synthesized engine audio. */
  setSound?(enabled: boolean, volume: number): void;
  /** Optional: steering sensitivity / invert. */
  setControlPreferences?(prefs: ControlPreferences): void;
}

// ---------------------------------------------------------------------------
// Persistence contract (client/src/api/client.ts implements; server/ serves)
// ---------------------------------------------------------------------------

export interface ControlPreferences {
  steeringSensitivity: number; // 0.5..1.5, default 1
  invertSteering: boolean;
  /** 'kmh' | 'mph' */
  speedUnit: 'kmh' | 'mph';
}

export interface PlayerSettings {
  graphicsQuality: GraphicsQuality;
  soundEnabled: boolean;
  soundVolume: number; // 0..1
  controls: ControlPreferences;
}

export interface PlayerInfo {
  id: string;
  createdAt: string;
  settings: PlayerSettings;
}

export interface ProgressRecord {
  levelId: number;
  completed: boolean;
  bestScore: number;
  /** null if never completed */
  bestTime: number | null;
  stars: number;
  attempts: number;
  updatedAt: string;
}

export interface LevelCatalogEntry {
  id: number;
  slug: string;
  name: string;
  type: LevelType;
  difficulty: Difficulty;
  completionCriteria: string;
}

export const DEFAULT_SETTINGS: PlayerSettings = {
  graphicsQuality: 'high',
  soundEnabled: true,
  soundVolume: 0.6,
  controls: { steeringSensitivity: 1, invertSteering: false, speedUnit: 'kmh' },
};
