/**
 * The ten tunes of the background music. All are original: only the kind of chord movement common to swing, blues, ballad, bossa nova
 * and waltz is used; no existing tune's melody or chord chart is copied. The melody, bass, chords and drums are made from these
 * descriptions by compose.ts, always the same for the same tune.
 */
export type Feel = 'swing' | 'blues' | 'ballad' | 'bossa' | 'waltz';

export interface Song {
  title: string;
  feel: Feel;
  /** Beats per minute */
  bpm: number;
  /** Key note (0 = C ... 11 = B) */
  key: number;
  minor?: boolean;
  seed: number;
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
    form: 'AABA',
    sections: { A: 'Cmaj7 | Am7 | Dm7 | G7 | Em7 A7 | Dm7 G7 | C6 | Dm7 G7', B: 'Gm7 | C7 | Fmaj7 | F6 | Am7 | D7 | Dm7 | G7' },
  },
  {
    title: 'Depot Blues',
    feel: 'blues',
    bpm: 112,
    key: 10,
    seed: 23,
    form: 'AAA',
    sections: { A: 'C7 | F7 | C7 | Gm7 C7 | F7 | F#dim7 | C7 | Em7b5 A7 | Dm7 | G7 | C7 A7 | Dm7 G7' },
  },
  {
    title: 'Last Train, Quiet Town',
    feel: 'ballad',
    bpm: 72,
    key: 3,
    seed: 37,
    form: 'AABA',
    sections: { A: 'Cmaj7 A7 | Dm7 G7 | Em7 A7 | Dm7 G7 | Cmaj7 C7 | Fmaj7 Fm6 | Em7 A7 | Dm7 G7', B: 'Fm7 A#7 | D#maj7 | D#m7 G#7 | C#maj7 | Dm7b5 | G7 | Em7 A7 | Dm7 G7' },
  },
  {
    title: 'Harbor Line Bossa',
    feel: 'bossa',
    bpm: 124,
    key: 0,
    seed: 41,
    form: 'AABA',
    sections: { A: 'Cmaj7 | Cmaj7 | D7 | D7 | Dm7 | G7 | Cmaj7 | Dm7 G7', B: 'Fmaj7 | Fmaj7 | Fm7 | A#7 | Em7 | A7 | Dm7 | G7' },
  },
  {
    title: 'Window Seat Waltz',
    feel: 'waltz',
    bpm: 138,
    key: 7,
    seed: 53,
    form: 'AABA',
    sections: { A: 'Cmaj7 | Fmaj7 | Em7 | A7 | Dm7 | G7 | C6 | G7', B: 'Am7 | D7 | Gm7 | C7 | Fmaj7 | D7 | Dm7 | G7' },
  },
  {
    title: 'Rush Hour Hop',
    feel: 'swing',
    bpm: 168,
    key: 8,
    seed: 67,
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
    form: 'AABA',
    sections: { A: 'Cm7 | Cm7 | Fm7 | Fm7 | Dm7b5 | G7 | Cm7 | Dm7b5 G7', B: 'D#m7 | G#7 | C#maj7 | C#maj7 | Dm7b5 | G7 | Cm7 | G7' },
  },
  {
    title: 'Sunset Terminal',
    feel: 'swing',
    bpm: 120,
    key: 1,
    seed: 101,
    form: 'AABA',
    sections: { A: 'Fmaj7 | Fm6 | Em7 | A7 | Dm7 | G7 | Cmaj7 A7 | Dm7 G7', B: 'Am7 | D7 | Am7 | D7 | Abm7 | C#7 | Dm7 | G7' },
  },
];
