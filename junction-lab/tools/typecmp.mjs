const W = +process.argv[2]; globalThis.SPIRAL_WIDEN = W;
const { Pair, defaultParams } = await import("../js/sim.js");
const scen = [["450 사방", [450, 450, 450, 450]], ["650 사방", [650, 650, 650, 650]], ["동서 900/남북 350", [350, 900, 350, 900]], ["동서 1100/남북 450", [450, 1100, 450, 1100]]];
for (const [name, dem] of scen) {
  const res = [];
  for (const seed of [1, 2, 3]) {
    const P = defaultParams(); P.demand = dem.slice(); P.seed = seed;
    const pair = new Pair(process.argv[3] || "turbo", "roundabout", P);
    for (let i = 0; i < 27000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
    const s = pair.sims[0]; res.push([s.meanDelay(), s.flow(), s.nearT.length, s.waitingTotal()]);
  }
  const avg = (j) => res.reduce((x, r) => x + r[j], 0) / res.length;
  console.log(`W=${W} ${name.padEnd(16)} 지연 ${avg(0).toFixed(1)}s  처리 ${avg(1).toFixed(0)}  아차 ${avg(2).toFixed(1)}  대기 ${avg(3).toFixed(0)}`);
}
