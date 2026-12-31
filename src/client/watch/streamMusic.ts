/**
 * The game's tunes for the video stream. The player of the game (audio/player.ts) plays note by note, which breaks up when the computer is busy drawing
 * and compressing the video. Here a tune is made into one recording beforehand, while the one before it is still playing, and then simply played back
 */
import { loadBank } from '../audio/bank';
import { compose } from '../audio/compose';
import { SONGS } from '../audio/songs';
import { createStage, playNote } from '../audio/synth';

const RATE = 44100;
/** Seconds for the last notes to die away, and the pause between two tunes */
const TAIL = 2.5;
const PAUSE = 1;
/** Seconds of notes handed over at a time while a recording is made */
const STEP = 2;
/** How loud every tune is made (root mean square), and the highest peak allowed */
const LOUDNESS = 0.13;
const PEAK = 0.85;

/** The order of the next round: every tune once, and not the one that has just been played first */
export function round(count: number, last: number | null, random: () => number = Math.random): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (count > 1 && order[0] === last) order.push(order.shift()!);
  return order;
}

/** The gain that brings a recording to the common loudness without going over the peak */
export function gainFor(channels: readonly Float32Array[]): number {
  let sum = 0;
  let peak = 0;
  let n = 0;
  for (const d of channels)
    for (let i = 0; i < d.length; i++) {
      sum += d[i] * d[i];
      peak = Math.max(peak, Math.abs(d[i]));
      n++;
    }
  return peak > 0 ? Math.min(LOUDNESS / Math.sqrt(sum / n), PEAK / peak) : 1;
}

export async function playStreamMusic(onTune: (title: string) => void): Promise<void> {
  const ctx = new AudioContext({ latencyHint: 'playback', sampleRate: RATE });
  const bank = await loadBank(ctx);
  const record = async (index: number) => {
    const tune = compose(SONGS[index]);
    const off = new OfflineAudioContext(2, Math.ceil((tune.seconds + TAIL) * RATE), RATE);
    const stage = createStage(off, off.destination);
    // Handed over little by little: with thousands of notes waiting at once, making the recording takes longer than playing it
    let next = 0;
    const hand = (until: number) => {
      for (; next < tune.notes.length && tune.notes[next].at < until; next++) playNote(off, bank, stage, tune.notes[next], tune.notes[next].at);
    };
    hand(STEP * 2);
    for (let at = STEP; at < tune.seconds; at += STEP)
      void off.suspend(at).then(() => {
        hand(at + STEP * 2);
        return off.resume();
      });
    const buffer = await off.startRendering();
    return { title: SONGS[index].title, buffer, gain: gainFor([buffer.getChannelData(0), buffer.getChannelData(1)]) };
  };
  let order: number[] = [];
  let last: number | null = null;
  const following = () => {
    if (!order.length) order = round(SONGS.length, last);
    last = order.shift()!;
    return record(last);
  };
  let coming = following();
  for (;;) {
    const tune = await coming;
    const source = ctx.createBufferSource();
    source.buffer = tune.buffer;
    const level = ctx.createGain();
    level.gain.value = tune.gain;
    source.connect(level).connect(ctx.destination);
    const ended = new Promise((done) => (source.onended = done));
    source.start(ctx.currentTime + PAUSE);
    onTune(tune.title);
    // Only one tune ahead is kept: a recording takes some 60 MB
    coming = following();
    await ended;
    level.disconnect();
  }
}
