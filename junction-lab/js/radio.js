// Arte Reverie FM: the music, and the announcements running across a ticker under the panels.
// The songs (sounds/*.mp3, all by Arte Reverie, levelled to -18 LUFS) play through the same
// AudioContext as the sound effects, on their own volume ("background music"). Only the song
// playing and the next one are fetched. The ticker never runs dry: it asks the announcer for the
// next line as soon as there is room (the rules are written out above class Announcer).

export const SONGS = [
  { id: "duck", ko: "흰뺨검둥오리", en: "Spot-billed Duck" },
  { id: "water", ko: "물도 유영을 하나요", en: "Does Water Swim, Too?" },
  { id: "sky", ko: "그늘에 가린 하늘", en: "A Sky Veiled in Shade" },
];
const YT = "https://youtu.be/KQ9C3_CKvno";
// Korean particles after a name: 을/를 and the like, by whether its last syllable ends in a consonant
const josa = (w, pair) => {
  const m = String(w).match(/[가-힣](?=[^가-힣]*$)/), c = m ? m[0].charCodeAt(0) - 0xac00 : -1;
  const [a, b] = pair.split("/"); return w + (c >= 0 && c % 28 ? a : b);
};
const DUCK = 0.5;   // music level under the long corner's voice (not used under the ticker)

export class Radio {
  constructor(sound) { this.sound = sound; this.on = false; this.el = null; this.next = null; this.cur = -1; this.replay = false; }
  // the bus for the music: volume (background music) -> duck (lowered under a subtitle) -> master
  bus() {
    const ac = this.sound.ac;
    if (!this.vol) {
      this.vol = ac.createGain(); this.vol.gain.value = this.gainOf(this.v ?? 60);
      this.duckG = ac.createGain(); this.duckG.gain.value = 1;
      this.vol.connect(this.duckG).connect(this.sound.master);
    }
  }
  gainOf(v) { const x = v / 100; return 1.6 * x * x; }
  setVolume(v) { this.v = v; if (this.vol) this.vol.gain.setTargetAtTime(this.gainOf(v), this.sound.ac.currentTime, 0.05); }
  duck(on) { if (this.duckG) this.duckG.gain.setTargetAtTime(on ? DUCK : 1, this.sound.ac.currentTime, 0.25); }
  url(i) { return new URL(`sounds/${SONGS[i].id}.mp3`, document.baseURI).href; }
  pickNext() {
    if (this.replay) { this.replay = false; return this.cur; }   // ("I'll play this one again for them")
    const c = [0, 1, 2].filter((i) => i !== this.cur);
    return c[Math.floor(Math.random() * c.length)];
  }
  element(i) {
    const el = new Audio(); el.preload = "auto"; el.src = this.url(i); el.dataset.song = i;
    return el;
  }
  // onBreak(nextSong, go): after every song the station talks (the long corner), then calls go()
  // for the next song
  start(onSong, onBreak) {
    this.onSong = onSong; this.onBreak = onBreak; this.on = true; this.bus();
    const t = this.sound.ac.currentTime;
    this.vol.gain.cancelScheduledValues(t); this.vol.gain.setValueAtTime(0, t); this.vol.gain.linearRampToValueAtTime(this.gainOf(this.v ?? 60), t + 1);
    if (this.el && !this.el.ended && !this.inBreak) { this.el.play().catch(() => {}); return; }
    if (this.el) { this.inBreak = false; this.cur = this.queued; this.playEl(this.next); return; }   // (turned off in a break: skip the rest of the talk)
    this.cur = Math.floor(Math.random() * 3);
    this.playEl(this.element(this.cur));
  }
  playEl(el) {
    this.el = el;
    if (!el.srcNode) { el.srcNode = this.sound.ac.createMediaElementSource(el); el.srcNode.connect(this.vol); }
    el.onended = () => this.ended();
    el.play().catch(() => {});
    this.songAt = performance.now();
    if (this.onSong) this.onSong(SONGS[this.cur]);
    // fetch the next one while this one plays
    const n = this.pickNext(); this.queued = n;
    this.next = this.element(n);
  }
  ended() {
    if (!this.on) return;
    if (this.replay) { this.queued = this.cur; this.replay = false; this.next = this.element(this.cur); }
    const el0 = this.el;
    // (a stale go(), after the radio was turned off and on again in the break, does nothing)
    const go = () => { if (!this.on || this.el !== el0) return; this.inBreak = false; this.cur = this.queued; this.playEl(this.next); };
    if (this.onBreak) { this.inBreak = true; this.onBreak(SONGS[this.queued], go); }
    else go();
  }
  // a song is playing now (announcements only then)
  playing() { return this.on && this.el && !this.el.paused && !this.el.ended; }
  stop() {
    if (!this.on) return;
    this.on = false;
    const t = this.sound.ac.currentTime, el = this.el;
    this.vol.gain.cancelScheduledValues(t); this.vol.gain.setValueAtTime(this.vol.gain.value, t); this.vol.gain.linearRampToValueAtTime(0, t + 0.5);
    setTimeout(() => { if (!this.on && el) el.pause(); }, 550);
  }
  // the tab out of sight: the music waits (the context sleeps too)
  hidden(h) { if (this.on && this.el) { if (h) this.el.pause(); else this.el.play().catch(() => {}); } }
}

