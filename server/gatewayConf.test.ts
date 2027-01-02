import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('入口(gateway)の設定', () => {
  it('HTTPS の前段(Caddy)の後ろで、本当の接続元をX-Forwarded-Forから読む(これが無いと全員が同じ接続元になり、登録・ログイン・WebSocket の上限を全員で分け合ってしまう)', () => {
    const conf = readFileSync(new URL('../deploy/nginx.gateway.conf', import.meta.url), 'utf8');
    expect(conf).toMatch(/real_ip_header X-Forwarded-For;/);
    expect(conf).toMatch(/set_real_ip_from 172\.16\.0\.0\/12;/);
    // Only private networks are trusted (a client cannot choose its own address from the internet)
    const trusted = [...conf.matchAll(/set_real_ip_from ([^;]+);/g)].map((m) => m[1]);
    for (const t of trusted) expect(t).toMatch(/^(10\.|172\.16\.|192\.168\.)/);
    // The operator API stays closed
    expect(conf).toMatch(/location ~ \^\(\/live\)\?\/api\/admin \{ return 404; \}/);
  });
  it('旧バージョン(/v1/)は v3 で廃止した。/v1 より下はすべて入口に戻し、v1 のサーバーにはつながない。ログイン情報もデータの置き場も v1 と共有しない', () => {
    const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
    const conf = read('deploy/nginx.gateway.conf');
    expect(conf).toContain('location ^~ /v1 { absolute_redirect off; return 301 /; }');
    expect(conf).not.toMatch(/v1_up|rivalines-v1/);
    expect(read('docker-compose.vps.yml')).not.toMatch(/rivalines-link|\blink\b/);
    expect(read('docker-compose.proxy.yml')).not.toMatch(/rivalines-link|\blink\b/);
    expect(read('portal/index.html')).not.toContain('/v1/');
    // Same domain = same browser storage: the login key must be v2's own, and the same in the portal and the game
    const key = (p: string) => /const SESSION = '([^']+)'/.exec(read(p))![1];
    expect(key('portal/portal.js')).toBe(key('src/client/connection/net.ts'));
    expect(key('portal/portal.js')).not.toBe('simulator-multi-session');
    // v2 must never open v1's data
    const v2 = read('docker-compose.vps.yml');
    expect(v2).toContain('- rivalines-v2-data:/data');
    expect(v2).not.toMatch(/- rivalines-(data|shared|next):/);
  });
  it('ワールドは1つだけ。/next/ は入口に戻す。自宅の環境でも、v1 のデータは開かない', () => {
    const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
    for (const f of ['docker-compose.yml', 'docker-compose.vps.yml']) expect(read(f), f).not.toMatch(/server-next|ENV_NAME: next|SHARED_EXPORT_DIR|v2-next/);
    // v3 at home has its own copy (docs/design/v3/A-db.md 3.5): v2's volume stays as v2's backup
    expect(read('docker-compose.yml')).toContain('- v3-data:/data');
    expect(read('docker-compose.yml')).not.toContain('- v2-data:');
    expect(read('docker-compose.yml')).not.toContain('- multi-data:');
    const conf = read('deploy/nginx.gateway.conf');
    expect(conf).toContain('location /next/ { absolute_redirect off; return 302 /; }');
    expect(conf).not.toContain('server-next');
  });
  it('メンテナンス中の合図のファイルがあるあいだは、どの入口も案内のページ(503)になる', () => {
    const conf = readFileSync(new URL('../deploy/nginx.gateway.conf', import.meta.url), 'utf8');
    expect(conf).toMatch(/if \(-f \/var\/maintenance\/on\)/);
    expect(conf).toMatch(/error_page 503 \/maintenance\.html;/);
    const compose = readFileSync(new URL('../docker-compose.vps.yml', import.meta.url), 'utf8');
    expect(compose).toContain('./deploy/maintenance-state:/var/maintenance:ro');
  });
  it('接続元の IP をログに残さない。秘密のファイルとプレイヤーのデータをイメージに入れない。メールの送信に届くのはメインのサーバーだけ', () => {
    const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
    for (const f of ['deploy/nginx.gateway.conf', 'nginx.conf']) {
      expect(read(f)).toContain('access_log off;');
      expect(read(f)).toContain('error_log /dev/stderr crit;');
    }
    const ignored = read('.dockerignore').split('\n');
    for (const p of ['.env', '.env.*', 'data', 'backups']) expect(ignored).toContain(p);
    const vps = read('docker-compose.vps.yml');
    expect(vps.match(/networks: \[[^\]]*\bmail\b[^\]]*\]/g)).toEqual(['networks: [default, mail]', 'networks: [mail]']);
  });
  it('版の署名(build.json)は保存させず、ないときは 404。安全のヘッダーも付ける(R-53)', () => {
    const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
    const line = (path: string) => `location = ${path} { try_files $uri =404; add_header Cache-Control "no-store"; include /etc/nginx/conf.d/security-headers.inc; }`;
    const gateway = read('deploy/nginx.gateway.conf');
    expect(gateway).toContain(line('/build.json'));
    expect(gateway).toContain(line('/live/build.json'));
    expect(read('nginx.conf')).toContain(line('/build.json'));
    // The signature reaches the images, and the portal reads its own before portal.js
    for (const f of ['docker-compose.yml', 'docker-compose.vps.yml']) expect(read(f).match(/\$\{BUILD_COMMIT:-\}/g), f).toHaveLength(2);
    expect(read('Dockerfile').match(/ARG BUILD_COMMIT/g)).toHaveLength(3);
    const portal = read('portal/index.html');
    expect(portal.indexOf('portal-build.js')).toBeGreaterThan(-1);
    expect(portal.indexOf('portal-build.js')).toBeLessThan(portal.indexOf('portal.js"'));
  });
});
