// Small hands-on figures for chapter 4 of the explanation (the "more detail" drawers): IDM, MOBIL,
// gap acceptance, the amber dilemma zone and the Bézier curve. Each one is built the first
// time its drawer opens. The numbers are the simulator's own (sim.js, geom.js).

const NS = "http://www.w3.org/2000/svg";
const C = { cyan: "#22f2ff", mag: "#ff2bd6", org: "#ffa300", yel: "#ffe14a", grn: "#3ecf6e", red: "#e0404a",
  dred: "#a32020", vio: "#9b8cff", dim: "#8a84a8", ink: "#e8e6f5", road: "#262238", line: "#4a4470", bg: "#0c0b16" };

function h(tag, attrs = {}, kids = []) {
  const svg = ["svg", "g", "rect", "line", "path", "circle", "text", "polygon", "polyline", "clipPath", "defs"].includes(tag);
  const e = svg ? document.createElementNS(NS, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const c of [].concat(kids)) if (c != null) e.append(c);
  return e;
}
const set = (e, attrs) => { for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); return e; };
const f = (x, n = 2) => (Math.abs(x) < 0.5 * 10 ** -n ? 0 : x).toFixed(n);

function slider(label, min, max, step, value, fmt, onInput) {
  const out = h("span", { class: "to" });
  const inp = h("input", { type: "range", min, max, step, value });
  const row = h("div", { class: "trow" }, [h("label", { text: label }), inp, out]);
  const upd = () => { out.textContent = fmt(+inp.value); onInput(); };
  inp.addEventListener("input", upd);
  return { row, inp, get v() { return +inp.value; }, set v(x) { inp.value = x; out.textContent = fmt(+inp.value); }, init() { out.textContent = fmt(+inp.value); } };
}
const btn = (text, onclick) => h("button", { type: "button", class: "btn", onclick, text });

// ---------- IDM ----------
function idmToy(box, W, tr) {
  const A = 1.5, B = 2, S0 = 2, T = 1.2, V0 = 13.9, LO = -4, HI = 1.5, MX = 40, PX = (W - MX - 30) / 72;
  const kmh = (v) => `${f(v, 1)} m/s (${Math.round(v * 3.6)} km/h)`;
  const me = h("g", {}, [h("rect", { x: -26, y: 28, width: 26, height: 14, fill: C.cyan }), h("text", { x: -13, y: 21, "text-anchor": "middle", fill: C.dim, text: tr("나", "me") })]);
  const lead = h("g", {}, [h("rect", { x: 0, y: 28, width: 26, height: 14, fill: C.mag }), h("text", { x: 13, y: 21, "text-anchor": "middle", fill: C.dim, text: tr("앞차", "ahead") })]);
  const gapL = h("line", { y1: 54, y2: 54, stroke: C.dim }), gapT = h("text", { y: 70, "text-anchor": "middle", fill: C.dim });
  const sstar = h("path", { fill: "none", stroke: C.org, "stroke-width": 2 });
  const road = h("svg", { viewBox: `0 0 ${W} 76`, class: "tsvg" }, [
    h("rect", { x: 0, y: 18, width: W, height: 42, fill: C.road }),
    h("line", { x1: 0, y1: 39, x2: W, y2: 39, stroke: C.line, "stroke-dasharray": "10 8" }), me, lead, gapL, gapT, sstar]);
  const vals = {};
  const chip = (k, sub) => { vals[k] = h("b"); return h("div", { class: "tchip" }, [h("span", { text: sub }), vals[k]]); };
  const chips = h("div", { class: "tchips" }, [chip("ss", tr("유지하고 싶은 간격 s*", "gap I'd like, s*")), chip("t1", tr("속도 항 (v/v₀)⁴", "speed term (v/v₀)⁴")), chip("t2", tr("간격 항 (s*/s)²", "gap term (s*/s)²"))]);
  const accT = h("b");
  const bar = h("rect", { y: 6, height: 18 }), zero = h("line", { y1: 0, y2: 30, stroke: C.ink, "stroke-width": 1.5 });
  const meter = h("svg", { viewBox: `0 0 ${W} 46`, class: "tsvg" }, [h("rect", { x: 0, y: 6, width: W, height: 18, fill: C.road }), bar, zero,
    h("text", { x: 2, y: 42, fill: C.dim, text: tr("−4 (급브레이크)", "−4 (hard braking)") }), h("text", { x: W - 2, y: 42, "text-anchor": "end", fill: C.dim, text: tr("+1.5 (힘껏 가속)", "+1.5 (full throttle)") })]);
  const say = h("p", { class: "tsay" });
  const v = slider(tr("내 속도 v", "my speed v"), 0, 13.9, 0.1, 10, kmh, calc), vl = slider(tr("앞차 속도", "speed ahead"), 0, 14, 0.5, 10, kmh, calc), s = slider(tr("간격 s", "gap s"), 2, 60, 0.5, 20, (x) => `${f(x, 1)} m`, calc);
  const X = (a) => ((a - LO) / (HI - LO)) * W;
  function calc() {
    const dyn = (v.v * (v.v - vl.v)) / (2 * Math.sqrt(A * B)), ss = S0 + Math.max(0, v.v * T + dyn);
    const t1 = (v.v / V0) ** 4, t2 = (ss / s.v) ** 2, acc = A * (1 - t1 - t2);
    vals.ss.textContent = `${f(ss)} m`; vals.t1.textContent = f(t1, 3); vals.t2.textContent = f(t2, 3);
    accT.textContent = `${acc >= 0 ? "+" : ""}${f(acc)} m/s²`;
    const z = X(0), x = X(Math.max(LO, Math.min(HI, acc)));
    set(bar, { x: Math.min(z, x), width: Math.abs(x - z), fill: acc >= 0 ? C.grn : acc < -B ? C.dred : C.red });
    set(zero, { x1: z, x2: z });
    say.textContent = acc > 0.8 ? tr("앞이 넉넉합니다. 힘껏 가속합니다.", "Plenty of room ahead. Accelerating hard.") : acc > 0.05 ? tr("간격에 여유가 있습니다. 천천히 속도를 올립니다.", "There's room in the gap. Speeding up gently.")
      : acc > -0.05 ? tr("지금 속도를 그대로 유지합니다.", "Holding the current speed.") : acc >= -B ? tr("액셀에서 발을 떼고 살살 브레이크를 밟습니다.", "Easing off and braking gently.") : tr("편한 브레이크(2 m/s²)로는 모자랍니다. 세게 밟습니다.", "Comfortable braking (2 m/s²) isn't enough. Braking hard.");
    const lx = Math.min(MX + Math.min(s.v, 72) * PX, W - 28), sx = Math.min(MX + Math.min(ss, 72) * PX, W - 4);
    me.setAttribute("transform", `translate(${MX},0)`); lead.setAttribute("transform", `translate(${lx},0)`);
    set(gapL, { x1: MX, x2: lx }); set(gapT, { x: Math.max(40, (MX + lx) / 2) }); gapT.textContent = tr(`간격 ${f(s.v, 1)} m`, `gap ${f(s.v, 1)} m`);
    set(sstar, { d: `M${MX} 11H${sx}M${sx} 5V17` });
  }
  const preset = (a, b, c) => () => { v.v = a; vl.v = b; s.v = c; calc(); };
  box.append(h("div", { class: "tbtns" }, [btn(tr("예시 1: 같은 속도", "Example 1: same speed"), preset(10, 10, 20)), btn(tr("예시 2: 앞차가 느림", "Example 2: slower car ahead"), preset(10, 7, 20)), btn(tr("앞에 멈춘 줄", "Stopped queue ahead"), preset(10, 0, 40))]),
    road, h("p", { class: "tkey" }, [h("span", { style: `color:${C.org}`, text: tr("주황 선", "Orange line") }), tr(" 유지하고 싶은 간격 s*. 앞차보다 길게 뻗으면 앞차가 너무 가깝습니다.", ": the gap I'd like, s*. If it reaches past the car ahead, that car is too close.")]),
    v.row, vl.row, s.row, chips, h("p", { class: "tline" }, [tr("가속도 = 1.5 × (1 − 속도 항 − 간격 항) = ", "acceleration = 1.5 × (1 − speed term − gap term) = "), accT]), meter, say,
    h("p", { class: "tnote", text: tr("고정값: v₀ = 13.9 m/s (시속 50 km), a = 1.5 m/s², b = 2 m/s², s₀ = 2 m, T = 1.2초", "Fixed values: v₀ = 13.9 m/s (50 km/h), a = 1.5 m/s², b = 2 m/s², s₀ = 2 m, T = 1.2 s") }));
  [v, vl, s].forEach((x) => x.init()); calc();
}

