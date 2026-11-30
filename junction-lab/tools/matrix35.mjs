import { Pair, defaultParams } from "../js/sim.js";
let total = 0, stalls = 0;
const t0 = Date.now();
for (const type of ["signal2", "signal3", "signal"]) for (const aggr of [0, 25]) for (const ph of [-1, 0, 1]) for (const ct of [0, 2]) for (const q of type === "signal" ? [600] : [700, 1100]) {
  const P = defaultParams(); P.demand = [q, q, q, q]; P.phasing = ph; P.control = ct; P.aggrPct = aggr; P.seed = 5 + q + aggr + ph * 7 + ct;
  const pair = new Pair(type, "roundabout", P);
  const s = pair.sims[0]; s.audit = true;
  let flows = [];
  for (let i = 1; i <= 18000; i++) { pair.step(); for (const x of pair.sims) x.events.length = 0; if (i % 3000 === 0) flows.push(s.flow().toFixed(0)); }
  const stall = flows.slice(-2).every((f) => +f < 50);
  if (stall) stalls++;
  total += s.collisions;
  console.log(`${type} aggr ${aggr} ph ${ph} ct ${ct} q ${q}: flow ${s.flow().toFixed(0)} delay ${s.meanDelay().toFixed(0)} queued ${s.waitingTotal()} overlaps ${s.collisions}${stall ? " STALL" : ""} lc ${s.laneChangesDone || 0}`);
  for (const o of s.firstOverlaps) console.log("    ", o);
}
console.log("total overlaps", total, "stalls", stalls, ((Date.now() - t0) / 1000).toFixed(0), "s");
