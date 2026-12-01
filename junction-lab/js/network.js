// Road network = directed lane graph. Ported from junction_lab_7.cpp (struct Network).
// Geometry is built in one canonical handedness (left-hand traffic, as in the original).
// Right-hand traffic is shown by mirroring the drawing (x -> -x); the simulation itself
// is identical under the mirror, so both modes give exactly the same numbers.

import { V2, add, sub, mul, mag, unit, leftOf, clamp, wrapAngle, cross, dot,
         bezier, arc, distToPolyline, segIntersect, Lane, PI } from "./geom.js?v=7c6";

export const LaneKind = { INBOUND: 0, APPROACH: 1, OUTBOUND: 2, CONNECTOR: 3, ENTRY: 4, RING: 5, EXIT: 6,
  HIGHWAY: 7, RAMP: 8, ACCEL: 9, LINK: 10 };
const K = LaneKind;

export const ENTRY_ANGLE = 32 * PI / 180;   // roundabout entry/exit angle to the ring
const MERGE_LEN = 34;                         // two-lane roundabout exits merge this far out
const CENTRE_LAG = -0.1;                      // centre entry joins the inner lane a little earlier round, keeping it a lane apart from the kerb entry (rad)                       // centre entry joins the inner lane a little further round (rad)                       // centre entry joins the inner lane a little further round (rad)                       // centre entry joins the inner lane a little further round (rad)                       // centre entry joins the inner lane a little further round (rad)                       // centre entry joins the inner lane a little further round (rad)                       // centre entry joins the inner lane a little further round (rad)                       // centre entry joins the inner lane a little further round (rad)

const ARM_DIR = [V2(0, -1), V2(1, 0), V2(0, 1), V2(-1, 0)];   // N E S W (canonical)
export const armDir = (a) => ARM_DIR[a];

export class Network {
  constructor() {
    this.type = "signal";
    this.roundabout = false; this.signalised = true; this.ringLC = false;
    this.laneW = 3.5; this.armLen = 250; this.stopR = 12; this.ringR = 18;
    this.pocketR = 57; this.taper = 14;
    this.lanes = [];
    this.conflicts = [];
    this.inbound = [0, 0, 0, 0]; this.outbound = [0, 0, 0, 0];
    this.ringBeforeEntry = [-1, -1, -1, -1];
    this.route = [0, 1, 2, 3].map(() => [[], [], [], []]);
    this.routeAlt = null;   // per origin/destination: the routes a driver may pick between (lane choice)
  }

  addLane(kind, pts, arm, internal, prio) {
    const L = new Lane(pts);
    L.id = this.lanes.length; L.kind = kind; L.arm = arm; L.internal = internal; L.priority = prio;
    L.finalize();
    this.lanes.push(L);
    return L.id;
  }
  link(a, b) { this.lanes[a].next.push(b); this.lanes[b].prev.push(a); }

  clear() {
    this.lanes = []; this.conflicts = [];
    this.route = [0, 1, 2, 3].map(() => [[], [], [], []]);
    this.routeAlt = null; this.ringLC = false; this.inboundLanes = null; this.outboundLanes = null; this.signalLanes = 1;
    this.interchange = false; this.signalPlans = null; this.spawnRoutes = null; this.needs = null; this.near = null;
    this.needTab = null; this.adjTo = null; this.weaves = null; this.rings = null; this.ringJunction = false;
    this.workLanes = []; this.closed = null; this.workLevel = 0;
    this.ringBeforeEntry = [-1, -1, -1, -1]; this.stopControl = false;
  }

  // Four-arm junction with n through lanes each way. Each approach widens by a
  // crossing-turn pocket on the centre side; the kerb lane also takes near-side
  // turns. type "signal": traffic lights; type "stop": no lights, the E-W road has
  // priority and N-S traffic stops first.
  buildSignal(type = "signal", n = 1) {
    this.clear(); this.type = type; this.roundabout = false; this.signalised = type !== "stop"; this.signalLanes = n;
    this.stopControl = type === "stop";
    const w = this.laneW;
    this.stopR = 12 + (n - 1) * w; this.pocketR = this.stopR + 45;
    const app = [], pocketL = [], outL = [], inL = [];
    for (let a = 0; a < 4; a++) {
      const u = armDir(a), din = mul(u, -1), kin = leftOf(din), kout = leftOf(u);
      inL[a] = []; app[a] = []; outL[a] = [];
      for (let i = 0; i < n; i++)
        inL[a][i] = this.addLane(K.INBOUND, [add(mul(u, this.armLen), mul(kin, (i + 0.5) * w)), add(mul(u, this.pocketR), mul(kin, (i + 0.5) * w))], a, false, 0);
      this.inbound[a] = inL[a][0];
      for (let j = 0; j < n; j++) {   // every lane moves out by one to make room for the pocket
        const m0 = add(mul(u, this.pocketR), mul(kin, (j + 0.5) * w)), m1 = add(mul(u, this.pocketR - this.taper), mul(kin, (j + 1.5) * w));
        const mp = bezier(m0, add(m0, mul(din, this.taper * 0.5)), sub(m1, mul(din, this.taper * 0.5)), m1, 10);
        mp.push(add(mul(u, this.stopR), mul(kin, (j + 1.5) * w)));
        app[a][j] = this.addLane(K.APPROACH, mp, a, false, 0);
        const L = this.lanes[app[a][j]];
        L.stopLine = true; L.group = 2 * a; L.kerbLane = j === n - 1;
        this.link(inL[a][j], app[a][j]);
      }
      pocketL[a] = this.addLane(K.APPROACH, [add(mul(u, this.pocketR), mul(kin, w / 2)), add(mul(u, this.stopR), mul(kin, w / 2))], a, false, 0);
      this.lanes[pocketL[a]].stopLine = true; this.lanes[pocketL[a]].group = 2 * a + 1;
      this.link(inL[a][0], pocketL[a]);
      if (type === "stop") for (const l of [...app[a], pocketL[a]]) {
        this.lanes[l].major = a % 2 === 1;        // E and W
        this.lanes[l].stopSign = a % 2 === 0;     // N and S
      }
      for (let i = 0; i < n; i++)
        outL[a][i] = this.addLane(K.OUTBOUND, [add(mul(u, this.stopR), mul(kout, (i + 0.5) * w)), add(mul(u, this.armLen), mul(kout, (i + 0.5) * w))], a, false, 0);
      this.outbound[a] = outL[a][0];
      for (const l of [inL[a][n - 1], outL[a][n - 1]]) this.lanes[l].kerbLane = true;
    }
    this.inboundLanes = inL; this.outboundLanes = outL;
    this.routeAlt = [0, 1, 2, 3].map(() => [[], [], [], []]);
    for (let o = 0; o < 4; o++)
      for (let d = 0; d < 4; d++) {
        if (d === o) continue;
        const mv = (d - o + 4) % 4;   // 1 near-side, 2 through, 3 crossing (far-side)
        // lane pairs: through j -> j; near turn kerb -> kerb; crossing turn pocket -> centre lane
        const pairs = mv === 2 ? [...Array(n).keys()].map((j) => [app[o][j], outL[d][j], inL[o][j]])
                    : mv === 1 ? [[app[o][n - 1], outL[d][n - 1], inL[o][n - 1]]] : [[pocketL[o], outL[d][0], inL[o][0]]];
        for (const [from, to, entry] of pairs) {
          const p0 = this.lanes[from].pts[this.lanes[from].pts.length - 1], p3 = this.lanes[to].pts[0];
          const din = mul(armDir(o), -1), dout = armDir(d);
          const k = mv === 2 ? mag(sub(p3, p0)) / 3 : 0.39 * mag(sub(p3, p0));
          // signal: only matters for permissive turns. stop: major road first (HCM ranks)
          const prio = type === "stop" ? (o % 2 === 1 ? [0, 7, 7, 5][mv] : [0, 4, 3, 2][mv]) : mv === 2 ? 3 : mv === 1 ? 2 : 1;
          const c = this.addLane(K.CONNECTOR, bezier(p0, add(p0, mul(din, k)), sub(p3, mul(dout, k)), p3, 24), o, true, prio);
          this.lanes[c].movement = mv;
          this.link(from, c);
          this.link(c, to);
          this.routeAlt[o][d].push([entry, from, c, to]);
        }
        this.route[o][d] = this.routeAlt[o][d][0];
      }
    this.buildConflicts();
    return this;
  }