// ---------- MOBIL ----------
// two labelled bars: label column on the left when there is room, above the bar when narrow
function barPair(W, rows) {
  const wide = W >= 440, LX = wide ? 150 : 0, BW = W - LX - (wide ? 10 : 0), rowH = wide ? 24 : 38, els = [];
  const out = rows.map((r, i) => {
    const y = i * rowH + (wide ? 4 : 16);
    els.push(h("text", { x: 0, y: wide ? y + 11 : y - 4, fill: C.dim, text: r.label }), h("rect", { x: LX, y, width: BW, height: 14, fill: C.road }));
    const bars = r.fills.map((st) => { const e = h("rect", { x: LX, y, height: 14, fill: st.fill, opacity: st.op ?? 1 }); els.push(e); return e; });
    const t = h("text", { y: y + 11, fill: C.ink }); els.push(t);
    return { bars, t, y };
  });
  const H = rows.length * rowH + (wide ? 4 : 16);
  return { els, out, LX, BW, H, add: (e) => els.push(e) };
}

function mobilToy(box, W, tr) {
  const GAIN = 0.8, LOSS = 3.6, AN = -3.5, TH = 0.1, CW = 30;
  const xs = { nf: 0.16 * W, of: 0.08 * W, me: 0.4 * W, sl: 0.68 * W };
  const car = (x, y, col, lab, ly) => h("g", {}, [h("rect", { x, y, width: CW, height: 16, fill: col }), h("text", { x: x + CW / 2, y: ly, "text-anchor": "middle", fill: C.dim, text: lab })]);
  const ax = xs.me + CW, tx = Math.min(xs.me + CW + 0.22 * W, W - 14);
  const arr = h("path", { d: `M${ax} 82 C${ax + 40} 82 ${tx - 40} 40 ${tx} 40`, fill: "none", "stroke-width": 3 }), head = h("polygon", { points: `${tx + 12},40 ${tx},34 ${tx},46` });
  const brk = h("text", { x: xs.nf + CW / 2, y: 58, "text-anchor": "middle", fill: C.red, text: "−3.5 m/s²" });
  const pic = [h("rect", { x: 0, y: 12, width: W, height: 100, fill: C.road }), h("line", { x1: 0, y1: 62, x2: W, y2: 62, stroke: C.line, "stroke-dasharray": "12 8" }),
    car(xs.nf, 32, C.vio, tr("새 뒤차", "new car behind"), 26), car(xs.of, 74, C.dim, tr("원래 뒤차", "old car behind"), 106), car(xs.me, 74, C.cyan, tr("나", "me"), 106), car(xs.sl, 74, C.org, tr("느린 앞차", "slow car"), 106), arr, head, brk];
  if (W >= 440) pic.push(h("text", { x: W - 6, y: 28, "text-anchor": "end", fill: C.dim, text: tr("새 차로", "new lane") }), h("text", { x: W - 6, y: 106, "text-anchor": "end", fill: C.dim, text: tr("지금 차로", "current lane") }));
  box.append(h("div", { class: "tbtns" }, [btn(tr("보통 운전자 (p 0.5, b_safe 2)", "Ordinary driver (p 0.5, b_safe 2)"), () => preset(0.5, 2)), btn(tr("난폭 운전자 (p 0, b_safe 5)", "Aggressive driver (p 0, b_safe 5)"), () => preset(0, 5))]),
    h("svg", { viewBox: `0 0 ${W} 116`, class: "tsvg" }, pic));
  const p = slider(tr("예의 계수 p", "politeness p"), 0, 1, 0.01, 0.5, (x) => f(x), draw), b = slider(tr("최대 브레이크 b_safe", "max braking b_safe"), 1, 6, 0.5, 2, (x) => f(x, 1), draw);
  const bp = barPair(W, [{ label: tr("내 이득", "my gain"), fills: [{ fill: C.grn }] }, { label: tr("p × 남들의 손해", "p × others' loss"), fills: [{ fill: C.red }] }]);
  const U = bp.BW / LOSS;
  bp.add(h("text", { x: bp.LX, y: bp.H + 14, fill: C.dim, text: "0" })); bp.add(h("text", { x: bp.LX + bp.BW, y: bp.H + 14, "text-anchor": "end", fill: C.dim, text: "3.6" }));
  const scale = h("svg", { viewBox: `0 0 ${W} ${bp.H + 18}`, class: "tsvg" }, bp.els);
  const c1 = h("p", { class: "tcond" }), c2 = h("p", { class: "tcond" }), res = h("p", { class: "tsay" });
  box.append(p.row, b.row, h("p", { class: "tkey", text: tr("저울: 내 이득과 남들의 손해 (m/s²)", "The scales: my gain against others' loss (m/s²)") }), scale, c1, c2, res,
    h("p", { class: "tnote", text: tr("본문 예시 그대로: 차로를 바꾸면 내 가속도 +0.8, 새 뒤차 −4.0(−3.5까지 떨어짐), 원래 뒤차 +0.4, Δa_th = 0.1", "The example from the text: changing lanes gives me +0.8, the new car behind −4.0 (down to −3.5), the old car behind +0.4; Δa_th = 0.1") }));
  function preset(a, c) { p.v = a; b.v = c; draw(); }
  function draw() {
    const wl = p.v * LOSS, score = GAIN - wl, ok1 = score > TH, ok2 = AN >= -b.v, go = ok1 && ok2;
    const [r1, r2] = bp.out;
    set(r1.bars[0], { width: GAIN * U }); set(r1.t, { x: bp.LX + GAIN * U + 6 }); r1.t.textContent = "0.80";
    set(r2.bars[0], { width: Math.max(0.5, wl * U) });
    const lab = `${f(wl)} = ${f(p.v)} × 3.6`, lx = bp.LX + wl * U + 6;
    if (lx + 110 > W) set(r2.t, { x: lx - 12, "text-anchor": "end", fill: "#05040a" }); else set(r2.t, { x: lx, "text-anchor": "start", fill: C.ink });
    r2.t.textContent = lab;
    const mark = (ok) => h("span", { class: ok ? "tok" : "tno", text: ok ? "O" : "X" });
    c1.replaceChildren(mark(ok1), tr(` 이득 조건: 0.8 − ${f(wl)} = ${f(score)} ${ok1 ? ">" : "≤"} 0.1`, ` incentive: 0.8 − ${f(wl)} = ${f(score)} ${ok1 ? ">" : "≤"} 0.1`));
    c2.replaceChildren(mark(ok2), tr(` 안전 조건: 새 뒤차 −3.5 ${ok2 ? "≥" : "<"} −${f(b.v, 1)}${ok2 ? " (강요해도 되는 범위)" : " (너무 세게 밟게 함)"}`, ` safety: new car behind −3.5 ${ok2 ? "≥" : "<"} −${f(b.v, 1)}${ok2 ? " (an acceptable demand)" : " (it would have to brake too hard)"}`));
    const col = go ? C.org : C.dim;
    set(arr, { stroke: col, "stroke-dasharray": go ? "none" : "6 5" }); set(head, { fill: col }); brk.style.display = go ? "" : "none";
    res.textContent = go ? tr("끼어듭니다. 새 뒤차는 3.5 m/s²로 급브레이크를 밟습니다.", "Cuts in. The new car behind brakes hard at 3.5 m/s².")
      : !ok1 && !ok2 ? tr("그대로 갑니다. 남의 손해도 너무 크고, 새 뒤차가 너무 세게 밟아야 합니다.", "Stays put. The others lose too much, and the new car behind would have to brake too hard.")
      : !ok1 ? tr("그대로 갑니다. 남들의 손해를 생각하면 바꿀 만큼 이득이 아닙니다. (p가 0.19보다 작으면 바꿉니다)", "Stays put. Counting the others' loss, the gain isn't worth it. (It changes lanes if p is below 0.19)")
      : tr("그대로 갑니다. 이득은 있지만 새 뒤차가 너무 세게 밟아야 합니다. (b_safe가 3.5 이상이면 바꿉니다)", "Stays put. There's a gain, but the new car behind would have to brake too hard. (It changes lanes if b_safe is 3.5 or more)");
    res.style.color = go ? C.org : C.ink;
  }
  [p, b].forEach((x) => x.init()); draw();
}

