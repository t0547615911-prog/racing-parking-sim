/**
 * The cabin shell around the driver: dashboard, instrument cowl + display, the monoposto arc,
 * vents, centre stack, A-pillars, windscreen (with ceramic frit), headliner, sun visors, mirrors,
 * door card, side glass, and the painted bonnet / wing crests visible through the windscreen.
 *
 * Built in CABIN coordinates: origin on the car centre-line at the driver's eye height and eye Z;
 * the driver's eye is at (EYE_X, 0, 0). PremiumCockpit offsets this group by -EYE_X so that the
 * cockpit root keeps the game's convention (origin = eye).
 */
import * as THREE from 'three';
import type { CockpitMaterials } from '../materials/library';
import type { QualityLevel } from '../types';
import { clamp01, curve, roundedRectProfile, smoothstep, surface, sweep } from '../geometry/sweep';
import { labelTexture, scaleUV } from './SteeringWheel';

/** Driver eye in cabin coordinates (left-hand drive). Matches racing-parking-sim (CX = 0.37). */
export const EYE_X = -0.37;
export const EYE = new THREE.Vector3(EYE_X, 0, 0);

const HALF_W = 0.765;
const zBase = (x: number) => -1.1 + 0.09 * (x / HALF_W) ** 2; // windscreen base line (plan-view curve)
const zLip = (x: number) => -0.705 + 0.015 * (x / HALF_W) ** 2; // dash top rear lip

/** Dash profile control points (z, y) for a given x. Index constants mark material zones. */
const DASH_STITCH_T = 3;
const DASH_FACE_T = 7;
function dashProfile(x: number): THREE.Vector2[] {
  const zb = zBase(x);
  const zl = zLip(x);
  return [
    new THREE.Vector2(zb, -0.2),
    new THREE.Vector2(zb + 0.33 * (zl - zb), -0.2035),
    new THREE.Vector2(zb + 0.7 * (zl - zb), -0.2085),
    new THREE.Vector2(zl - 0.022, -0.2135),
    new THREE.Vector2(zl - 0.004, -0.222),
    new THREE.Vector2(zl + 0.002, -0.239),
    new THREE.Vector2(zl - 0.004, -0.256),
    new THREE.Vector2(zl - 0.02, -0.27), // undercut shadow gap
    new THREE.Vector2(zl - 0.014, -0.3),
    new THREE.Vector2(zl + 0.02, -0.38),
    new THREE.Vector2(zl + 0.075, -0.5),
    new THREE.Vector2(zl + 0.11, -0.565),
  ];
}
const DASH_N = 12;

/** Evaluate the dash surface at x and profile parameter t (0..1 uniform over control points). */
function dashAt(x: number, t: number, out: THREE.Vector3): THREE.Vector3 {
  const c = new THREE.SplineCurve(dashProfile(x));
  const p = c.getPoint(clamp01(t));
  return out.set(x, p.y, p.x);
}
function dashNormal(x: number, t: number): THREE.Vector3 {
  const e = 0.002;
  const a = dashAt(x - e, t, new THREE.Vector3());
  const b = dashAt(x + e, t, new THREE.Vector3());
  const c = dashAt(x, Math.max(0, t - 0.004), new THREE.Vector3());
  const d = dashAt(x, Math.min(1, t + 0.004), new THREE.Vector3());
  const n = new THREE.Vector3().crossVectors(b.sub(a), d.sub(c)).normalize();
  // face the cabin
  const toEye = EYE.clone().sub(dashAt(x, t, new THREE.Vector3()));
  if (n.dot(toEye) < 0) n.negate();
  return n;
}
/** Dash top height at a plan position (for things sitting on it). */
export function dashTopY(x: number, z: number): number {
  const zb = zBase(x);
  const zl = zLip(x);
  const k = clamp01((z - zb) / (zl - 0.022 - zb));
  return -0.2 - 0.0135 * k;
}

export interface CabinBuild {
  group: THREE.Group;
  /** Static meshes for the AO bake (opaque). */
  staticMeshes: THREE.Mesh[];
  /** Mirror surfaces to be fed by render targets. */
  mirrors: Array<{ mesh: THREE.Mesh; width: number; height: number; kind: 'rear' | 'side-left' }>;
  /** Plane that shows the instrument display. */
  displayMesh: THREE.Mesh;
  displayAnchor: THREE.Object3D;
  /** Small displays in the vent centres (temperature). */
  ventDisplays: THREE.MeshBasicMaterial[];
  /** Materials for backlit labels (emissive at night). */
  backlit: THREE.MeshPhysicalMaterial[];
  disposables: Array<{ dispose(): void }>;
}

