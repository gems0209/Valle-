import { clamp, damp, smoothstep } from './utils/math';
import type { PlayerSnapshot, SoundEmitter, SoundType } from './types';

/**
 * Layered ambient soundscape, synthesized live with the Web Audio API — no
 * audio files required, so it runs out of the box. Every layer is position-,
 * speed- and proximity-aware, and the whole land mix is low-passed when the
 * head goes underwater.
 *
 * To replace a synthesized layer with a real recording later: load it into an
 * AudioBuffer and feed a looping BufferSource into the matching gain node
 * (`seaGain`, `windGain`, …) instead of the synth source. The mixing logic in
 * `update()` stays unchanged.
 */
export class AudioManager {
  private ctx: AudioContext | null = null;
  private ready = false;
  private muted = false;

  // graph
  private master!: GainNode;
  private landBus!: GainNode; // everything that should be muffled underwater
  private muffle!: BiquadFilterNode;
  private seaGain!: GainNode;
  private surfGain!: GainNode;
  private uwGain!: GainNode;
  private windGain!: GainNode;
  private cicGain!: GainNode;
  private cricketBus!: GainNode;
  private birdBus!: GainNode;
  private rustleGain!: GainNode;

  // smoothed levels
  private cur = { sea: 0, surf: 0, uw: 0, wind: 0, cic: 0, rustle: 0, sub: 0, cricket: 0, bird: 0 };

  // schedulers
  private cricketTimer = 0;
  private birdTimer = 0;

  private readonly byType: Record<SoundType, SoundEmitter[]>;

  constructor(emitters: SoundEmitter[]) {
    this.byType = { sea: [], wind: [], crickets: [], cicadas: [], birds: [], rustle: [] };
    for (const e of emitters) this.byType[e.type].push(e);
  }

  // ---------------------------------------------------------------- lifecycle

  /** Must be called from a user gesture (the intro button) to satisfy autoplay. */
  async start(): Promise<void> {
    if (!this.ctx) {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.ctx = new Ctx();
      this.buildGraph();
    }
    await this.ctx.resume();
    this.ready = true;
    this.master.gain.cancelScheduledValues(this.ctx.currentTime);
    this.master.gain.setValueAtTime(this.master.gain.value, this.ctx.currentTime);
    this.master.gain.linearRampToValueAtTime(this.muted ? 0 : 0.85, this.ctx.currentTime + 2.0);
  }

  toggleMute(): void {
    if (!this.ctx) return;
    this.muted = !this.muted;
    const t = this.ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(this.muted ? 0 : 0.85, t + 0.4);
  }

  // ---------------------------------------------------------------- graph build

  private noiseBuffer(kind: 'white' | 'pink'): AudioBuffer {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    if (kind === 'white') {
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } else {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.075076;
        b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856;
        b4 = 0.55 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    }
    return buf;
  }

