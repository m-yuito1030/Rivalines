/** Turns a tune's description (songs.ts) into notes: melody, walking bass, chords and drums. No sound is made here */
import type { Feel, Horn, Song } from './songs';

export type Part = 'lead' | 'section' | 'piano' | 'bass' | 'ride' | 'hat' | 'kick' | 'rim' | 'snare' | 'crash' | 'tom';
export type Instrument = Horn | 'bari' | 'piano' | 'bass' | 'tom';

/** The notes each instrument is asked to play (MIDI numbers); the recordings in samples/ cover these */
export const RANGES: Readonly<Record<Instrument, readonly [low: number, high: number]>> = {
  alto: [54, 87],
  tenor: [46, 78],
  bari: [37, 66],
  trumpet: [55, 87],
  trombone: [43, 72],
  piano: [46, 79],
  bass: [31, 58],
  tom: [41, 53],
};
/** Where each horn is comfortable when it plays the tune alone */
const SOLO_RANGE: Readonly<Record<Horn, readonly [number, number]>> = { alto: [60, 82], tenor: [52, 74], trumpet: [60, 82], trombone: [48, 69] };
export interface Note {
  /** Start and length in seconds */
  at: number;
  len: number;
  part: Part;
  /** MIDI note number (unused for drums other than the tom-toms) */
  pitch: number;
  /** Who plays it (drums other than the tom-toms have none) */
  inst?: Instrument;
  /** How a horn shades the note: slides up into it, or drops away at its end */
  shade?: 'scoop' | 'fall';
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
const NAMES: Readonly<Record<string, number>> = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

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
      .map((c) => parseChord(c, song.theme ? 0 : song.key)),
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
  inst?: Instrument;
  shade?: Note['shade'];
}
type Hit = Placed & { part: Part };

const LETTERS: Readonly<Record<string, number>> = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