export function buildCabin(M: CockpitMaterials, quality: QualityLevel): CabinBuild {
  const hi = quality === 'high' || quality === 'ultra';
  const low = quality === 'low';
  const group = new THREE.Group();
  group.name = 'cabin';
  const out: CabinBuild = {
    group,
    staticMeshes: [],
    mirrors: [],
    displayMesh: null as unknown as THREE.Mesh,
    displayAnchor: new THREE.Object3D(),
    ventDisplays: [],
    backlit: [],
    disposables: [],
  };
  const add = (geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], name: string, parent: THREE.Object3D = group, opaque = true) => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = opaque;
    m.receiveShadow = true;
    parent.add(m);
    if (opaque) out.staticMeshes.push(m);
    out.disposables.push(geo);
    return m;
  };
  const R = (n: number) => Math.max(4, Math.round(n * (hi ? 1 : low ? 0.45 : 0.7)));

  // =============================================================== dashboard
  {
    const nu = R(150);
    const segRows = R(9);
    const nv = (DASH_N - 1) * segRows;
    const curves: THREE.SplineCurve[] = [];
    for (let i = 0; i <= nu; i++) curves.push(new THREE.SplineCurve(dashProfile(-HALF_W + (2 * HALF_W * i) / nu)));
    const geo = surface(
      (u, v, o) => {
        const i = Math.round(u * nu);
        const p = curves[i].getPoint(v);
        o.set(-HALF_W + 2 * HALF_W * u, p.y, p.x);
      },
      { nu, nv, facePoint: EYE },
    );
    // groups by row (v): top leather until the face, then soft-touch
    const rowsTop = DASH_FACE_T * segRows;
    const perRow = nu * 6;
    geo.addGroup(0, rowsTop * perRow, 0);
    geo.addGroup(rowsTop * perRow, (nv - rowsTop) * perRow, 1);
    add(geo, [M.leather, M.softTouch], 'dash');

    // twin-needle contrast stitching along the dash top, parallel to the lip
    const stitchXs: number[] = [];
    for (let x = -HALF_W + 0.03; x <= HALF_W - 0.03; x += 0.0045) stitchXs.push(x);
    out.disposables.push(stitchRow(group, M, stitchXs.length * 2, (k, pos, dir, nrm) => {
      const x = stitchXs[k >> 1];
      const row = k & 1;
      const t = (DASH_STITCH_T + 0.55 + row * 0.18) / (DASH_N - 1);
      dashAt(x, t, pos);
      nrm.copy(dashNormal(x, t));
      pos.addScaledVector(nrm, 0.0004);
      dir.set(1, 0, 0);
    }, hi));

    // passenger-side carbon inlay band + aluminium edge lines
    const t0 = 7.35 / (DASH_N - 1);
    const t1 = 8.7 / (DASH_N - 1);
    const xa = 0.17;
    const xb = 0.715;
    const inlay = surface(
      (u, v, o) => {
        const x = THREE.MathUtils.lerp(xa, xb, u);
        const t = THREE.MathUtils.lerp(t0, t1, v);
        dashAt(x, t, o).addScaledVector(dashNormal(x, t), 0.0028);
      },
      { nu: R(60), nv: R(10), facePoint: EYE },
    );
    add(inlay, M.carbon, 'dashInlay');
    for (const t of [t0, t1]) {
      const pts: Array<[number, number, number]> = [];
      for (let x = xa - 0.004; x <= xb + 0.004; x += 0.03) {
        const p = dashAt(x, t, new THREE.Vector3()).addScaledVector(dashNormal(x, t), 0.003);
        pts.push([p.x, p.y, p.z]);
      }
      const g = sweep(curve(pts), { segments: R(80), radial: 8, caps: true, profile: roundedRectProfile(0.0042, 0.0022, 0.001), upAt: (u, p) => dashNormal(p.x, t) });
      add(g, M.brushedAlu, 'inlayEdge');
    }
  }

  // =============================================================== instrument cowl
  {
    const cx = EYE_X;
    const halfW = 0.192;
    const nu = R(96);
    const nv = R(64);
    const prof = (u: number) => {
      // u in -1..1 across; cheeks fall steeply to the dash top at the ends
      const env = 1 - Math.pow(smoothstep(0.8, 1.0, Math.abs(u)), 1.2);
      const lipZ = -0.731 - 0.012 * u * u;
      const pts = [
        [-0.935, null],
        [-0.905, -0.148],
        [-0.865, -0.1],
        [-0.81, -0.0835],
        [-0.765, -0.0815],
        [lipZ - 0.004, -0.0865],
        [lipZ, -0.0965],
        [lipZ - 0.008, -0.1035],
        [-0.77, -0.1055],
        [-0.8, -0.104],
      ] as Array<[number, number | null]>;
      return pts.map(([z, y]) => {
        const x = cx + u * halfW;
        const base = dashTopY(x, z) + 0.001;
        const yy = y === null ? base : base + (y - base) * env;
        return new THREE.Vector2(z, yy);
      });
    };
    const curves: THREE.SplineCurve[] = [];
    for (let i = 0; i <= nu; i++) curves.push(new THREE.SplineCurve(prof(-1 + (2 * i) / nu)));
    const geo = surface(
      (u, v, o) => {
        const p = curves[Math.round(u * nu)].getPoint(v);
        o.set(cx + (-1 + 2 * u) * halfW, p.y, p.x);
      },
      { nu, nv, facePoint: new THREE.Vector3(EYE_X, 0.1, 0) },
    );
    add(geo, M.leather, 'cowl');
    // stitching along the cowl lip
    const n = Math.floor((2 * halfW * 0.8) / 0.0042);
    out.disposables.push(stitchRow(group, M, n, (k, pos, dir, nrm) => {
      const u = -0.8 + (1.6 * k) / n;
      const c = new THREE.SplineCurve(prof(u));
      const tt = 5.35 / 9;
      const p = c.getPoint(tt);
      pos.set(cx + u * halfW, p.y, p.x);
      const p2 = c.getPoint(tt + 0.01);
      const tan = new THREE.Vector3(0, p2.y - p.y, p2.x - p.x);
      nrm.set(0, tan.z, -tan.y).normalize();
      if (nrm.y < 0) nrm.negate();
      pos.addScaledVector(nrm, 0.0005);
      dir.set(1, 0, 0);
    }, hi));

    // display housing: back wall + bezel + screen + glass
    const anchor = out.displayAnchor;
    anchor.position.set(cx, -0.156, -0.792);
    anchor.rotation.x = -0.2;
    group.add(anchor);
    const W = 0.292;
    const H = 0.1095;
    const back = new THREE.BoxGeometry(W + 0.014, H + 0.03, 0.02);
    const bm = add(back, M.softTouch, 'displayBack', anchor);
    bm.position.z = -0.016;
    const bezelShape = new THREE.Shape();
    rrect(bezelShape, W + 0.016, H + 0.016, 0.008);
    const hole = new THREE.Path();
    rrect(hole, W, H, 0.004);
    bezelShape.holes.push(hole);
    const bezel = new THREE.ExtrudeGeometry(bezelShape, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.0015, bevelSize: 0.0015, bevelSegments: 2, curveSegments: 10 });
    add(bezel, M.pianoBlack, 'displayBezel', anchor).position.z = -0.004;
    const screen = new THREE.PlaneGeometry(W, H);
    const screenMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(1, 1, 1), toneMapped: true });
    const sm = new THREE.Mesh(screen, screenMat);
    sm.name = 'display';
    sm.position.z = 0.0002;
    anchor.add(sm);
    out.displayMesh = sm;
    out.disposables.push(screen, screenMat);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(W + 0.006, H + 0.006), M.screenGlass);
    glass.position.z = 0.0022;
    glass.name = 'displayGlass';
    anchor.add(glass);
    out.disposables.push(glass.geometry);
  }

  // =============================================================== monoposto arc
  {
    const zr = (x: number) => zLip(x) - 0.006;
    const path = curve([
      [-0.752, -0.262, zr(-0.752)],
      [-0.66, -0.262, zr(-0.66)],
      [-0.55, -0.262, zr(-0.55)],
      [-0.37, -0.262, zr(-0.37)],
      [-0.21, -0.262, zr(-0.21)],
      [-0.158, -0.268, zr(-0.158) + 0.002],
      [-0.134, -0.3, -0.699],
      [-0.129, -0.37, -0.668],
      [-0.127, -0.45, -0.632],
      [-0.125, -0.52, -0.58],
      [-0.123, -0.57, -0.49],
      [-0.121, -0.592, -0.36],
      [-0.12, -0.597, -0.18],
    ]);
    path.curveType = 'centripetal';
    const upAt = (_u: number, p: THREE.Vector3) => EYE.clone().add(new THREE.Vector3(0, 0.15, 0)).sub(p).normalize();
    const g = sweep(path, { segments: R(220), radial: R(20), caps: true, profile: roundedRectProfile(0.03, 0.019, 0.0075), upAt });
    add(g, M.carbon, 'monoposto');
    // aluminium accent on the driver-facing edge
    const acc = sweep(path, {
      segments: R(220),
      radial: 10,
      caps: true,
      profile: (u, v, o) => {
        roundedRectProfile(0.0042, 0.0042, 0.0016)(u, v, o);
        return o.set(o.x - 0.0158, o.y + 0.0055);
      },
      upAt,
    });
    add(acc, M.brushedAlu, 'monopostoAccent');
    // ambient light line along the lower edge (visible at dusk / night)
    const amb = sweep(path, {
      segments: R(220),
      radial: 8,
      caps: true,
      profile: (u, v, o) => {
        roundedRectProfile(0.0022, 0.002, 0.0009)(u, v, o);
        return o.set(o.x + 0.0158, o.y + 0.004);
      },
      upAt,
    });
    const ambMesh = new THREE.Mesh(amb, M.ambientLed);
    ambMesh.name = 'monopostoLed';
    group.add(ambMesh);
    out.disposables.push(amb);
  }

  // =============================================================== vents
  const ventAt = (x: number, y: number, r: number, name: string) => {
    // find the dash face z at this x/y (search t)
    let best = 0;
    let bestD = 9;
    const p = new THREE.Vector3();
    for (let t = DASH_FACE_T / (DASH_N - 1) - 0.1; t < 1; t += 0.005) {
      dashAt(x, t, p);
      const d = Math.abs(p.y - y);
      if (d < bestD) {
        bestD = d;
        best = t;
      }
    }
    dashAt(x, best, p);
    const n = dashNormal(x, best);
    const v = createVent(r, M, hi, out);
    v.position.copy(p).addScaledVector(n, 0.012);
    v.lookAt(v.position.clone().add(n.clone().lerp(new THREE.Vector3(0, 0.08, 1), 0.5).normalize()));
    v.name = name;
    group.add(v);
    return v;
  };
  ventAt(-0.665, -0.305, 0.041, 'ventDoorL');
  ventAt(0.685, -0.305, 0.041, 'ventDoorR');

  // =============================================================== centre stack
  {
    const stack = new THREE.Group();
    stack.name = 'centreStack';
    stack.position.set(0.04, -0.41, -0.676);
    stack.rotation.x = -0.36;
    group.add(stack);
    const s = new THREE.Shape();
    rrect(s, 0.27, 0.27, 0.03);
    const g = new THREE.ExtrudeGeometry(s, { depth: 0.02, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: hi ? 5 : 3, curveSegments: 12 });
    add(g, M.softTouch, 'stackBody', stack).position.z = -0.03;
    // two turbine vents at the top
    for (const vx of [-0.062, 0.062]) {
      const v = createVent(0.04, M, hi, out);
      v.position.set(vx, 0.075, 0.004);
      stack.add(v);
    }
    // piano-black control strip with labels and aluminium toggle switches
    const strip = new THREE.Shape();
    rrect(strip, 0.24, 0.07, 0.012);
    const sg = new THREE.ExtrudeGeometry(strip, { depth: 0.002, bevelEnabled: true, bevelThickness: 0.001, bevelSize: 0.001, bevelSegments: 2, curveSegments: 8 });
    const labels = labelTexture(1024, 300, (ctx, w, h) => drawStackLabels(ctx, w, h));
    labels.repeat.set(1 / 0.24, 1 / 0.07);
    labels.offset.set(0.5, 0.5);
    const stripMat = new THREE.MeshPhysicalMaterial({
      name: 'stackStrip', color: 0xffffff, map: labels, roughness: 0.2, clearcoat: 1, clearcoatRoughness: 0.03,
      emissive: new THREE.Color('#ffffff'), emissiveMap: labels, emissiveIntensity: 0, envMapIntensity: 0.8,
    });
    out.backlit.push(stripMat);
    out.disposables.push(labels, stripMat);
    add(sg, stripMat, 'stackStrip', stack).position.set(0, -0.032, 0.0);
    for (let i = 0; i < 4; i++) {
      const tg = toggleSwitch(M, out, hi);
      tg.position.set(-0.084 + i * 0.056, -0.042, 0.004);
      stack.add(tg);
    }
    // lower row: hazard + small buttons
    const haz = new THREE.CylinderGeometry(0.009, 0.0095, 0.006, 24);
    haz.rotateX(Math.PI / 2);
    scaleUV(haz, 0.06, 0.006);
    add(haz, M.redButton, 'hazard', stack).position.set(0, -0.098, 0.004);
    for (const bx of [-0.08, -0.045, 0.045, 0.08]) {
      const b = new THREE.BoxGeometry(0.026, 0.012, 0.006);
      add(b, M.pianoBlack, 'stackButton', stack).position.set(bx, -0.098, 0.002);
    }
  }

  // =============================================================== centre console (tunnel)
  {
    const nu = R(30);
    const nv = R(40);
    const geo = surface(
      (u, v, o) => {
        // v along the tunnel (front → back), u across (profile: side wall, top, side wall)
        const z = THREE.MathUtils.lerp(-0.55, 0.35, v);
        const topY = -0.585 + 0.03 * smoothstep(-0.55, -0.3, z) - 0.015 * smoothstep(0.1, 0.35, z);
        const halfW = 0.135 + 0.02 * smoothstep(-0.2, 0.2, z);
        const a = (u * 2 - 1) * Math.PI * 0.5; // -90..90°
        const x = 0.02 + Math.sin(a) * halfW;
        const y = topY - (1 - Math.cos(a)) * 0.18 * (Math.abs(a) > 1.2 ? 1 : 0.15);
        o.set(x, y, z);
      },
      { nu, nv, facePoint: new THREE.Vector3(0.02, 0.5, 0) },
    );
    add(geo, M.softTouch, 'console');
    // carbon top plate with gear selector + rotary controller
    const plate = new THREE.Shape();
    rrect(plate, 0.2, 0.42, 0.04);
    const pg = new THREE.ExtrudeGeometry(plate, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 12 });
    const pm = add(pg, M.carbon, 'consolePlate');
    pm.rotation.x = -Math.PI / 2 + 0.035;
    pm.position.set(0.02, -0.57, -0.2);
    // aircraft-throttle style gear selector
    const lever = new THREE.Group();
    lever.position.set(0.02, -0.565, -0.24);
    group.add(lever);
    const handle = new THREE.Shape();
    handle.moveTo(-0.035, 0);
    handle.lineTo(0.035, 0);
    handle.bezierCurveTo(0.04, 0.03, 0.035, 0.07, 0.02, 0.085);
    handle.lineTo(-0.02, 0.085);
    handle.bezierCurveTo(-0.035, 0.07, -0.04, 0.03, -0.035, 0);
    const hg = new THREE.ExtrudeGeometry(handle, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.006, bevelSegments: 4, curveSegments: 16 });
    const hm = add(hg, M.leather, 'gearLever', lever);
    hm.rotation.y = Math.PI / 2;
    hm.position.set(-0.02, 0.0, 0.0);
    const grip = new THREE.BoxGeometry(0.06, 0.012, 0.05);
    add(grip, M.brushedAlu, 'gearLeverTop', lever).position.set(0, 0.092, 0);
    const knob = new THREE.CylinderGeometry(0.03, 0.032, 0.022, 48);
    scaleUV(knob, 0.19, 0.022);
    add(knob, M.brushedAlu, 'rotary').position.set(0.02, -0.555, -0.1);
    // armrest
    const arm = new THREE.Shape();
    rrect(arm, 0.22, 0.3, 0.06);
    const ag = new THREE.ExtrudeGeometry(arm, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.018, bevelSegments: 6, curveSegments: 16 });
    const am = add(ag, M.leather, 'armrest');
    am.rotation.x = -Math.PI / 2;
    am.position.set(0.02, -0.56, 0.2);
  }

  // =============================================================== A-pillars, header, roof rails
  for (const s of [-1, 1]) {
    const p = curve([
      [s * 0.744, -0.205, -1.03],
      [s * 0.7, -0.02, -0.72],
      [s * 0.655, 0.105, -0.48],
      [s * 0.625, 0.153, -0.385],
    ]);
    const g = sweep(p, { segments: R(60), radial: R(20), caps: true, profile: roundedRectProfile(0.064, 0.048, 0.022), upAt: (_u, pt) => EYE.clone().sub(pt).normalize() });
    add(g, M.alcantara, s < 0 ? 'aPillarL' : 'aPillarR');
    const rail = curve([
      [s * 0.625, 0.153, -0.385],
      [s * 0.66, 0.15, -0.05],
      [s * 0.68, 0.13, 0.45],
    ]);
    const rg = sweep(rail, { segments: R(40), radial: R(16), caps: true, profile: roundedRectProfile(0.06, 0.04, 0.016), upAt: (_u, pt) => EYE.clone().sub(pt).normalize() });
    add(rg, M.alcantara, 'roofRail');
  }
  {
    const header = curve([
      [-0.64, 0.153, -0.385],
      [-0.3, 0.164, -0.4],
      [0, 0.167, -0.404],
      [0.3, 0.164, -0.4],
      [0.64, 0.153, -0.385],
    ]);
    const g = sweep(header, { segments: R(80), radial: R(16), caps: true, profile: roundedRectProfile(0.07, 0.032, 0.014), upAt: (_u, pt) => EYE.clone().sub(pt).normalize() });
    add(g, M.alcantara, 'header');
    // headliner
    const hl = surface(
      (u, v, o) => {
        const x = (u * 2 - 1) * 0.66;
        const z = THREE.MathUtils.lerp(-0.39, 0.6, v);
        o.set(x, 0.163 + 0.024 * (1 - (x / 0.7) ** 2) + 0.01 * smoothstep(-0.39, -0.15, z), z);
      },
      { nu: R(30), nv: R(24), facePoint: EYE },
    );
    add(hl, M.alcantara, 'headliner');
    // sun visors (stowed)
    for (const vx of [-0.375, 0.375]) {
      const sv = new THREE.Shape();
      rrect(sv, 0.38, 0.165, 0.035);
      const g2 = new THREE.ExtrudeGeometry(sv, { depth: 0.008, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.006, bevelSegments: 3, curveSegments: 12 });
      const m = add(g2, M.alcantara, 'sunVisor');
      m.rotation.x = Math.PI / 2 + 0.05;
      m.position.set(vx, 0.162, -0.27);
    }
    // overhead console
    const oc = new THREE.Shape();
    rrect(oc, 0.13, 0.08, 0.02);
    const og = new THREE.ExtrudeGeometry(oc, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.008, bevelSize: 0.008, bevelSegments: 3, curveSegments: 10 });
    const om = add(og, M.softTouch, 'overheadConsole');
    om.rotation.x = Math.PI / 2;
    om.position.set(0, 0.168, -0.3);
  }

  // =============================================================== windscreen (+ ceramic frit) & side glass
  {
    const ws = (u: number, v: number, o: THREE.Vector3) => {
      const halfB = 0.742;
      const halfT = 0.628;
      const x = (u * 2 - 1) * THREE.MathUtils.lerp(halfB, halfT, v);
      const zb = zBase(x) + 0.006;
      const zt = -0.392 + 0.03 * (x / 0.63) ** 2;
      const yb = -0.198;
      const yt = 0.162 - 0.01 * (x / 0.63) ** 2;
      // slight convex bow
      const bow = Math.sin(v * Math.PI) * 0.018;
      o.set(x, THREE.MathUtils.lerp(yb, yt, v) + bow * 0.5, THREE.MathUtils.lerp(zb, zt, v) - bow);
    };
    const g = surface(ws, { nu: R(24), nv: R(16), unitUV: true, facePoint: EYE });
    const glass = add(g, M.glass, 'windscreen', group, false);
    glass.renderOrder = 2;
    const frit = makeFritTexture();
    const fritMat = new THREE.MeshPhysicalMaterial({ name: 'frit', color: 0x050505, roughness: 0.35, transparent: true, alphaMap: frit, depthWrite: false, envMapIntensity: 0.5 });
    out.disposables.push(frit, fritMat);
    const fg = surface((u, v, o) => {
      ws(u, v, o);
      o.z += 0.002;
      o.y -= 0.0008;
    }, { nu: R(24), nv: R(16), unitUV: true, facePoint: EYE });
    const fm = add(fg, fritMat, 'windscreenFrit', group, false);
    fm.renderOrder = 1;

    for (const s of [-1, 1]) {
      const sg = surface(
        (u, v, o) => {
          const zFront = THREE.MathUtils.lerp(-0.99, -0.4, v);
          const z = THREE.MathUtils.lerp(zFront, 0.42, u);
          const y = THREE.MathUtils.lerp(-0.152, 0.142, v);
          o.set(s * (0.806 - 0.13 * v * v), y, z);
        },
        { nu: R(10), nv: R(8), facePoint: EYE },
      );
      const sm = add(sg, M.glass, 'sideGlass', group, false);
      sm.renderOrder = 2;
    }
  }

  // =============================================================== doors
  for (const s of [-1, 1]) {
    const nu = R(60);
    const ctrl = [
      [-0.818, -0.146],
      [-0.792, -0.139],
      [-0.762, -0.149],
      [-0.754, -0.172],
      [-0.759, -0.235],
      [-0.757, -0.33],
      [-0.733, -0.392],
      [-0.698, -0.408],
      [-0.694, -0.432],
      [-0.728, -0.462],
      [-0.765, -0.55],
      [-0.772, -0.7],
      [-0.766, -0.8],
    ];
    const segRows = R(7);
    const nv = (ctrl.length - 1) * segRows;
    const zA = -0.985;
    const zB = 0.42;
    const curves: THREE.SplineCurve[] = [];
    for (let i = 0; i <= nu; i++) {
      const z = THREE.MathUtils.lerp(zA, zB, i / nu);
      const arm = smoothstep(-0.72, -0.45, z) * (1 - smoothstep(0.25, 0.4, z));
      curves.push(
        new THREE.SplineCurve(
          ctrl.map(([x, y], k) => {
            // armrest bulge only along the middle of the door; sill tapers into the dash at the front
            const isArm = k >= 6 && k <= 9;
            const xx = isArm ? THREE.MathUtils.lerp(-0.759, x, arm) : x;
            return new THREE.Vector2(xx, y);
          }),
        ),
      );
    }
    const geo = surface(
      (u, v, o) => {
        const p = curves[Math.round(u * nu)].getPoint(v);
        o.set(s < 0 ? p.x : -p.x, p.y, THREE.MathUtils.lerp(zA, zB, u));
      },
      { nu, nv, facePoint: EYE.clone().setX(0) },
    );
    const perRow = nu * 6;
    geo.addGroup(0, 4 * segRows * perRow, 0); // sill: leather
    geo.addGroup(4 * segRows * perRow, 2 * segRows * perRow, 1); // upper panel: alcantara
    geo.addGroup(6 * segRows * perRow, 4 * segRows * perRow, 2); // armrest: leather perforated
    geo.addGroup(10 * segRows * perRow, (nv - 10 * segRows) * perRow, 3); // lower: soft-touch
    add(geo, [M.leather, M.alcantara, M.quilted, M.softTouch], s < 0 ? 'doorL' : 'doorR');

    // ambient LED line under the sill
    const led = curve([
      [s * 0.7535, -0.176, -0.93],
      [s * 0.7535, -0.177, -0.3],
      [s * 0.7535, -0.178, 0.3],
    ]);
    const lg = sweep(led, { segments: 30, radial: 8, caps: true, profile: roundedRectProfile(0.0022, 0.0022, 0.001), up: new THREE.Vector3(0, 1, 0) });
    const lm = new THREE.Mesh(lg, M.ambientLed);
    lm.name = 'ambientLed';
    group.add(lm);
    out.disposables.push(lg);

    // door release handle (brushed aluminium blade)
    const hp = curve([
      [s * 0.757, -0.265, -0.5],
      [s * 0.744, -0.262, -0.43],
      [s * 0.74, -0.262, -0.35],
    ]);
    const hg = sweep(hp, { segments: 30, radial: 12, caps: true, profile: roundedRectProfile(0.026, 0.008, 0.003), up: new THREE.Vector3(s, 0, 0) });
    add(hg, M.brushedAlu, 'doorHandle');
    // speaker grille
    const sp = new THREE.CircleGeometry(0.068, 48);
    const spm = add(sp, M.grille, 'speaker');
    spm.position.set(s * 0.766, -0.62, -0.72);
    spm.rotation.y = s * -Math.PI / 2;
    const spr = new THREE.TorusGeometry(0.069, 0.003, 10, 64);
    const sprm = add(spr, M.brushedAlu, 'speakerRing');
    sprm.position.copy(spm.position);
    sprm.rotation.y = s * -Math.PI / 2;
    // carbon inlay strip along the upper door panel
    const ci = surface(
      (u, v, o) => {
        const z = THREE.MathUtils.lerp(-0.86, -0.08, u);
        const y = THREE.MathUtils.lerp(-0.205, -0.235, v);
        o.set(s * 0.7535, y, z);
      },
      { nu: 4, nv: 2, facePoint: EYE.clone().setX(0) },
    );
    add(ci, M.carbon, 'doorInlay');
  }

  // =============================================================== mirrors
  {
    // interior rear-view mirror
    const rv = new THREE.Group();
    rv.name = 'rearViewMirror';
    rv.position.set(0.0, 0.094, -0.478);
    const nrm = new THREE.Vector3(-0.32, -0.082, 0.944).normalize();
    rv.lookAt(rv.position.clone().add(nrm));
    group.add(rv);
    const sh = new THREE.Shape();
    rrect(sh, 0.245, 0.068, 0.03);
    const hgeo = new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.006, bevelSegments: 4, curveSegments: 16 });
    add(hgeo, M.pianoBlack, 'rvHousing', rv).position.z = -0.024;
    const mg = new THREE.ShapeGeometry(roundedShape(0.236, 0.06, 0.026), 16);
    unitUVFromBounds(mg);
    const mmesh = new THREE.Mesh(mg, M.mirror);
    mmesh.name = 'rvMirror';
    mmesh.position.z = 0.0002;
    rv.add(mmesh);
    out.disposables.push(mg);
    out.mirrors.push({ mesh: mmesh, width: 0.236, height: 0.06, kind: 'rear' });
    // stem + sensor housing on the screen
    const stem = curve([
      [0, 0.104, -0.49],
      [0, 0.135, -0.465],
      [0, 0.155, -0.43],
    ]);
    add(sweep(stem, { segments: 12, radial: 10, caps: true, profile: (u, v, o) => o.set(Math.cos(v * 6.283) * 0.006, Math.sin(v * 6.283) * 0.006) }), M.pianoBlack, 'rvStem');
    const sensor = new THREE.Shape();
    rrect(sensor, 0.1, 0.05, 0.012);
    const sg = new THREE.ExtrudeGeometry(sensor, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.006, bevelSize: 0.005, bevelSegments: 3 });
    const sm = add(sg, M.softTouch, 'sensorHousing');
    sm.position.set(0, 0.148, -0.445);
    sm.rotation.x = -1.1;

    // left exterior mirror (visible through the side glass)
    const sideM = new THREE.Group();
    sideM.name = 'sideMirrorL';
    sideM.position.set(-0.99, -0.118, -0.74);
    const sn = new THREE.Vector3(0.343, 0.068, 0.937).normalize();
    sideM.lookAt(sideM.position.clone().add(sn));
    group.add(sideM);
    const ms = new THREE.Shape();
    ms.moveTo(-0.1, -0.04);
    ms.bezierCurveTo(-0.104, 0.01, -0.09, 0.05, -0.04, 0.052);
    ms.lineTo(0.06, 0.05);
    ms.bezierCurveTo(0.1, 0.045, 0.106, 0.0, 0.098, -0.035);
    ms.bezierCurveTo(0.09, -0.05, 0.05, -0.052, 0.0, -0.05);
    ms.lineTo(-0.06, -0.05);
    ms.bezierCurveTo(-0.09, -0.05, -0.1, -0.045, -0.1, -0.04);
    const housing = new THREE.ExtrudeGeometry(ms, { depth: 0.045, bevelEnabled: true, bevelThickness: 0.03, bevelSize: 0.008, bevelSegments: 6, curveSegments: 24 });
    const hm = add(housing, M.paint, 'sideMirrorHousing', sideM);
    hm.position.z = -0.045 - 0.03 - 0.004;
    const inner = new THREE.ExtrudeGeometry(ms, { depth: 0.004, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 2, curveSegments: 24 });
    add(inner, M.blackTrimExterior, 'sideMirrorFrame', sideM).position.z = -0.006;
    const glassShape = new THREE.Shape();
    const gpts = ms.getPoints(48).map((p) => p.clone().multiplyScalar(0.92));
    glassShape.setFromPoints(gpts);
    const smg = new THREE.ShapeGeometry(glassShape, 24);
    unitUVFromBounds(smg);
    const smm = new THREE.Mesh(smg, M.mirror);
    smm.name = 'sideMirrorGlass';
    smm.position.z = 0.0002;
    sideM.add(smm);
    out.disposables.push(smg);
    out.mirrors.push({ mesh: smm, width: 0.19, height: 0.098, kind: 'side-left' });
    // arm to the door
    const arm = curve([
      [-0.93, -0.13, -0.76],
      [-0.87, -0.152, -0.82],
      [-0.815, -0.158, -0.86],
    ]);
    add(sweep(arm, { segments: 16, radial: 12, caps: true, profile: roundedRectProfile(0.03, 0.014, 0.006), up: new THREE.Vector3(0, 1, 0) }), M.blackTrimExterior, 'sideMirrorArm');
  }

  // =============================================================== bonnet & front wings (exterior)
  {
    const nu = R(80);
    const nv = R(50);
    const geo = surface(
      (u, v, o) => {
        const x = (u * 2 - 1) * 0.98;
        const z = THREE.MathUtils.lerp(-1.1, -2.42, v);
        const t = (z + 1.1) / -1.32; // 0 at screen base → 1 at nose
        const ax = Math.abs(x);
        const centre = -0.212 - 0.12 * Math.pow(t, 1.25);
        const crest = Math.exp(-(((ax - 0.79) / 0.13) ** 2)) * (0.05 * Math.sin(Math.PI * Math.min(1, t * 1.15)) + 0.012);
        const crease = -0.004 * Math.exp(-(((ax - 0.36) / 0.03) ** 2)); // subtle shut-line crease
        const side = -0.42 * smoothstep(0.9, 0.99, ax);
        o.set(x, centre + crest + crease + side + 0.012 * (1 - (x / 0.98) ** 2), z);
      },
      { nu, nv, facePoint: new THREE.Vector3(0, 1.5, -1.5) },
    );
    add(geo, M.paint, 'bonnet');
    // dark cowl band where the screen meets the bonnet
    const cowl = surface(
      (u, v, o) => {
        const x = (u * 2 - 1) * 0.75;
        const z = zBase(x) + THREE.MathUtils.lerp(0.0, -0.06, v);
        o.set(x, -0.203 - 0.012 * v, z);
      },
      { nu: R(30), nv: 2, facePoint: new THREE.Vector3(0, 1, 0) },
    );
    add(cowl, M.blackTrimExterior, 'cowlPanel');
  }

  // =============================================================== floor & kick panels (for look-around)
  {
    const floor = new THREE.PlaneGeometry(1.6, 1.6);
    floor.rotateX(-Math.PI / 2);
    scaleUV(floor, 1.6, 1.6);
    const fm = add(floor, M.softTouch, 'floor');
    fm.position.set(0, -0.9, -0.4);
  }

  // shadows: big shells only receive (they'd self-shadow noisily at this scale)
  for (const m of out.staticMeshes) {
    if (/stitch|Led|display/i.test(m.name)) m.castShadow = false;
  }
  return out;
}

