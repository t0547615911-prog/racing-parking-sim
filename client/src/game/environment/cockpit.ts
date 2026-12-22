/**
 * First-person cockpit (Agent 3). Origin = driver's eye, forward = -Z.
 * Left-hand-drive: car centreline at x = +0.37.
 *
 * Fully procedural (no model files): sculpted dashboard, hooded instrument cluster with a live
 * canvas display, leather wheel with hands + forearms, live rear-view / door mirrors
 * (render-to-texture on medium / high), carbon-fibre trim, vents, door card and pillars.
 */
import * as THREE from 'three';
import type { GraphicsQuality } from '../types';
import type { CockpitRig } from '../contracts';

const CX = 0.37; // car centreline x relative to the eye
const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------
function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function canvasTex(c: HTMLCanvasElement, repeat = false, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

/** 2x2 twill carbon-fibre weave. */
function carbonTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(64, 64);
  g.fillStyle = '#0c0d0f';
  g.fillRect(0, 0, 64, 64);
  const n = 8;
  const s = 64 / n;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const warp = ((x + y) >> 1) % 2 === 0;
      const gr = warp ? g.createLinearGradient(x * s, 0, x * s + s, 0) : g.createLinearGradient(0, y * s, 0, y * s + s);
      const hi = warp ? '#4a4f57' : '#2b2e33';
      gr.addColorStop(0, '#101113');
      gr.addColorStop(0.5, hi);
      gr.addColorStop(1, '#101113');
      g.fillStyle = gr;
      g.fillRect(x * s + 0.5, y * s + 0.5, s - 1, s - 1);
    }
  }
  return canvasTex(c, true);
}

/** Fine leather / soft-touch grain used as a bump map. */
function grainTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128, 128);
  const img = g.createImageData(128, 128);
  let seed = 1337;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) & 0xffff) / 0xffff;
  for (let i = 0; i < img.data.length; i += 4) {
    const v = 110 + rnd() * 90;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  g.putImageData(img, 0, 0);
  g.globalAlpha = 0.35;
  g.filter = 'blur(1px)';
  g.drawImage(c, 0, 0);
  g.filter = 'none';
  g.globalAlpha = 1;
  return canvasTex(c, true, false);
}

/** Dashed contrast stitching (transparent background). */
function stitchTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(64, 8);
  g.clearRect(0, 0, 64, 8);
  g.fillStyle = '#c9ccd1';
  g.fillRect(6, 2, 22, 4);
  g.fillRect(38, 2, 22, 4);
  const t = canvasTex(c, true);
  t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}

function screenTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(512, 288);
  const bg = g.createLinearGradient(0, 0, 0, 288);
  bg.addColorStop(0, '#0b1622');
  bg.addColorStop(1, '#05090f');
  g.fillStyle = bg;
  g.fillRect(0, 0, 512, 288);
  // map
  g.fillStyle = '#0f2233';
  g.fillRect(12, 40, 320, 236);
  g.strokeStyle = '#1c3a52';
  g.lineWidth = 5;
  for (let i = 0; i < 6; i++) {
    g.beginPath();
    g.moveTo(12, 60 + i * 42);
    g.lineTo(332, 44 + i * 46);
    g.stroke();
    g.beginPath();
    g.moveTo(30 + i * 58, 40);
    g.lineTo(18 + i * 62, 276);
    g.stroke();
  }
  g.strokeStyle = '#ff6a2a';
  g.lineWidth = 6;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(60, 270);
  g.lineTo(84, 190);
  g.lineTo(170, 176);
  g.lineTo(196, 96);
  g.lineTo(300, 70);
  g.stroke();
  g.fillStyle = '#ffffff';
  g.beginPath();
  g.moveTo(84, 176);
  g.lineTo(96, 204);
  g.lineTo(72, 204);
  g.fill();
  // header
  g.fillStyle = '#9fc3e0';
  g.font = '600 18px system-ui, sans-serif';
  g.textBaseline = 'middle';
  g.fillText('NAV', 14, 20);
  g.fillStyle = '#5f7d96';
  g.fillText('MEDIA', 78, 20);
  g.fillText('CAR', 166, 20);
  g.textAlign = 'right';
  g.fillStyle = '#d7e7f5';
  g.fillText('21.5°C', 498, 20);
  g.textAlign = 'left';
  // tiles
  const tile = (y: number, title: string, value: string, col: string) => {
    g.fillStyle = '#0e1c2a';
    g.fillRect(344, y, 156, 70);
    g.fillStyle = col;
    g.fillRect(344, y, 4, 70);
    g.fillStyle = '#6f8ca6';
    g.font = '500 14px system-ui, sans-serif';
    g.fillText(title, 358, y + 20);
    g.fillStyle = '#e8f3fc';
    g.font = '700 24px system-ui, sans-serif';
    g.fillText(value, 358, y + 48);
  };
  tile(40, 'NEXT TURN', '350 m', '#ff6a2a');
  tile(120, 'DRIVE MODE', 'COMFORT', '#35d08a');
  tile(200, 'RANGE', '412 km', '#4aa8ff');
  return canvasTex(c);
}

function switchTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128, 256);
  g.fillStyle = '#0b0c0e';
  g.fillRect(0, 0, 128, 256);
  g.strokeStyle = '#3a3d42';
  g.lineWidth = 2;
  g.fillStyle = '#17191c';
  for (let i = 0; i < 4; i++) {
    const x = 10 + (i % 2) * 58;
    const y = 16 + Math.floor(i / 2) * 82;
    g.beginPath();
    g.roundRect(x, y, 50, 66, 8);
    g.fill();
    g.stroke();
  }
  g.fillStyle = '#d6dade';
  g.font = '700 22px system-ui, sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  ['▲', '▲', '▼', '▼'].forEach((s, i) => g.fillText(s, 35 + (i % 2) * 58, 49 + Math.floor(i / 2) * 82));
  g.fillStyle = '#17191c';
  g.beginPath();
  g.roundRect(10, 186, 108, 54, 8);
  g.fill();
  g.stroke();
  g.fillStyle = '#ff7a3a';
  g.font = '700 18px system-ui, sans-serif';
  g.fillText('LOCK', 64, 213);
  return canvasTex(c);
}

function hazardTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(64, 64);
  g.fillStyle = '#101113';
  g.fillRect(0, 0, 64, 64);
  g.strokeStyle = '#ff2b2b';
  g.lineWidth = 5;
  g.lineJoin = 'round';
  g.beginPath();
  g.moveTo(32, 14);
  g.lineTo(52, 48);
  g.lineTo(12, 48);
  g.closePath();
  g.stroke();
  g.lineWidth = 2.5;
  g.beginPath();
  g.moveTo(32, 27);
  g.lineTo(41, 42);
  g.lineTo(23, 42);
  g.closePath();
  g.stroke();
  return canvasTex(c);
}

function emblemTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(128, 128);
  g.clearRect(0, 0, 128, 128);
  const gr = g.createLinearGradient(0, 20, 0, 108);
  gr.addColorStop(0, '#f4f6f8');
  gr.addColorStop(0.5, '#8e959d');
  gr.addColorStop(1, '#dfe3e7');
  g.strokeStyle = gr;
  g.lineWidth = 7;
  g.beginPath();
  g.arc(64, 64, 46, 0, TAU);
  g.stroke();
  g.lineWidth = 9;
  g.lineJoin = 'miter';
  g.beginPath();
  g.moveTo(34, 78);
  g.lineTo(64, 44);
  g.lineTo(94, 78);
  g.stroke();
  g.fillStyle = '#e2362b';
  g.beginPath();
  g.moveTo(64, 66);
  g.lineTo(76, 82);
  g.lineTo(52, 82);
  g.fill();
  return canvasTex(c);
}

/** Static sky / road picture used when live mirrors are off (low quality). */
function fallbackMirrorTexture(): THREE.CanvasTexture {
  const [c, g] = makeCanvas(256, 80);
  const gr = g.createLinearGradient(0, 0, 0, 80);
  gr.addColorStop(0, '#6f9fd6');
  gr.addColorStop(0.55, '#c3d8ea');
  gr.addColorStop(0.56, '#59605f');
  gr.addColorStop(1, '#2f3336');
  g.fillStyle = gr;
  g.fillRect(0, 0, 256, 80);
  g.strokeStyle = '#d9dcdf';
  g.lineWidth = 2;
  g.setLineDash([6, 6]);
  g.beginPath();
  g.moveTo(128, 46);
  g.lineTo(128, 80);
  g.stroke();
  return canvasTex(c);
}

// ---------------------------------------------------------------------------
// Instrument cluster (1024 x 384)
// ---------------------------------------------------------------------------
const GW = 1024;
const GH = 384;

function drawDial(
  ctx: CanvasRenderingContext2D,
  cx: number,
  max: number,
  val: number,
  majorStep: number,
  minorPerMajor: number,
  red: number,
  fmt: (v: number) => string,
  label: string,
) {
  const cy = 196;
  const r = 168;
  const a0 = Math.PI * 0.78;
  const a1 = Math.PI * 2.22;
  const ang = (v: number) => a0 + ((a1 - a0) * v) / max;
  // face
  const face = ctx.createRadialGradient(cx, cy, 20, cx, cy, r);
  face.addColorStop(0, '#15171b');
  face.addColorStop(0.82, '#090a0c');
  face.addColorStop(1, '#000000');
  ctx.fillStyle = face;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, TAU);
  ctx.fill();
  // outer ring
  ctx.strokeStyle = '#3b4047';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(cx, cy, r - 2, 0, TAU);
  ctx.stroke();
  if (red < max) {
    ctx.strokeStyle = '#d3222a';
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(cx, cy, r - 12, ang(red), a1);
    ctx.stroke();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const steps = Math.round(max / majorStep) * minorPerMajor;
  for (let i = 0; i <= steps; i++) {
    const v = (max * i) / steps;
    const a = ang(v);
    const major = i % minorPerMajor === 0;
    const half = !major && minorPerMajor % 2 === 0 && i % (minorPerMajor / 2) === 0;
    const len = major ? 24 : half ? 16 : 9;
    ctx.strokeStyle = v >= red ? '#ff4148' : major ? '#f3f5f7' : '#9aa1a9';
    ctx.lineWidth = major ? 4 : 2;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(a) * (r - 8), cy + Math.sin(a) * (r - 8));
    ctx.lineTo(cx + Math.cos(a) * (r - 8 - len), cy + Math.sin(a) * (r - 8 - len));
    ctx.stroke();
    if (major) {
      ctx.fillStyle = v >= red ? '#ff5a60' : '#eef1f4';
      ctx.font = '600 26px system-ui, sans-serif';
      ctx.fillText(fmt(v), cx + Math.cos(a) * (r - 54), cy + Math.sin(a) * (r - 54));
    }
  }
  ctx.fillStyle = '#8b939c';
  ctx.font = '500 17px system-ui, sans-serif';
  ctx.fillText(label, cx, cy + 74);
  // needle
  const a = ang(Math.min(Math.max(val, 0), max));
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(a);
  ctx.shadowColor = '#ff2a1a';
  ctx.shadowBlur = 16;
  ctx.fillStyle = '#ff3b2b';
  ctx.beginPath();
  ctx.moveTo(-26, -5);
  ctx.lineTo(r - 18, -1.5);
  ctx.lineTo(r - 18, 1.5);
  ctx.lineTo(-26, 5);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
  const cap = ctx.createRadialGradient(cx - 4, cy - 4, 2, cx, cy, 24);
  cap.addColorStop(0, '#4a4f56');
  cap.addColorStop(1, '#0c0d0f');
  ctx.fillStyle = cap;
  ctx.beginPath();
  ctx.arc(cx, cy, 24, 0, TAU);
  ctx.fill();
}

