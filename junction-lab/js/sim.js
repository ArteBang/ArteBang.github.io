// Microscopic simulation of one junction. Ported from junction_lab_7.cpp
// (SignalCtl, ArrivalGen, Simulation). Runs unchanged in the browser, in a
// Web Worker and in Node (tools/headless.mjs).

import { Rng, clamp, mag, sub, add, mul, unit, leftOf, dot, distToPolyline } from "./geom.js?v=7d7";
import { LaneKind as K, buildNetwork } from "./network.js?v=7d7";

export const DT = 0.1;          // simulation step (s)
export const WINDOW = 900;      // rolling statistics window (s)
export const BIN = 6;           // flow-map bin length (m)
export const SAT_FLOW = 1550;   // through/near-turn lane queue discharge measured in this model (veh/h)
export const AMBER_T = 3, ALLRED_T = 2;
export const MIN_G = 7, MAX_G = 45, GAP_T = 3;
export const MISSED_DETOUR = 180;   // s: on to the next interchange and back (a missed exit)
export const TTC_NEAR = 1.5;    // near miss: time to collision below this (s)
export const NEAR_DV = 3.0;     // ... while closing in at least this fast (m/s), so ordinary queue stops do not count
export const JUMP_BACK = 15;    // a queue jumper is back in its own lane this far before the stop line (m)
export const CRASH_HOLD = 180;  // crashed cars stay this long (s)

// Roundabout entries (gapsOK, decideEntry): the critical headways measured in the field are
// cut by TC_CAL here, and a driver pulling out of the give-way line accelerates LAUNCH times
// harder until on the ring. Measured drivers roll up and judge the gap on the move; ours come
// to a full halt and start again, which costs time the field values do not include. The two
// were set so that entry capacity follows the HCM 6th edition curves (tools/capH.mjs).
const TC_CAL = 1.5, LAUNCH = 1.5;
// work zone: a car in a lane closed ahead merges in the last ZIP_LEN metres, taking turns with the
// open lane (zip merge); further back it keeps rolling, at most ZIP_DV faster than that lane (m, m/s)
const ZIP_LEN = 50, ZIP_DV = 6, ZIP_SLOW = 8;   // (open lane slower than ZIP_SLOW m/s: "slow")

export function defaultParams() {
  return {
    demand: [450, 450, 450, 450],   // arrivals per arm, veh/h (canonical arm order N E S W)
    nearPct: 20, farPct: 20,        // near-side and crossing (far-side) turn shares, %
    heavyPct: 6,
    gapAccept: 2.0,
    indicatorPct: 30,
    reactTime: 1.0,
    phasing: -1,                    // 0 two-phase permissive, 1 split, 2 protected crossing turns,
                                    // -1 automatic: permissive with one lane each way, protected with more
    control: 2,                     // 0 fixed, 1 Webster, 2 actuated
    workZone: 0,                    // interchanges: highway lanes closed by a work zone (one carriageway)
    fixedCycle: 90,
    ringRadius: 18,
    aggrPct: 5,                     // share of aggressive drivers among new arrivals, %
    crashes: false,                 // real collisions: victims react late and brake at most 7 m/s^2 (on when crashPct > 0)
    crashPct: 0,                    // chance (%) that a near miss becomes a crash: the driver caught out does not react
    seed: 2026,
  };
}

const GREEN = 0, AMBER = 1, RED = 2;
export const SigState = { GREEN, AMBER, RED };

// Signal groups: 2*arm = through/near-turn lane, 2*arm+1 = crossing-turn pocket.
export class SignalCtl {
  constructor() { this.phases = []; this.phase = 0; this.stage = 0; this.t = 0; this.gapTimer = 0; this.cycle = 0; this.elapsed = 0; this.greens = []; this.effGreen = new Float64Array(8); }
  has(ph, g) { return this.phases[ph].includes(g); }
  state(g) {
    if (g < 0) return GREEN;
    if (!this.has(this.phase, g)) return RED;
    return this.stage === 0 ? GREEN : this.stage === 1 ? AMBER : RED;
  }
  setup(p) {
    if (p.phases) this.phases = p.phases;
    else if (p.phasing === 0) this.phases = [[0, 1, 4, 5], [2, 3, 6, 7]];
    else if (p.phasing === 1) this.phases = [[0, 1], [2, 3], [4, 5], [6, 7]];
    else this.phases = [[0, 4], [1, 5], [2, 6], [3, 7]];
    this.phase = 0; this.stage = 0; this.t = 0; this.gapTimer = 0; this.elapsed = 0;
    this.effGreen.fill(0);
    this.plan(p);
  }
  // Cycle length and green splits. Webster: C0 = (1.5 L + 5) / (1 - Y).
  plan(p) {
    const n = this.phases.length, lost = n * 4;
    if (p.phases) {   // interchange terminal: equal splits of the fixed cycle (or actuated)
      this.cycle = p.fixedCycle;
      this.greens = new Array(n).fill(Math.max(p.fixedCycle - n * (AMBER_T + ALLRED_T), 5 * n) / n);
      return;
    }
    let Y = 0; const y = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      for (const g of this.phases[i]) {
        const arm = g >> 1, cross = (g & 1) === 1;
        const share = (cross ? p.farPct : 100 - p.farPct) / 100;
        const q = p.demand[arm] * share * (1 + p.heavyPct / 100);
        const s = cross ? (p.phasing === 0 ? 750 : 1650) : SAT_FLOW * (p.lanes || 1);
        y[i] = Math.max(y[i], q / s);
      }
      Y += y[i];
    }
    let C = p.fixedCycle;
    if (p.control !== 0) C = Y < 0.92 ? clamp((1.5 * lost + 5) / (1 - Y), 40, 150) : 150;
    const usable = Math.max(C - n * (AMBER_T + ALLRED_T), 5 * n);
    this.greens = new Array(n).fill(usable / n);
    if (p.control === 1 && Y > 1e-6) for (let i = 0; i < n; i++) this.greens[i] = Math.max(5, usable * y[i] / Y);
    this.cycle = C;
  }
  update(dt, p, demand, detect) {
    this.t += dt; this.elapsed += dt;
    if (this.stage < 2) for (const g of this.phases[this.phase]) this.effGreen[g] += dt;
    const n = this.phases.length;
    if (this.stage === 0) {
      let end;
      if (p.control === 2) {
        let active = false, other = false;
        for (const g of this.phases[this.phase]) active = active || detect[g];
        for (let i = 0; i < n; i++) if (i !== this.phase) for (const g of this.phases[i]) other = other || demand[g];
        this.gapTimer = active ? 0 : this.gapTimer + dt;
        end = other && this.t >= MIN_G && (this.gapTimer >= GAP_T || this.t >= MAX_G);
      } else end = this.t >= this.greens[this.phase];
      if (end) { this.stage = 1; this.t = 0; }
    } else if (this.stage === 1) {
      if (this.t >= AMBER_T) { this.stage = 2; this.t = 0; }
    } else if (this.t >= ALLRED_T) {
      let nxt = (this.phase + 1) % n;
      if (p.control === 2) {   // skip phases nobody is waiting for
        for (let k = 1; k <= n; k++) {
          const c = (this.phase + k) % n;
          let d = false;
          for (const g of this.phases[c]) d = d || demand[g];
          if (d) { nxt = c; break; }
        }
      } else if (nxt === 0) this.plan(p);
      this.phase = nxt; this.stage = 0; this.t = 0; this.gapTimer = 0;
      for (const g of this.phases[this.phase]) this.effGreen[g] -= 2;   // start-up lost time
    }
  }
}

// One shared stream of arrivals; both junctions receive identical vehicles.
export class ArrivalGen {
  constructor() { this.rng = new Rng(1); this.nextT = [0, 0, 0, 0]; this.lastQ = [0, 0, 0, 0]; this.nextId = 0; }
  headway(q) {   // shifted exponential: Poisson-like but with a minimum spacing
    if (q < 1) return 1e12;
    const mean = 3600 / q, hmin = Math.min(1, 0.5 * mean);
    return hmin - (mean - hmin) * Math.log(1 - this.rng.next());
  }
  reset(seed, p) {
    this.rng.seed(seed); this.nextId = 0;
    for (let a = 0; a < 4; a++) { this.lastQ[a] = p.demand[a]; this.nextT[a] = this.headway(p.demand[a]) * this.rng.next(); }
  }
  make(a, t, p) {
    const r = this.rng;
    const s = { id: this.nextId++, origin: a, t };
    const x = r.uni(0, 100);
    const near = p.armShares ? p.armShares[a][0] : p.nearPct, far = p.armShares ? p.armShares[a][1] : p.farPct;
    const mv = x < near ? 1 : x < near + far ? 3 : 2;
    s.dest = (a + mv) % 4;
    s.heavy = r.uni(0, 100) < p.heavyPct;
    if (s.heavy) { s.v0f = r.uni(0.9, 1.05); s.T = r.uni(1.3, 1.7); s.amax = r.uni(0.7, 1.0); s.gapf = r.uni(1.1, 1.4); s.bcomf = 1.6; s.s0 = 2.5; }
    else { s.v0f = r.uni(0.9, 1.1); s.T = r.uni(0.9, 1.3); s.amax = r.uni(1.3, 2.0); s.gapf = r.uni(0.8, 1.25); s.bcomf = 2.0; s.s0 = 2.0; }
    s.uind = r.next();
    s.look = r.next();   // which paint job (drawing only)
    // personality; drawn for every vehicle so the stream does not depend on the slider
    s.uaggr = r.next();
    s.ra = [r.next(), r.next(), r.next(), r.next()];
    s.aggr = s.uaggr * 100 < p.aggrPct;
    s.ulane = r.next();   // which lane, where a driver has a choice
    return s;
  }
  generate(now, p, out) {
    for (let a = 0; a < 4; a++) {
      if (p.demand[a] !== this.lastQ[a]) { this.lastQ[a] = p.demand[a]; this.nextT[a] = now + this.headway(p.demand[a]); }
      while (this.nextT[a] <= now) {
        out.push(this.make(a, this.nextT[a], p));
        this.nextT[a] += this.headway(p.demand[a]);
      }
    }
  }
}

// Free speed of a vehicle on a lane: its own desire scaled to the posted limit, capped by the curve.
export function vFreeOf(V, L) { return Math.min(V.v0 * L.limit / 13.9, L.vmax); }

function pickRoute(net, sp) {
  if (net.spawnRoutes) {   // weighted lane choice (interchanges)
    const opts = net.spawnRoutes[sp.origin][sp.dest];
    let acc = 0;
    for (const [r, wt] of opts) { acc += wt; if (sp.ulane < acc) return r; }
    return opts[opts.length - 1][0];
  }
  const opts = net.routeAlt && net.routeAlt[sp.origin][sp.dest];
  if (!opts || opts.length < 2) return net.route[sp.origin][sp.dest];
  return opts[Math.min(opts.length - 1, Math.floor(sp.ulane * opts.length))];
}

function makeVehicle(sp, net) {
  const A = sp.aggr, ra = sp.ra;
  let { v0f, T, amax, bcomf, s0, gapf } = sp;
  if (A) {   // aggressive driver (planning doc, section 4); a lorry keeps its lorry dynamics
    gapf = 0.5 + 0.2 * ra[0];
    if (!sp.heavy) { T = 0.5 + 0.3 * ra[1]; s0 = 1.0; v0f = 1.15 + 0.15 * ra[2]; amax = 2.0 + ra[3]; bcomf = 3.0; }
    else { T = Math.max(0.9, T - 0.5); s0 = 1.5; }
  }
  const V = {
    id: sp.id, origin: sp.origin, dest: sp.dest, heavy: sp.heavy, look: sp.look,
    route: pickRoute(net, sp), ri: 0,
    s: 0, v: 0, acc: 0,
    len: sp.heavy ? 10 : 4.5, wid: sp.heavy ? 2.5 : 1.8,
    v0: (sp.heavy ? 12.5 : 13.9) * v0f, T, amax, bcomf, s0, gapf,
    tArrive: sp.t, tEnter: -1, freeTime: 0,
    committed: false, holding: false, done: false, isStopped: false,
    holdLane: -1, stops: 0, holdS: 0, uind: sp.uind, okSince: -1, haltT: -1,
    aggr: A, polite: A ? 0 : 0.5, bsafe: A ? 5 : 2, react: A ? 0.3 : -1, amberGo: A ? 1.5 : 3.0,
    gapAhead: 1e9, leadIdx: -1, accCF: 0, stoppedAtLine: false,
    jump: false, jumpPocket: -1, jumpMain: -1, origRoute: null,
    lcOff: null, lcT: 0, lcDur: 1, lastLC: -1e9, deadline: -1, deadlineLane: -1, yieldFor: -1, yieldUntil: 0, zip: false, letInAt: -1e9,
    crashed: false, crashT: 0, surpriseUntil: -1, accHold: 0,
  };
  if (net.interchange) {
    // ETT: against the shortest imaginable trip (straight in and straight out at the speed
    // limits), so a longer way round counts as delay too
    const f = V.v0 / (V.heavy ? 12.5 : 13.9);
    V.freeTime = net.armLenOf(V.origin) / (net.refSpeed(V.origin) * f) + net.armLenOf(V.dest) / (net.refSpeed(V.dest) * f);
  } else for (const li of V.route) { const L = net.lanes[li]; V.freeTime += L.length / vFreeOf(V, L); }
  return V;
}