// --------------------------------------------------------------------------------------------
function rrect(s: THREE.Shape | THREE.Path, w: number, h: number, r: number) {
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
}
function roundedShape(w: number, h: number, r: number) {
  const s = new THREE.Shape();
  rrect(s, w, h, r);
  return s;
}
function unitUVFromBounds(g: THREE.BufferGeometry) {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const uv = g.getAttribute('uv') as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    uv.setXY(i, (pos.getX(i) - b.min.x) / (b.max.x - b.min.x), (pos.getY(i) - b.min.y) / (b.max.y - b.min.y));
  }
  uv.needsUpdate = true;
}

/** Instanced 3D stitches; `place` writes position, stitch direction and surface normal for index k. */
function stitchRow(
  parent: THREE.Object3D,
  M: CockpitMaterials,
  count: number,
  place: (k: number, pos: THREE.Vector3, dir: THREE.Vector3, nrm: THREE.Vector3) => void,
  hi: boolean,
): { dispose(): void } {
  const g = new THREE.CapsuleGeometry(hi ? 0.0005 : 0.0006, 0.0026, 2, hi ? 6 : 4);
  g.rotateZ(Math.PI / 2);
  const inst = new THREE.InstancedMesh(g, M.thread, count);
  inst.name = 'stitches';
  const pos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const nrm = new THREE.Vector3();
  const bin = new THREE.Vector3();
  const basis = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const m = new THREE.Matrix4();
  const sc = new THREE.Vector3(1, 1, 0.55);
  for (let k = 0; k < count; k++) {
    place(k, pos, dir, nrm);
    // project dir onto the tangent plane, then a slight diagonal
    dir.addScaledVector(nrm, -dir.dot(nrm)).normalize();
    bin.crossVectors(nrm, dir).normalize();
    dir.applyAxisAngle(nrm, 0.12);
    bin.crossVectors(nrm, dir).normalize();
    basis.makeBasis(dir, bin, nrm);
    q.setFromRotationMatrix(basis);
    m.compose(pos, q, sc);
    inst.setMatrixAt(k, m);
  }
  inst.instanceMatrix.needsUpdate = true;
  inst.castShadow = false;
  inst.receiveShadow = true;
  parent.add(inst);
  return { dispose: () => { g.dispose(); inst.dispose(); } };
}

