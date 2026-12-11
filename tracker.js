// Greedy IoU multi-object tracker. IDs are short-term only; no identity recognition.
export function iou(a, b) {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = w * h;
  return inter ? inter / (a.w * a.h + b.w * b.h - inter) : 0;
}

export class Tracker {
  constructor(maxAgeMs = 1000) { this.maxAge = maxAgeMs; this.reset(); }
  reset() { this.tracks = []; this.nextId = 1; }

  update(dets, now) {
    this.tracks = this.tracks.filter(t => now - t.seen <= this.maxAge);
    dets = dets.filter(d => Number.isFinite(d.x) && Number.isFinite(d.y) && Number.isFinite(d.w) && Number.isFinite(d.h) && d.w > 0 && d.h > 0);
    const pairs = [];
    dets.forEach((d, i) => this.tracks.forEach(t => {
      const s = d.label === t.label ? iou(d, t) : 0;
      if (s >= 0.3) pairs.push([s, i, t]);
    }));
    pairs.sort((a, b) => b[0] - a[0]);
    const used = new Set(), done = new Set();
    for (const [, i, t] of pairs) {
      if (done.has(i) || used.has(t)) continue;
      done.add(i); used.add(t);
      Object.assign(t, dets[i], { seen: now });
      dets[i].id = t.id;
    }
    dets.forEach((d, i) => {
      if (done.has(i)) return;
      d.id = this.nextId++;
      this.tracks.push({ ...d, seen: now });
    });
    return dets;
  }
}
