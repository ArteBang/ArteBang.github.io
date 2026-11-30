// 2D vector maths and polyline lanes (screen convention: x to the right, y downwards).
// Ported from junction_lab_7.cpp. Vectors are plain {x, y} objects.

export const PI = Math.PI;

export const V2 = (x, y) => ({ x, y });
export const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
export const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
export const mul = (a, k) => ({ x: a.x * k, y: a.y * k });
export const dot = (a, b) => a.x * b.x + a.y * b.y;
export const cross = (a, b) => a.x * b.y - a.y * b.x;
export const mag = (a) => Math.sqrt(a.x * a.x + a.y * a.y);
export const unit = (a) => { const n = mag(a); return n > 1e-12 ? { x: a.x / n, y: a.y / n } : { x: 0, y: 0 }; };
export const leftOf = (d) => ({ x: d.y, y: -d.x });          // left-hand side of heading d
export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
export const wrapAngle = (a) => { a %= 2 * PI; return a < 0 ? a + 2 * PI : a; };

export function bezier(p0, p1, p2, p3, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    const a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t;
    out.push({ x: p0.x * a + p1.x * b + p2.x * c + p3.x * d, y: p0.y * a + p1.y * b + p2.y * c + p3.y * d });
  }
  return out;
}

export function arc(r, a0, a1, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const a = a0 + (a1 - a0) * i / n;
    out.push({ x: r * Math.cos(a), y: r * Math.sin(a) });
  }
  return out;
}

export function distToPolyline(p, pts) {
  let best = 1e18;
  for (let i = 0; i + 1 < pts.length; i++) {
    const ax = pts[i].x, ay = pts[i].y, bx = pts[i + 1].x - ax, by = pts[i + 1].y - ay;
    const L2 = bx * bx + by * by;
    let t = L2 > 1e-12 ? ((p.x - ax) * bx + (p.y - ay) * by) / L2 : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const dx = p.x - (ax + bx * t), dy = p.y - (ay + by * t);
    const d = Math.sqrt(dx * dx + dy * dy);
    if (d < best) best = d;
  }
  return best;
}

// Returns [t, u] if segments p-p2 and q-q2 intersect, else null.
export function segIntersect(p, p2, q, q2) {
  const r = sub(p2, p), s = sub(q2, q);
  const den = cross(r, s);
  if (Math.abs(den) < 1e-12) return null;
  const qp = sub(q, p);
  const t = cross(qp, s) / den, u = cross(qp, r) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? [t, u] : null;
}

// A lane is a polyline parameterised by arc length s.
export class Lane {
  constructor(pts) {
    this.id = 0;
    this.kind = 0;
    this.arm = -1;           // arm this lane belongs to
    this.movement = 0;       // connectors: 1 near-side turn, 2 through, 3 far-side (crossing) turn
    this.group = -1;         // signal group of a stop-line lane
    this.internal = false;   // inside the junction: being here means being committed
    this.stopLine = false;   // the lane ends at a stop / give-way line
    this.priority = 0;       // right-of-way rank at conflict points
    this.vmax = 1e9;         // curve speed limit (m/s)
    this.limit = 13.9;       // posted speed limit (m/s): 50 km/h unless set
    this.z0 = 0; this.z1 = 0; // height at the start and the end (m), for grade separation
    this.ctl = -1;           // which signal controller (interchanges have more than one)
    this.pts = pts;
    this.cum = [];
    this.length = 0;
    this.next = []; this.prev = []; this.conflicts = [];
    this.sepLen = 0;         // distance from the start until clear of sibling lanes
    this.mergeS = 1e9;       // where this lane starts running alongside the lane it merges with
  }

