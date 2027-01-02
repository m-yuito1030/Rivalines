/**
 * The pictures beside the steps of "Add to Home Screen" (design v3 K-app-shell.md 3.2): plain drawings of a screen, made here (no other site's images).
 * They carry no words, so one drawing serves every language: the steps themselves are in the text. The part to touch is drawn in the accent color.
 */
const HL = 'stroke="#1467c8" stroke-width="2.4"';
const svg = (w: number, inner: string) =>
  `<svg viewBox="0 0 ${w} 120" width="${w}" height="120" fill="none" stroke="#56657a" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
/** A phone, with the inside drawn over it */
const phone = (inner: string) => svg(90, `<rect x="10" y="4" width="70" height="112" rx="10"/>${inner}`);
/** A tablet, on its side */
const tablet = (inner: string) => svg(150, `<rect x="6" y="14" width="138" height="96" rx="8"/>${inner}`);
/** A computer's browser window */
const browser = (inner: string) => svg(150, `<rect x="6" y="10" width="138" height="100" rx="4"/><path d="M6 24h138"/><rect x="30" y="14" width="84" height="7" rx="3"/>${inner}`);

/** The share button: a square with an arrow going up out of it */
const share = (x: number, y: number) => `<path d="M${x - 5} ${y - 2}v9h10v-9M${x} ${y + 3}v-11M${x - 3} ${y - 5}l3-3 3 3" ${HL}/>`;
/** The "more" button: three dots in a column */
const dots = (x: number, y: number) => `<circle cx="${x}" cy="${y - 4}" r="1.2" ${HL}/><circle cx="${x}" cy="${y}" r="1.2" ${HL}/><circle cx="${x}" cy="${y + 4}" r="1.2" ${HL}/>`;
/** A list of items, one of them picked */
const menu = (x: number, y: number, w: number, pick: number) =>
  [0, 1, 2, 3].map((i) => `<path d="M${x + 4} ${y + 6 + i * 12}h${w - 12}"/>`).join('') + `<rect x="${x}" y="${y + pick * 12}" width="${w}" height="12" rx="2" ${HL}/>`;
/** App icons on a home screen, the new one picked */
const icons = `<rect x="22" y="24" width="16" height="16" rx="4"/><rect x="52" y="24" width="16" height="16" rx="4"/><rect x="22" y="52" width="16" height="16" rx="4"/><rect x="52" y="52" width="16" height="16" rx="4" fill="#1467c8" stroke="#1467c8"/>`;
/** A small confirmation window with its button picked */
const dialog = (x: number, y: number, w: number) =>
  `<rect x="${x}" y="${y}" width="${w}" height="40" rx="4"/><path d="M${x + 6} ${y + 10}h${w - 22}M${x + 6} ${y + 18}h${w - 36}"/><rect x="${x + w - 30}" y="${y + 26}" width="24" height="9" rx="2" ${HL}/>`;

export const PICTURES = {
  /** iPhone: the share button at the bottom */
  phoneShareBottom: phone(`<path d="M10 96h70"/>${share(45, 106)}`),
  /** iPad: the share button at the top, to the right of the address bar */
  tabletShareTop: tablet(`<path d="M6 28h138"/><rect x="40" y="18" width="60" height="7" rx="3"/>${share(114, 21)}`),
  /** iPhone or iPad, another browser: the share button in the address bar */
  phoneShareBar: phone(`<rect x="16" y="12" width="58" height="12" rx="4"/>${share(64, 18)}`),
  /** A phone's share sheet or menu with "Add to Home Screen" picked */
  phoneMenu: phone(menu(18, 30, 54, 2)),
  /** The new icon on the home screen */
  phoneHome: phone(icons),
  /** Android: the "more" button to the right of the address bar */
  phoneDots: phone(`<rect x="16" y="12" width="46" height="12" rx="4"/>${dots(70, 18)}`),
  /** A phone's confirmation with its button picked */
  phoneDialog: phone(dialog(16, 40, 58)),
  /** A computer: the install button at the right of the address bar */
  pcInstall: browser(`<rect x="100" y="13" width="11" height="9" rx="2" ${HL}/><path d="M105.5 15v4M103.5 17.5l2 2 2-2" ${HL}/>`),
  /** A computer: the confirmation window */
  pcDialog: browser(dialog(42, 44, 66)),
  /** A computer: the game in its own window */
  pcWindow: svg(150, `<rect x="16" y="22" width="118" height="76" rx="4" fill="#eef3f9"/><path d="M16 32h118"/><circle cx="24" cy="27" r="1.6" ${HL}/>`),
  /** A Mac: the File menu open in the menu bar, "Add to Dock" picked */
  macMenu: svg(
    150,
    `<rect x="6" y="10" width="138" height="100" rx="4"/><path d="M6 20h138M30 14h10"/><rect x="26" y="12" width="18" height="7" rx="2" ${HL}/><rect x="26" y="22" width="60" height="52" rx="3"/>${menu(28, 24, 56, 3)}`,
  ),
  /** A Mac: the Dock with the new icon */
  macDock: svg(
    150,
    `<rect x="6" y="10" width="138" height="100" rx="4"/><rect x="30" y="88" width="90" height="16" rx="5"/><rect x="36" y="91" width="10" height="10" rx="3"/><rect x="52" y="91" width="10" height="10" rx="3"/><rect x="68" y="91" width="10" height="10" rx="3"/><rect x="100" y="91" width="10" height="10" rx="3" fill="#1467c8" stroke="#1467c8"/>`,
  ),
} as const;

export type PictureId = keyof typeof PICTURES;