/** Round "turbine" air vent facing +Z. */
function createVent(r: number, M: CockpitMaterials, hi: boolean, out: CabinBuild): THREE.Group {
  const g = new THREE.Group();
  const reg = (geo: THREE.BufferGeometry, mat: THREE.Material, name: string) => {
    const m = new THREE.Mesh(geo, mat);
    m.name = name;
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    out.staticMeshes.push(m);
    out.disposables.push(geo);
    return m;
  };
  const seg = hi ? 72 : 40;
  // bezel ring: lathe profile (outer lip + chamfer)
  const prof = [
    new THREE.Vector2(r * 0.9, -0.012),
    new THREE.Vector2(r * 0.9, 0.0),
    new THREE.Vector2(r * 0.93, 0.004),
    new THREE.Vector2(r * 1.02, 0.0055),
    new THREE.Vector2(r * 1.1, 0.003),
    new THREE.Vector2(r * 1.12, -0.004),
  ];
  const bez = new THREE.LatheGeometry(prof, seg);
  bez.rotateX(Math.PI / 2);
  scaleUV(bez, 2 * Math.PI * r, 0.03);
  reg(bez, M.brushedAlu, 'ventBezel');
  // throat (inside surface)
  const throat = new THREE.CylinderGeometry(r * 0.9, r * 0.86, 0.05, seg, 1, true);
  throat.rotateX(Math.PI / 2);
  throat.scale(-1, 1, 1); // inward normals
  throat.computeVertexNormals();
  scaleUV(throat, 2 * Math.PI * r, 0.05);
  reg(throat, M.softTouch, 'ventThroat').position.z = -0.025;
  const backDisc = new THREE.CircleGeometry(r * 0.87, seg);
  scaleUV(backDisc, 2 * r, 2 * r);
  reg(backDisc, M.rubber, 'ventBack').position.z = -0.045;
  // turbine blades
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const blade = new THREE.BoxGeometry(r * 0.6, 0.0016, 0.016);
    blade.translate(r * 0.55, 0, 0);
    blade.rotateX(0.62);
    blade.rotateZ(a);
    reg(blade, M.darkAlu, 'ventBlade').position.z = -0.012;
  }
  // centre hub with a tiny temperature display
  const hub = new THREE.CylinderGeometry(r * 0.32, r * 0.34, 0.02, seg);
  hub.rotateX(Math.PI / 2);
  scaleUV(hub, 2 * Math.PI * r * 0.33, 0.02);
  reg(hub, M.brushedAlu, 'ventHub').position.z = -0.004;
  const tex = labelTexture(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, w, h);
    ctx.fillStyle = '#f4f6fa';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '600 44px "Barlow Condensed", "Liberation Sans Narrow", sans-serif';
    ctx.fillText('21.0', w / 2, h / 2 + 2);
    ctx.font = '500 18px "Barlow", sans-serif';
    ctx.fillText('°C', w / 2 + 40, h / 2 - 16);
  });
  const dm = new THREE.MeshBasicMaterial({ map: tex, color: new THREE.Color(0.85, 0.85, 0.85) });
  const disc = new THREE.Mesh(new THREE.CircleGeometry(r * 0.26, seg), dm);
  disc.position.z = 0.0062;
  g.add(disc);
  out.ventDisplays.push(dm);
  out.disposables.push(tex, dm, disc.geometry);
  return g;
}

