import { rmSync } from 'node:fs';

/** Files that older versions wrote and v3 no longer uses: the traffic record (measurement stopped in v3) */
const RETIRED = ['traffic.jsonl'];

/** Remove them from the data directory (at startup). A failure is only logged: it never stops the server */
export function removeRetiredFiles(dir: string): void {
  for (const f of RETIRED) {
    try {
      rmSync(`${dir}/${f}`, { force: true });
    } catch (e) {
      console.warn(`[data] ${f} を消せませんでした:`, (e as Error).message);
    }
  }
}
