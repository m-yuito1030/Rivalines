import atlasUrl from '../assets/profile-icons.webp';
import table from '../../shared/data/profileIcons.json';

/** One profile icon in the atlas: [x, y, w, h, anchorX, anchorY] in sheet pixels (2 per game pixel). */
export type ProfileIconFrame = [number, number, number, number, number, number];

export const PROFILE_ICON_COUNT = table.icons.length;

/** The frame of icon `id`, or null when the id is not a known icon. */
export function profileIconFrame(id: number): ProfileIconFrame | null {
  const e = Number.isInteger(id) ? table.icons[id] : undefined;
  return e ? (e.f as ProfileIconFrame) : null;
}

let pending: Promise<HTMLImageElement | null> | null = null;

/** Loads the atlas once (decoded before use). Resolves to null on failure so the caller can fall back to the plain colour circle. */
export function loadProfileIcons(): Promise<HTMLImageElement | null> {
  pending ??= new Promise<HTMLImageElement | null>((resolve) => {
    const img = new Image();
    img.onload = () =>
      img.decode().then(
        () => resolve(img),
        () => resolve(img),
      );
    img.onerror = () => resolve(null);
    img.src = atlasUrl;
  });
  return pending;
}
