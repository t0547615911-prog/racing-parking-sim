/**
 * Deterministic level-building helpers (pure TS; no three/rapier).
 * Conventions: Y up; forward of yaw = (-sin yaw, 0, -cos yaw).
 */
import type { CheckpointDef, MovingObstacleDef, PropDef, PropKind, RoadSegment, Vec2, Vec3 } from '../types';

export const CAR_SIZE: Vec3 = { x: 1.9, y: 1.5, z: 4.4 };

/** Yaw that makes a car face direction (dx, dz). */
export function yawFromDir(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz);
}

export function v3(x: number, z: number, y = 0): Vec3 {
  return { x, y, z };
}
export function v2(x: number, z: number): Vec2 {
  return { x, z };
}

/** Seeded PRNG (mulberry32). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export function randRange(rng: () => number, a: number, b: number): number {
  return a + (b - a) * rng();
}
export function pick<T>(rng: () => number, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

export const DEFAULT_PROP_SIZE: Record<PropKind, Vec3> = {
  building: { x: 12, y: 20, z: 12 },
  wall: { x: 4, y: 3, z: 0.4 },
  barrier: { x: 0.6, y: 1, z: 3 },
  pillar: { x: 0.8, y: 3, z: 0.8 },
  cone: { x: 0.4, y: 0.7, z: 0.4 },
  parkedCar: { ...CAR_SIZE },
  tree: { x: 1.2, y: 6, z: 1.2 },
  lamp: { x: 0.3, y: 6, z: 0.3 },
  curb: { x: 4, y: 0.15, z: 0.4 },
  box: { x: 1.5, y: 1.5, z: 1.5 },
  ceiling: { x: 10, y: 0.3, z: 10 },
};

// ---------------------------------------------------------------- geometry
export interface Rect {
  cx: number;
  cz: number;
  hx: number;
  hz: number;
  yaw: number;
}

export function propRect(p: PropDef): Rect {
  const s = p.size ?? DEFAULT_PROP_SIZE[p.kind];
  return { cx: p.position.x, cz: p.position.z, hx: s.x / 2, hz: s.z / 2, yaw: p.rotationY ?? 0 };
}

function axes(r: Rect): [Vec2, Vec2] {
  const c = Math.cos(r.yaw);
  const s = Math.sin(r.yaw);
  return [
    { x: c, z: -s },
    { x: s, z: c },
  ];
}

export function rectCorners(r: Rect): Vec2[] {
  const [ax, az] = axes(r);
  const out: Vec2[] = [];
  for (const [sx, sz] of [
    [1, 1],
    [1, -1],
    [-1, -1],
    [-1, 1],
  ]) {
    out.push({ x: r.cx + ax.x * r.hx * sx + az.x * r.hz * sz, z: r.cz + ax.z * r.hx * sx + az.z * r.hz * sz });
  }
  return out;
}

/** Distance from a point to an oriented rectangle (0 if inside). */
export function pointRectDistance(px: number, pz: number, r: Rect): number {
  const [ax, az] = axes(r);
  const dx = px - r.cx;
  const dz = pz - r.cz;
  const lx = dx * ax.x + dz * ax.z;
  const lz = dx * az.x + dz * az.z;
  return Math.hypot(Math.max(0, Math.abs(lx) - r.hx), Math.max(0, Math.abs(lz) - r.hz));
}

/** Separating-axis overlap test of two oriented rectangles. */
export function rectsOverlap(a: Rect, b: Rect): boolean {
  const ca = rectCorners(a);
  const cb = rectCorners(b);
  for (const ax of [...axes(a), ...axes(b)]) {
    let aMin = Infinity,
      aMax = -Infinity,
      bMin = Infinity,
      bMax = -Infinity;
    for (const p of ca) {
      const d = p.x * ax.x + p.z * ax.z;
      aMin = Math.min(aMin, d);
      aMax = Math.max(aMax, d);
    }
    for (const p of cb) {
      const d = p.x * ax.x + p.z * ax.z;
      bMin = Math.min(bMin, d);
      bMax = Math.max(bMax, d);
    }
    if (aMax <= bMin || bMax <= aMin) return false;
  }
  return true;
}

