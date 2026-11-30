// node tools/jamtrace.mjs hw cr aggr seed mins — per-minute served/onroad + longest-stopped vehicles
import { Pair, defaultParams } from "../js/sim.js";
const [hw, cr, aggr, seed, mins = 20] = process.argv.slice(2).map(Number);
const P = defaultParams(); P.demand = [cr, hw, cr, hw]; P.aggrPct = aggr; P.seed = seed;
P.armShares = [[20, 20], [8, 8], [20, 20], [8, 8]];
const T = process.env.T || "diamond";
const pair = new Pair(T, T, P); const s = pair.sims[0];
const stop = new Map(); let last = 0;
for (let i = 1; i <= mins * 600; i++) {
  pair.step(); for (const x of pair.sims) x.events.length = 0;
  for (const V of s.veh) stop.set(V.id, V.v < 0.3 ? (stop.get(V.id) || 0) + 0.1 : 0);
  if (i % 600 === 0) {
    const st = s.veh.filter((V) => stop.get(V.id) > 20).sort((a, b) => stop.get(b.id) - stop.get(a.id));
    console.log((i / 600) + "min served+" + (s.served - last), "onroad", s.veh.length, "stuck>20s", st.length,
      st.slice(0, 4).map((V) => `${V.id}@L${V.route[V.ri]} s${V.s.toFixed(0)} ${stop.get(V.id).toFixed(0)}s lead${V.leadId ?? ""}`).join(" | "));
    last = s.served;
  }
}
