import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  collectTodos,
  columnsOf,
  eventNotice,
  mapToggles,
  otherItems,
  registerColumn,
  registerEventText,
  registerMapToggle,
  registerOtherItem,
  registerSection,
  registerTab,
  registerTodo,
  registerToolRow,
  resetRegistry,
  tabsOf,
  toolRowsOf,
  type PanelCtx,
  type TodoItem,
} from './registry';
import { TabSections } from './tabbedPanel';

const ctx = { me: 1, isPhone: false } as PanelCtx;
const label = () => '';
const el = (id: string) => ({ id }) as unknown as HTMLElement;

afterEach(resetRegistry);

describe('差し込み口の登録', () => {
  it('order の順に並ぶ(登録の順ではない)', () => {
    registerTab('mgmt', { id: 'money', label, order: 20 });
    registerTab('mgmt', { id: 'overview', label, order: 10 });
    registerOtherItem({ id: 'goals', label, icon: 'target', order: 5, open: () => {} });
    registerOtherItem({ id: 'install', label, icon: 'download', order: 1, open: () => {} });
    registerColumn('mgmt.routes', { key: 'delay', label, cell: () => '', phone: 2 }, 30);
    registerColumn('mgmt.routes', { key: 'name', label, cell: () => '', phone: 1 }, 10);
    registerToolRow('facility', { order: 9, tools: [] });
    registerToolRow('facility', { order: 3, tools: [] });
    expect(tabsOf('mgmt').map((t) => t.id)).toEqual(['overview', 'money']);
    expect(otherItems().map((o) => o.id)).toEqual(['install', 'goals']);
    expect(columnsOf('mgmt.routes').map((c) => c.key)).toEqual(['name', 'delay']);
    expect(toolRowsOf('facility').map((r) => r.order)).toEqual([3, 9]);
  });

  it('同じ id の二重登録を断る', () => {
    registerTab('rank', { id: 'town', label, order: 1 });
    expect(() => registerTab('rank', { id: 'town', label, order: 2 })).toThrow();
    registerMapToggle({ id: 'delay', label, icon: 'clock', order: 1, get: () => false, set: () => {} });
    expect(() => registerMapToggle({ id: 'delay', label, icon: 'clock', order: 2, get: () => false, set: () => {} })).toThrow();
    expect(mapToggles()).toHaveLength(1);
    registerEventText('crossingAccident', () => ({ key: 'a', title: '', body: '', level: 'warn' }));
    expect(() => registerEventText('crossingAccident', () => ({ key: 'b', title: '', body: '', level: 'warn' }))).toThrow();
  });

  it('差し込み先がまだない窓にも登録でき、別の窓には出ない', () => {
    registerSection('goals', 'list', { id: 'a', order: 1, create: () => el('a') });
    expect(tabsOf('goals')).toEqual([]);
    expect(new TabSections('mgmt', () => ctx).open('list')).toEqual([]);
  });

  it('出来事の文は種類で引き、登録のない種類は null', () => {
    registerEventText('goalDone', (ev) => ({ key: ev.kind, title: '目標', body: '', level: 'good' }));
    expect(eventNotice({ kind: 'goalDone' })?.title).toBe('目標');
    expect(eventNotice({ kind: 'unknown' })).toBeNull();
  });
});

describe('タブの欄', () => {
  it('create は初めて開いたときの1回だけ、update は開いているタブだけ、when が false の欄は作らない', () => {
    const create = vi.fn((c: PanelCtx) => el(`a${c.me}`));
    const update = vi.fn();
    const other = vi.fn();
    registerSection('mgmt', 'staff', { id: 'b', order: 2, create, update });
    registerSection('mgmt', 'staff', { id: 'a', order: 1, create: () => el('first') });
    registerSection('mgmt', 'staff', { id: 'ai', order: 3, create: () => el('ai'), when: (c) => c.me !== 1 });
    registerSection('mgmt', 'money', { id: 'm', order: 1, create: () => el('m'), update: other });
    const tabs = new TabSections('mgmt', () => ctx);
    expect(tabs.open('staff').map((e) => e.id)).toEqual(['first', 'a1']);
    tabs.open('staff');
    expect(create).toHaveBeenCalledTimes(1);
    tabs.update('staff');
    tabs.update('money'); // not opened yet: nothing
    expect(update).toHaveBeenCalledTimes(1);
    expect(other).not.toHaveBeenCalled();
  });
});

describe('見直したほうがよいこと', () => {
  const item = (key: string, severity: number): TodoItem => ({ key, title: key, detail: '', severity, go: { kind: 'tile', x: 0, y: 0 } });
  it('複数の登録元の項目を severity の大きい順に、多くても8件', () => {
    registerTodo('routes', () => [1, 5, 9, 2, 7].map((s) => item(`r${s}`, s)));
    registerTodo('stops', () => [8, 3, 6, 4, 10].map((s) => item(`s${s}`, s)));
    expect(collectTodos(ctx).map((t) => t.severity)).toEqual([10, 9, 8, 7, 6, 5, 4, 3]);
    expect(() => registerTodo('routes', () => [])).toThrow();
  });
});