// Shortest distance between segments ab and cd.
function segDist(a, b, c, d) {
  const pt = (p, q, r) => { const qr = sub(r, q), L2 = dot(qr, qr); const t = L2 > 1e-9 ? clamp(dot(sub(p, q), qr) / L2, 0, 1) : 0; return mag(sub(p, add(q, mul(qr, t)))); };
  const cr = (o, p, q) => (p.x - o.x) * (q.y - o.y) - (p.y - o.y) * (q.x - o.x);
  if (cr(a, b, c) * cr(a, b, d) < 0 && cr(c, d, a) * cr(c, d, b) < 0) return 0;
  return Math.min(pt(a, c, d), pt(b, c, d), pt(c, a, b), pt(d, a, b));
}

// Time to cover distance d starting at speed v, accelerating at a up to vmax.
function tcover(d, v, a, vmax) {
  if (d <= 0) return 0;
  v = Math.max(v, 0); vmax = Math.max(vmax, 0.5);
  if (v >= vmax) return d / v;
  const t1 = (vmax - v) / a, d1 = v * t1 + 0.5 * a * t1 * t1;
  if (d <= d1) return (-v + Math.sqrt(v * v + 2 * a * d)) / a;
  return t1 + (d - d1) / vmax;
}

// Intelligent Driver Model with the improved (IIDM) free-road term.
function idm(V, vd, lead, gap, dv) {
  const a = V.amax, b = V.bcomf, v = V.v;
  const af = v <= vd ? a * (1 - Math.pow(v / vd, 4)) : -b * (1 - Math.pow(vd / v, a * 4 / b));
  if (!lead) return af;
  const ss = V.s0 + Math.max(0, v * V.T + v * dv / (2 * Math.sqrt(a * b)));
  const g = Math.max(gap, 0.1);
  return af - a * (ss / g) * (ss / g);
}

export class Simulation {
  constructor(type, P) {
    this.type = type;
    this.P = P;
    this.net = buildNetwork(type, P);
    this.sig = new SignalCtl();
    // interchanges have a controller per terminal; lanes say which (lane.ctl)
    this.sigs = (this.net.signalPlans || []).map(() => new SignalCtl());
    this.audit = false;
    this.reset();
  }

  reset() {
    this.veh = []; this.weaveDens = null;
    this.waiting = [[], [], [], []];
    this.time = 0; this.served = 0; this.sumStops = 0; this.sumDelay = 0;
    this.recent = [];                                // [exit time, delay]
    this.armRecent = [[], [], [], []]; this.armIn = [[], [], [], []]; this.ringPass = [[], [], [], []];
    this.queueNow = [0, 0, 0, 0]; this.queueMax = [0, 0, 0, 0];
    this.histT = []; this.histFlow = []; this.histDelay = []; this.nextSample = 30;
    this.collisions = 0; this.collided = new Set(); this.firstOverlaps = [];
    this.events = []; this.counts = {}; this.nearT = []; this.nearPairs = new Map(); this.crashes = 0; this.stepN = 0;
    const n = this.net.lanes.length;
    this.onLane = Array.from({ length: n }, () => []);
    this.lastIn = new Float64Array(n).fill(-1e9); this.tcShift = 0;   // when a car last left each approach lane into the junction
    this.controlled = new Int32Array(n).fill(-1);
    this.ctlDist = new Float64Array(n).fill(1e9);
    this.binSpeed = []; this.binSum = []; this.binCnt = [];
    for (const L of this.net.lanes) {
      const b = Math.max(1, Math.ceil(L.length / BIN));
      this.binSpeed.push(new Float64Array(b).fill(1)); this.binSum.push(new Float64Array(b)); this.binCnt.push(new Int32Array(b));
    }
    this.sig.setup(this.sigP());
    this.sigs.forEach((c, k) => c.setup(this.sigP(k)));
  }

  addArrival(a) { this.waiting[a.origin].push(a); }

  // Phasing in force: the user's choice, or automatic by size.
  phasing() {
    if (this.net.signalPlans) return 2;   // interchange terminals: every turn has its own phase
    return this.P.phasing >= 0 ? this.P.phasing : this.net.signalLanes > 1 ? 2 : 0;
  }
  // Parameters as a signal controller sees them (this junction's phasing and lane count;
  // k: which terminal of an interchange).
  sigP(k = -1) {
    this._sp = Object.assign(this._sp || {}, this.P);
    this._sp.phasing = this.phasing(); this._sp.lanes = this.net.signalLanes || 1;
    this._sp.phases = k >= 0 ? this.net.signalPlans[k].phases : null;
    return this._sp;
  }
  replan() {
    if (!this.net.signalised) return;
    this.sig.plan(this.sigP());
    this.sigs.forEach((c, k) => c.plan(this.sigP(k)));
  }
  // The controller in charge of a stop-line lane.
  sigFor(li) { const L = this.lane(li); return L.ctl >= 0 ? this.sigs[L.ctl] : this.sig; }

  // ---------- lookups ----------
  lane(id) { return this.net.lanes[id]; }
  laneOf(V) { return this.net.lanes[V.route[V.ri]]; }
  onRoute(V, X) { for (let k = V.ri; k < V.route.length; k++) if (V.route[k] === X) return true; return false; }
  hasPriority(a, b) {
    const A = this.lane(a), B = this.lane(b);
    return A.priority > B.priority || (A.priority === B.priority && a < b);
  }
  groupOf(li) { const L = this.lane(li); return L.kind === K.CONNECTOR && L.prev.length ? this.lane(L.prev[0]).group : -1; }
  // Stop-line lane ahead of (or under) V; -1 once V is past it.
  approachLane(V) {
    for (let k = V.ri; k < V.route.length; k++) {
      const L = this.lane(V.route[k]);
      if (L.internal) return -1;
      if (L.stopLine) return L.id;
    }
    return -1;
  }
  // the lane V takes after lane l on its route (l's first next lane if l is not on it)
  nextLaneAfter(V, l) {
    for (let k = V.ri; k + 1 < V.route.length; k++) if (V.route[k] === l) return V.route[k + 1];
    return this.lane(l).next[0];
  }
  distToStop(V) {
    let d = -V.s;
    for (let k = V.ri; k < V.route.length; k++) {
      const L = this.lane(V.route[k]);
      if (L.internal) return -1;
      d += L.length;
      if (L.stopLine) return d;
    }
    return 1e9;
  }
  // Distance from W's front to point (X, sx) along W's route; negative while W is
  // past the point but its body may still cover it; 1e9 if never.
  distToPoint(W, X, sx) {
    const cur = W.route[W.ri];
    if (cur === X) return sx - W.s;
    let d = this.lane(cur).length - W.s;
    for (let k = W.ri + 1; k < W.route.length; k++) {
      const li = W.route[k];
      if (li === X) return d + sx;
      d += this.lane(li).length;
      if (d > 200) break;
    }
    let back = W.s;
    for (let k = W.ri - 1; k >= 0; k--) {
      const li = W.route[k];
      if (li === X) return -(back + this.lane(li).length - sx);
      back += this.lane(li).length;
      if (back > 30) break;
    }
    return 1e9;
  }
  distToHold(W) {
    if (!W.holding) return 1e9;
    if (W.route[W.ri] === W.holdLane) return W.holdS - W.s;
    if (W.ri + 1 < W.route.length && W.route[W.ri + 1] === W.holdLane) return this.lane(W.route[W.ri]).length - W.s + W.holdS;
    return 1e9;
  }
  posAlong(V, back) {
    let k = V.ri, s = V.s - back;
    while (s < 0 && k > 0) { k--; s += this.lane(V.route[k]).length; }
    const p = this.lane(V.route[k]).pos(s);
    if (!V.lcOff) return p;
    // lane change in progress: the body slides across, nose first
    const t = clamp(V.lcT / V.lcDur - 0.25 * back / V.len, 0, 1), f = 1 - t * t * (3 - 2 * t);
    return { x: p.x + V.lcOff.x * f, y: p.y + V.lcOff.y * f };
  }

  // Desired speed including anticipation of slower (curved) lanes ahead.
  desiredSpeed(V) {
    const L = this.laneOf(V);
    let vd = vFreeOf(V, L), d = L.length - V.s;
    for (let k = V.ri + 1; k < V.route.length && d < 80; k++) {
      const N = this.lane(V.route[k]);
      const vm = vFreeOf(V, N);
      vd = Math.min(vd, Math.sqrt(vm * vm + 2 * 1.2 * Math.max(d, 0)));
      d += N.length;
    }
    return Math.max(vd, 1);
  }

  // Nearest vehicle ahead along V's route (returns [found, gap, leaderSpeed]).
  findLeader(i, horizon) {
    const V = this.veh[i];
    return this.findLeaderFrom(V.route, V.ri, V.s, i, horizon);
  }
  // Same search for a vehicle (index self) placed at arc length s on route[ri];
  // returns [found, gap, leaderSpeed, leaderIndex].
  findLeaderFrom(route, ri, s, self, horizon) {
    let found = false, gap = 1e9, lv = 0, lj = -1;
    // the nearest car in our own lane is tracked apart: a car beside us (sliding out, merging,
    // just diverging) can be nearer and still be the wrong one to follow, if the car in our lane
    // beyond it is standing still
    let og = 1e9, olv = 0, olj = -1, side = false;
    let base = -s;
    for (let k = ri; k < route.length && base < horizon; k++) {
      const li = route[k], L = this.lane(li);
      // (the lane's cars are sorted by position: start at the first one ahead of us; a few
      // more are looked at, as a long vehicle further on can end nearer)
      const ol = this.onLane[li];
      let lo = 0, hi = ol.length;
      while (lo < hi) { const m = (lo + hi) >> 1; if (base + this.veh[ol[m]].s > 0) hi = m; else lo = m + 1; }
      for (let q = lo, seen = 0; q < ol.length && seen < 4; q++) {
        const j = ol[q];
        if (j === self) continue;
        seen++;
        const W = this.veh[j];
        const front = base + W.s;
        if (front - W.len < og) { og = front - W.len; olv = W.v; olj = j; }
        if (front - W.len < gap) { gap = front - W.len; lv = W.v; lj = j; found = true; side = false; }
      }
      const gh = this.ghosts && this.ghosts.get(li);
      if (gh) for (const [j, gs] of gh) {
        if (j === self) continue;
        const W = this.veh[j], front = base + gs;
        if (front > 0 && front - W.len < gap) { gap = front - W.len; lv = W.v; lj = j; found = true; side = true; }
      }
      const nextOnRoute = k + 1 < route.length ? route[k + 1] : -1;
      for (const sc of L.next) {
        if (sc === nextOnRoute) continue;
        for (const j of this.onLane[sc]) {
          const W = this.veh[j];
          if (W.s >= W.len) continue;
          const rear = base + L.length + W.s - W.len;
          if (rear > 0 && rear < gap) { gap = rear; lv = W.v; lj = j; found = true; side = true; }
        }
      }
      // Merge zone: a vehicle on a lane joining ours whose nose is already in the merge zone.
      if (k + 1 < route.length) {
        for (const m of this.lane(route[k + 1]).prev) {
          if (m === li) continue;
          const M = this.lane(m);
          // (but not a driver who is itself giving way to us there and waits short of the merge:
          // each would wait for the other)
          const yields = M.internal && !this.hasPriority(m, li);
          for (const j of this.onLane[m]) {
            const W = this.veh[j];
            // in the zone (at an interchange also a nose ahead of ours just short of it: both
            // converging, the one further back gives way, whatever the priority)
            if (W.s < M.mergeS - (!this.net.interchange || (yields && W.yielding) ? 0 : 6)) continue;
            const front = base + L.length - (M.length - W.s);
            if (front > 0 && front - W.len < gap) { gap = front - W.len; lv = W.v; lj = j; found = true; side = true; }
          }
        }
      }
      // Diverge zone: a vehicle that took a sibling branch is still beside this lane.
      if (k >= 1) {
        for (const sib of this.lane(route[k - 1]).next) {
          if (sib === li) continue;
          const S = this.lane(sib);
          for (const j of this.onLane[sib]) {
            const W = this.veh[j];
            if (W.s - W.len > S.sepLen) continue;
            const front = base + W.s;
            if (front > 0 && front - W.len < gap) { gap = front - W.len; lv = W.v; lj = j; found = true; side = true; }
          }
          // a long vehicle already past that branch whose tail is still beside us
          for (const nx of S.next)
            for (const j of this.onLane[nx]) {
              const W = this.veh[j], rearS = S.length + W.s - W.len;
              if (rearS >= S.length || rearS > S.sepLen) continue;
              const rear = base + rearS;
              if (rear > 0 && rear < gap) { gap = rear; lv = W.v; lj = j; found = true; side = true; }
            }
        }
      }
      base += L.length;
      if (found && base > gap + 15 && (!side || olj >= 0)) break;
    }
    // follow whichever would make us stop shorter (gap plus the leader's braking distance at 4 m/s^2)
    if (side && olj >= 0 && og + olv * olv / 8 < gap + lv * lv / 8) { gap = og; lv = olv; lj = olj; }
    return [found, gap, lv, lj];
  }