  // Single-lane roundabout of centre-line radius R (clockwise in the canonical frame).
  buildRoundabout(R) {
    this.clear(); this.type = "roundabout"; this.roundabout = true; this.ringJunction = true; this.signalised = false; this.ringR = R; this.stopR = R + 9;
    this.ringOut = R + 3; this.apronR = R - 2.2; this.islandR = R - 3.3;
    const w = this.laneW, delta = clamp(5.4 / R, 0.2, 0.5);
    for (let a = 0; a < 4; a++) {
      const u = armDir(a), kin = leftOf(mul(u, -1)), kout = leftOf(u);
      this.inbound[a] = this.addLane(K.INBOUND, [add(mul(u, this.armLen), mul(kin, w / 2)), add(mul(u, this.stopR), mul(kin, w / 2))], a, false, 0);
      this.lanes[this.inbound[a]].stopLine = true;
      this.outbound[a] = this.addLane(K.OUTBOUND, [add(mul(u, this.stopR), mul(kout, w / 2)), add(mul(u, this.armLen), mul(kout, w / 2))], a, false, 0);
    }
    // Ring nodes: an exit just before and an entry just after every arm.
    const nodes = [];
    for (let a = 0; a < 4; a++) {
      const u = armDir(a), th = Math.atan2(u.y, u.x);
      nodes.push({ ang: wrapAngle(th - delta), entry: false, arm: a });
      nodes.push({ ang: wrapAngle(th + delta), entry: true, arm: a });
    }
    nodes.sort((p, q) => p.ang - q.ang);
    const n = nodes.length, seg = [], entryNode = [], exitNode = [];
    for (let i = 0; i < n; i++) {
      const a0 = nodes[i].ang; let a1 = nodes[(i + 1) % n].ang;
      if (a1 <= a0) a1 += 2 * PI;
      seg[i] = this.addLane(K.RING, arc(R, a0, a1, Math.max(4, Math.ceil((a1 - a0) * R))), -1, true, 5);
      if (nodes[i].entry) entryNode[nodes[i].arm] = i; else exitNode[nodes[i].arm] = i;
    }
    for (let i = 0; i < n; i++) this.link(seg[i], seg[(i + 1) % n]);
    const entryL = [], exitL = [];
    for (let a = 0; a < 4; a++) {
      const u = armDir(a);
      const i = entryNode[a]; let ph = nodes[i].ang;
      const ib = this.lanes[this.inbound[a]].pts;
      const p0 = ib[ib.length - 1];
      const p3 = V2(R * Math.cos(ph), R * Math.sin(ph));
      // join the ring at an entry angle, not tangentially
      const t3 = unit(sub(mul(V2(-Math.sin(ph), Math.cos(ph)), Math.cos(ENTRY_ANGLE)), mul(p3, Math.sin(ENTRY_ANGLE) / R)));
      let k = 0.35 * mag(sub(p3, p0));
      entryL[a] = this.addLane(K.ENTRY, bezier(p0, sub(p0, mul(u, k)), sub(p3, mul(t3, k)), p3, 20), a, true, 1);
      Object.assign(this.lanes[entryL[a]], GAP_1x1);
      this.link(this.inbound[a], entryL[a]);
      this.link(entryL[a], seg[i]);
      this.ringBeforeEntry[a] = seg[(i - 1 + n) % n];

      const j = exitNode[a]; ph = nodes[j].ang;
      const q0 = V2(R * Math.cos(ph), R * Math.sin(ph));
      const t0 = unit(add(mul(V2(-Math.sin(ph), Math.cos(ph)), Math.cos(ENTRY_ANGLE)), mul(q0, Math.sin(ENTRY_ANGLE) / R)));
      const q3 = this.lanes[this.outbound[a]].pts[0];
      k = 0.35 * mag(sub(q3, q0));
      exitL[a] = this.addLane(K.EXIT, bezier(q0, add(q0, mul(t0, k)), sub(q3, mul(u, k)), q3, 20), a, true, 4);
      this.link(seg[(j - 1 + n) % n], exitL[a]);
      this.link(exitL[a], this.outbound[a]);
    }
    for (let o = 0; o < 4; o++)
      for (let d = 0; d < 4; d++) {
        if (d === o) continue;
        const r = [this.inbound[o], entryL[o]];
        let i = entryNode[o];
        for (let guard = 0; guard < n; guard++) {
          r.push(seg[i]);
          i = (i + 1) % n;
          if (i === exitNode[d]) break;
        }
        r.push(exitL[d], this.outbound[d]);
        this.route[o][d] = r;
      }
    this.buildConflicts();
    return this;
  }

