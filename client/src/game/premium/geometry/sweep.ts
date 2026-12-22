/**
 * Geometry primitives used to model the cockpit procedurally (no external model files).
 *
 *  - sweep():   extrude a (possibly varying) cross-section along a 3D curve (rims, arcs, trims, pillars)
 *  - surface(): smooth parametric surface (dash tops, cowls, door cards, hood)
 *  - smoothSeams(): average normals across duplicated seam vertices so UV seams don't show
 *
 * UV convention for the whole package: UV units are METRES (u along the primary direction,
 * v across), so every procedural texture has a physical scale and stays consistent across meshes.
 */
import * as THREE from 'three';

const _v = new THREE.Vector3();

export interface SweepOptions {
  /** Samples along the path. */
  segments: number;
  /** Samples around the cross-section. */
  radial: number;
  /** Path is a closed loop (e.g. steering-wheel rim). */
  closed?: boolean;
  /**
   * Cross-section point for profile parameter v∈[0,1) at path parameter u∈[0,1].
   * Returned in frame coordinates: x = "side" axis, y = "up" axis. Profile must be closed & CCW.
   */
  profile: (u: number, v: number, out: THREE.Vector2) => THREE.Vector2;
  /** Fixed reference "up" for the frames (recommended for planar curves). Otherwise parallel transport. */
  up?: THREE.Vector3;
  /** Per-sample reference "up" (e.g. "face the driver's eye"). Overrides `up`. */
  upAt?: (u: number, p: THREE.Vector3, t: THREE.Vector3) => THREE.Vector3;
  /** Close open ends with flat caps. */
  caps?: boolean;
  /** Optional per-vertex hook (e.g. to write a material-zone attribute). */
  onVertex?: (u: number, v: number, index: number) => void;
}

/** Sweep a closed cross-section along a curve. UV: u = metres along path, v = metres around section. */
export function sweep(path: THREE.Curve<THREE.Vector3>, o: SweepOptions): THREE.BufferGeometry {
  const segs = o.segments;
  const rad = o.radial;
  const closed = !!o.closed;
  const pts: THREE.Vector3[] = [];
  const tans: THREE.Vector3[] = [];
  const sides: THREE.Vector3[] = [];
  const ups: THREE.Vector3[] = [];

  if (o.up || o.upAt) {
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      const p = path.getPointAt(closed && i === segs ? 0 : u);
      const t = path.getTangentAt(closed && i === segs ? 0 : u).normalize();
      const ref = o.upAt ? o.upAt(u, p, t) : o.up!;
      const side = new THREE.Vector3().crossVectors(t, ref).normalize();
      const up = new THREE.Vector3().crossVectors(side, t).normalize();
      pts.push(p);
      tans.push(t);
      sides.push(side);
      ups.push(up);
    }
  } else {
    const fr = path.computeFrenetFrames(segs, closed);
    for (let i = 0; i <= segs; i++) {
      const u = i / segs;
      pts.push(path.getPointAt(closed && i === segs ? 0 : u));
      tans.push(fr.tangents[i].clone());
      // (side, up, T) left-handed like the fixed-up branch, so CCW profiles face outward.
      sides.push(fr.normals[i].clone());
      ups.push(fr.binormals[i].clone().negate());
    }
  }

  const nVert = (segs + 1) * (rad + 1);
  const pos = new Float32Array(nVert * 3);
  const uv = new Float32Array(nVert * 2);
  const p2 = new THREE.Vector2();
  const ring: THREE.Vector3[] = [];
  let along = 0;
  for (let i = 0; i <= segs; i++) {
    const u = i / segs;
    if (i > 0) along += pts[i].distanceTo(pts[i - 1]);
    let around = 0;
    let prev: THREE.Vector3 | null = null;
    for (let j = 0; j <= rad; j++) {
      const v = j / rad;
      o.profile(u, v === 1 ? 0 : v, p2);
      const P = _v.copy(pts[i]).addScaledVector(sides[i], p2.x).addScaledVector(ups[i], p2.y);
      const k = i * (rad + 1) + j;
      pos[k * 3] = P.x;
      pos[k * 3 + 1] = P.y;
      pos[k * 3 + 2] = P.z;
      if (prev) around += prev.distanceTo(P);
      prev = (ring[j] ??= new THREE.Vector3()).copy(P);
      uv[k * 2] = along;
      uv[k * 2 + 1] = around;
      o.onVertex?.(u, v, k);
    }
  }
  const idx: number[] = [];
  for (let i = 0; i < segs; i++) {
    for (let j = 0; j < rad; j++) {
      const a = i * (rad + 1) + j;
      const b = (i + 1) * (rad + 1) + j;
      const c = (i + 1) * (rad + 1) + j + 1;
      const d = i * (rad + 1) + j + 1;
      idx.push(a, b, d, b, c, d);
    }
  }
  let geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);

  // Auto-orient: normals must point away from the path.
  geo.computeVertexNormals();
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
  let score = 0;
  const mid = Math.floor(segs / 2) * (rad + 1);
  for (let j = 0; j < rad; j++) {
    const k = mid + j;
    _v.set(pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]).sub(pts[Math.floor(segs / 2)]);
    score += _v.x * nrm.getX(k) + _v.y * nrm.getY(k) + _v.z * nrm.getZ(k);
  }
  if (score < 0) flipWinding(geo);

  smoothSeams(geo);
  if (o.caps && !closed) geo = addCaps(geo, pts[0], pts[segs], rad, segs, tans[0], tans[segs]);
  return geo;
}

