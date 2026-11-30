import { Pair, defaultParams } from "../js/sim.js";
const P = defaultParams(); const q=+process.argv[2]; P.demand=[q,q,q,q]; P.phasing=+process.argv[3]; P.control=+process.argv[4]; P.seed=+(process.argv[5]||2026); P.aggrPct=+(process.argv[6]||0);
const pair = new Pair("signal","roundabout",P); const s=pair.sims[0];
let out=[]; for (let i=1;i<=36000;i++){ pair.step(); for (const x of pair.sims) x.events.length=0; if(i%6000===0) out.push(s.flow().toFixed(0)); }
console.log("new", q, P.phasing, P.control, "seed", P.seed, "aggr", P.aggrPct, "flow/10min:", out.join(" "));
