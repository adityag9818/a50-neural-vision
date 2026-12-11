// Timing statistics, frame pacing and slowdown detection.
export class Perf {
  constructor() { this.reset(); }
  reset() { this.times = []; this.stamps = []; this.baseline = null; this.runs = 0; }

  add(ms, now) {
    this.runs++;
    if (this.runs <= 3) return; // warm-up runs are much slower
    this.times.push(ms);
    this.stamps.push(now);
    if (this.times.length > 90) this.times.shift();
    while (this.stamps.length && now - this.stamps[0] > 2000) this.stamps.shift();
    if (this.times.length >= 30) {
      const m = this.median();
      this.baseline = this.baseline === null ? m : Math.min(this.baseline, m);
    }
  }
  pct(p) {
    const recent = this.times.slice(-30).sort((a, b) => a - b);
    return recent.length ? recent[Math.min(recent.length - 1, Math.floor(recent.length * p))] : null;
  }
  median() { return this.pct(0.5); }
  fps() {
    const s = this.stamps;
    return s.length > 1 ? (s.length - 1) * 1000 / (s.at(-1) - s[0]) : 0;
  }
  throttled() { return this.baseline !== null && this.median() > this.baseline * 1.6; }

  // Minimum gap between inference starts: respects the mode cap and leaves the
  // main thread idle time for the UI. Waits longer when the phone is slowing down.
  interval(maxFps) {
    const m = this.median() || 0;
    return Math.max(1000 / maxFps, m * (this.throttled() ? 2 : 1.25));
  }
}