  // Nearest vehicle behind a vehicle of length len whose front would be at s on
  // route[ri]: {j, gap} (gap < 0 means they would overlap), or null.
  followerAt(route, ri, s, len, self) {
    const X = route[ri];
    let best = null;
    for (const j of this.onLane[X]) {
      if (j === self) continue;
      const W = this.veh[j];
      if (W.s >= s) { if (W.s - W.len < s) return { j, gap: -1 }; continue; }   // beside us
      const gap = s - len - W.s;
      if (!best || gap < best.gap) best = { j, gap };
    }
    if (best) return best;
    for (const p of this.lane(X).prev) {
      const P = this.lane(p);
      for (const j of this.onLane[p]) {
        if (j === self) continue;
        const W = this.veh[j];
        if (W.ri + 1 >= W.route.length || W.route[W.ri + 1] !== X) continue;
        const gap = P.length - W.s + s - len;
        if (!best || gap < best.gap) best = { j, gap };
      }
    }
    return best;
  }

  // Can V reach and clear every conflict point ahead without cutting in front of a
  // vehicle that will be there? (time-based gap acceptance)
  gapsOK(V, committedOnly, maxDist, yieldOnly = false, only = null) {
    const P = this.P;
    let vInt = vFreeOf(V, this.laneOf(V));
    for (let k = V.ri; k < V.route.length; k++) { const L = this.lane(V.route[k]); if (L.internal) vInt = Math.min(vInt, L.vmax); }
    const vcap = Math.max(vInt, V.v);
    // A driver still short of a roundabout's give-way line judges the circulating cars the way
    // real drivers are measured to: go if the next one is at least the critical headway away
    // (from the moment we reach the line). tcV: this lane's measured value, moved by the slider
    // and by the driver's own boldness.
    const L0 = this.laneOf(V), atRing = this.net.ringJunction && !L0.internal;
    const tLine = atRing ? tcover(Math.max(L0.length - V.s - 1, 0), V.v, V.amax, vcap) : 0;   // (standing at the line: 0)
    let d = -V.s;
    for (let k = V.ri; k < V.route.length; k++) {
      const li = V.route[k], L = this.lane(li);
      if (k > V.ri && !L.internal) break;
      if (L.internal) {
        for (const ci of L.conflicts) {
          if (only && ci !== only) continue;
          const c = this.net.conflicts[ci];
          const mineA = c.a === li;
          const X = mineA ? c.b : c.a;
          const sm = mineA ? c.sa : c.sb, sx = mineA ? c.sb : c.sa;
          const zMe = mineA ? c.la : c.lb, zX = mineA ? c.lb : c.la;
          const dMe = d + sm;
          if (dMe < -0.5 || dMe > maxDist) continue;
          if (this.onRoute(V, X)) continue;
          const prio = this.hasPriority(li, X);
          if (yieldOnly && prio) continue;
          const vSlow = Math.min(V.v, vInt);
          const tMeArr = tcover(dMe, V.v, V.amax, vcap);
          const tMeClr = tcover(dMe + zMe + V.len + 0.5, vSlow, V.amax, vInt);
          const tMeNodeLate = tcover(dMe + zMe, vSlow, V.amax, vInt);
          const tMeNodeEarly = tcover(dMe + zMe, V.v, V.amax, vcap);
          const limX = this.lane(X).vmax;
          for (const nl of this.net.nearLanes(X)) for (const wj of this.onLane[nl]) {
            const W = this.veh[wj];
            if (W.id === V.id) continue;
            let dP = this.distToPoint(W, X, sx);
            if (dP > 1e8 && c.merge && !prio && this.net.ringJunction) dP = this.ghostDist(W, X, sx);
            if (dP > 150 || dP < -(zX + W.len + 1.5)) continue;
            if (W.crashed && dP > 0) continue;                       // it is not coming
            // a crashed car, or a box-blocker stuck behind its own queue, will not clear the zone
            if (dP <= 0 && W.v < 0.5 && (W.crashed || W.holding || (W.aggr && W.committed && W.gapAhead < 1.5))) return false;
            if (W.holding) {   // a waiting turner: clear beyond where it stops, blocked where it stands
              const dh = this.distToHold(W);
              if (dP > dh + 0.5) continue;
              if (dP >= dh - W.len - zX - 0.5) return false;
            }
            // (a driver already in the junction does not wait for one standing at or behind its line:
            // that one has not decided to come, and will see us when it does; waiting for it, when
            // it in turn waits for us, would hold both for ever)
            if (yieldOnly && !W.committed && W.v < 0.5 && dP > 0.5) continue;
            // nor for one standing in a queue short of the point, that cannot get there before the car
            // in front of it moves: waiting for it, when that queue in turn waits on us (a full
            // two-lane ring: every car giving way to another that gives way), locks the ring for good
            if (yieldOnly && W.v < 0.3 && dP > W.gapAhead + 1) continue;
            const relevant = W.committed || (!committedOnly && !prio && this.hasRightOfWay(W));
            if (!relevant) continue;
            const limW = vFreeOf(W, this.lane(X));
            let tWArr = tcover(Math.max(dP, 0), W.v, W.amax, Math.max(W.v, limW));
            // on a roundabout, a car standing in a queue short of the point is not about to come
            if (this.net.ringJunction && dP > 0.5 && W.v < 0.3 && (W.gapAhead < 2.5 || W.blockedOcc)) tWArr += 4;
            let tWClr = tcover(dP + zX + W.len + 0.5, Math.min(W.v, limW), W.amax, limW);
            // "it will be through before I get there" must not count on it speeding up
            if (W.acc < 0.3 && W.v > 1) tWClr = Math.max(tWClr, (dP + zX + W.len + 0.5) / W.v);
            let ok;
            if (atRing && L.tc && this.lane(X).kind === K.RING) {
              const tcV = Math.max(2, L.tc - TC_CAL + (P.gapAccept - 2) + 2 * (V.gapf - 1)) + this.tcShift;
              // (and, whatever the habit, physically room: in ahead of it by a margin at a merge,
              // or across before it comes at a crossing)
              const room = c.merge ? tWArr > tMeNodeLate - (V.aggr ? 0.5 : 0) : tWArr > tMeClr;
              ok = (tWArr - tLine > tcV && room) || tWClr + 0.4 < tMeArr;
            } else if (c.merge) {
              const need = prio ? 1.0 : P.gapAccept * V.gapf;
              const tWNodeClr = tcover(dP + zX + W.len + 1.0, Math.min(W.v, limW), W.amax, limW);
              ok = (tWArr - tMeArr > need && tWArr > tMeNodeLate + 0.5) ||
                (W.v > 2 && (!this.net.interchange || W.gapAhead > 12 + W.v) && tWNodeClr + 0.3 < tMeNodeEarly);   // (not if it is about to brake)
            } else {
              const margin = prio ? 0.6 : 0.5 * P.gapAccept * V.gapf + 0.5;
              ok = tWArr > tMeClr + margin || tWClr + 0.4 < tMeArr;
            }
            if (!ok) return false;
          }
        }
      }
      d += L.length;
    }
    return true;
  }

  signalsExit(W) { return !W.aggr && W.uind * 100 < this.P.indicatorPct; }

  // A waiting driver cannot read a circulating car's route: a car leaving at the exit
  // just upstream of our entry without signalling is judged as if it carried on.
  ghostDist(W, X, sx) {
    if (this.signalsExit(W)) return 1e9;
    for (const p of this.lane(X).prev) {
      if (this.lane(p).kind !== K.RING) continue;
      for (let k = W.ri; k + 1 < W.route.length; k++) {
        if (W.route[k] !== p) continue;
        if (this.lane(W.route[k + 1]).kind !== K.EXIT) break;
        const d = this.distToPoint(W, p, this.lane(p).length);
        if (d > 0) return d + sx;
        break;
      }
    }
    return 1e9;
  }

  // Will W come through on its own signal? Green, or amber / first second of red
  // for a driver who will run it (anticipated, unless real crashes are switched on
  // for red-light runners).
  hasRightOfWay(W) {
    if (this.net.ringJunction || W.committed) return false;
    const AL = this.approachLane(W);
    if (AL < 0) return false;
    // priority road: it will not stop; side road: a driver already halted at the line
    // is about to go (it goes before anyone it outranks)
    if (!this.net.signalised) {
      // (interchange: a priority-road driver standing still, at its line or in the queue behind, is
      // not coming yet; counting it would let it and a turning car in the junction wait for each
      // other for ever)
      if (this.lane(AL).major) return !(this.net.interchange && W.v < 0.5);   // (standing in a queue: not coming yet)
      return W.stoppedAtLine && this.distToStop(W) < 3;
    }
    const sg = this.sigFor(AL), g = this.lane(AL).group, st = sg.state(g);
    if (st === GREEN) return true;
    const need = W.v * W.v / (2 * Math.max(this.distToStop(W), 0.1));
    if (st === AMBER) return need > W.amberGo;
    if (!this.crashOn && W.aggr && sg.stage === 2 && sg.t < 1 && sg.has(sg.phase, g)) return need > 1.5;
    return false;
  }

  // "Keep clear": do not commit if, just past the first junction lane, a stopped
  // vehicle leaves no room for us.
  exitBlocked(i) {
    const V = this.veh[i];
    let k = V.ri;
    while (k < V.route.length && !this.lane(V.route[k]).internal) k++;
    if (k + 1 >= V.route.length) return false;
    // on a two-lane roundabout the entry path crosses the outer lane: we need room to
    // be clear of it, not just room for the car
    const multi = this.net.ringJunction && this.net.type !== "roundabout";
    const room = V.len + (multi ? 4 : 1), slow = multi ? 2 : 1;
    if (this.net.interchange && this.linkFull(V, k + 1)) return true;
    for (const j of this.onLane[V.route[k + 1]]) {
      const W = this.veh[j];
      if (W.s - W.len < room && W.v < slow) return true;
    }
    return false;
  }