// ---------- gap acceptance ----------
function gapToy(box, W, tr) {
  const TS = 10, CLR = Math.sqrt((2 * 10) / 1.5), RT = 1, GA = 2.0;
  const ZX = W - 90, ZW = 48, SC = (ZX - 40) / 100;   // conflict zone; px per metre of the main road
  const carG = h("g", { opacity: 0.35 }, [h("rect", { x: -28, y: 54, width: 28, height: 16, fill: C.mag })]);
  const carM = h("g", {}, [h("rect", { x: -28, y: 54, width: 28, height: 16, fill: C.mag })]);
  const dl = h("line", { y1: 92, y2: 92, stroke: C.dim }), dt = h("text", { y: 108, "text-anchor": "middle", fill: C.dim });
  box.append(h("svg", { viewBox: `0 0 ${W} 150`, class: "tsvg" }, [
    h("rect", { x: 0, y: 20, width: W, height: 56, fill: C.road }), h("line", { x1: 0, y1: 48, x2: W, y2: 48, stroke: C.line, "stroke-dasharray": "12 8" }),
    h("rect", { x: ZX, y: 76, width: ZW, height: 74, fill: C.road }), h("rect", { x: ZX, y: 48, width: ZW, height: 28, fill: C.org, opacity: 0.35 }),
    h("text", { x: W - 4, y: 14, "text-anchor": "end", fill: C.dim, text: tr("부딪힐 수 있는 구간", "where paths can meet") }),
    h("line", { x1: ZX, y1: 80, x2: ZX + ZW, y2: 80, stroke: C.ink, "stroke-width": 2 }),
    h("rect", { x: ZX + ZW / 2 - 9, y: 84, width: 18, height: 30, fill: C.cyan }), h("text", { x: ZX + ZW / 2, y: 132, "text-anchor": "middle", fill: C.dim, text: tr("나", "me") }),
    carG, carM, dl, dt]));
  const d = slider(tr("큰길 차까지 거리", "distance to main-road car"), 20, 100, 5, 60, (x) => `${x} m`, draw), v = slider(tr("큰길 차 속도", "main-road car speed"), 6, 16, 1, 10, (x) => `${x} m/s (${Math.round(x * 3.6)} km/h)`, draw),
    g = slider(tr("운전자 계수", "driver factor"), 0.5, 1.4, 0.05, 1, (x) => f(x), draw);
  const bp = barPair(W, [{ label: tr("내가 필요한 시간", "time I need"), fills: [{ fill: C.cyan }, { fill: C.cyan, op: 0.45 }] }, { label: tr("큰길 차 도착까지", "until it arrives"), fills: [{ fill: C.mag, op: 0.3 }, { fill: C.mag }] }]);
  const U = bp.BW / TS;
  bp.add(h("line", { x1: bp.LX, y1: bp.H, x2: bp.LX + bp.BW, y2: bp.H, stroke: C.line }));
  for (let s = 0; s <= TS; s += W < 440 ? 2 : 1) bp.add(h("text", { x: bp.LX + s * U, y: bp.H + 14, "text-anchor": s === 0 ? "start" : s === TS ? "end" : "middle", fill: C.dim, text: String(s) }));
  const bars = h("svg", { viewBox: `0 0 ${W} ${bp.H + 18}`, class: "tsvg" }, bp.els);
  const r1 = h("p", { class: "tline" }), r2 = h("p", { class: "tline" }), res = h("p", { class: "tsay" });
  box.append(d.row, v.row, g.row, h("p", { class: "tkey", text: tr("시간 막대 (초)", "Time bars (s)") }), bars, r1, r2, res,
    h("p", { class: "tnote", text: tr("본문 예시 그대로: 서 있던 승용차가 10 m를 빠져나가는 데 3.65초(가속도 1.5 m/s²), 반응 시간 1초, 수락 간격 2.0초", "The example from the text: a car pulling away takes 3.65 s to clear 10 m (acceleration 1.5 m/s²), reaction time 1 s, accepted gap 2.0 s") }));
  const label = (t, x, s) => { if (x + s.length * 7 > W) set(t, { x: W - 2, "text-anchor": "end" }); else set(t, { x, "text-anchor": "start" }); t.textContent = s; };
  function draw() {
    const D = d.v, sp = v.v, mar = 0.5 * GA * g.v + 0.5, need = CLR + mar, t0 = D / sp, t1 = Math.max(0, (D - sp * RT) / sp), go = t1 > need;
    const [a, b] = bp.out;
    set(a.bars[0], { width: CLR * U }); set(a.bars[1], { x: bp.LX + CLR * U, width: mar * U });
    set(b.bars[0], { width: Math.min(TS, t0) * U }); set(b.bars[1], { width: Math.min(TS, t1) * U });
    if (W >= 440) { label(a.t, bp.LX + need * U + 6, tr(`${f(CLR)} + 여유 ${f(mar)} = ${f(need)}`, `${f(CLR)} + margin ${f(mar)} = ${f(need)}`)); label(b.t, bp.LX + Math.min(TS, t0) * U + 6, t0 > TS ? tr("10초 넘음", "over 10 s") : tr(`${f(t1)} (처음엔 ${f(t0, 1)})`, `${f(t1)} (at first ${f(t0, 1)})`)); }
    else { a.t.textContent = ""; b.t.textContent = ""; }
    const x0 = Math.max(30, ZX - Math.min(D, 115) * SC), x1 = Math.max(30, ZX - Math.max(0, D - sp * RT) * SC);
    carG.setAttribute("transform", `translate(${x0},0)`); carM.setAttribute("transform", `translate(${x1},0)`);
    set(dl, { x1, x2: ZX }); set(dt, { x: (x1 + ZX) / 2 }); dt.textContent = tr(`1초 뒤 ${Math.max(0, D - sp * RT)} m`, `after 1 s: ${Math.max(0, D - sp * RT)} m`);
    r1.textContent = tr(`내가 필요한 시간 = 빠져나가기 ${f(CLR)} + 여유 ${f(mar)} = ${f(need)}초. 여유 = 0.5 × (수락 간격 2.0 × 운전자 계수 ${f(g.v)}) + 0.5`, `Time I need = clearing ${f(CLR)} + margin ${f(mar)} = ${f(need)} s. Margin = 0.5 × (accepted gap 2.0 × driver factor ${f(g.v)}) + 0.5`);
    r2.textContent = tr(`큰길 차 도착까지: 처음 본 순간 ${f(t0, 1)}초(흐린 분홍), 반응 시간 1초 뒤 ${f(t1)}초(진한 분홍). 그 1초 동안 큰길 차는 ${sp * RT} m 다가옵니다.`, `Until the main-road car arrives: ${f(t0, 1)} s when first seen (faint pink), ${f(t1)} s after the 1-second reaction time (solid pink). In that second it comes ${sp * RT} m closer.`);
    res.textContent = go ? tr(`출발합니다. 1초 뒤에도 ${f(t1)}초가 남아 ${f(need)}초보다 깁니다.`, `Goes. After 1 second there are still ${f(t1)} s left, more than ${f(need)} s.`) : tr(`기다립니다. 1초 뒤에는 ${f(t1)}초밖에 안 남아 ${f(need)}초보다 짧습니다.`, `Waits. After 1 second only ${f(t1)} s are left, less than ${f(need)} s.`);
    res.style.color = go ? C.grn : C.red;
  }
  [d, v, g].forEach((x) => x.init()); draw();
}

