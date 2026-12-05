/** Makes the notes sound: recorded instruments for everything pitched, bursts of noise for the cymbals and drums, in a small hall */
import type { Bank } from './bank';
import type { Instrument, Note } from './compose';

const hz = (pitch: number) => 440 * 2 ** ((pitch - 69) / 12);
const noises = new WeakMap<BaseAudioContext, AudioBuffer>();
function noise(ctx: BaseAudioContext): AudioBuffer {
  let b = noises.get(ctx);
  if (!b) {
    b = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    noises.set(ctx, b);
  }
  return b;
}

/** Each player's place on the stage (-1 left .. 1 right), loudness, and how much of the hall is heard */
const SEATS: Readonly<Record<Instrument | 'drums', [pan: number, gain: number, hall: number]>> = {
  alto: [-0.35, 0.85, 0.28],
  tenor: [-0.2, 0.85, 0.28],
  bari: [-0.5, 0.75, 0.22],
  trumpet: [0.35, 0.7, 0.3],
  trombone: [0.2, 0.75, 0.28],
  piano: [-0.55, 0.55, 0.2],
  bass: [0.05, 1, 0.05],
  tom: [0.1, 1.1, 0.18],
  drums: [0.25, 1.9, 0.12],
};
export type Stage = Record<Instrument | 'drums', AudioNode>;

/** The echo of a small hall: noise dying away */
function hall(ctx: BaseAudioContext): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 1.6);
  const b = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let smooth = 0;
    for (let i = 0; i < length; i++) {
      smooth += 0.45 * (Math.random() * 2 - 1 - smooth);
      d[i] = smooth * (1 - i / length) ** 3;
    }
  }
  return b;
}

