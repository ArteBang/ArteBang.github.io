import { Pair, defaultParams } from "../js/sim.js";
import { LaneKind as K } from "../js/network.js";
for (const [type, dem, pct] of [["roundabout2", 825, 0], ["roundabout2", 825, 30], ["roundabout2", 600, 30], ["roundabout", 825, 0]]) {
  const P = defaultParams(); P.demand = [dem, dem, dem, dem]; P.crashPct = pct; P.crashes = pct > 0; P.seed = 1;
  const pair = new Pair(type, "stop", P), S = pair.sims[0];
  const row = [];
  let served0 = 0;
  for (let m = 1; m <= 6; m++) {
    for (let i = 0; i < 3000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
    const ring = S.veh.filter((V) => S.laneOf(V).kind === K.RING), stopped = ring.filter((V) => V.v < 0.3).length;
    row.push(`${m * 5}분: 처리 ${((S.served - served0) * 12).toFixed(0)}/h 링 ${ring.length}대(정지 ${stopped}) 사고 ${S.crashes}`);
    served0 = S.served;
  }
  console.log(`${type} 수요 ${dem} 사고확률 ${pct}%\n  ` + row.join("\n  "));
}
