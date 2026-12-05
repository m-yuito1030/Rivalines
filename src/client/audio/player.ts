/** Plays the tunes one after another. The choices (playing or not, loudness, which tunes, their order) are saved in the browser */
import { loadBank, type Bank } from './bank';
import { compose, type Tune } from './compose';
import { SONGS } from './songs';
import { createStage, playNote, type Stage } from './synth';

const SAVED = 'rivalines-music';
/** Notes are handed to the sound system this far ahead (a background tab may run its timers only once a second) */
const AHEAD = 1.5;
/** How long the sound system may take to start moving again before it is given up on (milliseconds) */
const WAKE = 600;

/** Which tunes are played in turn */
export type TuneList = 'all' | 'band' | 'combo';
interface Settings {
  on: boolean;
  /** 0..100 */
  volume: number;
  list: TuneList;
  shuffle: boolean;
}
export interface MusicState extends Settings {
  title: string;
  /** The tune's place in SONGS */
  index: number;
}

/** The tunes of a list, as places in SONGS */
export const tunesOf = (list: TuneList): number[] => SONGS.flatMap((s, i) => (list === 'all' || (list === 'band') === !!s.band ? [i] : []));

function load(): Settings {
  const usual: Settings = { on: true, volume: 35, list: 'all', shuffle: true };
  try {
    const s = JSON.parse(localStorage.getItem(SAVED) ?? '{}') as Partial<Record<keyof Settings, unknown>>;
    return {
      on: s.on !== false,
      volume: typeof s.volume === 'number' ? Math.min(100, Math.max(0, s.volume)) : usual.volume,
      list: s.list === 'band' || s.list === 'combo' ? s.list : usual.list,
      shuffle: s.shuffle !== false,
    };
  } catch {
    return usual;
  }
}

export class MusicPlayer {
  private settings = load();
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  /** The output of the tune now playing; dropping it silences notes already handed over */
  private bus: GainNode | null = null;
  private stage: Stage | null = null;
  /** The instrument recordings; nothing is played until they have arrived */
  private bank: Bank | null = null;
  private index = tunesOf(this.settings.list)[Math.floor(Math.random() * tunesOf(this.settings.list).length)];
  /** Tunes already played, for going back */
  private past: number[] = [];
  private tune: Tune | null = null;
  private next = 0;
  private start = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private check: ReturnType<typeof setTimeout> | undefined;
  /** The sound system did not come back (phones may do this after another app has been used), so the next touch replaces it */
  private stuck = false;
  private loading: Promise<Bank> | null = null;
  onChange: () => void = () => {};

  get state(): MusicState {
    return { ...this.settings, title: SONGS[this.index].title, index: this.index };
  }

  /** How far into the tune now playing, in seconds */
  get elapsed(): number {
    return this.ctx && this.tune ? Math.max(0, Math.min(this.tune.seconds, this.ctx.currentTime - this.start)) : 0;
  }

  /** Browsers allow sound only after the player has touched the page, so this is called from a click, tap or key press */
  unlock(): void {
    if (!this.settings.on) return;
    if (!this.ctx || this.stuck || this.ctx.state === 'closed') this.open();
    if (!this.timer) this.timer = setInterval(() => this.pump(), 200);
    this.wake();
  }

  /** Creates the sound system, or replaces one that stopped working; the tune goes on from where it was */
  private open(): void {
    const old = this.ctx;
    const position = old && this.tune ? Math.max(0, old.currentTime - this.start) : 0;
    if (old && old.state !== 'closed') void old.close().catch(() => {});
    this.stuck = false;
    this.bus = null;
    const ctx = (this.ctx = new AudioContext());
    this.master = ctx.createGain();
    this.master.connect(ctx.destination);
    this.applyVolume();
    if (this.bank) this.begin(position);
    else {
      this.tune = null;
      this.loading ??= loadBank(ctx);
      void this.loading.then((bank) => {
        if (this.bank) return;
        this.bank = bank;
        this.begin();
      });
    }
  }

