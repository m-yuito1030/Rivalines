import { describe, expect, it } from 'vitest';
import { LOCALES } from '../../shared/i18n/index';
import { AI_PROFILES } from '../../shared/sim/economy/aiCompanies';
import type { Order, Stop, Vehicle } from '../../shared/sim/network/types';
import { TOWN_NAME_BASE } from '../../shared/world/townNames';
import { SHOWN, lineMap } from './lineMap';
import { readings, stationLabel, toHangul, toLatin, townLabel } from './stationNames';
import { telopView } from './telop';
import { companyLabel, routeLabel } from './telopNames';

const JAPANESE = /[぀-ヿ一-鿿]/;
const order = (stopId: number, pass = false): Order => ({ stopId, kind: 'dwell', dwell: 1, maxWait: 1, departTod: 0, pass });
const stop = (id: number, name = `青浜駅${id}`) => ({ id, name }) as Stop;
const at = (o: number, state: Vehicle['state'], left = 100) => ({ order: o, state, mode: 'rail', path: new Float64Array(left + 1), pi: 0, t: 0 }) as unknown as Vehicle;

describe('names on the stream display', () => {
  it('names every computer company in every language, and leaves names written by players alone', () => {
    for (const p of AI_PROFILES) {
      expect(companyLabel(p.name, true, 'ja')).toBe(p.name);
      for (const code of ['en', 'th', 'ko'] as const) expect(companyLabel(p.name, true, code)).not.toMatch(JAPANESE);
    }
    expect(companyLabel('朝日鉄道', false, 'en')).toBe('朝日鉄道');
    expect(routeLabel('海岸線', LOCALES.en)).toBe('海岸線');
    expect(routeLabel('鉄道11', LOCALES.en)).toBe('Rail 11');
    expect(stationLabel('わたしの駅', 'en')).toEqual({ name: 'わたしの駅', no: '' });
    expect(stationLabel('東京駅5', 'en')).toEqual({ name: '東京駅5', no: '' });
  });

  it('can read every town name of the world', () => {
    for (const n of TOWN_NAME_BASE) {
      const r = readings(n)!;
      expect(r.join('')).toMatch(/^[ぁ-ん]+$/);
      expect(toLatin(r)).toMatch(/^[A-ZŌŪ][a-zōū]+$/);
      expect(toHangul(r)).toMatch(/^[가-힣]+$/);
    }
  });

  it('writes a town in each language', () => {
    expect(townLabel('大原', 'en')).toBe('Ōhara');
    expect(townLabel('新青浜', 'en')).toBe('Shin' + 'aohama');
    expect(townLabel('緑沢', 'zh-TW')).toBe('綠澤');
    expect(townLabel('金本', 'ko')).toBe('金本'); // not a name of this world
    expect(townLabel('大島', 'ko')).toBe('오시마');
    expect(townLabel('銀橋', 'ko')).toBe('긴하시');
    expect(stationLabel('蕎丘バス停13', 'kana')).toEqual({ name: 'そばおか', no: '13' });
    expect(stationLabel('郊外駅7', 'en')).toEqual({ name: 'Suburbs', no: '07' });
  });
});

describe('line map', () => {
  const stops = (n: number) => (id: number) => (id <= n ? stop(id) : undefined);
  const ids = (m: ReturnType<typeof lineMap>) => m!.stops.map((s) => s.id);

  it('starts at the station it left while moving, and at the station itself while stopped', () => {
    const orders = [1, 2, 3, 4].map((i) => order(i));
    const moving = lineMap(at(1, 'move'), orders, stops(4))!;
    expect(ids(moving)).toEqual([1, 2, 3, 4]);
    expect(moving.target.id).toBe(2);
    expect(moving.phase).toBe('next');
    expect(lineMap({ ...at(1, 'move'), pi: 40 }, orders, stops(4))!.progress).toBeCloseTo(0.4);
    expect(lineMap(at(1, 'move', 5), orders, stops(4))!.phase).toBe('arriving');
    expect(ids(lineMap(at(1, 'load'), orders, stops(4)))).toEqual([2, 3, 4, 1]);
  });

  it('leaves out stations that are passed, and shows at most a few', () => {
    expect(ids(lineMap(at(1, 'move'), [order(1), order(2, true), order(3)], stops(3)))).toEqual([1, 3]);
    expect(
      lineMap(
        at(0, 'load'),
        Array.from({ length: 12 }, (_, i) => order(i + 1)),
        stops(12),
      )!.stops,
    ).toHaveLength(SHOWN);
    expect(lineMap(at(0, 'load'), [order(9)], stops(1))).toBeNull();
  });

  it('fills the display', () => {
    const c = AI_PROFILES[3];
    const s = {
      shot: { x: 0, y: 0, vehicle: 1, company: c.id, route: '鉄道11', town: null },
      companies: [{ id: c.id, name: c.name, color: c.color, vehicles: 1, online: false, ai: true }],
      players: 0,
      vehicle: at(1, 'move'),
      route: { color: 1, orders: [order(1), order(2)] } as never,
      stopOf: stops(2),
    };
    expect(telopView(s, 'en', LOCALES.en)).toMatchObject({ company: 'Shirasagi Holdings', route: 'Rail 11', phase: 'Next', name: 'Aohama', no: '02', between: true });
    const town = { x: 0, y: 0, vehicle: null, company: null, route: null, town: '大原', wide: true };
    expect(telopView({ ...s, shot: town, vehicle: undefined, route: undefined, towns: [{ name: '大原', pop: 12345 }] }, 'en', LOCALES.en)).toMatchObject({
      name: 'Ōhara',
      pop: '12,345',
      stops: [],
    });
    expect(telopView({ ...s, vehicle: { ...s.vehicle, back: 3 } }, 'ja', LOCALES.ja)).toMatchObject({ phase: '', name: '回送', stops: [] });
  });
});
