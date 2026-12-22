/**
 * Post-processing chain tuned for the cockpit: HDR render → MSAA → selective-looking bloom
 * (high threshold: only the display, LEDs, sun glints) → tone mapping / sRGB (OutputPass)
 * → subtle vignette + film grain. Falls back to FXAA when MSAA isn't available/affordable.
 *
 * Usage in a host: replace `renderer.render(scene, camera)` with `postfx.render(dt)` and forward
 * resize events to `postfx.setSize(w, h)`.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { FXAAPass } from 'three/examples/jsm/postprocessing/FXAAPass.js';
import type { QualityLevel } from '../types';

const FinishShader = {
  name: 'CockpitFinish',
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uVignette: { value: 0.28 },
    uGrain: { value: 0.018 },
    uTime: { value: 0 },
    uAspect: { value: 16 / 9 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uTime;
    uniform float uAspect;
    varying vec2 vUv;
    float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main() {
      vec4 c = texture2D(tDiffuse, vUv);
      vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
      float v = 1.0 - uVignette * smoothstep(0.35, 1.05, length(d));
      c.rgb *= v;
      float n = hash(vUv * 1024.0 + fract(uTime) * 91.0) - 0.5;
      c.rgb += n * uGrain * (1.0 - c.rgb * 0.6);
      gl_FragColor = c;
    }
  `,
};

export interface PostFXOptions {
  bloomStrength?: number;
  bloomRadius?: number;
  bloomThreshold?: number;
  vignette?: number;
  grain?: number;
}

export class CockpitPostFX {
  readonly composer: EffectComposer;
  readonly bloom: UnrealBloomPass;
  readonly finish: ShaderPass;
  readonly renderPass: RenderPass;
  private fxaa: FXAAPass | null = null;
  private time = 0;

  constructor(
    private renderer: THREE.WebGLRenderer,
    scene: THREE.Scene,
    camera: THREE.Camera,
    quality: QualityLevel,
    o: PostFXOptions = {},
  ) {
    const size = renderer.getSize(new THREE.Vector2());
    const pr = renderer.getPixelRatio();
    const msaa = quality === 'high' || quality === 'ultra' ? 4 : 0;
    const rt = new THREE.WebGLRenderTarget(size.x * pr, size.y * pr, { type: THREE.HalfFloatType, samples: msaa });
    this.composer = new EffectComposer(renderer, rt);
    this.renderPass = new RenderPass(scene, camera);
    this.composer.addPass(this.renderPass);
    this.bloom = new UnrealBloomPass(
      new THREE.Vector2(size.x, size.y),
      o.bloomStrength ?? 0.2,
      o.bloomRadius ?? 0.28,
      o.bloomThreshold ?? 1.6,
    );
    if (quality !== 'low') this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());
    if (!msaa) {
      this.fxaa = new FXAAPass();
      this.composer.addPass(this.fxaa);
    }
    this.finish = new ShaderPass(FinishShader);
    this.finish.uniforms['uVignette'].value = o.vignette ?? 0.3;
    this.finish.uniforms['uGrain'].value = o.grain ?? (quality === 'low' ? 0 : 0.016);
    this.composer.addPass(this.finish);
    this.setSize(size.x, size.y);
  }

  setCamera(camera: THREE.Camera): void {
    this.renderPass.camera = camera;
  }

  setSize(w: number, h: number): void {
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(w, h);
    this.finish.uniforms['uAspect'].value = w / Math.max(1, h);
  }

  render(dt = 1 / 60): void {
    this.time += dt;
    this.finish.uniforms['uTime'].value = this.time;
    this.composer.render(dt);
  }

  dispose(): void {
    this.composer.dispose();
    this.bloom.dispose();
  }
}
