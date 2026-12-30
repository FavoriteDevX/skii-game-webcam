import { clamp } from '../core/math';
import type { Season, Theme } from '../game/levels';

const hz = (n: number) => 440 * 2 ** ((n - 69) / 12);
/** Chord roots (semitones) and quality per mood, one per bar */
const PROG: Record<Theme['mood'], [number, 0 | 1][]> = {
  bright: [[0, 1], [7, 1], [9, 0], [5, 1]], warm: [[0, 0], [8, 1], [3, 1], [10, 1]], neon: [[0, 0], [0, 0], [8, 1], [10, 1]],
  cold: [[0, 0], [5, 0], [8, 1], [7, 0]], tense: [[0, 0], [1, 1], [0, 0], [10, 0]], epic: [[0, 0], [8, 1], [3, 1], [7, 0]],
};

/** All sound is synthesised, there are no audio files. */
export class Audio {
  private ctx: AudioContext | null = null;
  private master!: GainNode; private music!: GainNode; private sfx!: GainNode; private noise!: AudioBuffer; private verb!: ConvolverNode;
  private wind!: { g: GainNode; f: BiquadFilterNode }; private edge!: { g: GainNode; f: BiquadFilterNode }; private roll!: { g: GainNode; f: BiquadFilterNode };
  private theme: Theme | null = null; private step = 0; private next = 0; private energy = 0; private volMusic = 0.6; private volSfx = 0.8; private season: Season = 'winter';

