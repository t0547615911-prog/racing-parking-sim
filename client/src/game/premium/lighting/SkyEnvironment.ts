/**
 * Sky, sun and image-based lighting for the premium cockpit.
 *
 * Physically-based Preetham sky (three/examples Sky) → PMREM environment map, so every glossy
 * cockpit surface (clear-coated carbon, piano black, paint, glass, chrome) reflects the same sky
 * the driver sees. Time-of-day presets drive sun colour/intensity, sky scattering and exposure.
 */
import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';

export type TimeOfDay = 'golden' | 'day' | 'dusk' | 'night';

export interface LightingPreset {
  elevation: number; // degrees
  azimuth: number; // degrees (0 = +Z/back, 90 = +X)
  turbidity: number;
  rayleigh: number;
  mie: number;
  mieG: number;
  sunColor: string;
  sunIntensity: number;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  envIntensity: number;
  exposure: number;
  fog: string;
  fogDensity: number;
  ground: string;
  /** Interior reflection multiplier (CockpitMaterials.setInteriorReflection). */
  interior: number;
  /** Instrument / button backlight 0..1. */
  backlight: number;
}

export const LIGHTING: Record<TimeOfDay, LightingPreset> = {
  golden: {
    elevation: 9, azimuth: 235, turbidity: 6, rayleigh: 2.2, mie: 0.006, mieG: 0.86,
    sunColor: '#ffc98f', sunIntensity: 3.6, hemiSky: '#9fb6d9', hemiGround: '#4a3c30', hemiIntensity: 0.55,
    envIntensity: 1.0, exposure: 1.05, fog: '#b8b4b4', fogDensity: 0.00055, ground: '#3a352e', interior: 0.9, backlight: 0.25,
  },
  day: {
    elevation: 42, azimuth: 160, turbidity: 3.5, rayleigh: 1.2, mie: 0.004, mieG: 0.8,
    sunColor: '#fff3e2', sunIntensity: 4.2, hemiSky: '#bcd4f5', hemiGround: '#5a5648', hemiIntensity: 0.6,
    envIntensity: 1.0, exposure: 0.8, fog: '#c6d5e3', fogDensity: 0.0005, ground: '#4a4a45', interior: 1.0, backlight: 0.0,
  },
  dusk: {
    elevation: 1.5, azimuth: 250, turbidity: 8, rayleigh: 3.0, mie: 0.01, mieG: 0.9,
    sunColor: '#ff9a5c', sunIntensity: 2.0, hemiSky: '#6d6fa8', hemiGround: '#2a2228', hemiIntensity: 0.45,
    envIntensity: 1.0, exposure: 1.25, fog: '#9a8580', fogDensity: 0.0008, ground: '#221d1d', interior: 0.7, backlight: 0.7,
  },
  night: {
    elevation: -12, azimuth: 60, turbidity: 2, rayleigh: 0.4, mie: 0.002, mieG: 0.8,
    sunColor: '#8fa8ff', sunIntensity: 0.25, hemiSky: '#1b2440', hemiGround: '#07070a', hemiIntensity: 0.35,
    envIntensity: 0.6, exposure: 1.6, fog: '#0a0e18', fogDensity: 0.0025, ground: '#08080a', interior: 0.5, backlight: 1.0,
  },
};

export class SkyEnvironment {
  readonly sky: Sky;
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  envMap: THREE.Texture | null = null;
  preset: LightingPreset;
  time: TimeOfDay;
  readonly sunDirection = new THREE.Vector3();

  private pmrem: THREE.PMREMGenerator;
  private envScene = new THREE.Scene();
  private envSky: Sky;
  private envGround: THREE.Mesh;

