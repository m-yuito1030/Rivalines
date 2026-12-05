/** Turns a tune's description (songs.ts) into notes: melody, walking bass, chords and drums. No sound is made here */
import type { Feel, Song } from './songs';

export type Part = 'lead' | 'piano' | 'bass' | 'ride' | 'hat' | 'kick' | 'rim';
export interface Note {
  /** Start and length in seconds */
  at: number;
  len: number;
  part: Part;
  /** MIDI note number (unused for drums) */
  pitch: number;
  /** Loudness 0..1 */
  vel: number;
}
export interface Tune {
  notes: Note[];
  seconds: number;
}

export interface Chord {
  root: number;
  /** Semitones above the root: chord tones, then the scale that goes with the chord */
  tones: number[];
  scale: number[];
}

const QUALITIES: Readonly<Record<string, [tones: number[], scale: number[]]>> = {
  maj7: [
    [0, 4, 7, 11],
    [0, 2, 4, 5, 7, 9, 11],
  ],
  '6': [
    [0, 4, 7, 9],
    [0, 2, 4, 5, 7, 9, 11],
  ],
  '7': [
    [0, 4, 7, 10],
    [0, 2, 4, 5, 7, 9, 10],
  ],
  m7: [
    [0, 3, 7, 10],
    [0, 2, 3, 5, 7, 9, 10],
  ],
  m6: [
    [0, 3, 7, 9],
    [0, 2, 3, 5, 7, 9, 11],
  ],
  m7b5: [
    [0, 3, 6, 10],
    [0, 1, 3, 5, 6, 8, 10],
  ],
  dim7: [
    [0, 3, 6, 9],
    [0, 2, 3, 5, 6, 8, 9, 11],
  ],
};
const NAMES: Readonly<Record<string, number>> = { C: 0, 'C#': 1, D: 2, 'D#': 3, E: 4, F: 5, 'F#': 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, B: 11 };

