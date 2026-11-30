// Per-frame drawing of one junction panel: scenery, vehicles, overlays.
// Everything is drawn in the canonical (left-hand traffic) frame; right-hand
// traffic flips the whole panel horizontally (x -> -x), text excepted.

import { sub, add, mul, unit, leftOf, clamp } from "./geom.js?v=7c4";
import { LaneKind as K, armDir, WORK_SPLIT } from "./network.js?v=7c4";
import { SigState, BIN } from "./sim.js?v=7c4";
import { SUNX, SUNY } from "./ground.js?v=7c4";
import { defaultLooks, vehicleSprite, workSprite, rnd } from "./paint.js?v=7c4";

export const SPRITE_K = 12;   // sprite resolution, px per metre

// ---------------------------------------------------------------- sprites
export function buildSprites() {
  const looks = defaultLooks();
  const toCanvas = (sp) => {
    const c = document.createElement("canvas");
    c.width = sp.w; c.height = sp.h;
    c.getContext("2d").putImageData(new ImageData(sp.data, sp.w, sp.h), 0, 0);
    return c;
  };
  const byKind = [[], [], []];
  const body = looks.map((L, i) => { byKind[L.kind].push(i); return toCanvas(vehicleSprite(L, SPRITE_K)); });
  const shadow = [0, 1, 2].map((kind) => toCanvas(vehicleSprite(looks[byKind[kind][0]], SPRITE_K, true)));
  return { looks, byKind, body, shadow, work: null, toCanvas };
}
const MIXER_FRAMES = 8;
function workSprites(S) {   // (made the first time a work zone is drawn)
  if (S.work) return S.work;
  const c = (kind, ph = 0, sh = false) => S.toCanvas(workSprite(kind, SPRITE_K, ph, sh));
  S.work = {
    arrow: c("arrow"), dump: c("dump"), tracks: c("tracks"), upper: c("upper"),
    mixer: Array.from({ length: MIXER_FRAMES }, (_, i) => c("mixer", i / MIXER_FRAMES)),
    shadow: { arrow: c("arrow", 0, true), dump: c("dump", 0, true), tracks: c("tracks", 0, true), upper: c("upper", 0, true), mixer: c("mixer", 0, true) },
  };
  return S.work;
}
// tiles for the work zone: milled asphalt (grooves along the road), and the barrier (orange/white)
const WZ_TILE = 8;   // px per metre
let wzTiles = null;
function workTiles() {
  if (wzTiles) return wzTiles;
  const mill = document.createElement("canvas"); mill.width = 4 * WZ_TILE; mill.height = 4 * WZ_TILE;
  const g = mill.getContext("2d"), im = g.createImageData(mill.width, mill.height);
  for (let y = 0; y < mill.height; y++)
    for (let x = 0; x < mill.width; x++) {
      const groove = y % 3 === 0 ? 0.78 : y % 3 === 1 ? 1.06 : 0.95;
      const n = 0.85 + 0.3 * rnd(x, y, 91), v = Math.round(52 * groove * n), i = (y * mill.width + x) * 4;
      im.data[i] = v; im.data[i + 1] = v + 2; im.data[i + 2] = v + 5; im.data[i + 3] = 235;
    }
  g.putImageData(im, 0, 0);
  const bar = document.createElement("canvas"); bar.width = 2 * WZ_TILE; bar.height = 2;
  const b = bar.getContext("2d");
  b.fillStyle = "#ff7a1a"; b.fillRect(0, 0, WZ_TILE, 2); b.fillStyle = "#f4f2ea"; b.fillRect(WZ_TILE, 0, WZ_TILE, 2);
  wzTiles = { mill, bar };
  return wzTiles;
}

function lookFor(V, S) {
  const kind = !V.heavy ? 0 : V.id % 2 ? 1 : 2;
  const v = S.byKind[kind];
  return v[Math.floor(V.look * v.length) % v.length];
}

export function speedColor(t, alpha = 1) {
  t = clamp(t, 0, 1);
  const r = t < 0.5 ? 235 : Math.round(235 * (1 - t) * 2);
  const g = t < 0.5 ? Math.round(50 + 370 * t) : 225;
  return `rgba(${r},${g},60,${alpha})`;
}
export const DEST_COL = ["#5096ff", "#ff963c", "#cd6eff", "#3cd7be"];   // by canonical arm

