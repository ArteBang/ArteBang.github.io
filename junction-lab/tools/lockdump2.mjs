import { Pair, defaultParams } from "../js/sim.js";
import { LaneKind as K } from "../js/network.js";
const KN = Object.fromEntries(Object.entries(K).map(([k, v]) => [v, k]));
const P = defaultParams(); P.demand = [825, 825, 825, 825]; P.crashPct = 30; P.crashes = true; P.aggrPct = 15;
for (let seed = 11; seed < 60; seed++) {
  P.seed = seed;
  const pair = new Pair(process.argv[2] || "roundabout2", "stop", P), S = pair.sims[0];
  let locked = false;
  for (let i = 0; i < 36000 && !locked; i++) {
    pair.step(); for (const s of pair.sims) s.events.length = 0;
    if (i % 600 === 0) { const ring = S.veh.filter((V) => S.laneOf(V).kind === K.RING); locked = ring.length > 10 && ring.every((V) => V.v < 0.3) && !S.veh.some((V) => V.crashed); }
  }
  if (!locked) continue;
  for (let i = 0; i < 300; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
  console.log("seed", seed, "locked at", (S.time / 60).toFixed(1), "min");
  const byId = new Map(S.veh.map((V) => [V.id, V]));
  for (const [i, V] of S.veh.entries()) {
    const L = S.laneOf(V);
    if (!(L.kind === K.RING || L.kind === K.ENTRY || L.kind === K.EXIT) || V.v > 0.3) continue;
    const ld = V.leadIdx >= 0 ? S.veh[V.leadIdx] : null;
    S.blockBy = null; const ya = S.yieldAhead(V); const yb = S.blockBy; const kc = S.keepClear(V); S.occBy = null; const occ = S.occupiedAhead(V); const ob = S.occBy;
    let ent = "";
    if (!V.committed) { S.blockBy = null; const ok = S.gapsOK(V, false, 1e9); ent = ok ? "entryOK" : "entryBlocked by " + JSON.stringify(S.blockBy); }
    console.log(`${V.id} ${KN[L.kind]} L${L.id} s${V.s.toFixed(1)}/${L.length.toFixed(1)} next ${V.route.slice(V.ri + 1, V.ri + 3).join(">")} comm ${V.committed ? 1 : 0} lead ${ld ? ld.id + " gap " + V.gapAhead.toFixed(1) : "-"} yieldAt ${ya > 1e8 ? "-" : ya.toFixed(1) + " by " + JSON.stringify(yb)} kc ${kc > 1e8 ? "-" : kc.toFixed(1)} occ ${occ > 1e8 ? "-" : occ.toFixed(1) + " by " + ob} ex ${S.exitBlocked(i)} ${ent}`);
  }
  break;
}
