/** Plays the tunes one after another. The choice (on or off, loudness) is saved in the browser */
import { loadBank, type Bank } from './bank';
import { compose, type Tune } from './compose';
import { SONGS } from './songs';
import { createStage, playNote, type Stage } from './synth';

const SAVED = 'rivalines-music';
/** Notes are handed to the sound system this far ahead (a background tab may run its timers only once a second) */
const AHEAD = 1.5;
/** How long the sound system may take to start moving again before it is given up on (milliseconds) */
const WAKE = 600;

export interface MusicState {
  on: boolean;
  /** 0..100 */
  volume: number;
  title: string;
}

function load(): { on: boolean; volume: number } {
  try {
    const s = JSON.parse(localStorage.getItem(SAVED) ?? '{}') as { on?: unknown; volume?: unknown };
    return { on: s.on !== false, volume: typeof s.volume === 'number' ? Math.min(100, Math.max(0, s.volume)) : 35 };
  } catch {
    return { on: true, volume: 35 };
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
  private index = Math.floor(Math.random() * SONGS.length);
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
    return { ...this.settings, title: SONGS[this.index].title };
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

  skip(): void {
    this.index = (this.index + 1) % SONGS.length;
    if (this.bank) this.begin();
    this.onChange();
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
