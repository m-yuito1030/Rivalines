/**
 * Which device and browser the page is open in, for the steps of "Add to Home Screen" (design v3 K-app-shell.md 3.2). Only the user agent and
 * whether the screen can be touched are read: an iPad on iPadOS says "Macintosh", and only its touch screen tells it from a Mac.
 */
export type InstallPlatform =
  /** iPhone or iPod, Safari */
  | 'iphone'
  /** iPad, Safari */
  | 'ipad'
  /** iPhone or iPad, Chrome, Edge or Firefox */
  | 'iosOther'
  /** Android, Chrome or Edge */
  | 'androidChrome'
  | 'androidFirefox'
  /** A computer, Chrome or Edge */
  | 'desktopChromium'
  /** A Mac, Safari 17 or later ("Add to Dock") */
  | 'macSafari'
  /** Anything else (Firefox on a computer, an older Safari, an app's own browser...): no steps */
  | 'other';

/** Every platform that has steps, in the order they are listed under "Other devices" */
export const PLATFORMS_WITH_STEPS: readonly Exclude<InstallPlatform, 'other'>[] = ['iphone', 'ipad', 'iosOther', 'androidChrome', 'androidFirefox', 'desktopChromium', 'macSafari'];

export function installPlatform(ua: string, maxTouchPoints = 0): InstallPlatform {
  const ipad = /iPad/.test(ua) || (/Macintosh/.test(ua) && maxTouchPoints > 1);
  const ios = ipad || /iPhone|iPod/.test(ua);
  if (ios) {
    if (/CriOS|EdgiOS|FxiOS/.test(ua)) return 'iosOther';
    return ipad ? 'ipad' : 'iphone';
  }
  if (/Android/.test(ua)) {
    // An app's own browser (WebView) cannot add to the home screen
    if (/; wv\)/.test(ua)) return 'other';
    if (/Firefox\//.test(ua)) return 'androidFirefox';
    if (/Chrome\//.test(ua) && !/SamsungBrowser|OPR\/|YaBrowser|UCBrowser/.test(ua)) return 'androidChrome';
    return 'other';
  }
  if (/Windows|Macintosh|Linux|CrOS/.test(ua)) {
    if (/Chrome\//.test(ua) && !/OPR\/|YaBrowser|Vivaldi/.test(ua)) return 'desktopChromium';
    const safari = /Macintosh/.test(ua) && !/Chrome|Chromium|Firefox/.test(ua) && /Version\/(\d+)[.\d]* Safari\//.exec(ua);
    if (safari && Number(safari[1]) >= 17) return 'macSafari';
  }
  return 'other';
}

/** Whether the page is already open as an app (from the home screen, the Dock, or installed) */
export function isStandalone(win: Pick<Window, 'matchMedia'> & { navigator: object }): boolean {
  // Safari on iPhone and iPad tells it here
  if ((win.navigator as { standalone?: boolean }).standalone === true) return true;
  return ['fullscreen', 'standalone'].some((m) => win.matchMedia?.(`(display-mode: ${m})`).matches);
}