  /** Asks the sound system to run, and notes it if its clock does not move */
  private wake(): void {
    const ctx = this.ctx;
    if (!ctx || document.hidden) return;
    const before = ctx.currentTime;
    void ctx.resume().catch(() => {});
    if (this.check) return;
    this.check = setTimeout(() => {
      this.check = undefined;
      if (ctx === this.ctx && this.settings.on && !document.hidden) this.stuck = ctx.state !== 'running' || ctx.currentTime === before;
    }, WAKE);
  }

  setOn(on: boolean): void {
    this.settings.on = on;
    this.save();
    if (on) this.unlock();
    else {
      clearInterval(this.timer);
      this.timer = undefined;
      void this.ctx?.suspend();
    }
  }

  setVolume(volume: number): void {
    this.settings.volume = Math.min(100, Math.max(0, volume));
    this.applyVolume();
    this.save();
  }

  /** Starts a tune chosen by the player */
  play(index: number): void {
    if (index !== this.index) this.past = [...this.past.slice(-50), this.index];
    this.change(index);
  }

  /** On to the next tune of the list: the following one, or any other one when shuffled */
  skip(): void {
    const tunes = tunesOf(this.settings.list);
    if (!this.settings.shuffle) return this.play(tunes.find((i) => i > this.index) ?? tunes[0]);
    const recent = new Set([this.index, ...this.past.slice(-Math.floor(tunes.length / 2))]);
    const fresh = tunes.filter((i) => !recent.has(i));
    const from = fresh.length ? fresh : tunes;
    this.play(from[Math.floor(Math.random() * from.length)]);
  }

  /** Back to the tune played before */
  back(): void {
    const tunes = tunesOf(this.settings.list);
    this.change(this.past.pop() ?? [...tunes].reverse().find((i) => i < this.index) ?? tunes[tunes.length - 1]);
  }

  setList(list: TuneList): void {
    this.settings.list = list;
    const tunes = tunesOf(list);
    if (!tunes.includes(this.index)) {
      if (this.settings.on) return this.skip();
      // Paused: the tune is made ready but stays silent
      this.index = tunes[0];
      this.tune = null;
      if (this.bank && this.ctx) this.begin();
    }
    this.save();
  }

  setShuffle(shuffle: boolean): void {
    this.settings.shuffle = shuffle;
    this.save();
  }

  private change(index: number): void {
    this.index = index;
    this.tune = null;
    this.settings.on = true;
    if (this.bank && this.ctx) this.begin();
    this.unlock();
    this.save();
  }

  /** Silent while the page is not being looked at */
  setHidden(hidden: boolean): void {
    if (hidden) void this.ctx?.suspend();
    else if (this.settings.on) this.wake();
  }

  private applyVolume(): void {
    // Squared, so the lower half of the slider has finer steps
    if (this.master) this.master.gain.value = (this.settings.volume / 100) ** 2 * 1.6;
  }

  /** Starts the current tune, `position` seconds into it */
  private begin(position = 0): void {
    const ctx = this.ctx!;
    this.bus?.disconnect();
    this.bus = ctx.createGain();
    this.bus.connect(this.master!);
    this.stage = createStage(ctx, this.bus);
    this.tune = compose(SONGS[this.index]);
    this.next = this.tune.notes.findIndex((n) => n.at >= position);
    if (this.next < 0) this.next = this.tune.notes.length;
    this.start = ctx.currentTime + 0.3 - position;
  }

  private pump(): void {
    const ctx = this.ctx!;
    const tune = this.tune;
    if (!tune) return; // the recordings are still on their way
    const now = ctx.currentTime - this.start;
    for (; this.next < tune.notes.length && tune.notes[this.next].at < now + AHEAD; this.next++) {
      const n = tune.notes[this.next];
      if (n.at >= now - 0.05) playNote(ctx, this.bank!, this.stage!, n, this.start + n.at); // notes whose moment has passed are skipped, not played all at once
    }
    if (now > tune.seconds) this.skip();
  }

  private save(): void {
    try {
      localStorage.setItem(SAVED, JSON.stringify(this.settings));
    } catch {
      /* it still works on this page */
    }
    this.onChange();
  }
}
