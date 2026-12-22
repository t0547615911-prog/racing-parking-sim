/**
 * Procedural, tileable texture synthesis (CPU, typed arrays → THREE.DataTexture).
 * Everything is generated at start-up: no downloads, no licensing questions, any resolution.
 */
import * as THREE from 'three';

export function hash2(x: number, y: number, seed: number): number {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const wrap = (i: number, n: number) => ((i % n) + n) % n;
const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);

/** Tileable value noise; x,y in lattice units, period in lattice cells. Returns [0,1]. */
export function vnoise(x: number, y: number, period: number, seed: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = fade(x - xi);
  const yf = fade(y - yi);
  const x0 = wrap(xi, period);
  const y0 = wrap(yi, period);
  const x1 = wrap(xi + 1, period);
  const y1 = wrap(yi + 1, period);
  const a = hash2(x0, y0, seed);
  const b = hash2(x1, y0, seed);
  const c = hash2(x0, y1, seed);
  const d = hash2(x1, y1, seed);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}

/** Tileable fBm. u,v ∈ [0,1). */
export function fbm(u: number, v: number, period: number, octaves: number, seed: number, gain = 0.5): number {
  let amp = 1;
  let sum = 0;
  let norm = 0;
  let p = period;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u * p, v * p, p, seed + o * 131);
    norm += amp;
    amp *= gain;
    p *= 2;
  }
  return sum / norm;
}

/** Tileable Worley noise. Returns F1, F2 (cell units) and the id of the closest feature. */
export function worley(u: number, v: number, cells: number, seed: number, out: { f1: number; f2: number; id: number }) {
  const x = u * cells;
  const y = v * cells;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx;
      const gy = cy + dy;
      const wx = wrap(gx, cells);
      const wy = wrap(gy, cells);
      const px = gx + hash2(wx, wy, seed);
      const py = gy + hash2(wx, wy, seed + 7);
      const ddx = px - x;
      const ddy = py - y;
      const d = Math.sqrt(ddx * ddx + ddy * ddy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash2(wx, wy, seed + 13);
      } else if (d < f2) f2 = d;
    }
  }
  out.f1 = f1;
  out.f2 = f2;
  out.id = id;
  return out;
}

export type Field = Float32Array;

export function field(size: number, fn: (u: number, v: number, x: number, y: number) => number): Field {
  const f = new Float32Array(size * size);
  const inv = 1 / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) f[y * size + x] = fn((x + 0.5) * inv, (y + 0.5) * inv, x, y);
  }
  return f;
}

/** Tangent-space normal map (OpenGL convention, as three.js expects) from a height field. */
export function normalFromHeight(h: Field, size: number, strength: number): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    const ym = wrap(y - 1, size) * size;
    const yp = wrap(y + 1, size) * size;
    const yr = y * size;
    for (let x = 0; x < size; x++) {
      const xm = wrap(x - 1, size);
      const xp = wrap(x + 1, size);
      const dx = (h[yr + xp] - h[yr + xm]) * strength;
      const dy = (h[yp + x] - h[ym + x]) * strength;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const k = (yr + x) * 4;
      out[k] = (-dx * inv * 0.5 + 0.5) * 255;
      out[k + 1] = (-dy * inv * 0.5 + 0.5) * 255;
      out[k + 2] = (inv * 0.5 + 0.5) * 255;
      out[k + 3] = 255;
    }
  }
  return out;
}

export function grey(f: Field, size: number, lo = 0, hi = 1): Uint8Array {
  const out = new Uint8Array(size * size * 4);
  for (let i = 0; i < size * size; i++) {
    const v = Math.max(0, Math.min(1, lo + (hi - lo) * f[i])) * 255;
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v;
    out[i * 4 + 3] = 255;
  }
  return out;
}

export interface TexOpts {
  /** Physical tile size in metres (UVs are in metres). */
  tile: number;
  srgb?: boolean;
  anisotropy?: number;
  /** Non-square tile: tileV in metres. */
  tileV?: number;
}

export function dataTex(data: Uint8Array, size: number, o: TexOpts): THREE.DataTexture {
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = o.anisotropy ?? 8;
  t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.repeat.set(1 / o.tile, 1 / (o.tileV ?? o.tile));
  t.needsUpdate = true;
  return t;
}

// ---------------------------------------------------------------------------------------------
// Material texture sets
// ---------------------------------------------------------------------------------------------