// ---------------------------------------------------------------- view
export class PanelView {
  constructor() { this.z = 5; this.panX = 0; this.panY = 0; this.w = 1; this.h = 1; this.fitZ = 5; this.span = 110; }
  setSize(w, h, span) {
    // a hidden panel (full screen showing the other one) measures 0 x 0: keep the last view, or
    // the zoom would collapse to nothing and never come back
    if (w < 2 || h < 2) return;
    const first = this.w === 1;
    const oldFit = this.fitZ;
    this.w = w; this.h = h; this.span = span;
    this.fitZ = Math.min(w, h) / span;
    if (first) this.reset();
    else { const k = this.fitZ / oldFit; this.z *= k; this.panX *= k; this.panY *= k; this.clampPan(); }   // same picture, new size
  }
  reset() { this.z = this.fitZ; this.panX = 0; this.panY = 0; }
  // an interchange can be zoomed out to the whole 920 m of scenery and in to one terminal
  // (interchange: zoomed out at most to 900 m across the longer side, the extent of its scenery)
  limits() { return this.wide ? [Math.max(this.w, this.h) / 900, this.fitZ * 6.5] : [this.fitZ * 0.7, this.fitZ * 2.6]; }
  zoomAt(sx, sy, f) {
    const [lo, hi] = this.limits();
    const nz = clamp(this.z * f, lo, hi), k = nz / this.z;
    this.panX = sx - this.w / 2 - (sx - this.w / 2 - this.panX) * k;
    this.panY = sy - this.h / 2 - (sy - this.h / 2 - this.panY) * k;
    this.z = nz;
    this.clampPan();
  }
  clampPan() {
    // flat: keep the junction centre within 70 m of the panel centre; interchange: keep the
    // view inside the 920 m square of scenery
    const lx = this.wide ? Math.max(0, 455 * this.z - this.w / 2) : 70 * this.z;
    const ly = this.wide ? Math.max(0, 455 * this.z - this.h / 2) : 70 * this.z;
    this.panX = clamp(this.panX, -lx, lx); this.panY = clamp(this.panY, -ly, ly);
  }
  // world (m, canonical) -> screen (css px)
  toScreen(p, mirror) { return { x: this.w / 2 + this.panX + (mirror ? -1 : 1) * p.x * this.z, y: this.h / 2 + this.panY + p.y * this.z }; }
}

// ---------------------------------------------------------------- drawing
function vehiclePoses(sim) {
  const out = [];
  for (const V of sim.veh) {
    const f = sim.posAlong(V, 0), r = sim.posAlong(V, V.len);
    const d = sub(f, r), L = Math.hypot(d.x, d.y);
    if (L < 0.5) continue;
    const ax = { x: d.x / L, y: d.y / L };
    out.push({ V, f, r, ax, n: mul(leftOf(ax), V.wid / 2), c: mul(add(f, r), 0.5), ang: Math.atan2(ax.y, ax.x) });
  }
  return out;
}

function drawSprite(ctx, img, c, ang) {
  ctx.save();
  ctx.translate(c.x, c.y);
  ctx.rotate(ang);
  ctx.drawImage(img, -img.width / 2 / SPRITE_K, -img.height / 2 / SPRITE_K, img.width / SPRITE_K, img.height / SPRITE_K);
  ctx.restore();
}

function dot(ctx, p, r, col) { ctx.fillStyle = col; ctx.beginPath(); ctx.arc(p.x, p.y, r, 0, Math.PI * 2); ctx.fill(); }

function strip(ctx, a, b, w, col) {
  const d = unit(sub(b, a)), n = mul(leftOf(d), w / 2);
  ctx.fillStyle = col;
  ctx.beginPath();
  ctx.moveTo(a.x + n.x, a.y + n.y); ctx.lineTo(b.x + n.x, b.y + n.y);
  ctx.lineTo(b.x - n.x, b.y - n.y); ctx.lineTo(a.x - n.x, a.y - n.y);
  ctx.fill();
}

// Rough scenery shown while the real one is being painted.
function drawPlaceholder(ctx, net) {
  ctx.fillStyle = "#4b5a33";
  ctx.fillRect(-500, -500, 1000, 1000);
  ctx.strokeStyle = "#3a3d43"; ctx.lineCap = "round";
  ctx.lineWidth = net.laneW + 0.4;
  for (const L of net.lanes) {
    ctx.beginPath();
    L.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  }
}

const AGGR_COL = "#ff2bd6";

