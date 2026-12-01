// Procedural aerial-photo scenery, computed pixel by pixel. Ported from the
// `photo::Scene` renderer of junction_lab_7.cpp. Runs in a Web Worker.
// The image is drawn in the canonical (left-hand traffic) frame; right-hand
// traffic flips it horizontally together with everything else on the panel.

import { V2, add, sub, mul, mag, unit, leftOf, dot, cross, bezier, arc, distToPolyline, Lane, Rng, PI, clamp } from "./geom.js?v=7d8";
import { LaneKind as K, armDir } from "./network.js?v=7d8";
import { mk, mix, mulc, rgbi, clamp01, sstep, rnd, fbm, Img, sdSeg, sdBoxSeg, sdRoundBox,
         insidePoly, sdPoly, drawVehicleInto } from "./paint.js?v=7d8";

export const SUNX = 0.45, SUNY = 0.55;   // shadow offset per metre of height (sun to the upper left)

function polyLane(pts) { return new Lane(pts).finalize(); }

function convexHull(P) {
  P = P.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (P.length < 3) return P;
  const H = [];
  for (const p of P) { while (H.length >= 2 && cross(sub(H[H.length - 1], H[H.length - 2]), sub(p, H[H.length - 2])) <= 0) H.pop(); H.push(p); }
  for (let i = P.length - 2, t = H.length + 1; i >= 0; i--) {
    const p = P[i];
    while (H.length >= t && cross(sub(H[H.length - 1], H[H.length - 2]), sub(p, H[H.length - 2])) <= 0) H.pop();
    H.push(p);
  }
  H.pop();
  return H;
}

// Asphalt outline of the signalised junction: four kerb returns between arms.
export function junctionOutline(N, grow) {
  const ring = [], w = N.laneW, n = N.signalLanes || 1;
  for (let a = 0; a < 4; a++) {
    const b = (a + 1) % 4, ua = armDir(a), ub = armDir(b);
    const kinA = leftOf(mul(ua, -1)), koutB = leftOf(ub);
    const ea = (n + 1) * w + 0.2 + grow, eb = n * w + 0.2 + grow;
    const E1 = add(mul(ua, N.stopR), mul(kinA, ea)), E2 = add(mul(ub, N.stopR), mul(koutB, eb)), C = add(mul(kinA, ea), mul(koutB, eb));
    ring.push(...bezier(E1, add(E1, mul(sub(C, E1), 0.55)), add(E2, mul(sub(C, E2), 0.55)), E2, 12));
  }
  return ring;
}

// Where the highway embankment stops at the bridge: an abutment wall across the deck, then
// wing walls splaying out along the side slopes.
const DECK_Y = (N) => N.ic.deckY ?? 1.5 + 3 * N.laneW + 1.4;
export const deckPx = (N, k) => Math.round((2 * Math.max(N.ic.XB, DECK_Y(N)) + 2) * k);   // deck image size
function wingXOf(N, py) { return N.ic.XB + 0.7 * Math.max(0, Math.abs(py) - DECK_Y(N)); }
// Roundabout rings: the flat roundabout's one at the centre, or the two of a dumbbell interchange.
function ringsOf(N) {
  if (N.rings) return N.rings;
  // (a turbo's halves have their own centres: cOf(p) is the centre of the half p is in)
  if (N.roundabout) return [{ c: V2(0, 0), cOf: N.ringCentre, ringOut: N.ringOut, apronR: N.apronR, islandR: N.islandR }];
  return null;
}
const smin = (a, b, r) => { const h = Math.max(r - Math.abs(a - b), 0) / r; return Math.min(a, b) - h * h * r / 4; };

// distance from a flat roundabout's centre (a turbo: from the centre of the half p is in)
const ringDist = (N, p) => (N.ringCentre ? mag(sub(p, N.ringCentre(p))) : mag(p));
// a full circle of radius r round the ring's centre, as one or (a turbo) two polylines, each
// half round its own centre, so no line jumps across the step between them
function ringCircle(N, r, n) {
  if (N.type !== "turbo") return [arc(r, 0, 2 * PI, n)];
  const uE = armDir(1), thE = Math.atan2(uE.y, uE.x), C = N.ringCentre;
  return [[thE - PI, thE], [thE, thE + PI]].map(([a0, a1]) => {
    const c = C(V2(Math.cos((a0 + a1) / 2), Math.sin((a0 + a1) / 2)));
    return arc(r, a0, a1, n / 2).map((p) => add(p, c));
  });
}
function roadDist(N, p) {   // clearance from any paved surface (m)
  let d = 1e9;
  if (N.interchange) {   // (embankments: about 2 m of slope per metre of height)
    for (const L of N.lanes) {
      if (L.bb && (p.x < L.bb[0] - 40 || p.x > L.bb[2] + 40 || p.y < L.bb[1] - 40 || p.y > L.bb[3] + 40)) continue;
      d = Math.min(d, distToPolyline(p, L.pts) - N.laneW / 2 - 1.5 - 2 * Math.max(L.z0, L.z1));
    }
    if (N.rings) for (const g of N.rings) d = Math.min(d, mag(sub(p, g.c)) - g.ringOut - 2);
    return d;
  }
  for (const L of N.lanes) d = Math.min(d, distToPolyline(p, L.pts) - N.laneW / 2 - 0.5);
  if (N.roundabout) d = Math.min(d, ringDist(N, p) - (N.ringOut + 0.5));
  else d = Math.min(d, Math.max(Math.abs(p.x), Math.abs(p.y)) - N.stopR - 1);
  return d;
}

class Scene {
  constructor(N, k, W, lhalf) {
    this.N = N; this.k = k; this.W = W; this.half = W / (2 * k);
    this.lhalf = lhalf || this.half;   // extent of the layout (shared by a coarse and a fine image)
    const n = W * W;
    this.asph = new Float32Array(n).fill(1e9); this.centre = new Float32Array(n).fill(1e9); this.path = new Float32Array(n).fill(1e9);
    this.shadow = new Float32Array(n); this.ao = new Float32Array(n);
    this.treeH = new Float32Array(n).fill(-1e9); this.treeId = new Int32Array(n).fill(-1);
    this.paint = new Img(W, W); this.out = new Img(W, W);
    this.paths = []; this.ramps = []; this.psegs = []; this.ptris = [];
    this.trees = []; this.palms = []; this.bldgs = []; this.lots = []; this.parked = [];
    this.R = new Rng(N.roundabout ? 1201 : 907);
  }
  wx(x) { return (x + 0.5 - this.W / 2) / this.k; }
  toPx(p) { return V2(p.x * this.k + this.W / 2, p.y * this.k + this.W / 2); }

  box(lo, hi, f) {
    const k = this.k, W = this.W;
    const x0 = Math.max(0, Math.floor(lo.x * k + W / 2)), x1 = Math.min(W - 1, Math.ceil(hi.x * k + W / 2));
    const y0 = Math.max(0, Math.floor(lo.y * k + W / 2)), y1 = Math.min(W - 1, Math.ceil(hi.y * k + W / 2));
    for (let y = y0; y <= y1; y++) { const py = this.wx(y); for (let x = x0; x <= x1; x++) f(x, y, this.wx(x), py, y * W + x); }
  }
  static bounds(P, pad) {
    let lx = 1e18, ly = 1e18, hx = -1e18, hy = -1e18;
    for (const p of P) { lx = Math.min(lx, p.x); ly = Math.min(ly, p.y); hx = Math.max(hx, p.x); hy = Math.max(hy, p.y); }
    return [V2(lx - pad, ly - pad), V2(hx + pad, hy + pad)];
  }

  fillMask(buf, poly, val) {   // max-combine an anti-aliased polygon (3x3 supersampled)
    const [lo, hi] = Scene.bounds(poly, 0.5), k = this.k;
    this.box(lo, hi, (x, y, px, py, id) => {
      let inn = 0;
      for (let sy = 0; sy < 3; sy++) for (let sx = 0; sx < 3; sx++)
        if (insidePoly(px + (sx - 1) / (3 * k), py + (sy - 1) / (3 * k), poly)) inn++;
      buf[id] = Math.max(buf[id], val * inn / 9);
    });
  }