  // Arc-length table and curve speed limit (lateral acceleration 2.8 m/s^2).
  finalize() {
    const p = this.pts;
    this.cum = new Float64Array(p.length);
    for (let i = 1; i < p.length; i++) this.cum[i] = this.cum[i - 1] + mag(sub(p[i], p[i - 1]));
    this.length = this.cum[p.length - 1];
    let rmin = 1e9;
    for (let i = 1; i + 1 < p.length; i++) {
      const a = sub(p[i], p[i - 1]), b = sub(p[i + 1], p[i]), c = sub(p[i + 1], p[i - 1]);
      const area2 = Math.abs(cross(a, c));
      if (area2 < 1e-6) continue;
      rmin = Math.min(rmin, mag(a) * mag(b) * mag(c) / (2 * area2));
    }
    // only junction paths are real turns; a lane shift on the approach is driven at speed
    this.vmax = this.internal && rmin < 1e6 ? Math.max(3.0, Math.sqrt(2.8 * rmin)) : 1e9;
    return this;
  }

  // Point at arc length s (extrapolated beyond both ends, for drawing).
  pos(s) {
    const p = this.pts, n = p.length;
    if (s <= 0) { const d = unit(sub(p[1], p[0])); return { x: p[0].x + d.x * s, y: p[0].y + d.y * s }; }
    if (s >= this.length) { const d = unit(sub(p[n - 1], p[n - 2])); const e = s - this.length; return { x: p[n - 1].x + d.x * e, y: p[n - 1].y + d.y * e }; }
    // binary search: last i with cum[i] <= s
    const c = this.cum;
    let lo = 0, hi = n - 1;
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
    const L = c[lo + 1] - c[lo];
    const t = L > 1e-9 ? (s - c[lo]) / L : 0;
    return { x: p[lo].x + (p[lo + 1].x - p[lo].x) * t, y: p[lo].y + (p[lo + 1].y - p[lo].y) * t };
  }

  dirAt(s) {
    return unit(sub(this.pos(Math.min(s + 0.2, this.length)), this.pos(Math.max(s - 0.2, 0))));
  }

  zAt(s) { return this.z0 + (this.z1 - this.z0) * clamp(s / Math.max(this.length, 1e-9), 0, 1); }

  // Arc length of the point of this lane nearest to q, and that distance.
  project(q) {
    const p = this.pts;
    let best = 1e18, bs = 0;
    for (let i = 0; i + 1 < p.length; i++) {
      const d = sub(p[i + 1], p[i]), L2 = d.x * d.x + d.y * d.y;
      const t = L2 > 1e-12 ? clamp(((q.x - p[i].x) * d.x + (q.y - p[i].y) * d.y) / L2, 0, 1) : 0;
      const x = p[i].x + d.x * t - q.x, y = p[i].y + d.y * t - q.y, e = x * x + y * y;
      if (e < best) { best = e; bs = this.cum[i] + t * (this.cum[i + 1] - this.cum[i]); }
    }
    return [bs, Math.sqrt(best)];
  }
}

// Small, fast, seedable PRNG (sfc32) so both junctions can share one arrival stream.
export class Rng {
  constructor(seed) { this.seed(seed); }
  seed(s) {
    this.a = 0x9e3779b9 ^ s; this.b = 0x243f6a88 + s; this.c = 0xb7e15162 ^ (s * 7); this.d = 1 + s;
    for (let i = 0; i < 16; i++) this.next();
  }
  next() {
    let { a, b, c, d } = this;
    a >>>= 0; b >>>= 0; c >>>= 0; d >>>= 0;
    const t = (a + b | 0) + d | 0;
    d = d + 1 | 0;
    a = b ^ (b >>> 9);
    b = c + (c << 3) | 0;
    c = (c << 21) | (c >>> 11);
    c = c + t | 0;
    this.a = a; this.b = b; this.c = c; this.d = d;
    return (t >>> 0) / 4294967296;
  }
  uni(lo, hi) { return lo + (hi - lo) * this.next(); }
  int(lo, hi) { return lo + Math.floor(this.next() * (hi - lo + 1)); }
}
