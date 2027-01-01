import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { removeRetiredFiles } from './retired';

const ROOT = join(__dirname, '..');
const read = (f: string) => readFileSync(join(ROOT, f), 'utf8');

describe('通信量の計測をやめた(PT-A-02)', () => {
  it('起動したとき traffic.jsonl があれば消え、ほかのファイルは残る。なくても失敗しない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ret-'));
    writeFileSync(join(dir, 'traffic.jsonl'), '{}\n');
    writeFileSync(join(dir, 'usage.json'), '{}');
    removeRetiredFiles(dir);
    expect(existsSync(join(dir, 'traffic.jsonl'))).toBe(false);
    expect(existsSync(join(dir, 'usage.json'))).toBe(true);
    expect(() => removeRetiredFiles(dir)).not.toThrow();
  });

  it('消せなくても(フォルダになっているなど)起動を止めない', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ret-'));
    mkdirSync(join(dir, 'traffic.jsonl'));
    expect(() => removeRetiredFiles(dir)).not.toThrow();
  });

  it('運営のコマンドと画面に traffic がない', () => {
    expect(read('server/index.ts')).not.toMatch(/'traffic'|TrafficMeter/);
    expect(read('server/admin.ts')).not.toMatch(/traffic/);
    expect(read('server/adminUi/admin.js')).not.toMatch(/traffic/i);
    expect(existsSync(join(ROOT, 'server/traffic.ts'))).toBe(false);
  });
});
