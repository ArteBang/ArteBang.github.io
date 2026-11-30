import { Pair, defaultParams } from "../js/sim.js";
const scen = [

  ["큰길 동서 800 / 작은길 200", [200, 800, 200, 800]], ["큰길 동서 900 / 작은길 350", [350, 900, 350, 900]],
];
for (const [name, dem] of scen) {
  const row = [];
  for (const [a, b] of [["signal", "roundabout2"], ["turbo", "stop"]]) {
    const res = [];
    for (const seed of [1, 2, 3]) {
      const P = defaultParams(); P.demand = dem.slice(); P.aggrPct = 0; P.seed = seed;
      const pair = new Pair(a, b, P);
      for (let i = 0; i < 27000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
      res.push(pair.sims.map((s) => [s.meanDelay(), s.flow(), s.waitingTotal()]));
    }
    const avg = (k, j) => res.reduce((x, r) => x + r[k][j], 0) / res.length;
    row.push(`${a} ${avg(0, 0).toFixed(0)}s/${avg(0, 1).toFixed(0)}/${avg(0, 2).toFixed(0)}`);
    if (b !== a) row.push(`${b} ${avg(1, 0).toFixed(0)}s/${avg(1, 1).toFixed(0)}/${avg(1, 2).toFixed(0)}`);
  }
  console.log(name.padEnd(26), row.join(" | "));
}