  // Two-lane roundabouts. "roundabout2": two concentric ring lanes, two entry lanes,
  // one exit lane per arm; inner-lane drivers cross the outer lane to leave, and
  // may change lane on the ring. "turbo": spiral lanes split by a raised kerb, no
  // lane changes; the lane is chosen before entering. Main road E-W (arms 1, 3).
  //   outer lane: always ends at the next main-road arm (forced exit), carries on past side roads;
  //   inner lane: carries on past side roads; at a main-road arm it either leaves by
  //   the second exit lane or spirals out to become the outer lane.
  // The turbo is built as a real one is: two half-circles whose centres stand one lane width
  // apart along the main road. Inside a half every line is a plain arc round that half's
  // centre; where the halves meet (at the main-road arms) the inner lane of one half runs on,
  // without a bend, as the outer lane of the next: the lanes spiral, the island has two steps.
  buildMultiRing(turbo, Rin) {
    this.clear(); this.type = turbo ? "turbo" : "roundabout2"; this.roundabout = true; this.ringJunction = true; this.signalised = false;
    this.ringLC = !turbo;
    const w = this.laneW, Rc = Math.max(Rin, 16), Ro = Rc + w / 2, Ri = Rc - w / 2;
    this.ringR = Rc; this.ringRo = Ro; this.ringRi = Ri;
    this.ringOut = Ro + w / 2 + 0.6; this.apronR = Ri - w / 2 - 0.2; this.islandR = this.apronR - 1.1;
    this.stopR = Ro + 11; this.pocketR = this.stopR + 30;
    const delta = clamp(6.5 / Ro, 0.2, 0.45), major = (a) => a % 2 === 1;
    const tang = (ph) => V2(-Math.sin(ph), Math.cos(ph));   // direction of circulation
    // the centre of the half an angle (or a point) is in: the half that comes before the east
    // arm (in the direction of circulation) has its centre half a lane towards the east, the
    // other half a lane towards the west, so at the east arm C_before + Ri = C_after + Ro
    const uE = armDir(1), thE = Math.atan2(uE.y, uE.x), q = V2(Math.cos(thE - PI / 2), Math.sin(thE - PI / 2));
    const cA = turbo ? mul(uE, w / 2) : V2(0, 0), cB = turbo ? mul(uE, -w / 2) : V2(0, 0);
    const cenP = (p) => (dot(p, q) >= 0 ? cA : cB);
    const cen = (ph) => cenP(V2(Math.cos(ph), Math.sin(ph)));
    this.ringCentre = cenP;   // (for the drawing: the island, the kerbs and the road edge follow it)
    const P = (r, ph, c = cen(ph)) => V2(c.x + r * Math.cos(ph), c.y + r * Math.sin(ph));
    const kerbApp = [], centreApp = [];
    for (let a = 0; a < 4; a++) {
      const u = armDir(a), din = mul(u, -1), kin = leftOf(din), kout = leftOf(u);
      this.inbound[a] = this.addLane(K.INBOUND, [add(mul(u, this.armLen), mul(kin, w / 2)), add(mul(u, this.pocketR), mul(kin, w / 2))], a, false, 0);
      const m0 = add(mul(u, this.pocketR), mul(kin, w / 2)), m1 = add(mul(u, this.pocketR - this.taper), mul(kin, 1.5 * w));
      const mp = bezier(m0, add(m0, mul(din, this.taper * 0.5)), sub(m1, mul(din, this.taper * 0.5)), m1, 10);
      mp.push(add(mul(u, this.stopR), mul(kin, 1.5 * w)));
      kerbApp[a] = this.addLane(K.APPROACH, mp, a, false, 0);
      centreApp[a] = this.addLane(K.APPROACH, [m0, add(mul(u, this.stopR), mul(kin, w / 2))], a, false, 0);
      for (const l of [kerbApp[a], centreApp[a]]) { this.lanes[l].stopLine = true; this.link(this.inbound[a], l); }
      this.lanes[kerbApp[a]].group = 2 * a; this.lanes[centreApp[a]].group = 2 * a + 1;
      this.outbound[a] = this.addLane(K.OUTBOUND, [add(mul(u, this.stopR), mul(kout, w / 2)), add(mul(u, this.armLen), mul(kout, w / 2))], a, false, 0);
    }
    const th = [0, 1, 2, 3].map((a) => { const u = armDir(a); return Math.atan2(u.y, u.x); });
    // (turbo: the main-road arms open wider, their exit and entry further apart, as on a real
    // one, whose two-lane entries and exits stand either side of a long splitter island)
    const dl = (a) => (turbo && major(a) ? delta * TURBO_SPREAD : delta);
    const exitAng = (a) => th[a] - dl(a), entryAng = (a) => th[a] + dl(a);
    const nextExit = (a) => { let x = exitAng((a + 1) % 4); while (x <= entryAng(a)) x += 2 * PI; return x; };
    const arcAt = (r, a0, a1, c) => arc(r, a0, a1, Math.max(4, Math.ceil((a1 - a0) * r))).map((p) => add(p, c));
    const ringArc = (r, a0, a1) => this.addLane(K.RING, arcAt(r, a0, a1, cen((a0 + a1) / 2)), -1, true, 5);
    // long pieces (entry of a -> exit of a+1) and short pieces across an arm (exit -> entry)
    const OL = [], IL = [], OX = [], IX = [], SP = [];
    for (let a = 0; a < 4; a++) {
      OL[a] = ringArc(Ro, entryAng(a), nextExit(a));
      IL[a] = ringArc(Ri, entryAng(a) + CENTRE_LAG, nextExit(a));
      if (!turbo || !major(a)) { OX[a] = ringArc(Ro, exitAng(a), entryAng(a)); IX[a] = ringArc(Ri, exitAng(a), entryAng(a) + CENTRE_LAG); }
      else {   // the spiral: the inner lane of the half before the arm runs on as the outer lane
        // of the next (two arcs that meet on the axis, round the two centres)
        const pts = arcAt(Ri, exitAng(a), th[a], cen(exitAng(a)));
        pts.push(...arcAt(Ro, th[a], entryAng(a), cen(entryAng(a))).slice(1));
        SP[a] = this.addLane(K.RING, pts, -1, true, 5);
      }
    }
    for (let a = 0; a < 4; a++) {
      const b = (a + 1) % 4;   // OL[a] and IL[a] end at arm b
      if (OX[b] !== undefined) { this.link(OL[a], OX[b]); this.link(OX[b], OL[b]); this.link(IL[a], IX[b]); this.link(IX[b], IL[b]); }
      else { this.link(IL[a], SP[b]); this.link(SP[b], OL[b]); }
    }
    const entryCurve = (p0, u, p3, ph) => {
      const rd = unit(sub(p3, cen(ph)));   // (outwards from the half's centre)
      const t3 = unit(sub(mul(tang(ph), Math.cos(ENTRY_ANGLE)), mul(rd, Math.sin(ENTRY_ANGLE))));
      const k = 0.35 * mag(sub(p3, p0));
      return bezier(p0, sub(p0, mul(u, k)), sub(p3, mul(t3, k)), p3, 20);
    };
    const exitCurve = (q0, ph, q3, u) => {
      const rd = unit(sub(q0, cen(ph)));
      const t0 = unit(add(mul(tang(ph), Math.cos(ENTRY_ANGLE)), mul(rd, Math.sin(ENTRY_ANGLE))));
      const k = 0.35 * mag(sub(q3, q0));
      return bezier(q0, add(q0, mul(t0, k)), sub(q3, mul(u, k)), q3, 20);
    };
    const kerbEntry = [], centreEntry = [];
    for (let a = 0; a < 4; a++) {
      const u = armDir(a), prevArm = (a + 3) % 4;
      // kerb lane -> outer ring lane; centre lane -> inner ring lane (runs one lane width
      // to the right of the kerb lane's path, so the two can be used side by side)
      const ka = this.lanes[kerbApp[a]].pts, kp0 = ka[ka.length - 1];
      kerbEntry[a] = this.addLane(K.ENTRY, entryCurve(kp0, u, P(Ro, entryAng(a)), entryAng(a)), a, true, 1);
      const ca = this.lanes[centreApp[a]].pts, cp0 = ca[ca.length - 1];
      centreEntry[a] = this.addLane(K.ENTRY, entryCurve(cp0, u, P(Ri, entryAng(a) + CENTRE_LAG), entryAng(a) + CENTRE_LAG), a, true, 1);
      Object.assign(this.lanes[kerbEntry[a]], GAP_KERB); Object.assign(this.lanes[centreEntry[a]], GAP_CENTRE);
      this.link(kerbApp[a], kerbEntry[a]); this.link(kerbEntry[a], OL[a]);
      this.link(centreApp[a], centreEntry[a]); this.link(centreEntry[a], IL[a]);
      // exits at arm a, fed by the pieces arriving from the previous arm. Where both
      // ring lanes may leave, the exit has two lanes that merge MERGE_LEN further out.
      const two = !turbo || major(a), kout = leftOf(u);
      const q3 = this.lanes[this.outbound[a]].pts[0];
      if (!two) {
        const ox = this.addLane(K.EXIT, exitCurve(P(Ro, exitAng(a)), exitAng(a), q3, u), a, true, 4);
        this.link(OL[prevArm], ox); this.link(ox, this.outbound[a]);
      } else {
        const ob = this.lanes[this.outbound[a]], mR = this.stopR + MERGE_LEN;
        const m = add(mul(u, mR), mul(kout, w / 2));
        ob.pts = [m, ob.pts[ob.pts.length - 1]]; ob.finalize();   // the outbound lane now starts after the merge
        const qo = add(mul(u, this.stopR), mul(kout, 1.5 * w));
        const outerPts = exitCurve(P(Ro, exitAng(a)), exitAng(a), qo, u);
        const t0 = add(mul(u, mR - this.taper), mul(kout, 1.5 * w));
        outerPts.push(...bezier(t0, add(t0, mul(u, this.taper * 0.5)), sub(m, mul(u, this.taper * 0.5)), m, 10));
        const ox = this.addLane(K.EXIT, outerPts, a, true, 4);
        this.link(OL[prevArm], ox); this.link(ox, this.outbound[a]);
        // inner exit: runs beside the outer one; on the two-lane roundabout it crosses
        // the outer lane (cars going on round) on its way out; on the turbo that lane has ended
        const ph = exitAng(a) + (turbo ? 0 : 0.06);
        const innerPts = exitCurve(P(Ri, ph), ph, q3, u);
        innerPts.push(m);
        // two-lane roundabout: a car leaving from the inner lane crosses the outer one, so it
        // gives way there to cars carrying on round (like any lane change). Turbo: no one to cross
        const ix = this.addLane(K.EXIT, innerPts, a, true, turbo ? 6 : 3);
        this.link(IL[prevArm], ix); this.link(ix, this.outbound[a]);
        if (!turbo) this.lanes[IL[prevArm]].innerExitAt = ph;
      }
    }
    // a lane cannot branch half-way, so on the two-lane roundabout the inner exit
    // leaves at the end of the inner long piece: move those ends back a little
    if (!turbo) {
      for (const L of this.lanes) if (L.innerExitAt !== undefined) {
        const s0 = Math.atan2(L.pts[0].y, L.pts[0].x);
        let e = L.innerExitAt; while (e <= s0) e += 2 * PI;
        const nL = new Lane(arc(Ri, s0, e, Math.max(4, Math.ceil((e - s0) * Ri))));
        L.pts = nL.pts; L.finalize();
        delete L.innerExitAt;
      }
      // and the inner across-arm piece now starts there too
      for (let a = 0; a < 4; a++) {
        const L = this.lanes[IX[a]], e = entryAng(a) + CENTRE_LAG, s0 = exitAng(a) + 0.06;
        L.pts = arc(Ri, s0, e, Math.max(4, Math.ceil((e - s0) * Ri))); L.finalize();
      }
    }
    // routes: lane choice by destination
    this.routeAlt = [0, 1, 2, 3].map(() => [[], [], [], []]);
    for (let o = 0; o < 4; o++)
      for (let d = 0; d < 4; d++) {
        if (d === o) continue;
        const mv = (d - o + 4) % 4, opts = [];
        const via = (app, ent) => { const p = this.pathTo(ent, d); if (p) opts.push([this.inbound[o], app, ...p]); };
        if (turbo) { via(kerbApp[o], kerbEntry[o]); via(centreApp[o], centreEntry[o]); }
        else { if (mv !== 3) via(kerbApp[o], kerbEntry[o]); if (mv !== 1) via(centreApp[o], centreEntry[o]); }
        this.routeAlt[o][d] = opts;
        this.route[o][d] = opts[0];
      }
    this.paths = new Map();
    this.buildConflicts();
    return this;
  }