  private loopSource(buf: AudioBuffer): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    src.start();
    return src;
  }

  private buildGraph(): void {
    const ctx = this.ctx!;
    const white = this.noiseBuffer('white');
    const pink = this.noiseBuffer('pink');

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);

    // Land bus is muffled when underwater; sea/underwater go straight to master.
    this.muffle = ctx.createBiquadFilter();
    this.muffle.type = 'lowpass';
    this.muffle.frequency.value = 18000;
    this.muffle.Q.value = 0.5;
    this.landBus = ctx.createGain();
    this.landBus.connect(this.muffle).connect(this.master);

    // --- Sea: deep pink-noise body + slow swell ---
    const seaLP = ctx.createBiquadFilter();
    seaLP.type = 'lowpass';
    seaLP.frequency.value = 760;
    seaLP.Q.value = 0.7;
    this.seaGain = ctx.createGain();
    this.seaGain.gain.value = 0;
    this.loopSource(pink).connect(seaLP).connect(this.seaGain).connect(this.master);
    this.attachSwell(this.seaGain, 0.12, 0.1);

    // --- Surf: brighter band that peaks right at the waterline ---
    const surfBP = ctx.createBiquadFilter();
    surfBP.type = 'bandpass';
    surfBP.frequency.value = 1400;
    surfBP.Q.value = 0.8;
    this.surfGain = ctx.createGain();
    this.surfGain.gain.value = 0;
    this.loopSource(white).connect(surfBP).connect(this.surfGain).connect(this.master);
    this.attachSwell(this.surfGain, 0.16, 0.12);

    // --- Underwater rumble (rises when submerged) ---
    const uwLP = ctx.createBiquadFilter();
    uwLP.type = 'lowpass';
    uwLP.frequency.value = 320;
    this.uwGain = ctx.createGain();
    this.uwGain.gain.value = 0;
    this.loopSource(pink).connect(uwLP).connect(this.uwGain).connect(this.master);

    // --- Wind through leaves: band-passed noise with gusts ---
    const windBP = ctx.createBiquadFilter();
    windBP.type = 'bandpass';
    windBP.frequency.value = 540;
    windBP.Q.value = 0.6;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    this.loopSource(white).connect(windBP).connect(this.windGain).connect(this.landBus);
    this.attachSwell(this.windGain, 0.08, 0.09);

    // --- Cicadas: reedy saw through a band-pass, amplitude-modulated to a buzz ---
    const cicOsc = ctx.createOscillator();
    cicOsc.type = 'sawtooth';
    cicOsc.frequency.value = 1850;
    const cicBP = ctx.createBiquadFilter();
    cicBP.type = 'bandpass';
    cicBP.frequency.value = 3100;
    cicBP.Q.value = 2.0;
    const cicAM = ctx.createGain();
    cicAM.gain.value = 0.5;
    this.cicGain = ctx.createGain();
    this.cicGain.gain.value = 0;
    cicOsc.connect(cicBP).connect(cicAM).connect(this.cicGain).connect(this.landBus);
    cicOsc.start();
    const amLfo = ctx.createOscillator();
    amLfo.type = 'square';
    amLfo.frequency.value = 88;
    const amDepth = ctx.createGain();
    amDepth.gain.value = 0.5;
    amLfo.connect(amDepth).connect(cicAM.gain);
    amLfo.start();

    // --- Cricket + bird buses (chirps are spawned on the fly) ---
    this.cricketBus = ctx.createGain();
    this.cricketBus.gain.value = 0;
    this.cricketBus.connect(this.landBus);
    this.birdBus = ctx.createGain();
    this.birdBus.gain.value = 0;
    this.birdBus.connect(this.landBus);

    // --- Rustle: highpassed noise, louder when moving through brush ---
    const rustleHP = ctx.createBiquadFilter();
    rustleHP.type = 'highpass';
    rustleHP.frequency.value = 1800;
    this.rustleGain = ctx.createGain();
    this.rustleGain.gain.value = 0;
    this.loopSource(white).connect(rustleHP).connect(this.rustleGain).connect(this.landBus);
  }

  private attachSwell(target: GainNode, rateHz: number, depth: number): void {
    const ctx = this.ctx!;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = rateHz;
    const g = ctx.createGain();
    g.gain.value = depth;
    lfo.connect(g).connect(target.gain);
    lfo.start();
  }

  // ---------------------------------------------------------------- per-frame mix

  private nearest(type: SoundType, x: number, z: number): number {
    let best = 0;
    for (const e of this.byType[type]) {
      const d = Math.hypot(e.position.x - x, e.position.z - z);
      best = Math.max(best, smoothstep(e.radius, 0, d));
    }
    return best;
  }

  update(dt: number, snap: PlayerSnapshot): void {
    if (!this.ready || !this.ctx) return;
    const x = snap.position.x;
    const z = snap.position.z;

    // How submerged / how near the sea.
    this.cur.sub = damp(this.cur.sub, snap.submerged ? 1 : 0, 3, dt);
    const sub = this.cur.sub;

    const nearSea = 1 - smoothstep(0.2, 4.5, snap.groundHeight); // beach loud, dunes quiet
    const atWaterline = 1 - smoothstep(0, 2.6, Math.abs(snap.groundHeight));

    const seaTarget = clamp(Math.max(nearSea * 0.55, sub * 0.7), 0.05, 0.9);
    const surfTarget = clamp(atWaterline * 0.5 * (1 - sub * 0.6), 0, 0.6);
    const uwTarget = sub * 0.55;

    const veg = Math.max(this.nearest('rustle', x, z), this.nearest('crickets', x, z));
    const windTarget = clamp(0.12 + veg * 0.28 + snap.speed01 * 0.12, 0, 0.6) * (1 - sub * 0.5);
    const cicTarget = clamp(0.1 + this.nearest('cicadas', x, z) * 0.8, 0, 0.7) * (1 - sub * 0.7);
    const rustleTarget =
      this.nearest('rustle', x, z) * (0.25 + snap.speed01 * 0.9) * (1 - sub * 0.7);

    const cricketD = this.nearest('crickets', x, z) * (1 - sub * 0.8);
    const birdD = this.nearest('birds', x, z) * (1 - sub * 0.85);

    // Smooth and apply.
    this.cur.sea = damp(this.cur.sea, seaTarget, 2, dt);
    this.cur.surf = damp(this.cur.surf, surfTarget, 2.5, dt);
    this.cur.uw = damp(this.cur.uw, uwTarget, 3, dt);
    this.cur.wind = damp(this.cur.wind, windTarget, 1.5, dt);
    this.cur.cic = damp(this.cur.cic, cicTarget, 1.5, dt);
    this.cur.rustle = damp(this.cur.rustle, rustleTarget, 4, dt);
    this.cur.cricket = damp(this.cur.cricket, cricketD, 2, dt);
    this.cur.bird = damp(this.cur.bird, birdD, 2, dt);

    this.seaGain.gain.value = this.cur.sea;
    this.surfGain.gain.value = this.cur.surf;
    this.uwGain.gain.value = this.cur.uw;
    this.windGain.gain.value = this.cur.wind;
    this.cicGain.gain.value = this.cur.cic;
    this.rustleGain.gain.value = this.cur.rustle;
    this.cricketBus.gain.value = clamp(this.cur.cricket, 0, 1);
    this.birdBus.gain.value = clamp(this.cur.bird, 0, 1);

    // Muffle the land bus underwater.
    this.muffle.frequency.value = damp(this.muffle.frequency.value, sub > 0.5 ? 480 : 18000, 4, dt);

    this.scheduleChirps(dt);
  }

  // ---------------------------------------------------------------- chirps

  private scheduleChirps(dt: number): void {
    const ctx = this.ctx!;
    const now = ctx.currentTime;

    // Crickets — frequent short stridulations, denser near grass.
    this.cricketTimer -= dt;
    if (this.cricketTimer <= 0) {
      const d = this.cur.cricket;
      this.cricketTimer = 0.18 + (1 - d) * 0.9 + Math.random() * 0.12;
      if (d > 0.06) this.spawnCricket(now, d);
    }

    // Birds — occasional whistles near the shrubs.
    this.birdTimer -= dt;
    if (this.birdTimer <= 0) {
      const d = this.cur.bird;
      this.birdTimer = 2 + (1 - d) * 5 + Math.random() * 2;
      if (d > 0.12) this.spawnBird(now, d);
    }
  }

  private spawnCricket(now: number, density: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.value = 4300 + Math.random() * 600;
    const g = ctx.createGain();
    osc.connect(g).connect(this.cricketBus);
    // Trill: a quick train of on/off pulses.
    const peak = 0.12 * density;
    const steps = 14;
    const curve = new Float32Array(steps);
    for (let i = 0; i < steps; i++) curve[i] = i % 2 === 0 ? peak : 0;
    const dur = 0.12;
    g.gain.setValueCurveAtTime(curve, now, dur);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private spawnBird(now: number, density: number): void {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const g = ctx.createGain();
    osc.connect(g).connect(this.birdBus);
    const peak = 0.16 * density;
    const notes = 2 + Math.floor(Math.random() * 2);
    let t = now;
    for (let i = 0; i < notes; i++) {
      const f = 1900 + Math.random() * 1100;
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * (1.1 + Math.random() * 0.3), t + 0.12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak, t + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 0.18);
      t += 0.2 + Math.random() * 0.12;
    }
    osc.start(now);
    osc.stop(t + 0.1);
  }
}
