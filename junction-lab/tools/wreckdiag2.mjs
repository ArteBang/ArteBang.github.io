import { Pair, defaultParams } from "../js/sim.js";
import { LaneKind as K } from "../js/network.js";
const KN = Object.fromEntries(Object.entries(K).map(([k, v]) => [v, k]));
for (const seed of [1, 2, 3]) {
  const P = defaultParams(); P.crashPct = 30; P.crashes = true; P.seed = seed; P.demand = [600, 600, 600, 600];
  const pair = new Pair("roundabout2", "roundabout", P), S = pair.sims[0];
  let W = null;
  for (let t = 0; t < 36000 && !W; t++) { pair.step(); for (const s of pair.sims) s.events.length = 0; W = S.veh.find((V) => V.crashed && S.laneOf(V).kind === K.RING); }
  if (!W) continue;
  for (let u = 0; u < 600; u++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
  const wr = S.veh.filter((V) => V.crashed).map((V) => `${S.laneOf(V).id}(${KN[S.laneOf(V).kind]} s${V.s.toFixed(0)})`);
  console.log(`seed ${seed}: wrecks ${wr.join(" ")}`);
  const tally = {};
  for (let i = 0; i < S.veh.length; i++) {
    const V = S.veh[i]; if (V.crashed || V.v > 0.5 || !S.wreckAheadRaw(V)) continue;
    const L = S.laneOf(V); let why;
    if (!L.adj.length) why = `${KN[L.kind]} no-adj`;
    else {
      const parts = [];
      for (const adj of L.adj) {
        if (V.s < adj.s0 + 2 || V.s > Math.min(adj.s1, L.length) - 1) { parts.push("window"); continue; }
        const path = S.net.pathTo(adj.lane, V.dest); if (!path) { parts.push("nopath"); continue; }
        const before = S.lane(adj.lane).prev.find((x) => S.lane(x).kind === S.lane(adj.lane).kind);
        const route = before === undefined ? path : [before, ...path], ri = before === undefined ? 0 : 1;
        const [sm] = S.lane(adj.lane).project(S.posAlong(V, 0));
        const r = S.mobilSafe(i, route, ri, sm);
        parts.push(r ? `ok gain ${(r.aNew - V.accCF).toFixed(1)}` : "unsafe");
      }
      why = `${KN[L.kind]} ${parts.join(",")}`;
    }
    tally[why] = (tally[why] || 0) + 1;
  }
  console.log(tally);
}
