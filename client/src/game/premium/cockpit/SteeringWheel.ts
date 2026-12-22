/**
 * Flat-bottom three-spoke performance steering wheel (V10-supercar inspired, no brand marks).
 *
 * Local frame: origin = wheel centre on the rim plane, +Z toward the driver, +Y = 12 o'clock.
 *   root    — positioned/tilted by the cockpit (column angle)
 *   ├ column  (static: column shroud, indicator/wiper stalks)
 *   └ spinner (rotates about local Z with the steering angle: rim, spokes, hub, buttons, paddles)
 */
import * as THREE from 'three';
import type { CockpitMaterials } from '../materials/library';
import type { QualityLevel } from '../types';
import { curve, roundedRectProfile, smax, sweep } from '../geometry/sweep';

export type RimStyle = 'performance' | 'luxury';

export interface SteeringWheelOptions {
  materials: CockpitMaterials;
  quality: QualityLevel;
  rimStyle?: RimStyle;
}

const R = 0.176; // rim centre-line radius
const Y_FLAT = 0.149; // flat-bottom height below centre
const A0 = 0.0128; // rim half-width (radial)
const B0 = 0.0172; // rim half-depth (toward driver)
const DEG = Math.PI / 180;

/** Angle-dependent rim zones. */
const ZONE_LEATHER = 0;
const ZONE_GRIP = 1;
const ZONE_MARKER = 2;
const ZONE_EDGES = [-52, 38, 87.6, 92.4, 142, 232]; // degrees (θ from +X, CCW)

function zoneOf(thetaDeg: number): number {
  let t = thetaDeg;
  if (t < -90) t += 360;
  if (t >= 270) t -= 360;
  if (t >= 87.6 && t <= 92.4) return ZONE_MARKER;
  if ((t >= -52 && t < 38) || (t > 142 && t <= 232)) return ZONE_GRIP;
  return ZONE_LEATHER;
}

function gauss(x: number, w: number) {
  return Math.exp(-(x * x) / (w * w));
}

