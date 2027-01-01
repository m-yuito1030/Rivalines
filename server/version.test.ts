import { editions, releases } from '../src/shared/releaseNews';
import { LANG_CODES } from '../src/shared/i18n';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '..');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string };

describe('バージョン管理(docs/VERSIONING.md)', () => {
  it('package.json の版は「数字.数字.数字」の形', () => {
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
  });
  it('CHANGELOG.md に、いまの版の見出しがある(版を上げたのに書き忘れない)', () => {
    const log = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
    expect(log).toContain(`## [${pkg.version}]`);
  });
  it('CHANGELOG.md の先頭に「未リリース」の欄がある(各 PR が 1 行足す場所。docs/MULTI_AGENT.md)', () => {
    const log = readFileSync(join(ROOT, 'CHANGELOG.md'), 'utf8');
    const first = log.indexOf('## [');
    expect(first).toBeGreaterThan(0);
    expect(log.startsWith('## [未リリース]', first)).toBe(true);
  });
  it('エージェント向けの入口(CLAUDE.md・AGENTS.md)と、共同作業の決まりがある', () => {
    for (const f of ['CLAUDE.md', 'AGENTS.md', 'docs/MULTI_AGENT.md']) expect(() => readFileSync(join(ROOT, f), 'utf8'), f).not.toThrow();
    expect(readFileSync(join(ROOT, 'CLAUDE.md'), 'utf8')).toContain('docs/MULTI_AGENT.md');
  });
  it('画面に版を出す場所と、再読み込みの案内の場所がある', () => {
    const html = readFileSync(join(ROOT, 'index.html'), 'utf8');
    expect(html).toContain('id="verLine"');
    expect(html).toContain('id="updateBar"');
  });
});

describe('Rivalines ニュース', () => {
  it('最新の公開記事と更新履歴が現在の版に対応する', () => {
    expect(editions()[0]?.version).toBe(pkg.version);
    for (const page of ['whatsnew.html', 'whatsnew.en.html']) {
      const html = readFileSync(join(ROOT, 'public', page), 'utf8');
      expect(html.match(/<h2 id="v([\d-]+)"/)?.[1]).toBe(pkg.version.replaceAll('.', '-'));
    }
  });
  it('記事番号は昇順で、公開済みの記事を先に置き、全言語で本文を用意する', () => {
    let previous = 0;
    let preview = false;
    for (const note of releases) {
      expect(Number.isSafeInteger(note.id) && note.id > previous).toBe(true);
      previous = note.id;
      if (note.version === null) preview = true;
      else {
        expect(preview).toBe(false);
        expect(note.version).toMatch(/^\d+\.\d+\.\d+$/);
      }
      for (const code of LANG_CODES) expect(note.text[code]?.trim(), note.id + ' ' + code).toBeTruthy();
    }
    expect(editions().every((n) => n.version !== null)).toBe(true); // PT-A-01: 公開済みの版だけ
    expect(editions().map((n) => n.id)).toEqual(
      releases
        .filter((n) => n.version !== null)
        .map((n) => n.id)
        .reverse(),
    );
  });
});
