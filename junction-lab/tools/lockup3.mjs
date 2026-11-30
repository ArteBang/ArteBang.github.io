import { Pair, defaultParams } from "../js/sim.js";
import { LaneKind as K } from "../js/network.js";
const type = process.argv[2] || "roundabout2";
let locks = 0, runs = 0;
for (const seed of [3, 7, 8, 9, 10, 11, 12, 13]) {
  const P = defaultParams(); P.demand = [825, 825, 825, 825]; P.crashPct = 30; P.crashes = true; P.aggrPct = 15; P.seed = seed;
  const pair = new Pair(type, "stop", P), S = pair.sims[0];
  let zero = 0, last = 0, lockedAt = -1;
  for (let m = 1; m <= 12; m++) {   // 60 min, 5-min windows
    for (let i = 0; i < 3000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
    const out = S.served - last; last = S.served;
    zero = out === 0 && !S.veh.some((V) => V.crashed) ? zero + 1 : 0;
    if (zero >= 2 && lockedAt < 0) lockedAt = m * 5;
  }
  runs++; if (lockedAt >= 0) locks++;
  console.log(`seed ${seed}: ${lockedAt >= 0 ? "locked by " + lockedAt + " min" : "no lock"} (served ${S.served}, crashes ${S.crashes})`);
}
console.log(`${type}: ${locks}/${runs} locked`);