  // Diamond interchange. A highway (3 lanes each way, 100 km/h) runs E-W on a bridge
  // over a cross street (2 lanes each way) that meets the four ramps at two signalised
  // terminals. Built for the north half (eastbound carriageway, north terminal) and
  // turned through 180 degrees for the other half.
  // stop: no lights at the ramp terminals; the cross street has priority and off-ramp traffic
  // stops at the line, then waits for a gap (the usual control at a quiet rural interchange)
  // mode "ring": a two-lane roundabout at each terminal instead (the "dumbbell"), see ringTerminal
  buildDiamond(mode = "signal") {
    const stop = mode === "stop", ring = mode === "ring";
    this.clear(); this.type = ring ? "diamondRbt" : stop ? "diamondStop" : "diamond"; this.roundabout = false;
    this.signalised = !stop && !ring; this.interchange = true;
    this.stopControl = stop; this.ringJunction = ring;
    // a conventional diamond: terminals 200 m apart, ramps that mirror each other across the
    // cross street, running diagonally from the highway (about 3 % grade) to the terminals
    const w = this.laneW, H = 520, C = 470, Yt = 100, sR = 14, Z = 7;   // (H, C: beyond the scenery)
    const U = 300;   // the highway starts this far off-screen, so drivers have room to sort into lanes
    const HWY = 27.8, RMP = 16.7;
    this.hwLen = H; this.crossLen = C; this.Yt = Yt; this.bridgeZ = Z;
    const xd = -300, xa0 = 300, xa1 = 480;          // off-ramp diverge, acceleration lane start / end
    const RC = 22, ringStop = RC + w / 2 + 12;      // ring terminals: centre-line radius, yield line from the centre
    const tR = ring ? ringStop : sR;                 // where the roads meet the terminal (from its centre)
    const xf = ring ? -tR - 55 : -sR - 60;           // the off-ramp is two lanes for its last 55-60 m
    const pk = 30, fl = 38;                          // between the terminals: pocket starts, approach widens
    this.ic = { H, U, C, Yt, sR, Z, XB: 16, xd, xa0, xa1, xf, pk, fl, ring, tR, walkFrom: ring ? Yt + tR + 8 : undefined };   // (for drawing)
    if (ring) this.rings = [];
    const yLane = (i) => -(1.5 + (i + 0.5) * w);   // eastbound lane i (0 next to the median, 2 at the kerb)
    const halves = [];
    this.inboundLanes = [[], [], [], []]; this.outboundLanes = [[], [], [], []];
    this.signalPlans = ring ? null : [];
    for (let half = 0; half < 2; half++) {
      const R = (p) => (half ? V2(-p.x, -p.y) : p);
      const P = (pts) => pts.map(R);
      const arm = (a) => (a + 2 * half) % 4;     // north half: cross arm 0, highway W->E (3 -> 1)
      const lane = (kind, pts, a, internal, prio, opt = {}) => {
        const id = this.addLane(kind, P(pts), a, internal, prio);
        const L = this.lanes[id];
        Object.assign(L, opt);
        if (opt.limit || opt.z0 !== undefined || opt.z1 !== undefined) L.finalize();
        return id;
      };
      const h = { S1: [], S2: [], S3: [] };
      // highway, eastbound (the two inner lanes break at WORK_X, where a work zone can close them)
      for (let i = 0; i < 3; i++) {
        h.S1[i] = lane(K.HIGHWAY, [V2(-H - U, yLane(i)), V2(xd, yLane(i))], arm(3), false, 0, { limit: HWY, z0: Z, z1: Z, hwLane: i });
        h.S3[i] = lane(K.OUTBOUND, [V2(xa1, yLane(i)), V2(H, yLane(i))], arm(1), false, 0, { limit: HWY, z0: Z, z1: Z, hwLane: i, kerbLane: i === 2 });
        if (i < 2) {
          const xw = WORK_X + WORK_SPLIT[i];
          h.S2[i] = lane(K.HIGHWAY, [V2(xd, yLane(i)), V2(xw, yLane(i))], arm(3), false, 0, { limit: HWY, z0: Z, z1: Z, hwLane: i });
          const b = lane(K.HIGHWAY, [V2(xw, yLane(i)), V2(xa1, yLane(i))], arm(3), false, 0, { limit: HWY, z0: Z, z1: Z, hwLane: i });
          this.link(h.S1[i], h.S2[i]); this.link(h.S2[i], b); this.link(b, h.S3[i]);
          this.lanes[h.S1[i]].cont = h.S2[i]; this.lanes[h.S2[i]].cont = b; this.lanes[b].cont = h.S3[i];
          if (half === 0) this.workLanes[i] = [b, h.S3[i]];
          continue;
        }
        h.S2[i] = lane(K.HIGHWAY, [V2(xd, yLane(i)), V2(xa1, yLane(i))], arm(3), false, 0, { limit: HWY, z0: Z, z1: Z, hwLane: i });
        this.link(h.S1[i], h.S2[i]); this.link(h.S2[i], h.S3[i]);
        this.lanes[h.S1[i]].cont = h.S2[i]; this.lanes[h.S2[i]].cont = h.S3[i];
      }
      this.lanes[h.S1[2]].kerbLane = this.lanes[h.S2[2]].kerbLane = true;
      this.inboundLanes[arm(3)] = h.S1.slice(); this.outboundLanes[arm(1)] = h.S3.slice();
      // off-ramp: leaves the kerb lane at xd, comes down to the terminal and widens to two lanes
      // (so a queue for one turn does not block the other)
      const ty = -Yt, kerbY = yLane(2);
      const offPts = bezier(V2(xd, kerbY), V2(xd + 80, kerbY), V2(xf - 70, ty - w / 2), V2(xf, ty - w / 2), 28);
      const off = lane(K.RAMP, offPts, arm(3), false, 0, { limit: RMP, z0: Z, z1: 0, rampSide: true });
      this.link(h.S1[2], off);
      const offR = lane(K.APPROACH, [V2(xf, ty - w / 2), V2(-tR, ty - w / 2)], arm(3), false, 0, { limit: RMP, rampSide: true });
      const fk = bezier(V2(xf, ty - w / 2), V2(xf + 5, ty - w / 2), V2(xf + 9, ty - 1.5 * w), V2(xf + 14, ty - 1.5 * w), 8);
      fk.push(V2(-tR, ty - 1.5 * w));
      const offL = lane(K.APPROACH, fk, arm(3), false, 0, { limit: RMP, kerbLane: true, rampSide: true });
      // (ring terminals: the kerb lane listed first, so the near-side turn is planned from it, not
      // from the centre lane that could also make it: otherwise the whole ramp queues in one lane)
      if (ring) { this.link(off, offL); this.link(off, offR); } else { this.link(off, offR); this.link(off, offL); }
      // on-ramp: the off-ramp's mirror image, up to an acceleration lane beside the kerb lane
      const on = lane(K.RAMP, [V2(tR, ty - w / 2), V2(-xf, ty - w / 2)], arm(1), false, 0, { limit: RMP, z0: 0, z1: 0, rampSide: true });
      const onUp = lane(K.RAMP, bezier(V2(-xf, ty - w / 2), V2(-xf + 70, ty - w / 2), V2(xa0 - 80, kerbY - w), V2(xa0, kerbY - w), 28), arm(1), false, 0,
        { limit: RMP, z0: 0, z1: Z, rampSide: true });
      this.link(on, onUp);
      const acc = lane(K.ACCEL, [V2(xa0, kerbY - w), V2(xa1, kerbY - w)], arm(1), false, 0, { limit: HWY, z0: Z, z1: Z, mustLeave: true });
      this.link(onUp, acc);
      // cross street, north of the terminal (arm 0): southbound in, northbound out
      const xs = (j) => (j + 0.5) * w;   // southbound lane j at +x, northbound at -x
      const sbIn = [], nbOut = [], sbInner = [], nbInA = [], nbApp = [];
      for (let j = 0; j < 2; j++) {
        sbIn[j] = lane(K.INBOUND, [V2(xs(j), -C), V2(xs(j), ty - tR)], arm(0), false, 0, { kerbLane: j === 1 });
        nbOut[j] = lane(K.OUTBOUND, [V2(-xs(j), ty - tR), V2(-xs(j), -C)], arm(0), false, 0, { kerbLane: j === 1 });
        sbInner[j] = lane(K.LINK, [V2(xs(j), ty + tR), V2(xs(j), 0)], -1, false, 0, { kerbLane: j === 1 });   // on to the other terminal
        if (ring) {   // straight up to the yield line (no pocket: both lanes go round)
          nbInA[j] = nbApp[j] = lane(K.APPROACH, [V2(-xs(j), 0), V2(-xs(j), ty + tR)], -1, false, 0, { kerbLane: j === 1 });
          continue;
        }
        nbInA[j] = lane(K.LINK, [V2(-xs(j), 0), V2(-xs(j), -pk)], -1, false, 0, { kerbLane: j === 1 });
        const m0 = V2(-xs(j), -pk), m1 = V2(-(j + 1.5) * w, -fl);
        const mp = bezier(m0, V2(m0.x, -pk - 3), V2(m1.x, -fl + 3), m1, 8);
        mp.push(V2(m1.x, ty + sR));
        nbApp[j] = lane(K.APPROACH, mp, -1, false, 0, { kerbLane: j === 1 });
        this.link(nbInA[j], nbApp[j]);
      }
      this.inboundLanes[arm(0)] = sbIn.slice(); this.outboundLanes[arm(0)] = nbOut.slice();
      if (ring) {
        for (const l of [...sbIn, ...nbApp, offR, offL]) this.lanes[l].stopLine = true;
        // legs N E S W: approach lanes [kerb, centre], outbound lanes [kerb, centre]
        const rg = this.ringTerminal(V2(0, ty), RC, [
          { app: [sbIn[1], sbIn[0]], out: [nbOut[1], nbOut[0]] },
          { app: [], out: [on] },
          { app: [nbApp[1], nbApp[0]], out: [sbInner[1], sbInner[0]] },
          { app: [offL, offR], out: [] }], lane, 100 + 4 * half);
        rg.c = R(rg.c); this.rings.push(rg);
        halves.push({ sbInner, nbInA, h, acc, on, off });
        continue;
      }
      const pocket = lane(K.APPROACH, [V2(-xs(0), -pk), V2(-xs(0), ty + sR)], -1, false, 0);
      this.link(nbInA[0], pocket);
      // signal groups at this terminal: 0 cross street from outside, 1 from inside (through),
      // 2 inside pocket (crossing turn onto the on-ramp), 3 off-ramp
      for (const l of sbIn) Object.assign(this.lanes[l], { stopLine: true, group: 0, ctl: half, major: stop });
      for (const l of nbApp) Object.assign(this.lanes[l], { stopLine: true, group: 1, ctl: half, major: stop });
      Object.assign(this.lanes[pocket], { stopLine: true, group: 2, ctl: half, major: stop });
      for (const l of [offR, offL]) Object.assign(this.lanes[l], { stopLine: true, group: 3, ctl: half, stopSign: stop });
      if (stop) this.lanes[offL].signPost = true;   // (one sign, at the kerb)
      else this.signalPlans[half] = { phases: [[0, 1], [2], [3]], groups: 4 };
      // terminal connectors
      const conn = (from, to, mv, prio) => {
        const A = this.lanes[from], B = this.lanes[to];
        const p0 = A.pts[A.pts.length - 1], p3 = B.pts[0], d0 = A.dirAt(A.length), d3 = B.dirAt(0);
        const k = mv === 2 ? mag(sub(p3, p0)) / 3 : 0.39 * mag(sub(p3, p0));
        const c = this.addLane(K.CONNECTOR, bezier(p0, add(p0, mul(d0, k)), sub(p3, mul(d3, k)), p3, 20), A.arm, true, prio);
        this.lanes[c].movement = mv;
        this.link(from, c); this.link(c, to);
        return c;
      };
      // the inside approach and pocket must be unrotated points when the connector is built:
      // conn() reads the finished (rotated) lanes, so it works for both halves
      // priorities (higher goes first): with stop control the cross street outranks the ramp
      const pr = stop ? { thr: 7, near: 7, cross: 5, rNear: 4, rCross: 2 } : { thr: 3, near: 2, cross: 1, rNear: 2, rCross: 1 };
      for (let j = 0; j < 2; j++) conn(sbIn[j], sbInner[j], 2, pr.thr);
      conn(sbIn[1], on, 1, pr.near);
      for (let j = 0; j < 2; j++) conn(nbApp[j], nbOut[j], 2, pr.thr);
      conn(pocket, on, 3, pr.cross);
      conn(offL, nbOut[1], 1, pr.rNear);
      conn(offR, sbInner[0], 3, pr.rCross);
      halves.push({ sbInner, nbInA, h, acc, on, off });
    }
    // the two halves meet under the bridge
    for (let j = 0; j < 2; j++) {
      this.link(halves[0].sbInner[j], halves[1].nbInA[j]);
      this.link(halves[1].sbInner[j], halves[0].nbInA[j]);
    }
    // spawn options: [route, weight]
    this.spawnRoutes = [0, 1, 2, 3].map(() => [[], [], [], []]);
    for (let o = 0; o < 4; o++)
      for (let d = 0; d < 4; d++) {
        if (d === o) continue;
        const opts = [];
        const ins = this.inboundLanes[o], hw = o % 2 === 1;
        if (hw && d % 2 === 0) {   // leaving the highway: mostly from the kerb lane, some still have to move over
          const wts = [0.05, 0.2, 0.75];   // most have moved over before they come into view
          ins.forEach((l, i) => {
            const p = this.pathTo(l, d);
            opts.push([p || this.chain(l), wts[i]]);
          });
        } else if (!hw && d % 2 === 1) {   // joining the highway: ends on the acceleration lane, then merges
          for (const l of ins) {
            const half = this.lanes[l].pts[0].y < 0 ? 0 : 1;
            const toAcc = this.pathToLane(l, (d === 1) === (half === 0) ? halves[half].acc : halves[1 - half].acc);
            if (toAcc) opts.push([toAcc, 1]);
          }
        } else if (hw) {   // staying on the highway: most keep out of the exit lane
          const wts = [0.4, 0.4, 0.2];
          ins.forEach((l, i) => { const p = this.pathTo(l, d); if (p) opts.push([p, wts[i]]); });
        } else for (const l of ins) { const p = this.pathTo(l, d); if (p) opts.push([p, 1]); }
        const tw = opts.reduce((x, q) => x + q[1], 0);
        this.spawnRoutes[o][d] = opts.map(([r, wt]) => [r, wt / tw]);
        this.route[o][d] = opts.length ? opts[opts.length - 1][0] : [];
      }
    for (let a = 0; a < 4; a++) { this.inbound[a] = this.inboundLanes[a][0]; this.outbound[a] = this.outboundLanes[a][0]; }
    this.armLen = C;
    this.armLenOf = (a) => (a % 2 === 1 ? H + U / 2 : C);   // (inbound H + U, outbound H)
    this.refSpeed = (a) => (a % 2 === 1 ? HWY : 13.9);
    this.buildConflicts();
    return this;
  }

