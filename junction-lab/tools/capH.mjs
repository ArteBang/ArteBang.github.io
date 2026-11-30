// Roundabout entry capacity: arm 0 kept saturated, against the circulating flow passing in front
// of its entry; compare with the HCM 6th edition one-lane curve 1380*exp(-0.00102*vc).
// usage: [T=roundabout] [Q=200,500,800] [IND=100] node tools/capH.mjs
import { Pair, defaultParams } from "../js/sim.js";
const T = process.env.T || "roundabout";
const out=[];
for (const qc of (process.env.Q||"200,500,800,1100").split(",").map(Number)) {
  const P = defaultParams(); P.demand=[+(process.env.D0||2400), qc, 0, qc]; P.seed=4; P.aggrPct=+(process.env.AG||0); if (process.env.GA) P.gapAccept=+process.env.GA; if (process.env.RT) P.reactTime=+process.env.RT;
  if (process.env.IND) P.indicatorPct=+process.env.IND;
  const pair = new Pair(T, T, P); const s = pair.sims[0]; const net = s.net;
  const aps = net.lanes.filter(L=>L.stopLine && L.arm===0).map(L=>L.id);
  const res = aps.map(ap => { const E = net.lanes[ap].next[0];
    const cs = net.lanes[E].conflicts.map(ci=>net.conflicts[ci]).filter(q=>{const X=q.a===E?q.b:q.a; return net.lanes[X].kind===5;});
    return { ap, E, pts: cs.map(q=>({X:q.a===E?q.b:q.a, sx:q.a===E?q.sb:q.sa})), n:0, seen:new Set() }; });
  // circulating: cars crossing the yield-line projection of the kerb entry's first ring conflict
  const R0 = res[0]; const prevD = new Map(); let pass=0, t=0;
  for (let i=1;i<=25*600;i++){ pair.step(); for (const x of pair.sims) x.events.length=0; if (i<3000) continue; t+=0.1;
    for (const W of s.veh) {
      for (const r of res) if (W.route[W.ri]===r.E && !r.seen.has(W.id)) { r.seen.add(W.id); r.n++; }
      if (res.some(r=>W.route.includes(r.E))) continue;
      let dmin=1e9; for (const p of R0.pts) dmin=Math.min(dmin, s.distToPoint(W,p.X,p.sx));
      const pv=prevD.get(W.id); if (pv!==undefined && pv>0 && dmin<=0) pass++; prevD.set(W.id, dmin>1e8?undefined:dmin); } }
  const vc = pass/t*3600;
  out.push(`vc ${vc.toFixed(0)}: ` + res.map(r=>(r.n/t*3600).toFixed(0)).join("+"));
}
console.log(T, process.env.AG||0, "|", out.join(" | "));