  blur(buf, r, passes) {   // repeated box blur ~ gaussian
    const W = this.W, tmp = new Float32Array(buf.length);
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
        let s = 0, n = 0;
        for (let dx = -r; dx <= r; dx++) { const xx = x + dx; if (xx >= 0 && xx < W) { s += buf[y * W + xx]; n++; } }
        tmp[y * W + x] = s / n;
      }
      for (let y = 0; y < W; y++) for (let x = 0; x < W; x++) {
        let s = 0, n = 0;
        for (let dy = -r; dy <= r; dy++) { const yy = y + dy; if (yy >= 0 && yy < W) { s += tmp[yy * W + x]; n++; } }
        buf[y * W + x] = s / n;
      }
    }
  }

  paintPoly(pts, off, width, c, dash = 0, gap = 0, alpha = 0.95) {
    const q = pts.map((p, i) => { const d = unit(sub(pts[Math.min(i + 1, pts.length - 1)], pts[i > 0 ? i - 1 : 0])); return add(p, mul(leftOf(d), off)); });
    const t = polyLane(q), step = dash > 0 ? dash + gap : 1;
    for (let s = 0; s < t.length; s += step) {
      const e = Math.min(s + (dash > 0 ? dash : 1.02), t.length);
      if (e - s > 0.05) this.psegs.push({ a: t.pos(s), b: t.pos(e), hw: width / 2, c, alpha });
    }
  }
  seg(a, b, width, c, alpha = 0.95) { this.psegs.push({ a, b, hw: width / 2, c, alpha }); }
  tri(a, b, c, col, alpha = 0.95) { this.ptris.push({ P: [a, b, c], col, alpha }); }

  // ---- where everything goes
  layout(nCarLooks) {
    const N = this.N, R = this.R, w = N.laneW, half = this.lhalf, far = half * 1.6;
    const IC = !!N.interchange;
    if (IC) {   // pavements along the cross street, outside the terminals
      for (const sx of [-1, 1]) for (const sy of [-1, 1])
        this.paths.push([V2(sx * (2 * w + 2.6), sy * (N.ic.walkFrom ?? N.ic.Yt + N.ic.sR + 14)), V2(sx * (2 * w + 2.6), sy * far)]);
    } else if (!N.roundabout) {
      const nl = N.signalLanes || 1, r0 = N.stopR + 2.6, inOff = (nl + 1) * w + 2.6, outOff = nl * w + 2.6;
      for (let a = 0; a < 4; a++) {
        const u = armDir(a), kin = leftOf(mul(u, -1)), kout = leftOf(u);
        this.paths.push([add(mul(u, r0), mul(kin, inOff)), add(mul(u, far), mul(kin, inOff))]);
        this.paths.push([add(mul(u, r0), mul(kout, outOff)), add(mul(u, far), mul(kout, outOff))]);
        const ub = armDir((a + 1) % 4), koutB = leftOf(ub);
        const P0 = add(mul(u, r0), mul(kin, inOff)), P3 = add(mul(ub, r0), mul(koutB, outOff)), C = add(mul(kin, inOff), mul(koutB, outOff));
        this.paths.push(bezier(P0, add(P0, mul(sub(C, P0), 0.55)), add(P3, mul(sub(C, P3), 0.55)), P3, 14));
        this.ramps.push({ a: add(mul(u, r0), mul(kin, inOff - 2.6)), b: add(mul(u, r0), mul(kin, inOff)), hw: 1.5 });
        this.ramps.push({ a: add(mul(u, r0), mul(kout, outOff - 2.6)), b: add(mul(u, r0), mul(kout, outOff)), hw: 1.5 });
      }
    } else {
      const multi = N.type !== "roundabout";
      const rr = N.ringOut + 3.4, off = (multi ? 2 * w : w) + 2.6;
      this.paths.push(arc(rr, 0, 2 * PI, 120));
      for (let a = 0; a < 4; a++) {
        const u = armDir(a), kin = leftOf(mul(u, -1)), kout = leftOf(u);
        const r0 = Math.sqrt(Math.max(0, rr * rr - off * off)), rz = N.stopR + 4.4;
        this.paths.push([add(mul(u, r0), mul(kin, off)), add(mul(u, far), mul(kin, off))]);
        this.paths.push([add(mul(u, r0), mul(kout, off)), add(mul(u, far), mul(kout, off))]);
        this.ramps.push({ a: add(mul(u, rz), mul(kin, off - 2.6)), b: add(mul(u, rz), mul(kin, off)), hw: 1.4 });
        this.ramps.push({ a: add(mul(u, rz), mul(kout, off - 2.6)), b: add(mul(u, rz), mul(kout, off)), hw: 1.4 });
      }
    }
    const items = [];
    const isFree = (p, r) => {
      if (roadDist(N, p) < r + 1) return false;
      for (const P of this.paths) if (distToPolyline(p, P) < r + 1.2) return false;
      for (const it of items) if (mag(sub(p, it.p)) < r + it.r) return false;
      return Math.abs(p.x) < half + 10 && Math.abs(p.y) < half + 10;
    };
    let lot = false;
    // (flat junction: the density of the old 160 m square, over the whole layout)
    const fa = IC ? 1 : (half / 80) ** 2;
    const nB = IC ? 40 : Math.round(9 * fa), nT = IC ? 1000 : Math.round(150 * fa), nG = IC ? 70 : Math.round(11 * fa);
    for (let tries = 0, built = 0; tries < (IC ? 6000 : 600 * fa) && built < nB; tries++) {
      const terrace = R.next() < 0.55;
      let bw = terrace ? 6.5 * R.int(5, 9) : R.uni(10, 24), bh = terrace ? 15 : R.uni(10, 20);
      if (terrace && R.next() < 0.5) [bw, bh] = [bh, bw];
      const c = V2(R.uni(-half, half), R.uni(-half, half));
      const r = 0.5 * Math.hypot(bw, bh) + 1.5;
      if (!isFree(c, r)) continue;
      items.push({ p: c, r });
      built++;
      if ((!lot || (IC && R.next() < 0.15)) && !terrace && bw > 15) {
        const lh = Math.max(bh, 10.5);
        this.lots.push({ c, w: bw, h: lh });
        for (let row = 0; row < 2; row++) {
          const y0 = row === 0 ? -lh / 2 : lh / 2 - 5;
          for (let x = -bw / 2 + 0.5; x + 2.5 <= bw / 2; x += 2.5)
            if (R.next() < 0.65)
              this.parked.push({ c: add(c, V2(x + 1.25, y0 + 2.5 + R.uni(-0.2, 0.2))), ang: (row === 0 ? 0.5 : 1.5) * PI + R.uni(-0.05, 0.05), look: R.int(0, nCarLooks - 1) });
        }
        lot = true;
        continue;
      }
      const B = { c, w: bw, h: bh, height: terrace ? R.uni(6, 8) : R.uni(4, 14), kind: terrace ? 4 : R.int(0, 3), ac: [] };
      const units = B.kind === 3 ? R.int(2, 5) : 0;
      for (let i = 0; i < units; i++) B.ac.push(add(c, V2(R.uni(-bw / 3, bw / 3), R.uni(-bh / 3, bh / 3))));
      this.bldgs.push(B);
    }
    for (let a = 0; a < 4; a++) {   // palms along the verges
      if (IC && a % 2) continue;   // (not along the highway)
      const u = armDir(a);
      for (let side = -1; side <= 1; side += 2) {
        const kk = mul(leftOf(u), side);
        const nl = N.roundabout ? 1 : N.signalLanes || 1;
        const off = IC ? 2 * w + 1.4 : !N.roundabout && side < 0 ? (nl + 1) * w + 1.4 : nl * w + 1.4;
        for (let s = (IC ? (N.ic.walkFrom ?? N.ic.Yt + N.ic.sR + 14) + 4 : N.stopR + 16) + R.uni(0, 6); s < Math.min(far, half + 10); s += R.uni(11, 16)) {
          const p = add(mul(u, s), mul(kk, off));
          if (items.some((it) => mag(sub(p, it.p)) < it.r + 2) || roadDist(N, p) < 0.6) continue;
          this.palms.push({ p, r: R.uni(2.4, 3.1), rot: R.uni(0, 2 * PI), height: R.uni(6, 9), n: R.int(8, 10) });
          items.push({ p, r: 2 });
        }
      }
    }
    for (const g of ringsOf(N) || []) {   // palms on the central island
      const gr = g.islandR;
      this.palms.push({ p: g.c, r: 3.6, rot: R.uni(0, 2 * PI), height: 9, n: 10 });
      const np = gr > 10 ? 6 : 4;
      for (let i = 0; i < np; i++) {
        const a = 2 * PI * i / np + 0.4, r = gr * 0.75;
        this.palms.push({ p: add(g.c, V2(r * Math.cos(a), r * Math.sin(a))), r: R.uni(2.4, 3.1), rot: R.uni(0, 2 * PI), height: R.uni(5, 8), n: R.int(8, 10) });
      }
    }
    const groves = [];   // trees grow in clumps
    for (let i = 0; i < nG; i++) groves.push(V2(R.uni(-half, half), R.uni(-half, half)));
    for (let tries = 0, planted = 0; tries < (IC ? 20000 : 3000 * fa) && planted < nT; tries++) {
      const r = R.uni(2.2, 5.8);
      const p = R.next() < 0.65 ? add(groves[R.int(0, groves.length - 1)], mul(V2(R.uni(-1, 1), R.uni(-1, 1)), R.uni(0, 22)))
                                : V2(R.uni(-half - 5, half + 5), R.uni(-half - 5, half + 5));
      if (!isFree(p, r * 0.8)) continue;
      const t = { c: [], r: [], base: null };
      const n = R.int(6, 11);
      for (let i = 0; i < n; i++) {
        const ang = R.uni(0, 2 * PI), d = R.uni(0, r * 0.55);
        t.c.push(add(p, mul(V2(Math.cos(ang), Math.sin(ang)), d)));
        t.r.push(r * R.uni(0.42, 0.62));
      }
      const f = R.uni(0.82, 1.15);
      t.base = mk(0.16 * f * R.uni(0.9, 1.15), 0.27 * f, 0.12 * f * R.uni(0.85, 1.1));
      this.trees.push(t);
      items.push({ p, r: r * 0.8 });
      planted++;
    }
  }

  // ---- road paint
  markings() {
    if (this.N.interchange) return this.N.type.startsWith("diamond") ? this.markingsIC() : this.markingsLanes();
    const N = this.N, w = N.laneW, far = this.half * 1.6;
    const white = mk(0.90, 0.90, 0.86), yellow = mk(0.86, 0.69, 0.17);
    for (const L of N.lanes) {
      const kerbSide = N.inboundLanes ? !!L.kerbLane
        : L.kind === K.INBOUND || L.kind === K.OUTBOUND || (L.kind === K.APPROACH && L.group % 2 === 0);
      if (kerbSide) this.paintPoly(L.pts, w / 2 - 0.25, 0.15, yellow, 0, 0, 0.9);
    }
    for (let a = 0; a < 4; a++) {
      const u = armDir(a), kin = leftOf(mul(u, -1));
      if (!N.roundabout) {
        this.seg(add(mul(u, N.stopR), mul(kin, 0.15)), add(mul(u, N.pocketR), mul(kin, 0.15)), 0.12, white);
        this.seg(sub(mul(u, N.stopR), mul(kin, 0.15)), sub(mul(u, N.pocketR), mul(kin, 0.15)), 0.12, white);
        this.paintPoly([mul(u, N.pocketR), mul(u, far)], 0, 0.12, white, 3, 5);
        this.paintPoly([add(mul(u, N.stopR), mul(kin, w)), add(mul(u, N.pocketR - N.taper), mul(kin, w))], 0, 0.12, white, 2, 2);
        const nl = N.signalLanes || 1;
        for (let j = 1; j < nl; j++) {   // lane lines on wider roads
          this.paintPoly([add(mul(u, N.stopR), mul(kin, (j + 1) * w)), add(mul(u, N.pocketR - N.taper), mul(kin, (j + 1) * w))], 0, 0.12, white, 3, 3);
          this.paintPoly([add(mul(u, N.pocketR), mul(kin, j * w)), add(mul(u, far), mul(kin, j * w))], 0, 0.12, white, 3, 5);
          this.paintPoly([add(mul(u, N.stopR + 6), mul(leftOf(u), j * w)), add(mul(u, far), mul(leftOf(u), j * w))], 0, 0.12, white, 3, 5);
        }
        for (let off = -nl * w + 0.4; off < (nl + 1) * w - 0.3; off += 1) this.seg(add(mul(u, N.stopR + 1.2), mul(kin, off)), add(mul(u, N.stopR + 4), mul(kin, off)), 0.5, white);
      } else {
        const multi = N.type !== "roundabout", twoOut = multi && (N.type === "roundabout2" || a % 2 === 1);
        if (!multi) this.paintPoly([mul(u, N.stopR + 7), mul(u, far)], 0, 0.12, white, 3, 5);
        else {   // flared approach (and two-lane exit): solid centre line, dashed lane lines
          const end = Math.max(N.pocketR, twoOut ? N.stopR + 34 : 0);
          this.seg(add(mul(u, N.stopR + 7), mul(kin, 0.15)), add(mul(u, end), mul(kin, 0.15)), 0.12, white);
          this.seg(sub(mul(u, N.stopR + 7), mul(kin, 0.15)), sub(mul(u, end), mul(kin, 0.15)), 0.12, white);
          this.paintPoly([mul(u, end), mul(u, far)], 0, 0.12, white, 3, 5);
          this.paintPoly([add(mul(u, N.stopR + 7), mul(kin, w)), add(mul(u, N.pocketR - N.taper), mul(kin, w))], 0, 0.12, white, 2, 2);
          if (twoOut) this.paintPoly([sub(mul(u, N.stopR + 7), mul(kin, w)), sub(mul(u, N.stopR + 34 - N.taper), mul(kin, w))], 0, 0.12, white, 2, 2);
        }
        const inW = multi ? 2 * w : w, outW = twoOut ? 2 * w : w;
        for (let off = -outW + 0.4; off < inW - 0.3; off += 1) this.seg(add(mul(u, N.stopR + 3), mul(kin, off)), add(mul(u, N.stopR + 5.8), mul(kin, off)), 0.5, white);
        const side = leftOf(u);
        const tip = mul(u, N.stopR + 2.5), b1 = add(mul(u, N.ringOut + 0.3), mul(side, 0.9)), b2 = sub(mul(u, N.ringOut + 0.3), mul(side, 0.9));
        this.seg(tip, b1, 0.12, white); this.seg(tip, b2, 0.12, white); this.seg(b1, b2, 0.12, white);
        for (let t = 0.2; t < 1; t += 0.2) this.seg(add(tip, mul(sub(b1, tip), t)), add(tip, mul(sub(b2, tip), Math.min(1, t + 0.15))), 0.12, white);
      }
    }
    for (const L of N.lanes) {
      if (!L.stopLine || L.major) continue;   // (the priority road has no line)
      const p = L.pts[L.pts.length - 1], d = L.dirAt(L.length), n = mul(leftOf(d), w / 2 - 0.1);
      if (N.roundabout) { for (let f = -0.95; f < 0.9; f += 0.5) this.seg(add(p, mul(n, f)), add(p, mul(n, f + 0.3)), 0.4, white); continue; }
      this.seg(add(p, n), sub(p, n), 0.45, white);
      const s = L.length - 9, q = L.pos(s), dd = L.dirAt(s), nn = leftOf(dd);
      const pocket = L.group % 2 === 1;
      this.seg(sub(q, mul(dd, 2.2)), add(q, mul(dd, pocket ? 0.3 : 1.2)), 0.25, white);
      if (!pocket) this.tri(add(q, mul(dd, 2.2)), add(add(q, mul(dd, 1.1)), mul(nn, 0.55)), sub(add(q, mul(dd, 1.1)), mul(nn, 0.55)), white);
      if (!pocket && N.inboundLanes && !L.kerbLane) continue;   // a middle lane: straight on only
      const sd = pocket ? mul(nn, -1) : nn;
      const tip = add(add(q, mul(dd, 1.1)), mul(sd, 1.1)), dir = unit(add(dd, sd));
      this.seg(add(q, mul(dd, 0.1)), sub(tip, mul(dir, 0.4)), 0.25, white);
      this.tri(add(tip, mul(dir, 0.5)), add(tip, mul(leftOf(dir), 0.45)), sub(tip, mul(leftOf(dir), 0.45)), white);
    }
    if (N.roundabout) for (const pl of ringCircle(N, N.ringOut - 0.45, 160)) this.paintPoly(pl, 0, 0.15, white);
    if (N.type === "roundabout2") this.paintPoly(arc(N.ringR, 0, 2 * PI, 160), 0, 0.12, white, 2, 2.5);
    if (N.type === "turbo") {   // the raised kerb between the lanes: round each half at the inner lane's
      // edge, out between the two lanes of a main-road exit, and in between the two entry lanes,
      // where it meets the ring's (each kerb runs from a step of the island out to an exit: the spiral)
      const kerb = (pts) => {
        if (pts.length < 2) return;
        this.paintPoly(pts, w / 2, 0.5, mk(0.72, 0.72, 0.70), 0, 0, 1);
        this.paintPoly(pts, w / 2 + 0.38, 0.1, white);
        this.paintPoly(pts, w / 2 - 0.38, 0.1, white);
      };
      const atRi = (p) => Math.abs(ringDist(N, p) - N.ringRi) < 0.3;
      for (const L of N.lanes) {
        const a = L.pts[0], b = L.pts[L.pts.length - 1];
        if (L.kind === K.RING && atRi(a) && atRi(b)) kerb(L.pts);   // the inner lane's pieces (not the spirals)
        else if (L.arm % 2 === 1 && L.kind === K.EXIT && atRi(a)) kerb(L.pts.filter((p) => mag(p) <= N.stopR + 1));
        else if (L.arm % 2 === 1 && L.kind === K.ENTRY && atRi(b)) kerb(L.pts);
      }
    }
  }

  // ---- road paint of an interchange (Korean style: yellow median edge, white lane lines)
  markingsIC() {
    const N = this.N, w = N.laneW, G = N.ic, XB = G.XB;
    const white = mk(0.90, 0.90, 0.86), yellow = mk(0.86, 0.69, 0.17);
    const halfRot = (h, p) => (h ? V2(-p.x, -p.y) : p);
    // a straight highway line from x0 to x1 at height y (north half), skipping the bridge deck
    const spans = (x0, x1) => (this.deckOnly ? [[Math.max(x0, -XB - 1), Math.min(x1, XB + 1)]] : [[x0, Math.min(x1, -XB)], [Math.max(x0, XB), x1]]);
    const hline = (h, x0, x1, y, wd, c, dash = 0, gap = 0) => {
      if (dash) {   // dashes in step with the whole line, whatever piece of it is drawn here
        const off = ((x0 % (dash + gap)) + (dash + gap)) % (dash + gap);
        for (const [a, b] of spans(x0, x1))
          for (let t = Math.floor((a - off) / (dash + gap)) * (dash + gap) + off; t < b; t += dash + gap) {
            const u0 = Math.max(t, a), u1 = Math.min(t + dash, b);
            if (u1 - u0 > 0.05) this.seg(halfRot(h, V2(u0, y)), halfRot(h, V2(u1, y)), wd, c);
          }
        return;
      }
      for (const [a, b] of spans(x0, x1)) {
        if (b - a < 0.5) continue;
        this.paintPoly([halfRot(h, V2(a, y)), halfRot(h, V2(b, y))], 0, wd, c, dash, gap);
      }
    };
    const y = (j) => -(1.5 + j * w);   // line between eastbound lane j-1 and j
    for (let h = 0; h < 2; h++) {
      const X0 = -G.H - G.U, X1 = G.H;
      hline(h, X0, X1, y(0) - 0.25, 0.15, yellow);
      for (let j = 1; j < 3; j++) hline(h, X0, X1, y(j), 0.15, white, 8, 12);
      // kerb edge: broken where the off-ramp leaves and along the acceleration lane
      hline(h, X0, G.xd, y(3) + 0.25, 0.15, white);
      hline(h, G.xd + 70, G.xa0, y(3) + 0.25, 0.15, white);
      hline(h, G.xa0, G.xa1, y(3), 0.15, white, 3, 3);
      hline(h, G.xa1, X1, y(3) + 0.25, 0.15, white);
      hline(h, G.xa0 + 20, G.xa1, y(4) + 0.25, 0.15, white);
      hline(h, G.xd, G.xd + 70, y(3), 0.15, white, 3, 3);
    }
    if (this.deckOnly) return;
    for (const L of N.lanes) {
      if (L.kind === K.RAMP) {   // ramp edges
        this.paintPoly(L.pts, w / 2 - 0.25, 0.15, white);
        this.paintPoly(L.pts, -(w / 2 - 0.25), 0.15, white);
      }
    }
    if (G.ring) return this.markingsRingTerminals();
    // cross street: double yellow centre line, dashed lane lines
    const C = G.C, Yt = G.Yt, sR = G.sR;
    for (const sy of [-1, 1]) {
      const y0 = sy * (Yt + sR + 4), y1 = sy * C;
      for (const dx of [-0.17, 0.17]) this.paintPoly([V2(dx, y0), V2(dx, y1)], 0, 0.12, yellow);
      for (const sx of [-1, 1]) this.paintPoly([V2(sx * w, sy * (Yt + sR + 6)), V2(sx * w, y1)], 0, 0.12, white, 3, 5);
    }
    for (const dx of [-0.17, 0.17]) this.paintPoly([V2(dx, -(Yt - sR - 2)), V2(dx, Yt - sR - 2)], 0, 0.12, yellow);
    for (const sy of [-1, 1]) {   // between the terminals (canonical north: southbound at +x)
      this.paintPoly([V2(sy * w, -sy * (Yt - sR - 2)), V2(sy * w, -sy * 6)], 0, 0.12, white, 3, 5);   // two lanes on to the other terminal
      this.paintPoly([V2(-sy * w, 0), V2(-sy * w, -sy * G.pk)], 0, 0.12, white, 3, 5);
      this.paintPoly([V2(-sy * w, -sy * G.pk), V2(-sy * w, -sy * (Yt - sR - 1))], 0, 0.12, white);       // pocket line
      this.paintPoly([V2(-sy * 2 * w, -sy * G.fl), V2(-sy * 2 * w, -sy * (Yt - sR - 1))], 0, 0.12, white, 2, 2);
    }
    // stop lines and arrows
    for (const L of N.lanes) {
      if (!L.stopLine) continue;
      const p = L.pts[L.pts.length - 1], d = L.dirAt(L.length), n = mul(leftOf(d), w / 2 - 0.1);
      if (!L.major) this.seg(add(p, n), sub(p, n), 0.45, white);   // (no line across a priority road)
      const q = L.pos(L.length - 9), dd = L.dirAt(L.length - 9), nn = leftOf(dd);
      // which way this lane may go: through, near-side or far-side turn (or two of them)
      const mv = new Set(L.next.map((c) => N.lanes[c].movement));
      const shaft = (len) => this.seg(sub(q, mul(dd, 2.2)), add(q, mul(dd, len)), 0.25, white);
      if (mv.has(2)) { shaft(1.2); this.tri(add(q, mul(dd, 2.2)), add(add(q, mul(dd, 1.1)), mul(nn, 0.55)), sub(add(q, mul(dd, 1.1)), mul(nn, 0.55)), white); }
      else shaft(0.3);
      for (const [m, sd] of [[1, nn], [3, mul(nn, -1)]]) {
        if (!mv.has(m)) continue;
        const tip = add(add(q, mul(dd, 1.1)), mul(sd, 1.1)), dir = unit(add(dd, sd));
        this.seg(add(q, mul(dd, 0.1)), sub(tip, mul(dir, 0.4)), 0.25, white);
        this.tri(add(tip, mul(dir, 0.5)), add(tip, mul(leftOf(dir), 0.45)), sub(tip, mul(leftOf(dir), 0.45)), white);
      }
    }
  }

  // Cross street and the two roundabouts of a dumbbell interchange (markingsIC drew the highway).
  markingsRingTerminals() {
    const N = this.N, w = N.laneW, G = N.ic, C = G.C, Yt = G.Yt, tR = G.tR;
    const white = mk(0.90, 0.90, 0.86), yellow = mk(0.86, 0.69, 0.17);
    const y0 = Yt + tR + 7, yi = Yt - tR - 7;   // centre lines start clear of the splitter islands
    for (const sy of [-1, 1]) {
      for (const dx of [-0.17, 0.17]) this.paintPoly([V2(dx, sy * y0), V2(dx, sy * C)], 0, 0.12, yellow);
      for (const sx of [-1, 1]) this.paintPoly([V2(sx * w, sy * y0), V2(sx * w, sy * C)], 0, 0.12, white, 3, 5);
    }
    for (const dx of [-0.17, 0.17]) this.paintPoly([V2(dx, -yi), V2(dx, yi)], 0, 0.12, yellow);
    for (const sx of [-1, 1]) this.paintPoly([V2(sx * w, -yi), V2(sx * w, yi)], 0, 0.12, white, 3, 5);
    for (const g of N.rings) {
      // outer edge of the ring; a solid line keeps the two ring lanes apart where they run side by side
      this.paintPoly(arc(g.ringOut - 0.45, 0, 2 * PI, 200).map((p) => add(p, g.c)), 0, 0.15, white);
      for (const L of N.lanes) {
        if (L.kind !== K.RING) continue;
        const r0 = mag(sub(L.pts[0], g.c)), r1 = mag(sub(L.pts[L.pts.length - 1], g.c));
        if (Math.abs(r0 - g.Ri) > 0.3 || Math.abs(r1 - g.Ri) > 0.3) continue;
        this.paintPoly(L.pts, w / 2, 0.15, white);
      }
      // splitter islands (hatched) on the legs that both enter and leave
      g.legs.forEach(([nin, nout], a) => {
        if (!nin || !nout) return;
        const u = this.ringDir(g, a), side = leftOf(u);
        const tip = add(g.c, mul(u, g.stopR + 2.5)), b1 = add(add(g.c, mul(u, g.ringOut + 0.3)), mul(side, 0.9)), b2 = sub(add(g.c, mul(u, g.ringOut + 0.3)), mul(side, 0.9));
        this.seg(tip, b1, 0.12, white); this.seg(tip, b2, 0.12, white); this.seg(b1, b2, 0.12, white);
        for (let t = 0.2; t < 1; t += 0.2) this.seg(add(tip, mul(sub(b1, tip), t)), add(tip, mul(sub(b2, tip), Math.min(1, t + 0.15))), 0.12, white);
      });
    }
    // give-way lines (dashed) and the arrows for each approach lane
    for (const L of N.lanes) {
      if (!L.stopLine) continue;
      const p = L.pts[L.pts.length - 1], d = L.dirAt(L.length), n = mul(leftOf(d), w / 2 - 0.1);
      for (let f = -0.95; f < 0.9; f += 0.5) this.seg(add(p, mul(n, f)), add(p, mul(n, f + 0.3)), 0.4, white);
      const q = L.pos(L.length - 9), dd = L.dirAt(L.length - 9), nn = leftOf(dd);
      const mv = this.ringMoves(L);
      const shaft = (len) => this.seg(sub(q, mul(dd, 2.2)), add(q, mul(dd, len)), 0.25, white);
      if (mv.has(2)) { shaft(1.2); this.tri(add(q, mul(dd, 2.2)), add(add(q, mul(dd, 1.1)), mul(nn, 0.55)), sub(add(q, mul(dd, 1.1)), mul(nn, 0.55)), white); }
      else shaft(0.3);
      for (const [m, sd] of [[1, nn], [3, mul(nn, -1)]]) {
        if (!mv.has(m)) continue;
        const tip = add(add(q, mul(dd, 1.1)), mul(sd, 1.1)), dir = unit(add(dd, sd));
        this.seg(add(q, mul(dd, 0.1)), sub(tip, mul(dir, 0.4)), 0.25, white);
        this.tri(add(tip, mul(dir, 0.5)), add(tip, mul(leftOf(dir), 0.45)), sub(tip, mul(leftOf(dir), 0.45)), white);
      }
    }
  }
  ringDir(g, a) { return g.c.y < 0 ? armDir(a) : armDir((a + 2) % 4); }   // (the south ring is turned round)
  // Turns an approach lane is marked for: follow the ring from its entry to every exit it can
  // reach (1 near-side, 2 straight on, 3 far side). A near-side turn the kerb lane beside it can
  // make is left to the kerb lane, as drivers are routed.
  ringMoves(L) {
    const N = this.N, out = new Set(), E = N.lanes[L.next[0]];
    if (!E) return out;
    const g = N.rings.reduce((b, r) => (mag(sub(r.c, E.pts[0])) < mag(sub(b.c, E.pts[0])) ? r : b));
    const legOf = (p) => { let best = 0, bd = -2; for (let a = 0; a < 4; a++) { const dd = dot(unit(sub(p, g.c)), this.ringDir(g, a)); if (dd > bd) { bd = dd; best = a; } } return best; };
    const a0 = legOf(L.pts[L.pts.length - 1]), seen = new Set(), q = [E.id];
    while (q.length) {
      const x = q.shift();
      if (seen.has(x)) continue;
      seen.add(x);
      const X = N.lanes[x];
      if (X.kind === K.EXIT) { out.add((legOf(X.pts[X.pts.length - 1]) - a0 + 4) % 4); continue; }
      if (X.internal) q.push(...X.next);
    }
    out.delete(0);
    if (!L.kerbLane && out.size > 1 && N.lanes.some((M) => M !== L && M.stopLine && M.kerbLane && mag(sub(M.pts[M.pts.length - 1], L.pts[L.pts.length - 1])) < N.laneW + 0.5)) out.delete(1);
    return out;
  }

  // Lane lines worked out from the lanes themselves (cloverleaf): a dashed line between two
  // side-by-side lanes, a solid edge where a lane has no neighbour; the centre side of the
  // highway and of the cross street yellow. The bridge deck gets its own image.
  markingsLanes() {
    const N = this.N, w = N.laneW, XB = N.ic.XB;
    const white = mk(0.90, 0.90, 0.86), yellow = mk(0.86, 0.69, 0.17);
    const isDeck = (L) => L.hwLane !== undefined || L.kind === K.HIGHWAY || L.kind === K.ACCEL;
    for (const L of N.lanes) {
      if (L.internal || L.kind === K.CONNECTOR) continue;
      const deck = isDeck(L);
      if (this.deckOnly && !deck) continue;
      const hw = L.hwLane !== undefined || L.cdLane || L.aux && deck;
      for (const side of [1, -1]) {   // 1: kerb side (left of the direction of travel), -1: centre side
        const nb = (s) => L.adj.find((a) => (a.kerb ? 1 : -1) === side && s >= a.s0 - 0.5 && s <= a.s1 + 0.5);
        const centreYellow = side === -1 && (L.hwLane === 0 || L.streetLane === 0);
        for (let s = 0; s < L.length - 0.01; s += 1) {
          const e = Math.min(s + 1.02, L.length), sm = (s + e) / 2, p = L.pos(sm);
          if (deck && (this.deckOnly ? Math.abs(p.x) > XB + 1 : Math.abs(p.x) < XB)) continue;
          const B = nb(sm);
          let off, c = white;
          if (B) {
            if (B.lane < L.id) continue;   // (painted once, from one of the two)
            const other = N.lanes[B.lane];
            const [dash, gap] = !hw ? [3, 5] : (L.aux || other.aux || other.kind === K.ACCEL || L.kind === K.ACCEL) ? [3, 3] : [8, 12];
            if (s % (dash + gap) >= dash) continue;
            off = side * w / 2;
          } else {
            if (L.ramp === false) continue;
            off = side * (w / 2 - (centreYellow ? 0.17 : 0.25));
            if (centreYellow) c = yellow;
          }
          const d = L.dirAt(sm), n = mul(leftOf(d), off);
          this.seg(add(L.pos(s), n), add(L.pos(e), n), centreYellow ? 0.12 : 0.15, c);
          if (!B && L.cdLane && !L.aux && side === -1) {   // concrete barrier between the C-D road and the highway
            const nb2 = mul(leftOf(d), -(w / 2 + 1.25));
            this.seg(add(L.pos(s), nb2), add(L.pos(e), nb2), 0.55, mk(0.74, 0.73, 0.70), 1);
          }
        }
      }
    }
  }

  // Height of the ground (embankments and ramps) and the paved terminals.
  embankments() {
    const N = this.N, w = N.laneW, k = this.k, wingX = (py) => wingXOf(N, py);
    this.E = new Float32Array(this.W * this.W);
    for (const L of N.lanes) {
      const zm = Math.max(L.z0, L.z1);
      if (zm < 0.01) continue;
      const deck = L.hwLane !== undefined || L.kind === K.HIGHWAY || L.kind === K.ACCEL;
      const top = w / 2 + 1.2, reach = top + 2 * zm + 1;
      for (let i = 0; i + 1 < L.pts.length; i++) {
        const a = L.pts[i], b = L.pts[i + 1], dx = b.x - a.x, dy = b.y - a.y, L2 = dx * dx + dy * dy, sl = Math.sqrt(L2);
        const [lo, hi] = Scene.bounds([a, b], reach);
        this.box(lo, hi, (x, y, px, py, id) => {
          if (deck && Math.abs(px) < wingX(py)) return;   // the cross street passes under the bridge
          const t = clamp01(((px - a.x) * dx + (py - a.y) * dy) / L2);
          const ex = a.x + dx * t - px, ey = a.y + dy * t - py, d = Math.sqrt(ex * ex + ey * ey);
          const z = L.zAt(L.cum[i] + t * sl);
          // 2:1 slope, rounded over at the top and at the foot
          const u = Math.max(0, d - top), run = 2 * z + 1e-6;
          const e = u >= run ? 0 : z * (1 - sstep(0, 1, u / run));
          if (e > this.E[id]) this.E[id] = e;
        });
      }
    }
  }

  // ---- distance fields, paint layer, shadows, canopy height
  fields() {
    const N = this.N, w = N.laneW, k = this.k;
    const XB = N.interchange ? N.ic.XB : 0;
    // interchange: ramps (and the terminal pads) are kept apart from the rest so that the two can
    // be joined with a rounded kerb where they meet
    const IC = !!N.interchange, side = IC ? new Float32Array(this.W * this.W).fill(1e9) : null;
    for (const L of N.lanes) {
      const deck = IC && (L.hwLane !== undefined || L.kind === K.HIGHWAY || L.kind === K.ACCEL);   // (not the cross street)
      if (this.deckOnly && !deck) continue;
      // highways get a hard shoulder
      const hw = (w + 0.4) / 2 + (deck || L.kind === K.RAMP ? 0.9 : 0), track = L.kind !== K.CONNECTOR;
      const buf = IC && L.rampSide ? side : this.asph;
      for (let i = 0; i + 1 < L.pts.length; i++) {
        const a = L.pts[i], b = L.pts[i + 1];
        const lo = V2(Math.min(a.x, b.x) - hw - 1, Math.min(a.y, b.y) - hw - 1), hi = V2(Math.max(a.x, b.x) + hw + 1, Math.max(a.y, b.y) + hw + 1);
        this.box(lo, hi, (x, y, px, py, id) => {
          if (deck && !this.deckOnly && Math.abs(px) < XB) return;   // (the deck is drawn over the traffic below)
          const d = sdSeg(px, py, a.x, a.y, b.x, b.y);
          if (d - hw < buf[id]) buf[id] = d - hw;
          if (track && d < this.centre[id]) this.centre[id] = d;
        });
      }
    }
    if (IC && !this.deckOnly) {
      const G = N.ic;
      // terminal pads (north terminal; the south one is the same turned round): the ramp ends
      // (two lanes on the off-ramp side, one on the on-ramp side) and the cross street through them
      const rect = (buf, x0, x1, y0, y1) => {
        for (const h of [0, 1]) {
          const [a0, a1, b0, b1] = h ? [-x1, -x0, -y1, -y0] : [x0, x1, y0, y1];
          this.box(V2(a0 - 1, b0 - 1), V2(a1 + 1, b1 + 1), (x, y, px, py, id) => {
            const d = Math.max(Math.max(a0 - px, px - a1), Math.max(b0 - py, py - b1));
            if (d < buf[id]) buf[id] = d;
          });
        }
      };
      if (G.ring) {
        for (const g of N.rings) {
          const R0 = g.ringOut + 1;
          this.box(V2(g.c.x - R0, g.c.y - R0), V2(g.c.x + R0, g.c.y + R0), (x, y, px, py, id) => {
            this.asph[id] = Math.min(this.asph[id], Math.hypot(px - g.c.x, py - g.c.y) - g.ringOut);
          });
        }
      } else if (N.type.startsWith("diamond")) {
        const ty = -G.Yt, sR = G.sR, ow = (w + 0.4) / 2 + 0.9;   // (as wide as the on-ramp with its shoulder)
        rect(side, -sR, 0, ty - 2 * w - 0.2, ty + 0.2);
        rect(side, 0, sR, ty - w / 2 - ow, ty - w / 2 + ow);
        rect(this.asph, -2.5 * w - 0.2 - 1.75, 2 * w + 0.2, ty, ty + sR);
        rect(this.asph, -2 * w - 0.2, 2 * w + 0.2, ty - sR, ty);
      }
      // (a cloverleaf's ramps run close to each other: only a small rounding there)
      const rr = G.ring ? 8 : N.type.startsWith("diamond") ? 18 : 5;
      for (let id = 0; id < side.length; id++) if (side[id] < 1e8) this.asph[id] = smin(this.asph[id], side[id], rr);
    }
    if (N.roundabout) {
      const R0 = N.ringOut + 1 + N.laneW, single = N.type === "roundabout";
      this.box(V2(-R0, -R0), V2(R0, R0), (x, y, px, py, id) => {
        const r = ringDist(N, V2(px, py));
        this.asph[id] = Math.min(this.asph[id], r - N.ringOut);
        if (single) this.centre[id] = Math.min(this.centre[id], Math.abs(r - N.ringR));
      });
    } else if (N.interchange) {
      // (terminal pads above)
    } else {
      const poly = junctionOutline(N, 0), R0 = N.stopR + 3;
      this.box(V2(-R0, -R0), V2(R0, R0), (x, y, px, py, id) => { this.asph[id] = Math.min(this.asph[id], sdPoly(px, py, poly)); });
    }
    for (const P of this.paths)
      for (let i = 0; i + 1 < P.length; i++) {
        const a = P[i], b = P[i + 1], [lo, hi] = Scene.bounds([a, b], 2);
        this.box(lo, hi, (x, y, px, py, id) => { this.path[id] = Math.min(this.path[id], sdSeg(px, py, a.x, a.y, b.x, b.y) - 0.95); });
      }
    for (const r of this.ramps) {
      const [lo, hi] = Scene.bounds([r.a, r.b], r.hw + 1);
      this.box(lo, hi, (x, y, px, py, id) => { this.path[id] = Math.min(this.path[id], sdBoxSeg(px, py, r.a, r.b, r.hw)); });
    }
    for (const s of this.psegs) {
      const [lo, hi] = Scene.bounds([s.a, s.b], s.hw + 0.5);
      this.box(lo, hi, (x, y, px, py) => {
        const cov = clamp01(0.5 - sdBoxSeg(px, py, s.a, s.b, s.hw) * k);
        if (cov > 0) this.paint.over(x, y, s.c, cov * s.alpha);
      });
    }
    for (const t of this.ptris) {
      const [lo, hi] = Scene.bounds(t.P, 0.5);
      this.box(lo, hi, (x, y, px, py) => {
        const cov = clamp01(0.5 - sdPoly(px, py, t.P) * k);
        if (cov > 0) this.paint.over(x, y, t.col, cov * t.alpha);
      });
    }

    // shadows: buildings (extruded footprints), parked cars, trees, palms
    const foot = new Float32Array(this.W * this.W);
    for (const b of this.bldgs) {
      const f = [add(b.c, V2(-b.w / 2, -b.h / 2)), add(b.c, V2(b.w / 2, -b.h / 2)), add(b.c, V2(b.w / 2, b.h / 2)), add(b.c, V2(-b.w / 2, b.h / 2))];
      const pts = f.concat(f.map((p) => add(p, mul(V2(SUNX, SUNY), b.height))));
      this.fillMask(this.shadow, convexHull(pts), 1);
      this.fillMask(foot, f, 1);
    }
    this.trees.forEach((t, ti) => {
      let lx = 1e18, ly = 1e18, hx = -1e18, hy = -1e18;
      t.c.forEach((c, i) => { lx = Math.min(lx, c.x - t.r[i]); ly = Math.min(ly, c.y - t.r[i]); hx = Math.max(hx, c.x + t.r[i]); hy = Math.max(hy, c.y + t.r[i]); });
      this.box(V2(lx + SUNX * 3, ly + SUNY * 3), V2(hx + SUNX * 7, hy + SUNY * 7), (x, y, px, py, id) => {
        for (let hh = 3; hh <= 7; hh += 1) {   // the crown sits 3..7 m up
          const qx = px - SUNX * hh, qy = py - SUNY * hh;
          for (let i = 0; i < t.c.length; i++) {
            const dx = qx - t.c[i].x, dy = qy - t.c[i].y, rr = t.r[i] * 0.92;
            if (dx * dx + dy * dy < rr * rr) { this.shadow[id] = Math.max(this.shadow[id], 0.9); return; }
          }
        }
      });
      for (let i = 0; i < t.c.length; i++) {   // canopy height field
        const c = t.c[i], r = t.r[i];
        this.box(V2(c.x - r - 0.6, c.y - r - 0.6), V2(c.x + r + 0.6, c.y + r + 0.6), (x, y, px, py, id) => {
          const ang = Math.atan2(py - c.y, px - c.x);
          const rr = r * (0.9 + 0.12 * fbm(ang * 1.6 + c.x, c.y, 2, 91)) + 0.35 * (fbm(px * 2.2, py * 2.2, 2, 92) - 0.5);
          const dx = px - c.x, dy = py - c.y, d2 = dx * dx + dy * dy;
          let h;
          if (d2 < rr * rr) {
            h = rr * (1 - d2 / (rr * rr)) + r * 0.6;
            h += 0.55 * (fbm(px * 1.8, py * 1.8, 3, 93) - 0.5);
          } else h = (rr - Math.sqrt(d2)) * 2;
          if (h > this.treeH[id]) { this.treeH[id] = h; this.treeId[id] = ti; }
        });
      }
    });
    for (const pm of this.palms) {
      const sc = add(pm.p, mul(V2(SUNX, SUNY), pm.height));
      const lo = V2(Math.min(pm.p.x, sc.x) - pm.r, Math.min(pm.p.y, sc.y) - pm.r), hi = V2(Math.max(pm.p.x, sc.x) + pm.r, Math.max(pm.p.y, sc.y) + pm.r);
      this.box(lo, hi, (x, y, px, py, id) => {
        const qx = px - sc.x, qy = py - sc.y, d = Math.hypot(qx, qy), th = Math.atan2(qy, qx) - pm.rot;
        if (d < pm.r * (0.55 + 0.35 * Math.cos(pm.n * th))) this.shadow[id] = Math.max(this.shadow[id], 0.75);
        if (sdSeg(px, py, pm.p.x, pm.p.y, sc.x, sc.y) < 0.18) this.shadow[id] = Math.max(this.shadow[id], 0.6);
      });
    }
    for (const pk of this.parked) {
      const cpx = this.toPx(add(pk.c, mul(V2(SUNX, SUNY), 1.5)));
      const ca = Math.cos(pk.ang), sa = Math.sin(pk.ang);
      this.box(sub(pk.c, V2(4, 4)), add(pk.c, V2(5, 5)), (x, y, px, py, id) => {
        const ox = (x + 0.5 - cpx.x) / k, oy = (y + 0.5 - cpx.y) / k;
        const a = 0.8 * (1 - sstep(-0.3, 0.3, sdRoundBox(ox * ca + oy * sa, -ox * sa + oy * ca, 2.25, 0.9, 0.5)));
        this.shadow[id] = Math.max(this.shadow[id], a);
      });
    }
    this.blur(this.shadow, 1, 2);
    this.ao = foot;
    this.blur(this.ao, 3, 3);
  }

  // ---- per-pixel ground shading
  shadeGround() {
    const N = this.N, W = this.W, kk = this.k, E = this.E || null;
    const grassA = mk(0.27, 0.32, 0.18), grassB = mk(0.40, 0.43, 0.25), dry = mk(0.52, 0.49, 0.36);
    const scrub = mk(0.17, 0.24, 0.12), earth = mk(0.47, 0.40, 0.30);
    const conc = mk(0.62, 0.60, 0.56), kerbC = mk(0.70, 0.69, 0.66), asphC = mk(0.30, 0.305, 0.315);
    const pd = this.paint.d;
    this.RG = ringsOf(N);
    for (let y = 0; y < W; y++) {
      const py = this.wx(y);
      for (let x = 0; x < W; x++) {
        const id = y * W + x, px = this.wx(x);
        const n1 = fbm(px * 0.045, py * 0.045, 4, 11);
        const n2 = fbm(px * 0.33, py * 0.33, 3, 12);
        const gr = rnd(x, y, 13) - 0.5;
        let c = mix(grassA, grassB, sstep(0.25, 0.75, n1));
        c = mix(c, dry, 0.6 * sstep(0.58, 0.78, fbm(px * 0.11, py * 0.11, 3, 14)));
        const tuft = fbm(px * 1.6, py * 1.6, 3, 15), blade = fbm(px * 5, py * 5, 2, 16);
        c = mulc(c, 0.8 + 0.22 * n2 + 0.2 * tuft + 0.12 * blade + 0.1 * gr);
        const sc = sstep(0.68, 0.74, fbm(px * 0.35 + 40, py * 0.35, 3, 17));
        c = mix(c, mulc(scrub, 0.8 + 0.4 * tuft), sc * 0.85);
        const bare = sstep(0.7, 0.76, fbm(px * 0.09 - 30, py * 0.09, 3, 18));
        c = mix(c, mulc(earth, 0.85 + 0.3 * tuft), bare * 0.7);

        if (E) {   // embankment slopes (lit by the sun from the upper left) and the shadows they cast
          const e = E[id];
          if (e > 0.02) {
            const gx = (E[y * W + Math.min(W - 1, x + 1)] - E[y * W + Math.max(0, x - 1)]) * kk / 2;
            const gy = (E[Math.min(W - 1, y + 1) * W + x] - E[Math.max(0, y - 1) * W + x]) * kk / 2;
            // gentle: the sun is high, and the slopes are the same grass as everywhere else
            const nn = Math.hypot(gx, gy, 1), lam = (gx * SUNX + gy * SUNY + 1.6) / nn / 1.6;
            c = mulc(c, clamp(lam, 0.88, 1.08));
          }
          let sh = 0;
          for (const hh of [1.2, 2.6, 4, 5.6, 7]) {
            const sx = Math.round(x - SUNX * hh * kk), sy = Math.round(y - SUNY * hh * kk);
            if (sx < 0 || sy < 0 || sx >= W || sy >= W) continue;
            sh = Math.max(sh, clamp01((E[sy * W + sx] - e - hh) * 1.5));
          }
          c = mulc(c, 1 - 0.3 * sh);
          // abutment and wing walls where the embankment stops at the bridge
          const wx0 = wingXOf(N, py), ax = Math.abs(px);
          if (ax > wx0 - 0.6 && ax < wx0 + 0.05) {
            const ox = Math.round(x + Math.sign(px) * 1.2 * kk);
            if (ox >= 0 && ox < W && E[y * W + ox] > 0.6) c = mulc(mk(0.66, 0.65, 0.62), 0.92 + 0.08 * n2);
          }
        }
        const pc = clamp01(0.5 - this.path[id] * kk);
        if (pc > 0) {
          let cc = mulc(conc, 0.88 + 0.16 * n2 + 0.06 * gr);
          const jx = Math.abs(px % 1), jy = Math.abs(py % 1);
          if (jx < 0.04 || jy < 0.04) cc = mulc(cc, 0.9);   // paving joints
          c = mix(c, cc, pc);
        }
        const a = this.asph[id];
        const kc = clamp01(0.5 - (a - 0.3) * kk);
        if (kc > 0) c = mix(c, mulc(kerbC, 0.9 + 0.1 * n2 + 0.04 * gr), kc);
        const ac = clamp01(0.5 - a * kk);
        if (ac > 0) c = mix(c, this.asphaltAt(x, y, px, py, id, gr), ac);
        const RG = this.RG;
        let g = null;
        if (RG) for (const q of RG) if (Math.abs(px - q.c.x) < q.apronR + 3 && Math.abs(py - q.c.y) < q.apronR + 3) g = q;
        if (g) {
          const gc = g.cOf ? g.cOf(V2(px, py)) : g.c;
          const qx = px - gc.x, qy = py - gc.y, r = Math.hypot(qx, qy), gr0 = g.islandR;
          const apron = clamp01(0.5 - (r - g.apronR) * kk);
          if (apron > 0) {   // brick apron with mortar
            const th = Math.atan2(qy, qx) + PI;
            const row = Math.floor(r / 0.22), colf = th * r / 0.45 + (row % 2) * 0.5, col = Math.floor(colf);
            let brick = mulc(mk(0.55, 0.36, 0.28), 0.8 + 0.3 * rnd(row, col, 41));
            if (r / 0.22 - row < 0.12 || colf - col < 0.06) brick = mk(0.52, 0.5, 0.46);
            c = mix(c, brick, apron);
          }
          const kerbI = clamp01(0.5 - (r - gr0 - 0.25) * kk);
          if (kerbI > 0) c = mix(c, mulc(kerbC, 0.95), kerbI);
          const isl = clamp01(0.5 - (r - gr0) * kk);
          if (isl > 0) {
            let g2 = mix(mk(0.29, 0.39, 0.18), mk(0.39, 0.49, 0.24), sstep(0.3, 0.7, n1));
            // (the lawn and the flower bed are round the roundabout's own centre, also on a turbo)
            const rO = Math.hypot(px - g.c.x, py - g.c.y);
            g2 = mulc(g2, (0.97 + 0.03 * Math.sin(rO * 2.6)) * (0.88 + 0.16 * n2 + 0.1 * gr));
            const fb = gr0 * 0.45;
            const bed = clamp01(0.5 - (Math.abs(rO - fb) - 0.85) * kk);
            if (bed > 0) {
              const soil = mulc(mk(0.36, 0.27, 0.2), 0.9 + 0.2 * gr);
              const fl = rnd(Math.floor(px / 0.3), Math.floor(py / 0.3), 51);
              const flower = fl < 0.33 ? mk(0.82, 0.18, 0.24) : fl < 0.66 ? mk(0.93, 0.76, 0.22) : mk(0.9, 0.45, 0.63);
              const bc = rnd(x, y, 52) < 0.55 ? flower : mix(soil, mk(0.25, 0.38, 0.17), 0.5);
              g2 = mix(g2, bc, bed);
            }
            c = mix(c, g2, isl);
          }
        }
        for (const L of this.lots) {
          const lx = px - L.c.x, ly = py - L.c.y;
          const lc = clamp01(0.5 - sdRoundBox(lx, ly, L.w / 2, L.h / 2, 0.3) * kk);
          if (lc <= 0) continue;
          let s = mulc(mk(0.37, 0.37, 0.37), 0.9 + 0.15 * n2 + 0.1 * gr);
          const bx = lx + L.w / 2 - 0.5, by = ly + L.h / 2;
          const inRow = by < 5 || by > L.h - 5;
          if (inRow && bx > -0.1 && (bx + 25) % 2.5 < 0.12) s = mk(0.82, 0.82, 0.78);
          if (Math.abs(by - 5) < 0.06 || Math.abs(by - (L.h - 5)) < 0.06) s = mk(0.82, 0.82, 0.78);
          c = mix(c, s, lc);
        }
        c = mulc(c, 1 - 0.5 * this.shadow[id] - 0.25 * this.ao[id]);
        this.out.set(x, y, c);
      }
    }
  }

  asphaltAt(x, y, px, py, id, gr) {   // road surface with wear, patches, wheel tracks and paint
    const asphC = mk(0.30, 0.305, 0.315), pd = this.paint.d, a = this.asph[id];
    const wear = fbm(px * 0.12, py * 0.12, 4, 21);
    const patch = sstep(0.64, 0.67, fbm(px * 0.06, py * 0.06, 3, 22));
    let s = mulc(asphC, 0.86 + 0.24 * wear + 0.12 * gr);
    s = mix(s, mulc(asphC, 0.76 + 0.06 * gr), patch * 0.8);
    const cd = this.centre[id];
    const track = sstep(0.45, 0.62, cd) * (1 - sstep(0.95, 1.15, cd));
    s = mulc(s, 1 - 0.08 * track);
    s = mulc(s, 1 - 0.05 * (1 - sstep(0.15, 0.4, cd)));
    s = mulc(s, 1 - 0.2 * clamp01(1 + a / 0.5));
    const pa = pd[id * 4 + 3];
    if (pa > 0) {
      let worn = clamp01(0.45 + 0.75 * fbm(px * 1.4, py * 1.4, 3, 31));
      if (rnd(x, y, 32) < 0.1) worn *= 0.3;
      s = mix(s, mulc(mk(pd[id * 4], pd[id * 4 + 1], pd[id * 4 + 2]), 0.95 + 0.05 * gr), pa * worn);
    }
    return s;
  }

  shadeRoofs() {
    const k = this.k;
    for (const b of this.bldgs) {
      const base = b.kind === 0 ? mk(0.64, 0.65, 0.66) : b.kind === 1 ? mk(0.6, 0.31, 0.22) : b.kind === 2 ? mk(0.33, 0.42, 0.53) : mk(0.47, 0.47, 0.46);
      const pitched = b.kind !== 3, alongX = b.w >= b.h, unitW = 6.5;
      this.box(V2(b.c.x - b.w / 2 - 1, b.c.y - b.h / 2 - 1), V2(b.c.x + b.w / 2 + 1, b.c.y + b.h / 2 + 1), (x, y, px, py) => {
        const lx = px - b.c.x, ly = py - b.c.y;
        const sd = sdRoundBox(lx, ly, b.w / 2, b.h / 2, 0.15);
        const cov = clamp01(0.5 - sd * k);
        if (cov <= 0) return;
        const across = alongX ? ly : lx, along = alongX ? lx : ly;
        const n = fbm(px * 0.5, py * 0.5, 3, 71), gr = rnd(x, y, 72) - 0.5;
        let c = mulc(base, 0.86 + 0.22 * n + 0.08 * gr);
        if (b.kind === 4) {   // terrace row: one roof per house
          const runPos = along + (alongX ? b.w : b.h) / 2;
          const unit_ = Math.floor(runPos / unitW);
          const uh = rnd(unit_, Math.floor(b.c.x * 7 + b.c.y), 74);
          const tile = uh < 0.55 ? mk(0.58, 0.30, 0.22) : uh < 0.8 ? mk(0.47, 0.33, 0.27) : mk(0.42, 0.42, 0.44);
          c = mulc(tile, (0.86 + 0.2 * n + 0.08 * gr) * (0.9 + 0.1 * Math.sin(along * 2 * PI / 0.3)));
          c = mulc(c, across < 0 ? 1.1 : 0.78);
          if (Math.abs(across) < 0.12) c = mulc(c, 0.7);
          if (runPos % unitW < 0.2) c = mk(0.66, 0.64, 0.6);
        } else if (pitched) {
          c = mulc(c, across < 0 ? 1.08 : 0.8);
          if (b.kind === 1) c = mulc(c, 0.9 + 0.1 * Math.sin(across * 2 * PI / 0.32));
          else c = mulc(c, 0.94 + 0.06 * Math.sin(along * 2 * PI / 0.28));
          if (Math.abs(across) < 0.1) c = mulc(c, 0.72);
        } else {
          c = mulc(c, 0.85 + 0.25 * fbm(px * 0.15, py * 0.15, 3, 73));
          if (sd > -0.4) c = mulc(c, 1.15);
          for (const u of b.ac) {
            if (sdRoundBox(px - u.x - 0.6 - SUNX * 0.8, py - u.y - 0.45 - SUNY * 0.8, 0.6, 0.45, 0.05) < 0) c = mulc(c, 0.7);
            if (sdRoundBox(px - u.x - 0.6, py - u.y - 0.45, 0.6, 0.45, 0.05) < 0) c = mk(0.8, 0.8, 0.78);
          }
        }
        if (sd > -0.18) c = mulc(c, 0.78);
        this.out.over(x, y, c, cov);
      });
    }
  }

  shadeCanopies() {
    let lx = -SUNX, ly = -SUNY, lz = 0.9;
    const ln = Math.hypot(lx, ly, lz); lx /= ln; ly /= ln; lz /= ln;
    const W = this.W, k = this.k;
    const H = (x, y, fb) => { if (x < 0 || y < 0 || x >= W || y >= W) return fb; const v = this.treeH[y * W + x]; return v < -1e8 ? fb : v; };
    for (let y = 0; y < W; y++)
      for (let x = 0; x < W; x++) {
        const id = y * W + x;
        if (this.treeId[id] < 0) continue;
        const h = this.treeH[id];
        const alpha = clamp01(0.5 + h * k * 0.5);
        if (alpha <= 0) continue;
        const gx = (H(x + 1, y, h) - H(x - 1, y, h)) * k / 2, gy = (H(x, y + 1, h) - H(x, y - 1, h)) * k / 2;
        const nx = -gx * 1.1, ny = -gy * 1.1, nz = 1, nn = Math.hypot(nx, ny, nz);
        const lam = Math.max(0, (nx * lx + ny * ly + nz * lz) / nn);
        const px = this.wx(x), py = this.wx(y);
        const leaf = fbm(px * 1.3, py * 1.3, 3, 61);
        let c = mulc(this.trees[this.treeId[id]].base, 0.3 + 1.1 * lam * lam);
        c = mulc(c, 0.7 + 0.55 * leaf);
        if (rnd(x, y, 62) > 0.9) c = mulc(c, lam > 0.75 ? 1.25 : 0.8);
        if (h < 0.6) c = mulc(c, 0.75 + 0.4 * h);
        this.out.over(x, y, c, alpha);
      }
  }

  shadePalms() {
    const k = this.k;
    for (const pm of this.palms) {
      this.box(V2(pm.p.x - pm.r - 0.5, pm.p.y - pm.r - 0.5), V2(pm.p.x + pm.r + 0.5, pm.p.y + pm.r + 0.5), (x, y, px, py) => {
        const qx = px - pm.p.x, qy = py - pm.p.y, d = Math.hypot(qx, qy);
        if (d > pm.r + 0.3) return;
        const th = Math.atan2(qy, qx) - pm.rot, step = 2 * PI / pm.n;
        const idx = Math.round(th / step), da = th - idx * step;
        const along = d * Math.cos(da), lat = d * Math.sin(da);
        const Li = pm.r * (0.82 + 0.25 * rnd(idx, Math.floor(pm.p.x * 10), 81));
        if (along <= 0 || along > Li) { if (d < 0.6) this.out.over(x, y, mk(0.24, 0.25, 0.13), 1); return; }
        const t = along / Li;
        const wdt = 0.55 * Math.sin(PI * Math.min(1, t * 1.1)) * (0.75 + 0.25 * Math.abs(Math.sin(along * 9)));
        const cov = clamp01((wdt - Math.abs(lat)) * k);
        if (cov <= 0) return;
        const fa = th + pm.rot;
        const sun = 0.85 + 0.3 * (-(Math.cos(fa) * SUNX + Math.sin(fa) * SUNY) / Math.hypot(SUNX, SUNY));
        let c = mulc(mk(0.22, 0.34, 0.13), (0.8 + 0.45 * t) * sun * (0.9 + 0.2 * rnd(x, y, 82)));
        if (Math.abs(lat) < 0.05) c = mulc(c, 1.25);
        this.out.over(x, y, c, cov);
      });
    }
  }

  post(keepAlpha = false) {   // a touch of softness and haze
    const W = this.W, src = this.out.d.slice(), d = this.out.d;
    for (let y = 0; y < W; y++)
      for (let x = 0; x < W; x++) {
        let r = 0, g = 0, b = 0, ws = 0;
        for (let dy = -1; dy <= 1; dy++)
          for (let dx = -1; dx <= 1; dx++) {
            const xx = Math.min(W - 1, Math.max(0, x + dx)), yy = Math.min(W - 1, Math.max(0, y + dy));
            const wt = (dx === 0 ? 2 : 1) * (dy === 0 ? 2 : 1), i = (yy * W + xx) * 4;
            r += src[i] * wt; g += src[i + 1] * wt; b += src[i + 2] * wt; ws += wt;
          }
        const i = (y * W + x) * 4;
        let cr = 0.55 * src[i] + 0.45 * r / ws, cg = 0.55 * src[i + 1] + 0.45 * g / ws, cb = 0.55 * src[i + 2] + 0.45 * b / ws;
        cr += (0.6 - cr) * 0.05; cg += (0.65 - cg) * 0.05; cb += (0.7 - cb) * 0.05;
        d[i] = (cr - 0.45) * 1.06 + 0.45; d[i + 1] = (cg - 0.45) * 1.06 + 0.45; d[i + 2] = (cb - 0.45) * 1.06 + 0.45; d[i + 3] = keepAlpha ? src[i + 3] : 1;
      }
  }
}

