/**
 * The tunes of the background music: ten for a small group and five for a big band. All are original: only the kind of chord movement common to swing, blues, ballad, bossa nova
 * and waltz is used; no existing tune's melody or chord chart is copied. The melody, bass, chords and drums are made from these
 * descriptions by compose.ts, always the same for the same tune.
 */
export type Feel = 'swing' | 'blues' | 'ballad' | 'bossa' | 'waltz';

export type Horn = 'alto' | 'tenor' | 'trumpet' | 'trombone';

/** What makes a tune a big band number: the saxes' riff and the brass answer, two bars long */
export interface Band {
  /** The saxes' riff: [beat 0..8, length in beats, pitch in the key of C]. Notes are bent to the chord under them */
  riff: readonly (readonly [number, number, number])[];
  /** The brass' short chords answering it: [beat 0..8, length in beats] */
  answer: readonly (readonly [number, number])[];
  /** Driven by the tom-toms, with long drum breaks */
  jungle?: boolean;
}

export interface Song {
  title: string;
  feel: Feel;
  /** Beats per minute */
  bpm: number;
  /** Key note (0 = C ... 11 = B) */
  key: number;
  minor?: boolean;
  seed: number;
  /** Who plays the tune, and who takes the solo */
  horns: readonly [Horn, Horn];
  band?: Band;
  /** Chords of each section, written in C (or C minor) and moved to the key. Bars are separated by |, two chords in a bar by a space */
  sections: Readonly<Record<string, string>>;
  /** Order of the sections for one chorus */
  form: string;
}

