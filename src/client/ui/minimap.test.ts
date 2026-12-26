import { describe, expect, it } from 'vitest';
import { minimapWindow } from './minimap';

describe('the window of the minimap', () => {
  it('never moves when it is as wide as the world, wherever the camera is', () => {
    for (const x of [0, 500, 2048, 3387, 4095]) for (const y of [0, 500, 2048, 3387, 4095]) expect(minimapWindow(x, y, 0, 0, 4096, 4096)).toBeNull();
  });

  it('is re-taken around the camera near its edge, and then stays', () => {
    expect(minimapWindow(30000, 30000, 28000, 28000, 4096, 65535)).toBeNull();
    const next = minimapWindow(32000, 30000, 28000, 28000, 4096, 65535)!;
    expect(next).toEqual({ ox: 29952, oy: 27952 });
    expect(minimapWindow(32000, 30000, next.ox, next.oy, 4096, 65535)).toBeNull();
  });

  it('stays at the edge of the world once it is there', () => {
    const edge = minimapWindow(65500, 100, 28000, 28000, 4096, 65535)!;
    expect(edge).toEqual({ ox: 65535 - 4096, oy: 0 });
    expect(minimapWindow(65530, 20, edge.ox, edge.oy, 4096, 65535)).toBeNull();
  });
});
