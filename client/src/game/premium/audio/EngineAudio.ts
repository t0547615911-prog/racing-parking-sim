/**
 * Synthesised naturally-aspirated V10 engine sound (Web Audio, no samples).
 *
 * A V10 fires 5 times per crank revolution, so the dominant order is f = rpm/60 × 5
 * (≈ 92 Hz at idle, ≈ 725 Hz at 8,700 rpm). The voice stacks that order with half-order
 * (crank-pair unevenness → the V10 "rasp"), 2nd and 3rd orders, a soft-clipping waveshaper and
 * a throttle/rpm-driven low-pass, plus band-passed intake noise and overrun crackles.
 */

export class EngineAudio {
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private osc: OscillatorNode[] = [];
  private mults: number[] = [];
  private gains: GainNode[] = [];
  private filter!: BiquadFilterNode;
  private intake!: BiquadFilterNode;
  private intakeGain!: GainNode;
  private crackleGain!: GainNode;
  private noise!: AudioBufferSourceNode;
  private lastThrottle = 0;
  private crackleT = 0;
  enabled = true;
  volume = 0.55;

  /** Must be called from a user gesture (browser autoplay policy). */
  start(): void {
    if (this.ctx) {
      void this.ctx.resume();
      return;
    }
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    this.master.connect(comp).connect(ctx.destination);

    const shaper = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) {
      const x = (i / 1023) * 2 - 1;
      curve[i] = Math.tanh(x * 2.2) * 0.9;
    }
    shaper.curve = curve;
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.Q.value = 2.2;
    shaper.connect(this.filter).connect(this.master);

    const voices: Array<[OscillatorType, number, number]> = [
      ['sawtooth', 1, 0.34], // firing order
      ['sawtooth', 0.5, 0.2], // half order (V10 unevenness)
      ['square', 2, 0.07],
      ['triangle', 3, 0.08],
      ['sine', 0.25, 0.22], // crank rumble
    ];
    for (const [type, , g] of voices) {
      const o = ctx.createOscillator();
      o.type = type;
      const gn = ctx.createGain();
      gn.gain.value = g;
      o.connect(gn).connect(shaper);
      o.start();
      this.osc.push(o);
      this.gains.push(gn);
    }
    this.osc.forEach((o, i) => (o.detune.value = [0, 7, -5, 3, 0][i]));
    this.mults = voices.map((v) => v[1]);

    // noise for intake + crackles
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    this.noise = ctx.createBufferSource();
    this.noise.buffer = buf;
    this.noise.loop = true;
    this.intake = ctx.createBiquadFilter();
    this.intake.type = 'bandpass';
    this.intake.Q.value = 1.4;
    this.intakeGain = ctx.createGain();
    this.intakeGain.gain.value = 0;
    this.noise.connect(this.intake).connect(this.intakeGain).connect(this.master);
    const crackF = ctx.createBiquadFilter();
    crackF.type = 'highpass';
    crackF.frequency.value = 900;
    this.crackleGain = ctx.createGain();
    this.crackleGain.gain.value = 0;
    this.noise.connect(crackF).connect(this.crackleGain).connect(this.master);
    this.noise.start();
  }

  update(dt: number, rpm: number, throttle: number, running = true): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const f = (Math.max(600, rpm) / 60) * 5;
    this.osc.forEach((o, i) => o.frequency.setTargetAtTime(f * this.mults[i], t, 0.012));
    const load = 0.35 + 0.65 * throttle;
    this.filter.frequency.setTargetAtTime(700 + rpm * 0.42 * (0.55 + 0.45 * throttle), t, 0.03);
    this.intake.frequency.setTargetAtTime(f * 2.1, t, 0.03);
    this.intakeGain.gain.setTargetAtTime(throttle * 0.09 * Math.min(1, rpm / 5000), t, 0.05);
    const vol = this.enabled && running ? this.volume * (0.45 + 0.55 * load) : 0;
    this.master.gain.setTargetAtTime(vol, t, 0.08);
    // overrun crackles: throttle lifted at high rpm
    if (this.lastThrottle > 0.6 && throttle < 0.1 && rpm > 5000) this.crackleT = 0.9;
    this.lastThrottle = throttle;
    if (this.crackleT > 0) {
      this.crackleT -= dt;
      const burst = Math.random() < 0.18 ? 0.25 * this.crackleT : 0;
      this.crackleGain.gain.setTargetAtTime(burst, t, 0.004);
    } else this.crackleGain.gain.setTargetAtTime(0, t, 0.02);
  }

  dispose(): void {
    void this.ctx?.close();
    this.ctx = null;
  }
}
