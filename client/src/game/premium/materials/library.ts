/**
 * Cockpit material library: physically based presets for a premium sports-car interior.
 *
 * All materials are MeshPhysicalMaterial / MeshStandardMaterial patched for baked AO, rely on the
 * scene's environment map (scene.environment) for reflections, and use metre-scaled UVs.
 * Interior materials use a reduced envMapIntensity: the cabin roof blocks most of the sky.
 */
import * as THREE from 'three';
import type { QualityLevel } from '../types';
import { enableBakedAO } from './bakedAO';
import {
  alcantaraSet,
  brushedSet,
  carbonSet,
  flakeSet,
  grilleSet,
  leatherSet,
  perforatedSet,
  quiltSet,
  softTouchSet,
  type PBRSet,
} from './textures';

export interface TrimPreset {
  id: string;
  label: string;
  /** Main leather (dash top, door tops, seat bolsters). sRGB hex. */
  leather: string;
  /** Seat/door insert leather (quilted). */
  insert: string;
  /** Alcantara (headliner, pillars, wheel rim grips). */
  alcantara: string;
  /** Contrast stitching & the 12 o'clock marker. */
  stitch: string;
  /** Interior accent (seat belt, ambient light, display accent). */
  accent: string;
  /** Ambient LED colour. */
  ambient: string;
}

export const TRIM_PRESETS: TrimPreset[] = [
  // Albedos are kept physically plausible: "black" leather reflects ~3-4 % (sRGB ≈ #2a2a2c), never #000.
  { id: 'nero-rosso', label: 'Nero / Rosso performance', leather: '#2a2a2c', insert: '#2d2d30', alcantara: '#2c2c2f', stitch: '#c4122f', accent: '#d0142c', ambient: '#ff2a3a' },
  { id: 'cognac', label: 'Cognac Nappa', leather: '#6b371b', insert: '#7a4424', alcantara: '#2c2927', stitch: '#e9dcc6', accent: '#c8a27a', ambient: '#ffb36b' },
  { id: 'express-red', label: 'Express red', leather: '#741019', insert: '#80141d', alcantara: '#2a2a2c', stitch: '#26262a', accent: '#e3192c', ambient: '#ff3344' },
  { id: 'ice-grey', label: 'Ice grey / Nero', leather: '#2a2a2c', insert: '#9a9c9e', alcantara: '#3a3b3e', stitch: '#c9ccd0', accent: '#7fc2ff', ambient: '#9fd6ff' },
];

export interface PaintPreset {
  id: string;
  label: string;
  color: string;
  metalness: number;
  roughness: number;
  /** Pearl / colour-shift tint seen at grazing angles (iridescence-free approximation via sheen). */
  flakes: number;
}

export const PAINT_PRESETS: PaintPreset[] = [
  { id: 'graphite', label: 'Graphite grey pearl', color: '#3a3d42', metalness: 0.75, roughness: 0.32, flakes: 0.55 },
  { id: 'ultra-blue', label: 'Ultra blue metallic', color: '#0f2d7a', metalness: 0.7, roughness: 0.3, flakes: 0.6 },
  { id: 'signal-yellow', label: 'Signal yellow', color: '#f0b400', metalness: 0.1, roughness: 0.25, flakes: 0.15 },
  { id: 'racing-red', label: 'Racing red', color: '#9a0712', metalness: 0.35, roughness: 0.28, flakes: 0.35 },
  { id: 'glacier-white', label: 'Glacier white', color: '#e8eaec', metalness: 0.2, roughness: 0.3, flakes: 0.25 },
  { id: 'mythos-black', label: 'Mythos black', color: '#08090b', metalness: 0.6, roughness: 0.28, flakes: 0.5 },
];

export const TEX_SIZE: Record<QualityLevel, number> = { low: 256, medium: 512, high: 1024, ultra: 1024 };

const col = (hex: string) => new THREE.Color(hex); // three converts sRGB hex → linear working space

export class CockpitMaterials {
  readonly quality: QualityLevel;
  trim: TrimPreset;
  paintPreset: PaintPreset;