export interface PBRSet {
  map?: THREE.Texture;
  normalMap?: THREE.Texture;
  roughnessMap?: THREE.Texture;
  anisotropyMap?: THREE.Texture;
}

const W = { f1: 0, f2: 0, id: 0 };

/** Full-grain Nappa leather: irregular pebbled cells + soft macro undulation. */
export function leatherSet(size: number, seed = 11, tile = 0.12): PBRSet {
  // fine Nappa: ~1.4 mm irregular cells, very soft relief, plus gentle hide undulation
  const cells = 84;
  const h = field(size, (u, v) => {
    worley(u, v, cells, seed, W);
    const edge = Math.min(1, (W.f2 - W.f1) / 0.45);
    const pebble = Math.pow(edge, 0.7) * (0.9 + 0.1 * W.id);
    worley(u, v, 21, seed + 17, W);
    const wrinkle = Math.min(1, (W.f2 - W.f1) / 0.12);
    const macro = fbm(u, v, 5, 4, seed + 3);
    return pebble * 0.45 + wrinkle * 0.18 + macro * 0.5;
  });
  const alb = field(size, (u, v) => 0.9 + 0.1 * fbm(u, v, 5, 4, seed + 9));
  const rough = new Float32Array(size * size);
  for (let i = 0; i < rough.length; i++) rough[i] = 0.78 + 0.22 * (1 - Math.min(1, h[i] / 0.9));
  return {
    map: dataTex(grey(alb, size), size, { tile, srgb: true }),
    normalMap: dataTex(normalFromHeight(h, size, size / 300), size, { tile }),
    roughnessMap: dataTex(grey(rough, size), size, { tile }),
  };
}

/** Perforated leather (grip zones, seat centres): staggered 1.1 mm holes on ~3.2 mm pitch. */
export function perforatedSet(size: number, seed = 21, tile = 0.0448): PBRSet {
  const cols = 14;
  const holeR = 0.17; // in cell units
  const hole = (u: number, v: number) => {
    const x = u * cols;
    const y = v * cols;
    let best = 9;
    for (let r = -1; r <= 1; r++) {
      const row = Math.floor(y) + r;
      const off = (wrap(row, cols) % 2) * 0.5;
      const cx = Math.round(x - off) + off;
      const dx = x - cx;
      const dy = y - (row + 0.5);
      best = Math.min(best, Math.sqrt(dx * dx + dy * dy));
    }
    return best;
  };
  const h = field(size, (u, v) => {
    worley(u, v, 18, seed, W);
    const pebble = Math.sqrt(Math.min(1, (W.f2 - W.f1) / 0.32));
    const d = hole(u, v);
    const rim = d < holeR ? -1.2 : d < holeR * 1.6 ? -0.4 * (1 - (d - holeR) / (holeR * 0.6)) : 0;
    return pebble * 0.5 + rim + fbm(u, v, 4, 3, seed) * 0.2;
  });
  const alb = field(size, (u, v) => {
    const d = hole(u, v);
    return d < holeR ? 0.12 : d < holeR * 1.35 ? 0.6 : 0.92 + 0.08 * fbm(u, v, 3, 3, seed + 4);
  });
  const rough = field(size, (u, v) => (hole(u, v) < holeR * 1.3 ? 1 : 0.82));
  return {
    map: dataTex(grey(alb, size), size, { tile, srgb: true }),
    normalMap: dataTex(normalFromHeight(h, size, size / 120), size, { tile }),
    roughnessMap: dataTex(grey(rough, size), size, { tile }),
  };
}

/** Alcantara / microsuede: dense fine fibres, soft nap streaks. */
export function alcantaraSet(size: number, seed = 31, tile = 0.1): PBRSet {
  const h = field(size, (u, v) => {
    const fibres = fbm(u, v, 128, 2, seed) * 0.6 + fbm(u * 1, v, 64, 3, seed + 1) * 0.4;
    return fibres;
  });
  const alb = field(size, (u, v) => {
    const nap = fbm(u, v, 3, 4, seed + 2);
    const streak = vnoise(u * 2, v * 40, 40, seed + 3);
    return 0.86 + 0.1 * nap + 0.04 * streak;
  });
  const rough = field(size, (u, v) => 0.9 + 0.1 * fbm(u, v, 8, 2, seed + 5));
  return {
    map: dataTex(grey(alb, size), size, { tile, srgb: true }),
    normalMap: dataTex(normalFromHeight(h, size, size / 300), size, { tile }),
    roughnessMap: dataTex(grey(rough, size), size, { tile }),
  };
}

