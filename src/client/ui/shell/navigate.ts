import type { PanelId } from './registry';

/** Where a notice, a news item or a "thing to review" leads (design v3 D-ui-shell.md 4.5) */
export type NavTarget =
  | { kind: 'tile'; x: number; y: number; under?: boolean }
  | { kind: 'panel'; panel: PanelId; tab?: string; focus?: string }
  | { kind: 'route'; id: number }
  | { kind: 'stop'; id: number }
  | { kind: 'facility'; id: number }
  /** Follow a moving vehicle */
  | { kind: 'vehicle'; id: number }
  /** A head office or a large construction project */
  | { kind: 'structure'; id: number };

type Navigator = (t: NavTarget) => void;
let handler: Navigator | null = null;

/** main.ts sets how to move the map and open panels. Until then navigate does nothing */
export function setNavigator(fn: Navigator): void {
  handler = fn;
}

export function navigate(t: NavTarget): void {
  handler?.(t);
}