  readonly leather: THREE.MeshPhysicalMaterial;
  readonly leatherPerforated: THREE.MeshPhysicalMaterial;
  readonly quilted: THREE.MeshPhysicalMaterial;
  readonly alcantara: THREE.MeshPhysicalMaterial;
  readonly alcantaraRim: THREE.MeshPhysicalMaterial;
  readonly carbon: THREE.MeshPhysicalMaterial;
  readonly pianoBlack: THREE.MeshPhysicalMaterial;
  readonly brushedAlu: THREE.MeshPhysicalMaterial;
  readonly darkAlu: THREE.MeshPhysicalMaterial;
  readonly chrome: THREE.MeshPhysicalMaterial;
  readonly softTouch: THREE.MeshPhysicalMaterial;
  readonly softTouchLight: THREE.MeshPhysicalMaterial;
  readonly rubber: THREE.MeshStandardMaterial;
  readonly thread: THREE.MeshStandardMaterial;
  readonly markerStripe: THREE.MeshPhysicalMaterial;
  readonly redButton: THREE.MeshPhysicalMaterial;
  readonly grille: THREE.MeshPhysicalMaterial;
  readonly paint: THREE.MeshPhysicalMaterial;
  readonly blackTrimExterior: THREE.MeshPhysicalMaterial;
  readonly glass: THREE.MeshPhysicalMaterial;
  readonly screenGlass: THREE.MeshPhysicalMaterial;
  readonly mirror: THREE.MeshStandardMaterial;
  readonly ambientLed: THREE.MeshBasicMaterial;
  readonly accentLed: THREE.MeshBasicMaterial;
  readonly black: THREE.MeshBasicMaterial;

  private textures: THREE.Texture[] = [];
  private all: THREE.Material[] = [];

