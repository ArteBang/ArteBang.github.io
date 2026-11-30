import { Pair, defaultParams } from "../js/sim.js";
let total = 0;
for (const aggr of [0, 5, 25]) for (const ph of [0, 1, 2]) for (const ct of [0, 1, 2]) for (const q of [350, 600]) {
  const P = defaultParams(); P.demand = [q, q, q, q]; P.phasing = ph; P.control = ct; P.aggrPct = aggr; P.seed = 7 + ph * 3 + ct;
  const pair = new Pair("signal", "roundabout", P);
  for (const s of pair.sims) s.audit = true;
  for (let i = 0; i < 18000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
  const [a, b] = pair.sims;
  if (a.collisions + b.collisions) { console.log(`aggr ${aggr} ph ${ph} ct ${ct} q ${q}: overlaps ${a.collisions}/${b.collisions}`, a.firstOverlaps[0] || b.firstOverlaps[0]); total += a.collisions + b.collisions; }
}
console.log("total overlaps", total);
