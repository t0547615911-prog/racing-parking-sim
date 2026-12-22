/**
 * Live mirrors (interior rear-view + driver-side exterior) rendered into small HDR render targets.
 *
 * Uses the same pattern as three.js' Reflector: the scene is re-rendered from the mirror's
 * onBeforeRender hook, so the host game does not need to call anything extra per frame.
 * The camera sits at the driver's eye reflected through the mirror plane (correct parallax);
 * the exterior mirror is slightly convex (wider FOV), like a real aspheric wing mirror.
 */
import * as THREE from 'three';
import type { QualityLevel } from '../types';

interface MirrorEntry {
  mesh: THREE.Mesh;
  width: number;
  height: number;
  kind: 'rear' | 'side-left';
}

const SIZES: Record<QualityLevel, { rear: [number, number]; side: [number, number] } | null> = {
  low: null,
  medium: { rear: [320, 80], side: [160, 84] },
  high: { rear: [512, 128], side: [256, 132] },
  ultra: { rear: [768, 196], side: [384, 198] },
};

export class CockpitMirrors {
  private items: Array<{
    e: MirrorEntry;
    rt: THREE.WebGLRenderTarget;
    cam: THREE.PerspectiveCamera;
    mat: THREE.MeshBasicMaterial;
    lastFrame: number;
  }> = [];
  private frame = 0;
  private rendering = false;
  enabled = true;
  /** Render each mirror every N frames (they alternate). */
  interval = 2;

  constructor(entries: MirrorEntry[], quality: QualityLevel, private eye: THREE.Object3D, private hide: THREE.Object3D) {
    const sizes = SIZES[quality];
    if (!sizes) return; // low: mirrors keep their environment-reflecting chrome material
    entries.forEach((e, idx) => {
      const [w, h] = e.kind === 'rear' ? sizes.rear : sizes.side;
      const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: quality === 'ultra' ? 4 : 0 });
      rt.texture.name = `mirror-${e.kind}`;
      const cam = new THREE.PerspectiveCamera(20, e.width / e.height, 0.05, 1500);
      const mat = new THREE.MeshBasicMaterial({ map: rt.texture, color: new THREE.Color(e.kind === 'rear' ? 0.82 : 0.78, e.kind === 'rear' ? 0.82 : 0.8, e.kind === 'rear' ? 0.82 : 0.84) });
      rt.texture.wrapS = THREE.RepeatWrapping;
      rt.texture.repeat.x = -1; // mirror image
      rt.texture.offset.x = 1;
      e.mesh.material = mat;
      const item = { e, rt, cam, mat, lastFrame: -99 + idx };
      this.items.push(item);
      e.mesh.onBeforeRender = (renderer, scene) => this.renderMirror(item, renderer, scene);
    });
  }

  /** Advance the frame counter (call once per frame; optional — without it every mirror renders every frame). */
  tick(): void {
    this.frame++;
  }

  private tmpE = new THREE.Vector3();
  private tmpP = new THREE.Vector3();
  private tmpN = new THREE.Vector3();
  private tmpQ = new THREE.Quaternion();

  private renderMirror(item: CockpitMirrors['items'][number], renderer: THREE.WebGLRenderer, scene: THREE.Scene) {
    if (!this.enabled || this.rendering) return;
    if (this.frame - item.lastFrame < this.interval && this.frame !== 0) return;
    item.lastFrame = this.frame;
    const { e, cam, rt } = item;
    e.mesh.getWorldPosition(this.tmpP);
    e.mesh.getWorldQuaternion(this.tmpQ);
    this.tmpN.set(0, 0, 1).applyQuaternion(this.tmpQ).normalize();
    this.eye.getWorldPosition(this.tmpE);
    // reflect the eye through the mirror plane
    const d = this.tmpE.clone().sub(this.tmpP).dot(this.tmpN);
    const virt = this.tmpE.clone().addScaledVector(this.tmpN, -2 * d);
    const dist = virt.distanceTo(this.tmpP);
    const convex = e.kind === 'side-left' ? 1.55 : 1.0;
    cam.position.copy(virt);
    cam.up.set(0, 1, 0).applyQuaternion(this.tmpQ);
    cam.lookAt(this.tmpP);
    cam.fov = THREE.MathUtils.radToDeg(2 * Math.atan((e.height * 0.5 * convex) / dist));
    cam.aspect = e.width / e.height;
    cam.near = Math.max(0.05, dist * 0.98);
    cam.updateProjectionMatrix();

    this.rendering = true;
    const prevTarget = renderer.getRenderTarget();
    const prevShadow = renderer.shadowMap.autoUpdate;
    const prevXr = renderer.xr.enabled;
    const wasVisible = this.hide.visible;
    renderer.shadowMap.autoUpdate = false;
    renderer.xr.enabled = false;
    this.hide.visible = false;
    try {
      renderer.setRenderTarget(rt);
      renderer.clear();
      renderer.render(scene, cam);
    } finally {
      this.hide.visible = wasVisible;
      renderer.setRenderTarget(prevTarget);
      renderer.shadowMap.autoUpdate = prevShadow;
      renderer.xr.enabled = prevXr;
      this.rendering = false;
    }
  }

  dispose(): void {
    for (const it of this.items) {
      it.rt.dispose();
      it.mat.dispose();
      it.e.mesh.onBeforeRender = () => {};
    }
    this.items = [];
  }
}
