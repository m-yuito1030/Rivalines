import type { Cmd, CmdResult } from '../../../shared/protocol';
import type { Simulation } from '../../../shared/sim/simulation';
import type { GameMap } from '../../../shared/world/gameMap';
import type { Mirror } from '../../connection/mirror';
import type { Tool } from '../tools';
import type { NavTarget } from './navigate';
import type { Notice } from './notice';

/**
 * Plug-in points of the screen (design v3 D-ui-shell.md 4). Other bundles add a file that calls these once at start-up.
 * Each list is kept in `order`. A registration whose panel does not exist yet just stays in the list and is not shown.
 */

export type PanelId = 'mgmt' | 'rank' | 'gov' | 'goals' | 'profile';

/** Read-only view of the client's world (the sim, map and mirror that main.ts holds) */
export interface ClientSimView {
  readonly sim: Simulation;
  readonly map: GameMap;
  readonly mirror: Mirror;
}

export interface PanelCtx {
  sim: ClientSimView;
  /** The player's own company ID */
  me: number;
  /** The company shown in the profile panel */
  subject?: number;
  isPhone: boolean;
  send: (cmd: Cmd) => Promise<CmdResult>;
  go: (t: NavTarget) => void;
  toast: (msg: string, error?: boolean) => void;
}

export interface TabDef {
  id: string;
  label: () => string;
  order: number;
  badge?: () => number;
}

export interface SectionDef {
  id: string;
  order: number;
  /** Called once, when the tab first opens. Builds and returns the element */
  create: (ctx: PanelCtx) => HTMLElement;
  /** Called at an interval while the tab is open. Only changes numbers and rows; leaves inputs, selection and scroll alone */
  update?: (el: HTMLElement, ctx: PanelCtx) => void;
  /** On a phone: shown first, or folded under "more" */
  phone?: 'first' | 'folded';
  /** When false the section is not built (e.g. not for AI companies) */
  when?: (ctx: PanelCtx) => boolean;
}

export type TableId =
  'mgmt.routes' | 'mgmt.stops' | 'mgmt.develop' | 'mgmt.facilities' | 'mgmt.forSale' | 'mgmt.buyable' | 'rank.company' | 'rank.weekly' | 'rank.town' | 'rank.stops' | 'rank.routes';

export interface Column<R> {
  key: string;
  label: () => string;
  cell: (r: R) => string | Node;
  sort?: (a: R, b: R) => number;
  align?: 'left' | 'right';
  /** 1: also shown on a phone (820px or narrower). 2: shown when the row is opened */
  phone: 1 | 2;
}

export interface OtherItem {
  id: string;
  label: () => string;
  icon: string;
  order: number;
  open: () => void;
  badge?: () => number;
}

export type ToolGroupId = 'road' | 'rail' | 'subway' | 'terrain' | 'facility';

export interface ToolDef {
  tool: Tool;
  label: () => string;
  title: () => string;
  icon: string;
  key?: string;
  /** The underground copy of a tool (the signals in the subway group) */
  under?: boolean;
}

export interface ToolRow {
  order: number;
  tools: ToolDef[];
}

export interface MapToggle {
  id: string;
  label: () => string;
  icon: string;
  order: number;
  get: () => boolean;
  /** Also called at start-up with the state kept on the device (`rv.map.<id>`) */
  set: (on: boolean) => void;
}

export interface TodoItem {
  key: string;
  title: string;
  detail: string;
  severity: number;
  go: NavTarget;
}

/** The text of a company event (`frame.ev`, `CompanyNotice` 'event'), by its `kind` */
export type EventText = (ev: { kind: string }) => Notice;

type Ordered = { order: number };
const byOrder = (a: Ordered, b: Ordered) => a.order - b.order;

/** Adds `item` in order. A second registration with the same id is refused, since two bundles would fight over it */
function insert<T extends Ordered>(list: T[], item: T, id: string, idOf: (t: T) => string, where: string): void {
  if (list.some((t) => idOf(t) === id)) throw new Error(`shell: ${where} "${id}" is registered twice`);
  list.push(item);
  list.sort(byOrder);
}

