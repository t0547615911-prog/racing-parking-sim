/**
 * First-person cockpit (Agent 3). Origin = driver's eye, forward = -Z.
 * Left-hand-drive: car centreline at x = +0.37.
 */
import * as THREE from 'three';
import type { GraphicsQuality } from '../types';
import type { CockpitRig } from '../contracts';

const CX = 0.37; // car centreline x relative to the eye

function drawGauges(ctx: CanvasRenderingContext2D, speed: number, rpm: number, gear: string) {
  const W = 512, H = 192;
  ctx.clearRect(0, 0, W, H);
  ctx.fillStyle = '#05070a';
  ctx.fillRect(0, 0, W, H);
  const dial = (cx: number, max: number, val: number, label: string, majors: number, red: number, fmt: (v: number) => string) => {
    const cy = 98, r = 84;
    const a0 = Math.PI * 0.75, a1 = Math.PI * 2.25;
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#1e2a36';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();
    // red zone
    if (red < max) {
      ctx.strokeStyle = '#c0262d';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 8, a0 + ((a1 - a0) * red) / max, a1);
      ctx.stroke();
    }
    // ticks
    ctx.fillStyle = '#cfe8ff';
    ctx.font = 'bold 15px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= majors * 2; i++) {
      const v = (max * i) / (majors * 2);
      const a = a0 + ((a1 - a0) * v) / max;
      const major = i % 2 === 0;
      ctx.strokeStyle = v >= red ? '#ff4a50' : '#9fd2ff';
      ctx.lineWidth = major ? 3 : 1.5;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
      ctx.lineTo(cx + Math.cos(a) * (r - (major ? 16 : 10)), cy + Math.sin(a) * (r - (major ? 16 : 10)));
      ctx.stroke();
      if (major) ctx.fillText(fmt(v), cx + Math.cos(a) * (r - 30), cy + Math.sin(a) * (r - 30));
    }
    // needle
    const a = a0 + ((a1 - a0) * Math.min(Math.max(val, 0), max)) / max;
    ctx.strokeStyle = '#ff5a1f';
    ctx.lineWidth = 4;
    ctx.shadowColor = '#ff5a1f';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.moveTo(cx - Math.cos(a) * 10, cy - Math.sin(a) * 10);
    ctx.lineTo(cx + Math.cos(a) * (r - 12), cy + Math.sin(a) * (r - 12));
    ctx.stroke();
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#2a3440';
    ctx.beginPath();
    ctx.arc(cx, cy, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#7fb6e6';
    ctx.font = '12px sans-serif';
    ctx.fillText(label, cx, cy + 44);
  };
  dial(96, 260, speed, 'km/h', 6, 999, (v) => String(Math.round(v)));
  dial(416, 8000, rpm, 'x1000 rpm', 4, 6500, (v) => String(Math.round(v / 1000)));
  // centre: digital speed + gear
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#e8f4ff';
  ctx.font = 'bold 44px sans-serif';
  ctx.fillText(String(Math.round(speed)), 256, 78);
  ctx.fillStyle = '#6f93b3';
  ctx.font = '13px sans-serif';
  ctx.fillText('km/h', 256, 106);
  ctx.strokeStyle = '#2b3d50';
  ctx.lineWidth = 2;
  ctx.strokeRect(234, 120, 44, 44);
  ctx.fillStyle = gear === 'R' ? '#ff5a5a' : '#7dffb0';
  ctx.font = 'bold 32px sans-serif';
  ctx.fillText(gear, 256, 143);
}