  // Interchange "don't block the box": the link to the next terminal must have room for
  // us after everyone already in it or on the way into it (moving cars count too: the
  // far signal may turn red before they are through).
  linkFull(V, k0) {
    let seg = 0, end = -1;
    for (let k = k0; k < V.route.length; k++) {
      const L = this.lane(V.route[k]);
      if (L.internal) return false;
      seg += L.length;
      if (L.stopLine) { end = k; break; }
    }
    if (end < 0) return false;   // leaving the interchange
    let occ = 0;
    const D = V.route[k0];
    for (let k = k0; k <= end; k++) for (const j of this.onLane[V.route[k]]) {
      const W = this.veh[j];
      occ += W.len + 2.5;
    }
    for (const p of this.lane(D).prev) for (const j of this.onLane[p]) {
      const W = this.veh[j];
      if (W !== V && W.committed) occ += W.len + 2.5;
    }
    return seg - occ < V.len + 2.5;
  }

  // Permissive crossing turn: pull into the junction and wait before the first
  // conflict with opposing traffic (at most two vehicles per turn).
  tryHold(V) {
    let k = -1;
    for (let j = V.ri; j < V.route.length; j++) if (this.lane(V.route[j]).internal) { k = j; break; }
    if (k < 0) return false;
    const C = this.lane(V.route[k]);
    if (C.kind !== K.CONNECTOR || C.movement !== 3) return false;
    let holders = 0;
    for (const W of this.veh) if (W.holding && W.holdLane === C.id) holders++;
    if (holders >= 2) return false;
    let sYield = 1e9;
    for (const ci of C.conflicts) {
      const c = this.net.conflicts[ci];
      const mineA = c.a === C.id, X = mineA ? c.b : c.a, sm = mineA ? c.sa : c.sb;
      const g = this.groupOf(X);
      if (this.net.signalised && g >= 0) { const sg = this.sigFor(this.lane(X).prev[0]); if (!sg.has(sg.phase, g)) continue; }   // that traffic is held by red
      if (!this.hasPriority(C.id, X)) sYield = Math.min(sYield, sm);
    }
    if (sYield > 1e8) return false;
    // do not pull in if a stopped car already sits on our path further on: four
    // waiting turners can lock each other in the middle of the box for good
    for (const ci of C.conflicts) {
      const c = this.net.conflicts[ci];
      const mineA = c.a === C.id, X = mineA ? c.b : c.a, sx = mineA ? c.sb : c.sa, zX = mineA ? c.lb : c.la;
      for (const j of this.onLane[X]) {
        const W = this.veh[j];
        if (W.v > 0.5) continue;
        const dP = sx - W.s;
        if (dP <= 0.5 && dP >= -(zX + W.len)) return false;
      }
    }
    const holdS = Math.max(1, sYield - 1);
    // nor where someone already on the move still has to pass the spot we would stand on
    for (const ci of C.conflicts) {
      const c = this.net.conflicts[ci];
      const mineA = c.a === C.id, X = mineA ? c.b : c.a, sm = mineA ? c.sa : c.sb, sx = mineA ? c.sb : c.sa;
      const zm = mineA ? c.la : c.lb, zX = mineA ? c.lb : c.la;
      if (sm > holdS + 1 || sm + zm < holdS - V.len - 1) continue;
      for (const W of this.veh) {
        if (W === V || !W.committed || W.holding) continue;
        const dP = this.distToPoint(W, X, sx);
        if (dP < 1e8 && dP > -(zX + W.len)) return false;
      }
    }
    if (!this.gapsOK(V, true, this.distToStop(V) + holdS + 1)) return false;
    V.committed = true; V.holding = true; V.holdLane = C.id; V.holdS = holdS;
    return true;
  }

  // Decision for the front-most uncommitted vehicle of a stop line.
  decideEntry(i, dStop) {
    const V = this.veh[i], P = this.P;
    const commitDist = V.v * V.v / (2 * V.bcomf) + 1.5;
    const AL = this.approachLane(V);
    const g = this.net.signalised ? this.lane(AL).group : -1, sg = this.sigFor(AL);
    const st = this.net.signalised ? sg.state(g) : GREEN;
    // stop sign: come to a halt at the line first (an aggressive driver only rolls through)
    if (this.lane(AL).stopSign && !V.stoppedAtLine) {
      if (dStop > 3 || V.v > (V.aggr ? 2.5 : 0.3)) return false;
      V.stoppedAtLine = true;
      if (V.aggr && V.v > 0.3) this.event("rollStop", V);
    }
    if (st !== GREEN) {
      // dilemma zone: on amber, a driver who cannot stop comfortably goes on
      const need = V.v * V.v / (2 * Math.max(dStop, 0.1));
      if (st === AMBER && (V.aggr || dStop < commitDist) && need > V.amberGo) { V.committed = true; return true; }
      // an aggressive driver also goes in the first second of red
      if (st === RED && V.aggr && sg.stage === 2 && sg.t < 1 && sg.has(sg.phase, g) && need > 1.5) {
        V.committed = true;
        this.event("redRun", V);
        return true;
      }
      return false;
    }
    // at a roundabout, judge only the entry; conflicts further round are handled on the
    // ring (yieldAhead)
    const look = this.net.ringJunction ? dStop + this.entryLen(V) + 12 : 1e9;
    const E = this.lane(this.nextLaneAfter(V, AL));
    if (this.net.ringJunction && E.tf) {
      // the queue moves up one car per follow-up headway: not at the line sooner than that
      // after the car ahead went (a car rolling up behind it keeps rolling)
      const tfV = E.tf * (0.85 + 0.15 * V.gapf);
      if (this.time + tcover(Math.max(dStop, 0), V.v, V.amax, Math.max(V.v, 6)) < this.lastIn[AL] + tfV) return false;
      // a driver standing at the line, once the gap is there, needs the reaction time to move
      // off: the gap has shrunk by then, and is judged as seen when the decision was made
      // (watching the circulating car go by, a driver is half ready: half the reaction time)
      const halted = V.v < 0.5 && dStop < 3, react = 0.5 * (V.react >= 0 ? V.react : P.reactTime);
      this.tcShift = halted && V.okSince >= 0 ? -Math.min(this.time - V.okSince, react) : 0;
      const ok = !this.exitBlocked(i) && this.gapsOK(V, false, look);
      this.tcShift = 0;
      if (!ok) { V.okSince = -1; return false; }
      if (halted) {
        if (V.okSince < 0) V.okSince = this.time;
        if (this.time - V.okSince < react) return false;
      }
      if (dStop <= commitDist) {
        V.committed = true;
        // pulling out into a gap from (nearly) standing: brisk acceleration until on the ring
        if (V.v < 3 && !V.launchA) { V.launchA = V.amax; V.amax *= LAUNCH; }
      }
      return true;
    }
    if (((V.aggr && !this.net.ringJunction) || !this.exitBlocked(i)) && this.gapsOK(V, false, look)) {
      if (!this.net.signalised && V.v < 1) {
        if (V.okSince < 0) V.okSince = this.time;
        if (this.time - V.okSince < (V.react >= 0 ? V.react : P.reactTime)) return false;
      }
      if (dStop <= commitDist) V.committed = true;
      return true;
    }
    V.okSince = -1;
    const permissive = this.net.signalised ? this.phasing() === 0 : this.net.stopControl && this.lane(AL).major;
    if (permissive && dStop <= commitDist + 1 && this.tryHold(V)) return true;
    return false;
  }

  entryLen(V) {
    for (let k = V.ri; k < V.route.length; k++) { const L = this.lane(V.route[k]); if (L.internal) return L.length; }
    return 0;
  }

  // Where to stop so as not to stand on a crossing ahead (1e9: nowhere): the car in front is
  // (nearly) standing, and there is not room for us beyond the crossing behind it.
  keepClear(V) {
    if (V.leadIdx < 0) return 1e9;
    const W = this.veh[V.leadIdx];
    if (!W || W.v > 1) return 1e9;
    let d = -V.s;
    for (let k = V.ri; k < V.route.length && d < 30; k++) {
      const li = V.route[k], L = this.lane(li);
      if (!L.internal) break;
      for (const ci of L.conflicts) {
        const c = this.net.conflicts[ci];
        if (c.merge) continue;
        const mineA = c.a === li, dMe = d + (mineA ? c.sa : c.sb), zMe = mineA ? c.la : c.lb;
        if (dMe < 0.5 || dMe > 30 || dMe > V.gapAhead) continue;   // (already on it; or beyond the car in front)
        if (V.gapAhead < dMe + zMe + V.len + 0.5) return dMe - 0.5;
      }
      d += L.length;
    }
    return 1e9;
  }

  // Inside a roundabout: before a point where this lane gives way (an inner-lane exit
  // crossing the outer lane, a merge), wait if the gap is not there. Never wait with
  // the body already across the other lane, or parked on a crossing behind us.
  yieldAhead(V) {
    const list = [], zones = [];
    let d = -V.s;
    for (let k = V.ri; k < V.route.length && d < 30; k++) {
      const li = V.route[k], L = this.lane(li);
      if (!L.internal) break;
      for (const ci of L.conflicts) {
        const c = this.net.conflicts[ci], mineA = c.a === li, X = mineA ? c.b : c.a;
        let dMe = d + (mineA ? c.sa : c.sb);
        const zMe = mineA ? c.la : c.lb;
        if (!c.merge) zones.push([dMe, dMe + zMe]);
        // (a merge further round, e.g. two exit lanes joining: wait clear of where a nose counts
        // as in the way, or not at all once there; an entering car keeps judging to the end)
        const early = c.merge && L.kind !== K.ENTRY;
        if ((early ? dMe < 3.5 : dMe < 0.5) || dMe > 30 || this.hasPriority(li, X) || this.onRoute(V, X)) continue;
        // already nosing across the other lane? (front, middle or back: a car whose body is in the
        // way of the one it would wait for only locks the two of them, each waiting on the other)
        const reach = V.wid / 2 + this.net.laneW / 2 + 0.3;
        if (!c.merge && [0, V.len / 2, V.len].some((b) => distToPolyline(this.posAlong(V, b), this.lane(X).pts) < reach)) continue;
        list.push([dMe, ci]);
      }
      d += L.length;
    }
    list.sort((p, q) => p[0] - q[0]);
    for (const [dMe, ci] of list) {
      if (this.gapsOK(V, false, 30, true, ci)) continue;
      const stopAt = dMe - (this.net.conflicts[ci].merge && this.lane(this.net.conflicts[ci].a).kind !== K.ENTRY && this.lane(this.net.conflicts[ci].b).kind !== K.ENTRY ? 3.5 : 1);
      // would come to rest across a crossing: go on, unless only just moving off (better to
      // stand in the crossing, where the others can see us, than to run into the merging car)
      if (V.v > 3) for (const [z0, z1] of zones) if (z1 > stopAt - V.len - 0.5 && z0 < stopAt) return 1e9;
      return stopAt;
    }
    return 1e9;
  }

