import { Pair, defaultParams } from "../js/sim.js";
import { LaneKind as K } from "../js/network.js";
const KN = Object.fromEntries(Object.entries(K).map(([k, v]) => [v, k]));
const P = defaultParams(); P.demand = [825, 825, 825, 825]; P.crashPct = 30; P.crashes = true; P.aggrPct = 15; P.seed = 3;
const pair = new Pair("roundabout2", "stop", P), S = pair.sims[0];
for (let i = 0; i < 15000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
const idx = new Map(S.veh.map((V, i) => [V, i]));
for (const [i, V] of S.veh.entries()) {
  const L = S.laneOf(V);
  if (!(L.kind === K.RING || L.kind === K.ENTRY || L.kind === K.EXIT) || V.v > 0.3) continue;
  const ld = V.leadIdx >= 0 ? S.veh[V.leadIdx] : null;
  const stop = S.stopDistance ? "" : "";
  console.log(`veh ${V.id} ${KN[L.kind]} lane ${L.id} s=${V.s.toFixed(1)}/${L.length.toFixed(1)} dest ${V.dest} next ${V.route.slice(V.ri, V.ri + 3).join(">")} lead ${ld ? ld.id + "@" + S.laneOf(ld).id + " gap " + V.gapAhead.toFixed(1) : "-"} accCF ${V.accCF?.toFixed(2)} acc ${V.acc.toFixed(2)} aggr ${V.aggr ? 1 : 0} crashedNear ${V.surpriseUntil > S.time - 5}`);
}