// Outline of a vehicle body, grown by `grow` metres all round.
const CRASH_COL = "#ff3b3b";
// a warning triangle (yellow, red rim, "!"), its foot at (x, y), sized in screen pixels (px = 1 px)
function warnSign(ctx, x, y, px) {
  const h = 20 * px, w = 23 * px;
  const tri = (k) => { ctx.beginPath(); ctx.moveTo(x, y - h * k); ctx.lineTo(x + w / 2 * k, y); ctx.lineTo(x - w / 2 * k, y); ctx.closePath(); };
  ctx.save(); ctx.translate(1.5 * px, 1.5 * px); tri(1); ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.fill(); ctx.restore();
  ctx.lineJoin = "round"; tri(1); ctx.fillStyle = "#c0392b"; ctx.fill();
  ctx.save(); ctx.translate(0, -h * 0.1); tri(0.72); ctx.restore(); ctx.fillStyle = "#ffd23f"; ctx.fill();
  ctx.fillStyle = "#2a2a2a";   // "!" (drawn, not written: the panel may be mirrored)
  ctx.fillRect(x - 1.2 * px, y - h * 0.62, 2.4 * px, h * 0.3);
  ctx.fillRect(x - 1.2 * px, y - h * 0.24, 2.4 * px, 2.4 * px);
}
function outline(ctx, p, grow) {
  const n = mul(unit(p.n), p.V.wid / 2 + grow), e = mul(p.ax, grow);
  const f = add(p.f, e), r = sub(p.r, e);
  ctx.beginPath();
  ctx.moveTo(f.x + n.x, f.y + n.y); ctx.lineTo(f.x - n.x, f.y - n.y);
  ctx.lineTo(r.x - n.x, r.y - n.y); ctx.lineTo(r.x + n.x, r.y + n.y);
  ctx.closePath();
}

const UPPER_Z = 3.5;   // above this a vehicle is drawn on the upper level (over the bridge deck)

// Bridge deck of an interchange, with the shadow it throws on the road below. `img` is the
// deck as the scenery painter shaded it (null while it is being painted: plain fill).
function drawDeck(ctx, net, alpha, img) {
  const G = net.ic, XB = G.XB, w = net.laneW, Z = G.Z, Y = G.deckY ?? 1.5 + 3 * w + 1.4;
  ctx.globalAlpha = alpha;
  ctx.fillStyle = "rgba(0,0,0,0.38)";
  // (only into the gap under the bridge: beside it the embankment is as high as the deck)
  const sx0 = Math.max(-XB, -XB + SUNX * Z), sx1 = Math.min(XB, XB + SUNX * Z);
  ctx.fillRect(sx0, -Y + SUNY * Z, sx1 - sx0, 2 * Y);
  ctx.fillStyle = "#3d3d3a"; ctx.fillRect(-XB - 0.15, -Y - 0.15, 2 * XB + 0.3, 2 * Y + 0.3);
  if (img) ctx.drawImage(img.canvas, -img.half, -img.half, 2 * img.half, 2 * img.half);
  else { ctx.fillStyle = "#5a5c5f"; ctx.fillRect(-XB, -Y, 2 * XB, 2 * Y); }
  ctx.globalAlpha = 1;
}

