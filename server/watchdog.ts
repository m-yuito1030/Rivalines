/**
 * Watches the server and the stream, and tells the operator through Alerts. `tick` is called every so often with the current readings.
 *
 *   slow    the world loop is behind (throttled or a long loop) for several checks in a row
 *   errors  the loop keeps failing (several errors within ten minutes)
 *   memory  the process uses more memory than the limit
 *   stream  the stream's browser (the watch page with ?stream=1) has not been connected for a while, after having been seen
 *
 * The stream check can only see that the page is not connected; whether Twitch/YouTube accepts the picture is not visible from here.
 */
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import type { Alerts } from './alerts';

export interface Reading {
  throttled: boolean;
  /** How long one loop takes (ms, smoothed) */
  loopMs: number;
  /** Errors in the loop since the start (a running total) */
  errors: number;
  rssMB: number;
  /** How many stream pages are connected now */
  streamers: number;
}

export interface Limits {
  /** A loop longer than this counts as slow (ms) */
  loopMs: number;
  /** Checks in a row before "slow" is announced */
  slowChecks: number;
  /** Errors within `errorWindowMs` that count as "keeps failing" */
  errorCount: number;
  errorWindowMs: number;
  memoryMB: number;
  /** How long the stream page may be missing (ms) */
  streamGapMs: number;
}

export const DEFAULT_LIMITS: Limits = { loopMs: 80, slowChecks: 4, errorCount: 5, errorWindowMs: 10 * 60_000, memoryMB: 2300, streamGapMs: 10 * 60_000 };

export class Watchdog {
  private slow = 0;
  private errorLog: number[] = [];
  private lastErrors = 0;
  /** The last time a stream page was connected (0 = never seen) */
  private streamAt: number;

  constructor(
    private readonly alerts: Alerts,
    private readonly limits: Limits = DEFAULT_LIMITS,
    private readonly file?: string,
    /** When the server started: the stream page needs a little time to reconnect after a restart, so the gap is counted from here at the earliest */
    private readonly bootAt = Date.now(),
  ) {
    this.streamAt = file ? readSeen(file) : 0;
  }

  tick(r: Reading, now = Date.now()): void {
    const L = this.limits;

    // Slow
    if (r.throttled || r.loopMs > L.loopMs) this.slow++;
    else this.slow = 0;
    if (this.slow >= L.slowChecks) this.alerts.raise('slow', `サーバーが重くなっています(1回の処理 ${Math.round(r.loopMs)}ミリ秒${r.throttled ? '、処理を間引き中' : ''})`, now);
    else if (this.slow === 0) this.alerts.clear('slow', 'サーバーの重さが戻りました');

    // Errors
    if (r.errors > this.lastErrors) for (let i = 0; i < r.errors - this.lastErrors; i++) this.errorLog.push(now);
    this.lastErrors = r.errors;
    this.errorLog = this.errorLog.filter((t) => now - t <= L.errorWindowMs);
    if (this.errorLog.length >= L.errorCount)
      this.alerts.raise('errors', `サーバーの処理でエラーが続いています(${Math.round(L.errorWindowMs / 60_000)}分で ${this.errorLog.length}回)。ログを見てください`, now);
    else if (this.errorLog.length === 0) this.alerts.clear('errors', 'エラーは出なくなりました');

    // Memory
    if (r.rssMB > L.memoryMB) this.alerts.raise('memory', `サーバーのメモリが多くなっています(${Math.round(r.rssMB)}MB)`, now);
    else if (r.rssMB < L.memoryMB * 0.9) this.alerts.clear('memory', 'メモリの使い方が戻りました');

    // Stream
    if (r.streamers > 0) {
      if (now - this.streamAt > 5 * 60_000) this.remember(now);
      this.streamAt = now;
      this.alerts.clear('stream', '配信の画面がつながりました');
    } else if (this.streamAt > 0) {
      const gap = now - Math.max(this.streamAt, this.bootAt);
      // Missing for a whole day: it was stopped on purpose. Forget it, so that nothing is announced until the stream is seen again
      if (now - this.streamAt > 24 * 3600_000) this.streamAt = 0;
      else if (gap > L.streamGapMs)
        this.alerts.raise(
          'stream',
          `配信の画面が ${Math.round(gap / 60_000)}分以上つながっていません。自宅サーバーの配信が止まっている可能性があります(docker logs rivalines-stream)`,
          now,
        );
    }
  }

  private remember(now: number): void {
    if (!this.file) return;
    try {
      writeFileSync(`${this.file}.tmp`, String(now), { mode: 0o600 });
      renameSync(`${this.file}.tmp`, this.file);
    } catch {
      // not being able to remember only means no notice after a restart while the stream is down
    }
  }
}

function readSeen(file: string): number {
  try {
    const n = Number(readFileSync(file, 'utf8'));
    return Number.isFinite(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}
