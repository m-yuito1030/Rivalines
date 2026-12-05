import { describe, expect, it } from 'vitest';
import { ICONS, splitIcons, stripIcons } from './icons';

const sources = import.meta.glob<string>(['/index.html', '/src/client/**/*.ts', '/src/shared/**/*.ts', '/server/commands/**/*.ts', '!/**/*.test.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
});

describe('画面のアイコン', () => {
  it('画面で使う絵文字には、すべてアイコンがある(絵文字のまま出ない)', () => {
    const missing = new Set<string>();
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    for (const [file, text] of Object.entries(sources))
      for (const [c] of text.matchAll(/[\u{1F000}-\u{1FAFF}\u2600-\u27BF\u2B00-\u2BFF\u23E0-\u23FF]/gu)) if (!ICONS[c] && !'★☆'.includes(c)) missing.add(`${c} ${file}`);
    expect([...missing]).toEqual([]);
  });

  it('文を、文字とアイコンに分ける', () => {
    expect(splitIcons('🛣\uFE0F 道路')).toEqual(['', '🛣', ' 道路']);
    expect(stripIcons('鉄道の📍で先に置く')).toBe('鉄道ので先に置く');
    expect(stripIcons('★★ グレード')).toBe('★★ グレード');
  });
});