  // A two-lane roundabout of centre-line radius Rc at point c, with turbo-style lane use (no
  // lane changes on the ring; the lane is picked before the yield line). legs[a] for arms
  // N E S W: approach lanes [kerb, centre] and outbound lanes [kerb, centre] (or one, or none).
  // A leg with two of each is a "major" leg: the outer ring lane arriving there must leave,
  // the inner one leaves by the centre outbound lane or spirals out to become the outer lane.
  // Other legs: both ring lanes run past; only the outer one can leave (by one lane).
  // lane(kind, pts, arm, internal, prio): makes a lane (the caller may move or turn it).
  // armBase: arm code for this roundabout's entries and exits (only used to tell them apart).
  ringTerminal(c, Rc, legs, lane, armBase) {
    const w = this.laneW, Ro = Rc + w / 2, Ri = Rc - w / 2, stopR = Ro + 12;
    const major = (a) => legs[a].app.length === 2 && legs[a].out.length === 2;
    const P = (r, ph) => V2(c.x + r * Math.cos(ph), c.y + r * Math.sin(ph));
    const tang = (ph) => V2(-Math.sin(ph), Math.cos(ph)), rad = (ph) => V2(Math.cos(ph), Math.sin(ph));
    const th = [0, 1, 2, 3].map((a) => { const u = armDir(a); return Math.atan2(u.y, u.x); });
    // where each path leaves / joins the ring (angle from the arm). Searched for the gentlest
    // curves (radius about the ring's own) with the paths of one arm a lane apart: entries and
    // exits meet the ring at about 34 degrees
    const oX = (a) => th[a] - (major(a) ? 0.40 : legs[a].out.length ? 0.25 : 0.3);
    const iX = (a) => th[a] - (major(a) ? 0.35 : legs[a].out.length ? 0.25 : 0.3);
    const oE = (a) => th[a] + (legs[a].app.length ? 0.40 : 0.25), iE = (a) => th[a] + (legs[a].app.length ? 0.35 : 0.25);
    const after = (x, from) => { while (x <= from) x += 2 * PI; return x; };
    const ringArc = (r, a0, a1) => lane(K.RING, arc(r, a0, a1, Math.max(4, Math.ceil((a1 - a0) * r))).map((p) => add(p, c)), -1, true, 5);
    const OL = [], IL = [], OX = [], IX = [], SP = [];
    for (let a = 0; a < 4; a++) {
      const b = (a + 1) % 4;
      OL[a] = ringArc(Ro, oE(a), after(oX(b), oE(a)));
      IL[a] = ringArc(Ri, iE(a), after(iX(b), iE(a)));
      if (!major(a)) { OX[a] = ringArc(Ro, oX(a), oE(a)); IX[a] = ringArc(Ri, iX(a), iE(a)); }
      else {   // spiral: inner lane before the arm -> outer lane after it
        const n = 16, pts = [];
        for (let i = 0; i <= n; i++) {
          const t = i / n, e = t * t * (3 - 2 * t);
          pts.push(P(Ri + (Ro - Ri) * e, iX(a) + (oE(a) - iX(a)) * t));
        }
        SP[a] = lane(K.RING, pts, -1, true, 5);
      }
    }
    for (let a = 0; a < 4; a++) {
      const b = (a + 1) % 4;
      if (OX[b] !== undefined) { this.link(OL[a], OX[b]); this.link(OX[b], OL[b]); this.link(IL[a], IX[b]); this.link(IX[b], IL[b]); }
      else { this.link(IL[a], SP[b]); this.link(SP[b], OL[b]); }
    }
    const BE = 0.6, F = 0.35;
    const entryCurve = (p0, u, r, ph) => {
      const p3 = P(r, ph), t3 = unit(sub(mul(tang(ph), Math.cos(BE)), mul(rad(ph), Math.sin(BE)))), k = F * mag(sub(p3, p0));
      return bezier(p0, sub(p0, mul(u, k)), sub(p3, mul(t3, k)), p3, 24);
    };
    const exitCurve = (r, ph, q3, u, al) => {
      const q0 = P(r, ph), t0 = unit(add(mul(tang(ph), Math.cos(al)), mul(rad(ph), Math.sin(al)))), k = F * mag(sub(q3, q0));
      return bezier(q0, add(q0, mul(t0, k)), sub(q3, mul(u, k)), q3, 24);
    };
    for (let a = 0; a < 4; a++) {
      const u = armDir(a), kin = leftOf(mul(u, -1)), kout = leftOf(u), prev = (a + 3) % 4, L = legs[a];
      const at = (off, side) => add(add(c, mul(u, stopR)), mul(side, off));
      if (L.app.length) {   // kerb lane -> outer ring lane; centre lane -> inner ring lane
        const ke = lane(K.ENTRY, entryCurve(at(1.5 * w, kin), u, Ro, oE(a)), armBase + a, true, 1);
        Object.assign(this.lanes[ke], GAP_KERB);
        this.link(L.app[0], ke); this.link(ke, OL[a]);
        if (L.app.length > 1) {
          const ce = lane(K.ENTRY, entryCurve(at(0.5 * w, kin), u, Ri, iE(a)), armBase + a, true, 1);
          Object.assign(this.lanes[ce], GAP_CENTRE);
          this.link(L.app[1], ce); this.link(ce, IL[a]);
        }
      }
      if (L.out.length === 2) {   // (major) outer lane -> kerb lane, inner lane -> centre lane
        const ox = lane(K.EXIT, exitCurve(Ro, oX(a), at(1.5 * w, kout), u, 0.6), armBase + a, true, 4);
        this.link(OL[prev], ox); this.link(ox, L.out[0]);
        const ix = lane(K.EXIT, exitCurve(Ri, iX(a), at(0.5 * w, kout), u, 0.6), armBase + a, true, 6);
        this.link(IL[prev], ix); this.link(ix, L.out[1]);
      } else if (L.out.length === 1) {
        const ox = lane(K.EXIT, exitCurve(Ro, oX(a), at(0.5 * w, kout), u, 0.7), armBase + a, true, 4);
        this.link(OL[prev], ox); this.link(ox, L.out[0]);
      }
    }
    return { c, Rc, Ro, Ri, stopR, ringOut: Ro + w / 2 + 0.6, apronR: Ri - w / 2 - 0.2, islandR: Ri - w / 2 - 1.3,
      legs: legs.map((L) => [L.app.length, L.out.length]) };
  }

