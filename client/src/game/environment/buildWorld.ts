/**
 * Procedural world builder (Agent 3). See contracts.ts for the API.
 * Everything visual lives under one root Group; all Rapier bodies are tracked and removed in dispose().
 */
import * as THREE from 'three';
import type RAPIER from '@dimforge/rapier3d-compat';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { EnvironmentTheme, LevelDefinition, PropDef, PropKind, Vec3 } from '../types';
import type { BuiltWorld, WorldBuildContext } from '../contracts';
import {
  asphaltTexture,
  bannerTexture,
  concreteTexture,
  crateTexture,
  facadeTextures,
  glowSpriteTexture,
  gradientTexture,
  groundTexture,
  rng,
  type GroundKind,
} from './textures';

// ---------------------------------------------------------------------------
// Themes
// ---------------------------------------------------------------------------
type Backdrop = 'city' | 'mountains' | 'hills' | 'industrial' | 'suburb' | 'none';
interface Theme {
  sky: 'day' | 'night' | 'indoor';
  elev: number; // sun elevation (deg)
  azim: number; // sun azimuth (deg)
  sunColor: string;
  sunI: number;
  hemiSky: string;
  hemiGround: string;
  hemiI: number;
  fog: string;
  fogNear: number;
  fogFar: number;
  ground: GroundKind;
  palette: string[];
  lit: boolean;
  envI: number;
  rayleigh: number;
  mie: number;
  clouds: number;
  backdrop: Backdrop;
  pine: boolean;
  lampLights: number;
}

const CITY = ['#c9c2b6', '#a7b4c2', '#d6c7a8', '#8f9aa6', '#b9a08a', '#e0ddd5', '#7d8794'];
const THEMES: Record<EnvironmentTheme, Theme> = {
  'city-day': { sky: 'day', elev: 48, azim: 150, sunColor: '#fff4e0', sunI: 3.0, hemiSky: '#bcd7ff', hemiGround: '#6b6458', hemiI: 1.0, fog: '#b8cde0', fogNear: 120, fogFar: 650, ground: 'pavement', palette: CITY, lit: false, envI: 0.6, rayleigh: 1.2, mie: 0.004, clouds: 0.35, backdrop: 'city', pine: false, lampLights: 0 },
  'downtown-dusk': { sky: 'day', elev: 3.5, azim: 250, sunColor: '#ffb070', sunI: 2.2, hemiSky: '#8a7fb8', hemiGround: '#3d3036', hemiI: 0.7, fog: '#d79a7c', fogNear: 90, fogFar: 520, ground: 'pavement', palette: CITY, lit: true, envI: 0.45, rayleigh: 3.0, mie: 0.012, clouds: 0.45, backdrop: 'city', pine: false, lampLights: 3 },
  'mountain-pass': { sky: 'day', elev: 32, azim: 120, sunColor: '#fff1dc', sunI: 3.0, hemiSky: '#cfe3ff', hemiGround: '#4f5a3a', hemiI: 1.0, fog: '#c4d6e6', fogNear: 150, fogFar: 900, ground: 'grass', palette: ['#b7a990', '#9d8f7a'], lit: false, envI: 0.6, rayleigh: 1.0, mie: 0.003, clouds: 0.3, backdrop: 'mountains', pine: true, lampLights: 0 },
  'industrial-traffic': { sky: 'day', elev: 24, azim: 200, sunColor: '#ffe6c4', sunI: 2.6, hemiSky: '#c9cfd4', hemiGround: '#5a5248', hemiI: 0.95, fog: '#b9b4a8', fogNear: 80, fogFar: 520, ground: 'dirt', palette: ['#8b8f93', '#a3896c', '#6f7a72', '#9aa1a8', '#7a6656'], lit: false, envI: 0.5, rayleigh: 1.8, mie: 0.02, clouds: 0.55, backdrop: 'industrial', pine: false, lampLights: 0 },
  'night-championship': { sky: 'night', elev: 40, azim: 60, sunColor: '#9fb6ff', sunI: 0.45, hemiSky: '#1d2a4a', hemiGround: '#0b0b10', hemiI: 0.5, fog: '#0b1020', fogNear: 60, fogFar: 420, ground: 'pavement', palette: CITY, lit: true, envI: 0.25, rayleigh: 1, mie: 0.005, clouds: 0, backdrop: 'city', pine: false, lampLights: 4 },
  'suburb-lot': { sky: 'day', elev: 40, azim: 110, sunColor: '#fff3df', sunI: 2.9, hemiSky: '#c2dcff', hemiGround: '#5d6847', hemiI: 1.0, fog: '#c3d6e6', fogNear: 120, fogFar: 700, ground: 'grass', palette: ['#e8dcc8', '#c99f86', '#d7d0bf', '#a8b5a0', '#f0e6d6'], lit: false, envI: 0.6, rayleigh: 1.1, mie: 0.004, clouds: 0.4, backdrop: 'suburb', pine: false, lampLights: 0 },
  'city-street': { sky: 'day', elev: 58, azim: 170, sunColor: '#fff6e8', sunI: 2.8, hemiSky: '#c8dcf2', hemiGround: '#666055', hemiI: 1.05, fog: '#bfcfdd', fogNear: 100, fogFar: 600, ground: 'pavement', palette: CITY, lit: false, envI: 0.6, rayleigh: 1.4, mie: 0.006, clouds: 0.5, backdrop: 'city', pine: false, lampLights: 0 },
  'underground-garage': { sky: 'indoor', elev: 0, azim: 0, sunColor: '#ffffff', sunI: 0, hemiSky: '#c8d0dc', hemiGround: '#2a2a2a', hemiI: 0.45, fog: '#16181c', fogNear: 12, fogFar: 75, ground: 'garage', palette: ['#9a9a96'], lit: false, envI: 0.35, rayleigh: 1, mie: 0.005, clouds: 0, backdrop: 'none', pine: false, lampLights: 0 },
  'precision-course': { sky: 'day', elev: 44, azim: 135, sunColor: '#fff4e2', sunI: 3.0, hemiSky: '#c0dbff', hemiGround: '#55623f', hemiI: 1.0, fog: '#c8dbea', fogNear: 140, fogFar: 800, ground: 'grass', palette: ['#d9d4c8', '#b0b8c0'], lit: false, envI: 0.6, rayleigh: 1.0, mie: 0.003, clouds: 0.25, backdrop: 'hills', pine: false, lampLights: 0 },
  'rooftop-ultimate': { sky: 'day', elev: 8, azim: 230, sunColor: '#ffc68a', sunI: 2.5, hemiSky: '#9fb0d8', hemiGround: '#40393a', hemiI: 0.8, fog: '#d8a88a', fogNear: 150, fogFar: 700, ground: 'roof', palette: CITY, lit: true, envI: 0.5, rayleigh: 2.2, mie: 0.008, clouds: 0.35, backdrop: 'city', pine: false, lampLights: 2 },
};

const DEFAULT_SIZE: Record<PropKind, Vec3> = {
  building: { x: 12, y: 20, z: 12 },
  wall: { x: 10, y: 3, z: 0.4 },
  barrier: { x: 4, y: 0.9, z: 0.6 },
  pillar: { x: 0.8, y: 3.2, z: 0.8 },
  cone: { x: 0.4, y: 0.7, z: 0.4 },
  parkedCar: { x: 1.9, y: 1.5, z: 4.4 },
  tree: { x: 4, y: 7, z: 4 },
  lamp: { x: 0.25, y: 6, z: 0.25 },
  curb: { x: 4, y: 0.15, z: 0.3 },
  box: { x: 1.2, y: 1.2, z: 1.2 },
  ceiling: { x: 40, y: 0.4, z: 40 },
};

type Body = RAPIER.RigidBody;

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function yawQuat(yaw: number) {
  return { x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) };
}