export const SONGS: readonly Song[] = [
  {
    title: 'First Bus of the Morning',
    feel: 'swing',
    bpm: 132,
    key: 5,
    seed: 11,
    horns: ['trumpet', 'tenor'],
    form: 'AABA',
    sections: { A: 'Cmaj7 | Am7 | Dm7 | G7 | Em7 A7 | Dm7 G7 | C6 | Dm7 G7', B: 'Gm7 | C7 | Fmaj7 | F6 | Am7 | D7 | Dm7 | G7' },
  },
  {
    title: 'Depot Blues',
    feel: 'blues',
    bpm: 112,
    key: 10,
    seed: 23,
    horns: ['tenor', 'trombone'],
    form: 'AAA',
    sections: { A: 'C7 | F7 | C7 | Gm7 C7 | F7 | F#dim7 | C7 | Em7b5 A7 | Dm7 | G7 | C7 A7 | Dm7 G7' },
  },
  {
    title: 'Last Train, Quiet Town',
    feel: 'ballad',
    bpm: 72,
    key: 3,
    seed: 37,
    horns: ['tenor', 'alto'],
    form: 'AABA',
    sections: { A: 'Cmaj7 A7 | Dm7 G7 | Em7 A7 | Dm7 G7 | Cmaj7 C7 | Fmaj7 Fm6 | Em7 A7 | Dm7 G7', B: 'Fm7 A#7 | D#maj7 | D#m7 G#7 | C#maj7 | Dm7b5 | G7 | Em7 A7 | Dm7 G7' },
  },
  {
    title: 'Harbor Line Bossa',
    feel: 'bossa',
    bpm: 124,
    key: 0,
    seed: 41,
    horns: ['alto', 'trumpet'],
    form: 'AABA',
    sections: { A: 'Cmaj7 | Cmaj7 | D7 | D7 | Dm7 | G7 | Cmaj7 | Dm7 G7', B: 'Fmaj7 | Fmaj7 | Fm7 | A#7 | Em7 | A7 | Dm7 | G7' },
  },
  {
    title: 'Window Seat Waltz',
    feel: 'waltz',
    bpm: 138,
    key: 7,
    seed: 53,
    horns: ['alto', 'tenor'],
    form: 'AABA',
    sections: { A: 'Cmaj7 | Fmaj7 | Em7 | A7 | Dm7 | G7 | C6 | G7', B: 'Am7 | D7 | Gm7 | C7 | Fmaj7 | D7 | Dm7 | G7' },
  },
  {
    title: 'Rush Hour Hop',
    feel: 'swing',
    bpm: 168,
    key: 8,
    seed: 67,
    horns: ['trumpet', 'alto'],
    form: 'AABA',
    sections: { A: 'C6 A7 | Dm7 G7 | Em7 A7 | Dm7 G7 | C7 | F7 Fm6 | Em7 A7 | Dm7 G7', B: 'E7 | E7 | A7 | A7 | D7 | D7 | G7 | G7' },
  },
  {
    title: 'Rain on the Platform',
    feel: 'swing',
    bpm: 104,
    key: 2,
    minor: true,
    seed: 71,
    horns: ['trombone', 'tenor'],
    form: 'AABA',
    sections: { A: 'Cm6 | Dm7b5 G7 | Cm7 | Cm7 | Fm7 | Fm7 | Dm7b5 | G7', B: 'Fm7 | A#7 | D#maj7 | G#maj7 | Dm7b5 | G7 | Cm6 | G7' },
  },
  {
    title: 'Night Shift Blues',
    feel: 'blues',
    bpm: 92,
    key: 7,
    minor: true,
    seed: 83,
    horns: ['tenor', 'trumpet'],
    form: 'AAA',
    sections: { A: 'Cm7 | Fm7 | Cm7 | Cm7 | Fm7 | Fm7 | Cm7 | Cm7 | G#7 | G7 | Cm7 | Dm7b5 G7' },
  },
  {
    title: 'Mountain Route',
    feel: 'bossa',
    bpm: 112,
    key: 9,
    minor: true,
    seed: 97,
    horns: ['alto', 'tenor'],
    form: 'AABA',
    sections: { A: 'Cm7 | Cm7 | Fm7 | Fm7 | Dm7b5 | G7 | Cm7 | Dm7b5 G7', B: 'D#m7 | G#7 | C#maj7 | C#maj7 | Dm7b5 | G7 | Cm7 | G7' },
  },
  {
    title: 'Sunset Terminal',
    feel: 'swing',
    bpm: 120,
    key: 1,
    seed: 101,
    horns: ['trumpet', 'tenor'],
    form: 'AABA',
    sections: { A: 'Fmaj7 | Fm6 | Em7 | A7 | Dm7 | G7 | Cmaj7 A7 | Dm7 G7', B: 'Am7 | D7 | Am7 | D7 | Abm7 | C#7 | Dm7 | G7' },
  },
  {
    title: 'Jungle Express',
    feel: 'swing',
    bpm: 200,
    key: 2,
    minor: true,
    seed: 113,
    horns: ['trumpet', 'tenor'],
    band: {
      jungle: true,
      riff: [
        [0, 0.5, 67],
        [0.5, 0.5, 72],
        [1.5, 1, 75],
        [2.5, 0.5, 74],
        [3, 0.5, 72],
        [3.5, 1.5, 67],
      ],
      answer: [
        [5.5, 0.3],
        [6.5, 0.3],
        [7, 0.8],
      ],
    },
    form: 'AABA',
    sections: { A: 'Cm6 | Cm6 | Cm6 | Cm6 | G#7 | G7 | Cm6 | G7', B: 'Fm7 | Fm7 | Cm6 | Cm6 | D7 | D7 | G7 | G7' },
  },
  {
    title: 'Swing the Timetable',
    feel: 'swing',
    bpm: 176,
    key: 7,
    minor: true,
    seed: 127,
    horns: ['trumpet', 'alto'],
    band: {
      riff: [
        [0.5, 0.5, 75],
        [1, 1, 75],
        [2.5, 0.5, 72],
        [3, 0.5, 74],
        [3.5, 1.5, 72],
      ],
      answer: [
        [5.5, 0.4],
        [6, 0.4],
        [7.5, 1],
      ],
    },
    form: 'AABA',
    sections: { A: 'Cm7 | G#7 | Dm7b5 | G7 | Cm7 | Fm7 | Dm7b5 G7 | Cm6', B: 'Gm7 | C7 | Fmaj7 | F6 | Fm7 | A#7 | D#maj7 | G7' },
  },
  {
    title: 'Grand Central Stomp',
    feel: 'blues',
    bpm: 158,
    key: 8,
    seed: 131,
    horns: ['tenor', 'trumpet'],
    band: {
      riff: [
        [0, 0.5, 67],
        [0.5, 0.5, 69],
        [1, 1, 72],
        [2.5, 0.5, 69],
        [3, 1, 67],
        [4.5, 0.5, 64],
        [5, 0.5, 67],
      ],
      answer: [
        [6.5, 0.4],
        [7.5, 0.9],
      ],
    },
    form: 'AAA',
    sections: { A: 'C6 | F7 | C6 | C7 | F7 | F#dim7 | C6 | A7 | Dm7 | G7 | C6 A7 | Dm7 G7' },
  },
  {
    title: 'Express Line Shout',
    feel: 'swing',
    bpm: 192,
    key: 3,
    seed: 149,
    horns: ['alto', 'trumpet'],
    band: {
      riff: [
        [0, 1, 76],
        [1.5, 0.5, 74],
        [2, 0.5, 72],
        [2.5, 1, 69],
        [4, 0.5, 72],
        [4.5, 1, 74],
      ],
      answer: [
        [1, 0.3],
        [6, 0.3],
        [6.5, 0.3],
        [7.5, 0.8],
      ],
    },
    form: 'AABA',
    sections: { A: 'C6 | A7 | Dm7 | G7 | C6 C7 | F6 Fm6 | Em7 A7 | Dm7 G7', B: 'E7 | E7 | A7 | A7 | D7 | D7 | G7 | G7' },
  },
  {
    title: 'Midnight Limited',
    feel: 'swing',
    bpm: 112,
    key: 10,
    seed: 157,
    horns: ['trombone', 'tenor'],
    band: {
      riff: [
        [0, 1.5, 76],
        [1.5, 0.5, 74],
        [2, 1, 72],
        [3, 0.5, 69],
        [3.5, 2, 71],
      ],
      answer: [
        [6, 0.4],
        [7, 0.4],
      ],
    },
    form: 'AABA',
    sections: { A: 'Cmaj7 | Am7 | Dm7 | G7 | Em7 A7 | Dm7 G7 | C6 A7 | Dm7 G7', B: 'Fmaj7 | A#7 | Cmaj7 | A7 | Am7 | D7 | Dm7 | G7' },
  },
];
