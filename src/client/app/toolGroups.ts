import { locale } from '../i18n';
import { stripIcons } from '../ui/icons';
import type { ToolDef, ToolGroupId } from '../ui/shell/registry';
import { toolRowsOf } from '../ui/shell/registry';
import type { Tool } from '../ui/tools';

/**
 * The building tools of the bottom bar, by kind (design v3 D-ui-shell.md 5). Data only.
 * The computer's small windows and the phone's build sheet both read this, plus the rows other bundles add with `registerToolRow`.
 * The names and descriptions are the tools' existing i18n keys (`ui.tool.<tool>` and `.title`).
 */

/** The short-cut keys (unchanged from before v3). `Escape` is handled by the bar itself */
export const TOOL_KEYS: Readonly<Record<string, Tool>> = {
  v: 'pan',
  r: 'road',
  o: 'oneway',
  t: 'twoway',
  b: 'stop',
  y: 'roadspan',
  l: 'rail',
  k: 'station',
  n: 'signal',
  h: 'railspan',
  p: 'airport',
  u: 'raise',
  j: 'lower',
  g: 'level',
  x: 'bulldoze',
};

/** The tool a key chooses, or null */
export const toolForKey = (key: string): Tool | null => TOOL_KEYS[key.toLowerCase()] ?? null;

const keyOf = (tool: Tool): string | undefined => Object.keys(TOOL_KEYS).find((k) => TOOL_KEYS[k] === tool && k !== 'v');

/** The name of a tool: its existing label without the key in brackets, e.g. "🛤 線路 (L)" → "線路" */
export const toolName = (tool: Tool): string =>
  stripIcons(locale().t(`ui.tool.${tool}`))
    .replace(/\s*[(（][A-Z][)）]$/, '')
    .trim();

/** One of the game's own tools as a ToolDef */
export function toolDef(tool: Tool, icon: string, under?: boolean): ToolDef {
  return { tool, icon, key: keyOf(tool)?.toUpperCase(), under, label: () => toolName(tool), title: () => stripIcons(locale().t(`ui.tool.${tool}.title`)) };
}

/** The kinds of tools on the bar. `window` opens a small window (phone: a tab of tools); `direct` chooses its only tool at once */
export type BarGroupId = ToolGroupId | 'airport' | 'bulldoze';
export interface BarGroup {
  id: BarGroupId;
  icon: string;
  /** The button's name */
  label: () => string;
  direct?: Tool;
  /** How many tools go in one row of the small window (the facilities have 8 a row) */
  perRow?: number;
}

const ddName = (key: string) => () => stripIcons(locale().t(key)).replace(/\s*▾$/, '').trim();

export const BAR_GROUPS: readonly BarGroup[] = [
  { id: 'road', icon: '🛣', label: ddName('ui.dd.road') },
  { id: 'rail', icon: '🛤', label: ddName('ui.dd.rail') },
  { id: 'subway', icon: '🚇', label: ddName('ui.dd.subway') },
  { id: 'airport', icon: '🛫', label: () => toolName('airport'), direct: 'airport' },
  { id: 'terrain', icon: '⛰', label: ddName('ui.dd.terrain') },
  { id: 'facility', icon: '🏟', label: ddName('ui.dd.facility'), perRow: 8 },
  { id: 'bulldoze', icon: '🧹', label: () => toolName('bulldoze'), direct: 'bulldoze' },
];

const FACILITIES: [Tool, string][] = [
  ['stadium', '🏟'],
  ['amusement', '🎡'],
  ['mall', '🏬'],
  ['park', '🌳'],
  ['department', '🏢'],
  ['hotel', '🏨'],
  ['bizhotel', '🏩'],
  ['cinema', '🎬'],
  ['zoo', '🐧'],
  ['ski', '⛷'],
  ['beach', '🏖'],
  ['arena', '🎤'],
  ['convention', '🧳'],
  ['campus', '🎓'],
  ['golf', '⛳'],
  ['hospital', '🏥'],
  ['stationmall', '🛍'],
  ['parking', '🅿'],
  ['supermarket', '🛒'],
  ['resort', '🌴'],
  ['onsen', '♨'],
];

/** The game's own tools of each kind, in order (the last one of each window is the demolish tool) */
const BASE: Record<BarGroupId, () => ToolDef[]> = {
  road: () => [
    toolDef('road', '🛣'),
    toolDef('oneway', '➡'),
    toolDef('twoway', '⇄'),
    toolDef('stop', '🚏'),
    toolDef('depot', '🏭'),
    toolDef('roadspan', '🌉'),
    toolDef('bulldoze', '🧹'),
  ],
  rail: () => [
    toolDef('rail', '🛤'),
    toolDef('railauto', '🪄'),
    toolDef('signal', '🚦', false),
    toolDef('signalline', '🚦', false),
    toolDef('station', '🚉'),
    toolDef('waypoint', '📍'),
    toolDef('depot', '🏭'),
    toolDef('center', '🏭'),
    toolDef('railspan', '🌉'),
    toolDef('railviaduct', '🚄'),
    toolDef('bulldoze', '🧹'),
  ],
  subway: () => [
    toolDef('subway', '🚇'),
    toolDef('substation', '🚉'),
    toolDef('subcenter', '🏭'),
    toolDef('portal', '🚪'),
    toolDef('signal', '🚦', true),
    toolDef('signalline', '🚦', true),
    toolDef('subwaydel', '🧹'),
  ],
  airport: () => [toolDef('airport', '🛫')],
  terrain: () => [toolDef('raise', '⬆'), toolDef('lower', '⬇'), toolDef('level', '▬'), toolDef('bulldoze', '🧹')],
  facility: () => FACILITIES.map(([t, i]) => toolDef(t, i)),
  bulldoze: () => [toolDef('bulldoze', '🧹')],
};

/**
 * The tools of a kind, as rows: the game's own tools (the facilities in rows of 8), then the rows other bundles added
 * (`registerToolRow`, e.g. the head office and the landmarks as the last row of the facilities). The demolish tool closes the facility window.
 */
export function toolRows(group: BarGroupId): ToolDef[][] {
  const base = BASE[group]();
  const added = group === 'airport' || group === 'bulldoze' ? [] : toolRowsOf(group).map((r) => r.tools);
  if (group !== 'facility') return [base, ...added];
  const rows: ToolDef[][] = [];
  for (let i = 0; i < base.length; i += 8) rows.push(base.slice(i, i + 8));
  const demolish = toolDef('bulldoze', '🧹');
  if (added.length) return [...rows, ...added.slice(0, -1), [...added[added.length - 1], demolish]];
  rows[rows.length - 1].push(demolish);
  return rows;
}

/** Every tool of a kind, in one list (the phone's sheet and strip) */
export const toolsOf = (group: BarGroupId): ToolDef[] => toolRows(group).flat();

/** The kind a tool is found in: the one the player last chose it from when that has it, otherwise the first */
export function groupOf(tool: Tool, picked?: BarGroupId | null, under?: boolean): BarGroupId | null {
  const has = (g: BarGroupId) => toolsOf(g).some((d) => d.tool === tool && (under === undefined || !!d.under === under));
  if (picked && has(picked)) return picked;
  // A tool alone on the bar (airport, demolish) belongs to its own button
  const direct = BAR_GROUPS.find((g) => g.direct === tool);
  if (direct) return direct.id;
  return BAR_GROUPS.find((g) => has(g.id))?.id ?? null;
}
