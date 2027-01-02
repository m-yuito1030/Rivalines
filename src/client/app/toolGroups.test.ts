import { afterEach, describe, expect, it } from 'vitest';
import { resetRegistry, registerToolRow } from '../ui/shell/registry';
import type { Tool } from '../ui/tools';
import { BAR_GROUPS, TOOL_KEYS, groupOf, toolDef, toolForKey, toolName, toolRows, toolsOf } from './toolGroups';

/** Every tool of the game (the type makes sure none is missing) */
const ALL: Record<Exclude<Tool, 'pan' | 'route'>, true> = {
  road: true,
  oneway: true,
  twoway: true,
  bulldoze: true,
  stop: true,
  rail: true,
  railauto: true,
  signalline: true,
  station: true,
  airport: true,
  raise: true,
  lower: true,
  level: true,
  roadspan: true,
  railspan: true,
  railviaduct: true,
  subway: true,
  subwaydel: true,
  portal: true,
  substation: true,
  subcenter: true,
  center: true,
  signal: true,
  waypoint: true,
  depot: true,
  stadium: true,
  amusement: true,
  mall: true,
  park: true,
  department: true,
  hotel: true,
  cinema: true,
  zoo: true,
  ski: true,
  beach: true,
  arena: true,
  convention: true,
  campus: true,
  golf: true,
  hospital: true,
  bizhotel: true,
  stationmall: true,
  parking: true,
  supermarket: true,
  resort: true,
  onsen: true,
};

afterEach(() => resetRegistry());

describe('下の帯の道具の並び', () => {
  it('今ある道具が、すべてどれかの種類に入っている', () => {
    const shown = new Set(BAR_GROUPS.flatMap((g) => toolsOf(g.id).map((d) => d.tool)));
    for (const t of Object.keys(ALL)) expect(shown.has(t as Tool), t).toBe(true);
  });

  it('キーの割り当てが v3 の前と同じ', () => {
    expect(TOOL_KEYS).toEqual({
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
    });
    expect(toolForKey('L')).toBe('rail');
    expect(toolForKey('z')).toBeNull();
    expect(toolDef('rail', '🛤').key).toBe('L');
    expect(toolDef('pan', '✋').key).toBeUndefined();
  });

  it('信号は鉄道(地上)と地下鉄(地下)の両方にある', () => {
    for (const t of ['signal', 'signalline'] as const) {
      expect(toolsOf('rail').find((d) => d.tool === t)?.under).toBe(false);
      expect(toolsOf('subway').find((d) => d.tool === t)?.under).toBe(true);
    }
  });

  it('小窓の最後は撤去。施設は8個ずつの段', () => {
    for (const g of ['road', 'rail', 'terrain', 'facility'] as const) expect(toolsOf(g).at(-1)?.tool).toBe('bulldoze');
    expect(toolsOf('subway').at(-1)?.tool).toBe('subwaydel');
    const rows = toolRows('facility');
    expect(rows.slice(0, -1).every((r) => r.length === 8)).toBe(true);
  });

  it('registerToolRow で足した段は施設の最後の段になり、撤去はその後ろ', () => {
    const hq = { tool: 'stadium' as Tool, icon: '🏛', label: () => '本社', title: () => '' };
    registerToolRow('facility', { order: 1, tools: [hq] });
    const rows = toolRows('facility');
    expect(rows.at(-1)?.map((d) => d.tool)).toEqual(['stadium', 'bulldoze']);
    expect(rows.at(-1)?.[0]).toBe(hq);
    expect(
      rows
        .slice(0, -1)
        .flat()
        .filter((d) => d.tool === 'bulldoze'),
    ).toHaveLength(0);
  });

  it('道具の名前からキーの表記を外す', () => {
    expect(toolName('rail')).toBe('線路');
    expect(toolName('depot')).toBe('車両基地');
  });

  it('同じ道具が2つの種類にあるときは、選んだ側の種類になる', () => {
    expect(groupOf('depot')).toBe('road');
    expect(groupOf('depot', 'rail')).toBe('rail');
    expect(groupOf('signal', null, true)).toBe('subway');
    expect(groupOf('airport')).toBe('airport');
    expect(groupOf('bulldoze')).toBe('bulldoze');
    expect(groupOf('bulldoze', 'terrain')).toBe('terrain');
  });
});