function drawVehicles(ctx, poses, sim, opts, alpha) {
  const { sprites, style } = opts;
  if (!poses.length) return;
  ctx.globalAlpha = alpha;
  if (style === 0) {   // soft shadows first, so none is painted over another vehicle
    for (const p of poses) {
      const L = sprites.looks[lookFor(p.V, sprites)], h = L.kind ? 3 : 1.5;
      drawSprite(ctx, sprites.shadow[L.kind], { x: p.c.x + SUNX * h, y: p.c.y + SUNY * h }, p.ang);
    }
  }
  for (const p of poses) {
    const V = p.V;
    if (style === 0) drawSprite(ctx, sprites.body[lookFor(V, sprites)], p.c, p.ang);
    else {
      ctx.fillStyle = style === 1 ? speedColor(V.v / (0.85 * V.v0)) : DEST_COL[V.dest];
      ctx.beginPath();
      ctx.moveTo(p.f.x + p.n.x, p.f.y + p.n.y); ctx.lineTo(p.f.x - p.n.x, p.f.y - p.n.y);
      ctx.lineTo(p.r.x - p.n.x, p.r.y - p.n.y); ctx.lineTo(p.r.x + p.n.x, p.r.y + p.n.y);
      ctx.fill();
    }
    if (V.crashed) {   // hazard lights
      if (opts.now % 700 < 350)
        for (const q of [add(p.f, p.n), sub(p.f, p.n), add(p.r, p.n), sub(p.r, p.n)]) {
          dot(ctx, q, 0.45, "rgba(255,170,30,0.35)");
          dot(ctx, q, 0.18, "rgb(255,196,70)");
        }
      continue;
    }
    if (V.acc < -1) {   // brake lights
      for (const s of [-1, 1]) {
        const q = add(add(p.r, mul(p.ax, 0.1)), mul(p.n, s * 0.7));
        dot(ctx, q, 0.35, "rgba(255,40,30,0.25)");
        dot(ctx, q, 0.14, "rgb(255,70,50)");
      }
    }
    // indicators, blinking: before leaving a roundabout ring, and while changing lanes
    // (or waiting to) on a highway
    const cur = sim.laneOf(V);
    let side = 0;
    if (cur.kind === K.RING && V.ri + 1 < V.route.length && sim.lane(V.route[V.ri + 1]).kind === K.EXIT &&
        sim.signalsExit(V) && cur.length - V.s < 20) side = 1;
    else if (sim.net.interchange && (V.lcOff || V.deadline >= 0)) side = V.lcOff ? (V.lcSide || 1) : (V.wantSide || 0);
    if (side && opts.time % 0.8 < 0.4)
      for (const t of [0.12, 0.88]) {
        const q = add(add(p.f, mul(sub(p.r, p.f), t)), mul(p.n, 1.02 * side));
        dot(ctx, q, 0.4, "rgba(255,170,30,0.3)");
        dot(ctx, q, 0.15, "rgb(255,196,70)");
      }
  }
  ctx.globalAlpha = 1;
}

function drawOverlay(ctx, sim, keep) {
  const net = sim.net;
  for (const L of net.lanes) {
    if (L.kind === K.CONNECTOR) continue;
    const bins = sim.binSpeed[L.id];
    for (let b = 0; b < bins.length; b++) {
      const s0 = b * BIN, s1 = Math.min(L.length, s0 + BIN);
      if (keep && !keep(L, (s0 + s1) / 2)) continue;
      strip(ctx, L.pos(s0), L.pos(s1), 2.4, speedColor(bins[b], 0.6));
    }
  }
}

