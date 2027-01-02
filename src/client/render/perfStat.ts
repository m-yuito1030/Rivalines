/** A running average and a slowly decaying peak of a measured time (ms), shown in the debug panel. count, total and max keep every sample, for measuring scripts */
export class PerfStat {
  avg = 0;
  peak = 0;
  count = 0;
  total = 0;
  max = 0;
  /** The last sample */
  last = 0;

  add(ms: number): void {
    this.avg = this.avg * 0.9 + ms * 0.1;
    this.peak = Math.max(ms, this.peak * 0.99);
    this.count++;
    this.total += ms;
    this.max = Math.max(this.max, ms);
    this.last = ms;
  }

  /** The mean of every sample so far */
  get mean(): number {
    return this.count ? this.total / this.count : 0;
  }

  /** "average/peak" for the panel */
  text(): string {
    return `${this.avg.toFixed(1)}/${this.peak.toFixed(0)}`;
  }
}
