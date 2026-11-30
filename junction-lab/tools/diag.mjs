import { Pair, defaultParams, DT } from "../js/sim.js";
const P = defaultParams(); const q = 650; P.demand=[q,q,q,q]; P.aggrPct=25; P.phasing=0; P.control=0;
const pair = new Pair("signal","roundabout",P);
const s = pair.sims[0];
let lastServed = 0, stall = 0;
for (let i=0;i<36000;i++){ pair.step(); for (const x of pair.sims) x.events.length=0;
  if (i%600===0){ if (s.served===lastServed) stall++; else stall=0; lastServed=s.served;
    if (stall===2){ console.log("stalled at", (s.time/60).toFixed(1), "min, phase", s.sig.phase, "stage", s.sig.stage);
      for (const V of s.veh){ const L=s.laneOf(V); if (L.internal || (V.v<0.1 && s.distToStop(V)>=0 && s.distToStop(V)<8))
        console.log(` id ${V.id} aggr ${V.aggr} lane ${L.id} kind ${L.kind} mv ${L.movement} s ${V.s.toFixed(1)} v ${V.v.toFixed(2)} comm ${V.committed} hold ${V.holding} gapAhead ${V.gapAhead.toFixed(1)} lead ${V.leadIdx>=0?s.veh[V.leadIdx].id:-1} jump ${V.jump} route ${V.route.join(",")} dStop ${s.distToStop(V).toFixed(1)}`); }
      break; } } }
for (const V of s.veh) if (V.holding) { const ok = s.gapsOK(V, false, 1e9); console.log("holder", V.id, "lane", V.route[V.ri], "gapsOK", ok, JSON.stringify(s.lastBlockInfo), "blocked by", s.lastBlock, s.veh.find(w=>w.id===s.lastBlock) ? (()=>{const W=s.veh.find(w=>w.id===s.lastBlock); return `lane ${W.route[W.ri]} s ${W.s.toFixed(1)} comm ${W.committed} hold ${W.holding} v ${W.v.toFixed(1)} aggr ${W.aggr} row ${s.hasRightOfWay(W)}`})() : ""); }