// Highway work zone. Ground (drawn under the traffic): the closed lanes tinted, milled asphalt
// where the plant works. Objects (over it): a taper of cones from the median edge across the closed
// lanes, a barrier along the open lane beyond, an arrow-board truck at the end of the taper, an
// excavator loading a tipper, a mixer with its drum turning, and drums now and then further on.
function workGeom(net) {
  const n = net.workLevel, w = net.laneW;
  const L0 = net.lanes[net.workLanes[0][0]], Ln = net.lanes[net.workLanes[n - 1][0]];
  const pts = net.workLanes[n - 1].flatMap((id) => net.lanes[id].pts);
  const dir = Math.sign(pts[pts.length - 1].x - L0.pts[0].x) || 1, x0 = L0.pts[0].x - dir * WORK_SPLIT[0];   // (WORK_X)
  const sgn = Math.sign(L0.pts[0].y);
  const yIn = L0.pts[0].y - sgn * (w / 2 - 0.3);           // median edge of lane 0
  const yEdge = Ln.pts[0].y + sgn * (w / 2);               // edge of the first open lane
  const D = Math.max(...pts.map((p) => (p.x - x0) * dir)), T = 30 * n;   // length of the closure, of the taper
  const yl = (i) => net.lanes[net.workLanes[i][0]].pts[0].y;
  return { n, x0, dir, yIn, yEdge, D, T, yl, sgn };
}
function drawWorkGround(ctx, net) {
  const { x0, dir, yIn, yEdge, D, T, sgn } = workGeom(net);
  ctx.fillStyle = "rgba(255,140,40,0.12)";   // (so the closure reads even zoomed right out)
  ctx.beginPath(); ctx.moveTo(x0, yIn); ctx.lineTo(x0 + dir * T, yEdge); ctx.lineTo(x0 + dir * D, yEdge); ctx.lineTo(x0 + dir * D, yIn); ctx.closePath(); ctx.fill();
  const tiles = workTiles(), pat = ctx.createPattern(tiles.mill, "repeat");
  pat.setTransform(new DOMMatrix([1 / WZ_TILE, 0, 0, 1 / WZ_TILE, 0, 0]));
  ctx.fillStyle = pat;
  const a = x0 + dir * (T + 16), b = x0 + dir * (T + 150), yb = yEdge - sgn * 0.7;
  ctx.fillRect(Math.min(a, b), Math.min(yIn, yb), Math.abs(b - a), Math.abs(yb - yIn));
}
function drawWorkObjects(ctx, net, time, px, S) {
  const { n, x0, dir, yIn, yEdge, D, T, yl, sgn } = workGeom(net);
  const W = workSprites(S);
  const k = Math.max(1, 1.4 * px / 0.38);   // (never smaller than about a pixel and a half)
  const cone = (x, y) => {
    ctx.fillStyle = "rgba(0,0,0,0.35)"; ctx.beginPath(); ctx.arc(x + 0.15 * k, y + 0.2 * k, 0.42 * k, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = "#ff7a1a"; ctx.beginPath(); ctx.arc(x, y, 0.38 * k, 0, 2 * Math.PI); ctx.fill();
    if (k > 1.5) return;
    ctx.fillStyle = "#ffffff"; ctx.beginPath(); ctx.arc(x, y, 0.2, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = "#ff7a1a"; ctx.beginPath(); ctx.arc(x, y, 0.1, 0, 2 * Math.PI); ctx.fill();
  };
  for (let d = 0; d <= T; d += 4) cone(x0 + dir * d, yIn + (yEdge - yIn) * (d / T));
  // barrier along the open lane: a band of orange and white blocks (at least 2 px wide)
  const bw = Math.max(0.55, 2 * px), yb = yEdge - sgn * bw / 2, bar = ctx.createPattern(workTiles().bar, "repeat");
  bar.setTransform(new DOMMatrix([1 / WZ_TILE, 0, 0, 1, 0, 0]));
  const a = x0 + dir * T, b = x0 + dir * D;
  ctx.fillStyle = "rgba(0,0,0,0.3)"; ctx.fillRect(Math.min(a, b) + 0.2, yb - bw / 2 + 0.25, Math.abs(b - a), bw);
  ctx.fillStyle = bar; ctx.fillRect(Math.min(a, b), yb - bw / 2, Math.abs(b - a), bw);
  for (let d = T + 170; d <= D; d += 60)   // drums across the closed lanes now and then
    for (let i = 0; i < n; i++) cone(x0 + dir * d, yl(i));
  // the plant, facing the way the traffic goes
  const ang = dir > 0 ? 0 : Math.PI, h = 1.6;
  const put = (img, sh, x, y, a) => {
    if (sh) drawSprite(ctx, sh, { x: x + SUNX * h, y: y + SUNY * h }, a);
    drawSprite(ctx, img, { x, y }, a);
  };
  const lastY = yl(n - 1);
  // arrow-board truck at the end of the taper, in the lane next to the traffic, arrow flashing
  const ax = x0 + dir * (T + 6);
  put(W.arrow, W.shadow.arrow, ax, lastY, ang);
  if (Math.floor(time * 1.6) % 2 === 0) {
    const bx = ax - dir * 2.6, by = lastY, sy = sgn;   // (on the board at the back, pointing to the open lanes)
    ctx.fillStyle = "#ffd23a";
    ctx.beginPath();
    ctx.moveTo(bx - 0.3, by - 0.75 * sy); ctx.lineTo(bx + 0.3, by - 0.75 * sy); ctx.lineTo(bx + 0.3, by + 0.05 * sy);
    ctx.lineTo(bx + 0.7, by + 0.05 * sy); ctx.lineTo(bx, by + 0.85 * sy); ctx.lineTo(bx - 0.7, by + 0.05 * sy); ctx.lineTo(bx - 0.3, by + 0.05 * sy);
    ctx.closePath(); ctx.fill();
  }
  // excavator loading a tipper: the house slews between the tipper ahead and the median edge
  // (between the closed lanes; it slews only a little, so the boom stays over the closure)
  const ex = x0 + dir * (T + 48), ey = (yl(0) + yl(n - 1)) / 2;
  put(W.tracks, W.shadow.tracks, ex, ey, ang);
  const cyc = (time % 10) / 10, sw = cyc < 0.35 ? 0 : cyc < 0.5 ? (cyc - 0.35) / 0.15 : cyc < 0.85 ? 1 : 1 - (cyc - 0.85) / 0.15;
  const toMedian = ang + dir * sgn * -(n > 1 ? 0.48 : 0.24);   // (towards the median: 28 or 14 degrees)
  const ua = ang + (toMedian - ang) * (0.5 - 0.5 * Math.cos(Math.PI * sw));
  put(W.upper, W.shadow.upper, ex, ey, ua);
  put(W.dump, W.shadow.dump, x0 + dir * (T + 59), ey, ang);
  // mixer further on, drum turning
  const mf = Math.floor(time * 3) % MIXER_FRAMES;
  put(W.mixer[mf], W.shadow.mixer, x0 + dir * (T + 112), lastY, ang);
}

// opts: { dpr, mirror, ground: {layers: [{canvas, half}]} | null, sprites, style, overlay, time,
//         showAggr, fx: {flash: Map(vehicle id -> until ms), rings: [{x, y, t0, kind}]}, now (ms),
//         layer: 0 both levels, 1 lower stands out, 2 upper stands out (interchanges) }
export function drawPanel(ctx, view, sim, opts) {
  const { dpr, mirror, sprites, style } = opts;
  const net = sim.net;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#47552f";
  ctx.fillRect(0, 0, view.w * dpr, view.h * dpr);
  const m = mirror ? -1 : 1;
  ctx.setTransform(dpr * view.z * m, 0, 0, dpr * view.z, dpr * (view.w / 2 + view.panX), dpr * (view.h / 2 + view.panY));

  if (opts.ground) {
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = "high";
    for (const g of opts.ground.layers) ctx.drawImage(g.canvas, -g.half, -g.half, 2 * g.half, 2 * g.half);
  } else drawPlaceholder(ctx, net);

  const poses = vehiclePoses(sim);
  if (net.interchange) {   // two levels: the cross street, the bridge deck, the highway
    const layer = opts.layer || 0, aLow = layer === 2 ? 0.25 : 1, aUp = layer === 1 ? 0.25 : 1;
    const up = (L, s) => L.zAt(s) > UPPER_Z;
    const low = [], high = [];
    for (const p of poses) (up(sim.laneOf(p.V), p.V.s - p.V.len / 2) ? high : low).push(p);
    if (opts.overlay) { ctx.globalAlpha = aLow; drawOverlay(ctx, sim, (L, s) => !up(L, s)); ctx.globalAlpha = 1; }
    drawVehicles(ctx, low, sim, opts, aLow);
    drawDeck(ctx, net, aUp, opts.ground && opts.ground.deck);
    if (net.workLevel) { ctx.globalAlpha = aUp; drawWorkGround(ctx, net); ctx.globalAlpha = 1; }
    if (opts.overlay) { ctx.globalAlpha = aUp; drawOverlay(ctx, sim, up); ctx.globalAlpha = 1; }
    drawVehicles(ctx, high, sim, opts, aUp);
    if (net.workLevel) { ctx.globalAlpha = aUp; drawWorkObjects(ctx, net, sim.time, 1 / view.z, sprites); ctx.globalAlpha = 1; }
  } else {
    if (opts.overlay) drawOverlay(ctx, sim, null);
    drawVehicles(ctx, poses, sim, opts, 1);
  }

  // aggressive drivers: a magenta outline, blinking for a moment after each stunt
  const bangs = [];
  if (opts.showAggr && opts.fx) {
    const px = 1 / view.z;
    for (const p of poses) {
      if (!p.V.aggr || p.V.crashed) continue;   // (a wreck gets the red one below)
      const until = opts.fx.flash.get(p.V.id) || 0, act = until > opts.now;
      if (act && opts.now % 300 < 150) continue;
      ctx.strokeStyle = AGGR_COL; ctx.lineWidth = (act ? 2.6 : 1.5) * px; ctx.lineJoin = "round";
      outline(ctx, p, act ? 0.45 : 0.25);
      ctx.stroke();
      if (act) bangs.push(p.c);
    }
  }
  // wrecks: a red outline blinking with the hazard lights, and over each crash site a warning
  // triangle that keeps its size on screen however far out the view is (so a crash is seen
  // from afar too); both stay as long as the wreck does
  const wrecks = poses.filter((p) => p.V.crashed);
  if (wrecks.length) {
    const px = 1 / view.z, on = Math.floor((opts.now || 0) / 500) % 2 === 0;
    if (on) for (const p of wrecks) { ctx.strokeStyle = CRASH_COL; ctx.lineWidth = 2.4 * px; ctx.lineJoin = "round"; outline(ctx, p, 0.45); ctx.stroke(); }
    const sites = [];
    for (const p of wrecks) {
      const s = sites.find((q) => Math.hypot(q.x - p.c.x, q.y - p.c.y) < 15);
      if (s) { s.x = (s.x * s.n + p.c.x) / (s.n + 1); s.y = (s.y * s.n + p.c.y) / (s.n + 1); s.n++; } else sites.push({ x: p.c.x, y: p.c.y, n: 1 });
    }
    for (const s of sites) warnSign(ctx, s.x, s.y - 14 * px, px);
  }
  if (opts.fx) {   // near misses (yellow) and crashes (red): a ring that spreads and fades
    for (const r of opts.fx.rings) {
      const life = r.kind === "crash" ? 2500 : 1200, age = (opts.now - r.t0) / life;
      if (age < 0 || age > 1) continue;
      ctx.strokeStyle = r.kind === "crash" ? `rgba(255,60,50,${1 - age})` : `rgba(255,225,74,${1 - age})`;
      ctx.lineWidth = 2.5 / view.z;
      ctx.beginPath(); ctx.arc(r.x, r.y, 2 + 7 * age, 0, Math.PI * 2); ctx.stroke();
    }
  }

  if (net.stopControl) {   // stop signs at the kerb of the side-road approaches (and off-ramps)
    for (const L of net.lanes) {
      if (!L.stopSign || (net.interchange ? !L.signPost : L.group % 2)) continue;
      const d = L.dirAt(L.length), p = add(add(L.pts[L.pts.length - 1], mul(leftOf(d), net.laneW / 2 + 1.3)), mul(d, -0.5));
      const r = Math.max(0.55, 3.2 / view.z);
      const oct = (rr) => { ctx.beginPath(); for (let i = 0; i < 8; i++) { const t = Math.PI / 8 + i * Math.PI / 4; ctx.lineTo(p.x + rr * Math.cos(t), p.y + rr * Math.sin(t)); } ctx.closePath(); };
      dot(ctx, { x: p.x + 0.35, y: p.y + 0.35 }, r, "rgba(0,0,0,0.3)");
      oct(r); ctx.fillStyle = "#f4f4f0"; ctx.fill();
      oct(r * 0.84); ctx.fillStyle = "#d6262b"; ctx.fill();
    }
  }
  if (net.signalised) {   // signal heads
    for (const L of net.lanes) {
      if (!L.stopLine || L.group < 0) continue;
      const st = sim.sigFor(L.id).state(L.group);
      const col = st === SigState.GREEN ? "rgb(70,240,110)" : st === SigState.AMBER ? "rgb(255,205,50)" : "rgb(255,60,50)";
      const p = add(L.pts[L.pts.length - 1], mul(L.dirAt(L.length), 1.2));
      const r = 2.6 / view.z;   // constant size on screen
      dot(ctx, { x: p.x + 0.3, y: p.y + 0.3 }, r + 0.3, "rgba(0,0,0,0.35)");
      dot(ctx, p, r + 0.25, "rgb(18,18,18)");
      dot(ctx, p, r + 0.5, col.replace("rgb", "rgba").replace(")", ",0.3)"));
      dot(ctx, p, r, col);
    }
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (bangs.length) {   // "!" over a stunt, in screen space so it never reads mirrored
    ctx.font = "bold 14px Galmuri11, monospace"; ctx.textAlign = "center"; ctx.textBaseline = "bottom";
    ctx.lineWidth = 3; ctx.strokeStyle = "rgba(10,8,20,0.85)"; ctx.fillStyle = AGGR_COL;
    for (const c of bangs) {
      const q = view.toScreen(c, mirror);
      ctx.strokeText("!", q.x, q.y - 10); ctx.fillText("!", q.x, q.y - 10);
    }
    ctx.textAlign = "start";
  }
}

// Arm labels (N/E/S/W plus how many are still waiting to enter), in screen space.
// With style 2 each label also carries the colour of cars leaving by that arm.
// Where each arm's traffic comes from: the start of its inbound lanes (cached on the network).
function armStarts(net) {
  if (net._armStarts) return net._armStarts;
  const out = [0, 1, 2, 3].map(() => ({ x: 0, y: 0, n: 0 }));
  for (const L of net.lanes) {
    if (L.internal || L.prev.length || L.arm < 0 || L.arm > 3 || (L.kind !== K.INBOUND && L.kind !== K.HIGHWAY)) continue;
    const o = out[L.arm]; o.x += L.pts[0].x; o.y += L.pts[0].y; o.n++;
  }
  net._armStarts = out.map((o, a) => (o.n ? { x: o.x / o.n, y: o.y / o.n } : mul(armDir(a), net.armLen || 100)));
  return net._armStarts;
}

// Arm names, placed where the arm's road leaves the panel (or at its far end, if that is in
// view). Cars waiting to come on (the queue beyond the end of the road) show as "+42" beside
// the name, yellow turning red as the queue grows.
export function drawArmLabels(ctx, view, sim, mirror, names, dpr, style = 0) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.font = "11px Galmuri11, monospace";
  ctx.textBaseline = "middle";
  const starts = armStarts(sim.net), M = 16;
  for (let a = 0; a < 4; a++) {
    const u = armDir(a), side = mul(leftOf(u), -13);
    const c = view.toScreen(side, mirror), e = view.toScreen(add(starts[a], side), mirror);
    // walk from the far end towards the centre until inside the panel (less a margin)
    let t = 1;
    const inside = (q) => q.x > M && q.x < view.w - M && q.y > M && q.y < view.h - M;
    const at = (t) => ({ x: c.x + (e.x - c.x) * t, y: c.y + (e.y - c.y) * t });
    if (!inside(e)) { let lo = 0, hi = 1; if (inside(c)) { for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (inside(at(m))) lo = m; else hi = m; } t = lo; } }
    const p = at(t);
    const name = names[a], n = sim.waiting[a].length, extra = n ? ` +${n}` : "";
    const sw = style === 2 ? 14 : 0;   // colour swatch width
    const tn = ctx.measureText(name).width, tw = tn + ctx.measureText(extra).width + sw;
    const x = clamp(p.x - tw / 2 - 5, 2, view.w - tw - 12), y = clamp(p.y - 9, 2, view.h - 20);
    ctx.fillStyle = "rgba(10,12,14,0.62)";
    ctx.fillRect(x, y, tw + 10, 18);
    if (sw) { ctx.fillStyle = DEST_COL[a]; ctx.fillRect(x + 5, y + 4, 10, 10); }
    ctx.fillStyle = "#f0f0f0";
    ctx.fillText(name, x + 5 + sw, y + 9);
    if (n) {   // yellow at a few cars, red from about a hundred
      const k = clamp(Math.log10(n) / 2, 0, 1);
      ctx.fillStyle = `rgb(255,${Math.round(214 - 140 * k)},${Math.round(74 - 10 * k)})`;
      ctx.fillText(extra, x + 5 + sw + tn, y + 9);
    }
  }
}

// Headline numbers and per-arm table drawn over the panel (desktop and tablet).
export function drawStats(ctx, view, lines, table, dpr) {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.textBaseline = "top";
  // a line too long for the box goes on over the next one (broken at a space, indented)
  const wrap = (text, font, maxW) => {
    ctx.font = font;
    if (ctx.measureText(text).width <= maxW) return [text];
    const out = [], words = text.split(" ");
    let cur = "";
    for (const wd of words) {
      const next = cur ? cur + " " + wd : wd;
      if (cur && ctx.measureText(next).width > maxW) { out.push(cur); cur = "  " + wd; }
      else cur = next;
    }
    if (cur) out.push(cur);
    return out;
  };
  const box = (x, y, rows, w) => {
    const items = [];
    rows.forEach((r, i) => {
      const font = i === 0 ? "12px Galmuri11, monospace" : "11px Galmuri11, monospace";
      for (const piece of wrap(r, font, w - 14)) items.push([piece, font, i === 0 ? "#ffffff" : "#d4dad4"]);
    });
    ctx.fillStyle = "rgba(10,12,14,0.66)";
    ctx.fillRect(x, y, w, items.length * 15 + 10);
    items.forEach(([t, font, col], i) => { ctx.font = font; ctx.fillStyle = col; ctx.fillText(t, x + 7, y + 6 + i * 15); });
    return items.length;
  };
  box(6, 6, lines, 248);
  if (table && view.h > 380) {
    // table: rows of cells, drawn at fixed column positions (the font is not monospaced)
    const colX = [7, 34, 76, 118, 164, 202], w = 248, y0 = view.h - (table.length * 15 + 16);
    ctx.fillStyle = "rgba(10,12,14,0.66)";
    ctx.fillRect(6, y0, w, table.length * 15 + 10);
    ctx.font = "11px Galmuri11, monospace";
    table.forEach((row, i) => {
      ctx.fillStyle = i === 0 ? "#ffffff" : "#d4dad4";
      row.forEach((cell, j) => ctx.fillText(cell, 6 + colX[j], y0 + 6 + i * 15));
    });
  }
}
