import { buildNetwork, LaneKind as K } from "../js/network.js";
import { distToPolyline } from "../js/geom.js";
for (const t of ["stop", "roundabout2", "turbo"]) {
  const n = buildNetwork(t, { ringRadius: 18 });
  const kinds = {};
  for (const L of n.lanes) kinds[L.kind] = (kinds[L.kind] || 0) + 1;
  console.log(t, "lanes", n.lanes.length, JSON.stringify(kinds), "conflicts", n.conflicts.length, "merges", n.conflicts.filter(c => c.merge).length);
  // same-arm same-kind internal pairs (their crossings are ignored): how close do they come?
  for (const A of n.lanes) for (const B of n.lanes) {
    if (A.id >= B.id || !A.internal || A.kind !== B.kind || A.arm < 0 || A.arm !== B.arm) continue;
    let mind = 1e9, at = 0;
    for (let s = 0; s <= A.length; s += 0.25) {
      const p = A.pos(s);
      // skip near shared start/end
      if (Math.hypot(p.x - B.pts[0].x, p.y - B.pts[0].y) < 6 || Math.hypot(p.x - B.pts.at(-1).x, p.y - B.pts.at(-1).y) < 6) continue;
      const d = distToPolyline(p, B.pts); if (d < mind) { mind = d; at = s; }
    }
    if (mind < 3.0) console.log(`  close pair kind ${A.kind} arm ${A.arm}: lanes ${A.id}/${B.id} min dist ${mind.toFixed(2)} at s=${at.toFixed(1)} of ${A.length.toFixed(1)}`);
  }
  if (n.routeAlt) for (let o = 0; o < 4; o++) console.log("  o", o, n.routeAlt[o].map((r, d) => d === o ? "-" : r.length).join(" "));
  const adj = n.lanes.filter(L => L.adj.length).map(L => `${L.id}:${L.adj.map(a => a.lane + (a.kerb ? "k" : "c")).join(",")}`);
  console.log("  adj", adj.join(" "));
}
