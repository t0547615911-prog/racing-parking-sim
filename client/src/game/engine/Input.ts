/**
 * Keyboard input (event.code based). W/↑ throttle, S/↓ brake/reverse, A/← D/→ steer,
 * Space handbrake, R reset (edge), Esc pause (edge).
 */
import type { ControlPreferences } from '../types';

export interface InputSnapshot {
  throttle: number;
  brake: number;
  steer: number; // -1..1 (+ = right), after sensitivity / invert
  handbrake: boolean;
}

const PREVENT = new Set(['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']);

function isTypingTarget(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA' || el.isContentEditable === true;
}

export class Input {
  private keys = new Set<string>();
  private prefs: ControlPreferences = { steeringSensitivity: 1, invertSteering: false, speedUnit: 'kmh' };
  onReset: (() => void) | null = null;
  onPause: (() => void) | null = null;
  private attached = false;

  private readonly handleDown = (e: KeyboardEvent) => {
    if (isTypingTarget(e.target)) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return; // leave shortcuts (e.g. Ctrl+Shift+D) alone
    if (PREVENT.has(e.code)) e.preventDefault();
    if (!e.repeat) {
      if (e.code === 'KeyR') this.onReset?.();
      else if (e.code === 'Escape') this.onPause?.();
    }
    this.keys.add(e.code);
  };

  private readonly handleUp = (e: KeyboardEvent) => {
    this.keys.delete(e.code);
  };

  private readonly handleBlur = () => this.keys.clear();
  private readonly handleVisibility = () => {
    if (document.hidden) this.keys.clear();
  };

  attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    this.attached = true;
    window.addEventListener('keydown', this.handleDown);
    window.addEventListener('keyup', this.handleUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleVisibility);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    window.removeEventListener('keydown', this.handleDown);
    window.removeEventListener('keyup', this.handleUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleVisibility);
    this.keys.clear();
  }

  setPreferences(p: Partial<ControlPreferences> | null | undefined): void {
    if (!p) return;
    this.prefs = { ...this.prefs, ...p };
  }

  clear(): void {
    this.keys.clear();
  }

  private down(...codes: string[]): boolean {
    for (const c of codes) if (this.keys.has(c)) return true;
    return false;
  }

  read(out?: InputSnapshot): InputSnapshot {
    const o = out ?? { throttle: 0, brake: 0, steer: 0, handbrake: false };
    o.throttle = this.down('KeyW', 'ArrowUp') ? 1 : 0;
    o.brake = this.down('KeyS', 'ArrowDown') ? 1 : 0;
    let steer = (this.down('KeyD', 'ArrowRight') ? 1 : 0) - (this.down('KeyA', 'ArrowLeft') ? 1 : 0);
    const sens = Number.isFinite(this.prefs.steeringSensitivity) ? this.prefs.steeringSensitivity : 1;
    steer *= Math.max(0.3, Math.min(1.5, sens));
    if (this.prefs.invertSteering) steer = -steer;
    o.steer = Math.max(-1, Math.min(1, steer));
    o.handbrake = this.down('Space');
    return o;
  }
}