function toggleSwitch(M: CockpitMaterials, out: CabinBuild, hi: boolean): THREE.Group {
  const g = new THREE.Group();
  const reg = (geo: THREE.BufferGeometry, mat: THREE.Material) => {
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
    out.staticMeshes.push(m);
    out.disposables.push(geo);
    return m;
  };
  const base = new THREE.Shape();
  rrect(base, 0.03, 0.026, 0.006);
  const hole = new THREE.Path();
  rrect(hole, 0.014, 0.012, 0.003);
  base.holes.push(hole);
  reg(new THREE.ExtrudeGeometry(base, { depth: 0.003, bevelEnabled: true, bevelThickness: 0.0012, bevelSize: 0.0012, bevelSegments: 2, curveSegments: 8 }), M.brushedAlu);
  const lever = new THREE.Group();
  lever.rotation.x = 0.45;
  lever.position.z = 0.002;
  g.add(lever);
  const lg = new THREE.CylinderGeometry(0.0034, 0.0045, 0.026, hi ? 20 : 12);
  lg.translate(0, -0.013, 0);
  lg.rotateX(-Math.PI / 2 + 0.25);
  scaleUV(lg, 0.025, 0.026);
  const lm = new THREE.Mesh(lg, M.chrome);
  lm.castShadow = true;
  lever.add(lm);
  out.staticMeshes.push(lm);
  out.disposables.push(lg);
  const tip = new THREE.SphereGeometry(0.0052, hi ? 20 : 12, hi ? 14 : 8);
  tip.scale(1.25, 0.8, 1);
  const tm = new THREE.Mesh(tip, M.chrome);
  tm.position.set(0, 0.002, 0.026);
  lever.add(tm);
  out.staticMeshes.push(tm);
  out.disposables.push(tip);
  return g;
}