export function distPointSeg(px: number, pz: number, a: Vec2, b: Vec2): number {
  const vx = b.x - a.x;
  const vz = b.z - a.z;
  const l2 = vx * vx + vz * vz;
  let t = l2 > 0 ? ((px - a.x) * vx + (pz - a.z) * vz) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (a.x + vx * t), pz - (a.z + vz * t));
}

/** True if the prop footprint (corners + centre) keeps `margin` meters off every road surface. */
export function propClearOfRoads(p: PropDef, roads: RoadSegment[], margin: number): boolean {
  const r = propRect(p);
  const pts = [...rectCorners(r), { x: r.cx, z: r.cz }];
  for (const road of roads) {
    const lim = road.width / 2 + margin;
    for (const q of pts) if (distPointSeg(q.x, q.z, road.from, road.to) < lim) return false;
    // also the road centreline endpoints must not be inside the prop
    if (pointRectDistance(road.from.x, road.from.z, r) < lim || pointRectDistance(road.to.x, road.to.z, r) < lim) return false;
  }
  return true;
}

/** Keep props at least `radius` meters away from each given point. */
export function propsAwayFrom(props: PropDef[], points: Vec2[], radius: number): PropDef[] {
  return props.filter((p) => {
    if (p.kind === 'ceiling') return true;
    const r = propRect(p);
    return points.every((q) => pointRectDistance(q.x, q.z, r) >= radius);
  });
}

// ---------------------------------------------------------------- tracks
export interface TrackOptions {
  width: number;
  gateWidth?: number;
  closed: boolean;
  /** Max spacing between gates on one segment (default: one gate per segment). */
  gateSpacing?: number;
  /** Segments shorter than this get no gate (default 0). */
  minGateSegment?: number;
  /** Line both sides with barrier pieces at this offset from the road edge (null = none). */
  barrierOffset?: number | null;
  barrierColor?: string;
  surface?: 'asphalt' | 'concrete';
  /** Distance of the start position along the first segment. */
  startOffset?: number;
}

export interface Track {
  roads: RoadSegment[];
  checkpoints: CheckpointDef[];
  barriers: PropDef[];
  start: { position: Vec3; rotationY: number };
}

/** Road strips + checkpoints (facing travel direction) + optional barriers from a centreline polyline. */
export function trackFromPolyline(points: Vec2[], opts: TrackOptions): Track {
  const w = opts.width;
  const gateW = opts.gateWidth ?? w;
  const n = points.length;
  const segCount = opts.closed ? n : n - 1;
  const roads: RoadSegment[] = [];
  const checkpoints: CheckpointDef[] = [];
  const segs: { a: Vec2; b: Vec2; len: number; dx: number; dz: number; yaw: number }[] = [];
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const dx = (b.x - a.x) / len;
    const dz = (b.z - a.z) / len;
    segs.push({ a, b, len, dx, dz, yaw: yawFromDir(dx, dz) });
    const ext = w / 2;
    roads.push({
      from: { x: a.x - dx * ext, z: a.z - dz * ext },
      to: { x: b.x + dx * ext, z: b.z + dz * ext },
      width: w,
      surface: opts.surface ?? 'asphalt',
    });
  }
  const spacing = opts.gateSpacing ?? Infinity;
  const minSeg = opts.minGateSegment ?? 0;
  segs.forEach((s, i) => {
    const isLast = i === segs.length - 1;
    if (s.len < minSeg && !isLast) return;
    const m = Number.isFinite(spacing) ? Math.max(1, Math.ceil(s.len / spacing)) : 1;
    for (let k = 0; k < m; k++) {
      let t = (k + 0.5) / m;
      if (!opts.closed && isLast && k === m - 1) t = Math.max(t, (s.len - 4) / s.len); // finish near the end
      checkpoints.push({
        position: v3(s.a.x + s.dx * s.len * t, s.a.z + s.dz * s.len * t),
        rotationY: s.yaw,
        width: gateW,
      });
    }
  });
  const barriers: PropDef[] = [];
  if (opts.barrierOffset !== undefined && opts.barrierOffset !== null) {
    const off = w / 2 + opts.barrierOffset;
    const piece = 4;
    for (const s of segs) {
      const count = Math.floor(s.len / piece) + 2;
      for (let k = 0; k < count; k++) {
        const t = -piece / 2 + k * piece;
        for (const side of [-1, 1]) {
          // right vector = (cos yaw, -sin yaw) = (-dz, dx)
          const px = s.a.x + s.dx * t + -s.dz * off * side;
          const pz = s.a.z + s.dz * t + s.dx * off * side;
          const prop: PropDef = {
            kind: 'barrier',
            position: v3(px, pz),
            size: { x: 0.6, y: 1, z: piece - 0.1 },
            rotationY: s.yaw,
            color: opts.barrierColor,
          };
          if (propClearOfRoads(prop, roads, 0.3)) barriers.push(prop);
        }
      }
    }
  }
  const s0 = segs[0];
  const so = opts.startOffset ?? 6;
  return {
    roads,
    checkpoints,
    barriers: dedupe(barriers, 1.5),
    start: { position: v3(s0.a.x + s0.dx * so, s0.a.z + s0.dz * so), rotationY: s0.yaw },
  };
}