  computeAcc(i) {
    const V = this.veh[i];
    if (V.crashed) return 0;
    // with real crashes on, a driver cut up by an aggressive one reacts 0.8 s late and brakes at most 7 m/s^2
    const victim = this.crashOn && this.time < V.surpriseUntil + 3;
    const bmax = victim ? 7 : 9;
    // (the car ahead is looked up even then: the index of last step's would be stale, the list
    // of vehicles having been filtered since)
    const [lead, gap, lv, lj] = this.findLeader(i, Math.max(150, V.v * 8));
    V.gapAhead = lead ? gap : 1e9; V.leadIdx = lead ? lj : -1;
    if (victim && this.time < V.surpriseUntil) return Math.max(V.accHold, -bmax);   // not reacting yet
    const vd = this.desiredSpeed(V);
    let a = idm(V, vd, lead, gap, lead ? V.v - lv : 0);
    V.accCF = a;
    // has to change lane before the end of this stretch (exit coming, acceleration lane ending)
    // (only near the end: further back a driver keeps up speed, which is what makes a gap usable)
    if (V.deadline >= 0 && V.route[V.ri] === V.deadlineLane && !this.routeOK(V)) {
      const left = V.deadline - V.s - 3;
      const Lc = this.laneOf(V);
      if (Lc.kind === K.HIGHWAY || (this.net.interchange && Lc.next.length)) {
        // highway (and anywhere in an interchange where the lane goes on): line up with a gap
        // in the target lane (fall in behind the car there instead of racing it); at the end,
        // carry on and miss the turn-off rather than stop, which in a weaving section would
        // lock the two streams of traffic that need to swap places
        let zipRoll = false;
        if (V.sync && V.zip && left > ZIP_LEN) {
          // closed lane ahead (work zone), still far from its end, the open lane slow: no lining up
          // yet (that would mean standing still in an empty lane); roll on, not much faster than it
          // (open lane flowing: line up with a gap as anywhere else)
          const T = this.lane(V.sync.route[V.sync.ri]);
          const [sm] = T.project(this.posAlong(V, 0));
          const [lead, , lvT] = this.findLeaderFrom(V.sync.route, V.sync.ri, sm, i, 60);
          if (lead && lvT < ZIP_SLOW) { zipRoll = true; a = Math.min(a, Math.max(idm(V, Math.min(vd, lvT + ZIP_DV), false, 1e9, 0), -2.5)); }
        }
        if (zipRoll) { /* */ } else if (V.sync && left < 300 && left > 5) {
          const T = this.lane(V.sync.route[V.sync.ri]);
          const [sm] = T.project(this.posAlong(V, 0));
          const [lead, gT, lvT] = this.findLeaderFrom(V.sync.route, V.sync.ri, sm, i, 60);
          if (lead && gT > 0.5) a = Math.min(a, Math.max(idm(V, vd, true, gT, V.v - lvT), -2));
          const F = this.followerAt(V.sync.route, V.sync.ri, sm, V.len, i);
          const FW = F && this.veh[F.j];
          const making = FW && V.zip && FW.yieldFor === V.id && FW.yieldUntil > this.time;   // (it is making room for us)
          if (FW && !making && F.gap < 6 && FW.v > 3 && FW.v > V.v - 1 && (!lead || gT < 30)) a = Math.min(a, -1.2);   // let it by
        }
      } else if (left < 40 + V.v * 1.5) a = Math.min(a, idm(V, vd, true, Math.max(left, 0.1), V.v));
      else if (left < 150) a = Math.min(a, -0.4);   // ease off a little to drop in behind someone
    }
    // half-way through a lane change the body is still partly in the old lane: do not
    // drive into the car ahead there
    if (V.lcOff && V.lcT < V.lcDur * 0.7 && V.lcFromLane !== undefined) {
      const gs = V.lcFromS + (V.s - V.lcStartS);
      let g = 1e9, lv = 0;
      for (const j of this.onLane[V.lcFromLane]) {
        const W = this.veh[j];
        const gg = W.s - W.len - gs;
        if (W !== V && gg > -W.len && gg < g) { g = gg; lv = W.v; }
      }
      if (g < 60) a = Math.min(a, idm(V, vd, true, Math.max(g, 0.1), V.v - lv));
    }
    // courtesy: let a driver who has to come over into this lane in ahead of us
    if (V.yieldUntil > this.time) {
      const M = this.veh.find((W) => W.id === V.yieldFor);
      if (M && M.route[M.ri] !== V.route[V.ri]) {
        const [sm] = this.laneOf(V).project(this.posAlong(M, M.len));
        const g = sm - V.s;
        if (g > 1.5 && g < 80) a = Math.min(a, Math.max(idm(V, vd, true, g, V.v - M.v), -3));
        // (alongside a car squeezing in at a work zone, still moving, our nose behind its nose: drop back)
        else if (M.zip && M.v > 1 && g > -M.len * 0.8 && g <= 1.5) a = Math.min(a, V.v > M.v - 1 ? -2 : -0.8);
        else V.yieldUntil = 0;   // already alongside: better to go on past
      } else V.yieldUntil = 0;
    }
    if (V.jump) {   // queue jumper in the turn pocket: must be back in its lane JUMP_BACK before the stop line
      const P = this.lane(V.jumpPocket);
      const d = (V.route[V.ri] === V.jumpPocket ? 0 : this.laneOf(V).length - V.s) + P.length - JUMP_BACK - (V.route[V.ri] === V.jumpPocket ? V.s : 0);
      a = Math.min(a, idm(V, vd, true, d + V.s0, V.v));
      return Math.max(a, -bmax);
    }
    if (!V.committed) {
      const AL = this.approachLane(V);
      if (AL >= 0 && this.controlled[AL] === i) {
        const dStop = this.distToStop(V);
        if (!this.decideEntry(i, dStop)) a = Math.min(a, idm(V, vd, true, dStop + V.s0 - 0.6, V.v));
      }
    }
    const occ = this.occupiedAhead(V);
    if (occ < 1e8) a = Math.min(a, idm(V, vd, true, Math.max(occ, 0.1), V.v));
    V.blockedOcc = occ < 4 && V.v < 0.5;   // (held up by a car across its path: not about to come)
    const LV = this.laneOf(V);
    let yielding = false;
    // a closed lane ahead (work zone): its start is a wall
    if (this.net.closed && !this.net.isClosed(V.route[V.ri]) && V.ri + 1 < V.route.length && this.net.isClosed(V.route[V.ri + 1]))
      a = Math.min(a, idm(V, vd, true, Math.max(LV.length - V.s - 1, 0.1), V.v));
    // inside a roundabout, and a crossing turn across oncoming lanes: keep checking the gaps
    if ((this.net.ringJunction || (LV.kind === K.CONNECTOR && LV.movement === 3)) && V.committed && !V.holding && LV.internal) {
      // (after 15 s standing there giving way, inside the junction, a driver edges out anyway:
      // whatever loop of drivers waiting on each other holds it, one going on breaks it)
      const pushOn = V.pushUntil > this.time;
      const dy = pushOn ? 1e9 : this.yieldAhead(V);
      if (dy < 1e8 && V.v * V.v / (2 * Math.max(dy, 0.1)) < 4.5) { a = Math.min(a, idm(V, vd, true, Math.max(dy, 0.1), V.v)); yielding = true; }
      if (yielding && V.v < 0.3) {
        if (!(V.yieldSince >= 0)) V.yieldSince = this.time;
        else if (this.time - V.yieldSince > 15) { V.pushUntil = this.time + 4; V.yieldSince = -1; }
      } else if (!yielding) V.yieldSince = -1;
    }
    // inside a roundabout: keep a crossing clear (an inner-lane exit across the outer lane), not
    // coming to rest on it behind a standing queue, where a car leaving across it would be stuck
    if (this.net.ringJunction && V.committed && LV.internal) {
      const dk = this.keepClear(V);
      if (dk < 1e8 && V.v * V.v / (2 * Math.max(dk, 0.1)) < 4.5) a = Math.min(a, idm(V, vd, true, Math.max(dk, 0.1), V.v));
    }
    V.yielding = yielding;   // (waiting short of a merge for a car with priority there)
    if (V.holding) {
      if (this.gapsOK(V, false, 1e9)) V.holding = false;
      else a = Math.min(a, idm(V, vd, true, this.distToHold(V) + V.s0 - 0.3, V.v));
    } else if (V.committed && !this.laneOf(V).internal && this.approachLane(V) >= 0) {
      // keep watching until the stop line; a give-way driver who can still stop
      // comfortably takes the commitment back if the gap has closed
      const dStop = this.distToStop(V);
      // (a driver who has come to a halt before the line decides afresh before moving off)
      // (at a roundabout the gap was judged when the decision was made, before the reaction time)
      this.tcShift = this.net.ringJunction ? -0.5 * (V.react >= 0 ? V.react : this.P.reactTime) : 0;
      const back = ((V.v < 1.5 && dStop < 3) || (dStop > 1 && V.v * V.v / (2 * dStop) < 3)) && !this.gapsOK(V, false, 1e9, true);
      this.tcShift = 0;
      if (back) {
        if (V.launchA) { V.amax = V.launchA; V.launchA = 0; }
        V.committed = false;
        a = Math.min(a, idm(V, vd, true, dStop + V.s0 - 0.6, V.v));
      }
    }
    return Math.max(a, -bmax);
  }

  // Last line of defence: do not drive into a conflict zone another vehicle is
  // still in (and will not clear in time). Returns the distance to stop at, or 1e9.
  // With real crashes on, a car put there by an aggressive driver is only noticed after 0.8 s.
  occupiedAhead(V) {
    let d = -V.s, stop = 1e9;
    const late = this.crashOn;
    for (let k = V.ri; k < V.route.length && d < 40; k++) {
      const li = V.route[k], L = this.lane(li);
      if (L.internal) {
        for (const ci of L.conflicts) {
          const c = this.net.conflicts[ci];
          const mineA = c.a === li, X = mineA ? c.b : c.a;
          const dMe = d + (mineA ? c.sa : c.sb), sx = mineA ? c.sb : c.sa, zX = mineA ? c.lb : c.la;
          if (dMe < 0.3 || dMe > 40 || dMe - 1 >= stop || this.onRoute(V, X)) continue;
          for (const Y of [X, ...this.lane(X).next])
            for (const j of this.onLane[Y]) {
              const W = this.veh[j];
              if (W === V) continue;
              const dP = this.distToPoint(W, X, sx);
              if (dP > (c.merge ? 3 : 0) || dP < -(zX + W.len)) continue;   // (a merging nose counts a little early)
              // only a body actually across our path counts (zones are generous)
              const hw = (V.wid + W.wid) / 2 + 0.25;
              if (!(distToPolyline(this.posAlong(W, 0), L.pts) < hw || distToPolyline(this.posAlong(W, W.len / 2), L.pts) < hw ||
                    distToPolyline(this.posAlong(W, W.len), L.pts) < hw)) continue;
              if (late && W.aggr && dP > -0.8 * W.v) continue;   // not noticed yet
              if (late && W.aggr) V.surpriseUntil = Math.max(V.surpriseUntil, this.time - 0.8);   // braking for it: a victim
              const tWClr = W.v > 1 ? tcover(dP + zX + W.len + 0.5, W.v, W.amax, Math.max(W.v, 3)) : 1e9;
              if (tWClr < dMe / Math.max(V.v, 0.5) - 0.3) continue;
              if (dMe - 1 < stop) this.occBy = W.id;   // (debug)
              stop = Math.min(stop, dMe - 1);
            }
        }
      }
      d += L.length;
    }
    return stop;
  }

  // ---------- lane changes ----------
  event(kind, V, W) {
    const p = W ? mul(add(this.posAlong(V, V.len / 2), this.posAlong(W, W.len / 2)), 0.5) : this.posAlong(V, V.len / 2);
    if (this.events.length > 400) this.events.shift();
    this.events.push({ kind, vid: V.id, x: p.x, y: p.y, aggr: V.aggr || (W ? W.aggr : false) });
    this.counts[kind] = (this.counts[kind] || 0) + 1;
  }

  changeLane(V, route, ri, s, dur) {
    const before = this.posAlong(V, 0);
    V.lcFromLane = V.route[V.ri]; V.lcFromS = V.s; V.lcStartS = s;   // still in the old lane while sliding across
    V.route = route; V.ri = ri; V.s = s; V.lcOff = null;
    const after = this.posAlong(V, 0);
    V.lcOff = sub(before, after); V.lcT = 0; V.lcDur = dur; V.lastLC = this.time;
    V.lcSide = dot(sub(after, before), leftOf(this.lane(route[ri]).dirAt(s))) > 0 ? 1 : -1;   // (indicator, for drawing)
    this.laneChangesDone = (this.laneChangesDone || 0) + 1;
  }

