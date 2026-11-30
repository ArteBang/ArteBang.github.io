import { Pair, defaultParams } from "../js/sim.js";
for (const [a, b] of [["signal", "roundabout"], ["stop", "roundabout2"], ["signal2", "turbo"]])
  for (const dem of [450, 650]) {
    const P = defaultParams(); P.demand = [dem, dem, dem, dem]; P.seed = 1;
    const pair = new Pair(a, b, P);
    const cnt = [[0, 0, 0], [0, 0, 0]];
    for (let i = 0; i < 18000; i++) {
      pair.step(); for (const s of pair.sims) s.events.length = 0;
      if (i > 6000 && i % 50 === 0) pair.sims.forEach((s, k) => {
        let f = 0; for (const r of s.recent) f += r[1]; f = s.recent.length ? f / s.recent.length : 0;
        const st = s.stuckDelay(); cnt[k][0]++; if (st > f) { cnt[k][1]++; cnt[k][2] = Math.max(cnt[k][2], st - f); }
      });
    }
    pair.sims.forEach((s, k) => console.log(`${[a, b][k].padEnd(12)} ${dem}: stuck>finished ${cnt[k][1]}/${cnt[k][0]} samples, max excess ${cnt[k][2].toFixed(1)} s, final ${s.meanDelay().toFixed(1)}`));
  }
