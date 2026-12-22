/**
 * Procedural CanvasTextures with a module-level cache (never disposed per level).
 */
import * as THREE from 'three';

const cache = new Map<string, THREE.Texture>();

export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return [c, c.getContext('2d')!];
}

function noise(ctx: CanvasRenderingContext2D, w: number, h: number, amount: number, seed: number) {
  const r = rng(seed);
  const img = ctx.getImageData(0, 0, w, h);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = (r() - 0.5) * amount;
    d[i] = Math.max(0, Math.min(255, d[i] + n));
    d[i + 1] = Math.max(0, Math.min(255, d[i + 1] + n));
    d[i + 2] = Math.max(0, Math.min(255, d[i + 2] + n));
  }
  ctx.putImageData(img, 0, 0);
}

function blotches(ctx: CanvasRenderingContext2D, w: number, h: number, n: number, color: string, maxR: number, alpha: number, seed: number) {
  const r = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = r() * w;
    const y = r() * h;
    const rad = maxR * (0.3 + r() * 0.7);
    for (const ox of [-w, 0, w]) {
      for (const oy of [-h, 0, h]) {
        const g = ctx.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, rad);
        g.addColorStop(0, color);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.globalAlpha = alpha * r();
        ctx.fillStyle = g;
        ctx.fillRect(x + ox - rad, y + oy - rad, rad * 2, rad * 2);
      }
    }
  }
  ctx.globalAlpha = 1;
}

