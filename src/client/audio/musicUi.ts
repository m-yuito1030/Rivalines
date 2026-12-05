/** The music controls: on/off and next tune in the menu, loudness in the settings window */
import { $ } from '../app/dom';
import { onLangChange, tr } from '../i18n';
import { MusicPlayer } from './player';

export function initMusic(): void {
  const player = new MusicPlayer();
  const toggle = $<HTMLButtonElement>('musicBtn');
  const next = $<HTMLButtonElement>('musicNextBtn');
  const volume = $<HTMLInputElement>('musicVolume');
  const show = () => {
    const s = player.state;
    toggle.textContent = s.on ? tr('🎵 音楽を止める') : tr('🎵 音楽を流す');
    toggle.classList.toggle('on', s.on);
    next.textContent = tr('⏭ 次の曲');
    next.title = tr('いまの曲: {title}', { title: s.title });
    next.disabled = !s.on;
    volume.value = String(s.volume);
  };
  player.onChange = show;
  toggle.addEventListener('click', () => player.setOn(!player.state.on));
  next.addEventListener('click', () => player.skip());
  volume.addEventListener('input', () => player.setVolume(Number(volume.value)));
  for (const type of ['pointerdown', 'keydown'] as const) window.addEventListener(type, () => player.unlock(), { capture: true });
  document.addEventListener('visibilitychange', () => player.setHidden(document.hidden));
  onLangChange(show);
  show();
}