/** Seats the players and connects them to `out` */
export function createStage(ctx: BaseAudioContext, out: AudioNode): Stage {
  // Evens out the loud passages of the whole band
  const squeeze = ctx.createDynamicsCompressor();
  squeeze.threshold.value = -16;
  squeeze.ratio.value = 4;
  squeeze.attack.value = 0.008;
  squeeze.release.value = 0.2;
  const trim = ctx.createGain();
  trim.gain.value = 0.45;
  squeeze.connect(trim);
  trim.connect(out);
  const room = ctx.createConvolver();
  room.buffer = hall(ctx);
  room.connect(squeeze);
  const stage = {} as Stage;
  for (const [name, [pan, gain, wet]] of Object.entries(SEATS) as [keyof Stage, [number, number, number]][]) {
    const seat = ctx.createGain();
    seat.gain.value = gain;
    const place = ctx.createStereoPanner();
    place.pan.value = pan;
    seat.connect(place);
    place.connect(squeeze);
    const send = ctx.createGain();
    send.gain.value = wet;
    place.connect(send);
    send.connect(room);
    stage[name] = seat;
  }
  return stage;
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

/** A note of a recorded instrument, from the closest recording, tuned to the pitch */
function recorded(ctx: BaseAudioContext, bank: Bank, stage: Stage, n: Note, inst: Instrument, at: number): boolean {
  const set = bank[inst];
  if (!set?.length) return false;
  const sample = set.reduce((a, b) => (Math.abs(b.pitch - n.pitch) < Math.abs(a.pitch - n.pitch) ? b : a));
  const src = ctx.createBufferSource();
  src.buffer = sample.buffer;
  src.playbackRate.value = 2 ** ((n.pitch - sample.pitch) / 12);
  const horn = inst !== 'piano' && inst !== 'bass' && inst !== 'tom';
  const len = inst === 'tom' ? 0.5 : n.len;
  const attack = horn ? (n.len > 1 ? 0.04 : 0.012) : 0.003;
  const release = inst === 'piano' ? 0.09 : inst === 'tom' ? 0.15 : 0.045;
  // The soloist stands out in front of the others
  const peak = sample.level * n.vel * (n.part === 'lead' ? 1.45 : 1);
  const g = ctx.createGain();
  g.gain.setValueAtTime(0, at);
  g.gain.linearRampToValueAtTime(peak, at + attack);
  // A held horn note swells a little
  if (horn && len > 0.8) {
    g.gain.setTargetAtTime(peak * 0.75, at + attack, 0.12);
    g.gain.setTargetAtTime(peak * 1.05, at + len * 0.5, len * 0.25);
  }
  g.gain.setTargetAtTime(0, at + Math.max(attack, len), release);
  if (horn) {
    // Soft notes are also duller, as when a player blows gently
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 1500 + 9000 * Math.min(1, n.vel) ** 2;
    src.connect(f);
    f.connect(g);
  } else src.connect(g);
  g.connect(stage[inst]);
  const end = at + len + release * 5;
  if (n.shade === 'scoop') {
    src.detune.setValueAtTime(-130, at);
    src.detune.linearRampToValueAtTime(0, at + 0.09);
  } else if (n.shade === 'fall') {
    src.detune.setValueAtTime(0, at + len * 0.45);
    src.detune.linearRampToValueAtTime(-420, at + len + 0.12);
  }
  if (n.part === 'lead' && n.len > 0.35) {
    // Vibrato that comes in after the note has settled
    const wobble = ctx.createOscillator();
    const depth = ctx.createGain();
    wobble.frequency.value = 5.2;
    depth.gain.setValueAtTime(0, at);
    depth.gain.setValueAtTime(0, at + 0.22);
    depth.gain.linearRampToValueAtTime(22, at + Math.min(n.len, 0.7));
    wobble.connect(depth);
    depth.connect(src.detune);
    wobble.start(at);
    wobble.stop(end);
  }
  src.start(at, sample.start);
  src.stop(end);
  return true;
}

/** Schedule one note to sound at `at` (the context's time) */
export function playNote(ctx: BaseAudioContext, bank: Bank, stage: Stage, n: Note, at: number): void {
  if (n.inst && recorded(ctx, bank, stage, n, n.inst, at)) return;
  const stop = (s: AudioScheduledSourceNode, len: number) => {
    s.start(at);
    s.stop(at + len);
  };
  const tone = (type: OscillatorType, freq: number, to: AudioNode, len: number) => {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.value = freq;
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
    f.connect(envelope(ctx, stage.drums, at, peak, 0.002, decay, 0, decay * 5));
    s.start(at, Math.random() * 0.5);
    s.stop(at + Math.min(1.4, decay * 6));
  };
  // A recording that could not be fetched: a plain tone stands in
  if (n.inst)
    return void tone(
      n.inst === 'bass' || n.inst === 'tom' ? 'triangle' : 'square',
      hz(n.pitch),
      envelope(ctx, stage[n.inst], at, 0.07 * n.vel, 0.01, 0.2, 0.4, n.len),
      n.len + 0.2,
    );
  switch (n.part) {
    case 'ride':
      burst('highpass', 8000, 0.05 * n.vel, 0.12);
      return burst('bandpass', 5200, 0.05 * n.vel, 0.16);
    case 'hat':
      return burst('highpass', 9000, 0.09 * n.vel, 0.018);
    case 'rim':
      return burst('bandpass', 1800, 0.28 * n.vel, 0.012);
    case 'snare':
      burst('bandpass', 2600, 0.2 * n.vel, 0.045);
      return void tone('triangle', 185, envelope(ctx, stage.drums, at, 0.12 * n.vel, 0.002, 0.03, 0, 0.1), 0.15);
    case 'crash':
      burst('highpass', 4200, 0.12 * n.vel, 0.4);
      return burst('bandpass', 7800, 0.1 * n.vel, 0.25);
    case 'kick': {
      const o = tone('sine', 55, envelope(ctx, stage.drums, at, 0.5 * n.vel, 0.003, 0.06, 0, 0.2), 0.3);
      o.frequency.setValueAtTime(130, at);
      o.frequency.exponentialRampToValueAtTime(48, at + 0.09);
      return;
    }
  }
}