/**
 * 2x2 twill carbon fibre, 4x4 tows per tile. Each tow gets an anisotropy direction (warp/weft),
 * which produces the characteristic angle-dependent checker shimmer under a clear coat.
 */
export function carbonSet(size: number, seed = 41, tile = 0.0144): PBRSet {
  const N = 4;
  const h = new Float32Array(size * size);
  const alb = new Float32Array(size * size);
  const rgh = new Float32Array(size * size);
  const ani = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const gx = (x / size) * N;
      const gy = (y / size) * N;
      const i = Math.floor(gx);
      const j = Math.floor(gy);
      const fx = gx - i;
      const fy = gy - j;
      const warpOver = wrap(i + j, 4) < 2; // 2/2 twill diagonal
      // across-tow coordinate s, along-tow coordinate t
      const s = warpOver ? fx : fy;
      const t = warpOver ? fy : fx;
      const cyl = Math.sqrt(Math.max(0, 1 - (2 * s - 1) ** 2));
      // tow dips where it passes under its neighbour (ends of the float)
      const runStart = warpOver ? wrap(i + j, 4) === 0 : wrap(i + j, 4) === 2;
      const runEnd = warpOver ? wrap(i + j, 4) === 1 : wrap(i + j, 4) === 3;
      let dip = 1;
      if (runStart) dip *= 0.75 + 0.25 * Math.min(1, t / 0.35);
      if (runEnd) dip *= 0.75 + 0.25 * Math.min(1, (1 - t) / 0.35);
      const fib = hash2(Math.floor((warpOver ? x : y) * 1.0), 7, seed) * 0.08;
      const k = y * size + x;
      h[k] = cyl * dip * 0.9 + fib;
      const towTone = 0.9 + 0.1 * hash2(wrap(i, N), wrap(j, N), seed + 3);
      alb[k] = (0.86 + 0.14 * cyl) * towTone * (warpOver ? 1 : 0.93);
      rgh[k] = 0.55 + 0.35 * (1 - cyl);
      // anisotropy direction: warp along v (0,1), weft along u (1,0); strength from cylinder
      const dirX = warpOver ? 0 : 1;
      const dirY = warpOver ? 1 : 0;
      ani[k * 4] = (dirX * 0.5 + 0.5) * 255;
      ani[k * 4 + 1] = (dirY * 0.5 + 0.5) * 255;
      ani[k * 4 + 2] = (0.35 + 0.65 * cyl) * 255;
      ani[k * 4 + 3] = 255;
    }
  }
  return {
    map: dataTex(grey(alb, size), size, { tile, srgb: true }),
    normalMap: dataTex(normalFromHeight(h, size, size / 90), size, { tile }),
    roughnessMap: dataTex(grey(rgh, size), size, { tile }),
    anisotropyMap: dataTex(ani, size, { tile }),
  };
}

/** Brushed aluminium: long streaks along U. */
export function brushedSet(size: number, seed = 51, tile = 0.3): PBRSet {
  const lines = new Float32Array(size);
  for (let y = 0; y < size; y++) lines[y] = hash2(y, 3, seed);
  const h = field(size, (u, _v, _x, y) => {
    const a = lines[y];
    const b = lines[(y + 1) % size];
    const longVar = vnoise(u * 3, y * 0.37, size, seed + 1);
    return (a * 0.7 + b * 0.3) * 0.8 + longVar * 0.2;
  });
  const rough = field(size, (u, v, _x, y) => 0.7 + 0.2 * lines[y] + 0.1 * fbm(u, v, 4, 3, seed + 2));
  return {
    normalMap: dataTex(normalFromHeight(h, size, size / 900), size, { tile }),
    roughnessMap: dataTex(grey(rough, size), size, { tile }),
  };
}

/** Soft-touch moulded plastic / painted trim: fine stipple. */
export function softTouchSet(size: number, seed = 61, tile = 0.06): PBRSet {
  const h = field(size, (u, v) => fbm(u, v, 64, 3, seed) * 0.8 + fbm(u, v, 8, 2, seed + 1) * 0.2);
  const rough = field(size, (u, v) => 0.85 + 0.15 * fbm(u, v, 32, 2, seed + 2));
  return {
    normalMap: dataTex(normalFromHeight(h, size, size / 260), size, { tile }),
    roughnessMap: dataTex(grey(rough, size), size, { tile }),
  };
}