export function createCockpit(quality: GraphicsQuality): CockpitRig {
  const root = new THREE.Group();
  root.name = 'cockpit';
  const seg = quality === 'low' ? 0.5 : 1;

  const dashMat = new THREE.MeshStandardMaterial({ color: '#1a1b1e', roughness: 0.92, metalness: 0 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#2b2d31', roughness: 0.7, metalness: 0.1 });
  const accentMat = new THREE.MeshStandardMaterial({ color: '#8d939b', roughness: 0.3, metalness: 0.9 });
  const leatherMat = new THREE.MeshStandardMaterial({ color: '#141414', roughness: 0.62 });
  const paintMat = new THREE.MeshPhysicalMaterial({ color: '#8c0f18', metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06 });
  const mirrorMat = new THREE.MeshStandardMaterial({ color: '#9aa4ad', metalness: 1, roughness: 0.08 });
  const screenMat = new THREE.MeshBasicMaterial({ color: '#0d2236' });

  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, rx = 0) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.x = rx;
    root.add(m);
    return m;
  };
  const beam = (a: THREE.Vector3, b: THREE.Vector3, w: number, d: number, mat: THREE.Material) => {
    const len = a.distanceTo(b);
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, d, len), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.lookAt(b);
    root.add(m);
    return m;
  };

  // ---- dashboard (top ~ -0.22, driver face at z ~ -0.78)
  box(1.9, 0.24, 0.16, 0.2, -0.34, -0.86, dashMat); // upper dash block
  box(1.9, 0.03, 0.2, 0.2, -0.235, -0.82, trimMat); // soft-touch top lip
  box(1.9, 0.1, 0.25, 0.2, -0.25, -1.0, dashMat, -0.28); // slope to windshield base
  box(1.9, 0.2, 0.22, 0.2, -0.55, -0.74, dashMat); // lower dash / knee area
  box(1.9, 0.015, 0.02, 0.2, -0.455, -0.775, accentMat); // chrome strip
  // cluster binnacle (hood over gauges)
  const hood = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.2, Math.round(20 * seg) + 4, 1, true, -Math.PI / 2, Math.PI), dashMat);
  hood.rotation.z = Math.PI / 2;
  hood.rotation.y = Math.PI / 2;
  hood.scale.set(1, 1, 0.35);
  hood.position.set(0, -0.2, -0.77);
  hood.material = dashMat;
  root.add(hood);
  const hoodCap = box(0.48, 0.02, 0.2, 0, -0.13, -0.77, dashMat);
  hoodCap.rotation.x = -0.15;

  // ---- instrument cluster
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 192;
  const gctx = canvas.getContext('2d')!;
  drawGauges(gctx, 0, 800, 'N');
  const gaugeTex = new THREE.CanvasTexture(canvas);
  gaugeTex.colorSpace = THREE.SRGBColorSpace;
  gaugeTex.anisotropy = 4;
  const gaugeMat = new THREE.MeshBasicMaterial({ map: gaugeTex, toneMapped: false, color: '#d8e6f2' });
  const cluster = new THREE.Mesh(new THREE.PlaneGeometry(0.4, 0.15), gaugeMat);
  cluster.position.set(0, -0.245, -0.765);
  cluster.rotation.x = -0.3;
  root.add(cluster);

  // ---- centre screen + vents
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.15), screenMat);
  screen.position.set(CX, -0.32, -0.775);
  screen.rotation.x = -0.25;
  root.add(screen);
  box(0.27, 0.16, 0.012, CX, -0.32, -0.779, trimMat, -0.25);
  for (const vx of [CX - 0.24, CX + 0.24, -0.55, 1.0]) box(0.14, 0.05, 0.02, vx, -0.3, -0.775, trimMat);

  // ---- steering wheel
  const wheel = new THREE.Group();
  wheel.position.set(0, -0.33, -0.52);
  wheel.rotation.x = -0.35;
  root.add(wheel);
  const spin = new THREE.Group();
  wheel.add(spin);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.019, Math.round(10 * seg) + 4, Math.round(40 * seg) + 8), leatherMat);
  spin.add(rim);
  const marker = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.045, 0.045), new THREE.MeshStandardMaterial({ color: '#e04a1a', roughness: 0.5 }));
  marker.position.set(0, 0.19, 0);
  spin.add(marker);
  const spokeG = new THREE.BoxGeometry(0.14, 0.035, 0.02);
  for (const [x, y, rz] of [[-0.11, -0.01, 0.08], [0.11, -0.01, -0.08], [0, -0.11, Math.PI / 2]] as const) {
    const sp = new THREE.Mesh(spokeG, trimMat);
    sp.position.set(x, y, -0.01);
    sp.rotation.z = rz;
    spin.add(sp);
  }
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.065, 0.05, 16).rotateX(Math.PI / 2), trimMat);
  hub.position.z = -0.02;
  spin.add(hub);
  const logo = new THREE.Mesh(new THREE.CircleGeometry(0.02, 12), accentMat);
  logo.position.z = 0.006;
  spin.add(logo);
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.05, 0.3, 10).rotateX(Math.PI / 2), dashMat);
  column.position.set(0, 0, -0.18);
  wheel.add(column);

  // ---- bonnet (x centred CX, z -1.0..-2.7, y -0.3..-0.48)
  {
    const g = new THREE.PlaneGeometry(1.8, 1.7, 10, 6).rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const lx = p.getX(i);
      const lz = p.getZ(i); // -0.85..0.85 ; +0.85 is the rear (near windshield)
      const t = (0.85 - lz) / 1.7; // 0 at rear, 1 at front
      const y = -0.3 - 0.18 * t - (lx / 0.9) ** 4 * 0.06 - t * t * 0.02;
      p.setXYZ(i, lx + CX, y, -1.0 - t * 1.7);
    }
    g.computeVertexNormals();
    const bonnet = new THREE.Mesh(g, paintMat);
    root.add(bonnet);
    // cowl / wiper strip at windshield base
    box(1.75, 0.03, 0.08, CX, -0.29, -1.04, trimMat);
  }

  // ---- A-pillars, header, mirror
  const pillarMat = trimMat;
  beam(new THREE.Vector3(-0.57, -0.26, -1.06), new THREE.Vector3(-0.48, 0.31, -0.58), 0.07, 0.09, pillarMat);
  beam(new THREE.Vector3(1.31, -0.26, -1.06), new THREE.Vector3(1.22, 0.31, -0.58), 0.07, 0.09, pillarMat);
  box(1.85, 0.08, 0.16, CX, 0.34, -0.56, pillarMat); // roof header
  box(1.85, 0.02, 1.2, CX, 0.39, 0.05, new THREE.MeshStandardMaterial({ color: '#3a3b3d', roughness: 1 })); // headliner
  // sun visors
  box(0.4, 0.015, 0.16, -0.02, 0.305, -0.5, trimMat, -0.2);
  box(0.4, 0.015, 0.16, 0.76, 0.305, -0.5, trimMat, -0.2);
  // rear-view mirror
  box(0.02, 0.07, 0.02, CX, 0.29, -0.56, trimMat);
  const mirrorHousing = box(0.27, 0.075, 0.035, CX, 0.235, -0.55, trimMat);
  mirrorHousing.rotation.y = -0.15;
  const mirror = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.06), mirrorMat);
  mirror.position.set(CX, 0.235, -0.53);
  mirror.rotation.y = -0.15;
  root.add(mirror);

  // ---- doors / sills
  box(0.08, 0.5, 1.3, -0.64, -0.36, -0.2, dashMat); // left door panel
  box(0.12, 0.04, 1.3, -0.6, -0.1, -0.2, trimMat); // window sill
  box(0.02, 0.02, 0.5, -0.585, -0.2, -0.3, accentMat); // door handle trim
  box(0.08, 0.5, 1.3, 1.38, -0.36, -0.2, dashMat); // right door panel
  box(0.12, 0.04, 1.3, 1.34, -0.1, -0.2, trimMat);
  beam(new THREE.Vector3(-0.6, -0.08, -0.6), new THREE.Vector3(-0.56, -0.26, -1.0), 0.05, 0.05, trimMat); // mirror triangle
  // left side mirror housing (outside, visible through side window)
  box(0.08, 0.12, 0.18, -0.74, -0.08, -0.68, paintMat);

  // ---- centre console + shifter
  box(0.26, 0.16, 0.95, CX, -0.55, -0.4, dashMat);
  box(0.2, 0.01, 0.3, CX, -0.465, -0.32, trimMat);
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.014, 0.16, 8), accentMat);
  stick.position.set(CX, -0.39, -0.33);
  stick.rotation.x = -0.15;
  root.add(stick);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 12, 8), leatherMat);
  knob.position.set(CX, -0.305, -0.345);
  root.add(knob);

  root.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = false;
  });

  // ---- API
  let last = { s: -999, r: -999, g: '' };
  let lastDraw = 0;
  return {
    root,
    setSteering(angle: number) {
      spin.rotation.z = -(Number.isFinite(angle) ? angle : 0);
    },
    setGauges(speedKmh: number, rpm: number, gear: string) {
      const s = Number.isFinite(speedKmh) ? Math.abs(speedKmh) : 0;
      const r = Number.isFinite(rpm) ? rpm : 0;
      const g = String(gear ?? 'N');
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const changed = Math.abs(s - last.s) > 0.6 || Math.abs(r - last.r) > 60 || g !== last.g;
      if (!changed || (now - lastDraw < 66 && g === last.g)) return;
      drawGauges(gctx, s, r, g);
      gaugeTex.needsUpdate = true;
      last = { s, r, g };
      lastDraw = now;
    },
    dispose() {
      root.parent?.remove(root);
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => x.dispose());
      });
      gaugeTex.dispose();
    },
  };
}