  // Cloverleaf: no signals at all. Near-side turns use the four outer ramps, crossing turns
  // the four loops; a loop leaving a road and the next loop joining it share an auxiliary lane
  // (the weaving section), on the highway across the bridge and on the cross street under it.
  // cd: the ramps hang off a collector-distributor road beside the highway instead, so the
  // weaving happens there, away from through traffic.
  buildClover(cd) {
    this.clear(); this.type = cd ? "cloverCD" : "clover"; this.roundabout = false; this.signalised = false; this.interchange = true;
    const w = this.laneW, C = 470, U = 300, Z = 7, R = 45, XO = 230, XE = 410;
    const H = cd ? 600 : 520;                       // (beyond the scenery)
    const HWY = 27.8, RMP = 16.7, LOOP = 11.1, ST = 13.9;
    const yL = (i) => -(1.5 + (i + 0.5) * w);        // eastbound lane i (0 next to the median)
    const yC = cd ? -(1.5 + 3 * w + 2.2 + 0.5 * w) : yL(2);   // the lane the ramps leave from / the C-D road
    const yA = yC - w;                               // auxiliary and acceleration lanes beside it
    const xs = (j) => (j + 0.5) * w;                 // southbound lane j (2: auxiliary)
    const LX = xs(2) + R, LY = yA - R;               // north-east loop centre
    const XD = 380, XR = 340, XM = 400;              // C-D: leaves the highway, comes back, merge lane starts
    this.ic = { H, U, C, Z, XB: 16, R, XO, XE, LX, LY, yA, yC, cd, deckY: -yA + w / 2 + 1.4, walkFrom: XE + 10 };
    this.hwLen = H; this.crossLen = C; this.bridgeZ = Z;
    this.inboundLanes = [[], [], [], []]; this.outboundLanes = [[], [], [], []];
    this.signalPlans = [];
    const halves = [];
    const arcPts = (c, a0, a1, n = 48) => {   // circle c, radius R, angle a0 -> a1 (radians)
      const r = [];
      for (let i = 0; i <= n; i++) { const a = a0 + (a1 - a0) * i / n; r.push(V2(c.x + R * Math.cos(a), c.y + R * Math.sin(a))); }
      return r;
    };
    for (let half = 0; half < 2; half++) {
      const Rt = (p) => (half ? V2(-p.x, -p.y) : p);
      const arm = (a) => (a + 2 * half) % 4;      // north half: highway W->E (3 -> 1), cross street N->S (0 -> 2)
      const lane = (kind, pts, a, opt = {}) => {
        const id = this.addLane(kind, pts.map(Rt), a, false, 0);
        const L = this.lanes[id];
        Object.assign(L, opt);
        L.finalize();
        return id;
      };
      const hw = { limit: HWY, z0: Z, z1: Z };
      const chainUp = (...ids) => { for (let i = 0; i + 1 < ids.length; i++) { this.link(ids[i], ids[i + 1]); this.lanes[ids[i]].cont = ids[i + 1]; } };
      // highway, eastbound
      const M1 = [], M2 = [], M3 = [];
      const xm1 = cd ? -XD : -XO, xm2 = cd ? XM + 120 : XE;
      for (let i = 0; i < 3; i++) {
        M1[i] = lane(K.HIGHWAY, [V2(-H - U, yL(i)), V2(xm1, yL(i))], arm(3), { ...hw, hwLane: i });
        M3[i] = lane(K.OUTBOUND, [V2(xm2, yL(i)), V2(H, yL(i))], arm(1), { ...hw, hwLane: i });
        if (i < 2) {   // (the two inner lanes break at WORK_X, where a work zone can close them)
          const xw = WORK_X + WORK_SPLIT[i];
          M2[i] = lane(K.HIGHWAY, [V2(xm1, yL(i)), V2(xw, yL(i))], arm(3), { ...hw, hwLane: i });
          const b = lane(K.HIGHWAY, [V2(xw, yL(i)), V2(xm2, yL(i))], arm(3), { ...hw, hwLane: i });
          chainUp(M1[i], M2[i], b, M3[i]);
          if (half === 0) this.workLanes[i] = [b, M3[i]];
          continue;
        }
        M2[i] = lane(K.HIGHWAY, [V2(xm1, yL(i)), V2(xm2, yL(i))], arm(3), { ...hw, hwLane: i });
        chainUp(M1[i], M2[i], M3[i]);
      }
      this.inboundLanes[arm(3)] = M1.slice(); this.outboundLanes[arm(1)] = M3.slice();
      // the road the ramps hang off: the kerb lane itself, or the C-D road
      let R1, R2;   // before / after the first outer ramp leaves
      if (cd) {
        const cin = lane(K.HIGHWAY, bezier(V2(-XD, yL(2)), V2(-XD + 30, yL(2)), V2(-XD + 30, yC), V2(-XD + 60, yC), 12), arm(3), { ...hw, cdLane: true, rampSide: true });
        this.link(M1[2], cin);
        R1 = lane(K.HIGHWAY, [V2(-XD + 60, yC), V2(-XO, yC)], arm(3), { ...hw, cdLane: true });
        R2 = lane(K.HIGHWAY, [V2(-XO, yC), V2(XR, yC)], arm(3), { ...hw, cdLane: true });
        const cout = lane(K.HIGHWAY, bezier(V2(XR, yC), V2(XR + 30, yC), V2(XM - 30, yL(3)), V2(XM, yL(3)), 12), arm(3), { ...hw, cdLane: true, rampSide: true });
        const back = lane(K.ACCEL, [V2(XM, yL(3)), V2(XM + 120, yL(3))], arm(1), { ...hw, aux: true });
        chainUp(cin, R1, R2, cout, back);
      } else { R1 = M1[2]; R2 = M2[2]; }
      // weaving lane: the loop from the cross street joins it, the loop to the cross street leaves it
      const aux = lane(K.HIGHWAY, [V2(-LX, yA), V2(LX, yA)], arm(3), { ...hw, aux: true, hwLane: cd ? undefined : 3, cdLane: cd });
      // outer ramp, highway -> cross street (near-side turn), with its merge lane on the cross street
      const r1 = lane(K.RAMP, bezier(V2(-XO, yC), V2(-XO + 70, yC), V2(-xs(2), -XO + 70), V2(-xs(2), -XO), 32), arm(3),
        { limit: RMP, z0: Z, z1: 0, rampSide: true });
      this.link(R1, r1);
      const acc1 = lane(K.LINK, [V2(-xs(2), -XO), V2(-xs(2), -XE)], arm(0), { limit: ST, aux: true });
      this.link(r1, acc1);
      // cross street, southbound (x > 0)
      const SA = [], SB = [], SC = [];
      for (let j = 0; j < 2; j++) {
        SA[j] = lane(K.INBOUND, [V2(xs(j), -C), V2(xs(j), -XO)], arm(0), { limit: ST, streetLane: j });
        SB[j] = lane(K.LINK, [V2(xs(j), -XO), V2(xs(j), XE)], arm(0), { limit: ST, streetLane: j });
        SC[j] = lane(K.OUTBOUND, [V2(xs(j), XE), V2(xs(j), C)], arm(2), { limit: ST, streetLane: j });
        chainUp(SA[j], SB[j], SC[j]);
      }
      this.inboundLanes[arm(0)] = SA.slice(); this.outboundLanes[arm(2)] = SC.slice();
      // outer ramp, cross street -> highway, ending in an acceleration lane
      const r5 = lane(K.RAMP, bezier(V2(xs(1), -XO), V2(xs(1), -XO + 70), V2(XO - 70, yA), V2(XO, yA), 32), arm(0),
        { limit: RMP, z0: 0, z1: Z, rampSide: true });
      this.link(SA[1], r5);
      const acc5 = lane(K.ACCEL, [V2(XO, yA), V2(cd ? XR : XE, yA)], arm(1), { ...hw, aux: true, cdLane: cd });
      this.link(r5, acc5);
      // loops: highway -> cross street (north-east), cross street -> highway (south-east)
      const loopIn = lane(K.RAMP, arcPts(V2(LX, LY), PI / 2, -PI), arm(3), { limit: LOOP, z0: Z, z1: 0, rampSide: true, loop: true });
      const saux = lane(K.LINK, [V2(xs(2), LY), V2(xs(2), -LY)], arm(0), { limit: ST, aux: true });
      const loopOut = lane(K.RAMP, arcPts(V2(LX, -LY), PI, -PI / 2), arm(0), { limit: LOOP, z0: 0, z1: Z, rampSide: true, loop: true });
      this.link(aux, loopIn); this.link(loopIn, saux); this.link(saux, loopOut);
      halves.push({ aux, loopOut, R2, SB, saux });
    }
    for (let h = 0; h < 2; h++) this.link(halves[h].loopOut, halves[1 - h].aux);
    // weaving sections, for the density figure: the auxiliary lane and the lane beside it
    this.weaves = halves.map((h, k) => ({ arm: k ? 3 : 1, lanes: [h.aux, h.R2], x: [-LX, LX], road: "hw" }))
      .concat(halves.map((h, k) => ({ arm: k ? 0 : 2, lanes: [h.saux, h.SB[1]], y: [LY, -LY], road: "st" })));
    this.armLenOf = (a) => (a % 2 === 1 ? (2 * H + U) / 2 : C);
    this.refSpeed = (a) => (a % 2 === 1 ? HWY : ST);
    this.armLen = C;
    this.buildConflicts();
    this.buildSpawnRoutes();
    return this;
  }

