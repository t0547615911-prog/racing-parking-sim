/**
 * VirtualCockpitDisplay: the 12.3" digital instrument cluster of the premium cockpit.
 *
 * A self-contained 2D canvas renderer exposed as a THREE.CanvasTexture. Everything is drawn in a
 * fixed 1600 x 600 design space and uniformly scaled (letter-boxed) to the requested canvas size.
 *
 * Rendering strategy:
 *  - Per layout, one offscreen "base" layer (background, texture, vignette, unlit ticks, numerals,
 *    panel frames, labels) and one "lit" layer (bright ticks) are cached. They are rebuilt only when
 *    the layout is first used or when the bundled fonts finish loading.
 *  - Each redraw blits the base layer, reveals the lit ticks through a sector clip, then draws the
 *    dynamic parts (needles, arcs, LEDs, digits, g-meter, bars, texts).
 *  - Glows are pre-rendered sprites composited with 'lighter'; no shadowBlur in the hot path.
 *  - Strings are cached per value, sprites and gradients are created once.
 */
import * as THREE from 'three';
import { DEFAULT_INSTRUMENT_SPEC, type CockpitTelemetry, type DriveMode, type InstrumentSpec } from '../types';

// ------------------------------------------------------------------------------------------------
// Public types
// ------------------------------------------------------------------------------------------------

export interface VirtualCockpitOptions {
  /** Canvas width in px, default 1600. */
  width?: number;
  /** Canvas height in px, default 600 (about a 12.3" 8:3 panel). */
  height?: number;
  /** Default DEFAULT_INSTRUMENT_SPEC. */
  spec?: InstrumentSpec;
  /** Main accent colour (#rgb or #rrggbb), default '#e3192c'. */
  accent?: string;
  /** Redraw throttle, default 30. */
  maxFps?: number;
  /** Initial layout, default 'performance'. */
  layout?: DisplayLayout;
  /** Odometer start value in km, default 8426. Speed is integrated on top of it. */
  odometerKm?: number;
}

/** performance = big central rev counter; classic = two round dials (speed left, rpm right). */
export type DisplayLayout = 'performance' | 'classic';

/** Optional display-only fields that update() accepts on top of CockpitTelemetry. */
export interface DisplayTelemetryExtras {
  /** Live delta to the reference/best lap in seconds (negative = faster). */
  lapDelta?: number | null;
  /** Previous lap time in seconds. If omitted, it is captured when `lap` increments. */
  lastLapTime?: number | null;
}

// ------------------------------------------------------------------------------------------------
// Fonts (bundled OFL Barlow, loaded once per page)
// ------------------------------------------------------------------------------------------------

const COND_FAMILY = 'VCD Barlow Condensed';
const SANS_FAMILY = 'VCD Barlow';
const FALLBACK = '"Liberation Sans Narrow", "Arial Narrow", sans-serif';
const COND = `"${COND_FAMILY}", ${FALLBACK}`;
const SANS = `"${SANS_FAMILY}", ${FALLBACK}`;

let fontLoad: Promise<boolean> | null = null;

function loadFonts(): Promise<boolean> {
  if (fontLoad) return fontLoad;
  if (typeof document === 'undefined' || typeof FontFace === 'undefined') {
    fontLoad = Promise.resolve(false);
    return fontLoad;
  }
  const src = (u: URL) => `url("${u.href}") format("woff2")`;
  const faces = [
    new FontFace(COND_FAMILY, src(new URL('../assets/fonts/barlow-condensed-latin-500-normal.woff2', import.meta.url)), { weight: '500' }),
    new FontFace(COND_FAMILY, src(new URL('../assets/fonts/barlow-condensed-latin-600-normal.woff2', import.meta.url)), { weight: '600' }),
    new FontFace(COND_FAMILY, src(new URL('../assets/fonts/barlow-condensed-latin-700-normal.woff2', import.meta.url)), { weight: '700' }),
    new FontFace(SANS_FAMILY, src(new URL('../assets/fonts/barlow-latin-400-normal.woff2', import.meta.url)), { weight: '400' }),
    new FontFace(SANS_FAMILY, src(new URL('../assets/fonts/barlow-latin-500-normal.woff2', import.meta.url)), { weight: '500' }),
    new FontFace(SANS_FAMILY, src(new URL('../assets/fonts/barlow-latin-600-normal.woff2', import.meta.url)), { weight: '600' }),
  ];
  fontLoad = Promise.allSettled(
    faces.map((f) =>
      f.load().then((ff) => {
        document.fonts.add(ff);
        return ff;
      }),
    ),
  ).then((rs) => rs.some((r) => r.status === 'fulfilled'));
  return fontLoad;
}

// ------------------------------------------------------------------------------------------------
// Small helpers
// ------------------------------------------------------------------------------------------------

type RGB = readonly [number, number, number];

