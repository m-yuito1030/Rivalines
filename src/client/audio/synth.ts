/** The cheap sound-card instruments: plain oscillators and bursts of noise */
import type { Note } from './compose';

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const noises = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let b = noises.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noises.set(ctx, b);
  }
  return b;
}

function envelope(ctx: BaseAudioContext, out: AudioNode, at: number, peak: number, attack: number, decay: number, hold: number, len: number): GainNode {
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + attack);
  g.gain.setTargetAtTime(peak * hold, at + attack, decay);
  g.gain.setTargetAtTime(0, at + Math.max(attack, len), 0.03);
  g.connect(out);
  return g;
}

/** Schedule one note to sound at `at` (the context's time) */
export function playNote(ctx: BaseAudioContext, out: AudioNode, n: Note, at: number): void {
  const stop = (s: AudioScheduledSourceNode, len: number) => {
    s.start(at);
    s.stop(at + len);
  };
  const osc = (type: OscillatorType, pitch: number, to: AudioNode, len: number) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = hz(pitch);
    o.connect(to);
    stop(o, len);
    return o;
  };
  const burst = (type: BiquadFilterType, freq: number, peak: number, decay: number) => {
    const s = ctx.createBufferSource();
    s.buffer = noise(ctx);
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    s.connect(f);
    f.connect(envelope(ctx, out, at, peak, 0.002, decay, 0, decay * 5));
    stop(s, decay * 6);
  };
  switch (n.part) {
    case 'lead': {
      const o = osc('square', n.pitch, envelope(ctx, out, at, 0.085 * n.vel, 0.015, 0.15, 0.55, n.len), n.len + 0.2);
      // A little vibrato on the long notes
      const wobble = ctx.createOscillator();
      const depth = ctx.createGain();
      wobble.frequency.value = 5.5;
      depth.gain.setValueAtTime(0, at);
      depth.gain.linearRampToValueAtTime(n.len > 0.4 ? 14 : 0, at + 0.4);
      wobble.connect(depth);
      depth.connect(o.detune);
      stop(wobble, n.len + 0.2);
      return;
    }
    case 'piano':
      osc('triangle', n.pitch, envelope(ctx, out, at, 0.11 * n.vel, 0.004, 0.18, 0.1, n.len), n.len + 0.2);
      return;
    case 'bass': {
      const e = envelope(ctx, out, at, 0.34 * n.vel, 0.008, 0.25, 0.35, n.len);
      osc('triangle', n.pitch, e, n.len + 0.2);
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 420;
      f.connect(envelope(ctx, out, at, 0.07 * n.vel, 0.008, 0.12, 0.1, n.len));
      osc('sawtooth', n.pitch, f, n.len + 0.2);
      return;
    }
    case 'ride':
      return burst('highpass', 7500, 0.07 * n.vel, 0.07);
    case 'hat':
      return burst('highpass', 9000, 0.1 * n.vel, 0.018);
    case 'rim':
      return burst('bandpass', 1800, 0.28 * n.vel, 0.012);
    case 'kick': {
      const o = osc('sine', 36, envelope(ctx, out, at, 0.5 * n.vel, 0.003, 0.06, 0, 0.2), 0.3);
      o.frequency.setValueAtTime(130, at);
      o.frequency.exponentialRampToValueAtTime(48, at + 0.09);
      return;
    }
  }
}
