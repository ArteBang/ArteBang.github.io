// Per-pixel painting helpers shared by the ground renderer and the vehicle sprites.
// Ported from the `photo` namespace of junction_lab_7.cpp.

export const mk = (r, g, b) => ({ r, g, b });
export const mix = (a, b, t) => ({ r: a.r + (b.r - a.r) * t, g: a.g + (b.g - a.g) * t, b: a.b + (b.b - a.b) * t });
export const mulc = (a, f) => ({ r: a.r * f, g: a.g * f, b: a.b * f });
export const addc = (a, f) => ({ r: a.r + f, g: a.g + f, b: a.b + f });
export const rgbi = (r, g, b) => ({ r: r / 255, g: g / 255, b: b / 255 });
export const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const sstep = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };

// ---------------------------------------------------------------- noise
export function hash3(x, y, s) {
  let h = (Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(s, -2048144777)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}
export const rnd = (x, y, s) => (hash3(x, y, s) & 0xffffff) / 16777216;

export function vnoise(x, y, s) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = rnd(xi, yi, s), b = rnd(xi + 1, yi, s), c = rnd(xi, yi + 1, s), d = rnd(xi + 1, yi + 1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

export function fbm(x, y, oct, s) {   // fractal noise: several octaves of value noise
  let sum = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise(x, y, s + i * 101);
    norm += amp;
    x = x * 2.03 + 17.1; y = y * 2.03 - 9.7; amp *= 0.5;
  }
  return sum / norm;
}

// ---------------------------------------------------------------- image (straight RGBA, 0..1)
export class Img {
  constructor(w, h) { this.w = w; this.h = h; this.d = new Float32Array(w * h * 4); }
  set(x, y, c, a = 1) { const i = (y * this.w + x) * 4, d = this.d; d[i] = c.r; d[i + 1] = c.g; d[i + 2] = c.b; d[i + 3] = a; }
  over(x, y, c, a) {   // alpha-composite c over the pixel
    if (x < 0 || y < 0 || x >= this.w || y >= this.h || a <= 0) return;
    const i = (y * this.w + x) * 4, d = this.d;
    const oa = d[i + 3], na = a + oa * (1 - a);
    d[i] = (c.r * a + d[i] * oa * (1 - a)) / na;
    d[i + 1] = (c.g * a + d[i + 1] * oa * (1 - a)) / na;
    d[i + 2] = (c.b * a + d[i + 2] * oa * (1 - a)) / na;
    d[i + 3] = na;
  }
  toRGBA8() {
    const out = new Uint8ClampedArray(this.w * this.h * 4), d = this.d;
    for (let i = 0; i < d.length; i++) out[i] = Math.round(clamp01(d[i]) * 255);
    return out;
  }
}

// ---------------------------------------------------------------- signed distances (metres)
export function sdSeg(px, py, ax, ay, bx, by) {
  const abx = bx - ax, aby = by - ay;
  let t = ((px - ax) * abx + (py - ay) * aby) / Math.max(abx * abx + aby * aby, 1e-12);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  const dx = px - (ax + abx * t), dy = py - (ay + aby * t);
  return Math.sqrt(dx * dx + dy * dy);
}
export function sdBoxSeg(px, py, a, b, hw) {   // flat-ended stroke from a to b
  const dx = b.x - a.x, dy = b.y - a.y, L = Math.max(Math.hypot(dx, dy), 1e-9);
  const ux = dx / L, uy = dy / L, nx = uy, ny = -ux;
  const qx = px - (a.x + b.x) / 2, qy = py - (a.y + b.y) / 2;
  const x = Math.abs(qx * ux + qy * uy) - L / 2, y = Math.abs(qx * nx + qy * ny) - hw;
  const ox = Math.max(x, 0), oy = Math.max(y, 0);
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(x, y), 0);
}
export function sdRoundBox(u, v, hx, hy, r) {
  const qx = Math.abs(u) - hx + r, qy = Math.abs(v) - hy + r;
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - r;
}
export function insidePoly(px, py, P) {
  let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++)
    if ((P[i].y > py) !== (P[j].y > py) && px < (P[j].x - P[i].x) * (py - P[i].y) / (P[j].y - P[i].y) + P[i].x) inside = !inside;
  return inside;
}
export function sdPoly(px, py, P) {
  let d = 1e18;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) d = Math.min(d, sdSeg(px, py, P[j].x, P[j].y, P[i].x, P[i].y));
  return insidePoly(px, py, P) ? -d : d;
}