// ---------- dilemma zone ----------
function dilemmaToy(box, W, tr) {
  const H = Math.round(Math.max(230, Math.min(290, W * 0.45 + 60))), L = 44, R = W - 10, T = 12, B = H - 40, DMAX = 80, VMIN = 20, VMAX = 90, BC = 3, AM = 3, BA = 1.5;
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const cv = h("canvas", { width: W * dpr, height: H * dpr, class: "tcv", style: `width:${W}px;height:${H}px` }), cx = cv.getContext("2d");
  cx.scale(dpr, dpr);
  const X = (d) => L + (d / DMAX) * (R - L), Y = (k) => B - ((k - VMIN) / (VMAX - VMIN)) * (B - T);
  const COL = { go: "rgba(62,207,110,.45)", stop: "rgba(34,242,255,.28)", opt: "rgba(138,132,168,.35)", dil: "rgba(224,64,74,.8)" };
  const zone = (d, v) => { const st = d >= (v * v) / (2 * BC), go = d <= v * AM; return st && go ? "opt" : st ? "stop" : go ? "go" : "dil"; };
  const key = (col, t) => h("span", {}, [h("i", { style: `background:${col}` }), t]);
  const sp = slider(tr("속도", "speed"), 20, 90, 1, 50, (x) => `${x} km/h (${f(x / 3.6, 1)} m/s)`, draw);
  const ag = h("input", { type: "checkbox", onchange: draw });
  const o1 = h("p", { class: "tline" }), o2 = h("p", { class: "tline" }), o3 = h("p", { class: "tsay" });
  box.append(cv, h("p", { class: "tlegend" }, [key(COL.go, tr("못 서지만 지나갈 수 있음", "can't stop, can go")), key(COL.stop, tr("설 수 있지만 못 지나감", "can stop, can't go")), key(COL.opt, tr("둘 다 됨", "either works")), key(COL.dil, tr("둘 다 안 됨 (딜레마 구간)", "neither (dilemma zone)"))]),
    sp.row, h("label", { class: "tcheck" }, [ag, tr(" 난폭 운전자의 기준도 보기", " Show the aggressive driver's rule too")]), o1, o2, o3);
  function curve(fd, col, dash) {
    cx.strokeStyle = col; cx.lineWidth = 2; cx.setLineDash(dash || []); cx.beginPath();
    for (let k = VMIN; k <= VMAX; k++) { const d = fd(k / 3.6); if (d > DMAX) break; k === VMIN ? cx.moveTo(X(d), Y(k)) : cx.lineTo(X(d), Y(k)); }
    cx.stroke(); cx.setLineDash([]);
  }
  function draw() {
    const kmh = sp.v, v = kmh / 3.6;
    cx.clearRect(0, 0, W, H);
    for (let py = T; py < B; py += 2) {
      const vv = (VMIN + ((B - py) / (B - T)) * (VMAX - VMIN)) / 3.6;
      for (let px = L; px < R; px += 2) { cx.fillStyle = COL[zone(((px - L) / (R - L)) * DMAX, vv)]; cx.fillRect(px, py, 2, 2); }
    }
    cx.strokeStyle = C.dim; cx.lineWidth = 1; cx.beginPath(); cx.moveTo(L, T); cx.lineTo(L, B); cx.lineTo(R, B); cx.stroke();
    cx.fillStyle = C.dim; cx.font = '11px "Galmuri11", monospace'; cx.textAlign = "center";
    for (let d = 0; d <= 80; d += W < 440 ? 20 : 10) cx.fillText(d, X(d), B + 15);
    cx.fillText(tr("정지선까지 거리 (m)", "distance to stop line (m)"), (L + R) / 2, B + 32);
    cx.textAlign = "right"; for (let k = 20; k <= 90; k += W < 440 ? 20 : 10) cx.fillText(k, L - 6, Y(k) + 4);
    cx.save(); cx.translate(11, (T + B) / 2); cx.rotate(-Math.PI / 2); cx.textAlign = "center"; cx.fillText(tr("속도 (km/h)", "speed (km/h)"), 0, 0); cx.restore();
    curve((x) => (x * x) / (2 * BC), C.cyan); curve((x) => x * AM, C.grn);
    if (ag.checked) curve((x) => (x * x) / (2 * BA), C.mag, [6, 4]);
    cx.strokeStyle = C.ink; cx.lineWidth = 1.5; cx.setLineDash([3, 3]); cx.beginPath(); cx.moveTo(L, Y(kmh)); cx.lineTo(R, Y(kmh)); cx.stroke(); cx.setLineDash([]);
    const dS = (v * v) / (2 * BC), dG = v * AM, dA = (v * v) / (2 * BA);
    o1.replaceChildren(h("span", { style: `color:${C.cyan}`, text: tr("하늘색 선", "Cyan line") }), tr(`: 편하게(3 m/s²) 서려면 정지선에서 ${f(dS, 1)} m 넘게 떨어져 있어야 합니다.`, `: to stop comfortably (3 m/s²) you need to be more than ${f(dS, 1)} m from the stop line.`));
    o2.replaceChildren(h("span", { style: `color:${C.grn}`, text: tr("초록 선", "Green line") }), tr(`: 지금 속도로 황색 3초 안에 정지선을 넘으려면 ${f(dG, 1)} m 안에 있어야 합니다.`, `: to cross the stop line within the 3 s of amber at this speed you need to be within ${f(dG, 1)} m.`));
    let s = dS < dG ? tr(`이 속도에서는 딜레마 구간이 없습니다. ${f(dS, 1)}~${f(dG, 1)} m에서는 서도 되고 가도 됩니다.`, `At this speed there's no dilemma zone. Between ${f(dS, 1)} and ${f(dG, 1)} m you can either stop or go.`)
      : tr(`딜레마 구간: 정지선 ${f(dG, 1)}~${f(dS, 1)} m. 편하게 서지도 못하고, 황색 안에 넘지도 못합니다.`, `Dilemma zone: ${f(dG, 1)} to ${f(dS, 1)} m from the stop line. You can't stop comfortably, and you can't get across during the amber.`);
    if (ag.checked) s += tr(` 난폭 운전자(분홍 점선)는 ${f(dA, 1)} m 안이면 그냥 갑니다.`, ` An aggressive driver (pink dashes) just goes if within ${f(dA, 1)} m.`);
    o3.textContent = s;
  }
  sp.init(); draw();
}