// ---------------------------------------------------------------- the announcements
// The ticker asks for one line at a time and never runs dry. Order of preference:
//  - an event (a crash, a jam taking hold, a near miss, a red light run, a car stuck in the box, a
//    missed exit): next, but at most one line in three, and the same kind at most every 2 minutes;
//  - every third line, something about what the junctions are doing now (the one told least so
//    far, the lower number first);
//  - otherwise the general lines (news, adverts, asides), dealt like a shuffled deck: none comes
//    round again before all the others have; an advert at most one line in four.
// A line with variants deals its variants the same way.
const ADS = new Set([20, 21, 22, 23, 24, 40, 41, 66, 67, 68, 69, 71, 72, 74, 75, 77]);
const EVENTS = { crash: 1, collapse: 2, nearMiss: 4, redRun: 6, boxed: 7, missed: 29 };
const ringTypes = new Set(["roundabout", "roundabout2", "turbo", "diamondRbt"]);
const L = (...v) => v;   // (the variants of a line: each (f) => text)
// [n, test(c) -> fill or null (null test: always), variants]; tests see the helpers in choose()
const KO = [
  [1, "ev", L((f) => `${f.panel} ${f.junction}에서 충돌 사고가 발생했습니다. 현장에서는 두 운전자가 누구 잘못인지 토론 중이며, 결론은 나오지 않을 것으로 보입니다.`)],
  [2, "ev", L((f) => (f.ic ? `${f.panel} ${f.junction}의 교통 흐름이 공식적으로 무너졌습니다. 일반 용어로는 ‘망했다’입니다.`
      : `${f.panel} ${f.junction}의 교통 흐름이 공식적으로 무너졌습니다. 교통공학 용어로는 LOS F, 일반 용어로는 ‘망했다’입니다.`),
    (f) => `${f.panel} ${f.junction}의 대기열이 끝없이 늘어나고 있습니다. 지금 들어오는 차는 출발 전에 간식을 챙기시길 권합니다.`,
    (f) => `속보입니다. ${f.panel} ${f.junction}의 처리 능력이 바닥났습니다. 들어오는 차가 나가는 차보다 많습니다. 수학적으로 좋은 소식이 아닙니다.`)],
  [3, (c) => c.longJam(), L((f) => `${f.junction}의 정체가 ${f.min}분째 이어지고 있습니다. 해결책은 세 가지입니다. 교통량을 줄이거나, 교차로를 바꾸거나, 이 방송을 끄는 것입니다.`)],
  [4, "ev", L((f) => `방금 ${f.panel} ${f.junction}에서 아차사고가 있었습니다. 다친 사람은 없으나, 경적을 울린 운전자의 혈압은 확인되지 않았습니다.`,
    (f) => `방금 ${f.panel} ${f.junction}에서 두 차가 아주 가까이 스쳐 지나갔습니다. 두 운전자는 서로의 차 번호를 외웠다고 합니다.`,
    (f) => `${f.panel} ${f.junction}에서 아차사고가 있었습니다. 다행히 이번에도 ‘아차’에서 끝났습니다.`)],
  [5, (c) => c.manyNear(), L((f) => `지난 5분 동안 ${f.panel} ${f.junction}에서 아차사고가 ${f.n}건 있었습니다. 이 교차로의 운전자들은 서로를 아주 가까이에서 알아 가는 중입니다.`)],
  [6, "ev", L((f) => `방금 ${f.panel} 신호 교차로에서 한 운전자가 빨간불을 ‘사실상 노란불’로 해석했습니다. 해석의 자유는 존중하지만, 법은 그렇지 않습니다.`,
    (f) => `방금 ${f.panel} 신호 교차로에서 빨간불 직진이 목격됐습니다. 운전자는 ‘아직 주황색이었다’고 주장하고 있습니다.`,
    (f) => `${f.panel} 신호 교차로 소식입니다. 한 운전자가 신호보다 자기 직감을 믿었습니다. 이번에는 직감이 운이 좋았습니다.`)],
  [7, "ev", L((f) => `${f.panel} 교차로 한가운데에 차 한 대가 멈춰 서 있습니다. 앞이 막힌 걸 알면서도 들어간 이유는 본인도 설명하지 못할 것으로 보입니다.`,
    (f) => `${f.panel} 교차로 한복판에 차 한 대가 갇혔습니다. 들어갈 때는 자신 있었다고 합니다.`,
    (f) => `꼬리물기 소식입니다. ${f.panel} 교차로 안에 서 있는 차가 지금 모든 방향의 흐름을 막고 있습니다. 운전자는 신호가 바뀌기를 누구보다 간절히 기다리는 중입니다.`)],
  [8, (c) => c.queue(20, 40), L((f) => `교통 정보입니다. 현재 ${f.panel} ${f.junction} ${f.arm}쪽 진입로에 ${f.n}대가 줄을 서 있습니다. 해당 운전자분들을 위해 이 노래를 한 번 더 틀어 드리겠습니다.`,
    (f) => `교통 정보입니다. ${f.panel} ${f.junction} ${f.arm}쪽 진입로에 ${f.n}대가 줄을 섰습니다. 맨 뒤에 계신 분, 앞에서 무슨 일이 있는지는 저희도 모릅니다.`,
    (f) => `${f.panel} ${f.junction} ${f.arm}쪽 진입로 대기 ${f.n}대. 줄 선 차들 사이에서 벌써 동료애가 싹트고 있습니다.`)],
  [9, (c) => c.queue(40), L((f) => `${f.panel} ${f.junction} ${f.arm}쪽 대기열이 ${f.n}대를 넘었습니다. 지금 줄 맨 끝에 선 운전자는 이 곡이 끝날 때쯤 교차로를 구경할 수 있을 것으로 예상됩니다.`)],
  [10, (c) => c.losGap(), L((f) => `성적표가 나왔습니다. ${josa(f.left, "은/는")} ${f.los0}, ${josa(f.right, "은/는")} ${f.los1}입니다. 학부모 상담은 따로 잡지 않겠습니다.`)],
  [11, (c) => c.delayGap(), L((f) => `현재 두 교차로의 평균 지연 차이는 ${f.sec}초입니다. 이 차이로 인생이 바뀌지는 않겠지만, 운전자들은 그렇게 생각하지 않습니다.`,
    (f) => `두 교차로 평균 지연 차이가 ${f.sec}초까지 벌어졌습니다. 같은 차, 같은 운전자, 다른 운명입니다.`,
    (f) => `지금 두 교차로는 같은 교통량을 받고 있는데도 평균 ${f.sec}초 차이가 납니다. 교차로 설계가 중요하다는 걸 이보다 잘 보여 주기는 어렵습니다.`)],
  [12, (c) => (c.P.aggrPct >= 20 ? { pct: c.P.aggrPct } : null), L((f) => `현재 도로 위 운전자의 ${f.pct}%가 자신이 주인공이라고 믿고 있습니다. 나머지 운전자분들은 조연으로서 각별히 주의하시기 바랍니다.`)],
  [13, (c) => c.ringSignals(), L((f) => `지난 5분 동안 ${josa(f.junction, "을/를")} 빠져나가며 깜빡이를 켠 운전자는 ${f.n}명입니다. 나머지 분들도 언젠가는 켜 주시리라 믿습니다.`)],
  [14, (c) => (c.P.indicatorPct === 0 && c.has((s) => ringTypes.has(s.type)) ? {} : null), L(() => "현재 이 도시에서 깜빡이를 켜는 운전자는 한 명도 없습니다. 깜빡이 제조사들의 매출이 걱정됩니다.")],
  [15, (c) => c.weave(), L((f) => `${f.junction}의 위빙 구간이 혼잡합니다. 들어오는 차와 나가는 차가 서로 양보 없이 자리를 바꾸는 중입니다. 지켜보기에는 재미있습니다.`)],
  [16, (c) => (c.has((s) => s.type === "clover" || s.type === "cloverCD") ? {} : null), L(() => "클로버리프 이용자분들께 알립니다. 왼쪽으로 가시려면 오른쪽으로 세 번 도시면 됩니다. 교통 정보가 아니라 인생 조언일 수도 있습니다.")],
  [17, (c) => c.bothA(), L(() => "두 교차로 모두 한산합니다. 지금 이 도로를 달리는 운전자들은 오늘 하루치 운을 다 쓰고 있는 중입니다.")],
  [27, (c) => c.work(), L((f) => `${f.junction} 본선 ${f.n}차로가 공사 중입니다. 합류 지점에서는 한 대씩 번갈아 들어가 주세요. 지퍼처럼요.`)],
  [28, (c) => c.workJam(), L(() => "공사 구간 앞 정체가 이어지고 있습니다. 레미콘은 그와 상관없이 오늘도 성실하게 돌고 있습니다.")],
  [29, "ev", L((f) => `방금 ${f.junction}에서 한 운전자가 출구를 놓쳤습니다. 다음 나들목까지 갔다가 돌아오는 데 3분쯤 걸립니다. 내비게이션은 이미 경로를 다시 찾는 중입니다.`)],
  [30, (c) => (c.speed() >= 16 ? { n: c.speed() } : null), L((f) => `지금 이 도시의 시간은 ${f.n}배속으로 흐르고 있습니다. 운전자들은 아직 눈치채지 못했습니다.`)],
  [31, (c) => (c.running() ? null : {}), L(() => "시간이 멈췄습니다. 운전자들은 끝나지 않는 빨간불을 기다리는 중입니다. 저희 방송은 계속됩니다.")],
  [32, (c) => c.emptySignal(), L(() => "도로가 텅 비었습니다. 아무도 없는 교차로에서 빨간불을 지키는 운전자에게 경의를 표합니다.")],
  [33, (c) => (c.P.aggrPct === 0 ? {} : null), L(() => "현재 난폭 운전자는 한 명도 없습니다. 이 도시가 실존하지 않는다는 가장 확실한 증거입니다.")],
  [34, (c) => (c.leftHand() ? {} : null), L(() => "오늘은 좌측통행입니다. 영국, 일본, 호주 청취자분들께는 익숙한 풍경이겠습니다.")],
  [35, (c) => (c.P.heavyPct >= 15 ? { pct: c.P.heavyPct } : null), L((f) => `지금 도로의 ${f.pct}%는 버스와 화물차입니다. 승용차 운전자분들은 앞이 안 보이는 경험을 하고 계십니다.`)],
  [36, (c) => (c.has((s) => s.type === "turbo") ? {} : null), L(() => "터보 회전교차로에서는 들어가기 전에 고른 차로를 안에서 바꿀 수 없습니다. 인생의 선택도 대체로 그렇습니다.")],
  [37, (c) => (c.has((s) => s.type === "stop") ? {} : null), L(() => "신호등이 없는 교차로입니다. 운전자들은 서로 눈치를 보며 순서를 정합니다. 눈치도 엄연한 교통 제어 수단입니다.")],
  [38, (c) => (c.has((s) => s.type === "roundabout2") ? {} : null), L(() => "2차로 회전교차로 안쪽 차로에 계신 분들, 나가실 때는 바깥 차로를 한 번만 봐 주세요. 한 번이면 충분합니다.")],
  [39, (c) => (c.P.reactTime >= 2 ? { sec: c.P.reactTime.toFixed(1) } : null), L((f) => `지금 운전자들은 앞차가 출발한 뒤 ${f.sec}초 동안 생각합니다. 무엇을 생각하는지는 알려지지 않았습니다.`)],
];
// the general lines: [n, text, link?]
const GEN = [
  [18, "지금 듣고 계신 곳은 Arte Reverie FM, 교차로 두 개를 위한 유일한 라디오입니다."],
  [19, "청취자 여러분, 오늘도 안전 운전하세요. 이 시뮬레이터의 운전자들은 어차피 들을 수 없지만요."],
  [20, "이 교통 정보는 ARTE BANG™이 후원합니다. 아직 단종되지 않은 인간 개발자."],
  [21, "슬라이딩 퍼즐. 칸을 하나씩 밀어 순서를 되찾으세요. 단, 교차로에서는 하지 마세요."],
  [22, "소수 나선. 무작위처럼 보이는 것들에도 줄은 있습니다. 이 교차로의 대기열처럼요."],
  [23, "Arte Reverie의 EP 『Apple Pi』. 무리수로 만든 재즈. 끝나지 않을 것 같지만, 다행히 끝납니다."],
  [24, "오늘 Arte Reverie FM은 『Apple Pi』의 파이 재즈를 틀지 않습니다. 운전자들이 원주율 박자를 따라 브레이크를 밟기 시작했다는 민원이 들어왔기 때문입니다. 궁금하신 분은 직접 들어 보세요.", YT],
  [25, "Arte Reverie FM에서 나오는 곡은 모두 Arte Reverie가 직접 만들고 연주했습니다. 저작권료를 아끼려는 건 아닙니다. 아마도."],
  [26, "Arte Reverie는 이 사이트를 만든 Arte Bang이 음악을 할 때 쓰는 이름이라는 소문이 있습니다. 본인은 확인도 부인도 하지 않고 있습니다. 라디오 사장도 같은 사람이라는 소문이 있습니다."],
  [40, "방향지시등 세척제 ‘깜빡’. 깜빡이가 안 켜지는 건 더러워서가 아니지만, 일단 닦아 보세요."],
  [41, "경적 교정 센터. 한 번 누를 것을 세 번 누르시는 분, 상담받아 보세요."],
  [42, "날씨입니다. 이 도시는 오늘도 맑습니다. 사실 이 도시에는 날씨라는 게 없습니다."],
  [43, "Arte Reverie FM은 청취자 사연을 받지 않습니다. 받을 방법이 없기 때문입니다. 그래도 사연 코너는 있습니다."],
  [44, "잠시 후 정각을 알려 드리겠습니다. 이 도시의 시계는 시뮬레이션 시간이라, 정각이 언제인지는 아무도 모릅니다."],
  [45, "교통 상식입니다. 앞차와의 간격은 2초 이상이 기본입니다. 이 방송 자막 사이 간격보다는 넉넉하게 잡으세요."],
  [46, "지금 이 도로를 달리는 차는 모두 같은 운전 학원을 나왔습니다. 결과는 보시는 바와 같습니다."],
  [47, "이 도시의 운전자들은 모두 같은 공식으로 가속하고 같은 공식으로 멈춥니다. 개성이 없다는 지적에 대해 개발자 측은 답변을 거부했습니다."],
  [48, "화면 밖으로 나간 차들이 어디로 가는지 묻는 분이 많습니다. 저희도 궁금합니다."],
  [49, "이 도시에는 교통경찰이 없습니다. 그래서 빨간불은 전적으로 운전자의 양심에 맡겨져 있습니다. 결과는 각자 확인하시기 바랍니다."],
  [50, "이 도시의 차들은 기름을 넣지 않습니다. 주유소도 없습니다. 이 사실이 부럽다면 정상입니다."],
  [51, "지금 보고 계신 운전자들은 0.1초마다 생각을 새로 합니다. 웬만한 사람보다 생각이 많습니다."],
  [52, "화면을 확대하면 운전자 얼굴이 보일 것 같지만, 보이지 않습니다. 원래 없습니다."],
  [53, "Arte Reverie FM은 24시간 방송합니다. 정확히는 이 탭이 열려 있는 동안만 방송합니다."],
  [54, "동네 소식입니다. 3번가 빵집 소금빵이 오늘도 오전 11시에 다 팔렸습니다. 11시 1분에 도착하신 분들께 위로를 전합니다."],
  [55, "분실물 안내입니다. 어제 공원 벤치에서 왼쪽 장갑 한 짝이 발견됐습니다. 오른쪽 장갑을 갖고 계신 분은 방송국으로 연락 주세요. 누가 양쪽을 다 가져갈지는 가위바위보로 정합니다."],
  [56, "청취자 사연입니다. ‘옆집 아주머니가 매일 아침 베란다에서 노래를 부르시는데, 요즘 레퍼토리가 늘었습니다.’ 반가운 소식입니다. 신청곡은 받지 않으신다고 합니다."],
  [57, "오늘의 운세입니다. 오늘은 무엇을 해도 평소와 비슷하겠습니다. 행운의 숫자는 원주율 1000번째 자리입니다. 찾아보시는 건 자유입니다."],
  [58, "스포츠 소식입니다. 동네 조기축구회 경기가 3대 3으로 끝났습니다. 양 팀 모두 자기가 이긴 걸로 기억하고 있습니다."],
  [59, "생활 정보입니다. 냉장고 문을 열고 뭘 꺼내려 했는지 잊으셨다면, 문을 닫았다가 다시 열어 보세요. 효과는 보장하지 않습니다."],
  [60, "동네 고양이 소식입니다. 편의점 앞 치즈 고양이가 오늘도 같은 자리에서 잤습니다. 이 도시에서 가장 꾸준한 흐름입니다."],
  [61, "오늘의 요리입니다. 라면은 물이 끓은 뒤에 넣으세요. 오늘 이 방송이 드리는 정보 중 가장 확실한 정보입니다."],
  [62, "반가운 소식입니다. 윗집 강아지가 드디어 ‘앉아’를 배웠습니다. ‘기다려’는 아직입니다."],
  [63, "정정 보도입니다. 앞서 이 도시에 날씨가 없다고 말씀드렸는데, 다시 확인해 보니 사실이었습니다. 정정할 것이 없음을 알려 드립니다."],
  [64, "청취자 사연입니다. ‘회사 앞 신호등이 제가 도착할 때마다 빨간불로 바뀝니다. 저를 알아보는 걸까요?’ 확인해 보니 신호등은 청취자분을 모릅니다. 그냥 운이 없으신 겁니다."],
  [65, "생활 정보입니다. 휴대폰 충전기 선은 늘 침대에서 10센티미터 모자란 곳까지만 닿습니다. 과학자들은 아직 원인을 밝혀내지 못했습니다."],
  [66, "자기계발 세미나 ‘빨간불에서 성공하는 법’. 신호 대기 40초를 인생의 투자 기회로 바꾸세요. 수강료는 신호 위반 과태료보다 조금 비쌉니다."],
  [67, "길이 막히세요? 구독을 안 하셨기 때문입니다. 차로 구독 서비스 ‘레인패스’. 프리미엄 회원은 1차로, 무료 회원은 갓길을 이용하실 수 있습니다. 참고로 갓길 주행은 불법입니다."],
  [68, "언제나 당신 곁에, 미더운 손해보험. 사고가 나면 저희가 함께하겠습니다. 보험금을 청구하실 때는 연락이 잘 안 될 수 있습니다."],
  [69, "새로 나온 자동차 ‘디 오토 맥스 프로’. 바퀴가 네 개입니다. 경쟁사 차도 네 개입니다. 차이는 가격입니다."],
  [70, "시청 소식입니다. 시는 교통 체증을 해결하기 위해 교통 체증 대책 위원회를 만들었습니다. 그런데 위원들이 오는 길에 차가 막혀서, 첫 회의는 다음 주로 미뤄졌습니다."],
  [71, "교통사고 전문 법률사무소. 상대가 잘못했나요? 내가 잘못했나요? 상관없습니다. 저희는 일단 소송부터 겁니다."],
  [72, "‘교차로 뷰’ 아파트 분양 중. 창문을 열면 24시간 살아 숨 쉬는 도시의 소리가 들어옵니다. 대부분은 경적입니다."],
  [73, "인터넷 방송 소식입니다. 교차로 한가운데에서 생방송을 하던 한 방송인이 오늘 시청자 3명을 기록했습니다. 그중 두 명은 본인 계정입니다."],
  [74, "다이어트 보조제 ‘신호대기’. 빨간불을 만날 때마다 한 알씩. 출퇴근길이 막힐수록 살이 빠진다고 주장합니다. 근거는 없습니다."],
  [75, "운전 학원 ‘3일 완성’. 단 3일 만에 면허를 드립니다. 4일째부터는 각자 알아서 하세요."],
  [76, "시청 소식입니다. 시는 횡단보도 녹색 신호를 5초 늘리는 방안을 검토하고 있습니다. 검토에는 5년이 걸릴 예정입니다."],
  [77, "차량용 방향제 ‘새 차 냄새’. 10년 된 차에서도 새 차 냄새가 납니다. 차는 여전히 10년 됐습니다."],
  [78, "증권 소식입니다. 오늘도 교통 체증 관련주가 강세를 보였습니다. 전문가들은 ‘막힐 때는 막힌다’는 분석을 내놨습니다."],
];
// the long corner, between songs: ① an opening, ② the traffic news (each junction, then who is
// ahead), ③ one corner (a letter, a fact, an advert: in turn), ④ a closing
const OPEN = [
  "여기는 Arte Reverie FM, 신호 대기와 함께하는 라디오입니다.",
  "다시 Arte Reverie FM입니다. 노래 잘 들으셨나요? 한 곡 내내 한 칸도 못 가신 분들께는 진심으로 위로를 전합니다.",
  "Arte Reverie FM, 정각은 아니지만 교통 정보 시간입니다.",
  "Arte Reverie FM입니다. 노래가 끝났지만 신호는 아직 안 바뀌었습니다.",
  "다시 마이크 앞입니다. 지금 이 방송을 듣는 분들은 전부 같은 교차로 두 개에 갇혀 계십니다.",
  "Arte Reverie FM, 교차로에서 교차로로 전해 드리는 소식입니다.",
  "노래 한 곡 사이에 차 수십 대가 지나갔습니다. 몇 대는 아직도 기다리고 있습니다.",
  "여기는 Arte Reverie FM, 청취자 수는 교통량에 비례합니다.",
];
const CORNER = {
  letter: [
    "청취자 사연입니다. 한 청취자분이 보내 주셨습니다. ‘회전교차로에서 출구를 놓쳐 한 바퀴를 더 돌았는데, 그게 제 인생에서 가장 자유로운 순간이었습니다.’ 좋은 사연 감사합니다. 출구는 다음에 꼭 찾으시길 바랍니다.",
    "청취자 사연입니다. 한 청취자분이 물어 오셨습니다. ‘황색 신호는 서라는 건가요, 빨리 가라는 건가요?’ 법적으로는 전자입니다. 현실적으로는... 이하 답변을 생략하겠습니다.",
    "한 청취자분의 사연입니다. ‘공사 구간에서 끝까지 가서 끼어드는 차가 얄미워요.’ 놀라시겠지만 그게 맞는 방법입니다. 두 차로를 끝까지 쓰고 한 대씩 번갈아 들어가면 줄이 짧아집니다. 얄미운 건 별개입니다.",
    "한 청취자분의 사연입니다. ‘끼워 드렸는데 비상등을 안 켜 주셨습니다. 저는 아직도 그 차를 찾고 있습니다.’ 찾으시면 저희에게도 알려 주세요.",
    "한 청취자분의 사연입니다. ‘회전교차로에서 나갈 때 깜빡이를 켜야 하나요?’ 네, 나가기 전에 오른쪽 깜빡이를 켜시면 됩니다. 들어갈 때 켜시는 분은... 일단 마음만 받겠습니다.",
    "한 청취자분의 사연입니다. ‘내비가 경로를 일곱 번 재탐색했습니다. 저도 제 인생을 재탐색 중입니다.’ 응원합니다. 일단 다음 출구부터 찾으세요.",
  ],
  fact: [
    "오늘의 교통 상식입니다. 세계 최초의 신호등은 1868년 런던에 세워졌고, 한 달도 안 돼 폭발했습니다. 오늘날의 신호등은 폭발하지 않습니다. 대신 운전자가 폭발합니다.",
    "오늘의 교통 상식입니다. 네 갈래 교차로의 상충점은 32개, 회전교차로는 8개입니다. 숫자가 작을수록 좋은, 몇 안 되는 경우입니다.",
    "오늘의 교통 상식입니다. 2008년 일본에서 원형 트랙에 차 22대를 같은 속도로 달리게 하는 실험을 했습니다. 병목이 없는데도 정체가 저절로 생겼습니다. 아무 이유 없이 막히는 길은 실제로 있습니다.",
    "오늘의 교통 상식입니다. 정체는 차와 반대 방향으로, 뒤쪽으로 퍼져 나갑니다. 앞에서 생긴 정체가 몇 분 뒤 수 킬로미터 뒤의 차를 세웁니다.",
    "오늘의 교통 상식입니다. 미국 택배 회사 UPS는 경로를 짤 때 좌회전을 거의 넣지 않습니다. 반대편 차를 기다리는 시간이 아깝기 때문입니다. 우측통행 나라 기준입니다.",
    "오늘의 교통 상식입니다. 영국 스윈던에는 큰 회전교차로 안에 작은 회전교차로 다섯 개가 들어 있는 ‘매직 라운드어바웃’이 있습니다. 1972년부터 지금까지 잘 돌아가고 있습니다. 운전자들도 대체로 잘 돌아 나옵니다.",
  ],
  ad: [   // (in this order, in turn: every second one is ours)
    ["광고입니다. Arte Reverie의 EP 『Apple Pi』. 원주율의 자릿수를 따라 연주하는 재즈, 피보나치 수열이 되풀이되는 주기(피사노 주기)로 짠 오케스트라. 수학은 보통 시험지 위에서 끝나지만, 이 EP에서는 음악이 됩니다. 원주율은 끝이 없지만, 이 EP는 6분 만에 끝납니다. 지금 스포티파이와 애플 뮤직에서 만나 보세요.",
      [["Spotify", "https://open.spotify.com/album/7Lpae5sPhMB0nqQhcPxOJh"], ["Apple Music", "https://music.apple.com/kr/album/apple-pi-ep/1855976693"]]],
    ["광고입니다. 깜빡이를 켰는데 아무도 안 끼워 줬다면? 깜빡이 보험이 마음의 상처를 보상해 드립니다. 단, 깜빡이를 실제로 켰다는 증거가 필요합니다. 지금까지 보상 건수 0건."],
    ["광고입니다. ARTE BANG™. 코드는 대체로 AI가 짭니다. 기획도, 디자인도, 코드 리뷰도 사람이 합니다. 아마도. 지금 바로 메인 페이지 맨 아래에서 만나 보세요."],
    ["광고입니다. 3주 완성 끼어들기 학원. 수강생 후기: ‘이제 비상등을 켤 일이 없어요. 아무도 안 끼워 주거든요.’ 환불은 합류에 성공하신 분께만 해 드립니다."],
  ],
};
const CLOSE = [
  (t) => `그럼 다음 곡 들려 드리겠습니다. Arte Reverie, ‘${t}’.`,
  () => "다음 교통 정보는 대기열이 줄어들면 전해 드리겠습니다. 아마 그럴 일은 없겠지만요.",
  () => "지금까지 Arte Reverie FM이었습니다. 신호가 바뀌면 출발하세요. 아니, 바뀌기 전에 출발하지는 마세요.",
  (t) => `다음 곡은 ‘${t}’입니다. 이 곡이 끝나기 전에 신호가 바뀌기를 빕니다.`,
  () => "마이크는 여기까지. 교차로는 계속됩니다.",
  (t) => `다음 곡 ‘${t}’ 이어집니다. 앞차와의 간격은 노래 한 마디 정도로 유지해 주세요.`,
  () => "다음 소식은 다음 곡이 끝나면 전해 드리겠습니다. 그때까지 깜빡이를 잊지 마세요.",
  () => "Arte Reverie FM은 여러분이 출발하는 그 순간까지 함께합니다. 출발하면 볼륨을 줄여 주세요.",
];
// what stands in the empty ticker, every other time (the slogan between): advice for a first visit.
// [text, shown when (sims) => ...]
const TIPS = [
  ["초보 청취자분께: 두 교차로에는 같은 차가 같은 순간에 도착합니다. 차이는 전부 교차로 탓입니다."],
  ["권고 사항: 차가 적을 때는 처리량이 똑같습니다. 그럴 땐 평균 지연을 보세요."],
  ["권고 사항: 교통량을 끝까지 올려 보세요. 어느 쪽이 먼저 무너지는지가 오늘의 뉴스입니다."],
  ["권고 사항: 사고 확률을 올려 보세요. 아차사고로 끝나지 않는 날도 있습니다."],
  ["권고 사항: 신호 교차로의 고정 주기를 바꿔 보세요. 주기가 길면 한 번에 많이 보내지만, 그만큼 오래 기다립니다.",
    (sims) => sims.some((s) => s.net.signalised && !s.net.interchange)],
  ["권고 사항: 통행 방향을 바꾸면 영국·일본식이 됩니다. 회전교차로도 반대로 돕니다."],
  ["권고 사항: 입체교차로에서 고속도로 공사를 켜 보세요. 차들이 한 대씩 번갈아 합류합니다.",
    (sims) => sims.some((s) => s.net.interchange)],
  ["2차로 회전교차로는 1차로보다 많이 받지만, 출구에서 안쪽 차와 바깥 차가 엇갈립니다. 아차사고 수를 비교해 보세요."],
  ["회전교차로에서는 안에 있는 차가 먼저입니다. 들어가는 차는 기다리세요."],
  ["황색 신호는 ‘서라’입니다. 이 방송국은 그렇게 믿습니다."],
  ["권고 사항: 아래로 내리면 설명서가 있습니다. 라디오보다 길지만, 라디오보다 정확합니다."],
];
// ---- English. Same numbers, same variants in the same order, same corners and tips as the Korean.
const JN_EN = { signal: "signalised junction", signal2: "two-lane signalised junction", signal3: "three-lane signalised junction", stop: "priority junction",
  roundabout: "single-lane roundabout", roundabout2: "two-lane roundabout", turbo: "turbo roundabout", diamond: "diamond interchange",
  diamondStop: "stop-sign diamond", diamondRbt: "roundabout diamond", clover: "cloverleaf", cloverCD: "cloverleaf with C-D roads" };