function drawGauges(ctx: CanvasRenderingContext2D, speed: number, rpm: number, gear: string) {
  ctx.clearRect(0, 0, GW, GH);
  ctx.fillStyle = '#020203';
  ctx.fillRect(0, 0, GW, GH);
  drawDial(ctx, 190, 8000, rpm, 1000, 4, 6500, (v) => String(Math.round(v / 1000)), 'x1000 rpm');
  drawDial(ctx, 834, 280, speed, 40, 4, 999, (v) => String(Math.round(v)), 'km/h');

  // ---- centre driver display
  const x0 = 372;
  const w = 280;
  const panel = ctx.createLinearGradient(0, 24, 0, 360);
  panel.addColorStop(0, '#0a0c10');
  panel.addColorStop(1, '#050608');
  ctx.fillStyle = panel;
  ctx.beginPath();
  ctx.roundRect(x0, 22, w, 340, 14);
  ctx.fill();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#8b939c';
  ctx.font = '500 17px system-ui, sans-serif';
  ctx.fillText('◉ COMFORT', x0 + 70, 46);
  ctx.fillText('▲ NAV', x0 + 220, 46);
  ctx.strokeStyle = '#d3222a';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x0 + 18, 66);
  ctx.lineTo(x0 + w - 18, 66);
  ctx.stroke();
  ctx.fillStyle = '#aab2bb';
  ctx.font = '500 20px system-ui, sans-serif';
  ctx.fillText('Speed', x0 + w / 2, 90);
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 84px system-ui, sans-serif';
  const txt = String(Math.round(speed));
  ctx.fillText(txt, x0 + w / 2 - 22, 156);
  const tw = ctx.measureText(txt).width;
  ctx.fillStyle = '#aab2bb';
  ctx.font = '500 22px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText('km/h', x0 + w / 2 - 16 + tw / 2, 174);
  ctx.textAlign = 'center';
  // rev bar
  const frac = Math.min(1, Math.max(0, rpm / 8000));
  ctx.fillStyle = '#1b1e23';
  ctx.fillRect(x0 + 24, 214, w - 48, 8);
  const bar = ctx.createLinearGradient(x0 + 24, 0, x0 + w - 24, 0);
  bar.addColorStop(0, '#e8ecef');
  bar.addColorStop(0.78, '#e8ecef');
  bar.addColorStop(0.82, '#ff3b2b');
  bar.addColorStop(1, '#ff3b2b');
  ctx.fillStyle = bar;
  ctx.fillRect(x0 + 24, 214, (w - 48) * frac, 8);
  // gear
  ctx.strokeStyle = '#3b4047';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x0 + w / 2 - 38, 240, 76, 76, 10);
  ctx.stroke();
  ctx.fillStyle = gear === 'R' ? '#ff5a5a' : gear === 'N' ? '#ffd166' : '#ffffff';
  ctx.font = '700 56px system-ui, sans-serif';
  ctx.fillText(gear === 'N' || gear === 'R' ? gear : 'D' + gear, x0 + w / 2, 281);
  // side info
  ctx.fillStyle = '#aab2bb';
  ctx.font = '500 18px system-ui, sans-serif';
  ctx.fillText('21.5 °C', x0 + 50, 262);
  ctx.fillText('12:00', x0 + 50, 294);
  ctx.fillText('412 km', x0 + w - 50, 262);
  ctx.fillText('2382 km', x0 + w - 50, 294);
  ctx.fillStyle = '#5d646c';
  ctx.font = '600 15px system-ui, sans-serif';
  ctx.fillText('R P S  ·  G T', x0 + w / 2, 340);
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
/** Extrude a (z, y) profile along X; `bow(x)` pushes z, `lift(x)` pushes y. */
function loft(profile: Array<[number, number]>, x0: number, x1: number, nx: number, bow: (x: number) => number, lift: (x: number) => number = () => 0): THREE.BufferGeometry {
  const np = profile.length;
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  const len: number[] = [0];
  for (let j = 1; j < np; j++) len.push(len[j - 1] + Math.hypot(profile[j][0] - profile[j - 1][0], profile[j][1] - profile[j - 1][1]));
  for (let i = 0; i <= nx; i++) {
    const x = x0 + ((x1 - x0) * i) / nx;
    const bz = bow(x);
    const ly = lift(x);
    for (let j = 0; j < np; j++) {
      pos.push(x, profile[j][1] + ly, profile[j][0] + bz);
      uv.push(x, len[j]);
    }
  }
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < np - 1; j++) {
      const a = i * np + j;
      const b = a + np;
      idx.push(a, a + 1, b, b, a + 1, b + 1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** Rounded box (rounded in XY, bevelled in Z), centred. */
function rboxGeo(w: number, h: number, d: number, r: number, bevel = 0.004): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const hw = w / 2 - bevel;
  const hh = h / 2 - bevel;
  const rr = Math.max(0.0005, Math.min(r, hw, hh));
  s.moveTo(-hw + rr, -hh);
  s.lineTo(hw - rr, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + rr);
  s.lineTo(hw, hh - rr);
  s.quadraticCurveTo(hw, hh, hw - rr, hh);
  s.lineTo(-hw + rr, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - rr);
  s.lineTo(-hw, -hh + rr);
  s.quadraticCurveTo(-hw, -hh, -hw + rr, -hh);
  const depth = Math.max(0.0005, d - bevel * 2);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
  g.translate(0, 0, -depth / 2);
  return g;
}

function capsuleBetween(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, mat: THREE.Material, seg = 10): THREE.Mesh {
  const len = Math.max(1e-4, a.distanceTo(b));
  const g = new THREE.CylinderGeometry(r1, r0, len, seg, 1);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.clone().sub(a).normalize());
  return m;
}