// ---------- Bézier, by de Casteljau's construction ----------
function bezierToy(box, W, tr) {
  const S = 15, X0 = -7, Y1 = 17;                       // 15 px per metre; view x -7..15, y -3..17
  const P = (p) => [(p[0] - X0) * S, (Y1 - p[1]) * S], M = (x, y) => [x / S + X0, Y1 - y / S];
  const D0 = { P0: [0, 0], P1: [0, 5], P2: [5, 10], P3: [10, 10] };
  let pt = {};
  const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const cast = (t) => { const a = [pt.P0, pt.P1, pt.P2, pt.P3], b = [0, 1, 2].map((i) => lerp(a[i], a[i + 1], t)), c = [0, 1].map((i) => lerp(b[i], b[i + 1], t)); return { b, c, d: lerp(c[0], c[1], t) }; };
  const poly = (a) => a.map((p) => P(p).map((v) => v.toFixed(1)).join(",")).join(" ");
  // roads: northbound lane centred on x = 0, eastbound lane centred on y = 10, with a rounded corner
  const rx = (x) => (x - X0) * S, ry = (y) => (Y1 - y) * S;
  const ghost = h("path", { fill: "none", stroke: C.grn, "stroke-width": 3, opacity: 0.25 }), cur = h("path", { fill: "none", stroke: C.grn, "stroke-width": 4 });
  const l0 = h("polyline", { fill: "none", stroke: C.dim, "stroke-width": 1.5, "stroke-dasharray": "4 3" }), l1 = h("polyline", { fill: "none", stroke: C.vio, "stroke-width": 1.5 });
  const l2 = h("line", { stroke: C.org, "stroke-width": 2 }), q1 = h("g"), q2 = h("g"), tp = h("circle", { r: 7, fill: C.mag });
  const knobs = ["P0", "P1", "P2", "P3"].map((k, i) => h("circle", { r: i === 1 || i === 2 ? 10 : 5, fill: i === 1 || i === 2 ? C.ink : C.dim, opacity: i === 1 || i === 2 ? 0.85 : 1, class: i === 1 || i === 2 ? "tknob" : "" }));
  const labs = ["P₀", "P₁", "P₂", "P₃"].map((t) => h("text", { fill: C.ink, text: t }));
  const svg = h("svg", { viewBox: "0 0 330 300", class: "tsvg tbz" }, [
    h("defs", {}, [h("clipPath", { id: "bzc" }, [h("rect", { x: rx(1.75), y: ry(8.25), width: 10 * S, height: 10 * S })])]),
    h("rect", { x: 0, y: 0, width: 330, height: 300, fill: "#13261a" }),
    h("rect", { x: rx(-5.25), y: 0, width: 7 * S, height: 300, fill: C.road }), h("rect", { x: 0, y: ry(15.25), width: 330, height: 7 * S, fill: C.road }),
    h("rect", { x: rx(1.75), y: ry(8.25), width: 10 * S, height: 10 * S, fill: C.road }),
    h("circle", { cx: rx(11.75), cy: ry(-1.75), r: 10 * S, fill: "#13261a", "clip-path": "url(#bzc)" }),
    h("line", { x1: rx(-1.75), y1: ry(8.25), x2: rx(-1.75), y2: 300, stroke: C.line, "stroke-dasharray": "6 5" }),
    h("line", { x1: rx(1.75), y1: ry(11.75), x2: 330, y2: ry(11.75), stroke: C.line, "stroke-dasharray": "6 5" }),
    h("line", { x1: rx(-1.75), y1: ry(0), x2: rx(1.75), y2: ry(0), stroke: C.ink, "stroke-width": 2 }),
    ghost, cur, l0, l1, l2, q1, q2, tp, ...knobs, ...labs]);
  const t = slider("t", 0, 1, 0.01, 0.5, (x) => `${x.toFixed(2)}`, () => { stop(); draw(); });
  const play = btn(tr("재생", "Play"), () => (anim ? stop() : run()));
  const steps = [0, 1, 2].map(() => h("p", { class: "tstep" }));
  const pos = h("b"), spd = h("b");
  const side = h("div", { class: "tbzside" }, [h("div", { class: "tbtns" }, [play, btn(tr("원래대로", "Reset"), () => { stop(); reset(); })]), t.row, ...steps,
    h("p", { class: "tline" }, [tr("분홍 점의 위치 (m): ", "Pink point (m): "), pos]), h("p", { class: "tline" }, [tr("경로의 속도 한계: ", "Speed limit on this path: "), spd])]);
  box.append(h("div", { class: "tbzwrap" }, [svg, side]),
    h("p", { class: "tnote", text: tr("흰 손잡이 P₁, P₂는 끌어서 옮길 수 있습니다. 북쪽으로 달리던 차가 동쪽으로 우회전하는 길이고, 한 칸은 1 m입니다.", "Drag the white handles P₁ and P₂. The path is a car heading north turning right to go east; one square is 1 m.") }));
  const dots = (g, arr, col) => g.replaceChildren(...arr.map((p) => { const q = P(p); return h("circle", { cx: q[0], cy: q[1], r: 4.5, fill: col }); }));
  function minR() {   // as the simulator does: the circle through three neighbouring points of the path
    let best = 1e9, a = cast(0).d, b = cast(0.01).d;
    for (let i = 2; i <= 100; i++) {
      const c = cast(i / 100).d, ab = Math.hypot(b[0] - a[0], b[1] - a[1]), bc = Math.hypot(c[0] - b[0], c[1] - b[1]), ca = Math.hypot(a[0] - c[0], a[1] - c[1]);
      const ar = Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
      if (ar > 1e-9) best = Math.min(best, (ab * bc * ca) / (4 * ar));
      a = b; b = c;
    }
    return best;
  }
  function draw() {
    const tv = t.v, { b, c, d } = cast(tv);
    let g = "", k = ""; const n = Math.max(1, Math.round(tv * 60));
    for (let i = 0; i <= 60; i++) { const q = P(cast(i / 60).d); g += `${i ? "L" : "M"}${q[0].toFixed(1)} ${q[1].toFixed(1)}`; }
    for (let i = 0; i <= n; i++) { const q = P(cast((i / n) * tv).d); k += `${i ? "L" : "M"}${q[0].toFixed(1)} ${q[1].toFixed(1)}`; }
    set(ghost, { d: g }); set(cur, { d: k }); set(l0, { points: poly([pt.P0, pt.P1, pt.P2, pt.P3]) }); set(l1, { points: poly(b) });
    const c0 = P(c[0]), c1 = P(c[1]); set(l2, { x1: c0[0], y1: c0[1], x2: c1[0], y2: c1[1] });
    dots(q1, b, C.vio); dots(q2, c, C.org); const q = P(d); set(tp, { cx: q[0], cy: q[1] });
    ["P0", "P1", "P2", "P3"].forEach((kk, i) => { const p = P(pt[kk]); set(knobs[i], { cx: p[0], cy: p[1] }); set(labs[i], { x: p[0] + 11, y: p[1] - 9 }); });
    const pc = `${Math.round(tv * 100)}%`;
    const sp = (col, t) => h("span", { style: `color:${col}`, text: t });
    if (tr(1, 0)) {
      steps[0].replaceChildren("① 점선 세 칸(P₀P₁, P₁P₂, P₂P₃)마다 앞에서 ", pc, " 지점에 ", sp(C.vio, "보라 점"), "을 찍습니다.");
      steps[1].replaceChildren("② 보라 점 셋을 이은 두 칸에서 다시 ", pc, " 지점에 ", sp(C.org, "주황 점"), "을 찍습니다.");
      steps[2].replaceChildren("③ 주황 점 둘을 이은 선에서 또 ", pc, " 지점을 찍으면, 그게 곡선 위의 ", sp(C.mag, "분홍 점"), "입니다.");
    } else {
      steps[0].replaceChildren("① On each of the three dashed segments (P₀P₁, P₁P₂, P₂P₃), mark a ", sp(C.vio, "violet point"), ` ${pc} of the way along.`);
      steps[1].replaceChildren("② On the two segments joining the violet points, mark an ", sp(C.org, "orange point"), ` ${pc} of the way along.`);
      steps[2].replaceChildren("③ On the line joining the orange points, mark the point ", `${pc} of the way along: that's the `, sp(C.mag, "pink point"), " on the curve.");
    }
    pos.textContent = `(${f(d[0], 3)}, ${f(d[1], 3)})`;
    const r = minR(), v = Math.max(3, Math.sqrt(2.8 * r));
    spd.textContent = r < 200 ? tr(`${f(v, 1)} m/s, 시속 ${Math.round(v * 3.6)} km (r = ${f(r, 1)} m)`, `${f(v, 1)} m/s, ${Math.round(v * 3.6)} km/h (r = ${f(r, 1)} m)`) : tr("거의 직선", "almost straight");
  }
  function reset() { for (const kk in D0) pt[kk] = D0[kk].slice(); t.v = 0.5; draw(); }
  let anim = null;
  function stop() { if (anim) { cancelAnimationFrame(anim); anim = null; } play.textContent = tr("재생", "Play"); }
  function run() {
    play.textContent = tr("멈춤", "Pause"); if (t.v >= 1) t.v = 0;
    const s0 = t.v; let t0 = null;
    const step = (ts) => { if (t0 === null) t0 = ts; t.v = Math.min(1, s0 + (ts - t0) / 3000); draw(); if (t.v < 1) anim = requestAnimationFrame(step); else stop(); };
    anim = requestAnimationFrame(step);
  }
  let drag = null;
  const at = (ev) => { const m = svg.getScreenCTM().inverse(), p = svg.createSVGPoint(); p.x = ev.clientX; p.y = ev.clientY; const r = p.matrixTransform(m); return M(r.x, r.y); };
  [1, 2].forEach((i) => knobs[i].addEventListener("pointerdown", (ev) => { drag = `P${i}`; svg.setPointerCapture(ev.pointerId); ev.preventDefault(); }));
  svg.addEventListener("pointermove", (ev) => {
    if (!drag) return;
    const [x, y] = at(ev);
    pt[drag] = [Math.round(Math.max(-6, Math.min(14, x)) * 2) / 2, Math.round(Math.max(-2, Math.min(16, y)) * 2) / 2];
    draw();
  });
  const end = () => { drag = null; };
  svg.addEventListener("pointerup", end); svg.addEventListener("pointercancel", end);
  t.init(); reset();
}

const TOYS = { idm: idmToy, mobil: mobilToy, gap: gapToy, dilemma: dilemmaToy, bezier: bezierToy };

// Build each toy when its drawer is first opened (and any already open now).
// Each toy is drawn at its box's own width (one SVG unit = one CSS pixel, so the labels stay
// legible on a phone); a resize that changes the width redraws it.
const built = [];
let rt = 0;
addEventListener("resize", () => { clearTimeout(rt); rt = setTimeout(() => { for (const [box, build] of built) if (box.dataset.built) build(); }, 250); });
export function initExplainToys() {
  for (const box of document.querySelectorAll("[data-toy]")) {
    const build = () => {
      const w = Math.max(240, Math.round(box.clientWidth - 24));
      if (box.dataset.built === String(w)) return;
      const en = box.closest("[data-exlang]")?.dataset.exlang === "en", tr = (ko, eng) => (en ? eng : ko);
      box.dataset.built = String(w); box.replaceChildren(); TOYS[box.dataset.toy]?.(box, w, tr);
    };
    built.push([box, build]);
    const det = box.closest("details");
    if (!det || det.open) build();
    else det.addEventListener("toggle", () => { if (det.open) build(); });
  }
}
