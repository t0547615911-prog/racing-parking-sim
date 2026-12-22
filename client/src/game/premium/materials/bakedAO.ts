/**
 * Baked per-vertex ambient occlusion for the cockpit.
 *
 * Real interiors get most of their realism from occlusion: footwells, the gap under the dash top,
 * around vents and buttons, behind the wheel. Screen-space AO is expensive and noisy; the cockpit
 * is rigid and attached to the camera, so we bake AO once at build time:
 *   1. voxelise the cockpit (≈2 cm voxels) by sampling every triangle,
 *   2. per vertex, march N cosine-weighted hemisphere rays through the voxel grid,
 *   3. store the visibility in a `bakedAO` vertex attribute.
 * The value is applied in the shader exactly where three.js applies `aoMap` (indirect diffuse,
 * indirect specular with specular occlusion, clearcoat and sheen), so direct sunlight and
 * shadows stay physically driven while ambient/reflections darken in crevices.
 */
import * as THREE from 'three';

export const AO_ATTRIBUTE = 'bakedAO';

const AO_CHUNK = /* glsl */ `
{
  float ambientOcclusion = vBakedAO;
  #ifdef USE_AOMAP
    ambientOcclusion *= ( texture2D( aoMap, vAoMapUv ).r - 1.0 ) * aoMapIntensity + 1.0;
  #endif
  reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( ambientOcclusion, material.diffuseContribution );
  #if defined( USE_CLEARCOAT )
    clearcoatSpecularIndirect *= computeSpecularOcclusion( saturate( dot( geometryClearcoatNormal, geometryViewDir ) ), ambientOcclusion, material.clearcoatRoughness );
  #endif
  #if defined( USE_SHEEN )
    sheenSpecularIndirect *= ambientOcclusion;
  #endif
  float aoDotNV = saturate( dot( geometryNormal, geometryViewDir ) );
  float aoSpecular = computeSpecularOcclusion( aoDotNV, ambientOcclusion, material.roughness );
  reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( aoSpecular, material.specularColorBlended );
}
`;

/** Patch a MeshStandard/MeshPhysical material to consume the `bakedAO` vertex attribute. */
const patched = new WeakSet<THREE.Material>();

