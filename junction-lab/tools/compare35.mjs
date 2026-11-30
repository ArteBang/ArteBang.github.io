import { Pair, defaultParams } from "../js/sim.js";
const scen = [["팔당 450", [450, 450, 450, 450]], ["팔당 650", [650, 650, 650, 650]], ["팔당 900", [900, 900, 900, 900]], ["동서 1100 / 남북 300", [300, 1100, 300, 1100]]];
for (const [name, dem] of scen) {
  const out = {};
  for (const [a, b] of [["signal", "roundabout"], ["signal2", "roundabout2"], ["signal3", "turbo"]]) {
    const acc = { [a]: [0, 0], [b]: [0, 0] };
    for (const seed of [1, 2]) {
      const P = defaultParams(); P.demand = dem.slice(); P.aggrPct = 0; P.seed = seed;
      const pair = new Pair(a, b, P);
      for (let i = 0; i < 18000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
      for (const s of pair.sims) { acc[s.type][0] += s.meanDelay() / 2; acc[s.type][1] += s.flow() / 2; }
    }
    Object.assign(out, acc);
  }
  console.log(name, JSON.stringify(Object.fromEntries(Object.entries(out).map(([k, v]) => [k, `${v[0].toFixed(0)}s/${v[1].toFixed(0)}`]))));
}