function finish(c: HTMLCanvasElement, srgb = true): THREE.CanvasTexture {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function cached(key: string, make: () => THREE.Texture): THREE.Texture {
  let t = cache.get(key);
  if (!t) {
    t = make();
    cache.set(key, t);
  }
  return t;
}

/** Asphalt: procedural immediately, swapped for the CC0 photo texture when it loads. */
export function asphaltTexture(): THREE.Texture {
  return cached('asphalt', () => {
    const [c, ctx] = canvas(512, 512);
    ctx.fillStyle = '#3a3b3d';
    ctx.fillRect(0, 0, 512, 512);
    blotches(ctx, 512, 512, 40, '#2a2b2d', 90, 0.5, 11);
    blotches(ctx, 512, 512, 25, '#4a4a4a', 70, 0.35, 12);
    noise(ctx, 512, 512, 46, 13);
    const r = rng(14);
    for (let i = 0; i < 2500; i++) {
      const v = 70 + r() * 70;
      ctx.fillStyle = `rgb(${v},${v},${v})`;
      ctx.fillRect(r() * 512, r() * 512, 1 + r() * 1.5, 1 + r() * 1.5);
    }
    const tex = finish(c);
    try {
      const url = `${import.meta.env.BASE_URL ?? '/'}assets/textures/asphalt_02_diff_1k.jpg`;
      new THREE.ImageLoader().load(
        url,
        (img) => {
          tex.dispose(); // size changes -> force fresh GPU allocation
          (tex as THREE.Texture).image = img;
          tex.userData.photo = true;
          tex.needsUpdate = true;
        },
        undefined,
        () => {
          /* keep procedural fallback */
        },
      );
    } catch {
      /* keep procedural fallback */
    }
    return tex;
  });
}

export function concreteTexture(): THREE.Texture {
  return cached('concrete', () => {
    const [c, ctx] = canvas(512, 512);
    ctx.fillStyle = '#8d8c88';
    ctx.fillRect(0, 0, 512, 512);
    blotches(ctx, 512, 512, 50, '#6f6e6a', 80, 0.45, 21);
    blotches(ctx, 512, 512, 30, '#a5a49f', 60, 0.35, 22);
    noise(ctx, 512, 512, 28, 23);
    ctx.strokeStyle = 'rgba(40,40,40,0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(0, 1);
    ctx.lineTo(512, 1);
    ctx.moveTo(1, 0);
    ctx.lineTo(1, 512);
    ctx.stroke();
    return finish(c);
  });
}

export function groundTexture(kind: GroundKind): THREE.Texture {
  return cached('ground-' + kind, () => {
    const [c, ctx] = canvas(512, 512);
    if (kind === 'grass') {
      ctx.fillStyle = '#4b6b2f';
      ctx.fillRect(0, 0, 512, 512);
      blotches(ctx, 512, 512, 60, '#3a5a22', 90, 0.6, 31);
      blotches(ctx, 512, 512, 40, '#6b7e3a', 70, 0.4, 32);
      const r = rng(33);
      for (let i = 0; i < 9000; i++) {
        const g = 70 + r() * 70;
        ctx.fillStyle = `rgba(${g * 0.6},${g},${g * 0.35},0.6)`;
        ctx.fillRect(r() * 512, r() * 512, 1, 2 + r() * 3);
      }
      noise(ctx, 512, 512, 22, 34);
    } else if (kind === 'dirt') {
      ctx.fillStyle = '#6e6152';
      ctx.fillRect(0, 0, 512, 512);
      blotches(ctx, 512, 512, 60, '#4f463c', 90, 0.5, 41);
      blotches(ctx, 512, 512, 40, '#8a7a66', 70, 0.4, 42);
      noise(ctx, 512, 512, 40, 43);
    } else if (kind === 'pavement') {
      ctx.fillStyle = '#8e8b85';
      ctx.fillRect(0, 0, 512, 512);
      noise(ctx, 512, 512, 22, 51);
      const r = rng(52);
      for (let y = 0; y < 4; y++) {
        for (let x = 0; x < 4; x++) {
          const v = 125 + r() * 30;
          ctx.fillStyle = `rgba(${v},${v - 2},${v - 6},0.35)`;
          ctx.fillRect(x * 128 + 2, y * 128 + 2, 124, 124);
        }
      }
      ctx.strokeStyle = 'rgba(50,50,50,0.55)';
      ctx.lineWidth = 3;
      for (let i = 0; i <= 4; i++) {
        ctx.beginPath();
        ctx.moveTo(i * 128, 0);
        ctx.lineTo(i * 128, 512);
        ctx.moveTo(0, i * 128);
        ctx.lineTo(512, i * 128);
        ctx.stroke();
      }
    } else if (kind === 'roof') {
      ctx.fillStyle = '#6d6c6a';
      ctx.fillRect(0, 0, 512, 512);
      blotches(ctx, 512, 512, 50, '#55534f', 90, 0.5, 61);
      noise(ctx, 512, 512, 30, 62);
      ctx.strokeStyle = 'rgba(25,25,25,0.6)';
      ctx.lineWidth = 4;
      ctx.strokeRect(2, 2, 508, 508);
    } else {
      // garage / dark polished concrete
      ctx.fillStyle = '#5d5d5c';
      ctx.fillRect(0, 0, 512, 512);
      blotches(ctx, 512, 512, 60, '#4a4a49', 100, 0.55, 71);
      blotches(ctx, 512, 512, 30, '#727170', 60, 0.35, 72);
      noise(ctx, 512, 512, 18, 73);
    }
    return finish(c);
  });
}

export type GroundKind = 'grass' | 'dirt' | 'pavement' | 'roof' | 'garage';

/** Facade: 4x4 window cells per tile; the cell margin (u,v near 0) is plain wall (used for roofs). */
export function facadeTextures(): { map: THREE.Texture; emissive: THREE.Texture; rough: THREE.Texture } {
  const map = cached('facade-map', () => {
    const [c, ctx] = canvas(256, 256);
    ctx.fillStyle = '#d8d6d2';
    ctx.fillRect(0, 0, 256, 256);
    noise(ctx, 256, 256, 14, 81);
    const r = rng(82);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        const gx = x * 64 + 12;
        const gy = y * 64 + 14;
        const g = ctx.createLinearGradient(0, gy, 0, gy + 40);
        const b = 50 + r() * 40;
        g.addColorStop(0, `rgb(${b + 40},${b + 55},${b + 75})`);
        g.addColorStop(1, `rgb(${b * 0.5},${b * 0.6},${b * 0.75})`);
        ctx.fillStyle = g;
        ctx.fillRect(gx, gy, 40, 40);
        ctx.fillStyle = 'rgba(40,40,40,0.8)';
        ctx.fillRect(gx + 19, gy, 2, 40);
        ctx.fillStyle = 'rgba(255,255,255,0.25)';
        ctx.fillRect(gx - 2, gy + 40, 44, 3);
      }
    }
    return finish(c);
  });
  const emissive = cached('facade-emissive', () => {
    const [c, ctx] = canvas(256, 256);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, 256, 256);
    const r = rng(83);
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 4; x++) {
        if (r() < 0.45) continue;
        const warm = r() < 0.7;
        const v = 0.55 + r() * 0.45;
        ctx.fillStyle = warm ? `rgb(${255 * v},${200 * v},${120 * v})` : `rgb(${190 * v},${215 * v},${255 * v})`;
        ctx.fillRect(x * 64 + 12, y * 64 + 14, 40, 40);
      }
    }
    return finish(c);
  });
  const rough = cached('facade-rough', () => {
    const [c, ctx] = canvas(256, 256);
    ctx.fillStyle = '#e6e6e6';
    ctx.fillRect(0, 0, 256, 256);
    ctx.fillStyle = '#262626';
    for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) ctx.fillRect(x * 64 + 12, y * 64 + 14, 40, 40);
    return finish(c, false);
  });
  return { map, emissive, rough };
}