  // MOBIL safety test for vehicle i placed at s on route[ri]: its own and its new
  // follower's braking must stay within b_safe. Returns {aNew, F, aF} or null.
  // Zip merge at a work zone: of the cars coming up behind where we would go in, ask the first
  // that can still stop comfortably short of us (and has not just let one in) to make room; the
  // ones nearer go on past. Rolling alongside, the one just behind our nose drops back instead.
  askZip(V, route, ri, sm) {
    const X = route[ri], cand = [];
    for (const j of this.onLane[X]) { const W = this.veh[j]; if (W !== V && W.s < sm) cand.push([sm - V.len - W.s, W]); }
    for (const p of this.lane(X).prev) for (const j of this.onLane[p]) {
      const W = this.veh[j];
      if (W !== V && W.route[W.ri + 1] === X) cand.push([this.lane(p).length - W.s + sm - V.len, W]);
    }
    cand.sort((a, b) => a[0] - b[0]);
    for (const [g, W] of cand) {
      if (g > 60) break;
      if (W.aggr || this.time - W.letInAt < 6 || (W.yieldUntil > this.time && W.yieldFor !== V.id)) continue;
      const alongside = V.v > 1 && g > -0.8 * V.len && g <= 1.5;
      if (!alongside && g < W.v * W.v / 6 + 2) continue;   // (could not stop for us: let it by)
      W.yieldFor = V.id; W.yieldUntil = this.time + 3;
      return;
    }
  }
  mobilSafe(i, route, ri, s) {
    const V = this.veh[i];
    const [lead, gap, lv] = this.findLeaderFrom(route, ri, s, i, 150);
    if (lead && gap < 0.5) return null;
    if (this.bodyInTheWay(V, route[ri], s)) return null;
    const aNew = idm(V, this.desiredSpeed(V), lead, gap, lead ? V.v - lv : 0);
    if (aNew < -V.bsafe) return null;
    const F = this.followerAt(route, ri, s, V.len, i);
    let aF = 0;
    if (F) {
      if (F.gap < 0.5) return null;
      const W = this.veh[F.j];
      aF = idm(W, this.desiredSpeed(W), true, F.gap, W.v - V.v);
      if (aF < -V.bsafe) return null;
    }
    return { aNew, F, aF };
  }

  // Would V, put at s in lane l, sit on top of a car in a lane running alongside that one (where
  // a ramp leaves or joins, the two run side by side and share the space at first)? The car
  // just leaving or just coming out of that lane counts too.
  bodyInTheWay(V, l, s) {
    // (cars in lane l itself, and coming up behind out of the lane before it, are the leader
    // and follower checks' business)
    const T = this.lane(l), lanes = new Set();
    for (const p of T.prev) for (const q of this.lane(p).next) if (q !== l) lanes.add(q);
    for (const x of T.next) for (const q of this.lane(x).prev) if (q !== l) lanes.add(q);
    const f = T.pos(Math.max(s, 0)), r = s - V.len >= 0 ? T.pos(s - V.len) : sub(T.pos(0), mul(T.dirAt(0), V.len - s));
    // (half-way across too: just past a fork the new lane can lie beyond the other branch, and
    // the slide over passes across it)
    const f0 = this.posAlong(V, 0), r0 = this.posAlong(V, V.len);
    const fm = mul(add(f, f0), 0.5), rm = mul(add(r, r0), 0.5);
    // (and a car at the end of the lane before it that is heading off the other way, which the
    // follower check passes over)
    for (const p of T.prev) for (const j of this.onLane[p]) {
      const W = this.veh[j];
      if (W !== V && W.route[W.ri + 1] !== l && W.s > this.lane(p).length - W.len - V.len - 4) lanes.add(-1 - j);
    }
    for (const li of lanes) for (const j of (li < 0 ? [-1 - li] : this.onLane[li])) {
      const W = this.veh[j];
      if (W === V) continue;
      const wf = this.posAlong(W, 0), wr = this.posAlong(W, W.len);
      if (mag(sub(wf, f)) > W.len + V.len + 8) continue;
      const lim = 0.42 * (V.wid + W.wid) + 0.3;
      // (a car coming up faster behind there gets to where we will be, and to where the slide
      // crosses its lane, meanwhile)
      const wa = add(wf, mul(unit(sub(wf, wr)), Math.max(0, W.v - V.v) * 2.5));
      if (segDist(f, r, wa, wr) < lim || segDist(fm, rm, wa, wr) < lim) return true;
    }
    for (const [j] of (this.ghosts && this.ghosts.get(l)) || []) {   // (sliding out of the lane, still partly in it)
      const W = this.veh[j];
      if (W === V) continue;
      const wf = this.posAlong(W, 0), wr = this.posAlong(W, W.len);
      if (segDist(f, r, wf, wr) < 0.42 * (V.wid + W.wid) + 0.3) return true;
    }
    return false;
  }

  // Aggressive "queue jump": with 4+ cars waiting in its own lane and the turn
  // pocket 3+ shorter, drive up the pocket and cut back in near the stop line.
  tryQueueJump(V) {
    if (!V.aggr || V.jump || this.net.ringJunction || V.ri !== 0) return false;
    const L = this.laneOf(V);
    if (L.kind !== K.INBOUND || L.length - V.s > 30 || L.length - V.s < 1 || V.route.length < 2) return false;
    const main = V.route[1], M = this.lane(main);
    if (!M.stopLine || (M.group & 1)) return false;   // only from the through / near-turn lane
    const pocket = L.next.find((x) => x !== main && this.lane(x).stopLine);
    if (pocket === undefined) return false;
    const queued = (li) => this.onLane[li].reduce((n, j) => n + (this.veh[j].v < 3 ? 1 : 0), 0);
    const nm = queued(main), np = queued(pocket);
    if (nm < 4 || np > nm - 3) return false;
    V.origRoute = V.route; V.route = [V.route[0], pocket];
    V.jump = true; V.jumpPocket = pocket; V.jumpMain = main;
    this.event("queueJump", V);
    return true;
  }

  // The jumper forces its way back (MOBIL with p = 0 and b_safe = 5 m/s^2).
  tryCutBack(i) {
    const V = this.veh[i];
    if (V.route[V.ri] !== V.jumpPocket) return false;
    const P = this.lane(V.jumpPocket), M = this.lane(V.jumpMain);
    const adj = P.adj.find((x) => x.lane === M.id);
    if (!adj || V.s < adj.s0 + V.len || V.s < P.length - JUMP_BACK - 20) return false;
    const [sm] = M.project(this.posAlong(V, 0));
    const ri = V.origRoute.indexOf(M.id);
    if (sm < V.len || ri < 0) return false;
    const r = this.mobilSafe(i, V.origRoute, ri, sm);
    if (!r) return false;
    this.changeLane(V, V.origRoute, ri, sm, 1.2);
    V.jump = false;
    this.event("cutIn", V);
    if (r.F && this.crashOn) {   // the driver cut up only notices after a moment
      const W = this.veh[r.F.j];
      W.surpriseUntil = this.time + 0.8; W.accHold = W.acc;
    }
    return true;
  }

  // Discretionary lane change (MOBIL) between side-by-side lanes that both lead to
  // the vehicle's destination. Overtaking is on the far side from the kerb; drivers
  // drift back towards the kerb when nothing is lost (keep-kerb bias).
  tryMobil(i) {
    const V = this.veh[i], L = this.laneOf(V);
    const ring = L.kind === K.RING && this.net.ringLC;   // two-lane roundabout: lane changes on the ring
    if (V.jump || !L.adj.length || this.time - V.lastLC < 4) return false;
    if (!ring && (V.committed || L.internal)) return false;
    // a wreck ahead in this lane (the queue in front of V ends at one): drivers go round it
    // wherever there is room, close to a stop line or an exit too
    const wreck = this.wreck && this.wreckAhead(V);
    const dStop = this.distToStop(V);
    if (!ring && !wreck && dStop >= 0 && dStop < 40) return false;
    const O = this.followerAt(V.route, V.ri, V.s, V.len, i);
    let best = null;
    for (const adj of L.adj) {
      if (!wreck && adj.s1 - adj.s0 < 10) continue;   // (a short stretch side by side: only to go round a wreck)
      if (wreck ? V.s < adj.s0 + 2 || V.s > Math.min(adj.s1, L.length) - 1
          : ring ? V.s < adj.s0 + V.len + 1 || V.s > Math.min(adj.s1, L.length) - 6   // clear of entries and exits
          : V.s < adj.s0 + V.len + 25 || V.s > adj.s1 - 5) continue;   // not straight after a lane start (or a spawn)
      if (this.net.isClosed(adj.lane)) continue;   // (not into a work zone)
      const path = this.net.pathTo(adj.lane, V.dest);
      if (!path) continue;
      // keep the lane before it on the route, so the tail is drawn where it is
      const before = this.lane(adj.lane).prev.find((x) => this.lane(x).kind === this.lane(adj.lane).kind);
      const route = before === undefined ? path : [before, ...path], ri = before === undefined ? 0 : 1;
      const [sm] = this.lane(adj.lane).project(this.posAlong(V, 0));
      const r = this.mobilSafe(i, route, ri, sm);
      if (!r) continue;
      let gain = r.aNew - V.accCF;
      let others = 0;
      if (r.F) others += r.aF - this.veh[r.F.j].accCF;
      if (O && O.gap >= 0) {
        const W = this.veh[O.j];
        const g = V.gapAhead < 1e8 ? O.gap + V.len + V.gapAhead : 1e9;
        const lv = V.leadIdx >= 0 ? this.veh[V.leadIdx].v : 0;
        others += idm(W, this.desiredSpeed(W), g < 1e8, g, W.v - lv) - W.accCF;
      }
      gain += V.polite * others;
      // keep-kerb bias on roads; on a ring only a clear gain is worth a change
      // (on a highway, hardly any pull towards the kerb lane, where the ramps are)
      const hw = L.kind === K.HIGHWAY;
      const need = wreck ? 0.1 : ring ? 0.4 : hw ? 0.25 + (adj.kerb ? 0.05 : 0.1) : 0.1 + (adj.kerb ? -0.3 : 0.3);
      if (gain > need && (!best || gain - need > best.score)) best = { score: gain - need, route, ri, sm };
    }
    if (!best) return false;
    this.changeLane(V, best.route, best.ri, best.sm, ring ? (V.aggr ? 1.0 : 1.6) : V.aggr ? 1.5 : 2.5);
    if (V.aggr) this.event("cutIn", V);
    return true;
  }

  // Is there a wreck within 80 m ahead of V in its lane (counting through the queue in front)?
  wreckAhead(V) {
    if (globalThis.NO_WRECK_LC) return false;
    return this.wreckAheadRaw(V);
  }
  wreckAheadRaw(V) {
    let j = V.leadIdx, d = V.gapAhead;
    for (let n = 0; j >= 0 && n < 12 && d < 80; n++) {
      const W = this.veh[j];
      if (!W) return false;
      if (W.crashed) return true;
      d += W.len + W.gapAhead; j = W.leadIdx;
    }
    return false;
  }

  // Does the route V is on lead to its destination? (On a highway a driver may first have
  // to move over to the exit lane.)
  routeOK(V) {
    const net = this.net;
    // a work zone ahead on the route: get out of the closed lane (unless already in it)
    if (net.closed && !net.isClosed(V.route[V.ri])) for (let k = V.ri + 1; k < V.route.length; k++) if (net.isClosed(V.route[k])) return false;
    const last = V.route[V.route.length - 1];
    return this.net.outboundLanes ? this.net.outboundLanes[V.dest].includes(last) : last === this.net.outbound[V.dest];
  }

  // A missed turn-off: the trip now ends wherever the lane goes, but the driver still has to
  // come back from the next interchange, and that detour counts as delay.
  missExit(V) {
    const net = this.net;
    let route = V.route;
    if (net.interchange && !net.outboundLanes.some((ls) => ls.includes(route[route.length - 1]))) {
      route = [...route.slice(0, V.ri), ...net.chain(V.route[V.ri])];   // follow the road on
      V.route = route;
    }
    const last = route[route.length - 1];
    const a = net.outboundLanes.findIndex((ls) => ls.includes(last));
    if (a < 0 || a === V.dest) return;
    const f = V.v0 / (V.heavy ? 12.5 : 13.9);
    if (net.interchange) V.freeTime += (net.armLenOf(a) / net.refSpeed(a) - net.armLenOf(V.dest) / net.refSpeed(V.dest)) / f - MISSED_DETOUR;
    V.dest = a; this.counts.missedExit = (this.counts.missedExit || 0) + 1;
  }