/** A fixed melody (Song.theme) as notes, in beats from the start of the section. Throws when a note is unreadable or a bar does not add up, so a typo is found by the tests */
export function parseTheme(text: string, beats: number): Placed[] {
  const out: Placed[] = [];
  text.split('|').forEach((bar, i) => {
    let at = 0;
    for (const token of bar.trim().split(/\s+/)) {
      const m = /^(?:r|([a-g])([#b]?)(\d))(?::(\d*\.?\d+))?$/.exec(token);
      if (!m) throw new Error(`unreadable note "${token}" in bar ${i + 1}`);
      const len = m[4] ? Number(m[4]) : 1;
      if (m[1])
        out.push({
          beat: i * beats + at,
          len: len * 0.95,
          pitch: 12 * (Number(m[3]) + 1) + LETTERS[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0),
          vel: at % 2 === 0 ? 0.9 : 0.75,
        });
      at += len;
    }
    if (Math.abs(at - beats) > 1e-6) throw new Error(`bar ${i + 1} has ${at} beats, not ${beats}: ${bar.trim()}`);
  });
  return out;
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

function backing(song: Song, bars: Bar[], seed: number): Hit[] {
  const rnd = random(seed);
  const beats = beatsPerBar(song.feel);
  const out: Hit[] = [];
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

/** The same note, moved by octaves into the range */
export const fit = (pitch: number, [low, high]: readonly [number, number]): number =>
  pitch > high ? fit(pitch - 12, [low, high]) : pitch < low ? fit(pitch + 12, [low, high]) : pitch;

/** The next `count` chord notes (or the ninth) under `top`: how a section of horns shares out a chord */
function under(chord: Chord, top: number, count: number): number[] {
  const steps = [...chord.tones, chord.scale[1]];
  const out: number[] = [];
  for (let p = top - 2; out.length < count && p > top - 30; p--) if (steps.includes((p - chord.root + 120) % 12) && (out.length === 0 || out[out.length - 1] - p > 1)) out.push(p);
  return out;
}

/** A horn playing the tune alone: moved into its comfortable range as a whole phrase, sliding into some of the long notes */
function solo(inst: Horn, line: Placed[], shift: number, seed: number, fixedMove?: number): Hit[] {
  const rnd = random(seed);
  const [low, high] = SOLO_RANGE[inst];
  const mean = line.reduce((a, n) => a + n.pitch + shift, 0) / (line.length || 1);
  const move = fixedMove ?? 12 * Math.round(((low + high) / 2 - mean) / 12);
  return line.map((n) => ({
    ...n,
    part: 'lead',
    inst,
    pitch: fit(n.pitch + shift + move, [low, high]),
    vel: n.vel * (0.92 + rnd() * 0.16),
    shade: n.len >= 1 && rnd() < 0.45 ? 'scoop' : undefined,
  }));
}

/** The big band: the saxes' riff, the brass answering, chords held behind, all following the chords of the bars */
function band(song: Song, bars: Bar[], home: Bar[], shift: number) {
  const beats = beatsPerBar(song.feel);
  const { riff, answer, brassLead } = song.band!;
  const chordOf = (list: Bar[], beat: number) => chordAt(list[Math.floor(beat / beats)], beat % beats, beats);
  const length = bars.length * beats;
  const saxes = (shout: boolean): Hit[] => {
    const out: Hit[] = [];
    for (let at = 0; at < length; at += beats * 2)
      for (const [b, len, written] of riff) {
        if (at + b >= length) continue;
        const key = chordOf(home, at + b);
        const kept = key.scale.includes((written - key.root + 120) % 12) ? written : closest(key, key.tones, written);
        const chord = chordOf(bars, at + b);
        const top = fit(kept + shift, [65, 78]);
        const voices = [top, ...under(chord, top, 3), top - 12];
        const insts = brassLead ? (['trumpet', 'trumpet', 'trombone', 'trombone', 'bari'] as const) : (['alto', 'alto', 'tenor', 'tenor', 'bari'] as const);
        const shade = len >= 1 ? ('scoop' as const) : undefined;
        voices.forEach((p, v) =>
          out.push({ part: 'section', inst: insts[v], beat: at + b, len: len * 0.9, pitch: fit(p, RANGES[insts[v]]), vel: (v ? 0.5 : 0.75) * (shout ? 1.15 : 1), shade }),
        );
        if (shout) out.push({ part: 'section', inst: brassLead ? 'alto' : 'trumpet', beat: at + b, len: len * 0.85, pitch: fit(top, [67, 82]), vel: 0.8, shade });
      }
    return out;
  };
  const brass = (loud: number): Hit[] => {
    const out: Hit[] = [];
    for (let at = 0; at < length; at += beats * 2)
      answer.forEach(([b, len], i) => {
        if (at + b >= length) return;
        const chord = chordOf(bars, at + b);
        const high = closest(chord, chord.tones, 76);
        const low = closest(chord, [chord.tones[1], chord.tones[3]], 62);
        const shade = i === answer.length - 1 && len >= 0.8 && (at / (beats * 2)) % 2 === 1 ? ('fall' as const) : undefined;
        const [first, second]: readonly [Instrument, Instrument] = brassLead ? ['alto', 'tenor'] : ['trumpet', 'trombone'];
        for (const [inst, p] of [
          [first, high],
          [first, under(chord, high, 1)[0]],
          [second, low],
          [second, under(chord, low, 1)[0]],
        ] as const)
          out.push({ part: 'section', inst, beat: at + b, len, pitch: fit(p, RANGES[inst]), vel: 0.75 * loud, shade });
        out.push({ part: 'snare', beat: at + b, len: 0.2, pitch: 0, vel: 0.5 * loud });
      });
    return out;
  };
  /** Soft chords held under a soloist */
  const pads = (): Hit[] =>
    bars.flatMap((bar, i) => {
      const chord = chordAt(bar, 0, beats);
      return (['alto', 'tenor', 'trombone'] as const).map((inst, v): Hit => ({
        part: 'section',
        inst,
        beat: i * beats,
        len: beats * 0.95,
        pitch: fit(closest(chord, [chord.tones[[3, 1, 2][v]]], [67, 62, 55][v]), RANGES[inst]),
        vel: 0.28,
      }));
    });
  /** The tune of a fixed-melody piece played in close harmony: the top voice has the melody, the others sit under it on notes of the chord */
  const soli = (line: Placed[], move: number, lead: 'saxes' | 'brass', loud: number): Hit[] =>
    line.flatMap((n) => {
      const chord = chordOf(bars, n.beat);
      const top = fit(n.pitch + move, [62, 84]);
      const insts = lead === 'brass' ? (['trumpet', 'trumpet', 'trombone', 'trombone', 'bari'] as const) : (['alto', 'alto', 'tenor', 'tenor', 'bari'] as const);
      const shade = n.len >= 1.5 ? ('scoop' as const) : undefined;
      return [top, ...under(chord, top, 3), top - 12].map((p, v): Hit => ({
        part: 'section',
        inst: insts[v],
        beat: n.beat,
        len: n.len,
        pitch: fit(p, RANGES[insts[v]]),
        vel: (v ? 0.5 : 0.8) * n.vel * loud,
        shade: v ? undefined : shade,
      }));
    });
  return { saxes, brass, pads, soli };
}

/** A pattern on the tom-toms: eighth notes with the weight moving between the floor tom and the higher ones */
function toms(bars: number, beats: number, seed: number, loud: number): Hit[] {
  const rnd = random(seed);
  const out: Hit[] = [];
  const shapes = [
    [43, 43, 48, 43, 43, 43, 51, 48],
    [43, 48, 43, 43, 51, 43, 48, 43],
    [51, 43, 43, 48, 43, 51, 43, 43],
  ];
  for (let i = 0; i < bars; i++) {
    const shape = shapes[Math.floor(rnd() * shapes.length)];
    shape.slice(0, beats * 2).forEach((pitch, e) => {
      out.push({ part: 'tom', inst: 'tom', beat: i * beats + e / 2, len: 0.4, pitch, vel: (pitch > 43 ? 0.95 : e % 2 ? 0.4 : 0.65) * loud });
    });
    out.push({ part: 'kick', beat: i * beats, len: 0.2, pitch: 0, vel: 0.6 * loud }, { part: 'kick', beat: i * beats + 2, len: 0.2, pitch: 0, vel: 0.5 * loud });
    for (const b of [1, 3]) out.push({ part: 'hat', beat: i * beats + b, len: 0.1, pitch: 0, vel: 0.5 * loud });
  }
  return out;
}

/** A drum break: the tom-toms alone, growing, with a fill on the snare at the end */
function drumBreak(bars: number, beats: number, seed: number): Hit[] {
  const out = toms(bars, beats, seed, 0.9).map((n) => ({ ...n, vel: n.vel * (0.75 + (0.35 * n.beat) / (bars * beats)) }));
  const last = (bars - 1) * beats;
  for (let b = 2; b < beats; b += 0.5) out.push({ part: 'snare', beat: last + b, len: 0.2, pitch: 0, vel: 0.35 + b * 0.15 });
  return out;
}

/** The whole performance: an introduction, the tune, a solo over the same chords, and the tune again with a final chord */
export function compose(song: Song): Tune {
  const beats = beatsPerBar(song.feel);
  const beat = 60 / song.bpm;
  const swung = song.feel === 'swing' || song.feel === 'blues' || song.feel === 'waltz';
  // Swing: the off-beat comes late (two thirds of the beat)
  const time = (b: number) => (swung && Math.abs((b % 1) - 0.5) < 0.01 ? b + 1 / 6 : b) * beat;
  const notes: Note[] = [];
  let offset = 0;
  const put = (hits: Hit[]) => {
    for (const { beat: b, len, pitch, ...rest } of hits) notes.push({ ...rest, at: time(offset + b), len: len * beat, pitch });
  };
  /** The rhythm section: the pianist and the bass player are on every tune */
  const rhythm = (bars: Bar[], seed: number): Hit[] =>
    backing(song, bars, seed).map((n) => (n.part === 'piano' || n.part === 'bass' ? { ...n, inst: n.part, pitch: fit(n.pitch, RANGES[n.part]) } : n));
  // The melody is written against the chords in the key of C, then moved with them
  const themed = !!song.theme;
  const home: Song = themed ? song : { ...song, key: 0 };
  const shift = themed ? 0 : song.key > 6 ? song.key - 12 : song.key;
  const first = song.form[0];
  const sections = [...song.form];
  /** The seed of a section's melody: the tune repeats note for note; a solo is new every time */
  const seedOf = (kind: string, s: string, c: number, i: number) => (kind === 'solo' ? song.seed * 131 + c * 17 + i : song.seed * 31 + s.charCodeAt(0));
  const length = (s: string) => barsOf(song, s).length * beats;
  // A fixed melody: read every section once, and move the whole tune by one number of octaves so that its shape is kept from section to section
  const lines: Record<string, Placed[]> = {};
  for (const s of new Set(sections)) {
    if (!themed) break;
    if (!song.theme![s]) throw new Error(`${song.title}: no melody for section ${s}`);
    lines[s] = parseTheme(song.theme![s], beats);
    if (song.theme![s].split('|').length !== barsOf(song, s).length) throw new Error(`${song.title}: section ${s} has a different number of bars in the melody and in the chords`);
  }
  const everyNote = Object.values(lines).flat();
  const mean = everyNote.reduce((a, n) => a + n.pitch, 0) / (everyNote.length || 1);
  const moveFor = (centre: number) => 12 * Math.round((centre - mean) / 12);

  if (!song.band) {
    put(rhythm(barsOf(song, first).slice(-4), song.seed));
    offset += 4 * beats;
    const slow = song.feel === 'ballad';
    const choruses = slow || song.form.length * length(first) * beat > 55 ? ['head', 'solo'] : ['head', 'solo', 'head'];
    choruses.forEach((kind, c) =>
      sections.forEach((s, i) => {
        const inst = song.horns[kind === 'solo' ? 1 : 0];
        put(rhythm(barsOf(song, s), song.seed * 7 + c * 5 + i));
        const fixed = themed && kind === 'head';
        const [low, high] = SOLO_RANGE[inst];
        put(
          solo(inst, fixed ? lines[s] : melody(song, barsOf(home, s), seedOf(kind, s, c, i), kind === 'solo'), shift, song.seed + i, fixed ? moveFor((low + high) / 2) : undefined),
        );
        offset += length(s);
      }),
    );
  } else {
    const jungle = !!song.band.jungle;
    const intro = jungle ? 8 : 4;
    if (jungle) put(drumBreak(intro, beats, song.seed));
    else {
      const bars = barsOf(song, first).slice(-intro);
      put(rhythm(bars, song.seed));
      put(band(song, bars, barsOf(home, first).slice(-intro), shift).brass(0.85));
    }
    offset += intro * beats;
    const slow = song.bpm < 130;
    // The last time round, a slow number plays only its second half
    const choruses: [string, string[]][] = [
      ['head', sections],
      ['solo', sections],
      ['shout', slow ? sections.slice(sections.length / 2) : sections],
    ];
    choruses.forEach(([kind, list], c) => {
      if (kind === 'shout' && jungle) {
        put(drumBreak(8, beats, song.seed * 3));
        offset += 8 * beats;
      }
      list.forEach((s, i) => {
        const bars = barsOf(song, s);
        const b = band(song, bars, barsOf(home, s), shift);
        const bridge = s !== first;
        const onToms = jungle && !bridge && kind !== 'solo';
        put(rhythm(bars, song.seed * 7 + c * 5 + i).filter((n) => !onToms || n.part === 'piano' || n.part === 'bass'));
        if (onToms) put(toms(bars.length, beats, song.seed + i, kind === 'shout' ? 0.85 : 0.65));
        if (themed && kind !== 'solo') {
          // The tune itself: the saxes in close harmony, and the brass taking it over (with the saxes under) the last time
          const move = moveFor(73);
          if (kind === 'head') {
            put(b.soli(lines[s], move, 'saxes', 1));
            put(b.brass(0.45));
          } else {
            put(b.soli(lines[s], move, 'brass', 1.1));
            put(b.soli(lines[s], move, 'saxes', 0.55));
            put(b.brass(1.1));
            put([{ part: 'crash', beat: 0, len: 2, pitch: 0, vel: i ? 0.5 : 0.8 }]);
          }
        } else if (kind === 'solo' || (kind === 'head' && bridge)) {
          const inst = song.horns[kind === 'solo' ? 1 : 0];
          put(solo(inst, melody(song, barsOf(home, s), seedOf(kind, s, c, i), kind === 'solo'), shift, song.seed + i));
          put(kind === 'head' || bridge ? b.pads() : b.brass(0.6));
        } else {
          put(b.saxes(kind === 'shout'));
          put(b.brass(kind === 'shout' ? 1.15 : 0.9));
          if (kind === 'shout') put([{ part: 'crash', beat: 0, len: 2, pitch: 0, vel: i ? 0.5 : 0.8 }]);
        }
        offset += length(s);
      });
    });
  }

  const end = themed ? parseChord(song.end ?? 'C6', 0) : parseChord(song.minor ? 'Cm6' : 'C6', song.key);
  const last: Hit[] = end.tones.map((step) => ({ part: 'piano', inst: 'piano', beat: 0, len: beats, pitch: closest(end, [step], 62), vel: 0.6 }));
  last.push({ part: 'bass', inst: 'bass', beat: 0, len: beats, pitch: fit(closest(end, [0], 38), RANGES.bass), vel: 0.8 });
  // The horns that are on this tune hold the final chord
  const horns: readonly (readonly [Instrument, number, number])[] = song.band
    ? [
        ['trumpet', 0, 76],
        ['trumpet', 1, 72],
        ['alto', 2, 70],
        ['tenor', 3, 64],
        ['trombone', 1, 58],
        ['bari', 0, 50],
      ]
    : [[song.horns[0], 2, SOLO_RANGE[song.horns[0]][0] + 12]];
  for (const [inst, tone, near] of horns) last.push({ part: 'section', inst, beat: 0, len: beats, pitch: fit(closest(end, [end.tones[tone]], near), RANGES[inst]), vel: 0.65 });
  last.push({ part: song.band ? 'crash' : 'ride', beat: 0, len: beats, pitch: 0, vel: song.band ? 0.8 : 0.5 });
  put(last);
  notes.sort((a, b) => a.at - b.at);
  return { notes, seconds: (offset + beats + 2) * beat };
}