  /** Safe to call repeatedly. Browsers only allow sound after a user gesture. */
  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext; if (!AC) return;
      const c = (this.ctx = new AC());
      const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.connect(c.destination);
      this.master = c.createGain(); this.master.connect(comp);
      this.music = c.createGain(); this.sfx = c.createGain(); this.music.connect(this.master); this.sfx.connect(this.master);
      this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate);
      const d = this.noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const ir = c.createBuffer(2, c.sampleRate * 1.8, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const q = ir.getChannelData(ch); for (let i = 0; i < q.length; i++) q[i] = (Math.random() * 2 - 1) * (1 - i / q.length) ** 3; }
      this.verb = c.createConvolver(); this.verb.buffer = ir; const vg = c.createGain(); vg.gain.value = 0.28; this.verb.connect(vg); vg.connect(this.music);
      const loop = (type: BiquadFilterType, freq: number, q: number) => {
        const s = c.createBufferSource(); s.buffer = this.noise; s.loop = true; const f = c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; const g = c.createGain(); g.gain.value = 0; s.connect(f); f.connect(g); g.connect(this.sfx); s.start(0, Math.random()); return { g, f };
      };
      this.wind = loop('bandpass', 500, 0.6); this.edge = loop('highpass', 2500, 0.4); this.roll = loop('lowpass', 180, 1.4);
      this.volumes(this.volMusic, this.volSfx);
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume();
  }
  volumes(m: number, s: number) { this.volMusic = m; this.volSfx = s; if (this.ctx) { this.music.gain.value = m * 0.5; this.sfx.gain.value = s; } }

  play(theme: Theme, season: Season) { this.theme = theme; this.season = season; this.step = 0; this.next = 0; }

  /** Continuous sounds plus the music scheduler. Call every frame. */
  update(p: { speed: number; carve: number; ground: boolean; grind: boolean; energy: number; duck: boolean }) {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const t = c.currentTime, set = (q: AudioParam, v: number) => q.setTargetAtTime(v, t, 0.07), k = clamp(p.speed / 42), summer = this.season === 'summer';
    set(this.wind.g.gain, k * k * 0.3 + (p.ground ? 0 : k * 0.12)); set(this.wind.f.frequency, 320 + k * 900);
    set(this.edge.g.gain, p.grind ? 0.2 : p.ground ? (0.02 * k + Math.abs(p.carve) * 0.2 * k) * (summer ? 0.45 : 1) : 0); set(this.edge.f.frequency, p.grind ? 5200 : summer ? 3600 : 1700 + Math.abs(p.carve) * 1800);
    set(this.roll.g.gain, p.ground && summer ? k * 0.75 : p.ground ? k * 0.12 : 0); set(this.roll.f.frequency, 110 + k * 210);
    this.energy += (p.energy - this.energy) * 0.02;
    set(this.music.gain, this.volMusic * (p.duck ? 0.22 : 0.5));
    if (!this.theme) return;
    if (this.next < t) this.next = t + 0.05;
    const s16 = 60 / this.theme.bpm / 4;
    while (this.next < t + 0.16) { this.note(this.next, s16); this.next += s16; this.step++; }
  }

  private note(t: number, s16: number) {
    const th = this.theme!, s = this.step % 16, bar = Math.floor(this.step / 16), [root, maj] = PROG[th.mood][bar % 4], e = this.energy;
    const base = 41 + ((th.key + root) % 12), third = maj ? 4 : 3, section = Math.floor(bar / 8) % 3;
    const four = th.mood === 'neon' || th.mood === 'epic' || th.mood === 'tense';
    if (e > 0.15 && (four ? s % 4 === 0 : s === 0 || s === 7 || s === 10)) this.kick(t);
    if (e > 0.3 && (s === 4 || s === 12)) this.hit(t, 1800, 0.13, 0.17, 'bandpass');
    if (e > 0.4 && (s % 2 === 0 || (section === 2 && s % 4 === 3))) this.hit(t, 8200, 0.035, s % 4 === 2 ? 0.09 : 0.045, 'highpass');
    if ([0, 3, 6, 8, 11, 14].includes(s)) this.tone(t, hz(base - 12 + (s === 14 ? 7 : 0)), s16 * 1.6, 'sawtooth', 0.17, 380 + e * 500, this.music);
    if (s === 0) for (const n of [0, third, 7, 11 + +!maj * -1]) this.pad(t, hz(base + 12 + n), s16 * 16.5, 0.032);
    const arp = [0, 7, 12, 12 + third, 19, 12, 7, 12 + third];
    if (section !== 0 || e > 0.55 ? s % 2 === 0 || (e > 0.7 && s % 4 === 3) : s % 4 === 2) this.tone(t, hz(base + 24 + arp[(s + bar * 3) % 8]), s16 * 1.3, th.mood === 'warm' || this.season === 'summer' ? 'triangle' : 'square', 0.035 + 0.02 * e, 1500 + e * 2600, this.verb, true);
  }
  private env(t: number, dur: number, vol: number, out: AudioNode, attack = 0.004) { const g = this.ctx!.createGain(); g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + attack); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); g.connect(out); return g; }
  private tone(t: number, f: number, dur: number, type: OscillatorType, vol: number, cut: number, out: AudioNode, dry = false, slide = 0) {
    const c = this.ctx!, o = c.createOscillator(), q = c.createBiquadFilter(), g = this.env(t, dur, vol, out);
    if (dry) g.connect(this.music);
    o.type = type; o.frequency.setValueAtTime(f, t); if (slide) o.frequency.exponentialRampToValueAtTime(f * slide, t + dur);
    q.type = 'lowpass'; q.frequency.value = cut; o.connect(q); q.connect(g); o.start(t); o.stop(t + dur + 0.02);
  }
  private pad(t: number, f: number, dur: number, vol: number) { for (const d of [-5, 6]) { const c = this.ctx!, o = c.createOscillator(), q = c.createBiquadFilter(), g = this.env(t, dur, vol, this.verb, 0.35); g.connect(this.music); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = d; q.type = 'lowpass'; q.frequency.value = 850; o.connect(q); q.connect(g); o.start(t); o.stop(t + dur + 0.05); } }
  private kick(t: number) { const c = this.ctx!, o = c.createOscillator(), g = this.env(t, 0.24, 0.6, this.music); o.frequency.setValueAtTime(135, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.11); o.connect(g); o.start(t); o.stop(t + 0.26); }
  private hit(t: number, f: number, dur: number, vol: number, type: BiquadFilterType, out: AudioNode = this.music) { const c = this.ctx!, s = c.createBufferSource(), q = c.createBiquadFilter(), g = this.env(t, dur, vol, out); s.buffer = this.noise; q.type = type; q.frequency.value = f; s.connect(q); q.connect(g); s.start(t, Math.random()); s.stop(t + dur + 0.02); }

  fx(name: 'coin' | 'jump' | 'land' | 'crash' | 'gate' | 'miss' | 'power' | 'boost' | 'trick' | 'big' | 'count' | 'go' | 'tick' | 'select' | 'win' | 'fail' | 'smash' | 'near' | 'grind' | 'wobble', k = 0) {
    const c = this.ctx; if (!c || c.state !== 'running') return;
    const t = c.currentTime, o = this.sfx, n = (f: number, at: number, d: number, v: number, w: OscillatorType = 'triangle', sl = 0) => this.tone(t + at, f, d, w, v, 6000, o, false, sl);
    const scale = [0, 2, 4, 7, 9, 12, 14, 16, 19, 21, 24];
    switch (name) {
      case 'coin': n(hz(76 + scale[Math.min(k, 10)]), 0, 0.16, 0.13); n(hz(83 + scale[Math.min(k, 10)]), 0.05, 0.2, 0.09); break;
      case 'jump': this.hit(t, 900, 0.16, 0.25, 'bandpass', o); n(190, 0, 0.18, 0.13, 'sine', 2.1); break;
      case 'land': this.hit(t, 420, 0.24, 0.25 + k * 0.45, 'lowpass', o); n(95, 0, 0.16, 0.25 + k * 0.2, 'sine', 0.5); break;
      case 'crash': this.hit(t, 700, 0.7, 0.8, 'lowpass', o); n(130, 0, 0.5, 0.4, 'sawtooth', 0.3); break;
      case 'gate': n(hz(72 + scale[k % 8]), 0, 0.14, 0.15, 'square'); n(hz(79 + scale[k % 8]), 0.07, 0.2, 0.1, 'square'); break;
      case 'miss': n(190, 0, 0.28, 0.16, 'sawtooth', 0.6); break;
      case 'power': [0, 4, 7, 12, 16].forEach((s, i) => n(hz(67 + s), i * 0.05, 0.22, 0.12)); break;
      case 'boost': this.hit(t, 1400, 0.8, 0.35, 'bandpass', o); n(110, 0, 0.7, 0.22, 'sawtooth', 4); break;
      case 'trick': [0, 7, 12].forEach((s, i) => n(hz(69 + s + k), i * 0.06, 0.24, 0.13)); break;
      case 'big': [0, 4, 7, 12, 19].forEach((s, i) => n(hz(64 + s), i * 0.055, 0.42, 0.14, 'square')); break;
      case 'count': n(440, 0, 0.18, 0.2, 'square'); break;
      case 'go': n(880, 0, 0.5, 0.22, 'square'); break;
      case 'tick': n(1300, 0, 0.03, 0.04, 'square'); break;
      case 'select': n(620, 0, 0.09, 0.12); n(930, 0.06, 0.14, 0.12); break;
      case 'win': [0, 4, 7, 12, 7, 12, 16, 19].forEach((s, i) => n(hz(62 + s), i * 0.11, 0.42, 0.14, 'square')); break;
      case 'fail': [0, -2, -5, -9].forEach((s, i) => n(hz(60 + s), i * 0.17, 0.4, 0.15, 'sawtooth')); break;
      case 'smash': this.hit(t, 2200, 0.2, 0.4, 'bandpass', o); n(300, 0, 0.14, 0.2, 'square', 0.4); break;
      case 'near': this.hit(t, 3000, 0.22, 0.18, 'bandpass', o); break;
      case 'grind': this.hit(t, 4800, 0.2, 0.3, 'bandpass', o); break;
      case 'wobble': n(150 + k * 60, 0, 0.16, 0.16, 'sine', 0.72); n(120 + k * 40, 0.13, 0.15, 0.1, 'sine', 1.25); break;
    }
  }
}
