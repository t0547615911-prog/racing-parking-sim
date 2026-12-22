/**
 * Synthesized engine hum (WebAudio). Starts only after a user gesture; never throws.
 */
export class EngineAudio {
  private ctx: AudioContext | null = null;
  private gain: GainNode | null = null;
  private filter: BiquadFilterNode | null = null;
  private osc1: OscillatorNode | null = null;
  private osc2: OscillatorNode | null = null;
  private enabled = true;
  private volume = 0.6;
  private attached = false;
  private disposed = false;

  private readonly unlock = () => {
    this.ensure();
    try {
      if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    } catch {
      /* ignore */
    }
  };

  attach(): void {
    if (this.attached || typeof window === 'undefined') return;
    this.attached = true;
    window.addEventListener('keydown', this.unlock);
    window.addEventListener('pointerdown', this.unlock);
  }

  setSound(enabled: boolean, volume: number): void {
    this.enabled = !!enabled;
    this.volume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 0.6;
    if (!this.enabled) this.setGain(0);
  }

  private ensure(): void {
    if (this.ctx || this.disposed || !this.enabled) return;
    try {
      const AC: typeof AudioContext | undefined =
        (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 600;
      const o1 = ctx.createOscillator();
      o1.type = 'sawtooth';
      const o2 = ctx.createOscillator();
      o2.type = 'square';
      const g2 = ctx.createGain();
      g2.gain.value = 0.35;
      o1.connect(filter);
      o2.connect(g2).connect(filter);
      filter.connect(gain).connect(ctx.destination);
      o1.start();
      o2.start();
      this.ctx = ctx;
      this.gain = gain;
      this.filter = filter;
      this.osc1 = o1;
      this.osc2 = o2;
    } catch {
      this.ctx = null;
    }
  }

  private setGain(v: number) {
    try {
      if (this.ctx && this.gain) this.gain.gain.setTargetAtTime(v, this.ctx.currentTime, 0.05);
    } catch {
      /* ignore */
    }
  }

  /** active=false mutes (paused / menus). */
  update(rpm: number, throttle: number, active: boolean): void {
    if (!this.ctx || !this.osc1 || !this.osc2 || !this.filter) return;
    try {
      if (!this.enabled || !active) {
        this.setGain(0);
        return;
      }
      const t = this.ctx.currentTime;
      const f = 28 + (rpm / 7000) * 150; // firing frequency-ish
      this.osc1.frequency.setTargetAtTime(f, t, 0.03);
      this.osc2.frequency.setTargetAtTime(f * 0.5, t, 0.03);
      this.filter.frequency.setTargetAtTime(400 + rpm * 0.25 + throttle * 600, t, 0.05);
      this.setGain(this.volume * (0.05 + 0.06 * throttle + 0.03 * (rpm / 7000)));
    } catch {
      /* ignore */
    }
  }

  dispose(): void {
    this.disposed = true;
    if (this.attached) {
      window.removeEventListener('keydown', this.unlock);
      window.removeEventListener('pointerdown', this.unlock);
      this.attached = false;
    }
    try {
      this.osc1?.stop();
      this.osc2?.stop();
      void this.ctx?.close().catch(() => {});
    } catch {
      /* ignore */
    }
    this.ctx = null;
  }
}