function dedupe(props: PropDef[], minDist: number): PropDef[] {
  const out: PropDef[] = [];
  for (const p of props) {
    if (out.some((q) => Math.hypot(q.position.x - p.position.x, q.position.z - p.position.z) < minDist)) continue;
    out.push(p);
  }
  return out;
}

// ---------------------------------------------------------------- scenery
export interface BuildingOptions {
  setback: number;
  minH: number;
  maxH: number;
  colors: string[];
  minW?: number;
  maxW?: number;
  minD?: number;
  maxD?: number;
  gap?: number;
}

/** Buildings lining both sides of every road, clear of all roads. */
export function buildingsAlongRoads(roads: RoadSegment[], rng: () => number, o: BuildingOptions): PropDef[] {
  const out: PropDef[] = [];
  const rects: Rect[] = [];
  for (const road of roads) {
    const len = Math.hypot(road.to.x - road.from.x, road.to.z - road.from.z);
    const dx = (road.to.x - road.from.x) / len;
    const dz = (road.to.z - road.from.z) / len;
    const yaw = yawFromDir(dx, dz);
    for (const side of [-1, 1]) {
      let t = 2;
      while (t < len) {
        const bw = randRange(rng, o.minW ?? 10, o.maxW ?? 18);
        const bd = randRange(rng, o.minD ?? 10, o.maxD ?? 16);
        const h = randRange(rng, o.minH, o.maxH);
        const off = road.width / 2 + o.setback + bd / 2;
        const c = t + bw / 2;
        const prop: PropDef = {
          kind: 'building',
          position: v3(road.from.x + dx * c - dz * off * side, road.from.z + dz * c + dx * off * side),
          size: { x: bd, y: h, z: bw },
          rotationY: yaw,
          color: pick(rng, o.colors),
        };
        const r = propRect(prop);
        if (propClearOfRoads(prop, roads, o.setback - 0.5) && !rects.some((q) => rectsOverlap(q, r))) {
          out.push(prop);
          rects.push(r);
        }
        t += bw + (o.gap ?? 3);
      }
    }
  }
  return out;
}