const tabs = new Map<PanelId, TabDef[]>();
const sections = new Map<string, SectionDef[]>();
const columns = new Map<TableId, (Ordered & { col: Column<unknown> })[]>();
const others: OtherItem[] = [];
const toolRows = new Map<ToolGroupId, ToolRow[]>();
const toggles: MapToggle[] = [];
const todos = new Map<string, (ctx: PanelCtx) => TodoItem[]>();
const eventTexts = new Map<string, EventText>();

const listOf = <K, T>(m: Map<K, T[]>, k: K): T[] => {
  let l = m.get(k);
  if (!l) m.set(k, (l = []));
  return l;
};

export function registerTab(panel: PanelId, tab: TabDef): void {
  insert(listOf(tabs, panel), tab, tab.id, (t) => t.id, `tab ${panel}`);
}
export const tabsOf = (panel: PanelId): readonly TabDef[] => tabs.get(panel) ?? [];

export function registerSection(panel: PanelId, tab: string, sec: SectionDef): void {
  insert(listOf(sections, `${panel}/${tab}`), sec, sec.id, (s) => s.id, `section ${panel}/${tab}`);
}
export const sectionsOf = (panel: PanelId, tab: string): readonly SectionDef[] => sections.get(`${panel}/${tab}`) ?? [];

export function registerColumn<R>(table: TableId, col: Column<R>, order: number): void {
  insert(listOf(columns, table), { order, col: col as Column<unknown> }, col.key, (c) => c.col.key, `column ${table}`);
}
export const columnsOf = <R>(table: TableId): Column<R>[] => (columns.get(table) ?? []).map((c) => c.col as Column<R>);

export function registerOtherItem(item: OtherItem): void {
  insert(others, item, item.id, (o) => o.id, 'other item');
}
export const otherItems = (): readonly OtherItem[] => others;

export function registerToolRow(group: ToolGroupId, row: ToolRow): void {
  const list = listOf(toolRows, group);
  list.push(row);
  list.sort(byOrder);
}
export const toolRowsOf = (group: ToolGroupId): readonly ToolRow[] => toolRows.get(group) ?? [];

export function registerMapToggle(t: MapToggle): void {
  insert(toggles, t, t.id, (x) => x.id, 'map toggle');
}
export const mapToggles = (): readonly MapToggle[] => toggles;

const toggleKey = (id: string) => `rv.map.${id}`;
/** Turns a map toggle on or off and keeps the state on the device (not on the server) */
export function switchMapToggle(t: MapToggle, on: boolean): void {
  try {
    localStorage.setItem(toggleKey(t.id), on ? '1' : '0');
  } catch {
    /* storage may be unavailable (private mode); the switch still works for this visit */
  }
  t.set(on);
}
/** At start-up: turns on the toggles that were on last time */
export function restoreMapToggles(): void {
  for (const t of toggles) {
    let on = false;
    try {
      on = localStorage.getItem(toggleKey(t.id)) === '1';
    } catch {
      /* no storage: leave it off */
    }
    if (on) t.set(true);
  }
}

export function registerTodo(source: string, fn: (ctx: PanelCtx) => TodoItem[]): void {
  if (todos.has(source)) throw new Error(`shell: todo "${source}" is registered twice`);
  todos.set(source, fn);
}
/** The "things to review" of the overview: every source's items, most severe first, at most 8 */
export function collectTodos(ctx: PanelCtx, max = 8): TodoItem[] {
  const all: TodoItem[] = [];
  for (const fn of todos.values()) all.push(...fn(ctx));
  return all.sort((a, b) => b.severity - a.severity).slice(0, max);
}

export function registerEventText(kind: string, fn: EventText): void {
  if (eventTexts.has(kind)) throw new Error(`shell: event text "${kind}" is registered twice`);
  eventTexts.set(kind, fn);
}
/** The notice for an event, or null when no bundle has registered its kind */
export const eventNotice = (ev: { kind: string }): Notice | null => eventTexts.get(ev.kind)?.(ev) ?? null;

/** Clears every registration. For tests only */
export function resetRegistry(): void {
  for (const m of [tabs, sections, columns, toolRows, todos, eventTexts]) m.clear();
  others.length = 0;
  toggles.length = 0;
}