const W = 1600;
const H = 600;
const TAU = Math.PI * 2;
const DIAL_A0 = Math.PI * 0.75; // 135 deg, lower left
const DIAL_SWEEP = Math.PI * 1.5; // 270 deg clockwise

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
const smoothstep = (a: number, b: number, v: number) => {
  const t = clamp((v - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const easeOutCubic = (t: number) => 1 - (1 - t) * (1 - t) * (1 - t);
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

function parseColor(c: string, fallback: RGB): RGB {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim());
  if (!m) return fallback;
  let h = m[1];
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
  const v = parseInt(h, 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
const rgba = (c: RGB, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;
const mixRGB = (a: RGB, b: RGB, t: number): RGB => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
/** Push a colour to full display brightness for bloom (keeps hue, raises the max channel to 255). */
function luminous(c: RGB): RGB {
  const m = Math.max(c[0], c[1], c[2], 1);
  const k = 255 / m;
  return mixRGB([c[0] * k, c[1] * k, c[2] * k], [255, 255, 255], 0.12);
}

/** Deterministic PRNG for the background grain (stable screenshots). */
function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Critically damped smoother (SmoothDamp), stable for any dt. */
class Damped {
  x = 0;
  v = 0;
  constructor(public smoothTime: number) {}
  step(target: number, dt: number): number {
    if (dt <= 0) return this.x;
    const omega = 2 / Math.max(1e-4, this.smoothTime);
    const x = omega * dt;
    const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const change = this.x - target;
    const temp = (this.v + omega * change) * dt;
    this.v = (this.v - omega * temp) * exp;
    this.x = target + (change + temp) * exp;
    return this.x;
  }
  snap(v: number) {
    this.x = v;
    this.v = 0;
  }
}

/** Caches the formatted string of a numeric value (no allocation while the value is unchanged). */
class NumText {
  private last = Number.NaN;
  private str = '';
  constructor(private readonly fmt: (v: number) => string) {}
  get(v: number): string {
    if (v !== this.last && !(Number.isNaN(v) && Number.isNaN(this.last))) {
      this.last = v;
      this.str = this.fmt(v);
    }
    return this.str;
  }
}

/** Tabular-figure text: digits are laid out on a fixed advance so values never jitter. */
class TabFont {
  private readonly dw = new Float32Array(10);
  private cell = 0;
  private readonly other = new Map<string, number>();
  private ok = false;
  constructor(readonly font: string, private readonly tighten = 0) {}
  reset() {
    this.ok = false;
    this.other.clear();
  }
  private ensure(ctx: CanvasRenderingContext2D) {
    if (this.ok) return;
    ctx.font = this.font;
    let m = 0;
    for (let d = 0; d < 10; d++) {
      this.dw[d] = ctx.measureText(String(d)).width;
      if (this.dw[d] > m) m = this.dw[d];
    }
    this.cell = m - this.tighten;
    this.ok = true;
  }
  private charW(ctx: CanvasRenderingContext2D, ch: string, code: number): number {
    if (code >= 48 && code <= 57) return this.cell;
    let w = this.other.get(ch);
    if (w === undefined) {
      w = ctx.measureText(ch).width;
      this.other.set(ch, w);
    }
    return w;
  }
  width(ctx: CanvasRenderingContext2D, s: string): number {
    this.ensure(ctx);
    ctx.font = this.font;
    let w = 0;
    for (let i = 0; i < s.length; i++) w += this.charW(ctx, s.charAt(i), s.charCodeAt(i));
    return w;
  }
  /** align: 0 = left, 0.5 = centre, 1 = right. Returns the drawn width. */
  draw(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, align: number): number {
    const w = this.width(ctx, s);
    ctx.textAlign = 'left';
    let px = x - w * align;
    for (let i = 0; i < s.length; i++) {
      const code = s.charCodeAt(i);
      const ch = s.charAt(i);
      const cw = this.charW(ctx, ch, code);
      if (code >= 48 && code <= 57) ctx.fillText(ch, px + (cw - this.dw[code - 48]) * 0.5, y);
      else ctx.fillText(ch, px, y);
      px += cw;
    }
    return w;
  }
}

// Formatters (allocate only when the value changes, via NumText).
const pad2 = (n: number) => (n < 10 ? '0' : '') + n;
function fmtLap(s: number): string {
  if (!(s >= 0) || !Number.isFinite(s)) return '–:––.–––';
  const ms = Math.round(s * 1000);
  const m = Math.floor(ms / 60000);
  const sec = Math.floor(ms / 1000) % 60;
  const milli = ms % 1000;
  return `${m}:${pad2(sec)}.${milli < 10 ? '00' : milli < 100 ? '0' : ''}${milli}`;
}
const fmtDelta = (d: number) => (Number.isFinite(d) ? `${d < 0 ? '−' : '+'}${Math.abs(d).toFixed(2)}` : '–.––');
const fmtInt = (v: number) => (Number.isFinite(v) ? String(Math.round(v)) : '–');
const fmtTemp = (v: number) => (Number.isFinite(v) ? `${Math.round(v)}°C` : '–°C');
const fmtG = (v: number) => v.toFixed(2);
const fmtClock = (m: number) => {
  if (!Number.isFinite(m)) return '––:––';
  const mm = ((Math.floor(m) % 1440) + 1440) % 1440;
  return `${pad2(Math.floor(mm / 60))}:${pad2(mm % 60)}`;
};
const fmtOdo = (km: number) => {
  const s = String(Math.floor(km));
  let out = '';
  for (let i = 0; i < s.length; i++) {
    if (i > 0 && (s.length - i) % 3 === 0) out += '\u2009';
    out += s[i];
  }
  return out + ' km';
};

// ------------------------------------------------------------------------------------------------
// Palette and layout constants (design units, 1600 x 600)
// ------------------------------------------------------------------------------------------------

const C_WHITE: RGB = [244, 247, 251];
const C_COOL: RGB = [196, 210, 228];
const C_TXT2 = '#a2acb9';
const C_TXT3 = '#69727e';
const C_GREEN: RGB = [46, 226, 138];
const C_AMBER: RGB = [255, 172, 28];
const C_FAST: RGB = [70, 222, 140];

const MODE_LABEL: Record<DriveMode, string> = { comfort: 'COMFORT', dynamic: 'DYNAMIC', performance: 'PERFORMANCE' };
const MODE_LEVEL: Record<DriveMode, number> = { comfort: 1, dynamic: 2, performance: 3 };

const LED_N = 15;
const LED_W = 28;
const LED_H = 7;
const LED_GAP = 8;
const LED_Y = 26;
const LED_X0 = W / 2 - (LED_N * LED_W + (LED_N - 1) * LED_GAP) / 2;
const LED_PAD = 16;

const GM = { cx: 214, cy: 312, r: 118, maxG: 1.5 };
const BAR = { thrX: 404, brkX: 452, top: 194, bottom: 430, w: 10 };
const RP = { x: 1126, xr: 1538 };
const SEP_Y = 536.5;
const STATUS_Y = 577;
const TRAIL = 30;
const GEAR_ANIM = 0.24;
const MODE_ANIM = 0.5;

interface Dial {
  cx: number;
  cy: number;
  r: number;
  min: number;
  max: number;
  red: number;
  major: number;
  mid: number;
  minor: number;
  majorLen: number;
  midLen: number;
  minorLen: number;
  numStep: number;
  numDiv: number;
  numR: number;
  numFont: string;
  arcR: number;
  needleR0: number;
  needleR1: number;
  needleW0: number;
  needleW1: number;
  hub: boolean;
  /** Pre-computed numeral labels and positions. */
  labels: string[];
  labelVal: number[];
  labelX: number[];
  labelY: number[];
  /** Pixel-space rectangle of the lit layer to blit. */
  px: number;
  py: number;
  pw: number;
  ph: number;
  needleGrad: CanvasGradient | null;
}

interface Layers {
  base: HTMLCanvasElement;
  lit: HTMLCanvasElement;
  dials: Dial[];
}

const dialAngle = (d: Dial, v: number) => DIAL_A0 + DIAL_SWEEP * clamp((v - d.min) / (d.max - d.min), 0, 1);

function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.ceil(w));
  c.height = Math.max(1, Math.ceil(h));
  return c;
}
function ctx2d(c: HTMLCanvasElement): CanvasRenderingContext2D {
  const x = c.getContext('2d');
  if (!x) throw new Error('VirtualCockpitDisplay: 2D canvas context unavailable');
  return x;
}

// ------------------------------------------------------------------------------------------------
// The display
// ------------------------------------------------------------------------------------------------

export class VirtualCockpitDisplay {
  readonly canvas: HTMLCanvasElement;
  readonly texture: THREE.CanvasTexture;
  /** Resolves once the bundled fonts have loaded (or failed); the display redraws itself then. */
  readonly ready: Promise<void>;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly spec: InstrumentSpec;
  private readonly s: number;
  private readonly ox: number;
  private readonly oy: number;
  private readonly minInterval: number;
  private readonly accent: RGB;
  private readonly hot: RGB;
  private layout: DisplayLayout;
  private readonly layers = new Map<DisplayLayout, Layers>();
  private disposed = false;
  private acc = 0;
  private force = true;
  private time = 0;

  // Sprites and gradients, created once.
  private readonly ledOn: HTMLCanvasElement[] = [];
  private readonly ledRGB: RGB[] = [];
  private readonly glowHot: HTMLCanvasElement;
  private readonly glowWhite: HTMLCanvasElement;
  private readonly arcWhite: CanvasGradient;
  private readonly arcRed: CanvasGradient;
  private readonly thrGrad: CanvasGradient;
  private readonly brkGrad: CanvasGradient;
  private readonly hubSprite: HTMLCanvasElement;

  // Pre-built colour strings.
  private readonly cHot: string;
  private readonly cAccent: string;
  private readonly cWhite = rgba(C_WHITE);
  private readonly cFast = rgba(C_FAST);
  private readonly cCool = rgba(C_COOL);

  // Fonts used in the hot path.
  private readonly fGearPerf = `700 172px ${COND}`;
  private readonly fGearClassic = `700 150px ${COND}`;
  private readonly fNumPerf = `600 34px ${COND}`;
  private readonly fNumClassic = `600 26px ${COND}`;
  private readonly fLabel = `500 13px ${SANS}`;
  private readonly fUnit = `500 16px ${SANS}`;
  private readonly fTelltale = `700 14px ${COND}`;
  private readonly fMode = `600 21px ${COND}`;
  private readonly fObjective = `600 27px ${COND}`;
  private readonly fObjectiveSm = `600 20px ${COND}`;
  private readonly tSpeedPerf = new TabFont(`600 64px ${COND}`);
  private readonly tSpeedClassic = new TabFont(`600 58px ${COND}`);
  private readonly tLap = new TabFont(`600 70px ${COND}`, 2);
  private readonly tLapSm = new TabFont(`600 30px ${COND}`, 1);
  private readonly tVal = new TabFont(`600 22px ${COND}`);
  private readonly tValLg = new TabFont(`600 26px ${COND}`);
  private readonly tSmall = new TabFont(`500 18px ${COND}`);
  private readonly tClock = new TabFont(`600 25px ${COND}`);
  private readonly tGNow = new TabFont(`600 28px ${COND}`);

  // Latest telemetry (sanitised in place, same semantics as sanitizeTelemetry()).
  private readonly tel = {
    speed: 0,
    rpm: 0,
    gear: 'N',
    throttle: 0,
    brake: 0,
    accelLat: 0,
    accelLong: 0,
    mode: 'comfort' as DriveMode,
    limiter: false,
    handbrake: false,
    lapTime: Number.NaN,
    best: Number.NaN,
    lap: Number.NaN,
    totalLaps: Number.NaN,
    objective: '',
    outside: Number.NaN,
    oil: Number.NaN,
    coolant: Number.NaN,
    fuel: Number.NaN,
    clock: Number.NaN,
    lapDelta: Number.NaN,
    lastLap: Number.NaN,
  };

  // Animated state.
  private readonly rpmD = new Damped(0.075);
  private readonly spdD = new Damped(0.12);
  private readonly gxD = new Damped(0.09);
  private readonly gyD = new Damped(0.09);
  private readonly thrD = new Damped(0.045);
  private readonly brkD = new Damped(0.045);
  private readonly hintD = new Damped(0.08);
  private rpmShown = 0;
  private speedShown = 0;
  private gear = 'N';
  private prevGear = '';
  private gearT = 1;
  private mode: DriveMode = 'comfort';
  private prevMode: DriveMode | null = null;
  private modeT = 1;
  private modeW = 0;
  private modeWFor: DriveMode | null = null;
  private startupT = -1;
  private startupFade = 1;
  private readonly trailX = new Float32Array(TRAIL);
  private readonly trailY = new Float32Array(TRAIL);
  private trailHead = 0;
  private trailCount = 0;
  private peakL = 0;
  private peakR = 0;
  private peakAcc = 0;
  private peakBrk = 0;
  private odo: number;
  private prevLapNo = Number.NaN;
  private prevLapTime = Number.NaN;
  private prevBest = Number.NaN;
  private capturedLast = Number.NaN;
  private capturedDelta = Number.NaN;
  private objectiveFit = '';
  private objectiveSrc = '\u0000';
  private objectiveFitLayout: DisplayLayout | null = null;

  // Cached strings.
  private readonly sSpeed = new NumText(fmtInt);
  private readonly sLap = new NumText(fmtLap);
  private readonly sBest = new NumText(fmtLap);
  private readonly sLast = new NumText(fmtLap);
  private readonly sDelta = new NumText(fmtDelta);
  private readonly sOut = new NumText(fmtTemp);
  private readonly sOil = new NumText(fmtTemp);
  private readonly sCool = new NumText(fmtTemp);
  private readonly sClock = new NumText(fmtClock);
  private readonly sOdo = new NumText(fmtOdo);
  private readonly sThr = new NumText(fmtInt);
  private readonly sBrk = new NumText(fmtInt);
  private readonly sGNow = new NumText(fmtG);
  private readonly sPL = new NumText(fmtG);
  private readonly sPR = new NumText(fmtG);
  private readonly sPA = new NumText(fmtG);
  private readonly sPB = new NumText(fmtG);
  private readonly sLapNo = new NumText(fmtInt);
  private readonly sLapTot = new NumText(fmtInt);

  constructor(opts: VirtualCockpitOptions = {}) {
    const w = Math.max(16, Math.round(num(opts.width, 1600)));
    const h = Math.max(16, Math.round(num(opts.height, 600)));
    const sp = opts.spec ?? DEFAULT_INSTRUMENT_SPEC;
    const maxRpm = Math.max(1000, num(sp.maxRpm, DEFAULT_INSTRUMENT_SPEC.maxRpm));
    this.spec = {
      idleRpm: clamp(num(sp.idleRpm, DEFAULT_INSTRUMENT_SPEC.idleRpm), 0, maxRpm * 0.5),
      redlineRpm: clamp(num(sp.redlineRpm, maxRpm), maxRpm * 0.5, maxRpm),
      maxRpm,
      maxSpeedKmh: Math.max(40, num(sp.maxSpeedKmh, DEFAULT_INSTRUMENT_SPEC.maxSpeedKmh)),
      gears: Math.max(1, Math.round(num(sp.gears, DEFAULT_INSTRUMENT_SPEC.gears))),
    };
    this.layout = opts.layout ?? 'performance';
    this.minInterval = 1 / clamp(num(opts.maxFps, 30), 1, 240);
    this.odo = Math.max(0, num(opts.odometerKm, 8426));
    this.accent = parseColor(opts.accent ?? '#e3192c', [227, 25, 44]);
    this.hot = luminous(this.accent);
    this.cHot = rgba(this.hot);
    this.cAccent = rgba(this.accent);

    this.s = Math.min(w / W, h / H);
    this.ox = (w - W * this.s) / 2;
    this.oy = (h - H * this.s) / 2;

    this.canvas = makeCanvas(w, h);
    this.ctx = ctx2d(this.canvas);

    // LED colours: green, amber, red (5 each for the default 15).
    for (let i = 0; i < LED_N; i++) {
      const band = (i * 3) / LED_N;
      const c = band < 1 ? C_GREEN : band < 2 ? C_AMBER : this.hot;
      this.ledRGB.push(c);
    }
    const uniq = [C_GREEN, C_AMBER, this.hot];
    const sprites = uniq.map((c) => this.makeLedSprite(c));
    for (let i = 0; i < LED_N; i++) this.ledOn.push(sprites[uniq.indexOf(this.ledRGB[i])]);
    this.glowHot = this.makeGlow(this.hot, 72);
    this.glowWhite = this.makeGlow(C_WHITE, 48);
    this.hubSprite = this.makeHub();

    const ctx = this.ctx;
    const k = DIAL_SWEEP / TAU;
    const mkArc = (c: RGB) => {
      const g = ctx.createConicGradient(0, 0, 0);
      g.addColorStop(0, rgba(c, 0));
      g.addColorStop(k * 0.5, rgba(c, 0.07));
      g.addColorStop(k * 0.86, rgba(c, 0.38));
      g.addColorStop(k * 0.975, rgba(c, 0.9));
      g.addColorStop(k, rgba(c, 1));
      g.addColorStop(Math.min(1, k + 0.002), rgba(c, 0));
      g.addColorStop(1, rgba(c, 0));
      return g;
    };
    this.arcWhite = mkArc(C_WHITE);
    this.arcRed = mkArc(this.hot);
    this.thrGrad = ctx.createLinearGradient(0, BAR.bottom, 0, BAR.top);
    this.thrGrad.addColorStop(0, rgba(C_COOL, 0.35));
    this.thrGrad.addColorStop(1, rgba(C_WHITE, 1));
    this.brkGrad = ctx.createLinearGradient(0, BAR.bottom, 0, BAR.top);
    this.brkGrad.addColorStop(0, rgba(this.accent, 0.45));
    this.brkGrad.addColorStop(1, rgba(this.hot, 1));

    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;

    this.ready = loadFonts().then((ok) => {
      if (this.disposed || !ok) return;
      this.invalidateLayers();
      this.force = true;
      // Redraw immediately so the texture is right even before the next update().
      this.render();
      this.texture.needsUpdate = true;
    });

    this.render();
    this.texture.needsUpdate = true;
  }

  setLayout(layout: DisplayLayout): void {
    if (layout !== 'performance' && layout !== 'classic') return;
    if (layout === this.layout) return;
    this.layout = layout;
    this.force = true;
  }

  /** Ignition animation: needle sweep to max and back, shift lights cascade (~1.6 s). */
  playStartup(): void {
    this.startupT = 0;
    this.startupFade = 0;
    this.force = true;
  }

  /** Call every frame. Internally throttled to maxFps; animations use dt. Returns true if it redrew. */
  update(t: Partial<CockpitTelemetry> & DisplayTelemetryExtras, dt: number): boolean {
    if (this.disposed) return false;
    this.read(t ?? {});
    const d = dt > 0 && Number.isFinite(dt) ? Math.min(dt, 1) : 0;
    this.acc += d;
    if (!this.force && this.acc < this.minInterval * 0.98) return false;
    const step = Math.min(this.acc, 0.25);
    this.acc = 0;
    this.force = false;
    this.advance(step);
    this.render();
    this.texture.needsUpdate = true;
    return true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.invalidateLayers();
    this.texture.dispose();
    for (const c of this.ledOn) c.width = c.height = 0;
    this.glowHot.width = this.glowHot.height = 0;
    this.glowWhite.width = this.glowWhite.height = 0;
    this.hubSprite.width = this.hubSprite.height = 0;
  }

  // ----------------------------------------------------------------------------------------------
  // Telemetry intake and animation state
  // ----------------------------------------------------------------------------------------------

  private read(t: Partial<CockpitTelemetry> & DisplayTelemetryExtras) {
    const T = this.tel;
    T.speed = Math.abs(num(t.speedKmh, 0));
    T.rpm = Math.max(0, num(t.rpm, 0));
    T.gear = typeof t.gear === 'string' && t.gear.length ? t.gear : 'N';
    T.throttle = clamp(num(t.throttle, 0), 0, 1);
    T.brake = clamp(num(t.brake, 0), 0, 1);
    T.accelLat = num(t.accelLat, 0);
    T.accelLong = num(t.accelLong, 0);
    if (t.driveMode === 'comfort' || t.driveMode === 'dynamic' || t.driveMode === 'performance') T.mode = t.driveMode;
    T.limiter = typeof t.limiter === 'boolean' ? t.limiter : T.rpm >= this.spec.redlineRpm + 40;
    T.handbrake = t.handbrake === true;
    T.lapTime = num(t.lapTime, Number.NaN);
    T.best = num(t.bestLapTime, Number.NaN);
    T.lap = num(t.lap, Number.NaN);
    T.totalLaps = num(t.totalLaps, Number.NaN);
    T.objective = typeof t.objective === 'string' ? t.objective : '';
    T.outside = num(t.outsideTempC, Number.NaN);
    T.oil = num(t.oilTempC, Number.NaN);
    T.coolant = num(t.coolantTempC, Number.NaN);
    T.fuel = num(t.fuel, Number.NaN);
    T.clock = num(t.clockMinutes, Number.NaN);
    T.lapDelta = num(t.lapDelta, Number.NaN);
    T.lastLap = num(t.lastLapTime, Number.NaN);
  }

  private advance(dt: number) {
    const T = this.tel;
    const sp = this.spec;
    this.time += dt;

    const rpm = this.rpmD.step(T.rpm, dt);
    const spd = this.spdD.step(T.speed, dt);
    const gx = this.gxD.step(T.accelLat / 9.81, dt);
    const gy = this.gyD.step(T.accelLong / 9.81, dt);
    this.thrD.step(T.throttle, dt);
    this.brkD.step(T.brake, dt);

    // Ignition sweep overrides the shown needle values.
    this.rpmShown = rpm;
    this.speedShown = spd;
    if (this.startupT >= 0) {
      this.startupT += dt;
      const u = this.startupT;
      this.startupFade = smoothstep(0, 0.28, u);
      let k = 0;
      if (u < 0.15) k = 0;
      else if (u < 0.78) k = easeInOutCubic((u - 0.15) / 0.63);
      else if (u < 0.94) k = 1;
      else if (u < 1.6) k = 1 - easeInOutCubic((u - 0.94) / 0.66);
      else this.startupT = -1;
      this.rpmShown = rpm + (sp.maxRpm - rpm) * k;
      this.speedShown = spd + (sp.maxSpeedKmh - spd) * k;
    } else this.startupFade = 1;

    // Gear change animation.
    if (T.gear !== this.gear) {
      this.prevGear = this.gear;
      this.gear = T.gear;
      this.gearT = 0;
    } else if (this.gearT < 1) this.gearT = Math.min(1, this.gearT + dt / GEAR_ANIM);

    // Drive mode change animation.
    if (T.mode !== this.mode) {
      this.prevMode = this.mode;
      this.mode = T.mode;
      this.modeT = 0;
    } else if (this.modeT < 1) this.modeT = Math.min(1, this.modeT + dt / MODE_ANIM);

    // Shift-up hint.
    const g = this.gear.charCodeAt(0) - 48;
    const wantHint = this.startupT < 0 && this.gear.length === 1 && g >= 1 && g < sp.gears && rpm >= sp.redlineRpm - 380;
    this.hintD.step(wantHint ? 1 : 0, dt);

    // g-meter trail and peaks.
    if (dt > 0) {
      this.trailX[this.trailHead] = gx;
      this.trailY[this.trailHead] = gy;
      this.trailHead = (this.trailHead + 1) % TRAIL;
      if (this.trailCount < TRAIL) this.trailCount++;
    }
    if (gx > this.peakR) this.peakR = gx;
    if (-gx > this.peakL) this.peakL = -gx;
    if (gy > this.peakAcc) this.peakAcc = gy;
    if (-gy > this.peakBrk) this.peakBrk = -gy;

    this.odo += (T.speed * dt) / 3600;

    // Lap bookkeeping: capture last lap time and its delta when the lap counter advances.
    const lapNo = T.lap;
    const lapAdvanced = Number.isFinite(lapNo) && Number.isFinite(this.prevLapNo) && lapNo > this.prevLapNo;
    const lapReset = !Number.isFinite(lapNo) && T.lapTime < this.prevLapTime - 2;
    if ((lapAdvanced || lapReset) && this.prevLapTime > 0) {
      this.capturedLast = this.prevLapTime;
      this.capturedDelta = Number.isFinite(this.prevBest) ? this.prevLapTime - this.prevBest : Number.NaN;
    }
    this.prevLapNo = lapNo;
    this.prevLapTime = T.lapTime;
    this.prevBest = T.best;
  }

  // ----------------------------------------------------------------------------------------------
  // Sprites
  // ----------------------------------------------------------------------------------------------

  private makeLedSprite(c: RGB): HTMLCanvasElement {
    const s = this.s;
    const cv = makeCanvas((LED_W + LED_PAD * 2) * s, (LED_H + LED_PAD * 2) * s);
    const x = ctx2d(cv);
    x.scale(s, s);
    x.shadowColor = rgba(c, 0.95);
    x.shadowBlur = 14 * s;
    x.fillStyle = rgba(c, 1);
    x.beginPath();
    x.roundRect(LED_PAD, LED_PAD, LED_W, LED_H, LED_H / 2);
    x.fill();
    x.shadowBlur = 5 * s;
    x.fill();
    x.shadowColor = 'transparent';
    x.shadowBlur = 0;
    // White-hot core so the LED blooms like a real emitter.
    const core = x.createLinearGradient(0, LED_PAD, 0, LED_PAD + LED_H);
    core.addColorStop(0, rgba(mixRGB(c, [255, 255, 255], 0.32), 1));
    core.addColorStop(1, rgba(c, 1));
    x.fillStyle = core;
    x.beginPath();
    x.roundRect(LED_PAD + 1.5, LED_PAD + 1.5, LED_W - 3, LED_H - 3, (LED_H - 3) / 2);
    x.fill();
    return cv;
  }

  private makeGlow(c: RGB, size: number): HTMLCanvasElement {
    const s = this.s;
    const cv = makeCanvas(size * s, size * s);
    const x = ctx2d(cv);
    const r = (size * s) / 2;
    const g = x.createRadialGradient(r, r, 0, r, r, r);
    g.addColorStop(0, rgba(c, 0.85));
    g.addColorStop(0.18, rgba(c, 0.42));
    g.addColorStop(0.45, rgba(c, 0.12));
    g.addColorStop(1, rgba(c, 0));
    x.fillStyle = g;
    x.fillRect(0, 0, size * s, size * s);
    return cv;
  }

  private makeHub(): HTMLCanvasElement {
    const s = this.s;
    const size = 64;
    const cv = makeCanvas(size * s, size * s);
    const x = ctx2d(cv);
    x.scale(s, s);
    const c = size / 2;
    const g = x.createRadialGradient(c, c - 6, 2, c, c, 22);
    g.addColorStop(0, '#2a3038');
    g.addColorStop(1, '#0b0d10');
    x.fillStyle = g;
    x.beginPath();
    x.arc(c, c, 20, 0, TAU);
    x.fill();
    x.lineWidth = 1;
    x.strokeStyle = 'rgba(255,255,255,0.22)';
    x.stroke();
    x.fillStyle = '#05060a';
    x.beginPath();
    x.arc(c, c, 6, 0, TAU);
    x.fill();
    return cv;
  }

  // ----------------------------------------------------------------------------------------------
  // Static layers
  // ----------------------------------------------------------------------------------------------

  private invalidateLayers() {
    for (const l of this.layers.values()) {
      l.base.width = l.base.height = 0;
      l.lit.width = l.lit.height = 0;
    }
    this.layers.clear();
    for (const t of [this.tSpeedPerf, this.tSpeedClassic, this.tLap, this.tLapSm, this.tVal, this.tValLg, this.tSmall, this.tClock, this.tGNow]) t.reset();
    this.objectiveSrc = '\u0000';
    this.modeWFor = null;
  }

  private getLayers(): Layers {
    let l = this.layers.get(this.layout);
    if (!l) {
      l = this.buildLayers(this.layout);
      this.layers.set(this.layout, l);
    }
    return l;
  }

  private makeDials(layout: DisplayLayout): Dial[] {
    const sp = this.spec;
    const base = (o: Partial<Dial> & Pick<Dial, 'cx' | 'cy' | 'r' | 'min' | 'max' | 'red'>): Dial => ({
      major: 1000,
      mid: 500,
      minor: 100,
      majorLen: 20,
      midLen: 12,
      minorLen: 7,
      numStep: 1000,
      numDiv: 1000,
      numR: o.r - 46,
      numFont: this.fNumPerf,
      arcR: o.r + 8,
      needleR0: o.r - 74,
      needleR1: o.r + 12,
      needleW0: 6,
      needleW1: 2.2,
      hub: false,
      labels: [],
      labelVal: [],
      labelX: [],
      labelY: [],
      px: 0,
      py: 0,
      pw: 0,
      ph: 0,
      needleGrad: null,
      ...o,
    });
    if (layout === 'performance') {
      return [base({ cx: 800, cy: 302, r: 240, min: 0, max: sp.maxRpm, red: sp.redlineRpm })];
    }
    const spdMajor = sp.maxSpeedKmh > 400 ? 40 : 20;
    const r = 222;
    return [
      base({
        cx: 410, cy: 292, r, min: 0, max: sp.maxSpeedKmh, red: Infinity,
        major: spdMajor, mid: spdMajor / 2, minor: spdMajor / 4,
        majorLen: 16, midLen: 10, minorLen: 6,
        numStep: spdMajor * 2, numDiv: 1, numR: r - 40, numFont: this.fNumClassic,
        arcR: r + 7, needleR0: -30, needleR1: r - 2, needleW0: 7, needleW1: 2, hub: true,
      }),
      base({
        cx: 1190, cy: 292, r, min: 0, max: sp.maxRpm, red: sp.redlineRpm,
        major: 1000, mid: 500, minor: 250,
        majorLen: 16, midLen: 10, minorLen: 6,
        numStep: 1000, numDiv: 1000, numR: r - 42, numFont: `600 32px ${COND}`,
        arcR: r + 7, needleR0: -30, needleR1: r - 2, needleW0: 7, needleW1: 2, hub: true,
      }),
    ];
  }

  private buildLayers(layout: DisplayLayout): Layers {
    const base = makeCanvas(this.canvas.width, this.canvas.height);
    const lit = makeCanvas(this.canvas.width, this.canvas.height);
    const b = ctx2d(base);
    const l = ctx2d(lit);
    b.setTransform(this.s, 0, 0, this.s, this.ox, this.oy);
    l.setTransform(this.s, 0, 0, this.s, this.ox, this.oy);

    this.drawBackground(b);
    this.drawLedHousing(b);
    const dials = this.makeDials(layout);
    for (const d of dials) this.prepareDial(d, b);
    if (layout === 'performance') this.drawPerformanceStatic(b, dials[0]);
    else this.drawClassicStatic(b, dials);
    for (const d of dials) {
      this.drawDialStatic(b, d);
      this.drawTicks(l, d, true);
    }
    this.drawStatusStatic(b);
    b.setTransform(1, 0, 0, 1, 0, 0);
    return { base, lit, dials };
  }

  private prepareDial(d: Dial, c: CanvasRenderingContext2D) {
    const pad = 24;
    const x0 = Math.max(0, Math.floor((d.cx - d.r - pad) * this.s + this.ox));
    const y0 = Math.max(0, Math.floor((d.cy - d.r - pad) * this.s + this.oy));
    const x1 = Math.min(this.canvas.width, Math.ceil((d.cx + d.r + pad) * this.s + this.ox));
    const y1 = Math.min(this.canvas.height, Math.ceil((d.cy + d.r + pad) * this.s + this.oy));
    d.px = x0;
    d.py = y0;
    d.pw = Math.max(1, x1 - x0);
    d.ph = Math.max(1, y1 - y0);
    for (let v = d.min; v <= d.max + 1e-6; v += d.numStep) {
      const a = dialAngle(d, v);
      d.labels.push(String(Math.round(v / d.numDiv)));
      d.labelVal.push(v);
      d.labelX.push(d.cx + Math.cos(a) * d.numR);
      d.labelY.push(d.cy + Math.sin(a) * d.numR);
    }
    const g = c.createLinearGradient(d.needleR0, 0, d.needleR1, 0);
    if (d.hub) {
      g.addColorStop(0, rgba(this.hot, 0.55));
      g.addColorStop(0.2, rgba(this.hot, 0.9));
      g.addColorStop(0.85, rgba(this.hot, 1));
      g.addColorStop(1, rgba(mixRGB(this.hot, [255, 255, 255], 0.55), 1));
    } else {
      g.addColorStop(0, rgba(this.hot, 0));
      g.addColorStop(0.3, rgba(this.hot, 0.55));
      g.addColorStop(0.8, rgba(this.hot, 1));
      g.addColorStop(1, rgba(mixRGB(this.hot, [255, 255, 255], 0.55), 1));
    }
    d.needleGrad = g;
  }

  private drawBackground(c: CanvasRenderingContext2D) {
    c.fillStyle = '#040506';
    c.fillRect(-W, -H, W * 3, H * 3);
    // Cool central lift so the panel does not read as flat black.
    let g = c.createRadialGradient(800, 300, 0, 800, 300, 820);
    g.addColorStop(0, 'rgba(26,32,41,0.85)');
    g.addColorStop(0.45, 'rgba(15,19,25,0.7)');
    g.addColorStop(1, 'rgba(6,7,9,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, W, H);

    // Fine grain (deterministic).
    const tile = makeCanvas(192, 192);
    const tx = ctx2d(tile);
    const img = tx.createImageData(192, 192);
    const rnd = mulberry32(0x5eed);
    for (let i = 0; i < img.data.length; i += 4) {
      const n = rnd();
      const light = n > 0.5;
      const v = light ? 255 : 0;
      img.data[i] = v;
      img.data[i + 1] = v;
      img.data[i + 2] = v;
      img.data[i + 3] = Math.round(Math.abs(n - 0.5) * 2 * (light ? 9 : 22));
    }
    tx.putImageData(img, 0, 0);
    const pat = c.createPattern(tile, 'repeat');
    if (pat) {
      c.fillStyle = pat;
      c.fillRect(0, 0, W, H);
    }
    // Hairline micro-structure: very faint horizontal lines, like a fine display mask.
    c.fillStyle = 'rgba(255,255,255,0.008)';
    for (let y = 0; y < H; y += 3) c.fillRect(0, y, W, 1);

    // Elliptical vignette.
    c.save();
    c.translate(800, 300);
    c.scale(1, 0.48);
    g = c.createRadialGradient(0, 0, 380, 0, 0, 980);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(0.6, 'rgba(0,0,0,0.45)');
    g.addColorStop(1, 'rgba(0,0,0,0.85)');
    c.fillStyle = g;
    c.fillRect(-W, -H * 2, W * 2, H * 4);
    c.restore();
  }

  private drawLedHousing(c: CanvasRenderingContext2D) {
    for (let i = 0; i < LED_N; i++) {
      const x = LED_X0 + i * (LED_W + LED_GAP);
      c.beginPath();
      c.roundRect(x, LED_Y - LED_H / 2, LED_W, LED_H, LED_H / 2);
      c.fillStyle = rgba(this.ledRGB[i], 0.1);
      c.fill();
      c.lineWidth = 1;
      c.strokeStyle = 'rgba(255,255,255,0.06)';
      c.stroke();
    }
  }

  private label(c: CanvasRenderingContext2D, text: string, x: number, y: number, align: CanvasTextAlign = 'left', color = C_TXT3, font = this.fLabel, spacing = '1.6px') {
    c.font = font;
    c.letterSpacing = spacing;
    c.textAlign = align;
    c.textBaseline = 'alphabetic';
    c.fillStyle = color;
    c.fillText(text, x, y);
    c.letterSpacing = '0px';
  }

  private panel(c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
    const g = c.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, 'rgba(255,255,255,0.028)');
    g.addColorStop(1, 'rgba(255,255,255,0.006)');
    c.beginPath();
    c.roundRect(x, y, w, h, 18);
    c.fillStyle = g;
    c.fill();
    const s = c.createLinearGradient(0, y, 0, y + h);
    s.addColorStop(0, 'rgba(255,255,255,0.11)');
    s.addColorStop(0.5, 'rgba(255,255,255,0.045)');
    s.addColorStop(1, 'rgba(255,255,255,0.02)');
    c.lineWidth = 1;
    c.strokeStyle = s;
    c.stroke();
  }

  private title(c: CanvasRenderingContext2D, text: string, x: number, y: number) {
    c.fillStyle = this.cAccent;
    c.fillRect(x, y - 10, 2, 11);
    this.label(c, text, x + 10, y, 'left', C_TXT2, `600 13px ${SANS}`, '2.2px');
  }

  private hline(c: CanvasRenderingContext2D, x0: number, x1: number, y: number, a: number) {
    const g = c.createLinearGradient(x0, 0, x1, 0);
    g.addColorStop(0, `rgba(255,255,255,0)`);
    g.addColorStop(0.12, `rgba(255,255,255,${a})`);
    g.addColorStop(0.88, `rgba(255,255,255,${a})`);
    g.addColorStop(1, `rgba(255,255,255,0)`);
    c.fillStyle = g;
    c.fillRect(x0, Math.floor(y), x1 - x0, 1);
  }

  private drawPerformanceStatic(c: CanvasRenderingContext2D, d: Dial) {
    // Dial face: soft disc, inner ring.
    let g = c.createRadialGradient(d.cx, d.cy, 0, d.cx, d.cy, d.r + 40);
    g.addColorStop(0, 'rgba(24,29,37,0.75)');
    g.addColorStop(0.62, 'rgba(14,17,22,0.55)');
    g.addColorStop(0.9, 'rgba(8,10,13,0.25)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(d.cx, d.cy, d.r + 40, 0, TAU);
    c.fill();

    const ri = d.r - 82;
    g = c.createRadialGradient(d.cx, d.cy - ri * 0.4, 0, d.cx, d.cy, ri);
    g.addColorStop(0, 'rgba(255,255,255,0.035)');
    g.addColorStop(1, 'rgba(255,255,255,0.0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(d.cx, d.cy, ri, 0, TAU);
    c.fill();
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(255,255,255,0.075)';
    c.stroke();

    // Fine 1° graduation ring just inside the inner ring (technical detail).
    c.strokeStyle = 'rgba(255,255,255,0.05)';
    c.beginPath();
    for (let i = 0; i <= 90; i++) {
      const a = DIAL_A0 + (DIAL_SWEEP * i) / 90;
      const r0 = ri + 4;
      const r1 = ri + (i % 10 === 0 ? 10 : 7);
      c.moveTo(d.cx + Math.cos(a) * r0, d.cy + Math.sin(a) * r0);
      c.lineTo(d.cx + Math.cos(a) * r1, d.cy + Math.sin(a) * r1);
    }
    c.stroke();

    this.label(c, 'km/h', d.cx, d.cy + 138, 'center', C_TXT2, `500 16px ${SANS}`, '1px');
    this.label(c, '1/min × 1000', d.cx, d.cy + 222, 'center', C_TXT3, `500 12px ${SANS}`, '2px');

    // Left panel: g-meter and pedals.
    this.panel(c, 36, 62, 468, 458);
    this.title(c, 'G-FORCE', 60, 98);
    const { cx, cy, r } = GM;
    g = c.createRadialGradient(cx, cy, 0, cx, cy, r);
    g.addColorStop(0, 'rgba(255,255,255,0.03)');
    g.addColorStop(1, 'rgba(255,255,255,0.0)');
    c.fillStyle = g;
    c.beginPath();
    c.arc(cx, cy, r, 0, TAU);
    c.fill();
    c.lineWidth = 1;
    for (let i = 1; i <= 3; i++) {
      c.strokeStyle = i === 3 ? 'rgba(255,255,255,0.2)' : i === 2 ? 'rgba(255,255,255,0.1)' : 'rgba(255,255,255,0.065)';
      c.beginPath();
      c.arc(cx, cy, (r * i) / 3, 0, TAU);
      c.stroke();
    }
    c.strokeStyle = 'rgba(255,255,255,0.09)';
    c.beginPath();
    c.moveTo(cx - r - 8, cy + 0.5);
    c.lineTo(cx + r + 8, cy + 0.5);
    c.moveTo(cx + 0.5, cy - r - 8);
    c.lineTo(cx + 0.5, cy + r + 8);
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,0.16)';
    c.beginPath();
    for (let i = -6; i <= 6; i++) {
      if (i === 0) continue;
      const o = (r * i) / 6;
      const l = i % 2 === 0 ? 4 : 2.5;
      c.moveTo(cx + o, cy - l);
      c.lineTo(cx + o, cy + l);
      c.moveTo(cx - l, cy + o);
      c.lineTo(cx + l, cy + o);
    }
    c.stroke();
    for (let i = 1; i <= 3; i++) {
      const rr = (r * i) / 3;
      this.label(c, (0.5 * i).toFixed(1), cx + rr * 0.7071 + 4, cy - rr * 0.7071 - 3, 'left', 'rgba(150,160,174,0.55)', `500 11px ${SANS}`, '0.5px');
    }
    // Pedal bars.
    for (const [x, name] of [[BAR.thrX, 'THR'], [BAR.brkX, 'BRK']] as const) {
      c.fillStyle = 'rgba(255,255,255,0.055)';
      c.beginPath();
      c.roundRect(x - BAR.w / 2, BAR.top, BAR.w, BAR.bottom - BAR.top, 2);
      c.fill();
      c.fillStyle = 'rgba(255,255,255,0.18)';
      for (let i = 1; i < 4; i++) {
        const y = Math.round(BAR.bottom - ((BAR.bottom - BAR.top) * i) / 4);
        c.fillRect(x + BAR.w / 2 + 3, y, 4, 1);
      }
      this.label(c, name, x, BAR.bottom + 28, 'center', C_TXT3, this.fLabel, '1.6px');
    }
    this.label(c, 'PEDALS', (BAR.thrX + BAR.brkX) / 2, 98, 'center', C_TXT3, this.fLabel, '1.6px');

    // Right panel: timing.
    this.panel(c, 1096, 62, 468, 458);
    this.title(c, 'LAP TIME', RP.x, 98);
    this.hline(c, RP.x - 8, RP.xr + 8, 206, 0.08);
    this.label(c, 'BEST', RP.x, 245);
    this.label(c, 'LAST', RP.x, 281);
    this.label(c, 'DELTA', RP.x, 317);
    c.fillStyle = 'rgba(255,255,255,0.06)';
    c.fillRect(RP.x, 336, RP.xr - RP.x, 3);
    c.fillStyle = 'rgba(255,255,255,0.35)';
    const mid = Math.round((RP.x + RP.xr) / 2);
    c.fillRect(mid, 331, 1, 13);
    this.hline(c, RP.x - 8, RP.xr + 8, 376, 0.08);
    this.title(c, 'OBJECTIVE', RP.x, 414);
  }

  private drawClassicStatic(c: CanvasRenderingContext2D, dials: Dial[]) {
    for (const d of dials) {
      // Dial face and bezel.
      let g = c.createRadialGradient(d.cx, d.cy - d.r * 0.25, 0, d.cx, d.cy, d.r + 16);
      g.addColorStop(0, 'rgba(26,31,39,0.9)');
      g.addColorStop(0.75, 'rgba(13,16,20,0.9)');
      g.addColorStop(1, 'rgba(7,8,10,0.9)');
      c.fillStyle = g;
      c.beginPath();
      c.arc(d.cx, d.cy, d.r + 16, 0, TAU);
      c.fill();
      g = c.createLinearGradient(0, d.cy - d.r - 16, 0, d.cy + d.r + 16);
      g.addColorStop(0, 'rgba(255,255,255,0.28)');
      g.addColorStop(0.5, 'rgba(255,255,255,0.07)');
      g.addColorStop(1, 'rgba(255,255,255,0.14)');
      c.lineWidth = 1.5;
      c.strokeStyle = g;
      c.stroke();
      c.lineWidth = 1;
      c.strokeStyle = 'rgba(255,255,255,0.05)';
      c.beginPath();
      c.arc(d.cx, d.cy, d.r + 11, 0, TAU);
      c.stroke();
      c.strokeStyle = 'rgba(255,255,255,0.06)';
      c.beginPath();
      c.arc(d.cx, d.cy, d.r - 74, 0, TAU);
      c.stroke();
    }
    this.label(c, 'km/h', dials[0].cx, dials[0].cy + 112, 'center', C_TXT3, `500 14px ${SANS}`, '1.5px');
    this.label(c, '1/min × 1000', dials[1].cx, dials[1].cy + 112, 'center', C_TXT3, `500 12px ${SANS}`, '2px');
    this.label(c, 'km/h', 800, 438, 'center', C_TXT2, `500 15px ${SANS}`, '1px');
    this.label(c, 'LAP', 800, 104, 'center', C_TXT3, this.fLabel, '2px');
  }

  private drawDialStatic(c: CanvasRenderingContext2D, d: Dial) {
    const a1 = DIAL_A0 + DIAL_SWEEP;
    // Track for the active arc.
    c.lineWidth = 1;
    c.strokeStyle = 'rgba(255,255,255,0.09)';
    c.beginPath();
    c.arc(d.cx, d.cy, d.arcR, DIAL_A0, a1);
    c.stroke();
    // Red zone band.
    if (d.red < d.max) {
      c.lineWidth = 3;
      c.strokeStyle = rgba(this.accent, 0.55);
      c.beginPath();
      c.arc(d.cx, d.cy, d.arcR, dialAngle(d, d.red), a1);
      c.stroke();
    }
    this.drawTicks(c, d, false);
    // Unlit numerals.
    c.font = d.numFont;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    for (let i = 0; i < d.labels.length; i++) {
      c.fillStyle = d.labelVal[i] >= d.red ? rgba(this.accent, 0.8) : 'rgba(150,160,174,0.62)';
      c.fillText(d.labels[i], d.labelX[i], d.labelY[i] + 1);
    }
    c.textBaseline = 'alphabetic';
  }

  private drawTicks(c: CanvasRenderingContext2D, d: Dial, lit: boolean) {
    c.lineCap = 'butt';
    const n = Math.round((d.max - d.min) / d.minor);
    for (let i = 0; i <= n; i++) {
      const v = d.min + i * d.minor;
      const isMajor = Math.abs(v / d.major - Math.round(v / d.major)) < 1e-6;
      const isMid = !isMajor && d.mid > 0 && Math.abs(v / d.mid - Math.round(v / d.mid)) < 1e-6;
      const len = isMajor ? d.majorLen : isMid ? d.midLen : d.minorLen;
      const w = isMajor ? 2.6 : isMid ? 1.7 : 1.1;
      const red = v >= d.red;
      if (lit) c.strokeStyle = red ? this.cHot : isMajor ? '#ffffff' : 'rgba(236,242,250,0.92)';
      else c.strokeStyle = red ? rgba(this.accent, isMajor ? 0.8 : 0.6) : isMajor ? 'rgba(186,198,214,0.55)' : 'rgba(170,182,198,0.3)';
      const a = dialAngle(d, v);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      c.lineWidth = w;
      c.beginPath();
      c.moveTo(d.cx + ca * (d.r - len), d.cy + sa * (d.r - len));
      c.lineTo(d.cx + ca * d.r, d.cy + sa * d.r);
      c.stroke();
    }
  }

  private drawStatusStatic(c: CanvasRenderingContext2D) {
    const g = c.createLinearGradient(40, 0, 1560, 0);
    g.addColorStop(0, 'rgba(255,255,255,0)');
    g.addColorStop(0.08, 'rgba(255,255,255,0.1)');
    g.addColorStop(0.44, 'rgba(255,255,255,0.1)');
    g.addColorStop(0.47, 'rgba(255,255,255,0)');
    g.addColorStop(0.53, 'rgba(255,255,255,0)');
    g.addColorStop(0.56, 'rgba(255,255,255,0.1)');
    g.addColorStop(0.92, 'rgba(255,255,255,0.1)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g;
    c.fillRect(40, Math.floor(SEP_Y), 1520, 1);
    this.label(c, 'OUT', 344, STATUS_Y, 'right');
    this.label(c, 'OIL', 1004, STATUS_Y, 'right');
    this.label(c, 'COOLANT', 1150, STATUS_Y, 'right');
    this.label(c, 'FUEL', 1292, STATUS_Y, 'right');
    this.label(c, 'ODO', 1452, STATUS_Y, 'right');
    // Fuel segments (unlit).
    c.fillStyle = 'rgba(255,255,255,0.08)';
    for (let i = 0; i < 10; i++) c.fillRect(1302 + i * 10, STATUS_Y - 11, 8, 6);
  }

  // ----------------------------------------------------------------------------------------------
  // Dynamic rendering
  // ----------------------------------------------------------------------------------------------

  private render() {
    const ctx = this.ctx;
    const L = this.getLayers();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(L.base, 0, 0);
    ctx.setTransform(this.s, 0, 0, this.s, this.ox, this.oy);
    ctx.textBaseline = 'alphabetic';
    ctx.letterSpacing = '0px';

    this.drawLeds();
    if (this.layout === 'performance') this.renderPerformance(L);
    else this.renderClassic(L);
    this.drawStatus();

    if (this.startupFade < 1) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1 - this.startupFade;
      ctx.fillStyle = '#000';
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.globalAlpha = 1;
    }
  }

  private drawLeds() {
    const ctx = this.ctx;
    const sp = this.spec;
    const T = this.tel;
    const start = sp.redlineRpm - (sp.redlineRpm - sp.idleRpm) * 0.25;
    const end = sp.redlineRpm - 160;
    const flashing = T.limiter && this.startupT < 0;
    const flashOn = Math.floor(this.time * 12) % 2 === 0;
    const f = ((this.rpmShown - start) / (end - start)) * LED_N;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < LED_N; i++) {
      const a = flashing ? (flashOn ? 1 : 0) : clamp(f - i, 0, 1);
      if (a <= 0.003) continue;
      ctx.globalAlpha = a;
      ctx.drawImage(this.ledOn[i], LED_X0 + i * (LED_W + LED_GAP) - LED_PAD, LED_Y - LED_H / 2 - LED_PAD, LED_W + LED_PAD * 2, LED_H + LED_PAD * 2);
    }
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /** Lit ticks + numerals up to the value, the glowing arc and the needle. */
  private drawDialActive(L: Layers, d: Dial, v: number) {
    const ctx = this.ctx;
    const ang = dialAngle(d, v);
    const span = ang - DIAL_A0;

    if (span > 0.002) {
      // Reveal the lit tick layer through a sector clip.
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(d.cx, d.cy);
      ctx.arc(d.cx, d.cy, d.r + 4, DIAL_A0 - 0.01, ang);
      ctx.closePath();
      ctx.clip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(L.lit, d.px, d.py, d.pw, d.ph, d.px, d.py, d.pw, d.ph);
      ctx.restore();

      // Glowing arc: conic gradient rotated so its bright end sits at the needle.
      ctx.save();
      ctx.translate(d.cx, d.cy);
      ctx.rotate(ang - DIAL_SWEEP);
      const from = DIAL_SWEEP - span;
      const redA = d.red < d.max ? dialAngle(d, d.red) : Infinity;
      ctx.lineCap = 'butt';
      ctx.globalCompositeOperation = 'lighter';
      ctx.strokeStyle = ang > redA ? this.arcRed : this.arcWhite;
      ctx.globalAlpha = 0.12;
      ctx.lineWidth = 14;
      ctx.beginPath();
      ctx.arc(0, 0, d.arcR, from, DIAL_SWEEP);
      ctx.stroke();
      ctx.globalAlpha = 0.3;
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    }

    // Numerals light up as the needle passes them.
    ctx.font = d.numFont;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const fade = d.minor * 1.5;
    for (let i = 0; i < d.labels.length; i++) {
      const a = smoothstep(d.labelVal[i] - fade, d.labelVal[i] + fade * 0.3, v);
      if (a <= 0.01) break;
      ctx.globalAlpha = a;
      ctx.fillStyle = d.labelVal[i] >= d.red ? this.cHot : this.cWhite;
      ctx.fillText(d.labels[i], d.labelX[i], d.labelY[i] + 1);
    }
    ctx.globalAlpha = 1;
    ctx.textBaseline = 'alphabetic';

    // Needle.
    ctx.save();
    ctx.translate(d.cx, d.cy);
    ctx.rotate(ang);
    if (d.needleGrad) ctx.fillStyle = d.needleGrad;
    ctx.beginPath();
    ctx.moveTo(d.needleR0, -d.needleW0 / 2);
    ctx.lineTo(d.needleR1 - 2, -d.needleW1 / 2);
    ctx.lineTo(d.needleR1, 0);
    ctx.lineTo(d.needleR1 - 2, d.needleW1 / 2);
    ctx.lineTo(d.needleR0, d.needleW0 / 2);
    ctx.closePath();
    ctx.fill();
    // Hot core along the outer part of the needle.
    ctx.fillStyle = 'rgba(255,236,236,0.9)';
    ctx.fillRect(d.needleR1 - 34, -0.5, 30, 1);
    ctx.globalCompositeOperation = 'lighter';
    const gs = 64;
    ctx.globalAlpha = 0.75;
    ctx.drawImage(this.glowHot, d.needleR1 - 10 - gs / 2, -gs / 2, gs, gs);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.restore();
    if (d.hub) ctx.drawImage(this.hubSprite, d.cx - 32, d.cy - 32, 64, 64);
  }

  private drawGear(cx: number, cy: number, big: boolean) {
    const ctx = this.ctx;
    const size = big ? 172 : 150;
    ctx.font = big ? this.fGearPerf : this.fGearClassic;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'alphabetic';
    const base = size * 0.35; // ~half cap height
    // The new gear replaces the old one at once and settles in: a short scale-down with a fade-up
    // and a small slide that hints the direction (up from below on upshifts, down on downshifts).
    const e = easeOutCubic(this.gearT);
    const gNew = this.gear.charCodeAt(0) - 48;
    const gOld = this.prevGear.charCodeAt(0) - 48;
    const dir = this.gear.length === 1 && this.prevGear.length === 1 && gNew >= 0 && gNew <= 9 && gOld >= 0 && gOld <= 9 ? Math.sign(gNew - gOld) : 0;
    const sc = 1.09 - 0.09 * e;
    ctx.save();
    ctx.translate(cx, cy + dir * 12 * (1 - e));
    ctx.scale(sc, sc);
    ctx.globalAlpha = 0.3 + 0.7 * e;
    ctx.fillStyle = this.gear === 'N' ? '#b3bcc8' : this.cWhite;
    ctx.fillText(this.gear, 0, base);
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  private drawShiftHint(cx: number, y: number) {
    const k = this.hintD.x;
    if (k < 0.02) return;
    const ctx = this.ctx;
    ctx.lineWidth = 2.5;
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'butt';
    ctx.strokeStyle = this.tel.limiter ? this.cHot : this.cWhite;
    for (let i = 0; i < 2; i++) {
      const pulse = 0.5 + 0.5 * Math.sin(this.time * TAU * 2.2 - i * 1.4);
      ctx.globalAlpha = k * (0.3 + 0.7 * pulse) * (i === 0 ? 1 : 0.75);
      const yy = y - i * 10 - (1 - k) * 6;
      ctx.beginPath();
      ctx.moveTo(cx - 13, yy + 6);
      ctx.lineTo(cx, yy - 5);
      ctx.lineTo(cx + 13, yy + 6);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  private renderPerformance(L: Layers) {
    const ctx = this.ctx;
    const d = L.dials[0];
    this.drawDialActive(L, d, this.rpmShown);

    // Centre: gear, shift hint, digital speed.
    this.drawShiftHint(d.cx, d.cy - 112);
    this.drawGear(d.cx, d.cy - 14, true);
    ctx.fillStyle = this.cWhite;
    this.tSpeedPerf.draw(ctx, this.sSpeed.get(Math.round(this.spdD.x)), d.cx, d.cy + 116, 0.5);

    this.drawGMeter();
    this.drawPedals();
    this.drawTiming();
  }

  private drawGMeter() {
    const ctx = this.ctx;
    const { cx, cy, r, maxG } = GM;
    const k = r / maxG;
    const lim = maxG * 1.04;
    // Trail (oldest to newest).
    ctx.lineCap = 'round';
    ctx.lineWidth = 2;
    ctx.strokeStyle = this.cWhite;
    const n = this.trailCount;
    let px = 0;
    let py = 0;
    for (let i = 0; i < n; i++) {
      const idx = (this.trailHead - n + i + TRAIL) % TRAIL;
      let gx = this.trailX[idx];
      let gy = this.trailY[idx];
      const m = Math.hypot(gx, gy);
      if (m > lim) {
        gx *= lim / m;
        gy *= lim / m;
      }
      const x = cx + gx * k;
      const y = cy + gy * k;
      if (i > 0) {
        const t = i / n;
        ctx.globalAlpha = t * t * 0.55;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(x, y);
        ctx.stroke();
      }
      px = x;
      py = y;
    }
    ctx.globalAlpha = 1;
    // Dot.
    let gx = this.gxD.x;
    let gy = this.gyD.x;
    const m = Math.hypot(gx, gy);
    if (m > lim) {
      gx *= lim / m;
      gy *= lim / m;
    }
    const x = cx + gx * k;
    const y = cy + gy * k;
    ctx.globalCompositeOperation = 'lighter';
    ctx.globalAlpha = 0.8;
    ctx.drawImage(this.glowWhite, x - 24, y - 24, 48, 48);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, TAU);
    ctx.fill();

    // Current combined g (header, right aligned) and peaks.
    ctx.fillStyle = this.cWhite;
    this.tGNow.draw(ctx, this.sGNow.get(Math.round(Math.hypot(this.gxD.x, this.gyD.x) * 100) / 100), 330, 100, 1);
    ctx.font = this.fUnit;
    ctx.fillStyle = C_TXT2;
    ctx.textAlign = 'left';
    ctx.fillText('g', 334, 100);

    ctx.fillStyle = '#8c96a3';
    this.tSmall.draw(ctx, this.sPB.get(Math.round(this.peakBrk * 100) / 100), cx, cy - r - 14, 0.5);
    this.tSmall.draw(ctx, this.sPA.get(Math.round(this.peakAcc * 100) / 100), cx, cy + r + 28, 0.5);
    this.tSmall.draw(ctx, this.sPL.get(Math.round(this.peakL * 100) / 100), cx - r - 14, cy + 6, 1);
    this.tSmall.draw(ctx, this.sPR.get(Math.round(this.peakR * 100) / 100), cx + r + 14, cy + 6, 0);
    // Peak markers on the axes.
    ctx.fillStyle = this.cHot;
    if (this.peakBrk > 0.05) ctx.fillRect(cx - 5, cy - Math.min(this.peakBrk, lim) * k - 0.75, 10, 1.5);
    if (this.peakAcc > 0.05) ctx.fillRect(cx - 5, cy + Math.min(this.peakAcc, lim) * k - 0.75, 10, 1.5);
    if (this.peakL > 0.05) ctx.fillRect(cx - Math.min(this.peakL, lim) * k - 0.75, cy - 5, 1.5, 10);
    if (this.peakR > 0.05) ctx.fillRect(cx + Math.min(this.peakR, lim) * k - 0.75, cy - 5, 1.5, 10);
  }

  private drawPedals() {
    const ctx = this.ctx;
    const h = BAR.bottom - BAR.top;
    const thr = clamp(this.thrD.x, 0, 1);
    const brk = clamp(this.brkD.x, 0, 1);
    if (thr > 0.002) {
      ctx.fillStyle = this.thrGrad;
      ctx.fillRect(BAR.thrX - BAR.w / 2, BAR.bottom - h * thr, BAR.w, h * thr);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(BAR.thrX - BAR.w / 2, BAR.bottom - h * thr, BAR.w, 2);
    }
    if (brk > 0.002) {
      ctx.fillStyle = this.brkGrad;
      ctx.fillRect(BAR.brkX - BAR.w / 2, BAR.bottom - h * brk, BAR.w, h * brk);
      ctx.fillStyle = this.cHot;
      ctx.fillRect(BAR.brkX - BAR.w / 2, BAR.bottom - h * brk, BAR.w, 2);
    }
    ctx.fillStyle = this.cWhite;
    this.tSmall.draw(ctx, this.sThr.get(Math.round(thr * 100)), BAR.thrX, BAR.top - 14, 0.5);
    this.tSmall.draw(ctx, this.sBrk.get(Math.round(brk * 100)), BAR.brkX, BAR.top - 14, 0.5);
  }

  private currentDelta(): number {
    const T = this.tel;
    return Number.isFinite(T.lapDelta) ? T.lapDelta : this.capturedDelta;
  }

  private drawTiming() {
    const ctx = this.ctx;
    const T = this.tel;
    // Lap counter (right of the title).
    if (Number.isFinite(T.lap)) {
      ctx.fillStyle = this.cWhite;
      let x = RP.xr;
      if (Number.isFinite(T.totalLaps)) {
        x -= this.tVal.draw(ctx, this.sLapTot.get(T.totalLaps), x, 99, 1);
        ctx.fillStyle = C_TXT3;
        x -= this.tVal.draw(ctx, ' / ', x, 99, 1);
        ctx.fillStyle = this.cWhite;
      }
      x -= this.tVal.draw(ctx, this.sLapNo.get(T.lap), x, 99, 1);
      ctx.font = this.fLabel;
      ctx.letterSpacing = '1.6px';
      ctx.textAlign = 'right';
      ctx.fillStyle = C_TXT3;
      ctx.fillText('LAP', x - 10, 98);
      ctx.letterSpacing = '0px';
    }
    // Current lap time.
    ctx.fillStyle = Number.isFinite(T.lapTime) ? this.cWhite : C_TXT3;
    this.tLap.draw(ctx, this.sLap.get(T.lapTime), RP.x - 2, 180, 0);

    ctx.fillStyle = '#d5dce5';
    this.tValLg.draw(ctx, this.sBest.get(T.best), RP.xr, 246, 1);
    const last = Number.isFinite(T.lastLap) ? T.lastLap : this.capturedLast;
    ctx.fillStyle = C_TXT2;
    this.tValLg.draw(ctx, this.sLast.get(last), RP.xr, 282, 1);

    const delta = this.currentDelta();
    const has = Number.isFinite(delta);
    const col = !has ? C_TXT3 : delta <= 0 ? this.cFast : this.cHot;
    ctx.fillStyle = col;
    this.tValLg.draw(ctx, this.sDelta.get(has ? Math.round(delta * 100) / 100 : Number.NaN), RP.xr, 318, 1);
    if (has) {
      const mid = Math.round((RP.x + RP.xr) / 2);
      const half = (RP.xr - RP.x) / 2;
      const len = clamp(Math.abs(delta) / 1.0, 0, 1) * half;
      ctx.fillRect(delta < 0 ? mid - len : mid + 1, 336, len, 3);
    }

    // Objective (fitted to the panel once per change).
    if (T.objective) {
      ctx.font = this.fObjective;
      ctx.letterSpacing = '0.5px';
      const s = this.fitObjective(T.objective, RP.xr - RP.x);
      ctx.fillStyle = this.cWhite;
      ctx.textAlign = 'left';
      ctx.fillText(s, RP.x, 456);
      ctx.letterSpacing = '0px';
    } else {
      this.label(ctx, '—', RP.x, 456, 'left', C_TXT3, this.fObjective, '0px');
    }
  }

  private fitObjective(src: string, maxW: number): string {
    if (src === this.objectiveSrc && this.objectiveFitLayout === this.layout) return this.objectiveFit;
    const ctx = this.ctx;
    let s = src.toUpperCase();
    if (ctx.measureText(s).width > maxW) {
      while (s.length > 1 && ctx.measureText(s + '…').width > maxW) s = s.slice(0, -1);
      s = s.trimEnd() + '…';
    }
    this.objectiveSrc = src;
    this.objectiveFit = s;
    this.objectiveFitLayout = this.layout;
    return s;
  }

  private renderClassic(L: Layers) {
    const ctx = this.ctx;
    const [ds, dr] = L.dials;
    this.drawDialActive(L, ds, this.speedShown);
    this.drawDialActive(L, dr, this.rpmShown);

    const T = this.tel;
    // Centre column.
    ctx.fillStyle = Number.isFinite(T.lapTime) ? this.cWhite : C_TXT3;
    this.tLapSm.draw(ctx, this.sLap.get(T.lapTime), 800, 140, 0.5);
    const delta = this.currentDelta();
    if (Number.isFinite(delta)) {
      ctx.fillStyle = delta <= 0 ? this.cFast : this.cHot;
      this.tSmall.draw(ctx, this.sDelta.get(Math.round(delta * 100) / 100), 800, 168, 0.5);
    }
    this.drawShiftHint(800, 202);
    this.drawGear(800, 296, false);
    ctx.fillStyle = this.cWhite;
    this.tSpeedClassic.draw(ctx, this.sSpeed.get(Math.round(this.spdD.x)), 800, 414, 0.5);
    if (T.objective) {
      ctx.font = this.fObjectiveSm;
      ctx.letterSpacing = '0.5px';
      const s = this.fitObjective(T.objective, 400);
      ctx.fillStyle = '#c9d1db';
      ctx.textAlign = 'center';
      ctx.fillText(s, 800, 496);
      ctx.letterSpacing = '0px';
    }
  }

  private drawStatus() {
    const ctx = this.ctx;
    const T = this.tel;
    const y = STATUS_Y;

    // Drive mode: level bars + label, cross-faded on change.
    const e = easeOutCubic(this.modeT);
    const lvl = MODE_LEVEL[this.mode];
    const prevLvl = this.prevMode ? MODE_LEVEL[this.prevMode] : lvl;
    const modeCol = this.mode === 'performance' ? this.cHot : this.mode === 'dynamic' ? this.cWhite : this.cCool;
    for (let i = 0; i < 3; i++) {
      const bh = 7 + i * 4;
      const x = 52 + i * 6;
      const on = i < lvl ? smoothstep(i * 0.2, i * 0.2 + 0.45, this.modeT) : i < prevLvl ? 1 - e : 0;
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x, y - bh, 3, bh);
      if (on > 0.01) {
        ctx.globalAlpha = on;
        ctx.fillStyle = modeCol;
        ctx.fillRect(x, y - bh, 3, bh);
        ctx.globalAlpha = 1;
      }
    }
    ctx.font = this.fMode;
    ctx.letterSpacing = '2.4px';
    ctx.textAlign = 'left';
    if (this.modeWFor !== this.mode) {
      this.modeW = ctx.measureText(MODE_LABEL[this.mode]).width;
      this.modeWFor = this.mode;
    }
    const outK = smoothstep(0, 0.4, this.modeT);
    const inK = easeOutCubic(smoothstep(0.25, 1, this.modeT));
    if (this.prevMode && outK < 1) {
      ctx.globalAlpha = 1 - outK;
      ctx.fillStyle = this.cWhite;
      ctx.fillText(MODE_LABEL[this.prevMode], 80, y - 1 - outK * 5);
    }
    ctx.globalAlpha = inK;
    ctx.fillStyle = this.cWhite;
    ctx.fillText(MODE_LABEL[this.mode], 80, y - 1 + (1 - inK) * 6);
    // Underline sweep confirming the new mode.
    if (this.modeT < 1 && this.prevMode) {
      ctx.globalAlpha = 1 - smoothstep(0.65, 1, this.modeT);
      ctx.fillStyle = modeCol;
      ctx.fillRect(80, y + 7, (this.modeW - 2.4) * e, 1.5);
    }
    ctx.globalAlpha = 1;
    ctx.letterSpacing = '0px';

    ctx.fillStyle = '#e6ebf1';
    this.tVal.draw(ctx, this.sOut.get(Math.round(T.outside)), 352, y, 0);
    this.tVal.draw(ctx, this.sOil.get(Math.round(T.oil)), 1012, y, 0);
    this.tVal.draw(ctx, this.sCool.get(Math.round(T.coolant)), 1158, y, 0);
    ctx.fillStyle = '#ffffff';
    this.tClock.draw(ctx, this.sClock.get(Math.floor(T.clock)), 800, y + 1, 0.5);
    ctx.fillStyle = '#e6ebf1';
    this.tVal.draw(ctx, this.sOdo.get(Math.floor(this.odo)), 1460, y, 0);

    // Fuel segments.
    if (Number.isFinite(T.fuel)) {
      const f = clamp(T.fuel, 0, 1) * 10;
      ctx.fillStyle = T.fuel < 0.15 ? rgba(C_AMBER) : '#e9eef4';
      for (let i = 0; i < 10; i++) {
        const a = clamp(f - i, 0, 1);
        if (a <= 0) break;
        ctx.globalAlpha = 0.25 + 0.75 * a;
        ctx.fillRect(1302 + i * 10, y - 11, 8 * Math.max(a, 0.999), 6);
      }
      ctx.globalAlpha = 1;
    }

    // Parking-brake telltale (accent), left of the clock.
    if (T.handbrake) {
      ctx.strokeStyle = this.cHot;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(724, y - 8, 10, 0, TAU);
      ctx.stroke();
      ctx.font = this.fTelltale;
      ctx.textAlign = 'center';
      ctx.fillStyle = this.cHot;
      ctx.fillText('P', 724, y - 3);
    }
  }
}