  constructor(quality: QualityLevel, trim: TrimPreset = TRIM_PRESETS[0], paint: PaintPreset = PAINT_PRESETS[0]) {
    this.quality = quality;
    this.trim = trim;
    this.paintPreset = paint;
    const S = TEX_SIZE[quality];
    const hi = quality === 'high' || quality === 'ultra';
    const keep = (s: PBRSet) => {
      for (const t of Object.values(s)) if (t) this.textures.push(t);
      return s;
    };
    const leatherT = keep(leatherSet(S));
    const perfT = keep(perforatedSet(Math.max(256, S / 2)));
    const alcT = keep(alcantaraSet(S));
    const carbT = keep(carbonSet(hi ? 256 : 128));
    const brushT = keep(brushedSet(Math.max(256, S / 2)));
    const softT = keep(softTouchSet(Math.max(256, S / 2)));
    const grilleT = keep(grilleSet(256));
    const flakeT = keep(flakeSet(hi ? 512 : 256));
    const quiltT = keep(quiltSet(S, col(trim.insert), col(trim.stitch)));

    const reg = <T extends THREE.Material>(m: T): T => {
      this.all.push(m);
      if ((m as unknown as THREE.MeshStandardMaterial).isMeshStandardMaterial) enableBakedAO(m as unknown as THREE.MeshStandardMaterial);
      return m;
    };
    const interiorEnv = 0.55;

    this.leather = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'leather',
        color: col(trim.leather),
        roughness: 0.62,
        metalness: 0,
        ...leatherT,
        normalScale: new THREE.Vector2(0.32, 0.32),
        sheen: 0.35,
        sheenRoughness: 0.55,
        sheenColor: col('#6a6a6a'),
        envMapIntensity: interiorEnv,
        specularIntensity: 0.6,
      }),
    );
    this.leatherPerforated = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'leatherPerforated',
        color: col(trim.leather),
        roughness: 0.66,
        ...perfT,
        normalScale: new THREE.Vector2(0.6, 0.6),
        sheen: 0.3,
        sheenRoughness: 0.6,
        sheenColor: col('#5c5c5c'),
        envMapIntensity: interiorEnv,
        specularIntensity: 0.55,
      }),
    );
    this.quilted = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'quilted',
        color: 0xffffff,
        roughness: 0.6,
        ...quiltT,
        normalScale: new THREE.Vector2(0.9, 0.9),
        sheen: 0.3,
        sheenRoughness: 0.6,
        sheenColor: col('#5c5c5c'),
        envMapIntensity: interiorEnv,
        specularIntensity: 0.55,
      }),
    );
    this.alcantara = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'alcantara',
        color: col(trim.alcantara),
        roughness: 0.95,
        ...alcT,
        normalScale: new THREE.Vector2(0.4, 0.4),
        sheen: 0.7,
        sheenRoughness: 0.8,
        sheenColor: col('#36363a'),
        envMapIntensity: 0.32,
        specularIntensity: 0.25,
      }),
    );
    this.alcantaraRim = reg(this.alcantara.clone());
    this.alcantaraRim.name = 'alcantaraRim';
    (this.alcantaraRim as THREE.MeshPhysicalMaterial).color = col(trim.alcantara).multiplyScalar(1.15);

    this.carbon = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'carbon',
        color: col('#2c2e33'),
        roughness: 0.42,
        metalness: 0.15,
        ...carbT,
        normalScale: new THREE.Vector2(0.35, 0.35),
        anisotropy: 0.85,
        clearcoat: 1,
        clearcoatRoughness: 0.04,
        envMapIntensity: 0.9,
      }),
    );
    this.pianoBlack = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'pianoBlack',
        color: col('#0c0c0d'),
        roughness: 0.18,
        clearcoat: 1,
        clearcoatRoughness: 0.03,
        envMapIntensity: 0.9,
      }),
    );
    this.brushedAlu = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'brushedAlu',
        color: col('#d4d7dc'),
        metalness: 1,
        roughness: 0.42,
        ...brushT,
        normalScale: new THREE.Vector2(0.25, 0.25),
        anisotropy: 0.75,
        envMapIntensity: 1.0,
      }),
    );
    this.darkAlu = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'darkAlu',
        color: col('#4a4d52'),
        metalness: 1,
        roughness: 0.3,
        ...brushT,
        normalScale: new THREE.Vector2(0.2, 0.2),
        anisotropy: 0.6,
        envMapIntensity: 1.0,
      }),
    );
    this.chrome = reg(
      new THREE.MeshPhysicalMaterial({ name: 'chrome', color: col('#e8eaee'), metalness: 1, roughness: 0.08, envMapIntensity: 1.1 }),
    );
    this.softTouch = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'softTouch',
        color: col('#252527'),
        roughness: 0.78,
        ...softT,
        normalScale: new THREE.Vector2(0.35, 0.35),
        envMapIntensity: interiorEnv,
        specularIntensity: 0.5,
      }),
    );
    this.softTouchLight = reg(this.softTouch.clone());
    this.softTouchLight.name = 'softTouchLight';
    this.softTouchLight.color = col('#3a3b3e');

    this.rubber = reg(new THREE.MeshStandardMaterial({ name: 'rubber', color: col('#19191b'), roughness: 0.92 }));
    this.thread = reg(
      new THREE.MeshStandardMaterial({ name: 'thread', color: col(trim.stitch), roughness: 0.75, envMapIntensity: interiorEnv }),
    );
    this.markerStripe = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'marker',
        color: col(trim.stitch),
        roughness: 0.6,
        ...alcT,
        normalScale: new THREE.Vector2(0.3, 0.3),
        sheen: 0.8,
        sheenRoughness: 0.7,
        sheenColor: col(trim.stitch),
        envMapIntensity: interiorEnv,
      }),
    );
    this.redButton = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'redButton',
        color: col('#b30d1c'),
        roughness: 0.25,
        clearcoat: 1,
        clearcoatRoughness: 0.05,
        emissive: col('#ff1a2a'),
        emissiveIntensity: 0.06,
      }),
    );
    this.grille = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'grille',
        color: col('#8a8d92'),
        metalness: 1,
        roughness: 0.4,
        ...grilleT,
        envMapIntensity: 0.8,
      }),
    );
    this.paint = reg(
      new THREE.MeshPhysicalMaterial({
        name: 'paint',
        color: col(paint.color),
        metalness: paint.metalness,
        roughness: paint.roughness,
        normalMap: flakeT.normalMap,
        normalScale: new THREE.Vector2(paint.flakes * 0.5, paint.flakes * 0.5),
        clearcoat: 1,
        clearcoatRoughness: 0.025,
        envMapIntensity: 1.15,
      }),
    );
    this.blackTrimExterior = reg(
      new THREE.MeshPhysicalMaterial({ name: 'gloss-black-ext', color: col('#050506'), roughness: 0.12, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1 }),
    );
    this.glass = new THREE.MeshPhysicalMaterial({
      name: 'glass',
      color: col('#ffffff'),
      metalness: 0,
      roughness: 0.02,
      transparent: true,
      opacity: 0.08,
      depthWrite: false,
      envMapIntensity: 0.6,
      specularIntensity: 1,
      side: THREE.DoubleSide,
    });
    this.all.push(this.glass);
    this.screenGlass = new THREE.MeshPhysicalMaterial({
      name: 'screenGlass',
      color: col('#000000'),
      roughness: 0.04,
      transparent: true,
      opacity: 0.18,
      depthWrite: false,
      envMapIntensity: 0.35,
      clearcoat: 1,
      clearcoatRoughness: 0.02,
    });
    this.all.push(this.screenGlass);
    this.mirror = reg(new THREE.MeshStandardMaterial({ name: 'mirror', color: col('#d9dde2'), metalness: 1, roughness: 0.02, envMapIntensity: 1 }));
    this.ambientLed = new THREE.MeshBasicMaterial({ name: 'ambientLed', color: col(trim.ambient).multiplyScalar(2.5), toneMapped: true });
    this.accentLed = new THREE.MeshBasicMaterial({ name: 'accentLed', color: col(trim.accent).multiplyScalar(1.6) });
    this.black = new THREE.MeshBasicMaterial({ name: 'black', color: 0x000000 });
    this.all.push(this.ambientLed, this.accentLed, this.black);

    for (const m of this.all) {
      if ((m as THREE.MeshStandardMaterial).isMeshStandardMaterial && !m.transparent) {
        // thin shells must still cast correct shadows
        m.shadowSide = THREE.DoubleSide;
      }
    }
  }

  /** Change interior colours live (no geometry rebuild). Quilt colours are baked into a texture → rebuilt. */
  setTrim(trim: TrimPreset): void {
    this.trim = trim;
    this.leather.color.set(trim.leather);
    this.leatherPerforated.color.set(trim.leather);
    this.alcantara.color.set(trim.alcantara);
    this.alcantaraRim.color.set(trim.alcantara).multiplyScalar(1.15);
    this.thread.color.set(trim.stitch);
    this.markerStripe.color.set(trim.stitch);
    this.markerStripe.sheenColor.set(trim.stitch);
    this.ambientLed.color.set(trim.ambient).multiplyScalar(2.5);
    this.accentLed.color.set(trim.accent).multiplyScalar(1.6);
    const old = this.quilted.map;
    const q = quiltSet(TEX_SIZE[this.quality], col(trim.insert), col(trim.stitch));
    this.quilted.map = q.map!;
    this.quilted.normalMap?.dispose();
    this.quilted.normalMap = q.normalMap!;
    this.quilted.needsUpdate = true;
    if (old) {
      this.textures = this.textures.filter((t) => t !== old);
      old.dispose();
    }
    this.textures.push(q.map!, q.normalMap!);
  }

  setPaint(p: PaintPreset): void {
    this.paintPreset = p;
    this.paint.color.set(p.color);
    this.paint.metalness = p.metalness;
    this.paint.roughness = p.roughness;
    this.paint.normalScale.set(p.flakes * 0.5, p.flakes * 0.5);
  }

  /** Scale reflections of interior materials (e.g. 0.25 in a dark garage, 0.6 outdoors). */
  setInteriorReflection(k: number): void {
    for (const m of [this.leather, this.leatherPerforated, this.quilted, this.softTouch, this.softTouchLight, this.thread, this.markerStripe]) {
      m.envMapIntensity = 0.55 * k;
    }
    this.alcantara.envMapIntensity = this.alcantaraRim.envMapIntensity = 0.4 * k;
  }

  dispose(): void {
    for (const t of this.textures) t.dispose();
    for (const m of this.all) m.dispose();
  }
}
