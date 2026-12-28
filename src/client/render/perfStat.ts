/** A running average and a slowly decaying peak of a measured time (ms), shown in the debug panel */
export class PerfStat {
  avg = 0;
  peak = 0;

  add(ms: number): void {
    this.avg = this.avg * 0.9 + ms * 0.1;
    this.peak = Math.max(ms, this.peak * 0.99);
  }

  /** "average/peak" for the panel */
  text(): string {
    return `${this.avg.toFixed(1)}/${this.peak.toFixed(0)}`;
  }
}