/** Perforated metal speaker grille (hexagonal hole pattern). */
export function grilleSet(size: number, tile = 0.024): PBRSet {
  const cols = 8;
  const d = (u: number, v: number) => {
    const x = u * cols;
    const y = v * cols * 1.0;
    let best = 9;
    for (let r = -1; r <= 1; r++) {
      const row = Math.floor(y) + r;
      const off = (wrap(row, cols) % 2) * 0.5;
      const cx = Math.round(x - off) + off;
      best = Math.min(best, Math.hypot(x - cx, y - (row + 0.5)));
    }
    return best;
  };
  const h = field(size, (u, v) => (d(u, v) < 0.3 ? -1 : 0));
  const alb = field(size, (u, v) => (d(u, v) < 0.3 ? 0.02 : 1));
  return {
    map: dataTex(grey(alb, size), size, { tile, srgb: true }),
    normalMap: dataTex(normalFromHeight(h, size, size / 160), size, { tile }),
  };
}

/** Metallic paint flake normals (very fine, random facet tilt per flake). */
export function flakeSet(size: number, seed = 71, tile = 0.05): PBRSet {
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      worley((x + 0.5) / size, (y + 0.5) / size, 180, seed, W);
      const a = W.id * Math.PI * 2;
      const tilt = 0.35 * hash2(Math.floor(W.id * 1e6), 1, seed);
      const nx = Math.cos(a) * tilt;
      const ny = Math.sin(a) * tilt;
      const nz = Math.sqrt(1 - nx * nx - ny * ny);
      const k = (y * size + x) * 4;
      out[k] = (nx * 0.5 + 0.5) * 255;
      out[k + 1] = (ny * 0.5 + 0.5) * 255;
      out[k + 2] = (nz * 0.5 + 0.5) * 255;
      out[k + 3] = 255;
    }
  }
  return { normalMap: dataTex(out, size, { tile }) };
}

/**
 * Diamond-quilted leather insert with contrast stitching baked into the colour map.
 * Colours are baked (material.color should stay white).
 */
export function quiltSet(size: number, leather: THREE.Color, stitch: THREE.Color, tile = 0.084, seed = 81): PBRSet {
  const diamonds = 2; // diamonds per tile
  const lineW = 0.035;
  const distToLine = (u: number, v: number) => {
    // two diagonal line families
    const a = (u + v) * diamonds;
    const b = (u - v) * diamonds;
    const da = Math.abs(a - Math.round(a));
    const db = Math.abs(b - Math.round(b));
    return { d: Math.min(da, db), along: da < db ? b : a };
  };
  const h = field(size, (u, v) => {
    const { d } = distToLine(u, v);
    const pillow = Math.sqrt(Math.min(1, d / 0.25));
    worley(u, v, 40, seed, W);
    const grain = Math.sqrt(Math.min(1, (W.f2 - W.f1) / 0.32));
    return pillow * 1.0 + grain * 0.06;
  });
  const data = new Uint8Array(size * size * 4);
  const L = leather.clone().convertLinearToSRGB();
  const S = stitch.clone().convertLinearToSRGB();
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const { d, along } = distToLine(u, v);
      const pillow = Math.min(1, d / 0.25);
      const shade = 0.78 + 0.22 * Math.sqrt(pillow);
      const dash = ((along * 26) % 1 + 1) % 1 < 0.62;
      const onStitch = d < lineW * 0.5 && dash && d > 0.004;
      const k = (y * size + x) * 4;
      const c = onStitch ? S : L;
      const s = onStitch ? 1 : shade * (0.95 + 0.05 * fbm(u, v, 4, 3, seed + 1));
      data[k] = Math.min(255, c.r * 255 * s);
      data[k + 1] = Math.min(255, c.g * 255 * s);
      data[k + 2] = Math.min(255, c.b * 255 * s);
      data[k + 3] = 255;
    }
  }
  return {
    map: dataTex(data, size, { tile, srgb: true }),
    normalMap: dataTex(normalFromHeight(h, size, size / 140), size, { tile }),
  };
}
