import { Pair, defaultParams } from "../js/sim.js";
import { LaneKind as K } from "../js/network.js";
for (const [dem, pct, aggr, seed] of [[825, 30, 30, 1], [825, 30, 30, 2], [825, 30, 15, 3], [825, 30, 15, 4], [825, 30, 15, 5], [900, 0, 5, 6]]) {
  const P = defaultParams(); P.demand = [dem, dem, dem, dem]; P.crashPct = pct; P.crashes = true; P.aggrPct = aggr; P.seed = seed;
  const pair = new Pair("roundabout2", "stop", P), S = pair.sims[0];
  const row = []; let served0 = 0;
  for (let m = 1; m <= 8; m++) {
    for (let i = 0; i < 3000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
    const ring = S.veh.filter((V) => S.laneOf(V).kind === K.RING), stopped = ring.filter((V) => V.v < 0.3).length, wr = S.veh.filter((V) => V.crashed).length;
    if (m % 2) continue;
    row.push(`${m * 5}분: 처리 ${((S.served - served0) * 12).toFixed(0)}/h 링 ${ring.length}(정지 ${stopped}) 사고 ${S.crashes} 남은사고차 ${wr}`);
    served0 = S.served;
  }
  console.log(`수요 ${dem} 확률 ${pct}% 난폭 ${aggr}% seed ${seed}\n  ` + row.join("\n  "));
}