  // Where each origin's traffic starts, per destination: [route, weight], weights by lane.
  buildSpawnRoutes() {
    this.spawnRoutes = [0, 1, 2, 3].map(() => [[], [], [], []]);
    for (let o = 0; o < 4; o++)
      for (let d = 0; d < 4; d++) {
        if (d === o) continue;
        const ins = this.inboundLanes[o], hwy = o % 2 === 1, through = d === (o + 2) % 4;
        // most drivers are already in a sensible lane when they come into view
        const wts = hwy ? (through ? [0.4, 0.4, 0.2] : [0.05, 0.2, 0.75]) : (through ? [0.5, 0.5] : [0.2, 0.8]);
        const opts = [];
        ins.forEach((l, i) => { if (this.lcNeed(l, d) < 99) opts.push([this.routeToward(l, d), wts[i] ?? 0.1]); });
        const tw = opts.reduce((x, q) => x + q[1], 0);
        this.spawnRoutes[o][d] = opts.map(([r, wt]) => [r, wt / tw]);
        this.route[o][d] = opts.length ? opts[opts.length - 1][0] : [];
      }
    for (let a = 0; a < 4; a++) { this.inbound[a] = this.inboundLanes[a][0]; this.outbound[a] = this.outboundLanes[a][0]; }
  }

  // Lanes from which a vehicle could reach lane X within `range` metres, X itself, and the
  // lanes just after it (where a body can still cover a point on X). Cached.
  nearLanes(X, range = 220) {
    this.near ??= new Map();
    if (this.near.has(X)) return this.near.get(X);
    const out = new Set([X]), q = [[X, 0]];
    while (q.length) {
      const [l, d] = q.shift();
      for (const p of this.lanes[l].prev) {
        if (out.has(p)) continue;
        out.add(p);
        const d2 = d + this.lanes[p].length;
        if (d2 < range) q.push([p, d2]);
      }
    }
    for (const n of this.lanes[X].next) { out.add(n); for (const m of this.lanes[n].next) out.add(m); }
    const arr = [...out];
    this.near.set(X, arr);
    return arr;
  }

  // Follow a lane's own continuation to its end (a highway lane through the interchange).
  chain(l) { const r = [l]; let x = l; while (this.lanes[x].cont !== undefined) { x = this.lanes[x].cont; r.push(x); } return r; }

  // Lanes from `from` to lane `goal` along links, or null.
  pathToLane(from, goal) {
    const prev = new Map([[from, -1]]), q = [from];
    while (q.length) {
      const x = q.shift();
      if (x === goal) { const r = []; for (let y = goal; y !== -1; y = prev.get(y)) r.unshift(y); return r; }
      for (const y of this.lanes[x].next) if (!prev.has(y)) { prev.set(y, x); q.push(y); }
    }
    return null;
  }

  // Lane changes still needed to reach `dest` from lane l (0: can get there by links).
  lcNeed(l, dest, depth = 0) {
    if (this.interchange) return this.icNeed(dest)[l];
    const key = l * 8 + dest;
    this.needs ??= new Map();
    if (this.needs.has(key)) return this.needs.get(key);
    let n = this.pathTo(l, dest) ? 0 : 99;
    if (n && depth < 3) for (const a of this.lanes[l].adj) n = Math.min(n, 1 + this.lcNeed(a.lane, dest, depth + 1));
    if (depth === 0) this.needs.set(key, n);
    return n;
  }

  // Interchange: lane changes still needed from every lane to reach `dest`, where driving on
  // along links is free and each change to an adjacent lane costs one (a 0-1 search back from
  // the destination). 99: cannot get there.
  icNeed(dest) {
    this.needTab ??= [];
    if (this.needTab[dest]) return this.needTab[dest];
    const n = new Array(this.lanes.length).fill(99), dq = [];
    for (const g of this.outboundLanes[dest]) if (!this.isClosed(g)) { n[g] = 0; dq.push(g); }
    const adjTo = this.adjTo ??= (() => {   // lanes that can change into lane b
      const m = this.lanes.map(() => []);
      for (const A of this.lanes) for (const a of A.adj) m[a.lane].push(A.id);
      return m;
    })();
    while (dq.length) {
      const x = dq.shift();
      for (const p of this.lanes[x].prev) if (n[x] < n[p] && !this.isClosed(p)) { n[p] = n[x]; dq.unshift(p); }
      for (const a of adjTo[x]) if (n[x] + 1 < n[a] && !this.isClosed(a)) { n[a] = n[x] + 1; dq.push(a); }
    }
    this.needTab[dest] = n;
    return n;
  }

  // A route from lane l towards `dest` for an interchange: along links as long as that keeps
  // the lane changes needed the same, then on along the lane's own road to its end.
  routeToward(l, dest) {
    const p = this.pathTo(l, dest);
    if (p) return p;
    const need = this.icNeed(dest), r = [l];
    let x = l;
    for (let guard = 0; guard < 40; guard++) {
      const L = this.lanes[x];
      const nx = L.next.filter((y) => need[y] === need[x]);
      if (!nx.length) break;
      x = nx.includes(L.cont) ? L.cont : nx[0];
      r.push(x);
    }
    let y = this.lanes[x].cont;
    while (y !== undefined && !r.includes(y)) { r.push(y); y = this.lanes[y].cont; }
    return r;
  }

  addConflict(a, sa, b, sb, merge, la, lb) {
    this.conflicts.push({ a, b, sa, sb, merge, la, lb });
    const id = this.conflicts.length - 1;
    this.lanes[a].conflicts.push(id);
    this.lanes[b].conflicts.push(id);
  }

  nearSharedEnd(A, B, X) {
    const ea = [A.pts[0], A.pts[A.pts.length - 1]], eb = [B.pts[0], B.pts[B.pts.length - 1]];
    for (const p of ea) for (const q of eb)
      if (mag(sub(p, q)) < 0.3 && mag(sub(X, p)) < 3.0) return true;
    return false;
  }

  // Two lanes that meet at a node already run side by side before it; the merge
  // really starts where the centre lines come within 2.6 m of each other.
  mergeStart(A, B) {
    let s = A.length;
    while (s > 0.5 && distToPolyline(A.pos(s - 0.5), B.pts) < 2.6) s -= 0.5;
    return s;
  }

  // Extent of the stretch of A, around arc length s, within 2.6 m of path B.
  zoneAround(A, B, s) {
    let s0 = s, s1 = s;
    while (s0 > 0 && distToPolyline(A.pos(s0 - 0.25), B.pts) < 2.6) s0 -= 0.25;
    while (s1 < A.length && distToPolyline(A.pos(s1 + 0.25), B.pts) < 2.6) s1 += 0.25;
    return [Math.max(0, s0), Math.min(A.length, s1)];
  }

