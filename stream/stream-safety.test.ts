// The stream keys live in the streaming processes' arguments and variables. No script in stream/ or tools/ may read them.
// This file lists the forbidden commands, so it does not check itself. Documents (*.md) are not checked either.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const root = join(__dirname, '..');
const self = join(__dirname, 'stream-safety.test.ts');

const FORBIDDEN: [string, RegExp][] = [
  ['process arguments file', /cmdline/],
  ['process variables file', /\benviron\b/],
  ['ps aux', /\bps\s+-?[a-z]*aux/],
  ['ps -ef', /\bps\s+(-\S+\s+)*-[a-zA-Z]*f\b/],
  ['ps with the args or command column', /\bps\b[^\n]*\s-[a-zA-Z]*o\b[^\n]*\b(args|command|cmd)\b/],
  ['top with the arguments shown', /\btop\b[^\n]*\s-[a-zA-Z]*c\b/],
  ['pkill -f', /\bpkill\b[^\n]*\s-[a-zA-Z]*f\b/],
  ['pgrep -f', /\bpgrep\b[^\n]*\s-[a-zA-Z]*f\b/],
  ['docker inspect', /\bdocker\s+(container\s+)?inspect\b/],
  ['docker compose config', /\bcompose\b[^\n]*\sconfig\b/],
  ['exec … env', /\bexec\b[^\n]*\s(env|printenv)\b/],
];

const SCRIPT = /\.(sh|mjs|cjs|ts)$/;

function scripts(dir: string): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name !== 'node_modules' && !e.name.startsWith('.')) out.push(...scripts(p));
    } else if (SCRIPT.test(e.name) && p !== self) out.push(p);
  }
  return out;
}

function findForbidden(text: string): string[] {
  const hits: string[] = [];
  text.split('\n').forEach((line, i) => {
    for (const [label, re] of FORBIDDEN) if (re.test(line)) hits.push(`${i + 1}: ${label}`);
  });
  return hits;
}

describe('stream keys are never read', () => {
  it('finds the forbidden commands', () => {
    const samples = [
      'cat /proc/1/cmdline',
      'tr "\\0" "\\n" </proc/$pid/environ',
      'ps aux | grep x',
      'ps -ef',
      'ps -eo pid,args',
      'ps -o pid= -o command=',
      'top -b -c -n 1',
      'pkill -f chromium',
      'pgrep -af ffmpeg',
      'docker inspect rivalines-stream',
      'docker container inspect x',
      'docker compose config',
      'docker compose -f compose.yml config',
      'docker exec rivalines-stream env',
      'docker exec -it x printenv',
    ];
    for (const s of samples) expect(findForbidden(s), s).not.toEqual([]);
    const fine = [
      '#!/usr/bin/env bash',
      'docker ps',
      'kill "$pid"',
      'read -r line <"$d/status"',
      'docker exec rivalines-stream measure.sh',
      'const env = process.env.FINAL;',
      'top: 10px',
    ];
    for (const s of fine) expect(findForbidden(s), s).toEqual([]);
  });

  it('no script in stream/ or tools/ uses them', () => {
    const files = [...scripts(join(root, 'stream')), ...scripts(join(root, 'tools'))];
    expect(files.length).toBeGreaterThan(0);
    const bad: string[] = [];
    for (const f of files) for (const h of findForbidden(readFileSync(f, 'utf8'))) bad.push(`${relative(root, f)}:${h}`);
    expect(bad).toEqual([]);
  });
});

