// Interchange headless check: node tools/ic.mjs [minutes] [hw veh/h per direction] [cross veh/h per arm] [aggr%] [seed]
import { Pair, defaultParams, losLetter } from "../js/sim.js";
const a = process.argv.slice(2);
const minutes = +(a[0] ?? 30), hw = +(a[1] ?? 3600), cr = +(a[2] ?? 600);
const P = defaultParams();
P.demand = [cr, hw, cr, hw]; P.aggrPct = +(a[3] ?? 0); P.seed = +(a[4] ?? 1);
P.armShares = [[20, 20], [8, 8], [20, 20], [8, 8]];
const pair = new Pair("diamond", "diamond", P);
const s = pair.sims[0]; s.audit = true;
const t0 = Date.now();
for (let i = 1; i <= minutes * 600; i++) {
  pair.step(); for (const x of pair.sims) x.events.length = 0;
  if (i % 3000 === 0) {
    const hwv = s.veh.filter((V) => s.laneOf(V).kind === 7);
    const avgHw = hwv.reduce((x, V) => x + V.v, 0) / Math.max(1, hwv.length);
    console.log(`t=${(s.time / 60).toFixed(0)} flow ${s.flow().toFixed(0)} delay ${s.meanDelay().toFixed(1)} LOS ${losLetter(s.meanDelay(), false)} onroad ${s.veh.length} waiting ${s.waitingTotal()} hwSpeed ${(avgHw * 3.6).toFixed(0)}km/h lc ${s.laneChangesDone || 0} near ${s.nearMisses()} overlaps ${s.collisions} ev ${JSON.stringify(s.counts)} armDelay ${[0, 1, 2, 3].map((k) => s.armDelay(k).toFixed(0)).join("/")}`);
  }
}
for (const o of s.firstOverlaps) console.log("  ", o);
console.log("wall", ((Date.now() - t0) / 1000).toFixed(1), "s (two panels)");
