import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MusicPlayer, tunesOf } from './player';
import { SONGS } from './songs';

vi.mock('./bank', () => ({ loadBank: () => Promise.resolve({}) }));
vi.mock('./synth', () => ({ createStage: () => ({}), playNote: () => {} }));

/** A sound system whose clock moves only while it runs; `broken` is one that no longer comes back */
class Sound {
  static made: Sound[] = [];
  state = 'suspended';
  currentTime = 0;
  broken = false;
  destination = {};
  constructor() {
    Sound.made.push(this);
  }
  createGain() {
    return { gain: { value: 0 }, connect: () => {}, disconnect: () => {} };
  }
  resume() {
    if (!this.broken) {
      this.state = 'running';
      this.currentTime += 1;
    }
    return Promise.resolve();
  }
  suspend() {
    this.state = 'suspended';
    return Promise.resolve();
  }
  close() {
    this.state = 'closed';
    return Promise.resolve();
  }
}

describe('音楽の再開', () => {
  const page = { hidden: false };
  beforeEach(() => {
    vi.useFakeTimers();
    Sound.made = [];
    page.hidden = false;
    vi.stubGlobal('AudioContext', Sound);
    vi.stubGlobal('document', page);
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {} });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const away = (player: MusicPlayer, hidden: boolean) => {
    page.hidden = hidden;
    player.setHidden(hidden);
  };

  it('別の画面から戻ると、同じ音の出口のまま続きを鳴らす', async () => {
    const player = new MusicPlayer();
    player.unlock();
    await vi.advanceTimersByTimeAsync(1000);
    away(player, true);
    expect(Sound.made[0].state).toBe('suspended');
    away(player, false);
    await vi.advanceTimersByTimeAsync(1000);
    player.unlock();
    expect(Sound.made.length).toBe(1);
    expect(Sound.made[0].state).toBe('running');
  });

  it('戻っても動き出さないときは、次に触れたときに作り直す', async () => {
    const player = new MusicPlayer();
    player.unlock();
    await vi.advanceTimersByTimeAsync(1000);
    away(player, true);
    Sound.made[0].broken = true;
    away(player, false);
    await vi.advanceTimersByTimeAsync(1000);
    player.unlock();
    expect(Sound.made.length).toBe(2);
    expect(Sound.made[0].state).toBe('closed');
    expect(Sound.made[1].state).toBe('running');
  });

  it('ビッグバンドだけを選ぶと、次の曲も前の曲もビッグバンドになる', () => {
    const player = new MusicPlayer();
    player.setList('band');
    for (let i = 0; i < 30; i++) {
      player.skip();
      expect(SONGS[player.state.index].band).toBeDefined();
    }
    const now = player.state.index;
    player.skip();
    player.back();
    expect(player.state.index).toBe(now);
  });

  it('順番どおりでは一覧の次の曲へ進み、最後の次は最初に戻る。止めている間に曲を選ぶと鳴りはじめる', () => {
    const player = new MusicPlayer();
    player.setShuffle(false);
    player.setOn(false);
    const tunes = tunesOf('all');
    player.play(tunes[tunes.length - 1]);
    expect(player.state.on).toBe(true);
    player.skip();
    expect(player.state.index).toBe(tunes[0]);
  });
});
