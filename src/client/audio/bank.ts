/**
 * Recordings of real instruments: single notes, a few semitones apart, from the FluidR3_GM soundfont (Creative Commons Attribution 3.0,
 * see THIRD_PARTY_NOTICES.txt). They are fetched only when the music starts
 */
import type { Instrument } from './compose';

const FILES = import.meta.glob<string>('./samples/*/*.mp3', { eager: true, query: '?url', import: 'default' });

export interface Sample {
  pitch: number;
  buffer: AudioBuffer;
  /** Where the sound begins in the recording (seconds) */
  start: number;
  /** Brings all recordings to a like loudness */
  level: number;
}
export type Bank = Partial<Record<Instrument, Sample[]>>;

function measure(buffer: AudioBuffer): { start: number; level: number } {
  const d = buffer.getChannelData(0);
  let peak = 0;
  for (let i = 0; i < d.length; i++) peak = Math.max(peak, Math.abs(d[i]));
  let from = 0;
  while (from < d.length && Math.abs(d[from]) < peak * 0.02) from++;
  const to = Math.min(d.length, from + Math.floor(buffer.sampleRate * 0.4));
  let sum = 0;
  for (let i = from; i < to; i++) sum += d[i] * d[i];
  const rms = Math.sqrt(sum / Math.max(1, to - from));
  return { start: Math.max(0, from / buffer.sampleRate - 0.004), level: rms > 0 ? Math.min(8, Math.min(0.12 / rms, 0.9 / peak)) : 1 };
}

/** Fetches every recording. One that fails is left out, and its notes are played by the plain synthesizer instead */
export async function loadBank(ctx: BaseAudioContext): Promise<Bank> {
  const bank: Bank = {};
  await Promise.allSettled(
    Object.entries(FILES).map(async ([path, url]) => {
      const [, inst, pitch] = /\/(\w+)\/(\d+)\.mp3$/.exec(path)!;
      const response = await fetch(url);
      if (!response.ok) throw new Error(`${response.status}`);
      const buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      (bank[inst as Instrument] ??= []).push({ pitch: Number(pitch), buffer, ...measure(buffer) });
    }),
  );
  return bank;
}
