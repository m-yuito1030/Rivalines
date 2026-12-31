/**
 * Writes one of the game's tunes (src/client/audio/songs.ts) as a Standard MIDI File.
 *
 *   npx tsx tools/export-midi.ts "Jungle Express" [out.mid]
 *
 * The notes are the ones compose.ts makes for the game, so the file is the same tune, always. One track per instrument, the drums on channel 10
 * (General MIDI drum notes), the tempo and the swing as played in the game (the swing is already in the note times). Not carried over: the horns'
 * scoops and falls, and the recorded sounds themselves (any General MIDI player makes its own).
 */
import { writeFileSync } from 'node:fs';
import { compose, type Note, type Part } from '../src/client/audio/compose';
import { SONGS } from '../src/client/audio/songs';

const PPQ = 480;

/** General MIDI program numbers (0-based) */
const PROGRAM: Record<string, number> = { alto: 65, tenor: 66, bari: 67, trumpet: 56, trombone: 57, piano: 0, bass: 32 };
const TRACK_NAME: Record<string, string> = { alto: 'Alto Sax', tenor: 'Tenor Sax', bari: 'Baritone Sax', trumpet: 'Trumpet', trombone: 'Trombone', piano: 'Piano', bass: 'Bass' };
/** General MIDI percussion notes */
const DRUM: Partial<Record<Part, number>> = { ride: 51, hat: 42, kick: 36, rim: 37, snare: 38, crash: 49 };
const TOMS = [41, 43, 45, 47, 48, 50];

const vlq = (n: number): number[] => {
  const out = [n & 0x7f];
  for (n >>= 7; n > 0; n >>= 7) out.unshift((n & 0x7f) | 0x80);
  return out;
};
const u32 = (n: number): number[] => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const u16 = (n: number): number[] => [(n >> 8) & 255, n & 255];
const text = (s: string): number[] => [...Buffer.from(s, 'utf8')];

interface Ev {
  tick: number;
  /** Off before on at the same tick */
  order: number;
  bytes: number[];
}

/** One track: a list of events turned into delta-timed bytes */
function track(events: Ev[]): number[] {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const body: number[] = [];
  let at = 0;
  for (const e of events) {
    body.push(...vlq(e.tick - at), ...e.bytes);
    at = e.tick;
  }
  body.push(...vlq(0), 0xff, 0x2f, 0x00);
  return [...text('MTrk'), ...u32(body.length), ...body];
}

interface Hit {
  tick: number;
  len: number;
  pitch: number;
  vel: number;
}

/** Notes of one voice as note-on/off events. A note that is still sounding when the same pitch starts again is cut there */
function noteEvents(hits: Hit[], ch: number): Ev[] {
  const byPitch = new Map<number, Hit[]>();
  for (const h of hits) byPitch.set(h.pitch, [...(byPitch.get(h.pitch) ?? []), h]);
  const ev: Ev[] = [];
  for (const list of byPitch.values()) {
    list.sort((a, b) => a.tick - b.tick);
    list.forEach((h, i) => {
      const next = list[i + 1];
      let end = h.tick + Math.max(1, h.len);
      if (next && next.tick < end) end = Math.max(h.tick + 1, next.tick);
      const vel = Math.max(1, Math.min(127, Math.round(h.vel * 127)));
      ev.push({ tick: h.tick, order: 1, bytes: [0x90 | ch, h.pitch, vel] });
      ev.push({ tick: end, order: 0, bytes: [0x80 | ch, h.pitch, 0] });
    });
  }
  return ev;
}

export function songToMidi(title: string): { file: Buffer; notes: number; seconds: number; bpm: number } {
  const song = SONGS.find((s) => s.title.toLowerCase() === title.toLowerCase());
  if (!song) throw new Error(`曲が見つかりません: ${title}\n${SONGS.map((s) => `  ${s.title}`).join('\n')}`);
  const tune = compose(song);
  const perSecond = (song.bpm / 60) * PPQ;
  const hit = (n: Note, pitch = n.pitch): Hit => ({ tick: Math.round(n.at * perSecond), len: Math.round(n.len * perSecond), pitch, vel: n.vel });

  const voices = new Map<string, Hit[]>();
  const drums: Hit[] = [];
  for (const n of tune.notes) {
    if (n.part === 'tom') {
      const tom = TOMS.reduce((a, b) => (Math.abs(b - n.pitch) < Math.abs(a - n.pitch) ? b : a));
      drums.push(hit(n, tom));
    } else if (DRUM[n.part] !== undefined) {
      // Cymbals ring a little; the others are short hits
      const h = hit(n, DRUM[n.part]);
      h.len = Math.min(h.len || PPQ / 8, PPQ / 2);
      drums.push(h);
    } else if (n.inst) {
      voices.set(n.inst, [...(voices.get(n.inst) ?? []), hit(n)]);
    }
  }

  const tracks: number[][] = [];
  const meter = song.feel === 'waltz' ? [3, 2] : [4, 2];
  tracks.push(
    track([
      { tick: 0, order: 0, bytes: [0xff, 0x03, ...vlq(song.title.length), ...text(song.title)] },
      { tick: 0, order: 0, bytes: [0xff, 0x51, 0x03, ...u32(Math.round(60_000_000 / song.bpm)).slice(1)] },
      { tick: 0, order: 0, bytes: [0xff, 0x58, 0x04, meter[0], meter[1], 24, 8] },
      // Key signature: sharps/flats for the tune's key (major or minor)
      { tick: 0, order: 0, bytes: [0xff, 0x59, 0x02, ...keySignature(song.key, !!song.minor)] },
    ]),
  );
  let ch = 0;
  for (const [inst, hits] of voices) {
    if (ch === 9) ch++;
    const name = TRACK_NAME[inst] ?? inst;
    tracks.push(
      track([
        { tick: 0, order: 0, bytes: [0xff, 0x03, ...vlq(name.length), ...text(name)] },
        { tick: 0, order: 0, bytes: [0xc0 | ch, PROGRAM[inst] ?? 0] },
        ...noteEvents(hits, ch),
      ]),
    );
    ch++;
  }
  if (drums.length)
    tracks.push(
      track([
        { tick: 0, order: 0, bytes: [0xff, 0x03, ...vlq(5), ...text('Drums')] },
        ...noteEvents(drums, 9),
      ]),
    );

  const header = [...text('MThd'), ...u32(6), ...u16(1), ...u16(tracks.length), ...u16(PPQ)];
  return { file: Buffer.from([...header, ...tracks.flat()]), notes: tune.notes.length, seconds: tune.seconds, bpm: song.bpm };
}

/** The MIDI key-signature bytes (sharps as positive, flats as negative; then 0 = major, 1 = minor) */
function keySignature(key: number, minor: boolean): number[] {
  // Number of sharps (+) or flats (-) of the major key on each pitch class, and of the minor key (relative major is 3 semitones up)
  const major = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
  const sf = major[minor ? (key + 3) % 12 : key];
  return [sf & 0xff, minor ? 1 : 0];
}

if (process.argv[1]?.endsWith('export-midi.ts')) {
  const [title = 'Jungle Express', out] = process.argv.slice(2);
  const r = songToMidi(title);
  const file = out ?? `${title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}.mid`;
  writeFileSync(file, r.file);
  console.log(`${file}: ${r.notes} notes, ${Math.round(r.seconds)} s, ${r.bpm} bpm, ${r.file.length} bytes`);
}