export function enableBakedAO<T extends THREE.MeshStandardMaterial>(mat: T): T {
  if (patched.has(mat)) return mat;
  patched.add(mat);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, renderer) => {
    prev?.call(mat, shader, renderer);
    if (shader.vertexShader.includes('vBakedAO')) return;
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>\nattribute float ${AO_ATTRIBUTE};\nvarying float vBakedAO;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>\nvBakedAO = ${AO_ATTRIBUTE};`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vBakedAO;')
      .replace('#include <aomap_fragment>', AO_CHUNK);
  };
  const prevKey = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => `bakedAO|${prevKey ? prevKey() : ''}`;
  return mat;
}

/** Every geometry rendered with a patched material must carry the attribute (default 1 = unoccluded). */
export function ensureAOAttribute(geo: THREE.BufferGeometry): THREE.BufferAttribute {
  let a = geo.getAttribute(AO_ATTRIBUTE) as THREE.BufferAttribute | undefined;
  if (!a) {
    const n = geo.getAttribute('position').count;
    a = new THREE.BufferAttribute(new Float32Array(n).fill(1), 1);
    geo.setAttribute(AO_ATTRIBUTE, a);
  }
  return a;
}

export interface BakeOptions {
  /** Voxel size in metres. */
  voxel?: number;
  /** Rays per vertex. */
  rays?: number;
  /** Max occlusion distance in metres. */
  maxDistance?: number;
  /** 0..1, how dark full occlusion gets. */
  strength?: number;
  /** Lower clamp. */
  floor?: number;
}

/**
 * Bake AO into `targets` using `occluders` (both given as meshes under `root`).
 * Instanced meshes are skipped as targets but count as occluders (by bounding sphere only).
 */
export function bakeAO(root: THREE.Object3D, targets: THREE.Mesh[], occluders: THREE.Mesh[], o: BakeOptions = {}): number {
  const t0 = performance.now();
  const voxel = o.voxel ?? 0.02;
  const rays = o.rays ?? 24;
  const maxD = o.maxDistance ?? 0.32;
  const strength = o.strength ?? 0.9;
  const floor = o.floor ?? 0.18;

  root.updateMatrixWorld(true);
  const toRoot = new THREE.Matrix4().copy(root.matrixWorld).invert();
  const m = new THREE.Matrix4();
  const nm = new THREE.Matrix3();

  // ---- bounds
  const box = new THREE.Box3();
  const tmpBox = new THREE.Box3();
  for (const mesh of occluders) {
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    m.multiplyMatrices(toRoot, mesh.matrixWorld);
    tmpBox.copy(mesh.geometry.boundingBox!).applyMatrix4(m);
    box.union(tmpBox);
  }
  box.expandByScalar(maxD);
  const size = box.getSize(new THREE.Vector3());
  const nx = Math.max(1, Math.ceil(size.x / voxel));
  const ny = Math.max(1, Math.ceil(size.y / voxel));
  const nz = Math.max(1, Math.ceil(size.z / voxel));
  if (nx * ny * nz > 24_000_000) throw new Error('bakeAO: voxel grid too large');
  const grid = new Uint8Array(nx * ny * nz);
  const ox = box.min.x;
  const oy = box.min.y;
  const oz = box.min.z;
  const inv = 1 / voxel;
  const mark = (x: number, y: number, z: number) => {
    const i = Math.floor((x - ox) * inv);
    const j = Math.floor((y - oy) * inv);
    const k = Math.floor((z - oz) * inv);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return;
    grid[(k * ny + j) * nx + i] = 1;
  };

  // ---- voxelise occluders by sampling triangles
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  for (const mesh of occluders) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    if (!pos) continue;
    m.multiplyMatrices(toRoot, mesh.matrixWorld);
    const index = geo.getIndex();
    const triCount = index ? index.count / 3 : pos.count / 3;
    for (let t = 0; t < triCount; t++) {
      const ia = index ? index.getX(t * 3) : t * 3;
      const ib = index ? index.getX(t * 3 + 1) : t * 3 + 1;
      const ic = index ? index.getX(t * 3 + 2) : t * 3 + 2;
      A.fromBufferAttribute(pos, ia).applyMatrix4(m);
      B.fromBufferAttribute(pos, ib).applyMatrix4(m);
      C.fromBufferAttribute(pos, ic).applyMatrix4(m);
      const longest = Math.max(A.distanceTo(B), B.distanceTo(C), C.distanceTo(A));
      const n = Math.min(400, Math.max(1, Math.ceil(longest / (voxel * 0.5))));
      for (let i = 0; i <= n; i++) {
        for (let j = 0; j <= n - i; j++) {
          const a = i / n;
          const b = j / n;
          const c = 1 - a - b;
          mark(A.x * a + B.x * b + C.x * c, A.y * a + B.y * b + C.y * c, A.z * a + B.z * b + C.z * c);
        }
      }
    }
  }

  // ---- hemisphere directions (Fibonacci, cosine-weighted), in a local frame
  const dirs: Array<[number, number, number]> = [];
  for (let r = 0; r < rays; r++) {
    const u = (r + 0.5) / rays;
    const phi = r * 2.399963229728653;
    const sinT = Math.sqrt(u);
    const cosT = Math.sqrt(1 - u);
    dirs.push([Math.cos(phi) * sinT, Math.sin(phi) * sinT, cosT]);
  }

  const step = voxel * 0.7;
  const steps = Math.ceil(maxD / step);
  const startOff = voxel * 1.75;
  const P = new THREE.Vector3();
  const N = new THREE.Vector3();
  const T = new THREE.Vector3();
  const Bt = new THREE.Vector3();
  const D = new THREE.Vector3();
  const occupied = (x: number, y: number, z: number) => {
    const i = Math.floor((x - ox) * inv);
    const j = Math.floor((y - oy) * inv);
    const k = Math.floor((z - oz) * inv);
    if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) return false;
    return grid[(k * ny + j) * nx + i] === 1;
  };

  let verts = 0;
  for (const mesh of targets) {
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    const nrm = geo.getAttribute('normal') as THREE.BufferAttribute | undefined;
    if (!pos || !nrm) continue;
    const ao = ensureAOAttribute(geo);
    m.multiplyMatrices(toRoot, mesh.matrixWorld);
    nm.getNormalMatrix(m);
    for (let v = 0; v < pos.count; v++) {
      P.fromBufferAttribute(pos, v).applyMatrix4(m);
      N.fromBufferAttribute(nrm, v).applyMatrix3(nm).normalize();
      // frame
      if (Math.abs(N.y) < 0.9) T.set(0, 1, 0).cross(N).normalize();
      else T.set(1, 0, 0).cross(N).normalize();
      Bt.crossVectors(N, T);
      let vis = 0;
      for (const [dx, dy, dz] of dirs) {
        D.set(0, 0, 0).addScaledVector(T, dx).addScaledVector(Bt, dy).addScaledVector(N, dz);
        let x = P.x + N.x * startOff;
        let y = P.y + N.y * startOff;
        let z = P.z + N.z * startOff;
        let hit = 0;
        for (let s = 0; s < steps; s++) {
          x += D.x * step;
          y += D.y * step;
          z += D.z * step;
          if (occupied(x, y, z)) {
            // nearer hits occlude more (soft falloff)
            hit = 1 - (s / steps) * 0.55;
            break;
          }
        }
        vis += 1 - hit;
      }
      vis /= rays;
      const val = Math.max(floor, 1 - strength * (1 - vis));
      ao.setX(v, val);
    }
    ao.needsUpdate = true;
    verts += pos.count;
  }
  void verts;
  return performance.now() - t0;
}