  // Diverge: how far along L before it is clear of every sibling lane.
  computeSeparation() {
    for (const L of this.lanes) {
      L.sepLen = 0;
      for (const p of L.prev)
        for (const sib of this.lanes[p].next) {
          if (sib === L.id) continue;
          let s = 0;
          while (s < L.length && distToPolyline(L.pos(s), this.lanes[sib].pts) < 2.6) s += 0.5;
          L.sepLen = Math.max(L.sepLen, s);
        }
    }
  }

  // Side-by-side lanes running the same way (where a vehicle could change lane).
  // A.adj gets {lane, s0, s1, kerb}: on A's stretch [s0, s1] lane B lies one lane
  // width away; kerb tells whether B is on the kerb side (left in the canonical frame).
  computeAdjacency() {
    const w = this.laneW;
    for (const L of this.lanes) {
      L.adj = [];
      let lx = 1e9, ly = 1e9, hx = -1e9, hy = -1e9;
      for (const p of L.pts) { lx = Math.min(lx, p.x); ly = Math.min(ly, p.y); hx = Math.max(hx, p.x); hy = Math.max(hy, p.y); }
      L.bb = [lx - w - 1, ly - w - 1, hx + w + 1, hy + w + 1];
    }
    for (const A of this.lanes) {
      const ringOK = (L) => this.ringLC && L.kind === K.RING;
      if (A.internal && !ringOK(A)) continue;
      for (const B of this.lanes) {
        if (B === A || (B.internal && !ringOK(B)) || A.internal !== B.internal) continue;
        if (A.bb[2] < B.bb[0] || B.bb[2] < A.bb[0] || A.bb[3] < B.bb[1] || B.bb[3] < A.bb[1]) continue;
        let best = null, run = null;
        for (let s = 0.5; s <= A.length - 0.5; s += 0.5) {
          const p = A.pos(s), [sb, d] = B.project(p);
          const ok = Math.abs(d - w) < 0.35 && sb > 0.05 && sb < B.length - 0.05 && dot(A.dirAt(s), B.dirAt(sb)) > 0.98;
          if (ok) { if (!run) run = { s0: s, s1: s }; else run.s1 = s; }
          if (!ok || s + 0.5 > A.length - 0.5) {
            if (run && (!best || run.s1 - run.s0 > best.s1 - best.s0)) best = run;
            if (!ok) run = null;
          }
        }
        // (on a two-lane roundabout's ring the short pieces across an arm count too: a driver
        // going round a wreck may change lane there; ordinary changes keep to the long stretches)
        if (!best || best.s1 - best.s0 < (ringOK(A) ? 4 : 10)) continue;
        const sm = (best.s0 + best.s1) / 2, p = A.pos(sm), [sb] = B.project(p);
        const kerb = dot(sub(B.pos(sb), p), leftOf(A.dirAt(sm))) > 0;
        A.adj.push({ lane: B.id, s0: best.s0, s1: best.s1, kerb });
      }
    }
  }

  // Lanes from `from` to the outbound lane of arm `dest` (shortest by count), or null.
  // Work zone on the highway (interchanges): close the n inner lanes of one carriageway from
  // WORK_X on (n = 0 opens them again). Routes and lane-change needs are worked out afresh;
  // cars already inside the closed stretch drive on out of it.
  setClosure(n) {
    if (!this.interchange || (n | 0) === this.workLevel) return;
    this.workLevel = n | 0;
    const ids = [];
    for (let i = 0; i < this.workLevel; i++) ids.push(...(this.workLanes[i] || []));
    this.closed = ids.length ? new Set(ids) : null;
    this.paths = new Map(); this.needTab = null; this.needs = null;
  }
  isClosed(l) { return !!this.closed && this.closed.has(l); }

  pathTo(from, dest) {
    const key = from * 8 + dest;
    this.paths ??= new Map();
    if (this.paths.has(key)) return this.paths.get(key);
    const goals = this.outboundLanes ? this.outboundLanes[dest] : [this.outbound[dest]];
    const prev = new Map([[from, -1]]), q = [from];
    let found = false, goal = -1;
    while (q.length) {
      const x = q.shift();
      if (goals.includes(x) && (x === from || !this.isClosed(x))) { found = true; goal = x; break; }
      for (const y of this.lanes[x].next) if (!prev.has(y) && !this.isClosed(y)) { prev.set(y, x); q.push(y); }
    }
    let r = null;
    if (found) { r = []; for (let x = goal; x !== -1; x = prev.get(x)) r.unshift(x); }
    this.paths.set(key, r);
    return r;
  }

  // Merges: two internal lanes feeding the same lane.
  // Crossings: geometric intersections of internal lanes from different origins.
  buildConflicts() {
    this.computeAdjacency();
    this.paths = new Map();
    this.conflicts = [];
    for (const L of this.lanes) { L.conflicts = []; L.mergeS = 1e9; }
    this.computeSeparation();
    for (const L of this.lanes) {
      const pv = L.prev;
      for (let i = 0; i < pv.length; i++)
        for (let j = i + 1; j < pv.length; j++) {
          const A = this.lanes[pv[i]], B = this.lanes[pv[j]];
          if (!A.internal || !B.internal) continue;
          const sa = this.mergeStart(A, B), sb = this.mergeStart(B, A);
          A.mergeS = Math.min(A.mergeS, sa);
          B.mergeS = Math.min(B.mergeS, sb);
          this.addConflict(A.id, sa, B.id, sb, true, A.length - sa, B.length - sb);
        }
    }
    for (let i = 0; i < this.lanes.length; i++)
      for (let j = i + 1; j < this.lanes.length; j++) {
        const A = this.lanes[i], B = this.lanes[j];
        if (!A.internal || !B.internal) continue;
        if (A.kind === B.kind && A.kind !== K.EXIT && A.arm >= 0 && A.arm === B.arm) continue;   // same origin: they only diverge
        for (let p = 0; p + 1 < A.pts.length; p++)
          for (let q = 0; q + 1 < B.pts.length; q++) {
            const hit = segIntersect(A.pts[p], A.pts[p + 1], B.pts[q], B.pts[q + 1]);
            if (!hit) continue;
            const [t, u] = hit;
            const X = add(A.pts[p], mul(sub(A.pts[p + 1], A.pts[p]), t));
            if (this.nearSharedEnd(A, B, X)) continue;
            const sa = A.cum[p] + t * (A.cum[p + 1] - A.cum[p]);
            const sb = B.cum[q] + u * (B.cum[q + 1] - B.cum[q]);
            let dup = false;
            for (const c of this.conflicts) if (c.a === i && c.b === j && Math.abs(c.sa - sa) < 1.5) { dup = true; break; }
            if (dup) continue;
            const [a0, a1] = this.zoneAround(A, B, sa);
            const [b0, b1] = this.zoneAround(B, A, sb);
            this.addConflict(i, a0, j, b0, false, a1 - a0, b1 - b0);
          }
      }
  }
}

// Where a highway work zone starts (canonical x, m; about 100 m past the bridge).
export const WORK_X = 120;
// where each inner lane is actually shut: the taper of cones (30 m per closed lane, from the median
// edge at WORK_X across to the first open lane) has come about half across that lane there, so a
// car can still use the first stretch of the taper to slide over (m past WORK_X, lane 0 and lane 1)
export const WORK_SPLIT = [9, 37];

// Roundabout entries: critical headway tc and follow-up headway tf (s), the weighted means
// measured at US roundabouts in 2012 for the HCM's 6th edition (FHWA-SA-15-070): one entry
// lane against one circulating lane; and the kerb / centre lane of a two-lane entry against
// two circulating lanes.
const GAP_1x1 = { tc: 4.7, tf: 2.6 }, GAP_KERB = { tc: 4.9, tf: 2.5 }, GAP_CENTRE = { tc: 5.5, tf: 2.7 };

const TURBO_SPREAD = 1.4;   // how much further apart the exit and entry of a turbo's main-road arm stand
export const TYPES = ["signal", "signal2", "signal3", "stop", "roundabout", "roundabout2", "turbo", "diamond", "diamondStop", "diamondRbt", "clover", "cloverCD"];
export const isInterchange = (t) => t === "diamond" || t === "diamondStop" || t === "diamondRbt" || t === "clover" || t === "cloverCD";
export const isRingType = (t) => t === "roundabout" || t === "roundabout2" || t === "turbo";
export const isSignalType = (t) => t === "signal" || t === "signal2" || t === "signal3";
export const signalLanesOf = (t) => (t === "signal3" ? 3 : t === "signal2" ? 2 : 1);

export function buildNetwork(type, p) {
  const n = new Network();
  if (type === "roundabout") n.buildRoundabout(p.ringRadius);
  else if (type === "roundabout2") n.buildMultiRing(false, p.ringRadius);
  else if (type === "turbo") n.buildMultiRing(true, p.ringRadius);
  else if (type === "stop") n.buildSignal("stop", 1);
  else if (type === "diamond" || type === "diamondStop" || type === "diamondRbt") n.buildDiamond(type === "diamondStop" ? "stop" : type === "diamondRbt" ? "ring" : "signal");
  else if (type === "clover" || type === "cloverCD") n.buildClover(type === "cloverCD");
  else n.buildSignal(type, signalLanesOf(type));
  return n;
}