export function parseChord(text: string, key = 0): Chord {
  const m = /^([A-G][#b]?)(maj7|m7b5|dim7|m7|m6|6|7)$/.exec(text);
  if (!m || NAMES[m[1]] === undefined) throw new Error(`unknown chord: ${text}`);
  const [tones, scale] = QUALITIES[m[2]];
  return { root: (NAMES[m[1]] + key) % 12, tones, scale };
}

/** A small repeatable random source, so a tune is the same every time */
function random(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 2 ** 32;
  };
}

interface Bar {
  chords: Chord[];
  section: string;
}
const barsOf = (song: Song, section: string): Bar[] =>
  song.sections[section].split('|').map((b) => ({
    section,
    chords: b
      .trim()
      .split(/\s+/)
      .map((c) => parseChord(c, song.key)),
  }));
const beatsPerBar = (feel: Feel) => (feel === 'waltz' ? 3 : 4);
const chordAt = (bar: Bar, beat: number, beats: number) => bar.chords[Math.min(bar.chords.length - 1, Math.floor((beat * bar.chords.length) / beats))];

/** The pitch closest to `near` whose note name is one of the chord's `steps` */
function closest(chord: Chord, steps: number[], near: number, avoid = -1): number {
  let best = near;
  let dist = Infinity;
  for (let p = near - 9; p <= near + 9; p++) {
    if (p === avoid || !steps.includes((p - chord.root + 120) % 12)) continue;
    const d = Math.abs(p - near);
    if (d < dist) [best, dist] = [p, d];
  }
  return best;
}

/** Melody rhythms of one bar: [beat, length] */
const RHYTHMS: Readonly<Record<'swing' | 'ballad' | 'bossa' | 'waltz', number[][][]>> = {
  swing: [
    [
      [0, 1],
      [1, 0.5],
      [1.5, 0.5],
      [2, 1.5],
    ],
    [
      [0.5, 0.5],
      [1, 1],
      [2.5, 0.5],
      [3, 1],
    ],
    [
      [0, 1.5],
      [1.5, 2],
    ],
    [
      [0, 0.5],
      [0.5, 0.5],
      [1, 0.5],
      [1.5, 0.5],
      [2, 1],
      [3.5, 0.5],
    ],
    [
      [1, 1],
      [2, 0.5],
      [2.5, 1.5],
    ],
  ],
  ballad: [
    [
      [0, 2],
      [2, 1],
      [3, 1],
    ],
    [
      [0, 3],
      [3, 1],
    ],
    [
      [0.5, 1.5],
      [2, 2],
    ],
    [
      [0, 1],
      [1, 0.5],
      [1.5, 2.5],
    ],
  ],
  bossa: [
    [
      [0, 1.5],
      [1.5, 0.5],
      [2, 1.5],
    ],
    [
      [0.5, 1],
      [1.5, 1],
      [2.5, 1.5],
    ],
    [
      [0, 0.5],
      [0.5, 1.5],
      [2, 2],
    ],
    [
      [1, 0.5],
      [1.5, 1],
      [3, 1],
    ],
  ],
  waltz: [
    [
      [0, 2],
      [2, 1],
    ],
    [
      [0, 1],
      [1, 1],
      [2, 1],
    ],
    [[0, 3]],
    [
      [0, 1.5],
      [1.5, 0.5],
      [2, 1],
    ],
  ],
};

interface Placed {
  beat: number;
  len: number;
  pitch: number;
  vel: number;
}

/** Notes of the melody (or of a solo, when `busy`) over one section, in beats from its start */
function melody(song: Song, bars: Bar[], seed: number, busy: boolean): Placed[] {
  const rnd = random(seed);
  const beats = beatsPerBar(song.feel);
  const set = RHYTHMS[song.feel === 'blues' ? 'swing' : song.feel];
  // A tune is remembered by its repeats: a pair of bars shares its rhythm with the pair two bars later
  const motif = [0, 1].map(() => set[Math.floor(rnd() * set.length)]);
  const out: Placed[] = [];
  let last = 72 + (rnd() < 0.5 ? 0 : 4);
  let dir = 1;
  bars.forEach((bar, i) => {
    const ending = i % 4 === 3;
    let rhythm = i % 4 < 2 && !busy ? motif[i % 2] : set[Math.floor(rnd() * set.length)];
    if (ending) rhythm = [[0, beats - 1.5]]; // the phrase ends on a long note, then breathes
    for (const [beat, len] of rhythm) {
      const chord = chordAt(bar, beat, beats);
      const strong = beat % 1 === 0 && beat % 2 === 0;
      if (rnd() < 0.15) dir = -dir;
      if (last > 81) dir = -1;
      if (last < 65) dir = 1;
      const leap = strong || ending ? Math.floor(rnd() * (busy ? 6 : 4)) : 2;
      last = closest(chord, strong || ending ? chord.tones : chord.scale, last + dir * leap, last);
      out.push({ beat: i * beats + beat, len: len * 0.92, pitch: last, vel: strong ? 0.9 : 0.7 });
    }
  });
  return out;
}

function backing(song: Song, bars: Bar[], seed: number): (Placed & { part: Part })[] {
  const rnd = random(seed);
  const beats = beatsPerBar(song.feel);
  const out: (Placed & { part: Part })[] = [];
  const add = (part: Part, beat: number, len: number, vel: number, pitch = 0) => out.push({ part, beat, len, vel, pitch });
  let bass = 40;
  bars.forEach((bar, i) => {
    const at = i * beats;
    const next = bars[(i + 1) % bars.length].chords[0];
    const root = (c: Chord, near: number) => Math.min(50, Math.max(31, closest(c, [0], near)));
    // Bass
    if (song.feel === 'ballad') {
      for (const b of [0, 2]) add('bass', at + b, 1.9, 0.8, (bass = root(chordAt(bar, b, beats), bass)) + (b && bar.chords.length === 1 ? 7 : 0));
    } else if (song.feel === 'bossa') {
      for (const [b, len, up] of [
        [0, 1.4, 0],
        [1.5, 0.45, 7],
        [2, 1.4, 7],
        [3.5, 0.45, 0],
      ]) {
        bass = root(chordAt(bar, b, beats), bass);
        add('bass', at + b, len, 0.8, bass + up);
      }
    } else {
      let prev = bass;
      for (let b = 0; b < beats; b++) {
        const c = chordAt(bar, b, beats);
        const first = b === 0 || c !== chordAt(bar, b - 1, beats);
        if (first) prev = root(c, prev);
        else if (b === beats - 1)
          prev = root(next, prev) + (rnd() < 0.5 ? 1 : -1); // lead into the next bar from a half step away
        else prev = closest(c, c.tones, prev + (prev > 45 ? -3 : 3), prev);
        add('bass', at + b, 0.9, first ? 0.85 : 0.7, prev);
      }
      bass = prev;
    }
    // Chords: the third, seventh and ninth around middle C (the bass has the root)
    const comp: number[][] =
      song.feel === 'ballad'
        ? [
            [0, 1.9],
            [2, 1.9],
          ]
        : song.feel === 'bossa'
          ? i % 2
            ? [
                [0.5, 0.5],
                [2, 1],
              ]
            : [
                [0, 0.5],
                [1.5, 0.5],
                [3, 0.5],
              ]
          : song.feel === 'waltz'
            ? [
                [1, 0.4],
                [2, 0.4],
              ]
            : rnd() < 0.5
              ? [
                  [0, 0.5],
                  [1.5, 0.7],
                ]
              : [
                  [1.5, 0.4],
                  [3, 0.4],
                ];
    for (const [b, len] of comp) {
      const c = chordAt(bar, b, beats);
      for (const step of [c.tones[1], c.tones[3], c.scale[1] + 12]) add('piano', at + b, len, 0.5, closest(c, [step % 12], 61));
    }
    // Drums
    if (song.feel === 'bossa') {
      for (let b = 0; b < beats; b += 0.5) add('hat', at + b, 0.1, b % 1 ? 0.35 : 0.5);
      for (const b of i % 2 ? [1, 2.5] : [0, 1.5, 3]) add('rim', at + b, 0.1, 0.5);
      for (const b of [0, 2]) add('kick', at + b, 0.2, 0.5);
    } else if (song.feel === 'waltz') {
      for (const b of [0, 1, 1.5, 2]) add('ride', at + b, 0.3, b ? 0.4 : 0.55);
      add('hat', at + 1, 0.1, 0.5);
      add('kick', at, 0.2, 0.35);
    } else {
      for (const b of [0, 1, 1.5, 2, 3, 3.5]) add('ride', at + b, 0.3, song.feel === 'ballad' ? 0.25 : b % 1 ? 0.35 : 0.55);
      for (const b of [1, 3]) add('hat', at + b, 0.1, 0.55);
      add('kick', at, 0.2, 0.25);
    }
  });
  return out;
}

/** The same note in the melody's range */
const register = (pitch: number): number => (pitch > 84 ? register(pitch - 12) : pitch < 60 ? register(pitch + 12) : pitch);

/** The whole performance: an introduction, the tune, a solo over the same chords, and the tune again with a final chord */
export function compose(song: Song): Tune {
  const beats = beatsPerBar(song.feel);
  const beat = 60 / song.bpm;
  const swung = song.feel === 'swing' || song.feel === 'blues' || song.feel === 'waltz';
  // Swing: the off-beat comes late (two thirds of the beat)
  const time = (b: number) => (swung && Math.abs((b % 1) - 0.5) < 0.01 ? b + 1 / 6 : b) * beat;
  const notes: Note[] = [];
  const put = (offset: number, part: Part, p: Placed) => notes.push({ part, at: time(offset + p.beat), len: p.len * beat, pitch: p.pitch ? p.pitch : 0, vel: p.vel });
  let offset = 0;
  const play = (bars: Bar[], seed: number, lead: Placed[] | null) => {
    for (const n of backing(song, bars, seed)) put(offset, n.part, n);
    for (const n of lead ?? []) put(offset, 'lead', { ...n, pitch: register(n.pitch + (song.key > 6 ? song.key - 12 : song.key)) });
    offset += bars.length * beats;
  };
  // The melody is written against the chords in the key of C, then moved with them
  const home: Song = { ...song, key: 0 };
  const first = song.form[0];
  play(barsOf(song, first).slice(-4), song.seed, null);
  const slow = song.feel === 'ballad';
  const choruses = slow || song.form.length * barsOf(song, first).length * beats * beat > 55 ? ['head', 'solo'] : ['head', 'solo', 'head'];
  choruses.forEach((kind, c) =>
    [...song.form].forEach((s, i) => {
      const letter = s.charCodeAt(0);
      // The tune repeats note for note; a solo is new every time
      const seed = kind === 'head' ? song.seed * 31 + letter : song.seed * 131 + c * 17 + i;
      play(barsOf(song, s), song.seed * 7 + c * 5 + i, melody(song, barsOf(home, s), seed, kind === 'solo'));
    }),
  );
  const end = parseChord(song.minor ? 'Cm6' : 'C6', song.key);
  for (const step of end.tones) put(offset, 'piano', { beat: 0, len: beats, pitch: closest(end, [step], 62), vel: 0.6 });
  put(offset, 'bass', { beat: 0, len: beats, pitch: closest(end, [0], 38), vel: 0.8 });
  put(offset, 'ride', { beat: 0, len: beats, pitch: 0, vel: 0.5 });
  notes.sort((a, b) => a.at - b.at);
  return { notes, seconds: (offset + beats + 2) * beat };
}
