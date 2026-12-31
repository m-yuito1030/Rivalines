import { describe, expect, it } from 'vitest';
import { LOCALES } from '../../shared/i18n/index';
import { AI_PROFILES } from '../../shared/sim/economy/aiCompanies';
import { boardRows } from './extras';

describe('rankings on the stream', () => {
  const companies = AI_PROFILES.slice(0, 6).map((p, i) => ({ id: p.id, name: p.name, color: p.color, vehicles: i * 1000, online: true, ai: true }));
  const towns = [{ name: '大原', pop: 123456 }];

  it('puts the largest fleet first, and shows five', () => {
    const rows = boardRows('companies', { companies }, 'ja', LOCALES.ja);
    expect(rows).toHaveLength(5);
    expect(rows[0]).toMatchObject({ name: AI_PROFILES[5].name, value: '5,000' });
  });

  it('writes towns in the language of the page, and copes with a server that does not send them', () => {
    expect(boardRows('towns', { companies, towns }, 'en', LOCALES.en)).toEqual([{ name: 'Ōhara', value: '123,456', color: null }]);
    expect(boardRows('towns', { companies: [] }, 'en', LOCALES.en)).toEqual([]);
  });
});
