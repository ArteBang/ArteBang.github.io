import { Pair, defaultParams } from "../js/sim.js";
for (const pct of [0, 5, 10, 30]) {
  let c = [0, 0], nm = [0, 0];
  for (const seed of [1, 2]) {
    const P = defaultParams(); P.demand = [450, 450, 450, 450]; P.crashPct = pct; P.crashes = pct > 0; P.seed = seed;
    const pair = new Pair("signal", "roundabout", P);
    for (let i = 0; i < 18000; i++) { pair.step(); for (const s of pair.sims) s.events.length = 0; }
    pair.sims.forEach((s, k) => { c[k] += s.crashes; nm[k] += s.nearT.length; });
  }
  console.log(`사고 확률 ${pct}%: 신호 사고 ${c[0]} / 아차 ${nm[0]}   회전 사고 ${c[1]} / 아차 ${nm[1]}  (1시간)`);
}
// the button: with the chance at 0
const P = defaultParams(); P.seed = 3; const pair = new Pair("signal", "roundabout", P);
for (const s of pair.sims) s.forceCrash = true;
let t = 0; for (; t < 18000 && pair.sims.some((s) => !s.crashes); t++) pair.step();
console.log("버튼: 사고까지", (t / 600).toFixed(1), "분", pair.sims.map((s) => s.crashes), "대기", pair.sims.map((s) => !!s.forceCrash));