// ---------------------------------------------------------------- vehicles
// kind 0 car, 1 bus, 2 lorry
export function defaultLooks() {
  const v = [];
  const pal = [[232, 232, 228], [236, 236, 234], [222, 224, 222], [186, 188, 192], [170, 174, 178],
    [118, 122, 126], [92, 94, 98], [28, 28, 32], [22, 24, 28], [148, 24, 28],
    [168, 30, 34], [34, 66, 132], [24, 40, 84], [104, 28, 38], [192, 172, 132],
    [58, 92, 68], [226, 228, 226], [42, 42, 46]];
  for (const c of pal) { const body = rgbi(...c); v.push({ kind: 0, body, accent: body }); }
  v.push({ kind: 1, body: rgbi(230, 230, 224), accent: rgbi(196, 36, 40) });
  v.push({ kind: 1, body: rgbi(224, 226, 228), accent: rgbi(28, 86, 166) });
  v.push({ kind: 2, body: rgbi(30, 68, 148), accent: rgbi(214, 214, 208) });
  v.push({ kind: 2, body: rgbi(196, 196, 192), accent: rgbi(64, 112, 82) });
  v.push({ kind: 2, body: rgbi(206, 156, 40), accent: rgbi(176, 176, 172) });
  return v;
}

export const vehicleSize = (kind) => (kind ? [5.0, 1.25] : [2.25, 0.9]);

// Colour of the vehicle at local point (u forward, v sideways), metres; null outside it.
export function vehicleAt(L, u, v) {
  const [hx, hy] = vehicleSize(L.kind);
  const av = Math.abs(v), t = av / hy;
  const glass = rgbi(16, 20, 28);
  if (L.kind === 0) {
    if (sdRoundBox(u, v, hx, hy, 0.5) > 0) {
      const mx = u - (hx - 1.9), my = av - (hy + 0.1);
      if (mx * mx + my * my < 0.13 * 0.13) return mulc(L.body, 0.6);   // mirrors
      return null;
    }
    let c = mulc(L.body, 0.68 + 0.42 * (1 - t * t));   // rounded body: brighter along the crown
    const roofZone = u > -hx + 1.0 && u < hx - 1.95;
    if (u >= hx - 1.95 && u <= hx - 1.15 && av < hy - 0.16 - (u - (hx - 1.95)) * 0.1) {
      const g = (u - (hx - 1.95)) / 0.8;
      c = mix(glass, rgbi(78, 92, 110), 0.45 * (1 - g) * (1 - t));   // windscreen with sky reflection
    } else if (u >= -hx + 0.45 && u <= -hx + 1.0 && av < hy - 0.26) {
      c = mix(glass, rgbi(60, 70, 84), 0.25 * (1 - t));
    } else if (roofZone && av < hy - 0.27) {
      c = mulc(L.body, 0.95 + 0.12 * (1 - t * t));
      if (av < 0.16) c = addc(c, 0.05);
    } else if (roofZone && av < hy - 0.1) c = glass;
    if (u > hx - 0.15 && av > hy - 0.55 && av < hy - 0.2) c = rgbi(232, 228, 204);
    if (u < -hx + 0.12 && av > hy - 0.55 && av < hy - 0.18) c = rgbi(118, 14, 18);
    return c;
  }
  if (L.kind === 1) {   // bus
    if (sdRoundBox(u, v, hx, hy, 0.3) > 0) return null;
    let c = mulc(L.body, 0.8 + 0.22 * (1 - t * t));
    if (av > hy - 0.13 && u > -hx + 0.4 && u < hx - 0.5) c = glass;
    if (v > hy - 0.34 && v <= hy - 0.13 && u > -hx + 0.3 && u < hx - 0.3) c = L.accent;
    if (Math.abs(u) < 1.7 && av < 0.8) {
      c = rgbi(198, 200, 198);
      if (Math.abs(u) % 0.25 < 0.07 && av < 0.65) c = rgbi(140, 142, 140);
    }
    if ((u > -hx + 1.0 && u < -hx + 1.9 && av < 0.5) || (u > hx - 2.9 && u < hx - 2.0 && av < 0.5)) c = rgbi(150, 156, 162);
    if (u > hx - 0.3) c = glass;
    return c;
  }
  // lorry: cab, gap, cargo box with ribs
  if (u > hx - 2.0) {
    if (sdRoundBox(u - (hx - 1.0), v, 1.0, hy - 0.05, 0.3) > 0) return null;
    let c = mulc(L.body, 0.78 + 0.28 * (1 - t * t));
    if (u > hx - 0.45 && av < hy - 0.2) c = glass;
    return c;
  }
  if (u < hx - 2.25) {
    const half = (2 * hx - 2.25) / 2;
    if (sdRoundBox(u - (hx - 2.25 - half), v, half, hy, 0.1) > 0) return null;
    let c = mulc(L.accent, 0.84 + 0.12 * (1 - t * t));
    if ((u + hx) % 0.9 < 0.07) c = mulc(c, 0.84);
    if (av > hy - 0.12) c = mulc(c, 0.8);
    return c;
  }
  return null;
}

