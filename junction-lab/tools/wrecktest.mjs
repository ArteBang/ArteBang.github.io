import { Pair, defaultParams } from "../js/sim.js";
import { LaneKind as K } from "../js/network.js";
globalThis.NO_WRECK_LC = process.argv[2] === "off";
let tot = 0, n = 0, maxQ = 0;
for (let seed = 1; seed <= 12; seed++) {
  const P = defaultParams(); P.crashPct = 30; P.crashes = true; P.seed = seed; P.demand = [600, 600, 600, 600];
  const pair = new Pair(process.argv[3] || "roundabout2", "roundabout", P), S = pair.sims[0];
  let W = null, t = 0;
  for (; t < 36000 && !W; t++) { pair.step(); for (const s of pair.sims) s.events.length = 0; W = S.veh.find((V) => V.crashed && S.laneOf(V).kind === K.RING); }
  if (!W) continue;
  let sum = 0, k = 0;
  for (let u = 0; u < 1200; u++) {   // 120 s
    pair.step(); for (const s of pair.sims) s.events.length = 0;
    if (u % 10) continue;
    const q = S.veh.filter((V) => !V.crashed && V.v < 0.5 && S.laneOf(V).kind === K.RING && S.wreckAheadRaw(V)).length;
    sum += q; k++; maxQ = Math.max(maxQ, q);
  }
  tot += sum / k; n++;
}
console.log(`${process.argv[2]} ${process.argv[3] || "roundabout2"}: wrecks ${n}, cars stopped behind a wreck on average ${(tot / n).toFixed(1)}, at most ${maxQ}`);