function angDiff(a: number, b: number) {
  let d = a - b;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

export function scaleUV(geo: THREE.BufferGeometry, su: number, sv: number): THREE.BufferGeometry {
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute | undefined;
  if (!uv) return geo;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
  uv.needsUpdate = true;
  return geo;
}

/** Canvas-texture helper for small printed/backlit labels. */
export function labelTexture(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  draw(ctx, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

/** Map a canvas texture onto an ExtrudeGeometry front face spanning the given shape-space rectangle. */
function fitTexture(t: THREE.Texture, x0: number, y0: number, w: number, h: number) {
  t.repeat.set(1 / w, 1 / h);
  t.offset.set(-x0 / w, -y0 / h);
}

export class SteeringWheel {
  readonly root = new THREE.Group();
  readonly spinner = new THREE.Group();
  readonly column = new THREE.Group();
  /** Meshes that rotate (baked against themselves only). */
  readonly spinningMeshes: THREE.Mesh[] = [];
  /** Column meshes (part of the static cockpit bake). */
  readonly staticMeshes: THREE.Mesh[] = [];

  private disposables: Array<{ dispose(): void }> = [];
  private startButtonMat: THREE.MeshPhysicalMaterial;
  private iconMats: THREE.MeshPhysicalMaterial[] = [];
  private M: CockpitMaterials;

  constructor(o: SteeringWheelOptions) {
    this.M = o.materials;
    this.root.name = 'steeringWheel';
    this.spinner.name = 'wheelSpinner';
    this.column.name = 'steeringColumn';
    this.root.add(this.column, this.spinner);
    const hi = o.quality === 'high' || o.quality === 'ultra';
    const style = o.rimStyle ?? 'performance';

    this.startButtonMat = this.M.redButton.clone();
    this.disposables.push(this.startButtonMat);

    this.buildRim(hi, style);
    this.buildSpokesAndHub(hi);
    this.buildControls(hi);
    this.buildPaddles(style);
    this.buildColumn(hi);
    this.root.traverse((ob) => {
      const m = ob as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
  }

  private add(parent: THREE.Object3D, geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], spinning: boolean, name = ''): THREE.Mesh {
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = name;
    parent.add(mesh);
    (spinning ? this.spinningMeshes : this.staticMeshes).push(mesh);
    this.disposables.push(geo);
    return mesh;
  }

  // ------------------------------------------------------------------ rim
  private buildRim(hi: boolean, style: RimStyle) {
    const N = 180;
    const pts: Array<[number, number, number]> = [];
    for (let i = 0; i < N; i++) {
      const th = -Math.PI / 2 + (i / N) * Math.PI * 2;
      const x = R * Math.cos(th);
      const y = smax(R * Math.sin(th), -Y_FLAT, 0.05);
      // the flat bottom is slightly pulled in at the corners
      const xs = x * (1 - 0.035 * Math.max(0, -Math.sin(th)) ** 3);
      pts.push([xs, y, 0]);
    }
    const path = curve(pts, true, 0.5);
    path.curveType = 'centripetal';
    const segs = hi ? 360 : 200;
    const radial = hi ? 28 : 18;
    // precompute θ per path parameter
    const thetaAt = (u: number) => {
      const p = path.getPointAt(u >= 1 ? 0 : u);
      return Math.atan2(p.y, p.x) / DEG;
    };
    const thetaTable = new Float32Array(segs + 1);
    for (let i = 0; i <= segs; i++) thetaTable[i] = thetaAt(i / segs);
    const thAt = (u: number) => thetaTable[Math.min(segs, Math.round(u * segs))];

    const profile = (u: number, v: number, out: THREE.Vector2) => {
      const th = thAt(u);
      // thumb rests just above 3 and 9 o'clock
      const thumb = gauss(angDiff(th, 14), 11) + gauss(angDiff(th, 166), 11);
      // shallow grooves where leather panels meet
      let groove = 0;
      for (const e of ZONE_EDGES) groove = Math.max(groove, gauss(angDiff(th, e), 0.55));
      const s = 1 - 0.07 * groove;
      const a = A0 * (1 + 0.2 * thumb) * s;
      const b = B0 * (1 + 0.08 * thumb) * s;
      const phi = v * Math.PI * 2;
      let x = Math.cos(phi) * a;
      let y = Math.sin(phi) * b;
      if (y < 0) y *= 0.8; // flatter back side
      x -= thumb * 0.0028 * Math.max(0, -Math.cos(phi)); // thumb rest bulges inward
      return out.set(x, y + 0.0012 * thumb);
    };
    const geo = sweep(path, { segments: segs, radial, closed: true, profile, up: new THREE.Vector3(0, 0, 1) });

    // material groups by zone (index buffer is ordered by path segment)
    const perSeg = radial * 6;
    let runStart = 0;
    let runZone = zoneOf(thetaTable[0]);
    for (let i = 1; i <= segs; i++) {
      const z = i < segs ? zoneOf((thetaTable[i] + thetaTable[i + 1 > segs ? segs : i + 1]) / 2) : -1;
      if (z !== runZone) {
        geo.addGroup(runStart * perSeg, (i - runStart) * perSeg, runZone);
        runStart = i;
        runZone = z;
      }
    }
    const gripMat = style === 'performance' ? this.M.alcantaraRim : this.M.leatherPerforated;
    this.add(this.spinner, geo, [this.M.leather, gripMat, this.M.markerStripe], true, 'rim');

    // ---- 3D contrast stitching along the inner seam (baseball stitch, 2 rows)
    const pitch = 0.0042;
    const len = path.getLength();
    const n = Math.floor(len / pitch);
    const stitchGeo = new THREE.CapsuleGeometry(hi ? 0.00052 : 0.0006, 0.0029, 2, hi ? 6 : 4);
    stitchGeo.rotateZ(Math.PI / 2); // along X
    const inst = new THREE.InstancedMesh(stitchGeo, this.M.thread, n * 2);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const basis = new THREE.Matrix4();
    const P = new THREE.Vector3();
    const T = new THREE.Vector3();
    const side = new THREE.Vector3();
    const up = new THREE.Vector3(0, 0, 1);
    const p2 = new THREE.Vector2();
    let count = 0;
    for (let k = 0; k < n; k++) {
      const u = (k + 0.5) / n;
      const th = thAt(u);
      if (zoneOf(th) === ZONE_MARKER) continue;
      path.getPointAt(u, P);
      path.getTangentAt(u, T).normalize();
      side.crossVectors(T, up).normalize();
      for (const row of [-1, 1]) {
        const phi = Math.PI + row * 0.36;
        profile(u, phi / (Math.PI * 2), p2);
        // outward normal of the section at phi (approx.)
        const nx = Math.cos(phi);
        const ny = Math.sin(phi);
        const pos = P.clone().addScaledVector(side, p2.x + nx * 0.00035).addScaledVector(up, p2.y + ny * 0.00035);
        // stitch direction: diagonal across the seam
        const around = side.clone().multiplyScalar(-ny).addScaledVector(up, nx).normalize();
        const dir = T.clone().multiplyScalar(Math.cos(0.75)).addScaledVector(around, row * Math.sin(0.75)).normalize();
        const normal = side.clone().multiplyScalar(nx).addScaledVector(up, ny).normalize();
        const bin = new THREE.Vector3().crossVectors(normal, dir).normalize();
        basis.makeBasis(dir, bin, normal);
        q.setFromRotationMatrix(basis);
        m4.compose(pos, q, new THREE.Vector3(1, 1, 0.6));
        inst.setMatrixAt(count++, m4);
      }
    }
    inst.count = count;
    inst.instanceMatrix.needsUpdate = true;
    inst.name = 'rimStitching';
    inst.castShadow = false;
    this.spinner.add(inst);
    this.disposables.push(stitchGeo, inst);
  }

  // ------------------------------------------------------------------ spokes & hub
  private buildSpokesAndHub(hi: boolean) {
    const M = this.M;
    const curveSegs = hi ? 28 : 14;
    const bevelSegs = hi ? 5 : 3;

    // Horizontal spokes (right; left is mirrored)
    const spokeShape = (sx: number) => {
      const s = new THREE.Shape();
      const X = (x: number) => x * sx;
      s.moveTo(X(0.052), 0.02);
      s.bezierCurveTo(X(0.09), 0.021, X(0.13), 0.016, X(0.171), 0.011);
      s.lineTo(X(0.171), -0.031);
      s.bezierCurveTo(X(0.14), -0.033, X(0.1), -0.04, X(0.07), -0.066);
      s.lineTo(X(0.052), -0.062);
      s.lineTo(X(0.052), 0.02);
      return s;
    };
    const spokeDepth = 0.014;
    for (const sx of [1, -1]) {
      const g = new THREE.ExtrudeGeometry(spokeShape(sx), {
        depth: spokeDepth,
        bevelEnabled: true,
        bevelThickness: 0.0055,
        bevelSize: 0.0045,
        bevelSegments: bevelSegs,
        curveSegments: curveSegs,
      });
      const mesh = this.add(this.spinner, g, M.leather, true, sx > 0 ? 'spokeR' : 'spokeL');
      mesh.position.z = -spokeDepth - 0.0055 + 0.004; // front face slightly behind the rim front
    }

    // Lower double spoke (U-frame)
    const lower = new THREE.Shape();
    lower.moveTo(-0.042, -0.046);
    lower.lineTo(0.042, -0.046);
    lower.bezierCurveTo(0.044, -0.085, 0.04, -0.12, 0.036, -0.153);
    lower.lineTo(-0.036, -0.153);
    lower.bezierCurveTo(-0.04, -0.12, -0.044, -0.085, -0.042, -0.046);
    const hole = new THREE.Path();
    hole.moveTo(-0.025, -0.072);
    hole.lineTo(0.025, -0.072);
    hole.bezierCurveTo(0.027, -0.095, 0.025, -0.118, 0.022, -0.14);
    hole.lineTo(-0.022, -0.14);
    hole.bezierCurveTo(-0.025, -0.118, -0.027, -0.095, -0.025, -0.072);
    lower.holes.push(hole);
    const lowerGeo = new THREE.ExtrudeGeometry(lower, {
      depth: 0.012,
      bevelEnabled: true,
      bevelThickness: 0.005,
      bevelSize: 0.004,
      bevelSegments: bevelSegs,
      curveSegments: curveSegs,
    });
    const lowerMesh = this.add(this.spinner, lowerGeo, M.leather, true, 'spokeLower');
    lowerMesh.position.z = -0.012 - 0.005 + 0.002;

    // Brushed-aluminium inlay on the lower spoke face
    const inlayPath = curve([
      [-0.0335, -0.06, 0],
      [-0.032, -0.105, 0],
      [-0.028, -0.1465, 0],
      [0, -0.1475, 0],
      [0.028, -0.1465, 0],
      [0.032, -0.105, 0],
      [0.0335, -0.06, 0],
    ]);
    const inlay = sweep(inlayPath, { segments: hi ? 120 : 60, radial: 12, profile: roundedRectProfile(0.0062, 0.0022, 0.001), up: new THREE.Vector3(0, 0, 1), caps: true });
    const inlayMesh = this.add(this.spinner, inlay, M.brushedAlu, true, 'lowerInlay');
    inlayMesh.position.z = 0.0038;

    // Aluminium accent along the lower edge of the horizontal spokes
    for (const sx of [1, -1]) {
      const p = curve([
        [0.064 * sx, -0.063, 0],
        [0.1 * sx, -0.041, 0],
        [0.14 * sx, -0.0335, 0],
        [0.163 * sx, -0.032, 0],
      ]);
      const g = sweep(p, { segments: 60, radial: 10, profile: roundedRectProfile(0.0034, 0.0024, 0.001), up: new THREE.Vector3(0, 0, 1), caps: true });
      const mesh = this.add(this.spinner, g, M.brushedAlu, true, 'spokeAccent');
      mesh.position.z = 0.0042;
    }

    // Hub / airbag cover: soft rounded trapezoid
    const hub = new THREE.Shape();
    hub.moveTo(-0.046, 0.034);
    hub.bezierCurveTo(-0.018, 0.041, 0.018, 0.041, 0.046, 0.034);
    hub.bezierCurveTo(0.054, 0.016, 0.052, -0.022, 0.04, -0.044);
    hub.bezierCurveTo(0.016, -0.053, -0.016, -0.053, -0.04, -0.044);
    hub.bezierCurveTo(-0.052, -0.022, -0.054, 0.016, -0.046, 0.034);
    const hubGeo = new THREE.ExtrudeGeometry(hub, {
      depth: 0.014,
      bevelEnabled: true,
      bevelThickness: 0.011,
      bevelSize: 0.0085,
      bevelSegments: hi ? 8 : 4,
      curveSegments: hi ? 40 : 20,
    });
    const hubMesh = this.add(this.spinner, hubGeo, M.leather, true, 'hub');
    hubMesh.position.z = -0.014 - 0.011 + 0.0118;

    // Hub surround (dark aluminium ring hugging the airbag)
    const ringPts: Array<[number, number, number]> = [];
    const hubPts = hub.getSpacedPoints(64);
    for (const p of hubPts.slice(0, -1)) {
      const c = new THREE.Vector2(0, -0.006);
      const d = p.clone().sub(c);
      const k = 1 + 0.0105 / d.length();
      ringPts.push([c.x + d.x * k, c.y + d.y * k, 0]);
    }
    const ringGeo = sweep(curve(ringPts, true), { segments: hi ? 160 : 80, radial: 12, closed: true, profile: roundedRectProfile(0.0036, 0.006, 0.0014), up: new THREE.Vector3(0, 0, 1) });
    const ring = this.add(this.spinner, ringGeo, M.darkAlu, true, 'hubRing');
    ring.position.z = 0.0016;

    // Centre badge: satin chrome bar (no brand mark)
    const badge = new THREE.Shape();
    badge.moveTo(-0.019, 0.0045);
    badge.lineTo(0.019, 0.0045);
    badge.lineTo(0.0215, 0);
    badge.lineTo(0.019, -0.0045);
    badge.lineTo(-0.019, -0.0045);
    badge.lineTo(-0.0215, 0);
    badge.lineTo(-0.019, 0.0045);
    const badgeGeo = new THREE.ExtrudeGeometry(badge, { depth: 0.0015, bevelEnabled: true, bevelThickness: 0.0008, bevelSize: 0.0007, bevelSegments: 2 });
    const badgeMesh = this.add(this.spinner, badgeGeo, M.chrome, true, 'badge');
    badgeMesh.position.set(0, -0.004, 0.0125 + 0.0008);

    // Rear cover behind hub (visible through the spoke gaps)
    const back = new THREE.CylinderGeometry(0.058, 0.05, 0.036, hi ? 40 : 24, 1);
    back.rotateX(Math.PI / 2);
    scaleUV(back, 0.36, 0.036);
    const backMesh = this.add(this.spinner, back, M.softTouch, true, 'hubBack');
    backMesh.position.z = -0.034;
  }

  // ------------------------------------------------------------------ buttons & satellites
  private buildControls(hi: boolean) {
    const M = this.M;
    const plateShape = (w: number, h: number, r: number) => {
      const s = new THREE.Shape();
      const x0 = -w / 2;
      const y0 = -h / 2;
      s.moveTo(x0 + r, y0);
      s.lineTo(x0 + w - r, y0);
      s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
      s.lineTo(x0 + w, y0 + h - r);
      s.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
      s.lineTo(x0 + r, y0 + h);
      s.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r);
      s.lineTo(x0, y0 + r);
      s.quadraticCurveTo(x0, y0, x0 + r, y0);
      return s;
    };
    const W = 0.064;
    const H = 0.034;
    for (const sx of [-1, 1]) {
      const icons = labelTexture(512, 272, (ctx, w, h) => drawSpokeIcons(ctx, w, h, sx < 0 ? 'left' : 'right'));
      fitTexture(icons, -W / 2, -H / 2, W, H);
      const mat = new THREE.MeshPhysicalMaterial({
        name: 'spokePanel',
        color: 0xffffff,
        map: icons,
        roughness: 0.22,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        emissive: new THREE.Color('#ffffff'),
        emissiveMap: icons,
        emissiveIntensity: 0.0,
        envMapIntensity: 0.8,
      });
      this.iconMats.push(mat);
      this.disposables.push(icons, mat);
      const g = new THREE.ExtrudeGeometry(plateShape(W, H, 0.007), { depth: 0.0015, bevelEnabled: true, bevelThickness: 0.0006, bevelSize: 0.0006, bevelSegments: 2, curveSegments: 10 });
      const plate = this.add(this.spinner, g, mat, true, 'spokePanel');
      plate.position.set(0.111 * sx, -0.011, 0.0047);
      plate.rotation.z = sx * 0.05;
      // scroll wheel (knurled) protruding through the panel
      const roller = new THREE.CylinderGeometry(0.0058, 0.0058, 0.0085, hi ? 36 : 20, 1);
      roller.rotateZ(Math.PI / 2);
      scaleUV(roller, 0.045, 0.011);
      const rm = this.add(this.spinner, roller, M.darkAlu, true, 'roller');
      rm.position.set((0.111 + 0.0215) * sx, -0.011, 0.0022);
      // fine knurling ridges
      const ridges = new THREE.CylinderGeometry(0.0061, 0.0061, 0.0072, 40, 1, true);
      ridges.rotateZ(Math.PI / 2);
      const ridgeMesh = this.add(this.spinner, ridges, M.rubber, true, 'rollerGrip');
      ridgeMesh.position.copy(rm.position);
      ridgeMesh.scale.set(1, 1, 1);
    }

    // Satellite pods (drive select left, engine start/stop right)
    const podR = 0.0175;
    for (const sx of [-1, 1]) {
      const group = new THREE.Group();
      group.position.set(0.081 * sx, -0.083, 0.0);
      this.spinner.add(group);
      // pod body: short cylinder bridging to the spoke
      const body = new THREE.CylinderGeometry(podR + 0.003, podR + 0.004, 0.018, hi ? 48 : 24);
      body.rotateX(Math.PI / 2);
      scaleUV(body, 0.12, 0.018);
      const bm = this.add(group, body, M.pianoBlack, true, 'podBody');
      bm.position.z = -0.004;
      // bright ring
      const ring = new THREE.TorusGeometry(podR + 0.0012, 0.0016, 12, hi ? 64 : 32);
      scaleUV(ring, 0.12, 0.01);
      const rm = this.add(group, ring, M.brushedAlu, true, 'podRing');
      rm.position.z = 0.0052;
      // button face
      const face = new THREE.CylinderGeometry(podR - 0.0012, podR - 0.0005, 0.004, hi ? 48 : 24);
      face.rotateX(Math.PI / 2);
      // planar UV for the label on the cap
      planarCapUV(face, podR);
      let mat: THREE.MeshPhysicalMaterial;
      if (sx > 0) {
        const textOnly = labelTexture(256, 256, (ctx, w, h) => {
          ctx.fillStyle = '#000';
          ctx.fillRect(0, 0, w, h);
          ctx.fillStyle = '#ffffff';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.font = '600 30px "Barlow Condensed", "Liberation Sans Narrow", sans-serif';
          ctx.fillText('ENGINE', w / 2, h / 2 - 34);
          ctx.font = '700 40px "Barlow Condensed", "Liberation Sans Narrow", sans-serif';
          ctx.fillText('START', w / 2, h / 2 + 4);
          ctx.font = '600 30px "Barlow Condensed", "Liberation Sans Narrow", sans-serif';
          ctx.fillText('STOP', w / 2, h / 2 + 40);
        });
        mat = this.startButtonMat;
        // white lettering printed on the red cap
        const lettering = new THREE.MeshBasicMaterial({ map: textOnly, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, color: new THREE.Color(0.85, 0.85, 0.85) });
        const lg = new THREE.CircleGeometry(podR - 0.0016, 48);
        const lm = new THREE.Mesh(lg, lettering);
        lm.position.z = 0.0071;
        group.add(lm);
        this.disposables.push(textOnly, lettering, lg);
      } else {
        const tex = labelTexture(256, 256, (ctx, w, h) => drawDriveSelect(ctx, w, h));
        mat = new THREE.MeshPhysicalMaterial({ name: 'driveSelect', color: 0xffffff, map: tex, roughness: 0.25, clearcoat: 1, clearcoatRoughness: 0.05, emissive: new THREE.Color('#ffffff'), emissiveMap: tex, emissiveIntensity: 0 });
        this.iconMats.push(mat);
        this.disposables.push(tex, mat);
      }
      const fm = this.add(group, face, mat, true, sx > 0 ? 'startButton' : 'driveSelect');
      fm.position.z = 0.0049;
    }

  }

  // ------------------------------------------------------------------ paddles
  private buildPaddles(style: RimStyle) {
    const mat = style === 'performance' ? this.M.carbon : this.M.brushedAlu;
    for (const sx of [1, -1]) {
      const s = new THREE.Shape();
      const X = (x: number) => x * sx;
      s.moveTo(X(0.1), 0.03);
      s.bezierCurveTo(X(0.14), 0.036, X(0.18), 0.034, X(0.198), 0.018);
      s.bezierCurveTo(X(0.212), 0.0, X(0.21), -0.03, X(0.19), -0.046);
      s.bezierCurveTo(X(0.16), -0.052, X(0.12), -0.046, X(0.1), -0.038);
      s.lineTo(X(0.1), 0.03);
      const g = new THREE.ExtrudeGeometry(s, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.0016, bevelSize: 0.0016, bevelSegments: 3, curveSegments: 24 });
      const m = this.add(this.spinner, g, mat, true, sx > 0 ? 'paddleUp' : 'paddleDown');
      m.position.z = -0.042;
      // stem to the spoke back
      const stem = new THREE.BoxGeometry(0.03, 0.02, 0.024);
      const st = this.add(this.spinner, stem, this.M.softTouch, true, 'paddleStem');
      st.position.set(0.105 * sx, -0.008, -0.03);
    }
  }

  // ------------------------------------------------------------------ column & stalks (static)
  private buildColumn(hi: boolean) {
    const M = this.M;
    const shroud = new THREE.CylinderGeometry(0.05, 0.064, 0.24, hi ? 48 : 24, 1, true);
    shroud.rotateX(Math.PI / 2);
    scaleUV(shroud, 0.36, 0.24);
    const sm = this.add(this.column, shroud, M.softTouch, false, 'columnShroud');
    sm.position.z = -0.06 - 0.12;
    // stalks
    for (const sx of [-1, 1]) {
      const p = curve([
        [0.045 * sx, -0.004, -0.075],
        [0.1 * sx, -0.006, -0.07],
        [0.16 * sx, -0.012, -0.062],
      ]);
      const g = sweep(p, {
        segments: 40,
        radial: 14,
        caps: true,
        profile: (u, v, out) => {
          const r = 0.0052 - 0.0015 * u;
          return out.set(Math.cos(v * Math.PI * 2) * r * 1.4, Math.sin(v * Math.PI * 2) * r);
        },
      });
      this.add(this.column, g, M.softTouch, false, 'stalk');
      const tip = new THREE.CylinderGeometry(0.0062, 0.0062, 0.02, 20);
      tip.rotateZ(Math.PI / 2);
      scaleUV(tip, 0.04, 0.02);
      const tm = this.add(this.column, tip, M.darkAlu, false, 'stalkTip');
      tm.position.set(0.168 * sx, -0.0125, -0.061);
    }
  }

  /** Steering-wheel rotation in radians (+ = clockwise from the driver's view = turning right). */
  setAngle(rad: number): void {
    this.spinner.rotation.z = -(Number.isFinite(rad) ? rad : 0);
  }

  /** Backlight for button icons (0 = day, ~1 = night) and a breathing start button when the engine is off. */
  setBacklight(k: number, engineOn = true, time = 0): void {
    for (const m of this.iconMats) m.emissiveIntensity = 0.55 * k;
    this.startButtonMat.emissiveIntensity = engineOn ? 0.05 + 0.25 * k : 0.25 + 0.5 * (0.5 + 0.5 * Math.sin(time * 3));
  }

  dispose(): void {
    for (const d of this.disposables) d.dispose();
    this.root.removeFromParent();
  }
}

/** Planar UV for the front cap of a Z-aligned cylinder (button faces). */
function planarCapUV(geo: THREE.BufferGeometry, r: number) {
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) / (2 * r) + 0.5, pos.getY(i) / (2 * r) + 0.5);
  uv.needsUpdate = true;
}

