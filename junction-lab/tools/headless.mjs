// Headless batch run (same model as the page, no drawing): prints a report and
// audits vehicle overlaps once per simulated second, like `junction_lab --headless`.
// Usage: node tools/headless.mjs [minutes] [veh/h per arm] [aggressive %] [crashes 0|1] [phasing] [control] [typeA] [typeB]

import { Pair, defaultParams, losLetter, DT } from "../js/sim.js";

const arg = process.argv.slice(2);
const P = defaultParams();
const minutes = +(arg[0] ?? 60), q = +(arg[1] ?? 600);
if (arg[2] !== undefined) P.aggrPct = +arg[2];
if (arg[3] !== undefined) P.crashes = arg[3] === "1";
if (arg[4] !== undefined) P.phasing = +arg[4];
if (arg[5] !== undefined) P.control = +arg[5];
const typeA = arg[6] ?? "signal", typeB = arg[7] ?? "roundabout";
P.demand = [q, q, q, q];

const pair = new Pair(typeA, typeB, P);
for (const s of pair.sims) s.audit = !P.crashes;
const [a, b] = pair.sims;
const t0 = Date.now();
const steps = Math.round(minutes * 60 / DT), every = Math.round(600 / DT);
console.log(`headless: ${minutes} min, ${q} veh/h per arm, aggressive ${P.aggrPct}%, crashes ${P.crashes}, ${typeA} vs ${typeB}, phasing ${P.phasing}, control ${P.control}`);
for (let i = 1; i <= steps; i++) {
  pair.step();
  for (const s of pair.sims) s.events.length = 0;
  if (i % every === 0 || i === steps) {
    const row = (s) => `${s.type.padEnd(10)} flow ${s.flow().toFixed(0).padStart(5)} delay ${s.meanDelay().toFixed(1).padStart(6)} LOS ${losLetter(s.meanDelay(), s.type !== "signal")} queued ${String(s.waitingTotal()).padStart(4)} near ${String(s.nearMisses()).padStart(3)}`;
    console.log(`t=${(a.time / 60).toFixed(0).padStart(3)} min | ${row(a)} | ${row(b)} | overlaps ${a.collisions}/${b.collisions} crashes ${a.crashes}/${b.crashes}`);
  }
}
for (const s of pair.sims) {
  console.log(`${s.type} events:`, JSON.stringify(s.counts));
  for (const o of s.firstOverlaps) console.log("   overlap:", o);
}
console.log(`wall time ${((Date.now() - t0) / 1000).toFixed(1)} s`);
