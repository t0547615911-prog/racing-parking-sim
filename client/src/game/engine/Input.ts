/**
 * Keyboard input (event.code based). W/↑ throttle, S/↓ brake/reverse, A/← D/→ steer,
 * Space handbrake, R reset (edge), Esc pause (edge).
 *
 * Optional gamepad (standard mapping), merged with the keyboard: left stick / d-pad steer,
 * RT (or A) throttle, LT (or X) brake/reverse, B handbrake, Y reset, Start pause.
 * Pedal and steering smoothing lives in Vehicle, so keys feel analog too.
 */
import type { ControlPreferences } from '../types';

export interface InputSnapshot {
  throttle: number;
  brake: number;
  steer: number; // -1..1 (+ = right), after sensitivity / invert
  handbrake: boolean;
}

const STICK_DEADZONE = 0.14;

interface PadState {
  throttle: number;
  brake: number;
  steer: number;
  handbrake: boolean;
}

/** Read the first connected standard gamepad (null when none / unsupported). */
function readPad(out: PadState, edge: { reset: boolean; pause: boolean }): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') return false;
  let pads: ReturnType<Navigator['getGamepads']>;
  try {
    pads = navigator.getGamepads();
  } catch {
    return false;
  }
  for (const p of pads) {
    if (!p || !p.connected || p.buttons.length < 8) continue;
    const btn = (i: number) => p.buttons[i]?.value ?? 0;
    const on = (i: number) => p.buttons[i]?.pressed === true;
    let x = p.axes[0] ?? 0;
    if (!Number.isFinite(x)) x = 0;
    const mag = Math.abs(x);
    // dead zone, then a soft curve: fine control near the centre, full lock at the edge
    let steer = mag <= STICK_DEADZONE ? 0 : Math.sign(x) * ((mag - STICK_DEADZONE) / (1 - STICK_DEADZONE)) ** 1.6;
    if (on(14)) steer = -1;
    else if (on(15)) steer = 1;
    out.steer = Math.max(-1, Math.min(1, steer));
    out.throttle = Math.max(btn(7), on(0) ? 1 : 0);
    out.brake = Math.max(btn(6), on(2) ? 1 : 0);
    out.handbrake = on(1);
    edge.reset = on(3);
    edge.pause = on(9);
    return true;
  }
  return false;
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
  private readonly pad: PadState = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private readonly padEdge = { reset: false, pause: false };
  private padResetWas = false;
  private padPauseWas = false;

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
    o.handbrake = this.down('Space');

    // gamepad (if any) is merged in: whichever device asks for more wins
    if (readPad(this.pad, this.padEdge)) {
      const pad = this.pad;
      o.throttle = Math.max(o.throttle, pad.throttle);
      o.brake = Math.max(o.brake, pad.brake);
      if (steer === 0) steer = (this.prefs.invertSteering ? -pad.steer : pad.steer) * Math.max(0.3, Math.min(1.5, sens));
      o.handbrake = o.handbrake || pad.handbrake;
      if (this.padEdge.reset && !this.padResetWas) this.onReset?.();
      if (this.padEdge.pause && !this.padPauseWas) this.onPause?.();
      this.padResetWas = this.padEdge.reset;
      this.padPauseWas = this.padEdge.pause;
    } else {
      this.padResetWas = false;
      this.padPauseWas = false;
    }
    o.steer = Math.max(-1, Math.min(1, steer));
    return o;
  }
}