function drawSpokeIcons(ctx: CanvasRenderingContext2D, w: number, h: number, side: 'left' | 'right') {
  // piano-black panel with printed (and backlit) white icons
  ctx.fillStyle = '#0a0a0b';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(255,255,255,0.07)';
  ctx.lineWidth = 3;
  // button split lines
  ctx.beginPath();
  ctx.moveTo(w * 0.62, h * 0.12);
  ctx.lineTo(w * 0.62, h * 0.88);
  ctx.moveTo(w * 0.06, h * 0.5);
  ctx.lineTo(w * 0.58, h * 0.5);
  ctx.stroke();
  ctx.fillStyle = '#e9edf2';
  ctx.strokeStyle = '#e9edf2';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const cx1 = w * 0.33;
  const cy1 = h * 0.27;
  const cy2 = h * 0.73;
  if (side === 'left') {
    // view / menu
    ctx.strokeRect(cx1 - 34, cy1 - 20, 68, 40);
    ctx.beginPath();
    ctx.moveTo(cx1 - 18, cy1);
    ctx.lineTo(cx1 + 18, cy1);
    ctx.stroke();
    // back arrow
    ctx.beginPath();
    ctx.moveTo(cx1 + 20, cy2 + 14);
    ctx.lineTo(cx1 - 14, cy2 + 14);
    ctx.arc(cx1 - 14, cy2, 14, Math.PI / 2, -Math.PI / 2, false);
    ctx.lineTo(cx1 + 20, cy2 - 14);
    ctx.moveTo(cx1 + 8, cy2 - 26);
    ctx.lineTo(cx1 + 22, cy2 - 14);
    ctx.lineTo(cx1 + 8, cy2 - 2);
    ctx.stroke();
  } else {
    // phone
    ctx.beginPath();
    ctx.moveTo(cx1 - 26, cy1 - 14);
    ctx.quadraticCurveTo(cx1 - 30, cy1 + 20, cx1 + 20, cy1 + 20);
    ctx.lineTo(cx1 + 26, cy1 + 10);
    ctx.lineTo(cx1 + 12, cy1 + 2);
    ctx.lineTo(cx1 + 4, cy1 + 9);
    ctx.quadraticCurveTo(cx1 - 12, cy1 + 2, cx1 - 14, cy1 - 8);
    ctx.lineTo(cx1 - 8, cy1 - 16);
    ctx.lineTo(cx1 - 16, cy1 - 28);
    ctx.closePath();
    ctx.fill();
    // voice
    ctx.beginPath();
    ctx.roundRect(cx1 - 9, cy2 - 26, 18, 32, 9);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(cx1, cy2 - 6, 20, 0.15 * Math.PI, 0.85 * Math.PI);
    ctx.moveTo(cx1, cy2 + 14);
    ctx.lineTo(cx1, cy2 + 26);
    ctx.stroke();
  }
  // roller marks
  ctx.fillStyle = '#e9edf2';
  ctx.font = '600 40px "Barlow Condensed", "Liberation Sans Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const rx = w * (side === 'left' ? 0.81 : 0.81);
  ctx.fillText(side === 'left' ? '▲' : '+', rx, h * 0.14);
  ctx.fillText(side === 'left' ? '▼' : '–', rx, h * 0.88);
}

function drawDriveSelect(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#0a0a0b';
  ctx.fillRect(0, 0, w, h);
  ctx.strokeStyle = '#eef1f5';
  ctx.fillStyle = '#eef1f5';
  ctx.lineWidth = 8;
  ctx.lineCap = 'round';
  // stylised car + mode waves
  ctx.beginPath();
  ctx.moveTo(w * 0.24, h * 0.52);
  ctx.quadraticCurveTo(w * 0.32, h * 0.38, w * 0.5, h * 0.37);
  ctx.quadraticCurveTo(w * 0.68, h * 0.38, w * 0.76, h * 0.52);
  ctx.lineTo(w * 0.24, h * 0.52);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(w * 0.34, h * 0.56, 12, 0, Math.PI * 2);
  ctx.arc(w * 0.66, h * 0.56, 12, 0, Math.PI * 2);
  ctx.fill();
  ctx.font = '600 34px "Barlow Condensed", "Liberation Sans Narrow", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('MODE', w / 2, h * 0.8);
}
