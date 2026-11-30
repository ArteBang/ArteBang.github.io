import { Pair, defaultParams } from "../js/sim.js";
for (const [a, b] of [["signal", "roundabout"], ["stop", "turbo"]])
  for (const aggr of [5, 15, 30]) for (const dem of [450, 700]) {
    let c = [0, 0], nm = [0, 0];
    for (const seed of [1, 2]) {
      const P = defaultParams(); P.demand = [dem, dem, dem, dem]; P.aggrPct = aggr; P.crashes = true; P.seed = seed;
      const pair = new Pair(a, b, P);
      for (let i = 0; i < 18000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
      pair.sims.forEach((s, k) => { c[k] += s.crashes; nm[k] += s.nearT.length; });
    }
    console.log(`${a}/${b} 난폭 ${aggr}% 수요 ${dem}: 충돌 ${c[0]}/${c[1]} 아차 ${nm[0]}/${nm[1]} (30분×2회)`);
  }