// ---------------------------------------------------------------------------
// Cockpit
// ---------------------------------------------------------------------------
export function createCockpit(quality: GraphicsQuality): CockpitRig {
  const root = new THREE.Group();
  root.name = 'cockpit';
  const hi = quality !== 'low';
  const seg = hi ? 1 : 0.5;
  const textures: THREE.Texture[] = [];
  const keep = <T extends THREE.Texture>(t: T): T => {
    textures.push(t);
    return t;
  };

  const grain = keep(grainTexture());
  const carbonMap = keep(carbonTexture());
  const stitchMap = keep(stitchTexture());

  const grainFor = (rx: number, ry: number) => {
    const t = keep(grain.clone());
    t.repeat.set(rx, ry);
    t.needsUpdate = true;
    return t;
  };

  // ---- materials
  const dashTopMat = new THREE.MeshPhysicalMaterial({ color: '#2b2d31', roughness: 0.6, metalness: 0, bumpMap: grainFor(26, 10), bumpScale: 0.6, sheen: 0.6, sheenRoughness: 0.5, sheenColor: new THREE.Color('#8a9098'), side: THREE.DoubleSide });
  const dashMat = new THREE.MeshStandardMaterial({ color: '#17181b', roughness: 0.86, metalness: 0, bumpMap: grainFor(30, 12), bumpScale: 0.4, side: THREE.DoubleSide });
  const plasticMat = new THREE.MeshStandardMaterial({ color: '#0e0f11', roughness: 0.78, metalness: 0.05, side: THREE.DoubleSide });
  const glossMat = new THREE.MeshPhysicalMaterial({ color: '#060607', roughness: 0.12, metalness: 0.2, clearcoat: 1, clearcoatRoughness: 0.05 });
  const trimMat = new THREE.MeshStandardMaterial({ color: '#232529', roughness: 0.7, metalness: 0.1, side: THREE.DoubleSide });
  const pillarMat = new THREE.MeshStandardMaterial({ color: '#1b1c1f', roughness: 0.95, metalness: 0, bumpMap: grainFor(8, 20), bumpScale: 0.5 });
  const headlinerMat = new THREE.MeshStandardMaterial({ color: '#232427', roughness: 1 });
  const chromeMat = new THREE.MeshStandardMaterial({ color: '#c9ced4', roughness: 0.22, metalness: 1 });
  const aluMat = new THREE.MeshStandardMaterial({ color: '#9aa0a7', roughness: 0.38, metalness: 0.95 });
  const leatherMat = new THREE.MeshPhysicalMaterial({ color: '#121214', roughness: 0.55, bumpMap: grainFor(40, 6), bumpScale: 0.5, sheen: 0.4, sheenColor: new THREE.Color('#6a6f76'), sheenRoughness: 0.5 });
  const gripMat = new THREE.MeshStandardMaterial({ color: '#070708', roughness: 0.72, bumpMap: grainFor(60, 10), bumpScale: 0.8 });
  const carbonTex = keep(carbonMap.clone());
  carbonTex.repeat.set(26, 26);
  carbonTex.needsUpdate = true;
  const carbonMat = new THREE.MeshPhysicalMaterial({ map: carbonTex, color: '#b9bcc0', roughness: 0.3, metalness: 0.35, clearcoat: 1, clearcoatRoughness: 0.06, side: THREE.DoubleSide });
  const paintMat = new THREE.MeshPhysicalMaterial({ color: '#8c0f18', metalness: 0.55, roughness: 0.28, clearcoat: 1, clearcoatRoughness: 0.06 });
  const skinMat = new THREE.MeshPhysicalMaterial({ color: '#7a4a2a', roughness: 0.6, metalness: 0, bumpMap: grainFor(6, 6), bumpScale: 0.9, sheen: 0.5, sheenColor: new THREE.Color('#c79a72'), sheenRoughness: 0.45 }); // tan leather driving gloves
  const nailMat = new THREE.MeshStandardMaterial({ color: '#b9bdc2', roughness: 0.3, metalness: 0.9 }); // glove press-stud
  const sleeveMat = new THREE.MeshStandardMaterial({ color: '#1d2430', roughness: 0.95, bumpMap: grainFor(10, 20), bumpScale: 0.8 });
  const stitchTex = keep(stitchMap.clone());
  stitchTex.repeat.set(110, 1);
  stitchTex.needsUpdate = true;
  const stitchMat = new THREE.MeshBasicMaterial({ map: stitchTex, transparent: true, depthWrite: false, toneMapped: true, color: '#9a9da2', side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2 });

  const add = <T extends THREE.Object3D>(o: T, parent: THREE.Object3D = root): T => {
    parent.add(o);
    return o;
  };
  const mesh = (g: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, parent: THREE.Object3D = root) => {
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    return add(m, parent);
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, rx = 0, parent: THREE.Object3D = root) => {
    const m = mesh(new THREE.BoxGeometry(w, h, d), mat, x, y, z, parent);
    m.rotation.x = rx;
    return m;
  };
  const rbox = (w: number, h: number, d: number, r: number, x: number, y: number, z: number, mat: THREE.Material, parent: THREE.Object3D = root) => mesh(rboxGeo(w, h, d, r), mat, x, y, z, parent);
  const beam = (a: THREE.Vector3, b: THREE.Vector3, w: number, d: number, mat: THREE.Material) => {
    const len = a.distanceTo(b);
    const m = new THREE.Mesh(rboxGeo(w, d, len, Math.min(w, d) * 0.45, 0.006), mat);
    m.position.copy(a).add(b).multiplyScalar(0.5);
    m.lookAt(b);
    return add(m);
  };

  // =========================================================================
  // Dashboard: one sculpted loft, bowed so the ends wrap toward the doors.
  // =========================================================================
  const X0 = -0.66;
  const X1 = 1.4;
  const NX = Math.round(48 * seg);
  const bow = (x: number) => 0.075 * Math.pow(Math.abs(x - CX) / 1.03, 2.2);
  const crown = (x: number) => -0.012 * Math.pow(Math.abs(x - CX) / 1.03, 2);
  // (z, y) from the windshield base toward the driver
  const topProfile: Array<[number, number]> = [
    [-1.2, -0.3], [-1.1, -0.262], [-0.99, -0.238], [-0.89, -0.226], [-0.83, -0.224], [-0.8, -0.229], [-0.785, -0.242],
  ];
  const faceProfile: Array<[number, number]> = [
    [-0.785, -0.242], [-0.778, -0.262], [-0.776, -0.29], [-0.775, -0.4], [-0.772, -0.43], [-0.755, -0.455], [-0.72, -0.475], [-0.69, -0.52], [-0.675, -0.62], [-0.67, -0.8],
  ];
  mesh(loft(topProfile, X0, X1, NX, bow, crown), dashTopMat);
  mesh(loft(faceProfile, X0, -0.27, Math.round(NX / 4), bow, crown), dashMat);
  mesh(loft(faceProfile, 0.27, X1, Math.round(NX / 2), bow, crown), dashMat);
  mesh(loft(faceProfile.slice(3), -0.27, 0.27, 8, bow, crown), dashMat); // below the cluster opening
  // contrast stitching along the crest
  mesh(loft([[-0.818, -0.2228], [-0.806, -0.2262]], X0, X1, NX, bow, crown), stitchMat);
  // defroster grille slot at the windshield base
  mesh(loft([[-1.12, -0.2665], [-1.07, -0.2515]], CX - 0.62, CX + 0.62, 16, bow, crown), plasticMat).position.y = 0.0015;

  // trim bands on the dash face (sit 4 mm proud of the face)
  const bandProfile = (y0: number, y1: number, off: number): Array<[number, number]> => [
    [-0.776 + off, y0], [-0.775 + off, (y0 + y1) / 2], [-0.775 + off, y1],
  ];
  const band = (xa: number, xb: number, y0: number, y1: number, mat: THREE.Material, off = 0.004) =>
    mesh(loft(bandProfile(y0, y1, off), xa, xb, Math.max(4, Math.round(Math.abs(xb - xa) * 24)), bow, crown), mat);
  // carbon inlays: left of the wheel, and the whole passenger side
  band(X0, -0.29, -0.298, -0.392, carbonMat);
  band(0.61, X1, -0.298, -0.392, carbonMat);
  // chrome pin-stripes above / below
  for (const [xa, xb] of [[X0, -0.29], [0.61, X1]] as const) {
    band(xa, xb, -0.292, -0.298, chromeMat, 0.006);
    band(xa, xb, -0.392, -0.398, chromeMat, 0.006);
  }
  // lower knee pad accent line
  band(X0, X1, -0.452, -0.457, aluMat, 0.022);

  // ---- air vents (frame + real slats)
  const vent = (x: number, y: number, w: number, h: number) => {
    const z = -0.775 + bow(x) + 0.006;
    const g = new THREE.Group();
    g.position.set(x, y + crown(x), z);
    g.rotation.y = -Math.atan(0.075 * 2.2 * Math.pow(Math.abs(x - CX) / 1.03, 1.2) / 1.03) * Math.sign(x - CX);
    add(g);
    mesh(rboxGeo(w + 0.016, h + 0.016, 0.012, 0.012), chromeMat, 0, 0, 0, g);
    mesh(rboxGeo(w + 0.006, h + 0.006, 0.014, 0.009), plasticMat, 0, 0, 0.001, g);
    const n = 4;
    for (let i = 0; i < n; i++) {
      const s = box(w - 0.004, 0.0035, 0.012, 0, -h / 2 + (h * (i + 0.5)) / n, 0.006, trimMat, 0.35, g);
      s.material = trimMat;
    }
    box(0.006, h * 0.5, 0.008, 0, 0, 0.012, chromeMat, 0, g);
  };
  vent(-0.47, -0.345, 0.15, 0.058); // driver outer
  vent(0.82, -0.345, 0.16, 0.058); // passenger
  vent(1.2, -0.345, 0.15, 0.058); // passenger outer
  vent(CX - 0.105, -0.405, 0.09, 0.045); // centre pair
  vent(CX + 0.105, -0.405, 0.09, 0.045);
  // hazard switch between the centre vents
  const hazard = mesh(new THREE.PlaneGeometry(0.036, 0.036), new THREE.MeshBasicMaterial({ map: keep(hazardTexture()), toneMapped: false }), CX, -0.405, -0.762);
  rbox(0.044, 0.044, 0.01, 0.006, CX, -0.405, -0.768, glossMat);
  hazard.renderOrder = 1;

  // ---- centre screen (free-standing, gloss bezel)
  {
    const g = new THREE.Group();
    g.position.set(CX, -0.305, -0.768);
    g.rotation.x = -0.14;
    add(g);
    mesh(rboxGeo(0.3, 0.115, 0.014, 0.012), glossMat, 0, 0, 0, g);
    const scr = mesh(new THREE.PlaneGeometry(0.28, 0.1), new THREE.MeshBasicMaterial({ map: keep(screenTexture()), toneMapped: false, color: '#b8c4cf' }), 0, 0, 0.0078, g);
    scr.renderOrder = 1;
    mesh(rboxGeo(0.306, 0.121, 0.01, 0.014), aluMat, 0, 0, -0.004, g);
  }
  // climate strip with rotary knobs
  rbox(0.3, 0.04, 0.012, 0.008, CX, -0.462, -0.742, glossMat).rotation.x = -0.5;
  for (const dx of [-0.11, 0, 0.11]) {
    const k = mesh(new THREE.CylinderGeometry(0.014, 0.016, 0.014, 20).rotateX(Math.PI / 2), aluMat, CX + dx, -0.458, -0.732);
    k.rotation.x = -0.5;
  }

  // =========================================================================
  // Instrument binnacle + cluster
  // =========================================================================
  {
    const R = 0.292; // half width
    const yBase = -0.412;
    const yTop = -0.19;
    const zFront = -0.712;
    const zBack = -1.0;
    const na = Math.round(32 * seg) + 4;
    const nz = 8;
    const arch = (t: number, i: number, out: number[]) => {
      const a = (Math.PI * i) / na;
      const top = yTop + (-0.25 - yTop) * Math.pow(t, 1.3);
      const wid = R * (1 - 0.1 * t);
      const sx = Math.pow(Math.sin(a), 0.42);
      out.push(wid * Math.cos(a), yBase + (top - yBase) * sx, zFront + (zBack - zFront) * t - 0.04 * (1 - sx) * (1 - t));
    };
    const pos: number[] = [];
    const idx: number[] = [];
    for (let k = 0; k <= nz; k++) for (let i = 0; i <= na; i++) arch(k / nz, i, pos);
    for (let k = 0; k < nz; k++) for (let i = 0; i < na; i++) {
      const a = k * (na + 1) + i;
      const b = a + na + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    mesh(g, dashTopMat);
    // rolled leather front lip
    const lip: number[] = [];
    for (let i = 0; i <= na; i++) arch(0, i, lip);
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= na; i++) pts.push(new THREE.Vector3(lip[i * 3], lip[i * 3 + 1], lip[i * 3 + 2]));
    mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), na * 2, 0.008, 8, false), leatherMat);
    // dark well behind the dials
    const tw = 0.5;
    const well: number[] = [];
    for (let i = 0; i <= na; i++) arch(tw, i, well);
    const sh = new THREE.Shape();
    sh.moveTo(well[0], well[1]);
    for (let i = 1; i <= na; i++) sh.lineTo(well[i * 3], well[i * 3 + 1]);
    sh.closePath();
    mesh(new THREE.ShapeGeometry(sh), new THREE.MeshBasicMaterial({ color: '#020203', side: THREE.DoubleSide }), 0, 0, zFront + (zBack - zFront) * tw);
  }

  const [gCanvas, gctx] = makeCanvas(GW, GH);
  drawGauges(gctx, 0, 850, 'N');
  const gaugeTex = keep(canvasTex(gCanvas));
  const CW = 0.44;
  const cluster = new THREE.Group();
  cluster.position.set(0, -0.322, -0.8);
  cluster.rotation.x = -0.2;
  add(cluster);
  const face = mesh(new THREE.PlaneGeometry(CW, CW * (GH / GW)), new THREE.MeshBasicMaterial({ map: gaugeTex, toneMapped: false, color: '#e2e6ea' }), 0, 0, 0, cluster);
  face.renderOrder = 1;
  // chrome dial bezels + centre display frame
  const dialR = (168 / GW) * CW;
  for (const cxp of [190, 834]) {
    const bx = (cxp / GW - 0.5) * CW;
    const by = (0.5 - 196 / GH) * CW * (GH / GW);
    mesh(new THREE.TorusGeometry(dialR + 0.002, 0.0045, 8, Math.round(48 * seg) + 8), chromeMat, bx, by, 0.004, cluster);
    mesh(new THREE.TorusGeometry(dialR + 0.009, 0.006, 8, Math.round(48 * seg) + 8), plasticMat, bx, by, 0.008, cluster);
  }

  // =========================================================================
  // Steering wheel, hands, forearms
  // =========================================================================
  const wheel = new THREE.Group();
  wheel.position.set(0, -0.335, -0.52);
  wheel.rotation.x = -0.35;
  add(wheel);
  const spin = new THREE.Group();
  wheel.add(spin);
  const RIM = 0.186;
  const TUBE = 0.0205;
  const ts = Math.round(14 * seg) + 4;
  const rs = Math.round(72 * seg) + 12;
  const rim = mesh(new THREE.TorusGeometry(RIM, TUBE, ts, rs), leatherMat, 0, 0, 0, spin);
  rim.scale.z = 1.12;
  // perforated grips at 9 and 3
  for (const s of [-1, 1]) {
    const grip = mesh(new THREE.TorusGeometry(RIM, TUBE + 0.0022, ts, Math.round(18 * seg) + 4, 1.15), gripMat, 0, 0, 0, spin);
    grip.rotation.z = s > 0 ? -0.575 : Math.PI - 0.575;
    grip.scale.z = 1.12;
  }
  // 12 o'clock centre marker + inner stitching ring
  const mark = mesh(new THREE.TorusGeometry(RIM, TUBE + 0.0012, ts, 6, 0.09), new THREE.MeshStandardMaterial({ color: '#d5281f', roughness: 0.6 }), 0, 0, 0, spin);
  mark.rotation.z = Math.PI / 2 - 0.045;
  mark.scale.z = 1.12;
  mesh(new THREE.TorusGeometry(RIM - TUBE * 0.82, 0.0014, 4, rs), new THREE.MeshStandardMaterial({ color: '#8d9197', roughness: 0.8 }), 0, 0, TUBE * 0.62, spin);

  // spokes
  const spokeShape = (pts: Array<[number, number]>, depth: number, mat: THREE.Material, z: number) => {
    const s = new THREE.Shape();
    s.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) s.lineTo(pts[i][0], pts[i][1]);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelThickness: 0.004, bevelSize: 0.004, bevelSegments: 2 });
    return mesh(g, mat, 0, 0, z, spin);
  };
  for (const s of [-1, 1]) {
    spokeShape([[s * 0.05, 0.034], [s * 0.172, 0.03], [s * 0.176, -0.012], [s * 0.05, -0.05]], 0.016, trimMat, -0.016);
    // aluminium inlay + button pad
    spokeShape([[s * 0.075, 0.021], [s * 0.166, 0.019], [s * 0.168, 0.011], [s * 0.075, 0.011]], 0.004, aluMat, 0.003);
    rbox(0.062, 0.03, 0.008, 0.008, s * 0.112, -0.012, 0.006, glossMat, spin);
    for (const dx of [-0.018, 0, 0.018]) {
      mesh(new THREE.CylinderGeometry(0.0062, 0.0062, 0.004, 12).rotateX(Math.PI / 2), trimMat, s * 0.112 + dx, -0.012, 0.0115, spin);
    }
    // shift paddles
    rbox(0.04, 0.05, 0.005, 0.01, s * 0.13, 0.046, -0.04, aluMat, spin).rotation.z = s * -0.18;
  }
  spokeShape([[-0.034, -0.04], [0.034, -0.04], [0.022, -0.172], [-0.022, -0.172]], 0.014, trimMat, -0.016);
  spokeShape([[-0.014, -0.075], [0.014, -0.075], [0.011, -0.165], [-0.011, -0.165]], 0.004, aluMat, 0.002);
  // hub / airbag pad
  const hub = mesh(new THREE.SphereGeometry(1, Math.round(28 * seg) + 6, Math.round(18 * seg) + 4), leatherMat, 0, -0.006, -0.006, spin);
  hub.scale.set(0.074, 0.062, 0.03);
  const emblem = mesh(new THREE.PlaneGeometry(0.04, 0.04), new THREE.MeshStandardMaterial({ map: keep(emblemTexture()), transparent: true, metalness: 0.9, roughness: 0.25, depthWrite: false }), 0, -0.004, 0.0255, spin);
  emblem.renderOrder = 2;
  // column shroud + stalks
  mesh(new THREE.CylinderGeometry(0.05, 0.075, 0.26, 18).rotateX(Math.PI / 2), plasticMat, 0, -0.01, -0.16, wheel);
  for (const s of [-1, 1]) {
    const st = mesh(new THREE.CylinderGeometry(0.007, 0.009, 0.15, 8).rotateZ(Math.PI / 2), plasticMat, s * 0.11, 0.015 * s, -0.085, wheel);
    st.rotation.z = s * 0.12;
  }

  // ---- hands (rotate with the wheel) + forearms (re-aimed every frame)
  const wristLocal = new THREE.Vector3(-0.225, -0.058, 0.062);
  const buildHand = (side: -1 | 1) => {
    const h = new THREE.Group();
    const P = -RIM;
    const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    // back of the hand, wrapped over the outside of the rim
    const palm = new THREE.Mesh(new THREE.SphereGeometry(1, 18, 14), skinMat);
    palm.scale.set(0.03, 0.045, 0.024);
    palm.position.set(P - 0.02, -0.012, 0.026);
    palm.rotation.set(0.1, 0.5, 0.18);
    h.add(palm);
    // thumb pad
    const pad = new THREE.Mesh(new THREE.SphereGeometry(1, 14, 10), skinMat);
    pad.scale.set(0.02, 0.028, 0.017);
    pad.position.set(P - 0.004, -0.034, 0.034);
    h.add(pad);
    // four fingers curling around the rim (knuckle -> mid -> tip behind the rim)
    const fy = [0.03, 0.011, -0.008, -0.027];
    const fl = [0.92, 1, 0.97, 0.84];
    fy.forEach((y, i) => {
      const k = fl[i];
      const r = 0.0092 - i * 0.0004;
      const a = V(P - 0.021, y, 0.03);
      const b = V(P - 0.037 * k, y + 0.002, 0.006);
      const c = V(P - 0.031 * k, y + 0.003, -0.022);
      const d = V(P - 0.008, y + 0.004, -0.033 * k);
      h.add(capsuleBetween(a, b, r, r * 0.95, skinMat, 8));
      h.add(capsuleBetween(b, c, r * 0.95, r * 0.9, skinMat, 8));
      h.add(capsuleBetween(c, d, r * 0.9, r * 0.8, skinMat, 8));
      for (const p of [a, b, c, d]) {
        const j = new THREE.Mesh(new THREE.SphereGeometry(p === a ? r * 1.12 : r * 0.96, 8, 6), skinMat);
        j.position.copy(p);
        h.add(j);
      }
    });
    // thumb resting along the front of the rim, pointing up / inward
    const t0 = V(P - 0.006, -0.03, 0.036);
    const t1 = V(P + 0.012, 0.004, 0.034);
    const t2 = V(P + 0.02, 0.034, 0.027);
    h.add(capsuleBetween(t0, t1, 0.0115, 0.0105, skinMat, 8));
    h.add(capsuleBetween(t1, t2, 0.0105, 0.0088, skinMat, 8));
    for (const [p, r] of [[t1, 0.0106], [t2, 0.0088]] as const) {
      const j = new THREE.Mesh(new THREE.SphereGeometry(r, 8, 6), skinMat);
      j.position.copy(p);
      h.add(j);
    }
    const stud = new THREE.Mesh(new THREE.SphereGeometry(0.0045, 10, 8), nailMat);
    stud.position.set(P - 0.03, -0.04, 0.047);
    h.add(stud);
    // wrist stub
    h.add(capsuleBetween(V(P - 0.024, -0.03, 0.036), wristLocal, 0.024, 0.027, skinMat, 12));
    h.scale.x = side === -1 ? 1 : -1;
    spin.add(h);
    return h;
  };
  buildHand(-1);
  buildHand(1);

  const armUp = new THREE.Vector3(0, 1, 0);
  const buildArm = (side: -1 | 1) => {
    const g = new THREE.Group();
    const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.036, 0.9, 16, 1), sleeveMat);
    sleeve.position.y = 0.55;
    g.add(sleeve);
    const gauntlet = new THREE.Mesh(new THREE.CylinderGeometry(0.031, 0.027, 0.16, 14, 1), skinMat);
    gauntlet.position.y = 0.06;
    g.add(gauntlet);
    const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.006, 6, 18).rotateX(Math.PI / 2), sleeveMat);
    cuff.position.y = 0.11;
    g.add(cuff);
    wheel.add(g);
    const elbow = new THREE.Vector3(side * 0.3, -0.36, 0.36);
    return { g, elbow, side };
  };
  const arms = [buildArm(-1), buildArm(1)];
  const tmpW = new THREE.Vector3();
  const tmpD = new THREE.Vector3();
  const aimArms = (rot: number) => {
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    for (const a of arms) {
      const lx = a.side === -1 ? wristLocal.x : -wristLocal.x;
      tmpW.set(lx * c - wristLocal.y * s, lx * s + wristLocal.y * c, wristLocal.z);
      tmpD.copy(a.elbow).sub(tmpW);
      const len = tmpD.length();
      a.g.position.copy(tmpW);
      a.g.scale.set(1, len, 1);
      a.g.quaternion.setFromUnitVectors(armUp, tmpD.multiplyScalar(1 / len));
    }
  };
  aimArms(0);

  // =========================================================================
  // Bonnet + cowl
  // =========================================================================
  {
    const g = new THREE.PlaneGeometry(1.8, 1.7, Math.round(14 * seg) + 2, Math.round(8 * seg) + 2).rotateX(-Math.PI / 2);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const lx = p.getX(i);
      const lz = p.getZ(i);
      const t = (0.85 - lz) / 1.7; // 0 at the windshield, 1 at the nose
      const ridge = Math.exp(-Math.pow((Math.abs(lx) - 0.42) / 0.09, 2)) * 0.012 * (1 - t * 0.5);
      const y = -0.305 - 0.18 * t - Math.pow(lx / 0.9, 4) * 0.07 - t * t * 0.03 + ridge;
      p.setXYZ(i, lx + CX, y, -1.14 - t * 1.6);
    }
    g.computeVertexNormals();
    mesh(g, paintMat);
    box(1.8, 0.03, 0.1, CX, -0.298, -1.17, plasticMat);
    // wipers resting on the cowl
    for (const wx of [CX - 0.42, CX + 0.2]) {
      const w = box(0.5, 0.008, 0.012, wx, -0.276, -1.15, plasticMat);
      w.rotation.y = 0.04;
    }
  }

  // =========================================================================
  // Pillars, header, roof console, visors
  // =========================================================================
  const lpA = new THREE.Vector3(-0.63, -0.25, -1.1);
  const lpB = new THREE.Vector3(-0.48, 0.43, -0.47);
  const rpA = new THREE.Vector3(1.37, -0.25, -1.1);
  const rpB = new THREE.Vector3(1.22, 0.43, -0.47);
  beam(lpA, lpB, 0.1, 0.12, pillarMat);
  beam(rpA, rpB, 0.1, 0.12, pillarMat);
  // rubber windshield seal on the inside edge of each pillar
  beam(lpA.clone().add(new THREE.Vector3(0.055, 0, 0)), lpB.clone().add(new THREE.Vector3(0.055, 0, 0)), 0.018, 0.05, plasticMat);
  beam(rpA.clone().add(new THREE.Vector3(-0.055, 0, 0)), rpB.clone().add(new THREE.Vector3(-0.055, 0, 0)), 0.018, 0.05, plasticMat);
  // roof header (curved) + headliner
  mesh(loft([[-0.6, 0.4], [-0.54, 0.418], [-0.46, 0.44], [-0.34, 0.455], [-0.2, 0.462], [0.6, 0.47]], -0.56, 1.3, 12, (x) => 0.03 * Math.pow((x - CX) / 0.93, 2), (x) => -0.02 * Math.pow((x - CX) / 0.93, 2)), headlinerMat).material = new THREE.MeshStandardMaterial({ color: '#232427', roughness: 1, side: THREE.DoubleSide });
  box(1.9, 0.03, 0.05, CX, 0.403, -0.595, plasticMat); // windshield top seal
  // sun visors
  for (const vx of [0, 2 * CX]) {
    const v = rbox(0.42, 0.15, 0.018, 0.02, vx, 0.418, -0.45, trimMat);
    v.rotation.x = Math.PI / 2 - 0.22;
  }
  // overhead console with map lights
  rbox(0.2, 0.03, 0.14, 0.012, CX, 0.438, -0.43, plasticMat);
  for (const dx of [-0.05, 0.05]) rbox(0.05, 0.006, 0.035, 0.004, CX + dx, 0.422, -0.43, new THREE.MeshStandardMaterial({ color: '#d9dde2', roughness: 0.3, emissive: '#30343a' }));

  // =========================================================================
  // Mirrors (live render-to-texture on medium / high)
  // =========================================================================
  const live = hi;
  const rtW = quality === 'high' ? 640 : 384;
  const rtH = quality === 'high' ? 192 : 112;
  const rt = live ? new THREE.WebGLRenderTarget(rtW, rtH, { depthBuffer: true, samples: quality === 'high' ? 4 : 0 }) : null;
  if (rt) rt.texture.colorSpace = THREE.SRGBColorSpace;
  const fallbackTex = keep(fallbackMirrorTexture());
  const mirrorSrc: THREE.Texture = rt ? rt.texture : fallbackTex;
  /** Map a glass pane (w x h, centred) onto a horizontally flipped crop of the mirror image. */
  const mirrorUV = (geo: THREE.BufferGeometry, w: number, h: number, u0: number, u1: number, v0: number, v1: number) => {
    const uvs = geo.attributes.uv;
    const p = geo.attributes.position;
    for (let i = 0; i < uvs.count; i++) uvs.setXY(i, u1 - (p.getX(i) / w + 0.5) * (u1 - u0), v0 + (p.getY(i) / h + 0.5) * (v1 - v0));
    uvs.needsUpdate = true;
  };
  const glassMat = (tex: THREE.Texture, tint: string) => new THREE.MeshBasicMaterial({ map: tex, color: tint, toneMapped: false });

  // rear-view mirror
  {
    const g = new THREE.Group();
    g.position.set(CX, 0.215, -0.58);
    g.rotation.set(0.05, -0.3, 0);
    add(g);
    mesh(rboxGeo(0.285, 0.088, 0.04, 0.03, 0.01), plasticMat, 0, 0, -0.014, g);
    const glass = mesh(rboxGeo(0.262, 0.068, 0.002, 0.022, 0.0005), glassMat(mirrorSrc, '#dfe6ee'), 0, 0, 0.007, g);
    mirrorUV(glass.geometry, 0.262, 0.068, 0.14, 0.86, 0.1, 0.95);
    mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.002, 10).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#2a2d31' }), 0, -0.038, 0.007, g);
    // stalk + windshield mount
    const stalk = beam(new THREE.Vector3(CX, 0.25, -0.6), new THREE.Vector3(CX, 0.4, -0.64), 0.03, 0.03, plasticMat);
    stalk.material = plasticMat;
    rbox(0.09, 0.07, 0.05, 0.015, CX, 0.4, -0.63, plasticMat);
  }
  // door mirrors (outside)
  const doorMirror = (side: -1 | 1) => {
    const x = side === -1 ? -0.83 : 1.57;
    const g = new THREE.Group();
    g.position.set(x, -0.105, -0.83);
    g.rotation.y = side === -1 ? 0.32 : -0.5;
    add(g);
    const shell = mesh(new THREE.SphereGeometry(1, 20, 14), paintMat, 0, 0, -0.062, g);
    shell.scale.set(0.108, 0.07, 0.058);
    mesh(rboxGeo(0.2, 0.125, 0.02, 0.04, 0.004), plasticMat, 0, 0, 0.0, g);
    const u = side === -1 ? [0.0, 0.42] : [0.58, 1.0];
    const glass = mesh(rboxGeo(0.18, 0.105, 0.002, 0.034, 0.0005), glassMat(mirrorSrc, '#cfd8e2'), 0, 0, 0.011, g);
    mirrorUV(glass.geometry, 0.18, 0.105, u[0], u[1], 0.0, 0.9);
    // arm to the door
    box(0.12, 0.03, 0.05, -side * 0.1, -0.05, -0.01, plasticMat, 0, g);
  };
  doorMirror(-1);
  doorMirror(1);

  const mirrorCam = new THREE.PerspectiveCamera(26, rtW / rtH, 0.5, 700);
  mirrorCam.position.set(CX, 0.12, 1.6);
  mirrorCam.rotation.set(0, Math.PI, 0); // look back (+Z)
  mirrorCam.rotateX(-0.03);
  root.add(mirrorCam);
  let mirrorFrame = 0;
  const mirrorEvery = quality === 'high' ? 2 : 3;

  // =========================================================================
  // Doors
  // =========================================================================
  const door = (side: -1 | 1) => {
    const x = side === -1 ? -0.66 : 1.4;
    const inn = -side; // direction toward the cabin
    // door card (bowed loft is overkill here: rounded slabs)
    rbox(0.07, 0.56, 1.5, 0.03, x, -0.42, -0.36, dashMat);
    // top roll (window sill) in dash-top leather with stitching
    const sill = mesh(new THREE.CylinderGeometry(0.045, 0.045, 1.5, 12, 1).rotateX(Math.PI / 2), dashTopMat, x + inn * 0.012, -0.135, -0.36);
    sill.scale.set(1, 0.6, 1);
    const st = mesh(new THREE.PlaneGeometry(0.008, 1.5).rotateX(-Math.PI / 2), stitchMat.clone(), x + inn * 0.045, -0.118, -0.36);
    const stm = st.material as THREE.MeshBasicMaterial;
    const stt = keep(stitchMap.clone());
    stt.rotation = Math.PI / 2;
    stt.repeat.set(80, 1);
    stt.needsUpdate = true;
    stm.map = stt;
    // carbon inlay continuing the dash band + chrome stripes
    const cb = keep(carbonMap.clone());
    cb.repeat.set(18, 2.4);
    cb.needsUpdate = true;
    const doorCarbon = carbonMat.clone();
    doorCarbon.map = cb;
    const inlay = mesh(new THREE.PlaneGeometry(0.72, 0.094), doorCarbon, x + inn * 0.037, -0.345, -0.66);
    inlay.rotation.y = inn * Math.PI / 2;
    for (const dy of [0.05, -0.05]) box(0.004, 0.005, 0.72, x + inn * 0.038, -0.345 + dy, -0.66, chromeMat);
    // armrest + grab handle
    rbox(0.1, 0.05, 0.62, 0.02, x + inn * 0.07, -0.47, -0.42, leatherMat);
    mesh(new THREE.CapsuleGeometry(0.006, 0.11, 4, 10).rotateX(Math.PI / 2), aluMat, x + inn * 0.046, -0.27, -0.62);
    rbox(0.012, 0.05, 0.22, 0.01, x + inn * 0.038, -0.27, -0.62, glossMat);
    // window switch pack
    const sw = mesh(new THREE.PlaneGeometry(0.085, 0.17).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: keep(switchTexture()), toneMapped: false, color: '#9aa0a6' }), x + inn * 0.075, -0.443, -0.56);
    sw.rotation.y = side === -1 ? 0 : Math.PI;
    // speaker grille
    const spk = mesh(new THREE.CircleGeometry(0.075, 24), new THREE.MeshStandardMaterial({ color: '#2a2c30', roughness: 0.5, metalness: 0.7, map: grainFor(20, 20) }), x + inn * 0.037, -0.58, -0.78);
    spk.rotation.y = inn * Math.PI / 2;
    mesh(new THREE.TorusGeometry(0.076, 0.004, 6, 28), aluMat, x + inn * 0.037, -0.58, -0.78).rotation.y = Math.PI / 2;
    // quarter-light triangle / mirror mount + window frame
    beam(new THREE.Vector3(x + inn * 0.01, -0.11, -0.66), new THREE.Vector3(x + inn * 0.035, -0.24, -1.08), 0.05, 0.06, plasticMat);
  };
  door(-1);
  door(1);

  // =========================================================================
  // Centre console
  // =========================================================================
  rbox(0.28, 0.2, 1.0, 0.03, CX, -0.6, -0.36, dashMat);
  const con = rbox(0.24, 0.012, 0.42, 0.02, CX, -0.498, -0.4, carbonMat.clone());
  con.rotation.x = Math.PI / 2;
  ((con.material as THREE.MeshPhysicalMaterial).map = (() => {
    const t = keep(carbonMap.clone());
    t.repeat.set(9, 14);
    t.needsUpdate = true;
    return t;
  })());
  const boot = mesh(new THREE.CylinderGeometry(0.02, 0.045, 0.06, 14), leatherMat, CX, -0.465, -0.4);
  boot.rotation.x = -0.12;
  const lever = rbox(0.05, 0.085, 0.06, 0.018, CX, -0.395, -0.41, leatherMat);
  lever.rotation.x = -0.25;
  rbox(0.052, 0.012, 0.062, 0.006, CX, -0.352, -0.42, aluMat).rotation.x = -0.25;
  mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.012, 24), aluMat, CX - 0.06, -0.488, -0.27);
  mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.016, 24), glossMat, CX - 0.06, -0.486, -0.27);
  // passenger seat shoulder (just a hint in the corner of the eye)
  const seat = rbox(0.5, 0.75, 0.14, 0.09, 2 * CX, -0.35, 0.2, leatherMat);
  seat.rotation.x = -0.18;

  root.traverse((o) => {
    o.castShadow = false;
    o.receiveShadow = false;
    o.frustumCulled = true;
  });

  // ---- API
  let last = { s: -999, r: -999, g: '' };
  let lastDraw = 0;
  let wheelRot = 0;
  const rig: CockpitRig = {
    root,
    setSteering(angle: number) {
      const a = Number.isFinite(angle) ? angle : 0;
      // The engine feeds up to ~±4.8 rad of wheel lock. Hands stay on the rim, so compress the
      // visible rotation to a natural ±~55° while keeping the response near centre lively.
      const target = 0.95 * Math.tanh(a / 1.7);
      wheelRot = target;
      spin.rotation.z = -wheelRot;
      aimArms(-wheelRot);
    },
    setGauges(speedKmh: number, rpm: number, gear: string) {
      const s = Number.isFinite(speedKmh) ? Math.abs(speedKmh) : 0;
      const r = Number.isFinite(rpm) ? rpm : 0;
      const g = String(gear ?? 'N');
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      const changed = Math.abs(s - last.s) > 0.5 || Math.abs(r - last.r) > 50 || g !== last.g;
      if (!changed || (now - lastDraw < 50 && g === last.g)) return;
      drawGauges(gctx, s, r, g);
      gaugeTex.needsUpdate = true;
      last = { s, r, g };
      lastDraw = now;
    },
    renderMirrors(renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
      if (!rt) return;
      if (mirrorFrame++ % mirrorEvery !== 0) return;
      const prevTarget = renderer.getRenderTarget();
      const prevShadowAuto = renderer.shadowMap.autoUpdate;
      root.visible = false;
      renderer.shadowMap.autoUpdate = false;
      try {
        renderer.setRenderTarget(rt);
        renderer.render(scene, mirrorCam);
      } finally {
        renderer.setRenderTarget(prevTarget);
        renderer.shadowMap.autoUpdate = prevShadowAuto;
        root.visible = true;
      }
    },
    dispose() {
      root.parent?.remove(root);
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        const mat = m.material as THREE.Material | THREE.Material[] | undefined;
        if (mat) (Array.isArray(mat) ? mat : [mat]).forEach((x) => x.dispose());
      });
      for (const t of textures) t.dispose();
      rt?.dispose();
    },
  };
  return rig;
}
