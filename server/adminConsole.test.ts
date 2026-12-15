import type { AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { createAdminConsole } from './adminConsole';

const servers: ReturnType<typeof createAdminConsole>[] = [];
afterEach(() => {
  for (const s of servers.splice(0)) s.close();
});
async function start(key = 'secret-key') {
  const calls: (string | undefined)[][] = [];
  const s = createAdminConsole(key, async (...a) => {
    calls.push(a);
    return a[0] === 'overview' ? { ok: true, msg: 'done', data: { online: 2 } } : { ok: true, msg: 'done' };
  });
  servers.push(s);
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  const post = (k: string, body: unknown = { action: 'kick', who: '#1' }) =>
    fetch(`${base}/api/admin`, { method: 'POST', headers: { 'x-admin-key': k }, body: JSON.stringify(body) });
  return { base, post, calls };
}

describe('管理画面', () => {
  it('鍵が正しいときだけ操作する', async () => {
    const { post, calls } = await start();
    expect((await post('wrong')).status).toBe(403);
    expect(calls).toEqual([]);
    expect((await post('secret-key')).status).toBe(200);
    expect(calls).toEqual([['kick', '#1', '', '127.0.0.1']]);
  });

  it('認証済みの概要だけに、管理用のプロセス計測値を添える', async () => {
    const { base, post } = await start();
    const req = { action: 'overview' };
    const unauthorized = await post('wrong', req);
    expect(unauthorized.status).toBe(403);
    expect(await unauthorized.json()).not.toHaveProperty('data');
    const overview = await (await post('secret-key', req)).json();
    expect(overview.data.online).toBe(2);
    expect(overview.data.process.memoryRssBytes).toBeGreaterThan(0);
    expect(overview.data.process.uptimeSeconds).toBeGreaterThanOrEqual(0);
    expect(overview.data.process).toHaveProperty('cpuPercent');
    expect(overview.data.process).toHaveProperty('cpuWindowSeconds');
    expect(await (await post('secret-key', { action: 'usage' })).json()).not.toHaveProperty('data');
    expect((await fetch(base + '/api/status')).status).toBe(404);
  });

  it('鍵が空なら、何を送っても操作しない', async () => {
    const { post, calls } = await start('');
    expect((await post('')).status).toBe(403);
    expect(calls).toEqual([]);
  });

  it('鍵の間違いが続くと、正しい鍵もしばらく受け付けない(総当たりを防ぐ)。正しい操作は何回でもできる', async () => {
    const { post, calls } = await start();
    for (let i = 0; i < 30; i++) expect((await post('secret-key')).status).toBe(200);
    for (let i = 0; i < 10; i++) expect((await post('wrong')).status).toBe(403);
    expect((await post('secret-key')).status).toBe(429);
    expect(calls.length).toBe(30);
  });

  it('決まったファイルだけを返し、ほかの場所は読めない', async () => {
    const { base } = await start();
    const page = await fetch(`${base}/`);
    expect(page.status).toBe(200);
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    for (const p of ['/admin.js', '/admin.css']) expect((await fetch(base + p)).status).toBe(200);
    for (const p of ['/index.ts', '/adminUi/../index.ts', '/%2e%2e/index.ts', '/constructor']) expect((await fetch(base + p)).status).toBe(404);
  });

  it('プレイヤーが書いた文章を、HTMLとして組み込まない', () => {
    expect(readFileSync(new URL('./adminUi/admin.js', import.meta.url), 'utf8')).not.toMatch(/innerHTML|insertAdjacentHTML|outerHTML|document\.write/);
  });

  it('公開の入口(nginx)は、管理画面のポートへ中継しない', () => {
    expect(readFileSync(new URL('../deploy/nginx.gateway.conf', import.meta.url), 'utf8')).not.toContain('8095');
  });
});
