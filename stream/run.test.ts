// run.sh with stand-ins for the screen, the browser, the sound and ffmpeg. Nothing real is started and nothing is sent
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

const runSh = join(__dirname, 'run.sh');
const base = mkdtempSync(join(tmpdir(), 'run-sh-'));
afterAll(() => rmSync(base, { recursive: true, force: true }));

const STUBS: Record<string, string> = {
  curl: `echo '{"watch":true}'`,
  pactl: 'exit 0',
  // Each long-lived stand-in notes its number, so that the test can see none is left after run.sh ends
  Xvfb: 'echo "Xvfb $*" >>"$LOG"; echo $$ >>"$DIR/pids"; exec sleep 20',
  pulseaudio: 'echo $$ >>"$DIR/pids"; exec sleep 20',
  chromium: 'echo "chromium $*" >>"$LOG"; [ "${FAKE_CHROME_EXIT:-0}" = 1 ] && exit 0; echo $$ >>"$DIR/pids"; exec sleep 20',
  // Short waits in run.sh pass at once; the long ones (the stand-ins above, the picture check) are real
  sleep: 'case "$1" in 0*|1|2) exit 0 ;; esac; exec /bin/sleep "$@"',
  ffmpeg: `
out="\${!#}"
case " $* " in
*" -frames:v 1 "*)
  # One grey picture: all black while FAKE_FLAT=1, light and dark but always the same while FAKE_STILL=1,
  # otherwise light and dark with a number that changes every time
  n=$(( $(cat "$DIR/n" 2>/dev/null || echo 0) + 1 )); echo "$n" >"$DIR/n"
  [ "\${FAKE_STILL:-0}" = 1 ] && n=0
  if [ "\${FAKE_FLAT:-0}" = 1 ]; then head -c 970 /dev/zero >"$out"
  else { head -c 97 /dev/zero; head -c 97 /dev/zero | tr '\\0' x; echo "$n"; } >"$out"; fi
  echo "look $n" >>"$LOG" ;;
*)
  echo "encode $*" >>"$LOG"
  # Over the memory limit while sending: the kernel's count goes up and the encoder goes on
  if [ "\${FAKE_OOM:-0}" = 1 ]; then echo "oom_kill 1" >"$DIR/memory.events"; echo $$ >>"$DIR/pids"; exec sleep 20; fi
  case " $* " in *scale_vaapi*)
    # A failure in the filter, or one in sending the video that has nothing to do with the graphics chip
    [ "\${FAKE_FAIL:-}" = vaapi ] && { echo "[Parsed_scale_vaapi_2] Failed to create processing pipeline" >&2; exit 1; }
    [ "\${FAKE_FAIL:-}" = send ] && { echo "Failed to resolve hostname a.rtmps.youtube.com: Temporary failure in name resolution" >&2; exit 1; } ;;
  esac
  exit 0 ;;
esac`,
};

function run(name: string, env: Record<string, string>) {
  const dir = join(base, name);
  const bin = join(dir, 'bin');
  mkdirSync(bin, { recursive: true });
  for (const [cmd, body] of Object.entries(STUBS)) {
    writeFileSync(join(bin, cmd), `#!/usr/bin/env bash\n${body}\n`);
    chmodSync(join(bin, cmd), 0o755);
  }
  const log = join(dir, 'log');
  writeFileSync(log, '');
  writeFileSync(join(dir, 'memory.events'), 'oom 0\noom_kill 0\n');
  // Its own process group, ended as a whole afterwards, so that no stand-in is left behind.
  // Before that, a stand-in still there (and not only waiting to be collected) is reported as "left"
  const script =
    'bash "$0"; rc=$?; for p in $(cat "$DIR/pids" 2>/dev/null); do grep -qs "^State:[[:space:]]*[^Z[:space:]]" "/proc/$p/status" && echo "left $p"; done; ' +
    'trap "" TERM; kill 0; exit $rc';
  const r = spawnSync('setsid', ['bash', '-c', script, runSh], {
    env: {
      PATH: `${bin}:${process.env.PATH}`,
      DIR: dir,
      LOG: log,
      RUN_DIR: dir,
      SITE: 'http://test.invalid/',
      TEST_FILE: join(dir, 'out.mp4'),
      CHECK_EVERY: '60',
      CGROUP_DIR: dir,
      OOM_EVERY: '3',
      ...env,
    },
    encoding: 'utf8',
    timeout: 25000,
  });
  const lines = readFileSync(log, 'utf8').trim().split('\n');
  return { status: r.status, stdout: r.stdout, lines, encodes: lines.filter((l) => l.startsWith('encode ')) };
}

