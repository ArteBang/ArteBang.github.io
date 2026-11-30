// Signal phasing diagrams for the explanation section (drawn for the chosen drive side).
// Each tile is a small four-arm junction seen from above, north up. Arrows are drawn for
// right-hand traffic and the whole tile is mirrored for left-hand traffic (labels are not).

const G = "#3ecf6e", P = "#ffa300";   // protected (solid green), permissive (dashed orange)

// Moves of the approach from the north, right-hand traffic: in on x = 42 heading south.
const MOVES = {
  thr: { d: "M42 4 L42 88", head: [42, 96, 0, 1] },
  near: { d: "M42 4 L42 30 Q42 42 30 42 L12 42", head: [4, 42, -1, 0] },
  far: { d: "M42 4 L42 34 C42 52 52 58 66 58 L88 58", head: [96, 58, 1, 0] },
  // a permissive far turn: only the part inside the junction, so it does not hide the
  // protected arrows that share its stem and its exit
  farP: { d: "M42 28 L42 34 C42 52 52 58 66 58 L70 58", head: [78, 58, 1, 0] },
};
const ROT = { N: 0, E: 90, S: 180, W: 270 };

function arrow(m, col, dashed) {
  const [x, y, dx, dy] = MOVES[m].head, px = -dy, py = dx, L = 9, W = 5;
  const pts = [[x, y], [x - dx * L + px * W, y - dy * L + py * W], [x - dx * L - px * W, y - dy * L - py * W]];
  return `<path d="${MOVES[m].d}" fill="none" stroke="${col}" stroke-width="3.5"${dashed ? ' stroke-dasharray="5 3.5"' : ""}/>` +
    `<polygon points="${pts.map((p) => p.join(",")).join(" ")}" fill="${col}"/>`;
}

// moves: [[approach, move, permissive?], ...]
function tile(moves, left) {
  const road = '<rect x="33" y="0" width="34" height="100" fill="#262238"/><rect x="0" y="33" width="100" height="34" fill="#262238"/>' +
    '<path d="M50 0V33M50 67V100M0 50H33M67 50H100" stroke="#4a4470" stroke-width="1" stroke-dasharray="4 3"/>';
  // permissive moves last: where one shares a stem or an exit with a protected one, its dashes show on top
  const sorted = moves.slice().sort((a, b) => (a[2] ? 1 : 0) - (b[2] ? 1 : 0));
  const arrows = sorted.map(([ap, m, perm]) => `<g transform="rotate(${ROT[ap]} 50 50)">${arrow(perm && m === "far" ? "farP" : m, perm ? P : G, perm)}</g>`).join("");
  const body = road + arrows;
  return `<svg viewBox="0 0 100 100" aria-hidden="true">${left ? `<g transform="translate(100 0) scale(-1 1)">${body}</g>` : body}</svg>`;
}

const TXT = {
  ko: {
    near: (L) => (L ? "좌회전" : "우회전"), far: (L) => (L ? "우회전" : "좌회전"),
    perm: "2현시 비보호", prot: (f) => `보호 ${f}`, split: "방향별 분리",
    ns: "남북", ew: "동서", thrNear: (n) => `직진·${n}`,
    dirs: { N: "북", E: "동", S: "남", W: "서" },
    keyG: "신호가 지켜 주는 이동", keyP: "틈을 보고 알아서 가는 이동 (비보호)",
  },
  en: {
    near: (L) => (L ? "left" : "right"), far: (L) => (L ? "right" : "left"),
    perm: "Two-phase permissive", prot: (f) => `Protected ${f} turns`, split: "Split by approach",
    ns: "N–S", ew: "E–W", thrNear: (n) => `straight + ${n}`,
    dirs: { N: "From N", E: "From E", S: "From S", W: "From W" },
    keyG: "Protected by the lights", keyP: "Goes through gaps (permissive)",
  },
};

function phaseFigure(lang, left) {
  const t = TXT[lang] || TXT.ko, near = t.near(left), far = t.far(left);
  const all = (ap) => [[ap, "thr"], [ap, "near"], [ap, "far"]];
  // split order follows the controller (approach 0, 1, 2, 3 of the canonical frame):
  // drawn on screen that is N, W, S, E for right-hand traffic and N, E, S, W for left-hand
  const splitOrder = ["N", "W", "S", "E"];
  const rows = [
    [t.perm, [
      [`${t.ns}`, [["N", "thr"], ["N", "near"], ["N", "far", 1], ["S", "thr"], ["S", "near"], ["S", "far", 1]]],
      [`${t.ew}`, [["E", "thr"], ["E", "near"], ["E", "far", 1], ["W", "thr"], ["W", "near"], ["W", "far", 1]]],
    ]],
    [t.prot(far), [
      [`${t.ns} ${t.thrNear(near)}`, [["N", "thr"], ["N", "near"], ["S", "thr"], ["S", "near"]]],
      [`${t.ns} ${far}`, [["N", "far"], ["S", "far"]]],
      [`${t.ew} ${t.thrNear(near)}`, [["E", "thr"], ["E", "near"], ["W", "thr"], ["W", "near"]]],
      [`${t.ew} ${far}`, [["E", "far"], ["W", "far"]]],
    ]],
    [t.split, splitOrder.map((ap) => {
      const shown = left ? { N: "N", W: "E", S: "S", E: "W" }[ap] : ap;
      return [t.dirs[shown], all(ap)];
    })],
  ];
  const key = (col, dash) => `<svg width="26" height="8" aria-hidden="true"><path d="M1 4H25" stroke="${col}" stroke-width="3"${dash ? ' stroke-dasharray="5 3"' : ""}/></svg>`;
  return rows.map(([title, tiles]) =>
    `<div class="phrow"><p>${title}</p><div class="phtiles">` +
    tiles.map(([lab, mv], i) => `<div class="ph">${tile(mv.map(([a, m, p]) => [a, m, !!p]), left)}${i + 1}. ${lab}</div>`).join("") +
    `</div></div>`).join("") +
    `<p class="phkey">${key(G)}${t.keyG}${key(P, true)}${t.keyP}</p>`;
}

export function renderExplainFigs(side) {
  const left = side === "L";
  for (const el of document.querySelectorAll('[data-fig="phases"]')) {
    const lang = el.closest("[data-exlang]")?.dataset.exlang || "ko";
    const key = lang + side;
    if (el.dataset.drawn === key) continue;
    el.innerHTML = phaseFigure(lang, left);
    el.dataset.drawn = key;
  }
}
