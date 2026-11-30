import { Pair, defaultParams } from "../js/sim.js";
import { LaneKind as K } from "../js/network.js";
const P = defaultParams(); P.crashPct = 30; P.crashes = true; P.demand = [450, 450, 450, 450];
let shown = 0;
for (let seed = 1; seed < 60; seed++) {
  P.seed = seed;
  const pair = new Pair("roundabout2", "roundabout", P), S = pair.sims[0];
  let found = null;
  for (let t = 0; t < 36000 && !found; t++) {
    pair.step(); for (const s of pair.sims) s.events.length = 0;
    const w = S.veh.find((V) => V.crashed && S.laneOf(V).kind === K.RING && Math.hypot(S.laneOf(V).pts[0].x, S.laneOf(V).pts[0].y) > 18);
    if (w && S.time - w.crashT > 20) found = w;
  }
  if (!found) continue;
  const W = found, LW = S.laneOf(W);
  console.log(`seed ${seed} t=${S.time.toFixed(0)} wreck on lane ${LW.id} (ring, r=${Math.hypot(LW.pts[0].x, LW.pts[0].y).toFixed(1)}) s=${W.s.toFixed(1)} len ${LW.length.toFixed(1)}`);
  // the cars stuck behind it: same lane or the lane before
  for (let i = 0; i < S.veh.length; i++) {
    const V = S.veh[i]; if (V.crashed) continue;
    const L = S.laneOf(V);
    if (!(L.id === LW.id && V.s < W.s) && !LW.prev.includes(L.id)) continue;
    const why = [];
    if (V.jump) why.push("jump");
    if (!L.adj.length) why.push("no adj on lane " + L.id + " kind " + L.kind);
    if (S.time - V.lastLC < 4) why.push("recent LC");
    for (const adj of L.adj) {
      if (V.s < adj.s0 + V.len + 1 || V.s > Math.min(adj.s1, L.length) - 6) { why.push(`out of adj range s=${V.s.toFixed(1)} [${adj.s0.toFixed(1)},${adj.s1.toFixed(1)}] L=${L.length.toFixed(1)}`); continue; }
      const path = S.net.pathTo(adj.lane, V.dest);
      if (!path) { why.push(`no path from ${adj.lane} to dest ${V.dest}`); continue; }
      const before = S.lane(adj.lane).prev.find((x) => S.lane(x).kind === S.lane(adj.lane).kind);
      const route = before === undefined ? path : [before, ...path], ri = before === undefined ? 0 : 1;
      const [sm] = S.lane(adj.lane).project(S.posAlong(V, 0));
      const r = S.mobilSafe(i, route, ri, sm);
      if (!r) {
        const [lead, gap, lv] = S.findLeaderFrom(route, ri, sm, i, 150);
        const body = S.bodyInTheWay(V, route[ri], sm);
        const F = S.followerAt(route, ri, sm, V.len, i);
        let fa = null; if (F) { const Wf = S.veh[F.j]; fa = [F.gap.toFixed(1), Wf.v.toFixed(1), S.laneOf(Wf).id, Wf.crashed]; }
        why.push(`unsafe: lead ${lead ? gap.toFixed(1) + " v" + lv.toFixed(1) : "-"} body ${body} F ${JSON.stringify(fa)} target ${route[ri]} sm ${sm.toFixed(1)}`); continue; }
      why.push(`gain ${(r.aNew - V.accCF).toFixed(2)} (aNew ${r.aNew.toFixed(2)} accCF ${V.accCF.toFixed(2)})`);
    }
    console.log(`  veh ${V.id} lane ${L.id} s=${V.s.toFixed(1)} v=${V.v.toFixed(1)} dest ${V.dest} routeOK ${S.routeOK(V)}: ${why.join(" | ")}`);
  }
  if (++shown >= 3) break;
}
