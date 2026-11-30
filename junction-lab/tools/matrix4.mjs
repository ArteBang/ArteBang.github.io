// Diamond matrix: node tools/matrix4.mjs hw cr aggr seed [minutes]
import { Pair, defaultParams } from "../js/sim.js";
const [hw, cr, aggr, seed, mins = 20] = process.argv.slice(2).map(Number);
const P = defaultParams(); P.demand = [cr, hw, cr, hw]; P.aggrPct = aggr; P.seed = seed;
P.armShares = [[20, 20], [8, 8], [20, 20], [8, 8]];
const T = process.env.T || "diamond";
const pair = new Pair(T, T, P); const s = pair.sims[0]; s.audit = true;
let lastServed = 0, stall = 0;
for (let i = 1; i <= mins * 600; i++) {
  pair.step(); for (const x of pair.sims) x.events.length = 0;
  if (i % 1200 === 0) { if (s.served === lastServed) stall++; lastServed = s.served; }
}
console.log(JSON.stringify({ hw, cr, aggr, seed, flow: Math.round(s.flow()), delay: +s.meanDelay().toFixed(1),
  arm: [0, 1, 2, 3].map((k) => Math.round(s.armDelay(k))), waiting: s.waitingTotal(), onroad: s.veh.length,
  overlaps: s.collisions, first: s.firstOverlaps.slice(0, 2), missed: s.counts.missedExit || 0, near: s.nearMisses(), stall }));