const EN = {
  1: L((f) => `A crash at the ${f.panel} ${f.junction}. The two drivers are now debating whose fault it was. No conclusion is expected.`),
  2: L((f) => (f.ic ? `Traffic at the ${f.panel} ${f.junction} has officially collapsed. In plain English: it's a mess.`
      : `Traffic at the ${f.panel} ${f.junction} has officially collapsed. Engineers call it LOS F. The rest of us call it a mess.`),
    (f) => `The queues at the ${f.panel} ${f.junction} keep growing. Drivers joining now are advised to pack a snack.`,
    (f) => `Breaking news: the ${f.panel} ${f.junction} has run out of capacity. More cars are coming in than going out. Mathematically, that's not good news.`),
  3: L((f) => `The jam at the ${f.junction} is now ${f.min} minutes old. There are three ways out: less traffic, a different junction, or switching off this radio.`),
  4: L((f) => `A near miss just now at the ${f.panel} ${f.junction}. Nobody was hurt. The blood pressure of the driver who honked has not been checked.`,
    (f) => `Two cars just passed very, very close at the ${f.panel} ${f.junction}. Both drivers now know each other's number plates by heart.`,
    (f) => `A near miss at the ${f.panel} ${f.junction}. Luckily, once again, it stayed a near miss.`),
  5: L((f) => `${f.n} near misses at the ${f.panel} ${f.junction} in the last five minutes. The drivers there are getting to know each other very closely.`),
  6: L((f) => `At the ${f.panel} signalised junction, a driver just read a red light as "basically amber". We respect freedom of interpretation. The law doesn't.`,
    (f) => `A car just went straight through a red at the ${f.panel} signalised junction. The driver insists it was still orange.`,
    (f) => `News from the ${f.panel} signalised junction: a driver trusted their gut over the lights. This time the gut got lucky.`),
  7: L((f) => `A car is stuck in the middle of the ${f.panel} junction. Why it went in with the way ahead blocked, not even the driver can explain.`,
    (f) => `A car is trapped in the middle of the ${f.panel} junction. It felt very confident going in.`,
    (f) => `Box-blocking update: a car standing inside the ${f.panel} junction is now blocking every direction. Nobody wants the lights to change more than its driver.`),
  8: L((f) => `Traffic update: ${f.n} cars are queuing on the ${f.arm} approach to the ${f.panel} ${f.junction}. For everyone in that queue, we'll play this song one more time.`,
    (f) => `Traffic update: ${f.n} cars in the queue on the ${f.arm} approach to the ${f.panel} ${f.junction}. To the driver at the very back: we don't know what's going on up front either.`,
    (f) => `${f.n} cars waiting on the ${f.arm} approach to the ${f.panel} ${f.junction}. A real sense of community is already growing in the queue.`),
  9: L((f) => `The queue on the ${f.arm} approach to the ${f.panel} ${f.junction} is now over ${f.n} cars. Whoever just joined the back should get a look at the junction by the end of this song.`),
  10: L((f) => `The report cards are in: the ${f.left} junction gets ${f.los0}, the ${f.right} one gets ${f.los1}. No parent-teacher meeting will be arranged.`),
  11: L((f) => `The two junctions are now ${f.sec} seconds apart in average delay. It won't change anyone's life, but try telling the drivers that.`,
    (f) => `The gap in average delay has grown to ${f.sec} seconds. Same cars, same drivers, different fates.`,
    (f) => `Both junctions get exactly the same traffic, yet they're ${f.sec} seconds apart on average. Hard to show more clearly that junction design matters.`),
  12: L((f) => `${f.pct}% of the drivers on the road right now believe they are the main character. Everyone else, please take extra care as supporting cast.`),
  13: L((f) => `In the last five minutes, ${f.n} drivers signalled as they left the ${f.junction}. We trust the rest will get round to it one day.`),
  14: L(() => "Not a single driver in this city uses their indicators right now. Our thoughts are with the indicator manufacturers."),
  15: L((f) => `The weaving section at the ${f.junction} is busy. Cars coming in and cars going out are swapping places with no give and take. Great to watch, though.`),
  16: L(() => "A note for cloverleaf users: to go left, turn right three times. That may be life advice rather than traffic news."),
  17: L(() => "Both junctions are quiet. Anyone driving right now is using up their whole day's luck."),
  27: L((f) => `${f.n === 1 ? "One lane" : `${f.n} lanes`} of the main road at the ${f.junction} ${f.n === 1 ? "is" : "are"} closed for roadworks. Please merge one by one at the end. Like a zip.`),
  28: L(() => "The queue before the roadworks goes on. The cement mixer, meanwhile, keeps turning as diligently as ever."),
  29: L((f) => `A driver just missed their exit at the ${f.junction}. Going to the next junction and back takes about three minutes. The satnav is already recalculating.`),
  30: L((f) => `Time in this city is now running at ${f.n} times normal speed. The drivers haven't noticed yet.`),
  31: L(() => "Time has stopped. The drivers are waiting at a red light that will never end. This broadcast, however, goes on."),
  32: L(() => "The roads are empty. Our respect to the driver waiting at a red light at an empty junction."),
  33: L(() => "There are no aggressive drivers on the road right now. The surest sign that this city isn't real."),
  34: L(() => "Today we're driving on the left. A familiar view for our listeners in the UK, Japan and Australia."),
  35: L((f) => `${f.pct}% of the traffic right now is buses and lorries. Car drivers are enjoying a lovely view of the back of a truck.`),
  36: L(() => "On a turbo roundabout, the lane you pick before you go in is the lane you stay in. Life's choices tend to work the same way."),
  37: L(() => "No traffic lights at this junction. Drivers work out the order by reading each other. Reading the room is a perfectly valid form of traffic control."),
  38: L(() => "To everyone in the inner lane of the two-lane roundabout: as you leave, please check the outer lane once. Just once is enough."),
  39: L((f) => `Drivers right now take ${f.sec} seconds to think after the car in front moves off. What they think about remains unknown.`),
};
const GEN_EN = {
  18: "You're listening to Arte Reverie FM, the only radio station for two junctions.",
  19: "Drive safely today, listeners. Not that the drivers in this simulator can hear us.",
  20: "This traffic news is brought to you by ARTE BANG™. A human developer, not yet discontinued.",
  21: "Sliding puzzles. Slide one tile at a time and bring back the order. Just don't try it at a junction.",
  22: "Prime spirals. Even things that look random fall into lines. Like the queues at this junction.",
  23: "Apple Pi, the EP by Arte Reverie. Jazz made from an irrational number. It sounds like it will never end, but luckily it does.",
  24: "Today Arte Reverie FM won't be playing the pi jazz from Apple Pi. We had complaints that drivers had started braking in time with the digits of pi. Curious? Listen for yourself.",
  25: "Every song on Arte Reverie FM was written and played by Arte Reverie. It isn't to save on royalties. Probably.",
  26: "Rumour has it that Arte Reverie is the name Arte Bang, who made this site, uses for his music. He neither confirms nor denies it. Rumour also has it that the station's owner is the same person.",
  40: "Blink, the indicator cleaner. Dirt isn't why your indicators never come on, but give them a wipe anyway.",
  41: "The Horn Correction Centre. Do you press three times when once would do? Come and talk to us.",
  42: "The weather: sunny again in this city. Actually, this city doesn't have weather.",
  43: "Arte Reverie FM doesn't take letters from listeners. There's no way to send them. We have a letters corner anyway.",
  44: "We'll give you the time signal shortly. The clocks in this city run on simulation time, so nobody knows when the hour is.",
  45: "Traffic tip: stay at least two seconds behind the car in front. More than the gap between these subtitles, please.",
  46: "Every car on this road went to the same driving school. You can see the results for yourself.",
  47: "Every driver in this city speeds up with the same formula and stops with the same formula. Asked about the lack of personality, the developer declined to comment.",
  48: "Many of you ask where the cars go once they leave the screen. We'd like to know too.",
  49: "There are no traffic police in this city, so red lights are left entirely to drivers' consciences. Check the results for yourself.",
  50: "Cars in this city never need fuel. There are no petrol stations either. If that makes you jealous, you're perfectly normal.",
  51: "The drivers you're watching rethink everything every tenth of a second. That's more thinking than most people do.",
  52: "Zoom in and you'd expect to see the drivers' faces. You won't. They never had any.",
  53: "Arte Reverie FM is on air 24 hours a day. Strictly speaking, as long as this tab is open.",
  54: "Local news: the salt bread at the bakery on Third Street sold out at 11 a.m. again today. Our sympathy to everyone who arrived at 11:01.",
  55: "Lost and found: a left glove was found on a park bench yesterday. If you have the right one, please contact the station. Who keeps the pair will be settled by rock, paper, scissors.",
  56: "A letter from a listener: 'The lady next door sings on her balcony every morning, and lately her repertoire has grown.' Lovely news. She doesn't take requests.",
  57: "Today's horoscope: whatever you do today will go much as usual. Your lucky number is the 1000th digit of pi. Feel free to look it up.",
  58: "Sports news: the Sunday league match ended 3–3. Both teams remember winning.",
  59: "Life tip: if you've opened the fridge and forgotten what you wanted, close the door and open it again. Results not guaranteed.",
  60: "Neighbourhood cat news: the ginger cat outside the corner shop slept in the same spot again today. The steadiest flow in the city.",
  61: "Today's cooking: put the noodles in after the water boils. The most reliable information on this programme today.",
  62: "Good news: the dog upstairs has finally learnt 'sit'. 'Stay' is still a work in progress.",
  63: "A correction: earlier we said this city has no weather. We've checked again, and it's true. There is nothing to correct.",
  64: "A letter from a listener: 'The lights outside my office turn red every time I arrive. Do they recognise me?' We checked. The lights don't know you. You're just unlucky.",
  65: "Life tip: a phone charger cable always stops exactly ten centimetres short of the bed. Scientists have yet to find out why.",
  66: "The seminar 'How to Succeed at a Red Light'. Turn your 40-second wait into an investment in your future. Fees only slightly higher than a red-light fine.",
  67: "Stuck in traffic? That's because you haven't subscribed. LanePass, the lane subscription service. Premium members get the fast lane, free members get the hard shoulder. Driving on the hard shoulder is illegal, by the way.",
  68: "Always by your side: Trusty Insurance. If you have an accident, we'll be right there with you. When you make a claim, we may be hard to reach.",
  69: "The new Auto Max Pro. It has four wheels. The competition's car also has four. The difference is the price.",
  70: "News from City Hall: to tackle congestion, the city has set up a Congestion Committee. Its members got stuck in traffic on the way, so the first meeting has been moved to next week.",
  71: "Road accident lawyers. Was it their fault? Was it yours? Doesn't matter. We sue first.",
  72: "Now selling: Junction View apartments. Open the window and hear the city breathing 24 hours a day. Mostly horns.",
  73: "Streaming news: a streamer broadcasting live from the middle of a junction hit three viewers today. Two of them were his own accounts.",
  74: "Red Light, the diet supplement. One pill at every red light. Claims you'll lose more weight the worse your commute. No evidence whatsoever.",
  75: "Licence in 3 Days driving school. We get you your licence in just three days. From day four, you're on your own.",
  76: "News from City Hall: the city is considering giving pedestrian crossings five more seconds of green. The review is expected to take five years.",
  77: "New Car Smell, the car air freshener. Your ten-year-old car will smell brand new. It will still be ten years old.",
  78: "Market news: congestion stocks were up again today. Analysts concluded that when it's jammed, it's jammed.",
};
const OPEN_EN = [
  "This is Arte Reverie FM, the radio that keeps you company at the lights.",
  "Back on Arte Reverie FM. Enjoy the song? If you didn't move an inch the whole way through, you have our sincere sympathy.",
  "Arte Reverie FM. It isn't the top of the hour, but it's time for the traffic news.",
  "Arte Reverie FM. The song is over, but the lights still haven't changed.",
  "Back at the mic. Everyone listening right now is stuck in the same two junctions.",
  "Arte Reverie FM, bringing you the news from junction to junction.",
  "Dozens of cars got through during that song. A few are still waiting.",
  "This is Arte Reverie FM, where the audience grows with the traffic.",
];
const CORNER_EN = {
  letter: [
    "A letter from a listener: 'I missed my exit on a roundabout and went round one more time. It was the freest moment of my life.' Thank you for that. We hope you find your exit next time.",
    "A listener asks: 'Does an amber light mean stop, or hurry up?' Legally, the first. In practice... we'll leave it there.",
    "A letter from a listener: 'I can't stand drivers who go right to the end of the closed lane at roadworks and then cut in.' This may surprise you, but that's the right way. Using both lanes to the end and taking turns makes the queue shorter. Whether it's annoying is a separate question.",
    "A letter from a listener: 'I let a car in and it didn't even wave a thank-you. I'm still looking for that car.' If you find it, let us know too.",
    "A listener asks: 'Should I signal when I leave a roundabout?' Yes, signal just before your exit. To those who signal on the way in: we appreciate the thought.",
    "A letter from a listener: 'My satnav recalculated the route seven times. I'm recalculating my life too.' We're rooting for you. Start with the next exit.",
  ],
  fact: [
    "Today's traffic fact: the world's first traffic light went up in London in 1868 and exploded within a month. Today's traffic lights don't explode. The drivers do.",
    "Today's traffic fact: a four-way junction has 32 conflict points, a roundabout only 8. One of the few cases where a smaller number is better.",
    "Today's traffic fact: in 2008, researchers in Japan had 22 cars drive round a circular track at the same speed. With no bottleneck at all, a jam formed by itself. Jams out of nowhere are real.",
    "Today's traffic fact: a jam travels backwards, against the traffic. A jam that starts up ahead can stop cars several kilometres behind a few minutes later.",
    "Today's traffic fact: UPS, the American delivery company, plans its routes with hardly any left turns, because waiting for oncoming traffic wastes time. That's in countries that drive on the right.",
    "Today's traffic fact: Swindon in England has the Magic Roundabout, five small roundabouts inside one big one. It has been working since 1972. Most drivers make it out, too.",
  ],
  ad: [
    "An advert: Apple Pi, the EP by Arte Reverie. Jazz that follows the digits of pi, and an orchestra built on the cycle in which the Fibonacci numbers repeat (the Pisano period). Maths usually ends on the exam paper. On this EP it becomes music. Pi never ends, but this EP is over in six minutes. Find it now on Spotify and Apple Music.",
    "An advert: you signalled, and nobody let you in? Indicator Insurance compensates you for the emotional damage. Proof that you actually signalled is required. Claims paid to date: zero.",
    "An advert: ARTE BANG™. AI writes most of the code. The planning, the design and the code review are done by a human. Probably. Find it now at the very bottom of the main page.",
    "An advert: the Merge in 3 Weeks driving academy. A student writes: 'I never have to say thank you any more. Nobody lets me in.' Refunds only for students who manage to merge.",
  ],
};
const CLOSE_EN = [
  (t) => `And now the next song: Arte Reverie, '${t}'.`,
  () => "We'll bring you the next traffic update when the queues get shorter. Which may be never.",
  () => "That was Arte Reverie FM. Move off when the lights change. Not before they change, please.",
  (t) => `Next up: '${t}'. Let's hope the lights change before it ends.`,
  () => "That's it from the mic. The junctions carry on.",
  (t) => `'${t}' is coming up next. Please stay about one bar of music behind the car in front.`,
  () => "More news after the next song. Until then, don't forget your indicators.",
  () => "Arte Reverie FM is with you right up to the moment you move off. When you do, please turn the volume down.",
];
const TIPS_EN = [
  "For new listeners: the same cars arrive at both junctions at the same moment. Every difference is down to the junction.",
  "Tip: when traffic is light, both sides get the same throughput. Look at the average delay instead.",
  "Tip: turn the traffic all the way up. Which side breaks first is today's news.",
  "Tip: raise the crash chance. Some days don't end with a near miss.",
  "Tip: change the fixed cycle of the signalised junction. A long cycle sends many cars at once, but everyone waits longer.",
  "Tip: switch the driving side to drive like the UK or Japan. Roundabouts turn the other way, too.",
  "Tip: on an interchange, turn on the motorway roadworks. Cars take turns to merge, one by one.",
  "A two-lane roundabout takes more cars than a single-lane one, but inner and outer cars cross at the exits. Compare the near misses.",
  "On a roundabout, the car already inside goes first. Cars coming in wait.",
  "Amber means 'stop'. This station believes so.",
  "Tip: scroll down for the manual. Longer than this radio, but more accurate.",
];
// the traffic news in the long corner
const NEWS = {
  ko: {
    lead: (i) => (i === 0 ? "먼저" : "이어서"),
    still: (l, s, j) => `${l} ${s} ${josa(j, "은/는")} 지금 완전히 멈춰 있습니다. 한 대도 빠져나가지 못하고, 기다린 시간만 쌓이고 있습니다.`,
    early: (l, s, j) => `${l} ${s} ${josa(j, "은/는")} 아직 집계 중입니다.`,
    stat: (l, s, j, n, d, los) => `${l} ${s} ${j}입니다. 한 시간에 ${n}대를 내보내고 있고, 평균 지연은 ${d}초${los ? `, 성적은 ${los}` : ""}입니다.`,
    both: "두 교차로 모두 멈춰 있습니다. 이번 시간은 승자가 없습니다.",
    walkover: (s, j) => `이번 시간의 승자는 ${s} ${j}입니다. 상대가 멈춰 있어서 기권승입니다.`,
    win: (s, j) => `이번 시간의 승자는 ${s} ${j}입니다. 반대편 이용자분들께는 위로의 말씀을 전합니다.`,
    close: "두 교차로가 접전 중입니다. 운전자들에게는 아무 의미 없는 접전입니다.",
  },
  en: {
    lead: (i) => (i === 0 ? "First," : "Next,"),
    still: (l, s, j) => `${l} the ${s} ${j} is at a complete standstill. Not a single car is getting out, and the waiting just keeps piling up.`,
    early: (l, s, j) => `${l} the ${s} ${j}: we're still counting.`,
    stat: (l, s, j, n, d, los) => `${l} the ${s} ${j}. It's letting out ${n} cars an hour, with an average delay of ${d} seconds${los ? `, grade ${los}` : ""}.`,
    both: "Both junctions are at a standstill. No winner this hour.",
    walkover: (s, j) => `This hour's winner is the ${s} ${j}. A walkover: the other one isn't moving.`,
    win: (s, j) => `This hour's winner is the ${s} ${j}. Our condolences to everyone on the other side.`,
    close: "The two junctions are neck and neck. A contest that means nothing to the drivers.",
  },
};
// the short adverts: ours and the made-up ones take turns
const OURS = new Set([20, 21, 22, 23, 24]);
const pick = (a) => a[Math.floor(Math.random() * a.length)];
// (dealt like a deck: none again until all have come)
function deal(decks, key, n) {
  if (!decks[key]?.length) decks[key] = shuffled([...Array(n).keys()]);
  return decks[key].pop();
}
const shuffled = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

