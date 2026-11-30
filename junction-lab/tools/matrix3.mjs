import { Pair, defaultParams, losLetter } from "../js/sim.js";
const types = process.argv[2] ? process.argv[2].split(",") : ["stop", "roundabout2", "turbo"];
const minutes = +(process.argv[3] ?? 30);
for (const t of types) for (const aggr of [0, 5, 25]) for (const q of [300, 450, 600]) {
  const P = defaultParams(); P.demand = [q, q, q, q]; P.aggrPct = aggr; P.seed = 11 + q + aggr + 1000;
  const pair = new Pair(t, "roundabout", P);
  const s = pair.sims[0]; s.audit = true;
  const t0 = Date.now(); let flows = [];
  for (let i = 1; i <= minutes * 600; i++) { pair.step(); for (const x of pair.sims) x.events.length = 0; if (i % 6000 === 0) flows.push(s.flow().toFixed(0)); }
  console.log(`${t.padEnd(11)} aggr ${String(aggr).padStart(2)} q ${q}: flow ${s.flow().toFixed(0)} delay ${s.meanDelay().toFixed(1)} LOS ${losLetter(s.meanDelay(), true)} queued ${s.waitingTotal()} near ${s.nearMisses()} ev ${JSON.stringify(s.counts)} lc ${s.laneChangesDone||0} overlaps ${s.collisions} [${flows.join(" ")}] ${((Date.now()-t0)/1000).toFixed(1)}s`);
  for (const o of s.firstOverlaps) console.log("    ", o);
}