// Supersampled (ss x ss per pixel) vehicle at pixel centre (cx, cy), heading ang (radians, y down).
export function drawVehicleInto(im, L, k, cx, cy, ang, ss = 4) {
  const [hx, hy] = vehicleSize(L.kind);
  const rad = (Math.hypot(hx, hy) + 0.4) * k + 1;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++)
    for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++) {
      if (x < 0 || y < 0 || x >= im.w || y >= im.h) continue;
      let r = 0, g = 0, b = 0, cnt = 0;
      for (let sy = 0; sy < ss; sy++)
        for (let sx = 0; sx < ss; sx++) {
          const ox = (x + (sx + 0.5) / ss - cx) / k, oy = (y + (sy + 0.5) / ss - cy) / k;
          const c = vehicleAt(L, ox * ca + oy * sa, -ox * sa + oy * ca);
          if (c) { r += c.r; g += c.g; b += c.b; cnt++; }
        }
      if (cnt) im.over(x, y, mk(r / cnt, g / cnt, b / cnt), cnt / (ss * ss));
    }
}

export function drawVehicleShadowInto(im, kind, k, cx, cy, ang, strength = 0.55) {
  const [hx, hy] = vehicleSize(kind);
  const blur = 0.4, rad = (Math.hypot(hx, hy) + blur + 0.3) * k + 1;
  const ca = Math.cos(ang), sa = Math.sin(ang);
  for (let y = Math.floor(cy - rad); y <= Math.ceil(cy + rad); y++)
    for (let x = Math.floor(cx - rad); x <= Math.ceil(cx + rad); x++) {
      if (x < 0 || y < 0 || x >= im.w || y >= im.h) continue;
      const ox = (x + 0.5 - cx) / k, oy = (y + 0.5 - cy) / k;
      const sd = sdRoundBox(ox * ca + oy * sa, -ox * sa + oy * ca, hx, hy, kind ? 0.3 : 0.5);
      const a = strength * (1 - sstep(-blur, blur, sd));
      if (a > 0.002) im.over(x, y, mk(0.02, 0.03, 0.03), a);
    }
}