export class Announcer {
  // host: { P, radio, junction(type), arm(sim, a), side(i), los(sim), speed(), running(), leftHand() }
  constructor(host) {
    this.h = host; this.log = [[], []]; this.queue = []; this.lastKind = {}; this.count = 0; this.sinceEvent = 9;
    this.used = new Map(); this.deck = []; this.sinceAd = 9; this.saidWeather = false; this.variantDeck = new Map();
    this.jam = [{ since: -1, hist: [] }, { since: -1, hist: [] }]; this.stuck = [new Map(), new Map()]; this.missed = [0, 0]; this.lastScan = 0;
  }
  reset() { this.queue = []; this.count = 0; }
  en() { return this.h.lang?.() === "en"; }
  // an event from panel i's simulation (as drained each frame)
  event(i, e, simTime) {
    if (e.kind !== "crash" && e.kind !== "nearMiss" && e.kind !== "redRun") return;
    if (simTime < (this.timeOf?.[i] ?? 0)) { this.forget(i); this.timeOf[i] = simTime; }   // (started again)
    this.log[i].push({ kind: e.kind, t: simTime });
    if (this.log[i].length > 200) this.log[i].splice(0, 100);
    this.urgent(e.kind, i);
  }
  urgent(kind, i) {
    const now = performance.now() / 1000;
    if (this.queue.some((q) => q.kind === kind)) return;
    this.queue.push({ kind, i, at: now });
  }
  // the states that take a while to see (once a second): a jam taking hold, a car stuck in the box,
  // a missed exit
  scan(sims) {
    sims.forEach((sim, i) => {
      // a new simulation in this panel (another junction, or started again): forget the old one
      if (this.simOf?.[i] !== sim || sim.time < (this.timeOf?.[i] ?? 0)) this.forget(i);
      (this.simOf ??= [])[i] = sim; (this.timeOf ??= [])[i] = sim.time;
      const J = this.jam[i], w = sim.waitingTotal(), t = sim.time;
      if (!J.hist.length || t < J.hist[J.hist.length - 1][0]) J.hist = [];
      if (!J.hist.length || t - J.hist[J.hist.length - 1][0] >= 10) J.hist.push([t, w]);
      while (J.hist.length && t - J.hist[0][0] > 130) J.hist.shift();
      const grow = J.hist.length > 6 ? w - J.hist[0][1] : 0;
      if (J.since < 0 && w >= 30 && grow >= 10) { J.since = t; this.urgent("collapse", i); }
      else if (J.since >= 0 && (w < 15 || t < J.since)) J.since = -1;
      const m = sim.counts.missedExit || 0;
      if (m > this.missed[i]) this.urgent("missed", i);
      this.missed[i] = m;
      if (sim.net.signalised && !sim.net.interchange) {   // stuck in the box: on the inside of a signalised junction for 10 s
        const S = this.stuck[i];
        for (const V of sim.veh) {
          const Ln = sim.net.lanes[V.route[V.ri]];
          if (Ln.internal && V.v < 0.3) { const s0 = S.get(V.id); if (s0 === undefined) S.set(V.id, t); else if (s0 >= 0 && t - s0 > 10) { S.set(V.id, -1); this.urgent("boxed", i); } }
          else if (S.has(V.id) && S.get(V.id) >= 0) S.delete(V.id);
        }
        if (S.size > 300) S.clear();
      }
    });
  }
  forget(i) {
    this.log[i] = []; this.jam[i] = { since: -1, hist: [] }; this.stuck[i] = new Map(); this.missed[i] = 0;
    this.queue = this.queue.filter((q) => q.i !== i);
  }
  tick(sims) {
    const now = performance.now() / 1000;
    if (now - this.lastScan > 1) { this.lastScan = now; this.scan(sims); }
  }
  // the helpers the tests use
  ctx(sims) {
    const H = this.h, me = this;
    const fill = (i, extra = {}) => ({ panel: H.side(i), junction: me.jname(sims[i].type), ic: sims[i].net.interchange, ...extra });
    return {
      P: H.P, speed: H.speed, running: H.running, leftHand: H.leftHand, fill,
      has: (f) => sims.some(f),
      longJam: () => {
        for (let i = 0; i < sims.length; i++) { const J = me.jam[i]; if (J.since >= 0 && sims[i].time - J.since >= 600) return fill(i, { min: Math.floor((sims[i].time - J.since) / 60) }); }
        return null;
      },
      manyNear: () => {
        for (let i = 0; i < sims.length; i++) { const n = me.log[i].filter((e) => e.kind === "nearMiss" && e.t <= sims[i].time && sims[i].time - e.t <= 300).length; if (n >= 5) return fill(i, { n }); }
        return null;
      },
      queue: (lo, hi = Infinity) => {
        let best = null;
        sims.forEach((s, i) => s.queueNow.forEach((q, a) => { if (q >= lo && q < hi && (!best || q > best.n)) best = fill(i, { arm: H.arm(s, a), n: q }); }));
        return best;
      },
      losGap: () => {
        const Ls = sims.map((s) => H.los(s));
        if (Ls.some((x) => !x)) return null;
        return Math.abs(Ls[0].charCodeAt(0) - Ls[1].charCodeAt(0)) >= 2 ? { left: H.side(0), right: H.side(1), los0: Ls[0], los1: Ls[1] } : null;
      },
      delayGap: () => {
        if (sims.some((s) => s.time < 60 || !s.served)) return null;
        const d = Math.abs(sims[0].meanDelay() - sims[1].meanDelay());
        return d >= 10 ? { sec: d.toFixed(0) } : null;
      },
      ringSignals: () => {
        if (H.P.indicatorPct <= 0) return null;
        const i = sims.findIndex((s) => ringTypes.has(s.type));
        if (i < 0 || sims[i].time < 60) return null;
        return fill(i, { n: Math.round((sims[i].flow() / 12) * (1 - H.P.aggrPct / 100) * H.P.indicatorPct / 100) });
      },
      weave: () => { const i = sims.findIndex((s) => s.weaveDens && Math.max(...s.weaveDens) >= 35); return i < 0 ? null : fill(i); },
      bothA: () => { const Ls = sims.map((s) => H.los(s)); return Ls.every((x) => x === "A") ? {} : null; },
      work: () => { const i = sims.findIndex((s) => s.net.workLevel > 0); return i < 0 ? null : fill(i, { n: sims[i].net.workLevel }); },
      workJam: () => (sims.some((s, i) => s.net.workLevel > 0 && (me.jam[i].since >= 0 || s.waitingTotal() >= 30)) ? {} : null),
      emptySignal: () => (H.P.demand.reduce((a, b) => a + b, 0) / 4 <= 150 && sims.some((s) => s.net.signalised && !s.net.interchange) ? {} : null),
    };
  }
  jname(type) { return this.en() ? JN_EN[type] : this.h.junction(type); }
  // the variants of a situational line n, in the language on screen
  lines(n, ko) { return this.en() ? EN[n] : ko; }
  variant(n, k) {   // (the variants of line n, dealt like a deck)
    let d = this.variantDeck.get(n);
    if (!d || !d.length) { d = shuffled([...Array(k).keys()]); this.variantDeck.set(n, d); }
    return d.pop();
  }
  // the next line for the ticker: { n, text, link }
  next(sims) {
    const now = performance.now() / 1000, c = this.ctx(sims);
    this.count++;
    // an event (not two in a row, not the same kind within a minute; stale ones dropped)
    this.queue = this.queue.filter((q) => now - q.at < 40 && now - (this.lastKind[q.kind] ?? -1e9) >= 120);
    this.sinceEvent = (this.sinceEvent ?? 9) + 1;
    if (this.queue.length && this.sinceEvent >= 3) {
      const q = this.queue.shift(), n = EVENTS[q.kind], line = KO.find((l) => l[0] === n);
      this.lastKind[q.kind] = now; this.sinceEvent = 0;
      const k = this.variant(n, line[2].length);
      return this.say(n, this.lines(n, line[2])[k](c.fill(q.i)), null, k);
    }
    // every third line: what the junctions are doing now (the one told least so far)
    if (this.count % 3 === 0) {
      let best = null;
      for (const [n, test, vs] of KO) {
        if (test === "ev") continue;
        const f = test(c);
        if (!f) continue;
        const u = this.used.get(n) || 0;
        if (!best || u < best.u) best = { n, f, vs, u };
      }
      if (best) { const k = this.variant(best.n, best.vs.length); return this.say(best.n, this.lines(best.n, best.vs)[k](best.f), null, k); }
    }
    // a general line, dealt like a deck
    for (let tries = 0; tries < GEN.length * 2; tries++) {
      if (!this.deck.length) this.deck = shuffled(GEN.map((g) => g[0]));
      const n = this.deck.pop();
      if (ADS.has(n) && this.sinceAd < 3) { this.deck.unshift(n); continue; }   // (an advert waits its turn)
      if (n === 63 && !this.saidWeather) { this.deck.unshift(n); continue; }    // (the correction comes after the weather)
      if (ADS.has(n)) {   // (the turn of an advert: ours and the made-up ones take turns)
        const ours = (this.oursTurn = !this.oursTurn), pool = [...ADS].filter((a) => OURS.has(a) === ours);
        const a = pool[deal(this.decks ??= {}, ours ? "ours" : "theirs", pool.length)], g = GEN.find((x) => x[0] === a);
        return this.say(a, this.en() ? GEN_EN[a] : g[1], g[2], 0);
      }
      const g = GEN.find((x) => x[0] === n);
      return this.say(n, this.en() ? GEN_EN[n] : g[1], g[2], 0);
    }
    return this.say(18, this.en() ? GEN_EN[18] : GEN[0][1], null, 0);
  }
  // the long corner's lines, in order: [{ text, links: [[label, href]] }]
  corner(sims, title) {
    const H = this.h, D = (this.decks ??= {}), E = this.en(), N = NEWS[E ? "en" : "ko"];
    const out = [{ text: (E ? OPEN_EN : OPEN)[deal(D, "open", OPEN.length)] }];
    sims.forEach((s, i) => {
      const l = N.lead(i), j = this.jname(s.type), sd = H.side(i);
      if (s.standstill()) { out.push({ text: N.still(l, sd, j) }); return; }
      if (s.time < 60 || !s.served) { out.push({ text: N.early(l, sd, j) }); return; }
      out.push({ text: N.stat(l, sd, j, s.flow().toFixed(0), s.meanDelay().toFixed(1), H.los(s)) });
    });
    const still = sims.map((s) => s.standstill());
    if (still[0] && still[1]) out.push({ text: N.both });
    else if (still[0] || still[1]) { const w = still[0] ? 1 : 0; out.push({ text: N.walkover(H.side(w), this.jname(sims[w].type)) }); }
    else if (sims.every((s) => s.time >= 60 && s.served)) {
      const d0 = sims[0].meanDelay(), d1 = sims[1].meanDelay(), w = d0 < d1 ? 0 : 1;
      out.push({ text: Math.abs(d0 - d1) > 10 ? N.win(H.side(w), this.jname(sims[w].type)) : N.close });
    }
    const kinds = ["letter", "fact", "ad"], kind = kinds[(this.corners = (this.corners ?? Math.floor(Math.random() * 3)) + 1) % 3];
    if (kind === "ad") { const k = (this.ads = (this.ads ?? -1) + 1) % CORNER.ad.length, c = CORNER.ad[k]; out.push({ text: E ? CORNER_EN.ad[k] : c[0], links: c[1], ad: true }); }
    else { const k = deal(D, kind, CORNER[kind].length); out.push({ text: (E ? CORNER_EN : CORNER)[kind][k] }); }
    out.push({ text: (E ? CLOSE_EN : CLOSE)[deal(D, "close", CLOSE.length)](title) });
    return out;
  }
  // what stands in the empty ticker: the slogan and a piece of advice, in turn (null: the slogan)
  tip(sims) {
    if ((this.tipTurn = !this.tipTurn)) return null;
    for (let tries = 0; tries < TIPS.length * 2; tries++) {
      const k = deal(this.decks ??= {}, "tip", TIPS.length), [text, when] = TIPS[k];
      if (!when || when(sims)) return this.en() ? TIPS_EN[k] : text;
    }
    return null;
  }
  say(n, text, link, k) {
    this.used.set(n, (this.used.get(n) || 0) + 1);
    this.sinceAd = ADS.has(n) ? 0 : this.sinceAd + 1;
    if (n === 42) this.saidWeather = true;
    if (n === 8 && k === 0) this.h.radio.replay = true;   // ("I'll play this one again for them")
    return { n, text, link, ad: ADS.has(n) };
  }
}