function prep(g: THREE.BufferGeometry, color: THREE.Color | string, matrix?: THREE.Matrix4): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  for (const k of Object.keys(ng.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') ng.deleteAttribute(k);
  if (!ng.attributes.uv) ng.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(ng.attributes.position.count * 2), 2));
  if (matrix) ng.applyMatrix4(matrix);
  const c = color instanceof THREE.Color ? color : new THREE.Color(color);
  const n = ng.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = c.r;
    arr[i * 3 + 1] = c.g;
    arr[i * 3 + 2] = c.b;
  }
  ng.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  ng.clearGroups();
  return ng;
}

/** Tri-planar style world UVs (after transform). */
function worldUV(g: THREE.BufferGeometry, scale: number) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const nx = Math.abs(n.getX(i));
    const ny = Math.abs(n.getY(i));
    if (ny > 0.5) uv.setXY(i, p.getX(i) / scale, p.getZ(i) / scale);
    else if (nx > 0.5) uv.setXY(i, p.getZ(i) / scale, p.getY(i) / scale);
    else uv.setXY(i, p.getX(i) / scale, p.getY(i) / scale);
  }
  uv.needsUpdate = true;
}

function merge(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (!list.length) return null;
  const g = mergeGeometries(list, false);
  for (const x of list) x.dispose();
  if (g) g.computeBoundingSphere();
  return g;
}

function propMatrix(x: number, y: number, z: number, yaw: number, sx = 1, sy = 1, sz = 1) {
  return _m.compose(_p.set(x, y, z), _q.setFromAxisAngle(UP, yaw), _s.set(sx, sy, sz)).clone();
}

/** Unit car (1.9 x 1.5 x 4.4, origin at ground centre, forward -Z): paint / glass / dark / lights. */
function carParts() {
  const extrude = (pts: [number, number][], depth: number, bevel: number) => {
    const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(shape, {
      depth: depth - bevel * 2,
      bevelEnabled: bevel > 0,
      bevelThickness: bevel,
      bevelSize: bevel,
      bevelSegments: 2,
      curveSegments: 4,
    });
    g.translate(0, 0, -(depth - bevel * 2) / 2);
    g.rotateY(-Math.PI / 2);
    return g;
  };
  const body = extrude(
    [[-2.18, 0.3], [-2.2, 0.6], [-2.05, 0.8], [-1.05, 0.93], [1.6, 0.97], [2.16, 0.9], [2.2, 0.6], [2.12, 0.3]],
    1.84, 0.05,
  );
  const roof = new THREE.BoxGeometry(1.42, 0.05, 1.08).translate(0, 1.415, 0.25);
  const paint = merge([prep(body, '#ffffff'), prep(roof, '#ffffff')])!;
  const cabin = extrude([[-1.0, 0.92], [-0.3, 1.4], [0.8, 1.42], [1.5, 0.96]], 1.52, 0);
  const glass = merge([prep(cabin, '#ffffff')])!;
  const dark: THREE.BufferGeometry[] = [prep(new THREE.BoxGeometry(1.7, 0.22, 3.7).translate(0, 0.33, 0), '#111111')];
  for (const sx of [-0.8, 0.8]) for (const sz of [-1.36, 1.38]) {
    dark.push(prep(new THREE.CylinderGeometry(0.34, 0.34, 0.26, 14).rotateZ(Math.PI / 2).translate(sx, 0.34, sz), '#151515'));
    dark.push(prep(new THREE.CylinderGeometry(0.2, 0.2, 0.27, 10).rotateZ(Math.PI / 2).translate(sx, 0.34, sz), '#8a8d92'));
  }
  const lights: THREE.BufferGeometry[] = [];
  for (const sx of [-0.62, 0.62]) {
    lights.push(prep(new THREE.BoxGeometry(0.42, 0.12, 0.08).translate(sx, 0.74, -2.17), '#fff6d8'));
    lights.push(prep(new THREE.BoxGeometry(0.42, 0.12, 0.08).translate(sx, 0.78, 2.17), '#d01818'));
  }
  return { paint, glass, dark: merge(dark)!, lights: merge(lights)! };
}

// ---------------------------------------------------------------------------
// Env map cache (per renderer; never disposed per level)
// ---------------------------------------------------------------------------
const envCache = new WeakMap<THREE.WebGLRenderer, THREE.Texture>();
function roomEnv(renderer: THREE.WebGLRenderer): THREE.Texture | null {
  let t = envCache.get(renderer);
  if (t) return t;
  try {
    const pm = new THREE.PMREMGenerator(renderer);
    const room = new RoomEnvironment();
    t = pm.fromScene(room, 0.04).texture;
    room.dispose();
    pm.dispose();
    envCache.set(renderer, t);
    return t;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Night sky dome + stars (direction-only, pinned to far plane)
// ---------------------------------------------------------------------------
const FAR_PIN = `
#ifdef USE_REVERSED_DEPTH_BUFFER
  gl_Position.z = 0.0;
#else
  gl_Position.z = gl_Position.w;
#endif
`; // trailing newline: the shaders inline this mid-line, so `}` must not follow #endif

function nightSky(seed: number): THREE.Group {
  const g = new THREE.Group();
  const dome = new THREE.Mesh(
    new THREE.SphereGeometry(10, 32, 16),
    new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      uniforms: { top: { value: new THREE.Color('#02040c') }, horizon: { value: new THREE.Color('#1b2340') }, glow: { value: new THREE.Color('#4a3a52') } },
      vertexShader: `varying vec3 vDir; void main(){ vDir = position; vec4 v = viewMatrix * vec4(position, 0.0); gl_Position = projectionMatrix * vec4(v.xyz, 1.0); ${FAR_PIN} }`,
      fragmentShader: `uniform vec3 top; uniform vec3 horizon; uniform vec3 glow; varying vec3 vDir;
        void main(){ float h = normalize(vDir).y; vec3 c = mix(horizon, top, smoothstep(0.0, 0.45, h)); c = mix(c, glow, exp(-abs(h) * 14.0) * 0.6); if (h < 0.0) c = mix(horizon, vec3(0.02), smoothstep(0.0, -0.2, h)); gl_FragColor = vec4(c, 1.0); }`,
    }),
  );
  dome.frustumCulled = false;
  dome.renderOrder = -10;
  g.add(dome);
  const r = rng(seed);
  const n = 1400;
  const pos = new Float32Array(n * 3);
  const size = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const u = r() * Math.PI * 2;
    const y = 0.05 + r() * 0.95;
    const rr = Math.sqrt(1 - y * y);
    pos[i * 3] = Math.cos(u) * rr * 10;
    pos[i * 3 + 1] = y * 10;
    pos[i * 3 + 2] = Math.sin(u) * rr * 10;
    size[i] = 1 + r() * r() * 3;
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sg.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const stars = new THREE.Points(
    sg,
    new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { time: { value: 0 } },
      vertexShader: `attribute float size; uniform float time; varying float vA; void main(){ vec4 v = viewMatrix * vec4(position, 0.0); gl_Position = projectionMatrix * vec4(v.xyz, 1.0); ${FAR_PIN}
        gl_PointSize = size; vA = 0.6 + 0.4 * sin(time * 2.0 + position.x * 13.0 + position.z * 7.0); }`,
      fragmentShader: `varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.85, 0.9, 1.0), smoothstep(0.5, 0.0, d) * vA); }`,
    }),
  );
  stars.frustumCulled = false;
  stars.renderOrder = -9;
  g.add(stars);
  return g;
}