describe('stream scripts', () => {
  it.each(['run.sh', 'measure.sh'])('%s parses', (name) => {
    execFileSync('bash', ['-n', join(__dirname, name)]);
  });

  const dir = mkdtempSync(join(tmpdir(), 'measure-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('measure.sh prints one line of JSON from the cgroup and the process status', () => {
    const cg = join(dir, 'cg');
    const proc = join(dir, 'proc');
    mkdirSync(cg);
    writeFileSync(join(cg, 'cpu.stat'), 'usage_usec 5000\nuser_usec 4000\n');
    writeFileSync(join(cg, 'memory.stat'), 'anon 104857600\nfile 999\nshmem 52428800\n');
    writeFileSync(join(cg, 'memory.events'), 'low 0\noom 3\noom_kill 2\n');
    const add = (pid: number, stat: string, status: string, fds: string[]) => {
      const d = join(proc, String(pid));
      mkdirSync(join(d, 'fd'), { recursive: true });
      writeFileSync(join(d, 'stat'), stat + '\n');
      writeFileSync(join(d, 'status'), status);
      fds.forEach((t, i) => symlinkSync(t, join(d, 'fd', String(i))));
    };
    // A name with spaces and brackets, as Chromium's helpers have
    add(10, '10 (chromium (gpu) x) S 1 1 1 0 -1 0 0 0 0 0 300 200 0 0', 'Name:\tchromium x\nPPid:\t1\nRssAnon:\t  1000 kB\nRssShmem:\t   500 kB\n', [
      '/memfd:a (deleted)',
      '/memfd:b',
      '/dev/null',
    ]);
    // No memory lines, as for a process that has ended
    // No fd folder, as for a process that ended while being looked at or one that cannot be read
    add(12, '12 (gone) S 1 1 1 0 -1 0 0 0 0 0 0 0 0 0', 'Name:\tgone\nPPid:\t1\n', []);
    rmSync(join(proc, '12', 'fd'), { recursive: true });
    add(11, '11 (Xvfb) S 1 1 1 0 -1 0 0 0 0 0 1 2 0 0', 'Name:\tXvfb\nPPid:\t1\n', []);

    const out = execFileSync('bash', [join(__dirname, 'measure.sh')], {
      env: { PATH: process.env.PATH, CGROUP_DIR: cg, PROC_DIR: proc, MEASURE_SECONDS: '0' },
      encoding: 'utf8',
    });
    expect(out.trim().split('\n')).toHaveLength(1);
    const r = JSON.parse(out);
    expect(r.mem).toEqual({
      anon: 104857600,
      shmem: 52428800,
      file: 999,
      anon_shmem: 157286400,
      anon_shmem_mib: 150,
    });
    expect(r.oom_kill).toBe(2);
    expect(r.memfd).toBe(2);
    expect(Array.isArray(r.tmpfs)).toBe(true);
    const hz = Number(execFileSync('getconf', ['CLK_TCK'], { encoding: 'utf8' }));
    expect(r.procs).toEqual([
      { pid: 10, ppid: 1, name: 'chromium x', rss_anon_kb: 1000, rss_shmem_kb: 500, cpu_s: 500 / hz, cpu_pct: 0, memfd: 2 },
      { pid: 11, ppid: 1, name: 'Xvfb', rss_anon_kb: 0, rss_shmem_kb: 0, cpu_s: Number((3 / hz).toFixed(2)), cpu_pct: 0, memfd: 0 },
      { pid: 12, ppid: 1, name: 'gone', rss_anon_kb: 0, rss_shmem_kb: 0, cpu_s: 0, cpu_pct: 0, memfd: 0 },
    ]);
  });
});

describe('test container', () => {
  it('never takes the stream name and sends nothing', () => {
    const text = readFileSync(join(__dirname, 'compose.test.yml'), 'utf8');
    expect(text).toMatch(/^name: rivalines-stream-test$/m);
    expect(text).toMatch(/^ {4}container_name: rivalines-stream-test$/m);
    expect(text).toMatch(/YOUTUBE_STREAM_KEY: ""/);
    expect(text).toMatch(/TWITCH_STREAM_KEY: ""/);
    expect(text).toMatch(/TEST_FILE: /);
  });

  it('keeps fixed values in compose.yml, which set-key.sh recreates the stream from', () => {
    const text = readFileSync(join(__dirname, 'compose.yml'), 'utf8');
    expect(text).toMatch(/^name: rivalines-stream$/m);
    expect(text).toMatch(/^ {4}container_name: rivalines-stream$/m);
    expect(text).toMatch(/^ {4}restart: unless-stopped$/m);
    expect(text).toMatch(/^ {4}mem_limit: 2g$/m);
    // Only the path of the key file (there from before) may come from a STREAM_ variable
    expect(text.match(/\$\{STREAM_\w*/g)).toEqual(['${STREAM_ENV']);
  });

  it('test.sh always uses the test project', () => {
    const text = readFileSync(join(__dirname, 'test.sh'), 'utf8');
    expect(text).toContain('cd "$(dirname "$0")" && exec docker compose -p rivalines-stream-test -f compose.yml -f compose.test.yml "$@"');
    execFileSync('bash', ['-n', join(__dirname, 'test.sh')]);
  });
});
