import { Pair, defaultParams } from "../js/sim.js";
const [t, q, aggr, seed] = [process.argv[2], +process.argv[3], +process.argv[4], +process.argv[5]];
const P = defaultParams(); P.demand = [q, q, q, q]; P.aggrPct = aggr; P.seed = seed;
const pair = new Pair(t, "roundabout", P); const s = pair.sims[0];
let last = 0, stall = 0;
for (let i = 0; i < 36000; i++) {
  pair.step(); for (const x of pair.sims) x.events.length = 0;
  if (i % 600 === 0) { if (s.served === last) stall++; else stall = 0; last = s.served;
    if (stall === 2) {
      console.log("stalled at", (s.time / 60).toFixed(1));
      for (const V of s.veh) { const L = s.laneOf(V); if (V.v > 0.1) continue; if (!(L.internal || (s.distToStop(V) >= 0 && s.distToStop(V) < 6))) continue;
        let blk = ""; if (!V.committed || V.holding) { const ok = s.gapsOK(V, false, 1e9); blk = ok ? "gapsOK" : "blocked"; }
        console.log(` id ${V.id}${V.aggr ? "*" : ""} lane ${L.id} k${L.kind} mv${L.movement ?? ""} s ${V.s.toFixed(1)} comm ${V.committed} hold ${V.holding} gapAhead ${V.gapAhead.toFixed(1)} lead ${V.leadIdx >= 0 ? s.veh[V.leadIdx].id : -1} ctl ${s.controlled[s.approachLane(V)] === s.veh.indexOf(V)} stopped ${V.stoppedAtLine} ${blk} occ ${s.occupiedAhead(V).toFixed(1)} by ${s.occBy} ya ${s.net.roundabout && V.committed && s.laneOf(V).internal ? s.yieldAhead(V).toFixed(1) : "-"} pos ${JSON.stringify(s.posAlong(V,0),(k,v)=>typeof v==="number"?+v.toFixed(1):v)} aggr ${V.aggr}`); }
      break; } }
}