  constructor(
    private renderer: THREE.WebGLRenderer,
    private scene: THREE.Scene,
    time: TimeOfDay = 'golden',
    opts: { skyScale?: number; shadowMapSize?: number; shadowExtent?: number } = {},
  ) {
    this.time = time;
    this.preset = LIGHTING[time];
    this.pmrem = new THREE.PMREMGenerator(renderer);
    this.sky = new Sky();
    this.sky.scale.setScalar(opts.skyScale ?? 4000);
    this.sky.name = 'sky';
    scene.add(this.sky);

    this.envSky = new Sky();
    this.envSky.scale.setScalar(100);
    this.envScene.add(this.envSky);
    this.envGround = new THREE.Mesh(new THREE.CircleGeometry(90, 48), new THREE.MeshBasicMaterial({ color: 0x333333 }));
    this.envGround.rotation.x = -Math.PI / 2;
    this.envGround.position.y = -2;
    this.envScene.add(this.envGround);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.name = 'sun';
    this.sun.castShadow = true;
    const ext = opts.shadowExtent ?? 9;
    const sz = opts.shadowMapSize ?? 2048;
    this.sun.shadow.mapSize.set(sz, sz);
    this.sun.shadow.camera.left = -ext;
    this.sun.shadow.camera.right = ext;
    this.sun.shadow.camera.top = ext;
    this.sun.shadow.camera.bottom = -ext;
    this.sun.shadow.camera.near = 1;
    this.sun.shadow.camera.far = 120;
    this.sun.shadow.bias = -0.0002;
    this.sun.shadow.normalBias = 0.012;
    this.sun.shadow.radius = 3;
    scene.add(this.sun, this.sun.target);

    this.hemi = new THREE.HemisphereLight(0xffffff, 0x333333, 0.5);
    scene.add(this.hemi);
    this.apply(time);
  }

  apply(time: TimeOfDay): void {
    this.time = time;
    const p = (this.preset = LIGHTING[time]);
    const phi = THREE.MathUtils.degToRad(90 - p.elevation);
    const theta = THREE.MathUtils.degToRad(p.azimuth);
    this.sunDirection.setFromSphericalCoords(1, phi, theta);
    for (const s of [this.sky, this.envSky]) {
      const u = s.material.uniforms;
      u['turbidity'].value = p.turbidity;
      u['rayleigh'].value = p.rayleigh;
      u['mieCoefficient'].value = p.mie;
      u['mieDirectionalG'].value = p.mieG;
      u['sunPosition'].value.copy(this.sunDirection);
    }
    this.sun.color.set(p.sunColor);
    this.sun.intensity = p.elevation > -2 ? p.sunIntensity : p.sunIntensity; // moonlight at night
    this.hemi.color.set(p.hemiSky);
    this.hemi.groundColor.set(p.hemiGround);
    this.hemi.intensity = p.hemiIntensity;
    (this.envGround.material as THREE.MeshBasicMaterial).color.set(p.ground);
    this.renderer.toneMappingExposure = p.exposure;
    if (this.scene.fog instanceof THREE.FogExp2) {
      this.scene.fog.color.set(p.fog);
      this.scene.fog.density = p.fogDensity;
    } else {
      this.scene.fog = new THREE.FogExp2(p.fog, p.fogDensity);
    }
    if (time === 'night') {
      // Preetham sky has no night mode: darken via a very low-elevation sun and a dim exposure on the env
      this.sky.visible = false;
      this.scene.background = new THREE.Color('#04060c');
    } else {
      this.sky.visible = true;
      this.scene.background = null;
    }
    this.envMap?.dispose();
    const rt = this.pmrem.fromScene(this.envScene, 0, 0.1, 200);
    this.envMap = rt.texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = time === 'night' ? 0.15 : p.envIntensity;
  }

  /** Keep the shadow frustum centred on the car (call every frame with the car/cockpit world position). */
  follow(target: THREE.Vector3, distance = 40): void {
    const dir = this.preset.elevation > 0 ? this.sunDirection : new THREE.Vector3(0.3, 1, 0.2).normalize();
    this.sun.position.copy(target).addScaledVector(dir, distance);
    this.sun.target.position.copy(target);
    this.sun.target.updateMatrixWorld();
  }

  dispose(): void {
    this.envMap?.dispose();
    this.pmrem.dispose();
    this.sky.removeFromParent();
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.envSky.geometry.dispose();
    this.envSky.material.dispose();
    this.envGround.geometry.dispose();
    (this.envGround.material as THREE.Material).dispose();
    this.sun.removeFromParent();
    this.hemi.removeFromParent();
  }
}
