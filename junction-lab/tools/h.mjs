import { Pair, defaultParams, losLetter, DT } from "../js/sim.js";
const P = defaultParams(); const q=+process.argv[2]; P.demand=[q,q,q,q]; P.seed=+process.argv[3]||2026; P.aggrPct=+(process.argv[4]??0);
const pair = new Pair("signal","roundabout",P);
for (let i=0;i<36000;i++) { pair.step(); for (const s of pair.sims) s.events.length=0; }
console.log(pair.sims.map(s=>`${s.type} flow ${s.flow().toFixed(0)} delay ${s.meanDelay().toFixed(1)} near ${s.nearMisses()}`).join(" | "));
