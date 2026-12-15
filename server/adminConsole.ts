/**
 * The operator's screen in a browser. It listens on its own port, apart from the game's server, so the public entrance (nginx) never reaches it.
 * It is off unless ADMIN_UI_PORT and ADMIN_KEY are both set. Publish the port only to the machine itself or a VPN (see docs/OPERATIONS.md).
 * The key travels in a header (never a cookie), so another site cannot make the browser act for the operator.
 */
import { timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

export type AdminRun = (action: string, who: string, text: string, ip?: string) => Promise<{ ok: boolean; msg: string; data?: unknown }>;

/** Wrong keys allowed per address within a minute */
const MAX_FAILURES = 10;
const MAX_BODY = 8192;

const FILES: Record<string, [file: string, type: string]> = {
  '/': ['index.html', 'text/html'],
  '/admin.js': ['admin.js', 'text/javascript'],
  '/admin.css': ['admin.css', 'text/css'],
};

const HEADERS = {
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
};

const send = (res: ServerResponse, code: number, type: string, body: string | Buffer) => {
  res.writeHead(code, { ...HEADERS, 'content-type': `${type}; charset=utf-8` });
  res.end(body);
};
const json = (res: ServerResponse, code: number, body: unknown) => send(res, code, 'application/json', JSON.stringify(body));

const readJson = (req: IncomingMessage) =>
  new Promise<Record<string, unknown>>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) req.destroy();
      else chunks.push(c);
    });
    req.on('error', reject);
    req.on('close', () => reject(new Error('closed')));
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
      } catch (e) {
        reject(e);
      }
    });
  });

const sameKey = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

export function createAdminConsole(key: string, run: AdminRun, denied: (ip: string) => void = () => {}): Server {
  // A baseline scoped to the private console. No sampler, polling, or game-loop hook.
  let cpuBaseline = { at: process.hrtime.bigint(), usage: process.cpuUsage() };
  let lastCpuPercent: number | null = null;
  let lastCpuWindowSeconds: number | null = null;
  function diagnostics() {
    const now = process.hrtime.bigint();
    const usage = process.cpuUsage();
    const elapsedMicros = Number(now - cpuBaseline.at) / 1000;
    if (elapsedMicros >= 1_000_000) {
      const cpuMicros = usage.user - cpuBaseline.usage.user + usage.system - cpuBaseline.usage.system;
      lastCpuPercent = Math.round((cpuMicros / elapsedMicros) * 1000) / 10;
      lastCpuWindowSeconds = Math.round(elapsedMicros / 1_000_000);
      cpuBaseline = { at: now, usage };
    }
    return {
      cpuPercent: lastCpuPercent,
      cpuWindowSeconds: lastCpuWindowSeconds,
      memoryRssBytes: process.memoryUsage.rss(),
      uptimeSeconds: Math.floor(process.uptime()),
    };
  }
  const failures = new Map<string, number[]>();
  const recent = (ip: string) => (failures.get(ip) ?? []).filter((t) => Date.now() - t < 60000);
  return createServer(async (req, res) => {
    const url = req.url ?? '';
    try {
      if (req.method === 'GET' && Object.hasOwn(FILES, url)) {
        const [file, type] = FILES[url];
        return send(res, 200, type, readFileSync(new URL(`./adminUi/${file}`, import.meta.url)));
      }
      if (req.method !== 'POST' || url !== '/api/admin') return json(res, 404, { ok: false, msg: 'ありません' });
      // Only the socket's address: nothing is in front of this port, so a forwarding header could be anything
      const ip = req.socket.remoteAddress ?? '';
      if (recent(ip).length >= MAX_FAILURES) return json(res, 429, { ok: false, msg: '鍵の間違いが続いたので、1分ほど待ってください' });
      if (!key || !sameKey(String(req.headers['x-admin-key'] ?? ''), key)) {
        failures.set(ip, [...recent(ip), Date.now()]);
        denied(ip);
        return json(res, 403, { ok: false, msg: '鍵が違います' });
      }
      const b = await readJson(req);
      const action = String(b.action ?? '');
      const result = await run(action, String(b.who ?? ''), String(b.text ?? ''), ip);
      if (action === 'overview' && result.ok && result.data && typeof result.data === 'object' && !Array.isArray(result.data)) {
        return json(res, 200, { ...result, data: { ...result.data, process: diagnostics() } });
      }
      return json(res, 200, result);
    } catch {
      if (!res.destroyed) json(res, 400, { ok: false, msg: '不正なリクエスト' });
    }
  });
}