describe('run.sh', () => {
  it('has no process substitution, which would make wait -n return early', () => {
    expect(readFileSync(runSh, 'utf8')).not.toMatch(/<\(/);
  });

  it('starts the video once the map shows, with the colour change on the graphics chip and software drawing', () => {
    const r = run('default', {});
    expect(r.status).toBe(0);
    // Three changed pictures before ffmpeg starts
    expect(r.lines.indexOf('look 3')).toBeLessThan(r.lines.findIndex((l) => l.startsWith('encode ')));
    expect(r.encodes).toHaveLength(1);
    expect(r.encodes[0]).toContain('-vf format=bgr0,hwupload,scale_vaapi=format=nv12 ');
    const chromium = r.lines.find((l) => l.startsWith('chromium '))!;
    expect(chromium).toContain('--use-angle=swiftshader --enable-unsafe-swiftshader ');
  });

  it('starts again the way before when the graphics chip fails at once', () => {
    const r = run('fallback', { FAKE_FAIL: 'vaapi' });
    expect(r.status).toBe(0);
    expect(r.encodes).toHaveLength(2);
    expect(r.encodes[0]).toContain('scale_vaapi');
    expect(r.encodes[1]).toContain('-vf format=nv12,hwupload ');
    expect(r.stdout).toContain('今までの方法で起動し直します');
  });

  it('uses the way before from the start with VAAPI_SCALE=0, and the drawing given in ANGLE', () => {
    const r = run('old', { VAAPI_SCALE: '0', ANGLE: 'gl-egl' });
    expect(r.encodes).toHaveLength(1);
    expect(r.encodes[0]).toContain('-vf format=nv12,hwupload ');
    const chromium = r.lines.find((l) => l.startsWith('chromium '))!;
    expect(chromium).toContain('--use-angle=gl-egl ');
    expect(chromium).not.toContain('swiftshader');
  });

  it('does not switch when sending fails for another reason', () => {
    const r = run('send', { FAKE_FAIL: 'send' });
    expect(r.status).not.toBe(0);
    expect(r.encodes).toHaveLength(1);
    expect(r.encodes[0]).toContain('scale_vaapi');
    expect(r.stdout).not.toContain('今までの方法で起動し直します');
  });

  it('ends without sending anything when the screen is still one flat colour in time', () => {
    const r = run('flat', { FAKE_FLAT: '1', MAP_WAIT: '3' });
    expect(r.status).toBe(1);
    expect(r.lines.filter((l) => l.startsWith('look '))).toHaveLength(3);
    expect(r.encodes).toHaveLength(0);
    expect(r.stdout).toContain('3秒待っても画面が一色のままなので');
  });

  it('waits the whole time on a picture that does not change, then starts anyway', () => {
    const r = run('still', { FAKE_STILL: '1', MAP_WAIT: '4' });
    expect(r.status).toBe(0);
    expect(r.lines.filter((l) => l.startsWith('look '))).toHaveLength(4);
    expect(r.encodes).toHaveLength(1);
    expect(r.stdout).toContain('4秒待っても地図が映らないので');
  });

  it('ends at once when the browser stops while waiting for the map', () => {
    const r = run('chrome', { FAKE_CHROME_EXIT: '1', FAKE_FLAT: '1', MAP_WAIT: '200' });
    expect(r.status).toBe(1);
    expect(r.encodes).toHaveLength(0);
    expect(r.stdout).toContain('Chromium が終わったので');
  });

  it('ends within seconds when a process is ended for going over the memory limit, and leaves nothing behind', () => {
    const start = Date.now();
    const r = run('oom', { FAKE_OOM: '1' });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain('メモリの上限に達して、プロセスが終わらされました(0 → 1 回)');
    expect(r.stdout).toContain('止まった理由: oom');
    expect(r.stdout).not.toContain('left ');
    expect(Date.now() - start).toBeLessThan(15000);
  });

  it('ends the parts it started when it stops on its own', () => {
    const r = run('tidy', {});
    expect(r.status).toBe(0);
    expect(r.stdout).not.toContain('left ');
    expect(r.stdout).not.toContain('止まった理由');
  });

  it('says once that the memory check is off when the count cannot be read, and goes on', () => {
    const r = run('nocount', { CGROUP_DIR: '/nonexistent' });
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('上限の見張りは使えません');
    expect(r.stdout).not.toContain('止まった理由');
  });
});