// The bridge deck of an interchange, shaded like the rest of the road and transparent around it
// (drawn over the traffic underneath). 34 m square around the centre.
export function renderDeck(N, k) {
  const W = deckPx(N, k), S = new Scene(N, k, W);
  S.deckOnly = true;
  S.markings();
  S.fields();
  const XB = N.ic.XB, Yd = DECK_Y(N), conc = mk(0.62, 0.61, 0.58);
  for (let y = 0; y < W; y++) {
    const py = S.wx(y);
    for (let x = 0; x < W; x++) {
      const px = S.wx(x), id = y * W + x;
      if (Math.abs(px) > XB || Math.abs(py) > Yd) { S.out.set(x, y, mk(0, 0, 0), 0); continue; }
      const gr = rnd(x, y, 13) - 0.5, n2 = fbm(px * 0.33, py * 0.33, 3, 12);
      let c = mulc(conc, 0.9 + 0.1 * n2 + 0.05 * gr);
      if (Math.abs(py) > Yd - 0.5) c = mulc(c, 1.08);   // parapet top
      else if (Math.abs(py) < 0.4) c = mulc(c, 1.12);   // median barrier
      else c = mix(c, S.asphaltAt(x, y, px, py, id, gr), clamp01(0.5 - S.asph[id] * k));
      S.out.set(x, y, c, 1);
    }
  }
  S.post(true);
  return S.out.toRGBA8();
}

// Render the scenery of network N at k px/m into a W x W image centred on the junction.
export function renderGround(N, k, W, looks, nCarLooks, lhalf) {
  const S = new Scene(N, k, W, lhalf);
  S.layout(nCarLooks);
  S.markings();
  if (N.interchange) S.embankments();
  S.fields();
  S.shadeGround();
  for (const pk of S.parked) { const c = S.toPx(pk.c); drawVehicleInto(S.out, looks[pk.look], k, c.x, c.y, pk.ang, 3); }
  S.shadeRoofs();
  S.shadeCanopies();
  S.shadePalms();
  S.post();
  return S.out.toRGBA8();
}