// ---------------------------------------------------------------------------
// buildWorld
// ---------------------------------------------------------------------------
export function buildWorld(level: LevelDefinition, ctx: WorldBuildContext): BuiltWorld {
  const { scene, renderer, world, rapier, quality } = ctx;
  const theme = THEMES[level.theme] ?? THEMES['city-day'];
  const indoor = !!level.indoor || theme.sky === 'indoor';
  const rand = rng(level.id * 9973 + 17);
  const root = new THREE.Group();
  root.name = `world-${level.slug}`;
  scene.add(root);
  const bodies: Body[] = [];
  const ownedTextures: THREE.Texture[] = [];
  const updaters: ((dt: number, t: number) => void)[] = [];
  const shadows = quality !== 'low';
  const aniso = Math.min(quality === 'high' ? 8 : quality === 'medium' ? 4 : 1, renderer.capabilities.getMaxAnisotropy?.() ?? 1);

  const prev = {
    fog: scene.fog,
    background: scene.background,
    environment: scene.environment,
    envI: (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity,
    toneMapping: renderer.toneMapping,
  };

  // Static body to which all fixed colliders attach
  const fixed = world.createRigidBody(rapier.RigidBodyDesc.fixed());
  bodies.push(fixed);
  const staticBox = (x: number, y: number, z: number, hx: number, hy: number, hz: number, yaw = 0, friction = 0.8) => {
    world.createCollider(
      rapier.ColliderDesc.cuboid(Math.max(0.01, hx), Math.max(0.01, hy), Math.max(0.01, hz))
        .setTranslation(x, y, z)
        .setRotation(yawQuat(yaw))
        .setFriction(friction),
      fixed,
    );
  };

  // ---------------------------------------------------------------- renderer / env
  if (shadows) {
    renderer.shadowMap.enabled = true;
    if (renderer.shadowMap.type === THREE.BasicShadowMap) renderer.shadowMap.type = THREE.PCFShadowMap;
  }
  if (renderer.toneMapping === THREE.NoToneMapping) renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const env = roomEnv(renderer);
  if (env) {
    scene.environment = env;
    (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = theme.envI;
  }
  scene.fog = new THREE.Fog(theme.fog, theme.fogNear, theme.fogFar);
  scene.background = new THREE.Color(theme.fog);

  // ---------------------------------------------------------------- lights & sky
  const hemi = new THREE.HemisphereLight(theme.hemiSky, theme.hemiGround, theme.hemiI);
  root.add(hemi);
  let sun: THREE.DirectionalLight | null = null;
  let sky: Sky | null = null;
  const sunDir = new THREE.Vector3().setFromSphericalCoords(1, THREE.MathUtils.degToRad(90 - theme.elev), THREE.MathUtils.degToRad(theme.azim));
  if (!indoor) {
    sun = new THREE.DirectionalLight(theme.sunColor, theme.sunI);
    sun.position.copy(sunDir).multiplyScalar(120);
    sun.target.position.set(0, 0, 0);
    if (shadows) {
      sun.castShadow = true;
      const ms = quality === 'high' ? 2048 : 1024;
      sun.shadow.mapSize.set(ms, ms);
      const cam = sun.shadow.camera;
      cam.left = -60;
      cam.right = 60;
      cam.top = 60;
      cam.bottom = -60;
      cam.near = 1;
      cam.far = 320;
      sun.shadow.bias = -0.0004;
      sun.shadow.normalBias = 0.03;
    }
    root.add(sun);
    root.add(sun.target);
    if (theme.sky === 'day') {
      sky = new Sky();
      sky.scale.setScalar(10000);
      sky.frustumCulled = false;
      const u = sky.material.uniforms;
      u.rayleigh.value = theme.rayleigh;
      u.mieCoefficient.value = theme.mie;
      u.mieDirectionalG.value = 0.8;
      u.sunPosition.value.copy(sunDir);
      if (u.cloudCoverage) u.cloudCoverage.value = theme.clouds;
      root.add(sky);
      updaters.push((_dt, t) => {
        if (u.time) u.time.value = t;
      });
    } else {
      const ns = nightSky(level.id);
      root.add(ns);
      const starMat = (ns.children[1] as THREE.Points).material as THREE.ShaderMaterial;
      updaters.push((_dt, t) => {
        starMat.uniforms.time.value = t;
      });
    }
  }

  // ---------------------------------------------------------------- ground
  const half = level.groundSize / 2;
  const rooftop = level.theme === 'rooftop-ultimate';
  const margin = indoor || rooftop ? 0 : 700;
  {
    const size = level.groundSize + margin * 2;
    const tex = groundTexture(theme.ground);
    tex.anisotropy = aniso;
    const tile = theme.ground === 'grass' || theme.ground === 'dirt' ? 10 : theme.ground === 'pavement' ? 6 : 8;
    const geo = new THREE.PlaneGeometry(size, size).rotateX(-Math.PI / 2);
    const uv = geo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, (uv.getX(i) * size) / tile, (uv.getY(i) * size) / tile);
    const mat = new THREE.MeshStandardMaterial({
      map: tex,
      color: theme.ground === 'pavement' ? '#b0aca4' : '#ffffff',
      roughness: indoor ? 0.55 : 0.95,
      metalness: 0,
      envMapIntensity: indoor ? 1.2 : 0.4,
    });
    const ground = new THREE.Mesh(geo, mat);
    ground.receiveShadow = true;
    ground.name = 'ground';
    root.add(ground);
    const colHalf = half + (margin > 0 ? 150 : 0);
    world.createCollider(
      rapier.ColliderDesc.cuboid(colHalf, 0.5, colHalf).setTranslation(0, -0.5, 0).setFriction(1.0).setRestitution(0),
      fixed,
    );
    if (rooftop) {
      // building body under the roof + street far below (with a safety collider)
      const bodyMesh = new THREE.Mesh(
        new THREE.BoxGeometry(level.groundSize, 50, level.groundSize).translate(0, -25.02, 0),
        new THREE.MeshStandardMaterial({ color: '#77736d', roughness: 0.9 }),
      );
      root.add(bodyMesh);
      const street = new THREE.Mesh(
        new THREE.PlaneGeometry(3000, 3000).rotateX(-Math.PI / 2).translate(0, -50, 0),
        new THREE.MeshStandardMaterial({ color: '#3b3c3e', roughness: 1 }),
      );
      root.add(street);
      world.createCollider(rapier.ColliderDesc.cuboid(1500, 0.5, 1500).setTranslation(0, -50.5, 0).setFriction(1), fixed);
    }
  }

  // ---------------------------------------------------------------- roads
  {
    const surfaces: Record<'asphalt' | 'concrete', number[]> = { asphalt: [], concrete: [] };
    const marks: number[] = [];
    const markCol: number[] = [];
    const tri = (arr: number[], a: number[], b: number[], c: number[]) => {
      const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
      const ny = uz * vx - ux * vz;
      if (ny >= 0) arr.push(...a, ...b, ...c);
      else arr.push(...a, ...c, ...b);
    };
    const quad = (arr: number[], cx: number, cz: number, dx: number, dz: number, hl: number, hw: number, y: number) => {
      const nx = -dz, nz = dx;
      const p = (s: number, t: number) => [cx + dx * s + nx * t, y, cz + dz * s + nz * t];
      const a = p(-hl, -hw), b = p(hl, -hw), c = p(hl, hw), d = p(-hl, hw);
      tri(arr, a, b, c);
      tri(arr, a, c, d);
    };
    level.roads.forEach((r, i) => {
      const dx0 = r.to.x - r.from.x, dz0 = r.to.z - r.from.z;
      const len = Math.hypot(dx0, dz0);
      if (len < 0.01) return;
      const dx = dx0 / len, dz = dz0 / len;
      const y = 0.012 + (i % 5) * 0.004;
      const surf = r.surface === 'concrete' ? 'concrete' : 'asphalt';
      const arr = surfaces[surf];
      const cx = (r.from.x + r.to.x) / 2, cz = (r.from.z + r.to.z) / 2;
      quad(arr, cx, cz, dx, dz, len / 2, r.width / 2, y);
      // joint caps (fill corners of polylines)
      for (const e of [r.from, r.to]) {
        const segs = 14;
        for (let k = 0; k < segs; k++) {
          const a0 = (k / segs) * Math.PI * 2, a1 = ((k + 1) / segs) * Math.PI * 2;
          const rr = r.width / 2;
          tri(arr, [e.x, y - 0.001, e.z], [e.x + Math.cos(a0) * rr, y - 0.001, e.z + Math.sin(a0) * rr], [e.x + Math.cos(a1) * rr, y - 0.001, e.z + Math.sin(a1) * rr]);
        }
      }
      const my = 0.036;
      const before = marks.length;
      if (r.width >= 5) {
        const off = r.width / 2 - 0.35;
        quad(marks, cx + -dz * off, cz + dx * off, dx, dz, len / 2, 0.075, my);
        quad(marks, cx - -dz * off, cz - dx * off, dx, dz, len / 2, 0.075, my);
      }
      if (r.centerLine ?? surf === 'asphalt') {
        for (let s = 1.5; s + 3 <= len; s += 6) {
          const c = s + 1.5;
          quad(marks, r.from.x + dx * c, r.from.z + dz * c, dx, dz, 1.5, 0.075, my);
        }
      }
      const col = surf === 'asphalt' ? [0.92, 0.92, 0.88] : [0.95, 0.8, 0.2];
      for (let k = before; k < marks.length; k += 3) markCol.push(...col);
    });
    for (const surf of ['asphalt', 'concrete'] as const) {
      const arr = surfaces[surf];
      if (!arr.length) continue;
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
      const uvs = new Float32Array((arr.length / 3) * 2);
      const tile = surf === 'asphalt' ? 5 : 6;
      for (let k = 0; k < arr.length / 3; k++) {
        uvs[k * 2] = arr[k * 3] / tile;
        uvs[k * 2 + 1] = arr[k * 3 + 2] / tile;
      }
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      g.computeVertexNormals();
      const tex = surf === 'asphalt' ? asphaltTexture() : concreteTexture();
      tex.anisotropy = aniso;
      const mat = new THREE.MeshStandardMaterial({
        map: tex,
        color: surf === 'asphalt' ? (level.theme === 'night-championship' ? '#6a6a6e' : '#8a8a8e') : '#b4b2ac',
        roughness: surf === 'asphalt' ? 0.88 : 0.8,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      });
      const m = new THREE.Mesh(g, mat);
      m.receiveShadow = true;
      m.name = `roads-${surf}`;
      root.add(m);
    }
    if (marks.length) {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(marks, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(markCol, 3));
      g.computeVertexNormals();
      const m = new THREE.Mesh(
        g,
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }),
      );
      m.receiveShadow = true;
      m.name = 'road-markings';
      root.add(m);
    }
  }

  // ---------------------------------------------------------------- props
  const concreteGeo: THREE.BufferGeometry[] = [];
  const crateGeo: THREE.BufferGeometry[] = [];
  const buildingGeo: THREE.BufferGeometry[] = [];
  const backdropBuildingGeo: THREE.BufferGeometry[] = [];
  const backdropGeo: THREE.BufferGeometry[] = [];
  const carInst: { m: THREE.Matrix4; color: THREE.Color }[] = [];
  const treeInst: { x: number; z: number; w: number; h: number; c: THREE.Color }[] = [];
  const lampInst: { x: number; z: number; h: number; yaw: number }[] = [];
  const coneInst: { x: number; z: number; w: number; h: number; yaw: number; body: Body | null }[] = [];
  const ceilings: { x: number; y: number; z: number; w: number; d: number; yaw: number }[] = [];
  const isRace = level.type === 'race';

  const addBuilding = (list: THREE.BufferGeometry[], x: number, z: number, w: number, h: number, d: number, yaw: number, color: THREE.Color) => {
    const g = prep(new THREE.BoxGeometry(w, h, d), color);
    const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
    for (let i = 0; i < p.count; i++) {
      const ny = Math.abs(n.getY(i)), nx = Math.abs(n.getX(i));
      if (ny > 0.5) uv.setXY(i, 0.02, 0.02);
      else uv.setXY(i, ((nx > 0.5 ? p.getZ(i) + d / 2 : p.getX(i) + w / 2)) / 12, (p.getY(i) + h / 2) / 14);
    }
    g.applyMatrix4(propMatrix(x, h / 2, z, yaw));
    list.push(g);
    const cap = prep(new THREE.BoxGeometry(w + 0.3, 0.6, d + 0.3), color.clone().multiplyScalar(0.7), propMatrix(x, h + 0.3, z, yaw));
    const cu = cap.attributes.uv;
    for (let i = 0; i < cu.count; i++) cu.setXY(i, 0.02, 0.02);
    list.push(cap);
  };

  level.props.forEach((prop: PropDef, idx) => {
    const def = DEFAULT_SIZE[prop.kind] ?? { x: 1, y: 1, z: 1 };
    const sz = {
      x: prop.size?.x || def.x,
      y: prop.size?.y || (prop.kind === 'building' ? 10 + rand() * 30 : def.y),
      z: prop.size?.z || def.z,
    };
    const { x, z } = prop.position;
    const py = prop.position.y || 0;
    const yaw = prop.rotationY ?? 0;
    switch (prop.kind) {
      case 'building': {
        const c = new THREE.Color(prop.color ?? theme.palette[Math.floor(rand() * theme.palette.length)]);
        c.offsetHSL(0, 0, (rand() - 0.5) * 0.08);
        addBuilding(buildingGeo, x, z, sz.x, sz.y, sz.z, yaw, c);
        staticBox(x, py + sz.y / 2, z, sz.x / 2, sz.y / 2, sz.z / 2, yaw);
        break;
      }
      case 'wall':
      case 'curb':
      case 'barrier':
      case 'pillar': {
        let color = prop.color;
        if (!color) {
          if (prop.kind === 'barrier') color = isRace && !indoor ? (idx % 2 ? '#e8e8e8' : '#c0392b') : '#c9c6bf';
          else if (prop.kind === 'curb') color = isRace ? (idx % 2 ? '#f0f0f0' : '#c0392b') : '#b9b6b0';
          else if (prop.kind === 'pillar') color = '#d9d6cf';
          else color = indoor ? '#a9a7a2' : '#bdb9b0';
        }
        const g = prep(new THREE.BoxGeometry(sz.x, sz.y, sz.z), color, propMatrix(x, py + sz.y / 2, z, yaw));
        worldUV(g, 3);
        concreteGeo.push(g);
        if (prop.kind === 'barrier' && level.theme === 'mountain-pass') {
          // metal guard-rail look: rail band on top
          const rail = prep(new THREE.BoxGeometry(sz.x, 0.3, sz.z + 0.08), '#c8ccd0', propMatrix(x, py + sz.y - 0.2, z, yaw));
          worldUV(rail, 3);
          concreteGeo.push(rail);
        }
        if (prop.kind === 'pillar') {
          const band = prep(new THREE.BoxGeometry(sz.x + 0.04, 0.9, sz.z + 0.04), '#e0b020', propMatrix(x, py + 0.45, z, yaw));
          worldUV(band, 3);
          concreteGeo.push(band);
        }
        staticBox(x, py + sz.y / 2, z, sz.x / 2, sz.y / 2, sz.z / 2, yaw);
        break;
      }
      case 'ceiling': {
        const g = prep(new THREE.BoxGeometry(sz.x, sz.y, sz.z), prop.color ?? '#8e8c88', propMatrix(x, py + sz.y / 2, z, yaw));
        worldUV(g, 4);
        concreteGeo.push(g);
        staticBox(x, py + sz.y / 2, z, sz.x / 2, sz.y / 2, sz.z / 2, yaw);
        ceilings.push({ x, y: py, z, w: sz.x, d: sz.z, yaw });
        break;
      }
      case 'box': {
        crateGeo.push(prep(new THREE.BoxGeometry(sz.x, sz.y, sz.z), prop.color ?? '#ffffff', propMatrix(x, py + sz.y / 2, z, yaw)));
        staticBox(x, py + sz.y / 2, z, sz.x / 2, sz.y / 2, sz.z / 2, yaw);
        break;
      }
      case 'parkedCar': {
        const c = new THREE.Color(prop.color ?? CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]);
        carInst.push({ m: propMatrix(x, py, z, yaw, sz.x / 1.9, sz.y / 1.5, sz.z / 4.4), color: c });
        staticBox(x, py + sz.y / 2, z, sz.x / 2, sz.y / 2, sz.z / 2, yaw);
        break;
      }
      case 'tree': {
        const c = new THREE.Color(prop.color ?? (theme.pine ? '#2f5a33' : '#4a7a32'));
        c.offsetHSL((rand() - 0.5) * 0.04, 0, (rand() - 0.5) * 0.08);
        treeInst.push({ x, z, w: sz.x, h: sz.y, c });
        staticBox(x, py + sz.y / 2, z, 0.25, sz.y / 2, 0.25);
        break;
      }
      case 'lamp': {
        lampInst.push({ x, z, h: sz.y, yaw });
        staticBox(x, py + sz.y / 2, z, 0.12, sz.y / 2, 0.12);
        break;
      }
      case 'cone': {
        let body: Body | null = null;
        if (prop.dynamic) {
          body = world.createRigidBody(
            rapier.RigidBodyDesc.dynamic().setTranslation(x, py + sz.y / 2 + 0.01, z).setRotation(yawQuat(yaw)).setLinearDamping(0.4).setAngularDamping(0.6),
          );
          world.createCollider(rapier.ColliderDesc.cylinder(sz.y / 2, (sz.x / 2) * 0.85).setMass(3).setFriction(0.7).setRestitution(0.1), body);
          bodies.push(body);
        } else {
          staticBox(x, py + sz.y / 2, z, sz.x / 2, sz.y / 2, sz.z / 2, yaw);
        }
        coneInst.push({ x, z, w: sz.x, h: sz.y, yaw, body });
        break;
      }
    }
  });

  // ---------------------------------------------------------------- backdrop
  if (!indoor) {
    const ring = (minR: number, maxR: number) => {
      const a = rand() * Math.PI * 2;
      const r = minR + rand() * (maxR - minR);
      return { x: Math.cos(a) * r, z: Math.sin(a) * r };
    };
    const inner = half + 25;
    if (theme.backdrop === 'city') {
      const n = quality === 'low' ? 60 : 130;
      for (let i = 0; i < n; i++) {
        const p = ring(inner, inner + 320);
        const w = 14 + rand() * 22, d = 14 + rand() * 22;
        const h = (rooftop ? 30 : 15) + rand() * rand() * 90;
        const c = new THREE.Color(theme.palette[Math.floor(rand() * theme.palette.length)]);
        c.offsetHSL(0, 0, (rand() - 0.5) * 0.1);
        const baseY = rooftop ? -50 : 0;
        const g = prep(new THREE.BoxGeometry(w, h, d), c);
        const pp = g.attributes.position, nn = g.attributes.normal, uv = g.attributes.uv;
        for (let k = 0; k < pp.count; k++) {
          if (Math.abs(nn.getY(k)) > 0.5) uv.setXY(k, 0.02, 0.02);
          else uv.setXY(k, (Math.abs(nn.getX(k)) > 0.5 ? pp.getZ(k) + d / 2 : pp.getX(k) + w / 2) / 12, (pp.getY(k) + h / 2) / 14);
        }
        g.applyMatrix4(propMatrix(p.x, baseY + h / 2, p.z, rand() * 0.3));
        backdropBuildingGeo.push(g);
      }
    } else if (theme.backdrop === 'mountains') {
      for (let i = 0; i < 46; i++) {
        const p = ring(inner + 150, inner + 600);
        const h = 80 + rand() * 220, r = h * (1.1 + rand() * 0.8);
        backdropGeo.push(prep(new THREE.ConeGeometry(r, h, 7, 1), new THREE.Color('#5b6650').offsetHSL(0, 0, (rand() - 0.5) * 0.1), propMatrix(p.x, h / 2 - 2, p.z, rand() * 6)));
        if (h > 180) backdropGeo.push(prep(new THREE.ConeGeometry(r * 0.28, h * 0.28, 7, 1), '#eef2f5', propMatrix(p.x, h - h * 0.14 - 2 + 0.5, p.z, rand() * 6)));
      }
    } else if (theme.backdrop === 'hills' || theme.backdrop === 'suburb') {
      for (let i = 0; i < 30; i++) {
        const p = ring(inner + 120, inner + 500);
        const r = 60 + rand() * 140;
        backdropGeo.push(prep(new THREE.SphereGeometry(r, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2), new THREE.Color('#58703c').offsetHSL(0, 0, (rand() - 0.5) * 0.1), propMatrix(p.x, -2, p.z, 0, 1, 0.25 + rand() * 0.25, 1)));
      }
      if (theme.backdrop === 'suburb') {
        for (let i = 0; i < 40; i++) {
          const p = ring(inner, inner + 140);
          const yaw = rand() * Math.PI;
          const c = new THREE.Color(theme.palette[Math.floor(rand() * theme.palette.length)]);
          backdropGeo.push(prep(new THREE.BoxGeometry(10, 5, 8), c, propMatrix(p.x, 2.5, p.z, yaw)));
          backdropGeo.push(prep(new THREE.ConeGeometry(7.5, 3.5, 4).rotateY(Math.PI / 4), '#7a3b2e', propMatrix(p.x, 6.75, p.z, yaw, 1, 1, 0.8)));
        }
      }
    } else if (theme.backdrop === 'industrial') {
      for (let i = 0; i < 40; i++) {
        const p = ring(inner, inner + 260);
        const t = rand();
        if (t < 0.35) {
          const r = 6 + rand() * 8, h = 10 + rand() * 14;
          backdropGeo.push(prep(new THREE.CylinderGeometry(r, r, h, 16), '#c9ccc8', propMatrix(p.x, h / 2, p.z, 0)));
        } else if (t < 0.55) {
          const h = 30 + rand() * 40;
          backdropGeo.push(prep(new THREE.CylinderGeometry(1.4, 2.2, h, 10), '#8d6f5e', propMatrix(p.x, h / 2, p.z, 0)));
          backdropGeo.push(prep(new THREE.CylinderGeometry(1.45, 1.45, 2, 10), '#d33', propMatrix(p.x, h - 3, p.z, 0)));
        } else {
          const w = 30 + rand() * 40, d = 20 + rand() * 30, h = 8 + rand() * 10;
          backdropGeo.push(prep(new THREE.BoxGeometry(w, h, d), new THREE.Color(theme.palette[Math.floor(rand() * theme.palette.length)]), propMatrix(p.x, h / 2, p.z, rand() * Math.PI)));
        }
      }
    }
    // scattered backdrop trees (no colliders)
    if (theme.backdrop !== 'city' && theme.backdrop !== 'industrial') {
      const n = quality === 'low' ? 60 : 160;
      for (let i = 0; i < n; i++) {
        const p = ring(inner, inner + 220);
        const c = new THREE.Color(theme.pine ? '#2c5530' : '#4d7a34').offsetHSL(0, 0, (rand() - 0.5) * 0.1);
        treeInst.push({ x: p.x, z: p.z, w: 3 + rand() * 3, h: 6 + rand() * 8, c });
      }
    }
  }

  // ---------------------------------------------------------------- merged static meshes
  const addMerged = (list: THREE.BufferGeometry[], mat: THREE.Material, cast: boolean, name: string) => {
    const g = merge(list);
    if (!g) {
      mat.dispose();
      return;
    }
    const m = new THREE.Mesh(g, mat);
    m.castShadow = cast && shadows;
    m.receiveShadow = true;
    m.name = name;
    root.add(m);
  };
  const conTex = concreteTexture();
  addMerged(concreteGeo, new THREE.MeshStandardMaterial({ map: conTex, vertexColors: true, roughness: 0.9 }), true, 'concrete-props');
  addMerged(crateGeo, new THREE.MeshStandardMaterial({ map: crateTexture(), vertexColors: true, roughness: 0.85 }), true, 'crates');
  const fac = facadeTextures();
  const facadeMat = () =>
    new THREE.MeshStandardMaterial({
      map: fac.map,
      roughnessMap: fac.rough,
      roughness: 1,
      metalness: 0.05,
      vertexColors: true,
      emissive: theme.lit ? new THREE.Color('#ffffff') : new THREE.Color('#000000'),
      emissiveMap: theme.lit ? fac.emissive : null,
      emissiveIntensity: theme.lit ? 1.3 : 0,
    });
  addMerged(buildingGeo, facadeMat(), true, 'buildings');
  addMerged(backdropBuildingGeo, facadeMat(), false, 'backdrop-buildings');
  addMerged(backdropGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true }), false, 'backdrop');

  // ---------------------------------------------------------------- cars (parked + traffic), instanced
  interface Traffic { body: Body; pts: THREE.Vector3[]; cum: number[]; total: number; speed: number; loop: boolean; phase: number; h: number; inst: number; sx: number; sy: number; sz: number; yaw: number }
  const traffic: Traffic[] = [];
  for (const t of level.traffic ?? []) {
    const pts = (t.path ?? []).map((p) => new THREE.Vector3(p.x, p.y || 0, p.z));
    if (!pts.length) continue;
    const loopPts = t.loop && pts.length > 2 ? [...pts, pts[0]] : pts;
    const cum = [0];
    for (let i = 1; i < loopPts.length; i++) cum.push(cum[i - 1] + loopPts[i].distanceTo(loopPts[i - 1]));
    const size = { x: t.size?.x || 1.9, y: t.size?.y || 1.5, z: t.size?.z || 4.4 };
    const body = world.createRigidBody(rapier.RigidBodyDesc.kinematicPositionBased().setTranslation(pts[0].x, pts[0].y + size.y / 2, pts[0].z));
    world.createCollider(rapier.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2).setFriction(0.6), body);
    bodies.push(body);
    const inst = carInst.length;
    carInst.push({ m: new THREE.Matrix4(), color: new THREE.Color(t.color ?? CAR_COLORS[Math.floor(rand() * CAR_COLORS.length)]) });
    traffic.push({ body, pts: loopPts, cum, total: cum[cum.length - 1], speed: t.speed, loop: t.loop, phase: t.phase ?? 0, h: size.y, inst, sx: size.x / 1.9, sy: size.y / 1.5, sz: size.z / 4.4, yaw: 0 });
  }
  const carMeshes: THREE.InstancedMesh[] = [];
  if (carInst.length) {
    const parts = carParts();
    const mats: [THREE.BufferGeometry, THREE.Material, boolean][] = [
      [parts.paint, new THREE.MeshPhysicalMaterial({ color: '#ffffff', metalness: 0.6, roughness: 0.32, clearcoat: quality === 'low' ? 0 : 1, clearcoatRoughness: 0.08 }), true],
      [parts.glass, new THREE.MeshStandardMaterial({ color: '#141a22', metalness: 0.2, roughness: 0.08 }), false],
      [parts.dark, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), false],
      [parts.lights, new THREE.MeshBasicMaterial({ vertexColors: true }), false],
    ];
    mats.forEach(([g, mat, paint]) => {
      const im = new THREE.InstancedMesh(g, mat, carInst.length);
      carInst.forEach((c, i) => {
        im.setMatrixAt(i, c.m);
        if (paint) im.setColorAt(i, c.color);
      });
      if (im.instanceColor) im.instanceColor.needsUpdate = true;
      im.castShadow = shadows && paint;
      im.receiveShadow = true;
      im.frustumCulled = traffic.length === 0;
      if (traffic.length) im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      root.add(im);
      carMeshes.push(im);
    });
  }
  const posAt = (tr: Traffic, s: number, out: THREE.Vector3): number => {
    const { pts, cum } = tr;
    if (pts.length === 1 || tr.total <= 0) {
      out.copy(pts[0]);
      return 0;
    }
    let i = 1;
    while (i < cum.length - 1 && cum[i] < s) i++;
    const a = pts[i - 1], b = pts[i];
    const segLen = cum[i] - cum[i - 1] || 1;
    out.lerpVectors(a, b, THREE.MathUtils.clamp((s - cum[i - 1]) / segLen, 0, 1));
    return Math.atan2(-(b.x - a.x), -(b.z - a.z));
  };
  let trafficTime = 0;
  const tp = new THREE.Vector3();
  const updateTraffic = (dt: number) => {
    if (!traffic.length) return;
    trafficTime += dt;
    for (const tr of traffic) {
      let s = tr.phase * (tr.loop ? tr.total : tr.total * 2) + tr.speed * trafficTime;
      let reverse = false;
      if (tr.loop) s = ((s % tr.total) + tr.total) % tr.total;
      else {
        const per = tr.total * 2 || 1;
        s = ((s % per) + per) % per;
        if (s > tr.total) {
          s = per - s;
          reverse = true;
        }
      }
      let yaw = posAt(tr, s, tp);
      if (reverse) yaw += Math.PI;
      // smooth yaw at corners
      let dy = yaw - tr.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      tr.yaw += dy * Math.min(1, dt * 6 + (trafficTime < 0.05 ? 1 : 0));
      try {
        tr.body.setNextKinematicTranslation({ x: tp.x, y: tp.y + tr.h / 2, z: tp.z });
        tr.body.setNextKinematicRotation(yawQuat(tr.yaw));
      } catch {
        /* world gone */
      }
      const m = propMatrix(tp.x, tp.y, tp.z, tr.yaw, tr.sx, tr.sy, tr.sz);
      for (const im of carMeshes) im.setMatrixAt(tr.inst, m);
    }
    for (const im of carMeshes) im.instanceMatrix.needsUpdate = true;
  };
  updateTraffic(0.0001);

  // ---------------------------------------------------------------- trees
  if (treeInst.length) {
    const trunkG = new THREE.CylinderGeometry(0.16, 0.24, 1, 7).translate(0, 0.5, 0);
    const folG = theme.pine ? new THREE.ConeGeometry(0.5, 1, 8).translate(0, 0.5, 0) : new THREE.IcosahedronGeometry(0.5, 1).translate(0, 0.5, 0);
    const trunk = new THREE.InstancedMesh(trunkG, new THREE.MeshStandardMaterial({ color: '#5a4030', roughness: 1 }), treeInst.length);
    const fol = new THREE.InstancedMesh(folG, new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95, flatShading: true }), treeInst.length);
    treeInst.forEach((t, i) => {
      const trunkH = t.h * (theme.pine ? 0.3 : 0.45);
      trunk.setMatrixAt(i, propMatrix(t.x, 0, t.z, 0, 1, trunkH, 1));
      const fy = theme.pine ? t.h * 0.18 : t.h * 0.32;
      fol.setMatrixAt(i, propMatrix(t.x, fy, t.z, i * 1.3, t.w, t.h - fy, t.w));
      fol.setColorAt(i, t.c);
    });
    trunk.castShadow = fol.castShadow = shadows;
    fol.receiveShadow = true;
    root.add(trunk, fol);
  }

  // ---------------------------------------------------------------- lamps
  const dark = theme.lit || indoor;
  let lightsUsed = 0;
  if (lampInst.length) {
    const poleG = new THREE.CylinderGeometry(0.07, 0.11, 1, 8).translate(0, 0.5, 0);
    const armG = new THREE.BoxGeometry(1.5, 0.08, 0.08).translate(0.75, 0, 0);
    const headG = new THREE.BoxGeometry(0.7, 0.12, 0.32);
    const metal = new THREE.MeshStandardMaterial({ color: '#4b4f55', metalness: 0.7, roughness: 0.45 });
    const pole = new THREE.InstancedMesh(poleG, metal, lampInst.length);
    const arm = new THREE.InstancedMesh(armG, metal, lampInst.length);
    const head = new THREE.InstancedMesh(headG, new THREE.MeshStandardMaterial({ color: '#333', emissive: '#ffe2b0', emissiveIntensity: dark ? 3 : 0.4 }), lampInst.length);
    const glowPos: number[] = [];
    const heads: THREE.Vector3[] = [];
    lampInst.forEach((l, i) => {
      pole.setMatrixAt(i, propMatrix(l.x, 0, l.z, l.yaw, 1, l.h, 1));
      arm.setMatrixAt(i, propMatrix(l.x, l.h - 0.1, l.z, l.yaw));
      const hx = l.x + Math.cos(l.yaw) * 1.4, hz = l.z - Math.sin(l.yaw) * 1.4;
      head.setMatrixAt(i, propMatrix(hx, l.h - 0.16, hz, l.yaw));
      glowPos.push(hx, l.h - 0.3, hz);
      heads.push(new THREE.Vector3(hx, l.h - 0.4, hz));
    });
    pole.castShadow = arm.castShadow = shadows;
    root.add(pole, arm, head);
    if (dark) {
      const gg = new THREE.BufferGeometry();
      gg.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3));
      const pts = new THREE.Points(gg, new THREE.PointsMaterial({ map: glowSpriteTexture(), size: 4.5, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, color: '#ffd9a0' }));
      root.add(pts);
      const s = level.start.position;
      const sorted = heads.slice().sort((a, b) => Math.hypot(a.x - s.x, a.z - s.z) - Math.hypot(b.x - s.x, b.z - s.z));
      for (const hp of sorted.slice(0, theme.lampLights)) {
        const pl = new THREE.PointLight('#ffd7a0', 60, 32, 2);
        pl.position.copy(hp);
        root.add(pl);
        lightsUsed++;
      }
    }
  }

  // ---------------------------------------------------------------- cones
  let coneMesh: THREE.InstancedMesh | null = null;
  if (coneInst.length) {
    const g = merge([
      prep(new THREE.ConeGeometry(0.42, 0.92, 14, 1, true).translate(0, 0.04, 0), '#ff5a0a'),
      prep(new THREE.CylinderGeometry(0.24, 0.31, 0.16, 14, 1, true).translate(0, -0.02, 0), '#f2f2f2'),
      prep(new THREE.BoxGeometry(1, 0.06, 1).translate(0, -0.47, 0), '#e0490a'),
    ])!;
    // unit cone 1 wide x 1 tall, centred at origin
    coneMesh = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), coneInst.length);
    coneInst.forEach((c, i) => coneMesh!.setMatrixAt(i, propMatrix(c.x, c.h / 2, c.z, c.yaw, c.w, c.h, c.w)));
    coneMesh.castShadow = shadows;
    coneMesh.frustumCulled = false;
    coneMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    root.add(coneMesh);
  }
  const cq = new THREE.Quaternion();
  const syncCones = () => {
    if (!coneMesh) return;
    let dirty = false;
    coneInst.forEach((c, i) => {
      if (!c.body) return;
      try {
        if (c.body.isSleeping()) return;
        const t = c.body.translation();
        const r = c.body.rotation();
        cq.set(r.x, r.y, r.z, r.w);
        _m.compose(_p.set(t.x, t.y, t.z), cq, _s.set(c.w, c.h, c.w));
        coneMesh!.setMatrixAt(i, _m);
        dirty = true;
      } catch {
        /* body removed */
      }
    });
    if (dirty) coneMesh.instanceMatrix.needsUpdate = true;
  };

  // ---------------------------------------------------------------- indoor lighting
  if (indoor) {
    if (!ceilings.length) {
      const y = 3.4;
      const g = prep(new THREE.BoxGeometry(level.groundSize, 0.4, level.groundSize), '#8e8c88', propMatrix(0, y + 0.2, 0, 0));
      worldUV(g, 4);
      addMerged([g], new THREE.MeshStandardMaterial({ map: conTex, vertexColors: true, roughness: 0.9 }), false, 'auto-ceiling');
      staticBox(0, y + 0.2, 0, half, 0.2, half);
      ceilings.push({ x: 0, y, z: 0, w: level.groundSize, d: level.groundSize, yaw: 0 });
    }
    const panels: THREE.Vector3[] = [];
    for (const c of ceilings) {
      const cos = Math.cos(c.yaw), sin = Math.sin(c.yaw);
      for (let lx = -c.w / 2 + 3; lx <= c.w / 2 - 2; lx += 6) {
        for (let lz = -c.d / 2 + 4; lz <= c.d / 2 - 3; lz += 8) {
          panels.push(new THREE.Vector3(c.x + lx * cos + lz * sin, c.y - 0.04, c.z - lx * sin + lz * cos));
        }
      }
    }
    if (panels.length) {
      const pm = new THREE.InstancedMesh(new THREE.BoxGeometry(0.45, 0.06, 2.4), new THREE.MeshBasicMaterial({ color: '#eef4ff' }), panels.length);
      panels.forEach((p, i) => pm.setMatrixAt(i, propMatrix(p.x, p.y, p.z, ceilings[0].yaw)));
      root.add(pm);
      const focus = level.parkingSpot?.position ?? level.start.position;
      const s = level.start.position;
      const mid = { x: (focus.x + s.x) / 2, z: (focus.z + s.z) / 2 };
      const chosen = panels.slice().sort((a, b) => Math.hypot(a.x - mid.x, a.z - mid.z) - Math.hypot(b.x - mid.x, b.z - mid.z));
      // spread: take every other nearest
      const picks = [chosen[0], chosen[3], chosen[6], chosen[9]].filter(Boolean).slice(0, 4);
      for (const p of picks) {
        const pl = new THREE.PointLight('#e8efff', 45, 30, 2);
        pl.position.set(p.x, p.y - 0.3, p.z);
        root.add(pl);
      }
    }
  }

  // ---------------------------------------------------------------- checkpoints
  interface Gate { group: THREE.Group; curtain: THREE.MeshBasicMaterial; banner: THREE.MeshStandardMaterial; finish: boolean }
  const gates: Gate[] = [];
  const cps = level.checkpoints ?? [];
  if (cps.length) {
    const postMat = new THREE.MeshStandardMaterial({ color: '#2a2f38', metalness: 0.5, roughness: 0.4 });
    const stripeMat = new THREE.MeshStandardMaterial({ color: '#f2f2f2', emissive: '#ffffff', emissiveIntensity: 0.15 });
    cps.forEach((cp, i) => {
      const finishLine = i === cps.length - 1;
      const w = cp.width || 10;
      const g = new THREE.Group();
      g.position.set(cp.position.x, cp.position.y || 0, cp.position.z);
      g.rotation.y = cp.rotationY;
      const postG = new THREE.BoxGeometry(0.45, 5.4, 0.45).translate(0, 2.7, 0);
      for (const sx of [-1, 1]) {
        const post = new THREE.Mesh(postG, postMat);
        post.position.x = sx * (w / 2 + 0.5);
        post.castShadow = shadows;
        g.add(post);
        const band = new THREE.Mesh(new THREE.BoxGeometry(0.47, 0.5, 0.47).translate(0, 1.2, 0), stripeMat);
        band.position.x = post.position.x;
        g.add(band);
      }
      const bw = w + 1.45;
      const beam = new THREE.Mesh(new THREE.BoxGeometry(bw, 1.1, 0.3).translate(0, 5.4, 0), postMat);
      beam.castShadow = shadows;
      g.add(beam);
      const tex = bannerTexture(finishLine ? 'FINISH' : `CHECKPOINT ${i + 1}`, finishLine);
      ownedTextures.push(tex);
      const bannerMat = new THREE.MeshStandardMaterial({ map: tex, emissiveMap: tex, emissive: '#ffffff', emissiveIntensity: 0.6, roughness: 0.6 });
      for (const side of [1, -1]) {
        const ban = new THREE.Mesh(new THREE.PlaneGeometry(bw - 0.1, 1.0), bannerMat);
        ban.position.set(0, 5.4, side * 0.16);
        if (side < 0) ban.rotation.y = Math.PI;
        g.add(ban);
      }
      const curtain = new THREE.MeshBasicMaterial({
        color: finishLine ? '#3dff6e' : '#22e6ff',
        map: gradientTexture(),
        transparent: true,
        opacity: 0.3,
        side: THREE.DoubleSide,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        fog: false,
      });
      const cur = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.6, 4.8).translate(0, 2.4, 0), curtain);
      g.add(cur);
      const line = new THREE.Mesh(new THREE.PlaneGeometry(w + 0.6, 0.7).rotateX(-Math.PI / 2), curtain);
      line.position.y = 0.05;
      g.add(line);
      root.add(g);
      gates.push({ group: g, curtain, banner: bannerMat, finish: finishLine });
    });
  }
  let activeCp = cps.length ? 0 : -1;
  const applyGates = (t: number) => {
    const n = gates.length;
    gates.forEach((g, j) => {
      let vis = true;
      let op = 0.08;
      let em = 0.3;
      if (activeCp < 0) {
        vis = g.finish;
        op = 0.12;
      } else if (j < activeCp) {
        vis = false;
      } else if (j === activeCp) {
        const pulse = 0.5 + 0.5 * Math.sin(t * 5);
        op = 0.45 + 0.35 * pulse;
        em = 0.9 + 0.8 * pulse;
      } else if (j === activeCp + 1) {
        op = 0.18;
        em = 0.5;
      }
      if (j === n - 1 && activeCp >= n) vis = true;
      g.group.visible = vis;
      g.curtain.opacity = op;
      g.banner.emissiveIntensity = em;
    });
  };
  applyGates(0);

  // ---------------------------------------------------------------- parking bay
  let parkState: 'idle' | 'inside' | 'aligned' | 'done' = 'idle';
  let bayFill: THREE.MeshBasicMaterial | null = null;
  let markerMat: THREE.MeshBasicMaterial | null = null;
  let beamMat: THREE.MeshBasicMaterial | null = null;
  let marker: THREE.Object3D | null = null;
  const STATE_COL = { idle: new THREE.Color('#ffb020'), inside: new THREE.Color('#ff7a1a'), aligned: new THREE.Color('#3dff6e'), done: new THREE.Color('#6dff8e') };
  if (level.parkingSpot) {
    const ps = level.parkingSpot;
    const g = new THREE.Group();
    g.position.set(ps.position.x, ps.position.y || 0, ps.position.z);
    g.rotation.y = ps.rotationY;
    const lineMat = new THREE.MeshStandardMaterial({ color: '#f4f4f0', emissive: '#ffffff', emissiveIntensity: 0.25, roughness: 0.5, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const lw = 0.14;
    const lineGeo = merge([
      prep(new THREE.BoxGeometry(lw, 0.02, ps.length + lw), '#fff', propMatrix(-ps.width / 2, 0.045, 0, 0)),
      prep(new THREE.BoxGeometry(lw, 0.02, ps.length + lw), '#fff', propMatrix(ps.width / 2, 0.045, 0, 0)),
      prep(new THREE.BoxGeometry(ps.width + lw, 0.02, lw), '#fff', propMatrix(0, 0.045, -ps.length / 2, 0)),
    ])!;
    const lines = new THREE.Mesh(lineGeo, lineMat);
    lines.receiveShadow = true;
    g.add(lines);
    bayFill = new THREE.MeshBasicMaterial({ color: STATE_COL.idle, transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(ps.width, ps.length).rotateX(-Math.PI / 2), bayFill);
    fill.position.y = 0.04;
    g.add(fill);
    markerMat = new THREE.MeshBasicMaterial({ color: STATE_COL.idle, fog: false });
    const arrow = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.1, 4).rotateX(Math.PI), markerMat);
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.9, 0.3).translate(0, 1.0, 0), markerMat);
    arrow.add(cone, shaft);
    arrow.position.y = 4;
    g.add(arrow);
    marker = arrow;
    beamMat = new THREE.MeshBasicMaterial({ color: STATE_COL.idle, map: gradientTexture(), transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, fog: false });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.9, 18, 16, 1, true).translate(0, 9, 0), beamMat);
    g.add(beam);
    root.add(g);
  }
  const applyParking = (t: number) => {
    if (!bayFill || !markerMat || !beamMat) return;
    const col = STATE_COL[parkState];
    bayFill.color.copy(col);
    markerMat.color.copy(col);
    beamMat.color.copy(col);
    const pulse = 0.5 + 0.5 * Math.sin(t * (parkState === 'done' ? 8 : 3));
    bayFill.opacity = parkState === 'done' ? 0.35 + 0.35 * pulse : parkState === 'aligned' ? 0.42 : 0.24 + 0.08 * pulse;
    beamMat.opacity = parkState === 'idle' ? 0.3 : 0.18;
    if (marker) {
      marker.position.y = 4 + Math.sin(t * 2) * 0.35;
      marker.rotation.y = t * 1.5;
    }
  };

  // ---------------------------------------------------------------- API
  let disposed = false;
  return {
    sun,
    update(dt: number, elapsed: number) {
      if (disposed) return;
      updateTraffic(dt);
      syncCones();
      for (const u of updaters) u(dt, elapsed);
      if (gates.length) applyGates(elapsed);
      applyParking(elapsed);
    },
    setActiveCheckpoint(index: number) {
      activeCp = index;
      applyGates(0);
    },
    setParkingState(state) {
      parkState = state;
      applyParking(0);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const b of bodies) {
        try {
          world.removeRigidBody(b);
        } catch {
          /* world already freed */
        }
      }
      bodies.length = 0;
      scene.remove(root);
      const cachedTex = new Set<THREE.Texture>();
      root.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.geometry) mesh.geometry.dispose();
        const mat = mesh.material as THREE.Material | THREE.Material[] | undefined;
        if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((m) => m.dispose());
        if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose();
        if ((o as THREE.Light).isLight && (o as THREE.DirectionalLight).shadow) (o as THREE.DirectionalLight).shadow?.dispose?.();
      });
      if (sky) sky.dispose();
      for (const t of ownedTextures) if (!cachedTex.has(t)) t.dispose();
      scene.fog = prev.fog;
      scene.background = prev.background;
      scene.environment = prev.environment;
      if (prev.envI !== undefined) (scene as THREE.Scene & { environmentIntensity?: number }).environmentIntensity = prev.envI;
      renderer.toneMapping = prev.toneMapping;
      void lightsUsed;
    },
  };
}

const CAR_COLORS = ['#b3122a', '#1d4e9e', '#e8e8e8', '#202226', '#7d8590', '#c9a227', '#2f6b3d', '#5b2c83', '#d9d4c7', '#9fb4c7', '#e05a1b'];