function drawStackLabels(ctx: CanvasRenderingContext2D, w: number, h: number) {
  ctx.fillStyle = '#08080a';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#dfe3ea';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '600 34px "Barlow Condensed", "Liberation Sans Narrow", sans-serif';
  const labels = ['ESC', 'SPORT', 'LIFT', 'EXHAUST'];
  labels.forEach((l, i) => ctx.fillText(l, w * (0.15 + i * 0.233), h * 0.2));
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 2;
  for (let i = 1; i < 4; i++) {
    ctx.beginPath();
    ctx.moveTo(w * (0.15 + (i - 0.5) * 0.233), h * 0.12);
    ctx.lineTo(w * (0.15 + (i - 0.5) * 0.233), h * 0.88);
    ctx.stroke();
  }
}

/** Windscreen alpha map: ceramic frit border with dot-matrix fade + tinted shade band at the top. */
function makeFritTexture(): THREE.CanvasTexture {
  const W = 2048;
  const H = 1024;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, W, H);
  // canvas y=0 is top (v=1 after flipY) → top of the screen
  const solid = 0.016;
  const fade = 0.022;
  const dot = 6;
  for (let y = 0; y < H; y += dot) {
    for (let x = 0; x < W; x += dot) {
      const u = x / W;
      const v = 1 - y / H;
      const d = Math.min(u, 1 - u, v * 1.6, (1 - v) * 0.9);
      let a = 0;
      if (d < solid) a = 1;
      else if (d < solid + fade) a = 1 - (d - solid) / fade;
      if (a <= 0) continue;
      ctx.fillStyle = '#fff';
      if (a >= 1) ctx.fillRect(x, y, dot, dot);
      else {
        ctx.beginPath();
        ctx.arc(x + dot / 2, y + dot / 2, (dot / 2) * Math.sqrt(a), 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  // shade band
  const grad = ctx.createLinearGradient(0, 0, 0, H * 0.22);
  grad.addColorStop(0, 'rgba(255,255,255,0.55)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.globalCompositeOperation = 'lighten';
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H * 0.22);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.NoColorSpace;
  t.anisotropy = 8;
  return t;
}
