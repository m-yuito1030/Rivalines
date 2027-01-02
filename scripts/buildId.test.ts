import { describe, expect, it } from 'vitest';
import { buildJson, makeBuildId } from './buildId';
import { buildJsonPlugin } from '../vite.config';

describe('版の署名(R-53)', () => {
  it('版番号とコミットの7文字でできる', () => {
    expect(makeBuildId('3.0.0', '0a13da2')).toBe('3.0.0+0a13da2');
    expect(makeBuildId('3.0.0', '0a13da2ffff')).toBe('3.0.0+0a13da2');
  });
  it('コミットがないときは、作った時刻の36進数になる(作るたびに変わる)', () => {
    const t = Date.UTC(2027, 0, 2);
    expect(makeBuildId('3.0.0', undefined, t)).toBe('3.0.0+t' + Math.floor(t / 1000).toString(36));
    expect(makeBuildId('3.0.0', '', t)).toBe(makeBuildId('3.0.0', undefined, t));
    expect(makeBuildId('3.0.0', undefined, t + 1000)).not.toBe(makeBuildId('3.0.0', undefined, t));
  });
  it('build.json の中身は埋め込む署名と同じ', () => {
    const emitted: { fileName: string; source: string }[] = [];
    const plugin = buildJsonPlugin('3.0.0+0a13da2');
    (plugin.generateBundle as unknown as (this: unknown) => void).call({ emitFile: (f: { fileName: string; source: string }) => emitted.push(f) });
    expect(emitted).toHaveLength(1);
    expect(emitted[0].fileName).toBe('build.json');
    expect(JSON.parse(emitted[0].source).build).toBe('3.0.0+0a13da2');
    expect(buildJson('3.0.0+x', '3.0.0')).toBe('{"build":"3.0.0+x","version":"3.0.0"}');
  });
});