/** Street lamps along road edges. */
export function lampsAlongRoads(roads: RoadSegment[], spacing: number, offset: number): PropDef[] {
  const out: PropDef[] = [];
  roads.forEach((road, i) => {
    const len = Math.hypot(road.to.x - road.from.x, road.to.z - road.from.z);
    const dx = (road.to.x - road.from.x) / len;
    const dz = (road.to.z - road.from.z) / len;
    const side = i % 2 === 0 ? 1 : -1;
    for (let t = spacing / 2; t < len; t += spacing) {
      const off = road.width / 2 + offset;
      const prop: PropDef = {
        kind: 'lamp',
        position: v3(road.from.x + dx * t - dz * off * side, road.from.z + dz * t + dx * off * side),
        size: { x: 0.3, y: 6, z: 0.3 },
      };
      if (propClearOfRoads(prop, roads, offset - 0.4)) out.push(prop);
    }
  });
  return out;
}

/** Random scenery (trees etc.) scattered in a square, kept `margin` off roads and away from other props. */
export function scatter(
  rng: () => number,
  count: number,
  half: number,
  kind: PropKind,
  roads: RoadSegment[],
  margin: number,
  existing: PropDef[] = [],
  sizeFn?: (rng: () => number) => Vec3,
  colors?: string[],
): PropDef[] {
  const out: PropDef[] = [];
  const blockers = existing.filter((p) => p.kind !== 'ceiling').map(propRect);
  let tries = 0;
  while (out.length < count && tries < count * 20) {
    tries++;
    const size = sizeFn ? sizeFn(rng) : DEFAULT_PROP_SIZE[kind];
    const prop: PropDef = {
      kind,
      position: v3(randRange(rng, -half, half), randRange(rng, -half, half)),
      size,
      rotationY: randRange(rng, 0, Math.PI),
      ...(colors ? { color: pick(rng, colors) } : {}),
    };
    if (!propClearOfRoads(prop, roads, margin)) continue;
    const r = propRect(prop);
    if (blockers.some((b) => rectsOverlap(b, r))) continue;
    blockers.push(r);
    out.push(prop);
  }
  return out;
}

/** Straight wall (split into pieces) from a to b. */
export function wallLine(a: Vec2, b: Vec2, kind: PropKind, height: number, thickness: number, color?: string, piece = 10): PropDef[] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const dx = (b.x - a.x) / len;
  const dz = (b.z - a.z) / len;
  const yaw = yawFromDir(dx, dz);
  const count = Math.max(1, Math.round(len / piece));
  const pl = len / count;
  const out: PropDef[] = [];
  for (let i = 0; i < count; i++) {
    const t = (i + 0.5) * pl;
    out.push({
      kind,
      position: v3(a.x + dx * t, a.z + dz * t),
      size: { x: thickness, y: height, z: pl },
      rotationY: yaw,
      ...(color ? { color } : {}),
    });
  }
  return out;
}

/** Four perimeter walls around a rectangle [x0,x1]×[z0,z1]. */
export function perimeter(x0: number, x1: number, z0: number, z1: number, kind: PropKind, height: number, thickness: number, color?: string): PropDef[] {
  const t = thickness / 2;
  return [
    ...wallLine(v2(x0 - t, z0 - t), v2(x1 + t, z0 - t), kind, height, thickness, color),
    ...wallLine(v2(x1 + t, z0 - t), v2(x1 + t, z1 + t), kind, height, thickness, color),
    ...wallLine(v2(x1 + t, z1 + t), v2(x0 - t, z1 + t), kind, height, thickness, color),
    ...wallLine(v2(x0 - t, z1 + t), v2(x0 - t, z0 - t), kind, height, thickness, color),
  ];
}

export function parkedCar(x: number, z: number, yaw: number, color: string): PropDef {
  return { kind: 'parkedCar', position: v3(x, z), size: { ...CAR_SIZE }, rotationY: yaw, color };
}

/** Kinematic traffic car shuttling between points. */
export function trafficCar(points: Vec2[], speed: number, color: string, phase = 0, loop = false): MovingObstacleDef {
  return { path: points.map((p) => v3(p.x, p.z)), speed, size: { x: 2, y: 1.6, z: 4.6 }, color, loop, phase };
}

export const CAR_COLORS = ['#c0392b', '#2c3e50', '#ecf0f1', '#2980b9', '#7f8c8d', '#27ae60', '#f39c12', '#8e44ad', '#111111'];