function addCaps(
  geo: THREE.BufferGeometry,
  p0: THREE.Vector3,
  p1: THREE.Vector3,
  rad: number,
  segs: number,
  t0: THREE.Vector3,
  t1: THREE.Vector3,
): THREE.BufferGeometry {
  const src = geo.getAttribute('position') as THREE.BufferAttribute;
  const pos: number[] = Array.from(src.array as Float32Array);
  const nrm: number[] = Array.from(geo.getAttribute('normal').array as Float32Array);
  const uv: number[] = Array.from(geo.getAttribute('uv').array as Float32Array);
  const idx: number[] = Array.from(geo.getIndex()!.array as ArrayLike<number>);
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const cap = (row: number, center: THREE.Vector3, dir: THREE.Vector3) => {
    const base = pos.length / 3;
    pos.push(center.x, center.y, center.z);
    nrm.push(dir.x, dir.y, dir.z);
    uv.push(0, 0);
    for (let j = 0; j <= rad; j++) {
      A.fromBufferAttribute(src, row * (rad + 1) + j);
      pos.push(A.x, A.y, A.z);
      nrm.push(dir.x, dir.y, dir.z);
      uv.push(A.x - center.x, A.y - center.y);
    }
    A.fromBufferAttribute(src, row * (rad + 1)).sub(center);
    B.fromBufferAttribute(src, row * (rad + 1) + 1).sub(center);
    const ccw = A.cross(B).dot(dir) >= 0;
    for (let j = 0; j < rad; j++) {
      if (ccw) idx.push(base, base + 1 + j, base + 2 + j);
      else idx.push(base, base + 2 + j, base + 1 + j);
    }
  };
  cap(0, p0, t0.clone().negate());
  cap(segs, p1, t1.clone());
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

export interface SurfaceOptions {
  nu: number;
  nv: number;
  /** Flip facing. */
  flip?: boolean;
  /** Auto-orient so normals face this point on average (e.g. the driver's eye). */
  facePoint?: THREE.Vector3;
  /** Normalised 0..1 UVs instead of metric UVs. */
  unitUV?: boolean;
  /** Also write a back face (for thin panels seen from both sides). */
  doubleSided?: boolean;
}

/** Smooth parametric surface P(u,v), u,v ∈ [0,1]. UV in metres (approximate arc length). */
export function surface(
  fn: (u: number, v: number, out: THREE.Vector3) => void,
  o: SurfaceOptions,
): THREE.BufferGeometry {
  const { nu, nv } = o;
  const P: THREE.Vector3[] = [];
  for (let j = 0; j <= nv; j++) {
    for (let i = 0; i <= nu; i++) {
      const p = new THREE.Vector3();
      fn(i / nu, j / nv, p);
      P.push(p);
    }
  }
  const pos = new Float32Array(P.length * 3);
  const uv = new Float32Array(P.length * 2);
  P.forEach((p, k) => p.toArray(pos, k * 3));
  // u-arc length per row, v-arc length per column
  for (let j = 0; j <= nv; j++) {
    let s = 0;
    for (let i = 0; i <= nu; i++) {
      const k = j * (nu + 1) + i;
      if (i > 0) s += P[k].distanceTo(P[k - 1]);
      uv[k * 2] = s;
    }
  }
  for (let i = 0; i <= nu; i++) {
    let s = 0;
    for (let j = 0; j <= nv; j++) {
      const k = j * (nu + 1) + i;
      if (j > 0) s += P[k].distanceTo(P[k - nu - 1]);
      uv[k * 2 + 1] = s;
    }
  }
  const idx: number[] = [];
  for (let j = 0; j < nv; j++) {
    for (let i = 0; i < nu; i++) {
      const a = j * (nu + 1) + i;
      const b = a + 1;
      const c = a + nu + 2;
      const d = a + nu + 1;
      if (o.flip) idx.push(a, d, b, b, d, c);
      else idx.push(a, b, d, b, c, d);
    }
  }
  if (o.unitUV) {
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const k = j * (nu + 1) + i;
        uv[k * 2] = i / nu;
        uv[k * 2 + 1] = j / nv;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  if (o.facePoint) {
    const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
    let score = 0;
    const d = new THREE.Vector3();
    for (let k = 0; k < P.length; k += 7) {
      d.subVectors(o.facePoint, P[k]).normalize();
      score += d.x * nrm.getX(k) + d.y * nrm.getY(k) + d.z * nrm.getZ(k);
    }
    if (score < 0) flipWinding(geo);
  }
  if (o.doubleSided) return withBackFace(geo, 0.0);
  return geo;
}

/** Duplicate the surface with reversed winding (optionally offset along -normal for thickness). */
export function withBackFace(geo: THREE.BufferGeometry, thickness: number): THREE.BufferGeometry {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  const index = geo.getIndex()!;
  const n = pos.count;
  const P = new Float32Array(n * 6);
  const N = new Float32Array(n * 6);
  const U = new Float32Array(n * 4);
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < 3; c++) {
      P[i * 3 + c] = pos.array[i * 3 + c];
      N[i * 3 + c] = nrm.array[i * 3 + c];
      P[(n + i) * 3 + c] = pos.array[i * 3 + c] - nrm.array[i * 3 + c] * thickness;
      N[(n + i) * 3 + c] = -nrm.array[i * 3 + c];
    }
    U[i * 2] = U[(n + i) * 2] = uv.array[i * 2];
    U[i * 2 + 1] = U[(n + i) * 2 + 1] = uv.array[i * 2 + 1];
  }
  const idx: number[] = Array.from(index.array as ArrayLike<number>);
  const m = idx.length;
  for (let t = 0; t < m; t += 3) idx.push(n + idx[t], n + idx[t + 2], n + idx[t + 1]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(P, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(N, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(U, 2));
  g.setIndex(idx);
  return g;
}

export function flipWinding(geo: THREE.BufferGeometry): void {
  const index = geo.getIndex();
  if (!index) return;
  const a = index.array as Uint16Array | Uint32Array;
  for (let i = 0; i < a.length; i += 3) {
    const t = a[i + 1];
    a[i + 1] = a[i + 2];
    a[i + 2] = t;
  }
  index.needsUpdate = true;
  geo.computeVertexNormals();
}

/** Average normals of vertices that share a position (UV seams, closed loops). */
export function smoothSeams(geo: THREE.BufferGeometry, eps = 1e-5): void {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const nrm = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
  if (!nrm) return;
  const map = new Map<string, number[]>();
  const q = 1 / eps;
  for (let i = 0; i < pos.count; i++) {
    const key = `${Math.round(pos.getX(i) * q)},${Math.round(pos.getY(i) * q)},${Math.round(pos.getZ(i) * q)}`;
    const l = map.get(key);
    if (l) l.push(i);
    else map.set(key, [i]);
  }
  const n = new THREE.Vector3();
  const m = new THREE.Vector3();
  for (const list of map.values()) {
    if (list.length < 2) continue;
    n.set(0, 0, 0);
    const first = m.fromBufferAttribute(nrm, list[0]).clone();
    for (const i of list) {
      m.fromBufferAttribute(nrm, i);
      // only merge roughly co-directional normals (don't smooth hard edges / caps)
      if (m.dot(first) > 0.2) n.add(m);
    }
    if (n.lengthSq() < 1e-12) continue;
    n.normalize();
    for (const i of list) {
      m.fromBufferAttribute(nrm, i);
      if (m.dot(first) > 0.2) nrm.setXYZ(i, n.x, n.y, n.z);
    }
  }
  nrm.needsUpdate = true;
}

/** Closed rounded-rectangle profile (for sweep). w,h = full size, r = corner radius. */
export function roundedRectProfile(w: number, h: number, r: number) {
  const hw = w / 2;
  const hh = h / 2;
  const rr = Math.min(r, hw, hh);
  const straightW = 2 * (hw - rr);
  const straightH = 2 * (hh - rr);
  const arc = (Math.PI / 2) * rr;
  const per = 2 * straightW + 2 * straightH + 4 * arc;
  return (_u: number, v: number, out: THREE.Vector2): THREE.Vector2 => {
    let s = v * per;
    // start at right-middle, go CCW
    const segsList: Array<[number, (t: number) => void]> = [
      [straightH / 2, (t) => out.set(hw, t)],
      [arc, (t) => {
        const a = t / rr;
        out.set(hw - rr + Math.cos(a) * rr, hh - rr + Math.sin(a) * rr);
      }],
      [straightW, (t) => out.set(hw - rr - t, hh)],
      [arc, (t) => {
        const a = Math.PI / 2 + t / rr;
        out.set(-hw + rr + Math.cos(a) * rr, hh - rr + Math.sin(a) * rr);
      }],
      [straightH, (t) => out.set(-hw, hh - rr - t)],
      [arc, (t) => {
        const a = Math.PI + t / rr;
        out.set(-hw + rr + Math.cos(a) * rr, -hh + rr + Math.sin(a) * rr);
      }],
      [straightW, (t) => out.set(-hw + rr + t, -hh)],
      [arc, (t) => {
        const a = Math.PI * 1.5 + t / rr;
        out.set(hw - rr + Math.cos(a) * rr, -hh + rr + Math.sin(a) * rr);
      }],
      [straightH / 2, (t) => out.set(hw, -hh + rr + t)],
    ];
    for (const [len, f] of segsList) {
      if (s <= len || len === segsList[segsList.length - 1][0]) {
        f(Math.min(s, len));
        return out;
      }
      s -= len;
    }
    return out.set(hw, 0);
  };
}

/** Elliptical profile with semi-axes a (side) and b (up). */
export function ellipseProfile(a: number, b: number) {
  return (_u: number, v: number, out: THREE.Vector2) => out.set(Math.cos(v * Math.PI * 2) * a, Math.sin(v * Math.PI * 2) * b);
}

/** Catmull-Rom curve helper from plain number triples. */
export function curve(points: Array<[number, number, number]>, closed = false, tension = 0.5): THREE.CatmullRomCurve3 {
  return new THREE.CatmullRomCurve3(
    points.map(([x, y, z]) => new THREE.Vector3(x, y, z)),
    closed,
    'catmullrom',
    tension,
  );
}

/** Polynomial smooth-min (k = blend radius). */
export function smin(a: number, b: number, k: number): number {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - (h * h * k) / 4;
}
export function smax(a: number, b: number, k: number): number {
  return -smin(-a, -b, k);
}
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const smoothstep = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
