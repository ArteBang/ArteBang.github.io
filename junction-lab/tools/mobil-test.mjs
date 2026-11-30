// Synthetic check of the discretionary lane change (MOBIL): a straight two-lane
// road, mixed desired speeds. Expect overtakes, drift back to the kerb lane, no overlaps.
import { Simulation, defaultParams, ArrivalGen, DT } from "../js/sim.js";
import { Network, LaneKind as K } from "../js/network.js";
import { V2 } from "../js/geom.js";

const P = defaultParams();
P.demand = [+(process.argv[2] ?? 1200), 0, 0, 0]; P.aggrPct = +(process.argv[3] ?? 20); P.heavyPct = 15;
const net = new Network();
net.clear();
const w = net.laneW;
const kerb = net.addLane(K.INBOUND, [V2(-w / 2, 600), V2(-w / 2, -600)], 0, false, 0);   // heading north; kerb (left) is x < 0
const fast = net.addLane(K.INBOUND, [V2(w / 2, 600), V2(w / 2, -600)], 0, false, 0);
net.inbound = [kerb, kerb, kerb, kerb]; net.outbound = [kerb, kerb, kerb, kerb];
for (let o = 0; o < 4; o++) for (let d = 0; d < 4; d++) net.route[o][d] = [kerb];
net.buildConflicts();
net.pathTo = (from) => [from];
console.log("adjacency", JSON.stringify(net.lanes.map((L) => L.adj)));

const sim = new Simulation("signal", P);
sim.net = net; sim.reset(); sim.audit = true;
const gen = new ArrivalGen(); gen.reset(P.seed, P);
const out = [];
let changes = 0, toFast = 0, toKerb = 0, onFast = 0, samples = 0;
const orig = sim.changeLane.bind(sim);
sim.changeLane = (V, route, ri, s, dur) => { changes++; if (route[0] === fast) toFast++; else toKerb++; orig(V, route, ri, s, dur); };
for (let i = 0; i < 36000; i++) {
  out.length = 0; gen.generate(sim.time + DT, P, out);
  for (const a of out) sim.addArrival(a);
  sim.step(DT); sim.events.length = 0;
  if (i % 50 === 0) { for (const V of sim.veh) { samples++; if (V.route[V.ri] === fast) onFast++; } }
}
console.log(`served ${sim.served}, lane changes ${changes} (to fast ${toFast}, to kerb ${toKerb}), share on fast lane ${(100 * onFast / samples).toFixed(0)}%, overlaps ${sim.collisions}, near misses/15min ${sim.nearMisses()}`);
for (const o of sim.firstOverlaps) console.log(" ", o);