// One unrotated sprite (heading +x), drawn at k px/m. Returns {w, h, data (RGBA8)}.
export function vehicleSprite(L, k, shadow = false) {
  const [hx, hy] = vehicleSize(L.kind);
  const e = shadow ? 0.8 : 0.4;
  const w = Math.ceil(2 * (hx + e) * k) + 4, h = Math.ceil(2 * (hy + e) * k) + 4;
  const im = new Img(w, h);
  if (shadow) drawVehicleShadowInto(im, L.kind, k, w / 2, h / 2, 0);
  else drawVehicleInto(im, L, k, w / 2, h / 2, 0);
  return { w, h, data: im.toRGBA8() };
}

// ---------------------------------------------------------------- work-zone plant (highway closure)
// Top-down, heading +x, local u forward / v sideways (metres). kinds: "arrow" (arrow-board truck),
// "mixer" (drum turned by phase 0..1), "dump" (tipper with a load of earth), "tracks", "upper"
// (excavator: undercarriage, and the house with boom and bucket, centred on the slewing ring).
export const WORK_SIZE = { arrow: [3.6, 1.25], mixer: [4.6, 1.25], dump: [4.0, 1.25], tracks: [2.3, 1.45], upper: [7.6, 1.5] };
const glassC = rgbi(16, 20, 28), yel = rgbi(240, 178, 30), dark = rgbi(38, 40, 44);
function cab(u, v, hx, hy, body) {   // cab at the front: u in (hx - 2, hx]
  if (sdRoundBox(u - (hx - 1.0), v, 1.0, hy - 0.05, 0.3) > 0) return null;
  const t = Math.abs(v) / hy;
  let c = mulc(body, 0.78 + 0.28 * (1 - t * t));
  if (u > hx - 0.45 && Math.abs(v) < hy - 0.2) c = glassC;
  if (u > hx - 1.75 && u < hx - 1.5 && Math.abs(v) < hy - 0.3) c = mulc(body, 0.6);   // roof edge
  return c;
}
export function workAt(kind, u, v, phase = 0) {
  const [hx, hy] = WORK_SIZE[kind], av = Math.abs(v), t = av / hy;
  if (kind === "arrow") {
    if (u > hx - 2.0) return cab(u, v, hx, hy, yel);
    if (u > hx - 2.25 || sdRoundBox(u - (hx - 2.25 - (2 * hx - 2.25) / 2), v, (2 * hx - 2.25) / 2, hy, 0.1) > 0) return null;
    if (u < -hx + 0.35) return (Math.floor((u + v) / 0.45) & 1) ? rgbi(250, 250, 246) : rgbi(255, 118, 26);   // rear chevrons
    if (u < -hx + 2.0) return av > hy - 0.12 ? rgbi(70, 72, 76) : rgbi(20, 21, 24);   // the board, folded up facing back
    let c = mulc(rgbi(150, 152, 150), 0.85 + 0.15 * (1 - t * t));
    if ((u + hx) % 0.6 < 0.06) c = mulc(c, 0.8);
    return c;
  }
  if (kind === "mixer") {
    if (u > hx - 2.0) return cab(u, v, hx, hy, rgbi(232, 232, 226));
    if (u > hx - 2.3 || u < -hx + 0.2) return null;
    // drum: a cylinder narrowing to the back (the rear cone), on a dark chassis
    const u0 = -hx + 0.2, u1 = hx - 2.3, f = (u - u0) / (u1 - u0);
    const r = (hy - 0.05) * (f < 0.3 ? 0.55 + 0.45 * Math.sqrt(f / 0.3) : f > 0.92 ? Math.sqrt(Math.max(0, (1 - f) / 0.08)) * 0.4 + 0.6 : 1);
    if (av > r) return av < hy - 0.05 ? dark : null;
    const tt = av / r;
    let c = mulc(rgbi(236, 122, 34), 0.62 + 0.5 * Math.sqrt(1 - tt * tt));
    const w = (u * 0.9 + Math.asin(Math.min(1, v / r)) * 1.1 + phase * 1.6) % 0.8;   // spiral bands turning
    if ((w + 0.8) % 0.8 < 0.28) c = mix(c, rgbi(250, 248, 240), 0.85);
    return c;
  }
  if (kind === "dump") {
    if (u > hx - 2.0) return cab(u, v, hx, hy, yel);
    if (u > hx - 2.25) return null;
    const half = (2 * hx - 2.25) / 2;
    if (sdRoundBox(u - (hx - 2.25 - half), v, half, hy, 0.1) > 0) return null;
    if (av > hy - 0.16 || u < -hx + 0.16 || u > hx - 2.41) return mulc(rgbi(206, 150, 34), 0.8 + 0.2 * (1 - t));   // tipper sides
    const n = fbm(u * 2.2, v * 2.2, 3, 7), heap = 1 - Math.min(1, Math.hypot((u + 0.4) / (half * 0.9), v / hy));
    return mulc(rgbi(118, 86, 58), 0.7 + 0.35 * n + 0.25 * heap);   // earth, heaped in the middle
  }
  if (kind === "tracks") {
    if (av > hy || Math.abs(u) > hx) return null;
    if (av > hy - 0.6) return (u + hx) % 0.32 < 0.1 ? rgbi(24, 25, 27) : rgbi(58, 60, 63);   // track pads
    if (av < 0.5 && Math.abs(u) < 1.2) return rgbi(48, 50, 52);
    return null;
  }
  // excavator house, boom, arm and bucket
  const house = sdRoundBox(u + 0.2, v, 1.55, 1.3, 0.35);
  if (house <= 0) {
    if (u < -1.35) return mulc(yel, 0.62 + 0.1 * (1 - t));   // counterweight
    if (u > 0.05 && u < 1.25 && v > 0.15 && v < 1.15) return u > 1.0 ? glassC : mulc(yel, 0.86);   // cab
    let c = mulc(yel, 0.82 + 0.25 * (1 - t * t));
    if (Math.abs(u + 0.2) < 0.32 && av < 0.32) c = mulc(yel, 0.6);   // slewing ring cover
    return c;
  }
  const by = -0.45;
  if (u > 0.9 && u < 4.9 && Math.abs(v - by) < 0.24 - (u - 0.9) * 0.02) return mulc(yel, 0.88 + 0.12 * (1 - Math.abs(v - by) / 0.24));   // boom
  if (u >= 4.9 && u < 6.7 && Math.abs(v - by) < 0.17) return mulc(yel, 0.8);   // arm
  if (u >= 6.6 && u < 7.5 && Math.abs(v - by) < 0.55) return u > 7.38 ? rgbi(150, 150, 146) : rgbi(60, 62, 64);   // bucket, teeth
  return null;
}
// Supersampled sprite at k px/m (shadow: the outline only, dark).
export function workSprite(kind, k, phase = 0, shadow = false) {
  const [hx, hy] = WORK_SIZE[kind];
  const w = Math.ceil(2 * (hx + 0.4) * k) + 4, h = Math.ceil(2 * (hy + 0.4) * k) + 4, ss = 3;
  const im = new Img(w, h);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      let r = 0, g = 0, b = 0, cnt = 0;
      for (let sy = 0; sy < ss; sy++)
        for (let sx = 0; sx < ss; sx++) {
          const c = workAt(kind, (x + (sx + 0.5) / ss - w / 2) / k, (y + (sy + 0.5) / ss - h / 2) / k, phase);
          if (c) { r += c.r; g += c.g; b += c.b; cnt++; }
        }
      if (!cnt) continue;
      if (shadow) im.over(x, y, mk(0.02, 0.03, 0.03), 0.5 * cnt / (ss * ss));
      else im.over(x, y, mk(r / cnt, g / cnt, b / cnt), cnt / (ss * ss));
    }
  return { w, h, data: im.toRGBA8() };
}