  // Mandatory lane change towards the destination, more insistent as the end nears.
  tryMandatory(i) {
    const V = this.veh[i], L = this.laneOf(V), net = this.net;
    V.deadline = -1;
    const here = net.lcNeed(L.id, V.dest);
    if (here >= 99) {
      for (let k = V.ri + 1; k < V.route.length; k++) if (net.lcNeed(V.route[k], V.dest) < 99) return false;
      this.missExit(V);   // too late: carries on and leaves wherever this lane goes
      return false;
    }
    if (here === 0) { V.route = [...V.route.slice(0, V.ri), ...net.pathTo(L.id, V.dest)]; return false; }
    let best = null;
    for (const adj of L.adj) {
      const n = net.lcNeed(adj.lane, V.dest);
      if (n >= here || (net.interchange && adj.s1 < V.s + 0.5)) continue;   // (a stretch already behind us is no use)
      if (!best || n < best.n || (n === best.n && adj.s1 > best.adj.s1)) best = { adj, n };
    }
    if (!best) {
      // interchange: no way over from here; if the route offers none further on either, the turn-off is missed
      if (!net.interchange) return false;
      const better = (l) => this.lane(l).adj.some((a) => net.lcNeed(a.lane, V.dest) < net.lcNeed(l, V.dest));
      for (let k = V.ri + 1; k < V.route.length; k++) if (net.lcNeed(V.route[k], V.dest) < here || better(V.route[k])) return false;
      if (L.adj.some((a) => a.s0 > V.s && net.lcNeed(a.lane, V.dest) < here)) return false;
      this.missExit(V);
      return false;
    }
    // work zone ahead, and the next stretch of this lane still has a way over: no hurry yet,
    // move over only into a comfortable gap (no slowing down to line up, no asking others)
    const nx = V.route[V.ri + 1];
    const later = net.closed && nx !== undefined && !net.isClosed(nx) && net.lcNeed(nx, V.dest) === here &&
      this.lane(nx).adj.some((a) => net.lcNeed(a.lane, V.dest) < here);
    if (!later) { V.deadline = best.adj.s1; V.deadlineLane = L.id; }
    // (the lane itself is closed just ahead: zip merge near the end)
    V.zip = !!(net.closed && nx !== undefined && net.isClosed(nx));
    if (V.s < best.adj.s0 + 1 || V.s > best.adj.s1 - 0.5 || this.time - V.lastLC < 2) return false;
    if (this.laneOf(V).kind === K.HIGHWAY && V.s < 15 && V.ri === 0) return false;   // not in the spawn zone
    const T = this.lane(best.adj.lane);
    const path = best.n === 0 ? net.pathTo(T.id, V.dest) : net.interchange ? net.routeToward(T.id, V.dest) : net.chain(T.id);
    const before = T.prev.find((x) => this.lane(x).kind === T.kind);
    const route = before === undefined ? path : [before, ...path], ri = before === undefined ? 0 : 1;
    const [sm] = T.project(this.posAlong(V, 0));
    // (zip merge only when the open lane is slow; flowing, it is like any lane coming to an end)
    if (V.zip) { const [ld, , lvT] = this.findLeaderFrom(route, ri, sm, i, 60); V.zip = ld && lvT < ZIP_SLOW; }
    const urg = 1 - clamp((best.adj.s1 - V.s) / (V.zip ? ZIP_LEN : 200), 0, 1), keep = V.bsafe;
    // near the end a driver will make others brake harder; an aggressive one, in the last few
    // dozen metres, forces its way into almost any gap
    V.bsafe = keep + (V.aggr && net.interchange ? 1.5 * urg + 5 * urg * urg : 3 * urg);
    const r = this.mobilSafe(i, route, ri, sm);
    V.bsafe = keep;
    if (!r && later) return false;
    if (!r) {
      V.sync = { route, ri };
      V.wantSide = dot(sub(T.pos(sm), this.posAlong(V, 0)), leftOf(T.dirAt(sm))) > 0 ? 1 : -1;
      // ask the driver behind in that lane to make room (an aggressive one will not)
      const F = this.followerAt(route, ri, sm, V.len, i);
      if (V.zip) { if (best.adj.s1 - V.s < ZIP_LEN) this.askZip(V, route, ri, sm); return false; }
      if (F && F.gap > 1.5 && F.gap < 40) {
        const W = this.veh[F.j];
        if (!W.aggr && (W.yieldUntil < this.time || W.yieldFor === V.id)) { W.yieldFor = V.id; W.yieldUntil = this.time + 3; }
      }
      return false;
    }
    if (V.aggr && net.interchange && r.aF < -3) this.event("cutIn", V);   // (forced in: someone behind had to brake hard)
    if (V.zip && r.F) this.veh[r.F.j].letInAt = this.time;   // (that one has let a car in: the next takes the turn)
    this.changeLane(V, route, ri, sm, V.aggr ? 1.5 : 2.5);
    V.deadline = -1;
    return true;
  }

  laneChanges() {
    let changed = false;
    for (let i = 0; i < this.veh.length; i++) {
      const V = this.veh[i];
      if (V.crashed) continue;
      const did = V.jump ? this.tryCutBack(i)
        : !this.routeOK(V) ? this.tryMandatory(i)
        : (V.aggr && this.tryQueueJump(V)) || ((V.id + this.stepN) % 4 === 0 && this.tryMobil(i));
      if (did) { changed = true; this.rebuildIndex(); }
    }
    return changed;
  }

  // Near misses: time to collision with the vehicle ahead below TTC_NEAR (each pair once).
  detectNearMisses() {
    for (const V of this.veh) {
      if (V.leadIdx < 0 || V.crashed) continue;
      const W = this.veh[V.leadIdx], dv = V.v - W.v;
      if (dv < NEAR_DV || V.gapAhead / dv >= TTC_NEAR) continue;
      const key = Math.min(V.id, W.id) * 1e7 + Math.max(V.id, W.id);
      if (!this.nearPairs.has(key)) {
        this.nearT.push(this.time); this.event("nearMiss", V, W);
        // a crash after all: the driver behind does not react in time (2 s), so does not brake
        if (this.crashOn && (this.forceCrash || Math.random() * 100 < (this.P.crashPct || 0))) { V.surpriseUntil = this.time + 2; V.accHold = 0; }
      }
      this.nearPairs.set(key, this.time);
    }
    if (this.nearPairs.size) for (const [k, t] of this.nearPairs) if (this.time - t > 3) this.nearPairs.delete(k);
  }

  // ---------- bookkeeping ----------
  rebuildIndex() {
    for (const l of this.onLane) l.length = 0;
    this.ghosts = new Map();   // lane -> [[index, s]] of vehicles still sliding out of it
    for (let i = 0; i < this.veh.length; i++) {
      const V = this.veh[i];
      if (!V.lcOff || V.lcT > V.lcDur * 0.8) continue;
      const gs = V.lcFromS + (V.s - V.lcStartS);
      if (gs > this.lane(V.lcFromLane).length) continue;
      if (!this.ghosts.has(V.lcFromLane)) this.ghosts.set(V.lcFromLane, []);
      this.ghosts.get(V.lcFromLane).push([i, gs]);
    }
    for (let i = 0; i < this.veh.length; i++) this.onLane[this.veh[i].route[this.veh[i].ri]].push(i);
    for (const l of this.onLane) if (l.length > 1) l.sort((a, b) => this.veh[a].s - this.veh[b].s);
    this.controlled.fill(-1); this.ctlDist.fill(1e9);
    for (let i = 0; i < this.veh.length; i++) {
      const V = this.veh[i];
      if (V.committed || V.jump) continue;
      const AL = this.approachLane(V);
      if (AL < 0) continue;
      const d = this.distToStop(V);
      if (d < this.ctlDist[AL]) { this.ctlDist[AL] = d; this.controlled[AL] = i; }
    }
  }

  spawn() {
    for (let a = 0; a < 4; a++) {
      if (!this.waiting[a].length) continue;
      const sp = this.waiting[a][0], V = makeVehicle(sp, this.net);
      const room = (l) => { const W = this.onLane[l].length ? this.veh[this.onLane[l][0]] : null; return W ? [W.s - W.len, W.v] : [1e9, 0]; };
      let L = V.route[0];   // the lane the driver picked
      let [gap, lv] = room(L);
      // no room there for coming on at speed: take another lane that goes the same way, the
      // one with the most room (as a driver picks the clear lane), rather than hold up the
      // whole road behind (which on a highway kept the queue off screen, at the entry point)
      if (gap < V.s0 + vFreeOf(V, this.lane(L)) * V.T) {
        const opts = this.net.spawnRoutes ? this.net.spawnRoutes[sp.origin][sp.dest].map((o) => o[0])
                   : this.net.routeAlt ? this.net.routeAlt[sp.origin][sp.dest] : null;
        // (only a lane as good for where it is going: no more lane changes needed from there)
        const need = (r) => (this.net.interchange ? this.net.lcNeed(r[0], sp.dest) : 0), n0 = need(V.route);
        if (opts) for (const r of opts) {
          const [g, v] = room(r[0]);
          if (g > gap + 5 && need(r) <= n0) { gap = g; lv = v; L = r[0]; V.route = r; }
        }
        if (!this.net.interchange) { V.freeTime = 0; for (const li of V.route) V.freeTime += this.lane(li).length / vFreeOf(V, this.lane(li)); }
      }
      if (gap < V.s0 + 1) continue;
      let v = vFreeOf(V, this.lane(L));
      if (gap < 1e8) v = Math.min(v, Math.sqrt(lv * lv + 2 * V.bcomf * Math.max(0, gap - V.s0)));
      V.v = v; V.s = 0;
      this.veh.push(V);
      if (this.net.interchange) this.armIn[a].push(this.time);
      this.waiting[a].shift();
    }
  }

  updateSignal(dt) {
    if (this.sigs.length) {   // interchange terminals
      const dm = this.sigs.map(() => new Array(8).fill(false)), dt2 = this.sigs.map(() => new Array(8).fill(false));
      for (const V of this.veh) {
        if (V.committed) continue;
        const AL = this.approachLane(V);
        if (AL < 0) continue;
        const L = this.lane(AL);
        if (L.ctl < 0 || this.distToStop(V) > 150) continue;
        dm[L.ctl][L.group] = true;
        // a passage detector: a car standing on it because the road beyond is full does not
        // hold the green (that only starves the other phases)
        if (this.distToStop(V) < 35 && V.v > 1.5) dt2[L.ctl][L.group] = true;
      }
      this.sigs.forEach((c, k) => c.update(dt, this.sigP(k), dm[k], dt2[k]));
      return;
    }
    const demand = new Array(8).fill(false), detect = new Array(8).fill(false);
    for (let a = 0; a < 4; a++)
      for (const sp of this.waiting[a]) demand[2 * a + (((sp.dest - a + 4) % 4) === 3 ? 1 : 0)] = true;
    for (const V of this.veh) {
      if (V.committed || V.jump) continue;
      const AL = this.approachLane(V);
      if (AL < 0) continue;
      const g = this.lane(AL).group, d = this.distToStop(V);
      if (d < 100) demand[g] = true;   // (an advance detector 100 m out: a car further off does not call a phase yet)
      if (d < 35) detect[g] = true;
    }
    this.sig.update(dt, this.sigP(), demand, detect);
  }

  onLeave(V, left) {
    if (this.lane(left).stopLine && !this.net.interchange) { V.tEnter = this.time; this.armIn[V.origin].push(this.time); }
    if (this.net.roundabout) for (let a = 0; a < 4; a++) if (left === this.net.ringBeforeEntry[a]) this.ringPass[a].push(this.time);
    if (V.holding && left === V.holdLane) V.holding = false;
  }

  // Ballistic update (exact for constant acceleration within a step).
  integrate(V, dt) {
    const a = V.acc; let ds;
    if (V.v + a * dt < 0) { ds = a < 0 ? -0.5 * V.v * V.v / a : 0; V.v = 0; }
    else { ds = V.v * dt + 0.5 * a * dt * dt; V.v += a * dt; }
    V.s += ds;
    if (V.v < 0.3) { if (!V.isStopped) { V.isStopped = true; V.stops++; } }
    else if (V.v > 3) V.isStopped = false;
    while (V.s > this.lane(V.route[V.ri]).length) {
      const left = V.route[V.ri];
      V.s -= this.lane(left).length;
      this.onLeave(V, left);
      if (V.ri + 1 >= V.route.length) { V.done = true; break; }
      V.ri++;
      if (this.lane(V.route[V.ri]).internal) { V.committed = true; if (!this.lane(left).internal) this.lastIn[left] = this.time; }
      if (V.launchA && this.lane(V.route[V.ri]).kind === K.RING) { V.amax = V.launchA; V.launchA = 0; }
      else if (V.committed && this.approachLane(V) >= 0) { V.committed = false; V.stoppedAtLine = false; }   // a second junction ahead (interchange)
    }
  }

