import { describe, expect, it } from 'vitest';
import { installPlatform, isStandalone } from './installPlatform';

const UA = {
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1',
  ipad: 'Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1',
  /** iPadOS asks for the desktop site: it says Macintosh */
  ipadDesktop: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15',
  iosChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
  iosEdge: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 EdgiOS/131.0.2903.68 Mobile/15E148 Safari/605.1.15',
  iosFirefox: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  androidChrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  androidEdge: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  androidWebView: 'Mozilla/5.0 (Linux; Android 10; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
  androidSamsung: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
  winChrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  macSafari17: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15',
  macSafari16: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Safari/605.1.15',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

describe('installPlatform(端末とブラウザの見分け方)', () => {
  it('iPhone と iPad の Safari。iPadOS の「Macintosh」はタッチができるかで見分ける', () => {
    expect(installPlatform(UA.iphone, 5)).toBe('iphone');
    expect(installPlatform(UA.ipad, 5)).toBe('ipad');
    expect(installPlatform(UA.ipadDesktop, 5)).toBe('ipad');
    expect(installPlatform(UA.ipadDesktop, 0)).toBe('macSafari');
  });

  it('iPhone・iPad の Chrome・Edge・Firefox', () => {
    expect(installPlatform(UA.iosChrome, 5)).toBe('iosOther');
    expect(installPlatform(UA.iosEdge, 5)).toBe('iosOther');
    expect(installPlatform(UA.iosFirefox, 5)).toBe('iosOther');
  });

  it('Android の Chrome・Edge と Firefox。アプリの中のブラウザやそのほかのブラウザには手順を出さない', () => {
    expect(installPlatform(UA.androidChrome, 5)).toBe('androidChrome');
    expect(installPlatform(UA.androidEdge, 5)).toBe('androidChrome');
    expect(installPlatform(UA.androidFirefox, 5)).toBe('androidFirefox');
    expect(installPlatform(UA.androidWebView, 5)).toBe('other');
    expect(installPlatform(UA.androidSamsung, 5)).toBe('other');
  });

  it('パソコンの Chrome・Edge、Mac の Safari(17 以降)、そのほか', () => {
    expect(installPlatform(UA.winChrome)).toBe('desktopChromium');
    expect(installPlatform(UA.winEdge)).toBe('desktopChromium');
    expect(installPlatform(UA.macChrome)).toBe('desktopChromium');
    expect(installPlatform(UA.macSafari17)).toBe('macSafari');
    expect(installPlatform(UA.macSafari16)).toBe('other');
    expect(installPlatform(UA.winFirefox)).toBe('other');
    expect(installPlatform(UA.linuxFirefox)).toBe('other');
    expect(installPlatform('')).toBe('other');
  });
});

describe('isStandalone(アプリとして開いているか)', () => {
  const win = (modes: string[], standalone?: boolean) => ({
    matchMedia: (q: string) => ({ matches: modes.some((m) => q === `(display-mode: ${m})`) }) as MediaQueryList,
    navigator: standalone === undefined ? {} : { standalone },
  });
  it('display-mode が fullscreen か standalone、または iPhone の navigator.standalone のとき', () => {
    expect(isStandalone(win(['fullscreen']))).toBe(true);
    expect(isStandalone(win(['standalone']))).toBe(true);
    expect(isStandalone(win([], true))).toBe(true);
    expect(isStandalone(win(['browser'], false))).toBe(false);
    expect(isStandalone(win([]))).toBe(false);
  });
});
