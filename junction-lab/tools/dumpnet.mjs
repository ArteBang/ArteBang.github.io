import { buildNetwork } from "../js/network.js";
import { writeFileSync } from "fs";
const t = process.argv[2];
const n = buildNetwork(t, { ringRadius: 18 });
writeFileSync(`/tmp/net_${t}.json`, JSON.stringify({ lanes: n.lanes.map(L => ({ id: L.id, kind: L.kind, pts: L.pts })), conflicts: n.conflicts.map(c => { const A = n.lanes[c.a], B = n.lanes[c.b]; return { a: c.a, b: c.b, merge: c.merge, pa: A.pos(c.sa), pb: B.pos(c.sb) }; }) }));
