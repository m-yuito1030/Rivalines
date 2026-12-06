/** The music window: what is playing, the buttons, the loudness and the list of tunes. It floats over the game, which goes on underneath */
import './music.css';
import { $, esc } from '../app/dom';
import { onLangChange, tr } from '../i18n';
import { compose } from './compose';
import { MusicPlayer, tunesOf, type TuneList } from './player';
import { SONGS, type Song } from './songs';

const KEYS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;
const lengths: number[] = [];
const lengthOf = (i: number) => (lengths[i] ??= compose(SONGS[i]).seconds);
function style(song: Song): string {
  if (song.band) return tr('ビッグバンド');
  return { swing: tr('スウィング'), blues: tr('ブルース'), ballad: tr('バラード'), bossa: tr('ボサノバ'), waltz: tr('ワルツ') }[song.feel];
}

export function initMusic(): void {
  const player = new MusicPlayer();
  const win = $('music');
  const button = $<HTMLButtonElement>('musicBtn');
  win.innerHTML = `
    <div class="mu-head"><b></b><button type="button" data-mu="close">✕</button></div>
    <div class="mu-now"><span class="mu-title"></span><span class="mu-time"></span></div>
    <div class="mu-bar"><i></i></div>
    <div class="mu-keys"><button type="button" data-mu="back"></button><button type="button" data-mu="toggle"></button><button type="button" data-mu="skip"></button><button type="button" data-mu="shuffle"></button></div>
    <label class="mu-volume"><span></span><input type="range" min="0" max="100" step="5"></label>
    <div class="mu-tabs"><button type="button" data-list="all"></button><button type="button" data-list="band"></button><button type="button" data-list="combo"></button></div>
    <ol class="mu-list"></ol>`;
  const q = <T extends HTMLElement = HTMLElement>(sel: string) => win.querySelector<T>(sel)!;
  const volume = q<HTMLInputElement>('.mu-volume input');
  const list = q('.mu-list');
  const key = (name: string) => q<HTMLButtonElement>(`[data-mu="${name}"]`);

  const clockNow = () => {
    const { index } = player.state;
    q('.mu-time').textContent = `${clock(player.elapsed)} / ${clock(lengthOf(index))}`;
    q('.mu-bar i').style.width = `${Math.min(100, (player.elapsed / lengthOf(index)) * 100)}%`;
  };
  let listed = '';
  const show = () => {
    const s = player.state;
    button.classList.toggle('on', !win.hidden);
    if (win.hidden) return;
    q('.mu-title').textContent = SONGS[s.index].title;
    key('back').textContent = tr('⏮ 前の曲');
    key('toggle').textContent = s.on ? tr('⏸ 一時停止') : tr('▶ 再生');
    key('skip').textContent = tr('⏭ 次の曲');
    key('shuffle').textContent = tr('🔀 シャッフル');
    key('shuffle').classList.toggle('on', s.shuffle);
    key('shuffle').setAttribute('aria-pressed', String(s.shuffle));
    volume.value = String(s.volume);
    const names: Record<TuneList, string> = { all: tr('すべての曲'), band: tr('ビッグバンド'), combo: tr('少人数の編成') };
    for (const tab of win.querySelectorAll<HTMLElement>('[data-list]')) {
      const kind = tab.dataset.list as TuneList;
      tab.textContent = `${names[kind]} (${tunesOf(kind).length})`;
      tab.classList.toggle('on', kind === s.list);
    }
    // The list is rebuilt only when it changes, so that its scroll position stays put
    const wanted = `${s.list} ${names.all} ${style(SONGS[0])}`;
    if (listed !== wanted) {
      listed = wanted;
      list.innerHTML = tunesOf(s.list)
        .map((i, place) => {
          const song = SONGS[i];
          return `<li><button type="button" data-tune="${i}"><span class="mu-no">${place + 1}</span><span class="mu-name">${esc(song.title)}<small>${esc(style(song))} ・ ${KEYS[song.key]}${song.minor ? 'm' : ''}</small></span><span class="mu-len">${clock(lengthOf(i))}</span></button></li>`;
        })
        .join('');
    }
    for (const row of list.querySelectorAll<HTMLElement>('[data-tune]')) row.classList.toggle('on', Number(row.dataset.tune) === s.index);
    clockNow();
  };
  const words = () => {
    q('.mu-head b').textContent = tr('🎵 音楽');
    key('close').title = tr('閉じる');
    q('.mu-volume span').textContent = tr('音量');
    listed = '';
    show();
  };

  let ticking: ReturnType<typeof setInterval> | undefined;
  const open = (visible: boolean) => {
    win.hidden = !visible;
    clearInterval(ticking);
    if (visible) ticking = setInterval(clockNow, 500);
    show();
    if (visible) list.querySelector('.on')?.scrollIntoView({ block: 'nearest' });
  };
  player.onChange = show;
  button.addEventListener('click', () => open(!!win.hidden));
  win.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    b.blur(); // so that the space bar and arrow keys go on working the game
    if (b.dataset.tune) player.play(Number(b.dataset.tune));
    else if (b.dataset.list) player.setList(b.dataset.list as TuneList);
    else if (b.dataset.mu === 'close') open(false);
    else if (b.dataset.mu === 'back') player.back();
    else if (b.dataset.mu === 'skip') player.skip();
    else if (b.dataset.mu === 'toggle') player.setOn(!player.state.on);
    else if (b.dataset.mu === 'shuffle') player.setShuffle(!player.state.shuffle);
  });
  volume.addEventListener('input', () => player.setVolume(Number(volume.value)));
  // Turning the wheel or dragging inside the window must not move the map
  for (const type of ['wheel', 'pointerdown', 'keydown'] as const) win.addEventListener(type, (e) => e.stopPropagation());
  drag(win, q('.mu-head'));

  // A finger counts as a touch of the page only when it is lifted (pointerup, touchend, click), a mouse already when pressed
  for (const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown'] as const) window.addEventListener(type, () => player.unlock(), { capture: true });
  const looked = () => player.setHidden(document.hidden);
  document.addEventListener('visibilitychange', looked);
  // Coming back from another app does not always change the visibility
  window.addEventListener('pageshow', looked);
  window.addEventListener('focus', looked);
  onLangChange(words);
  words();
}

/** Lets the window be moved by its title bar on a computer (on a small screen it stays at the bottom) */
function drag(win: HTMLElement, handle: HTMLElement): void {
  handle.addEventListener('pointerdown', (down) => {
    if ((down.target as HTMLElement).closest('button') || matchMedia('(pointer: coarse), (max-width: 820px)').matches) return;
    const box = win.getBoundingClientRect();
    const move = (e: PointerEvent) => {
      win.style.left = `${Math.max(0, Math.min(innerWidth - box.width, box.left + e.clientX - down.clientX))}px`;
      win.style.top = `${Math.max(0, Math.min(innerHeight - 40, box.top + e.clientY - down.clientY))}px`;
    };
    handle.setPointerCapture(down.pointerId);
    handle.addEventListener('pointermove', move);
    handle.addEventListener('lostpointercapture', () => handle.removeEventListener('pointermove', move), { once: true });
  });
}