  finish(V) {
    const delay = Math.max(0, this.time - V.tArrive - V.freeTime);
    this.served++; this.sumDelay += delay; this.sumStops += V.stops;
    this.recent.push([this.time, delay]);
    this.armRecent[V.origin].push([this.time, delay]);
  }

  // Density in each weaving section (vehicles per km per lane), smoothed over about a minute.
  updateWeaves(dt) {
    const net = this.net, G = net.ic;
    this.weaveDens ??= net.weaves.map(() => 0);
    const k = 1 - Math.exp(-dt / 60);
    net.weaves.forEach((wv, i) => {
      const half = wv.x ? G.LX : -G.LY;
      let n = 0;
      for (const l of wv.lanes) for (const j of this.onLane[l]) {
        const V = this.veh[j], p = this.posAlong(V, V.len / 2);
        if (Math.abs(wv.x ? p.x : p.y) <= half) n++;
      }
      const dens = n / (2 * half / 1000) / wv.lanes.length;
      this.weaveDens[i] += (dens - this.weaveDens[i]) * k;
    });
  }

  updateFlowMap(dt) {
    const k = 1 - Math.exp(-dt / 8);
    for (let l = 0; l < this.binSum.length; l++) { this.binSum[l].fill(0); this.binCnt[l].fill(0); }
    for (const V of this.veh) {
      const L = V.route[V.ri];
      const b = Math.min(this.binSum[L].length - 1, Math.max(0, Math.floor(V.s / BIN)));
      this.binSum[L][b] += clamp(V.v / vFreeOf(V, this.lane(L)), 0, 1);
      this.binCnt[L][b]++;
    }
    for (let l = 0; l < this.binSum.length; l++)
      for (let b = 0; b < this.binSum[l].length; b++) {
        const target = this.binCnt[l][b] ? this.binSum[l][b] / this.binCnt[l][b] : 1;
        this.binSpeed[l][b] += (target - this.binSpeed[l][b]) * k;
      }
  }

  prune() {
    const lim = this.time - WINDOW;
    const dropT = (q) => { let i = 0; while (i < q.length && q[i][0] < lim) i++; if (i) q.splice(0, i); };
    const drop = (q) => { let i = 0; while (i < q.length && q[i] < lim) i++; if (i) q.splice(0, i); };
    dropT(this.recent);
    { let i = 0; while (i < this.nearT.length && this.nearT[i] < lim) i++; if (i) this.nearT.splice(0, i); }
    for (let a = 0; a < 4; a++) { dropT(this.armRecent[a]); drop(this.armIn[a]); drop(this.ringPass[a]); }
  }

  updateQueues() {
    const q = this.waiting.map((w) => w.length);
    for (const V of this.veh) if (!V.committed && V.v < 2 && this.approachLane(V) >= 0) q[V.origin]++;
    for (let a = 0; a < 4; a++) { this.queueNow[a] = q[a]; this.queueMax[a] = Math.max(this.queueMax[a], q[a]); }
  }

  // Debug audit: oriented-rectangle overlap test (separating axis theorem).
  auditCollisions(crashMode = false) {
    // each body as two half-length boxes, so a long vehicle follows a curve
    const bx = [];
    this.veh.forEach((V, idx) => {
      const fr = this.posAlong(V, 0), md = this.posAlong(V, V.len / 2), rr = this.posAlong(V, V.len);
      const z = this.laneOf(V).zAt(V.s);
      for (const [p, q] of [[fr, md], [md, rr]]) {
        const f = unit(sub(p, q));
        bx.push({ c: mul(add(p, q), 0.5), f, n: leftOf(f), hl: V.len * 0.21, hw: V.wid * 0.42, idx, z });
      }
    });
    for (let i = 0; i < bx.length; i++)
      for (let j = i + 1; j < bx.length; j++) {
        if (bx[i].idx === bx[j].idx || Math.abs(bx[i].z - bx[j].z) > 3) continue;   // (one passes over the other)
        const A = bx[i], B = bx[j], dc = sub(B.c, A.c);
        if (mag(dc) > 14) continue;
        let sep = false;
        for (const ax of [A.f, A.n, B.f, B.n]) {
          const ra = A.hl * Math.abs(dot(A.f, ax)) + A.hw * Math.abs(dot(A.n, ax));
          const rb = B.hl * Math.abs(dot(B.f, ax)) + B.hw * Math.abs(dot(B.n, ax));
          if (Math.abs(dot(dc, ax)) > ra + rb) { sep = true; break; }
        }
        if (sep) continue;
        const U = this.veh[A.idx], W = this.veh[B.idx];
        if (crashMode) {
          if (U.crashed && W.crashed) continue;
          // a crash needs an aggressive driver or a driver they caught out; brushes between
          // two ordinary drivers are a limit of the lane model, not an event
          const t = this.time, hot = (X) => X.aggr || t < X.surpriseUntil + 3;
          if (!hot(U) && !hot(W)) continue;
          for (const X of [U, W]) if (!X.crashed) { X.crashed = true; X.crashT = this.time; X.v = 0; X.acc = 0; }
          this.crashes++; this.forceCrash = false; this.wreck = true;
          this.event("crash", U, W);
          continue;
        }
        const key = Math.min(U.id, W.id) * 10000000 + Math.max(U.id, W.id);
        if (crashMode) continue;
        if (!this.collided.has(key)) {
          this.collided.add(key);
          this.collisions++;
          if (this.firstOverlaps.length < 3)
            this.firstOverlaps.push(`t=${this.time.toFixed(1)} veh ${U.id}${U.aggr ? "*" : ""}${U.heavy ? "H" : ""}/${W.id}${W.aggr ? "*" : ""}${W.heavy ? "H" : ""} veh ${U.id} lane ${U.route[U.ri]} (kind ${this.laneOf(U).kind}, s=${U.s.toFixed(1)}, v=${U.v.toFixed(1)}) / veh ${W.id} lane ${W.route[W.ri]} (kind ${this.laneOf(W).kind}, s=${W.s.toFixed(1)}, v=${W.v.toFixed(1)})`);
        }
      }
  }

  step(dt) {
    this.time += dt; this.stepN++;
    // real crashes: switched on (a chance above 0), asked for once (forceCrash: the next near miss
    // becomes one), or a wreck still standing there
    if (this.stepN % 10 === 0) this.wreck = this.veh.some((V) => V.crashed);
    this.crashOn = this.P.crashes || this.forceCrash || this.wreck;
    this.rebuildIndex();
    if (this.net.signalised) this.updateSignal(dt);
    this.spawn();
    this.rebuildIndex();
    for (let i = 0; i < this.veh.length; i++) this.veh[i].acc = this.computeAcc(i);
    if (this.laneChanges()) for (let i = 0; i < this.veh.length; i++) this.veh[i].acc = this.computeAcc(i);
    this.detectNearMisses();
    for (const V of this.veh) {
      this.integrate(V, dt);
      if (V.lcOff && (V.lcT += dt) > V.lcDur + 0.3) V.lcOff = null;
    }
    for (const V of this.veh) if (V.done) this.finish(V);
    this.veh = this.veh.filter((V) => !V.done && !(V.crashed && this.time - V.crashT > CRASH_HOLD));
    if (this.crashOn && Math.round(this.time / dt) % 2 === 0) this.auditCollisions(true);
    this.updateFlowMap(dt);
    if (this.net.weaves && this.stepN % 10 === 0) this.updateWeaves(dt * 10);
    this.prune();
    this.updateQueues();
    if (this.audit && (this.time + 1e-9) % 1 < dt) this.auditCollisions();
    if (this.time >= this.nextSample) {
      this.histT.push(this.time / 60); this.histFlow.push(this.flow()); this.histDelay.push(this.meanDelay());
      if (this.histT.length > 480) { this.histT.shift(); this.histFlow.shift(); this.histDelay.shift(); }
      this.nextSample += 30;
    }
  }

  // ---------- measures ----------
  span() { return Math.max(1, Math.min(WINDOW, this.time)); }
  flow() { return this.recent.length * 3600 / this.span(); }
  // Mean delay: of the cars that came through in the last WINDOW seconds, or, if it is more, of
  // the cars still on their way (waiting to come in, or in the junction) counting the delay they
  // have had so far. In ordinary traffic the first is the larger (those still on their way have
  // only had part of theirs); in a junction at a standstill nobody comes through, and the delay
  // is that of the cars stuck in it, growing by the second.
  meanDelay() { if (!this.recent.length) return this.stuckDelay(); let s = 0; for (const r of this.recent) s += r[1]; return Math.max(s / this.recent.length, this.stuckDelay()); }
  stuckDelay(origin = -1) {
    let s = 0, n = 0;
    // (every car still on its way counts, the ones not held up too: with the free-flow time of
    // the whole trip taken off, a car still under way counts for less than it will in the end)
    for (let a = 0; a < 4; a++) if (origin < 0 || a === origin) for (const sp of this.waiting[a]) { s += Math.max(0, this.time - sp.t); n++; }
    for (const V of this.veh) if (origin < 0 || V.origin === origin) { s += Math.max(0, this.time - V.tArrive - V.freeTime); n++; }
    return n ? s / n : 0;
  }
  // at a standstill: cars waiting, and none come through
  standstill() { return this.time > 120 && this.recent.length === 0 && this.waitingTotal() > 0; }
  armFlow(a) { return this.armIn[a].length * 3600 / this.span(); }
  armDelay(a) { const q = this.armRecent[a]; if (!q.length) return this.stuckDelay(a); let s = 0; for (const r of q) s += r[1]; return Math.max(s / q.length, this.stuckDelay(a)); }
  waitingTotal() { return this.waiting.reduce((n, w) => n + w.length, 0); }
  stopsPerVeh() { return this.served ? this.sumStops / this.served : 0; }
  nearMisses() { return this.nearT.length; }   // in the last WINDOW seconds

  // Analytical capacity of an arm, to compare against the simulation.
  armCapacity(a) {
    const P = this.P, pce = 1 + P.heavyPct / 100;
    if (this.net.interchange || (!this.net.signalised && this.net.type !== "roundabout")) return 1e9;   // no formula shown (planning doc)
    if (this.net.roundabout) {
      const vc = this.ringPass[a].length * 3600 / this.span() * pce;
      return 1380 * Math.exp(-1.02e-3 * vc) / pce;
    }
    const el = Math.max(1, this.sig.elapsed);
    const cm = SAT_FLOW * (this.net.signalLanes || 1) * Math.max(0, this.sig.effGreen[2 * a]) / el / pce;
    const cr = (this.phasing() === 0 ? 750 : 1650) * Math.max(0, this.sig.effGreen[2 * a + 1]) / el / pce;
    const fm = 1 - P.farPct / 100, fr = P.farPct / 100;
    let c = 1e9;
    if (fm > 0) c = Math.min(c, cm / fm);
    if (fr > 0) c = Math.min(c, cr / fr);
    return c;
  }
}

export function losLetter(d, unsignalised) {
  const sg = [10, 20, 35, 55, 80], rb = [10, 15, 25, 35, 50];
  const t = unsignalised ? rb : sg;
  for (let i = 0; i < 5; i++) if (d <= t[i]) return "ABCDE"[i];
  return "F";
}

// Two junctions fed by one arrival stream (common random numbers).
export class Pair {
  constructor(typeA, typeB, P) {
    this.P = P;
    this.gen = new ArrivalGen();
    this.sims = [new Simulation(typeA, P), new Simulation(typeB, P)];
    this.arrivals = [];
    this.resetAll();
  }
  setType(i, type) { this.sims[i] = new Simulation(type, this.P); this.resetAll(); }
  rebuild() { this.sims = this.sims.map((s) => new Simulation(s.type, this.P)); this.resetAll(); }
  resetAll() { for (const s of this.sims) s.reset(); this.gen.reset(this.P.seed, this.P); }
  get time() { return this.sims[0].time; }
  step() {
    // work zone (interchanges): switched on and off on the fly, the same in both panels
    for (const s of this.sims) if (s.net.interchange && s.net.workLevel !== (this.P.workZone | 0)) s.net.setClosure(this.P.workZone);
    this.arrivals.length = 0;
    this.gen.generate(this.time + DT, this.P, this.arrivals);
    for (const a of this.arrivals) for (const s of this.sims) s.addArrival(a);
    for (const s of this.sims) s.step(DT);
  }
}