export function crateTexture(): THREE.Texture {
  return cached('crate', () => {
    const [c, ctx] = canvas(128, 128);
    ctx.fillStyle = '#9a7246';
    ctx.fillRect(0, 0, 128, 128);
    ctx.fillStyle = 'rgba(60,40,20,0.5)';
    for (let i = 0; i < 6; i++) ctx.fillRect(0, i * 21 + 19, 128, 2);
    ctx.strokeStyle = '#5e4326';
    ctx.lineWidth = 10;
    ctx.strokeRect(5, 5, 118, 118);
    ctx.beginPath();
    ctx.moveTo(8, 8);
    ctx.lineTo(120, 120);
    ctx.stroke();
    noise(ctx, 128, 128, 30, 91);
    return finish(c);
  });
}

export function glowSpriteTexture(): THREE.Texture {
  return cached('glow', () => {
    const [c, ctx] = canvas(64, 64);
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.25, 'rgba(255,240,200,0.55)');
    g.addColorStop(1, 'rgba(255,220,160,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

/** Vertical gradient for gate curtains / beams (white, alpha from texture). */
export function gradientTexture(): THREE.Texture {
  return cached('vgrad', () => {
    const [c, ctx] = canvas(4, 128);
    const g = ctx.createLinearGradient(0, 0, 0, 128);
    g.addColorStop(0, 'rgba(255,255,255,0.0)');
    g.addColorStop(0.6, 'rgba(255,255,255,0.35)');
    g.addColorStop(1, 'rgba(255,255,255,0.9)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 4, 128);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  });
}

/** Per-gate banner (not cached; caller disposes). */
export function bannerTexture(label: string, finishLine: boolean): THREE.CanvasTexture {
  const [c, ctx] = canvas(512, 64);
  if (finishLine) {
    for (let y = 0; y < 4; y++) for (let x = 0; x < 32; x++) {
      ctx.fillStyle = (x + y) % 2 ? '#111' : '#f4f4f4';
      ctx.fillRect(x * 16, y * 16, 16, 16);
    }
    ctx.fillStyle = 'rgba(0,0,0,0.65)';
    ctx.fillRect(170, 8, 172, 48);
  } else {
    ctx.fillStyle = '#10161f';
    ctx.fillRect(0, 0, 512, 64);
    ctx.fillStyle = '#ffffff';
    for (let i = 0; i < 6; i++) {
      const x = 20 + i * 18;
      ctx.beginPath();
      ctx.moveTo(x, 14);
      ctx.lineTo(x + 10, 32);
      ctx.lineTo(x, 50);
      ctx.lineTo(x + 6, 50);
      ctx.lineTo(x + 16, 32);
      ctx.lineTo(x + 6, 14);
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(492 - i * 18, 14);
      ctx.lineTo(502 - i * 18, 32);
      ctx.lineTo(492 - i * 18, 50);
      ctx.lineTo(498 - i * 18, 50);
      ctx.lineTo(508 - i * 18, 32);
      ctx.lineTo(498 - i * 18, 14);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 38px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 33);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
