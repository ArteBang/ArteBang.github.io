// Junction Lab page: two panels, controls, charts. Stage 1 of the upgrade
// (port of the C++ signal / roundabout simulator, responsive layout, drive side).

import { Pair, defaultParams, losLetter, DT } from "./sim.js?v=7d7";
import { Sound } from "./audio.js?v=7d7";
import { Radio, Announcer } from "./radio.js?v=7d7";
import { buildSprites, drawPanel, drawArmLabels, drawStats, PanelView, DEST_COL } from "./draw.js?v=7d7";
import { clamp } from "./geom.js?v=7d7";
import { renderExplainFigs } from "./explainfig.js?v=7d7";
import { initExplainToys } from "./explaintoys.js?v=7d7";

const GROUND_K = 6, GROUND_W = 960;       // 160 m x 160 m of fine scenery around a junction
// (flat junctions) a coarse image under it reaching to the ends of the 250 m arms, so a panel
// zoomed out or shown full screen never runs off the edge
// (listed sharpest first: it covers the default view, so it is painted first)
const FLAT_GROUND = [{ k: GROUND_K, W: GROUND_W, lhalf: 300, idx: 1 }, { k: 3, W: 1800, lhalf: 300, idx: 0 }];
// an interchange: 920 m x 920 m at 1.5 px/m, the middle 340 m again at 4 px/m, and the bridge deck
const IC_GROUND = [{ k: 4, W: 1360, lhalf: 460, idx: 1 }, { k: 8, deck: true, idx: 2 }, { k: 1.5, W: 1380, lhalf: 460, idx: 0 }];
const VIEW_SPAN = 110, IC_SPAN = 400;      // metres across the shorter side at the default zoom
const SPEEDS = [1, 2, 4, 8, 16, 32];
import { TYPES, isRingType, isSignalType, signalLanesOf, isInterchange } from "./network.js?v=7d7";
const BASE_TYPES = ["signal", "stop", "roundabout", "roundabout2", "turbo"];   // what the menu lists
const IC_TYPES = ["diamond", "diamondStop", "diamondRbt", "clover", "cloverCD"];

// ---------------------------------------------------------------- text
const TEXT = {
  en: {
    title: "JUNCTION LAB",
    sub: "The same cars arrive at two junctions at the same moment. Which one clears them faster?",
    controls: "controls", advanced: "advanced settings", moreControls: "▲ more controls",
    lessControls: "▼ close",
    junction: { signal: "Signalised junction", signal2: "Signalised junction (2 lanes)", signal3: "Signalised junction (3 lanes)", stop: "Priority junction (no lights)", roundabout: "Single-lane roundabout",
      roundabout2: "Two-lane roundabout", turbo: "Turbo roundabout", diamond: "Diamond interchange",
      diamondStop: "Diamond, stop signs", diamondRbt: "Diamond, roundabouts", clover: "Cloverleaf", cloverCD: "Cloverleaf + C-D roads" },
    panelA: "Junction A", panelB: "Junction B",
    grade: "Road type", grades: ["At grade", "Interchange"],
    hwDemand: "Highway (veh/h each way)", crDemand: "Cross street (veh/h per arm)",
    exitPct: "Leaving the highway (% per exit)", joinPct: "Joining the highway (% each way)",
    level: "Show level", levels: ["Both", "Lower", "Upper"],
    statsLbl: "Panel statistics", statsLv: ["Full", "One line", "Off"],
    tips: {
      grade: "How the roads meet. At grade, everything meets on one level, so somebody always has to wait for a light or give way. At an interchange the highway sails over on a bridge and only the ramps come down, so highway traffic waits for nobody. The land, however, is not cheap.",
      type: "The layout for this panel. Both panels get exactly the same cars at exactly the same moments, so any difference is down to the junction alone. No blaming the drivers in this experiment. By the way, a turbo roundabout has two-lane exits only to the east and west: the outer ring lane ends there, so the inner lane can leave beside it without crossing anyone.",
      demand: "Cars per hour arriving on each arm, on average. Raise it and every arm gets busier in step. To set the arms one by one, open Advanced.",
      hwDemand: "Cars per hour coming in on the highway, each way. In this model a three-lane highway starts to wobble where cars leave and join at around 4000. Go past 5000 for the full Monday-morning experience.",
      crDemand: "Cars per hour coming in on each arm of the road that crosses the highway. Some of them will take a ramp up onto it.",
      aggr: "Drivers who cut in, block the box, floor it on amber and treat stop signs as a suggestion. They wear a pink outline, so they are easy to spot. More of them means more near misses, and sometimes, annoyingly, faster traffic.",
      side: "Which side of the road traffic keeps to: right in Korea and the US, left in the UK and Japan. Only the picture is mirrored; the maths is the same, so the results do not change.",
      speed: "How much faster than real time the simulation runs. At x32 over half an hour of traffic goes by in a real minute. A slow device may not keep up at x32, so please be patient with it.",
      presets: "A ready-made traffic situation in one click. It starts the run over. The more suspicious the name, the more suspicious the result.",
      style: "How the cars are drawn. Realistic shows real cars; by speed paints them redder the slower they go; by destination paints them in the colour of the arm they will leave by. By speed is good for finding jams, by destination for seeing who goes where.",
      overlay: "Lays a colour band of recent average speed over the roads: green where traffic flows, red where it is stuck. The same idea as the traffic layer in a satnav.",
      showAggr: "Shows the pink outlines on aggressive drivers and the yellow rings where near misses happen. Switch it off and things look calmer, though nothing on the road has changed.",
      layer: "At an interchange, fades one level so you can see the other. Pick Lower to see the road passing under the bridge, for when you wonder what goes on down there.",
      stats: "How much of the statistics box to show on each panel: full, one line (name and mean delay), or off, for when you just want to watch the roads.",
      glossary: "Throughput: cars that left the junction recently, scaled to an hour.\nMean delay: time lost compared with an empty road, on average. Waiting at lights, crawling and longer routes all count.\nLOS: level of service, graded from the delay. A is a breeze, F is basically a car park. Junctions only: an interchange mixes highway traffic sailing through with the queues on its ramps, so it gets no single grade.\nStops: how many times a car stops on its way through, on average.\nNear miss: at this speed it would have hit the car ahead within 1.5 s.\nWeaving density: cars per km per lane in a weaving section. The higher it is, the more elbowing for space.\nMissed exits: cars that could not change lanes in time and drove past their turn-off. 3 minutes are added to their delay for the trip to the next interchange and back.\nCapacity: cars per hour the arm could take, in theory.",
      armDemand: "Cars per hour arriving on this arm. Turn just one arm right up to see how badly a junction copes with lopsided traffic.",
      odShare: "Of the cars arriving on this arm, the share that leave by the arm shown. The rest go straight on. On a highway arm it is the share taking the ramp; on the cross street, the share heading up onto the highway.",
      nearPct: "The share turning to the near side (right, where traffic keeps right). They cross no oncoming traffic, which makes them a junction's favourite customers.",
      farPct: "The share turning across the oncoming traffic (left, where traffic keeps right). This is the movement that makes a junction work hardest, so raise it to see which layouts hold up.",
      exitPct: "The share of highway traffic leaving at this interchange, per exit. At a diamond these cars go through the lights (or the roundabout) at the end of the ramp, so with many of them the ramp queue can back up onto the highway.",
      joinPct: "The share of cross-street traffic heading up onto the highway, each way. At a cloverleaf half of them go round a loop first, which keeps the weaving sections busy.",
      heavy: "The share of buses and lorries. They are long, slow to get going and keep their distance, so the same number of them takes up more road.",
      crashes: "Each near miss becomes a real crash with this chance, and the wreck sits there with its hazard lights on, blocking the road for 3 minutes. At 10%, one near miss in ten. So the junction with more near misses also has more crashes. 0%: near misses only.",
      crashNow: "For a look at one: in each panel, the next near miss becomes a crash, whatever the chance.",
      indicator: "The share of drivers who signal before leaving a roundabout. Without a signal, a driver waiting to enter cannot tell whether that car is leaving and waits for nothing. Watch how much one blinking light changes.",
      react: "How long a driver takes to move off once the way is clear. If you have ever sat behind someone who did not notice the green, this is that. Longer times make queues clear more slowly.",
      work: "Closes the inner lanes of one side of the highway, from about 100 m past the bridge, as for roadworks. Everyone in those lanes has to squeeze over first, and with enough traffic the queue backs up through the whole interchange: the morning-rush kind of jam. Switch it on and off as the cars run; the other way stays clear for comparison. Note that a long queue can take much longer to clear than it took to build.",
      gap: "The smallest gap (in seconds) a driver who has to give way will take. High makes careful drivers, low makes bold ones. Careful is safer, but the queue behind gets longer. At roundabouts drivers go by the gaps real drivers were measured to take (about 5 s to the next circulating car); at the default 2.0 that is left as it is, and each second up or down moves it by a second.",
      ring: "The radius of the roundabout's ring. Bigger makes entering easier, but the way round gets longer. Too small and the buses get grumpy.",
      phasing: "How the lights share out the time. Permissive lets drivers turning across the oncoming traffic go through gaps on their own; protected gives them a green of their own. Auto picks one from the number of lanes.",
      control: "How the lights decide the green times. Fixed repeats a set cycle; Webster works the cycle out from the traffic; actuated keeps the green while cars keep coming and moves on when they stop. A traffic light that reads the room.",
      cycle: "The time (in seconds) for every direction to get one green, with fixed-time lights. A long cycle sends more cars at a time but makes the reds longer too.",
      bgm: "Volume of the radio", vol: "Volume of the sound effects", sound: "Sound on/off: road noise and effects, and the radio, Arte Reverie FM, together; each has its own volume. Horns when an aggressive driver causes a near miss, squeals on hard braking, crashes with the crash option (not at x8 and over). Side by side, each panel plays on its own side.", zin: "Zoom in", zout: "Zoom out", zreset: "Reset the view", zfit: "Whole interchange / back", fs: "Full screen (F key)",
    },
    manual: "The manual is further down. No traffic engineering degree required.", sfxLbl: "FX", bgmLbl: "Music", composer: "music and playing", onAir: "On air. Nothing but songs by Arte Reverie, and the traffic news.",
    slogan: "The only radio station for two junctions", teaser: "The only radio station for two junctions · on air now", teaserGo: "▶ Listen",
    radioHint: "📻 Tap here! The traffic radio comes on (with sound)", statsBtn: "STATS", zfitBtn: "ALL", fsExit: "Exit", fsBoth: "A + B", fsOnly: (k) => `${k} only`, glossaryLbl: "What the numbers mean",
    terminals: (a, b) => `ramp signals  N ${a}  ·  S ${b}`, ringQueues: (a, b) => `waiting at the roundabouts  N ${a}  ·  S ${b}`, termPhase: (i, st) => `${i}/3 ${st}`,
    missed: (n) => `missed exits ${n}${n ? " · satnav recalculating" : ""}`,
    weaveHw: (e, w) => `weave, hwy  E-bd ${e} · W-bd ${w} /km/ln`, weaveSt: (s, n) => `weave, street  S-bd ${s} · N-bd ${n} /km/ln`,
    icPreset: { night: "3 a.m. motorway", rush: "Commuter crawl", ramps: "Everyone's exiting", weave: "Weave of death", lawless: "Lawless zone" },
    demand: "Traffic (veh/h per arm)", side: "Drive on", right: "Right", left: "Left",
    speed: "Sim speed", presets: "Presets", play: "Play", pause: "Pause", reset: "Restart",
    view: "view", style: "Vehicles",
    legendSpeed: ["stopped", "free-flowing"], legendDest: "Colour = the arm the car will leave by", styles: ["Realistic", "By speed", "By destination"], overlay: "Flow overlay",
    on: "on", off: "off",
    preset: { quiet: "Quiet street", rush: "Rush hour", oneBusy: "One busy arm", turnHell: (t) => `${t} hell`, lawless: "Lawless zone" },
    aggr: "Aggressive drivers (%)", showAggr: "Mark aggressive drivers", crashes: "Crash chance", crashNow: "One crash", crashGo: "Now", crashWait: "Waiting… (press to cancel)", crashHalf: (w, d) => `${d} done · ${w} waiting`,
    crashesNote: "How often a near miss turns into a crash: the driver behind does not react in time and really hits. The wreck blocks the road for 3 minutes. Off: near misses only.",
    legendAggr: "aggressive driver", legendNear: "near miss",
    nearMiss: "Near misses", nearUnit: (n) => `${n} (15 min)`, crashCount: (n) => `crashes ${n}`,
    turnNear: (side) => (side === "R" ? "Right turns" : "Left turns"),
    turnFar: (side) => (side === "R" ? "Left turns" : "Right turns"),
    turnWord: (side) => (side === "R" ? "Left-turn" : "Right-turn"),
    armDemand: (n) => `Traffic ${n} (veh/h)`,
    odShare: (a, b) => `  ${a} → ${b}`,
    nearPct: (t) => `${t} (%)`, farPct: (t) => `${t} (%)`,
    work: "Highway work zone", works: ["none", "1 lane", "2 lanes"],
    heavy: "Buses and lorries (%)", indicator: "Exit signalling (%)", react: "Reaction time (s)",
    gap: "Accepted gap (s)", ring: "Ring radius (m)", phasing: "Signal phasing", control: "Signal control", cycle: "Fixed cycle (s)",
    phasings: (far) => ["Two-phase permissive", "Split by approach", `Protected ${far.toLowerCase()}`],
    phasingAuto: (far) => `Automatic (1 lane: permissive, 2–3 lanes: protected ${far.toLowerCase()})`,
    lanes: "lanes each way",
    controlsList: ["Fixed time", "Webster", "Vehicle-actuated"],
    arms: ["N", "E", "S", "W"],
    clock: (t, x, paused, real) => `t = ${t}  ·  x${x}${real ? ` (really x${real}: lots of cars)` : ""}${paused ? "  ·  paused" : ""}`,
    total: (q) => `total demand ${q} veh/h`,
    throughput: "Throughput", delay: "Mean delay", stops: "Stops/veh", inNet: "On road", queued: "waiting",
    los: "LOS", vehH: "veh/h", sec: "s",
    phase: (i, n, st, t) => `Phase ${i}/${n} ${st} ${t}s`, stages: ["green", "amber", "all-red"],
    actuated: "actuated", cycleLbl: (c) => `cycle ${c}s`,
    turboInfo: "turbo: E–W exits 2 lanes, N–S 1",
    ringInfo: (r, g) => `ring R ${r} m, gap ${g} s`, rbInfo: (s, r) => `exit signal ${s}%, react ${r} s`,
    stopInfo: (g) => `E–W has priority, gap ${g} s`, stopInfo2: (r) => `N–S stop first, react ${r} s`,
    tableHead: ["", "dem", "flow", "delay", "q", "cap"],
    chartFlow: "Throughput (veh/h, 15-min window)", chartDelay: "Mean delay per vehicle (s)",
    rendering: "painting scenery…",
    footer: "ideas and design: arte bang · code built with ai assistance",
  },
  ko: {
    title: "교차로 실험실",
    sub: "같은 차들이 같은 순간에 두 교차로에 도착합니다. 어느 쪽이 더 빨리 빠져나갈까요?",
    controls: "조작", advanced: "고급 설정", moreControls: "▲ 조작판 더 보기", lessControls: "▼ 닫기",
    junction: { signal: "신호 교차로", signal2: "신호 교차로 (2차로)", signal3: "신호 교차로 (3차로)", stop: "무신호 우선 교차로", roundabout: "1차로 회전교차로",
      roundabout2: "2차로 회전교차로", turbo: "터보 회전교차로", diamond: "다이아몬드 IC",
      diamondStop: "다이아몬드 IC (일시정지)", diamondRbt: "다이아몬드 IC (회전교차로)", clover: "클로버형 IC", cloverCD: "클로버형 IC (집산로)" },
    panelA: "교차로 A", panelB: "교차로 B",
    grade: "도로 형식", grades: ["평면 교차로", "입체 교차로 (IC)"],
    hwDemand: "고속도로 교통량 (방향당 veh/h)", crDemand: "교차도로 교통량 (팔당 veh/h)",
    exitPct: "고속도로 진출 비율 (출구당 %)", joinPct: "고속도로 진입 비율 (방향당 %)",
    level: "보이는 층", levels: ["둘 다", "아래층", "위층"],
    statsLbl: "패널 통계", statsLv: ["전체", "간단히", "끔"],
    tips: {
      grade: "길이 만나는 방식을 고릅니다. 평면 교차로는 모든 길이 같은 높이에서 만나기 때문에, 누군가는 신호나 양보로 기다려야 합니다. 입체 교차로(IC)는 고속도로가 다리로 지나가고 램프로만 오르내리니, 고속도로 차는 아무도 기다리지 않습니다. 대신 땅값이 꽤 듭니다.",
      type: "패널에 놓을 교차로 형식입니다. 두 패널에는 같은 순간에 똑같은 차들이 도착합니다. 그러니 결과가 다르다면 그건 순전히 교차로 탓입니다. 운전자 핑계를 댈 수 없는 공정한 실험입니다. 참고로 터보 회전교차로는 동서 출구만 2차로입니다. 바깥 링 차로가 거기서 끝나서, 안쪽 차가 아무도 가로지르지 않고 그 옆으로 나갈 수 있기 때문입니다.",
      demand: "팔 하나로 한 시간 동안 들어오는 차의 수입니다. 네 팔의 평균이라, 이 값을 올리면 모든 팔이 같은 비율로 붐빕니다. 팔마다 따로 조절하고 싶다면 고급 설정을 열어 보세요.",
      hwDemand: "고속도로 한 방향으로 한 시간 동안 들어오는 차의 수입니다. 이 시뮬레이션의 3차로 고속도로는 4000대쯤부터 차가 빠지고 합류하는 지점에서 흔들리기 시작합니다. 5000을 넘기면 월요일 아침 출근길 체험이 가능합니다.",
      crDemand: "고속도로와 엇갈리는 일반도로에서, 팔 하나로 한 시간 동안 들어오는 차의 수입니다. 이 가운데 일부는 램프를 타고 고속도로로 올라갑니다.",
      aggr: "끼어들기, 꼬리물기, 노란불 막판 질주, 일시정지 무시를 일삼는 운전자의 비율입니다. 분홍 테두리로 표시되니 금방 찾을 수 있습니다. 많아질수록 아차사고가 늘어나는데, 가끔은 흐름이 오히려 빨라져서 씁쓸합니다.",
      side: "차가 도로의 어느 쪽으로 다니는지 정합니다. 한국과 미국은 우측통행, 영국과 일본은 좌측통행입니다. 그림만 거울처럼 뒤집힐 뿐 계산은 똑같아서, 결과가 달라지지는 않습니다.",
      speed: "시뮬레이션 시간을 실제보다 몇 배 빠르게 흘릴지 정합니다. x32면 실제 1분 동안 30분 넘는 교통이 지나갑니다. 기기가 느리면 x32를 다 따라가지 못할 수 있으니 너그럽게 봐 주세요.",
      presets: "자주 나오는 교통 상황을 버튼 하나로 맞춥니다. 누르면 시뮬레이션이 처음부터 다시 시작합니다. 이름이 수상한 버튼일수록 결과도 수상합니다.",
      style: "차를 어떻게 그릴지 고릅니다. 실사는 실제 차 모양이고, 속도별은 느릴수록 빨갛게, 목적지별은 그 차가 나갈 팔의 색으로 칠합니다. 막힌 곳을 찾을 땐 속도별이, 누가 어디로 가는지 볼 땐 목적지별이 편합니다.",
      overlay: "도로 위에 최근 평균 속도를 색 띠로 깔아 줍니다. 초록은 시원하게 달리는 곳, 빨강은 막힌 곳입니다. 내비게이션의 교통 정보와 같은 원리입니다.",
      showAggr: "난폭 운전자의 분홍 테두리와, 아차사고가 난 자리의 노란 고리를 켜고 끕니다. 꺼 두면 화면은 평화로워 보이지만, 도로 위 사정은 그대로입니다.",
      layer: "입체 교차로에서 한쪽 층을 흐리게 해서 다른 층이 잘 보이게 합니다. 아래층을 고르면 다리 밑을 지나는 일반도로가 드러납니다. 다리 밑에서 무슨 일이 벌어지는지 궁금할 때 쓰세요.",
      stats: "패널 위 통계 상자를 얼마나 보여 줄지 정합니다. 전체, 간단히(교차로 이름과 평균 지연만), 끔 순서입니다. 도로 구경만 하고 싶을 땐 꺼 두세요.",
      glossary: "처리량: 최근 교차로를 빠져나간 차를 한 시간 기준으로 환산한 값입니다.\n평균 지연: 텅 빈 도로를 달렸을 때보다 더 걸린 시간의 평균입니다. 신호 대기, 서행, 돌아가는 길이 모두 들어갑니다.\nLOS: 지연으로 매긴 서비스 수준입니다. A는 쾌적, F는 사실상 주차장입니다. 평면 교차로만 매깁니다. 입체 교차로는 그냥 지나가는 고속도로 차와 램프에서 기다리는 차가 섞여 있어서 전체를 한 등급으로 매길 수 없습니다.\n정지 횟수: 차 한 대가 빠져나가기까지 평균 몇 번 섰는지입니다.\n아차사고: 이 속도 그대로라면 1.5초 안에 앞차와 부딪힐 상황까지 간 경우입니다.\n엇갈림 밀도: 엇갈림 구간 1km, 차로 하나에 있는 차의 수입니다. 높을수록 서로 비집고 들어가느라 바쁩니다.\n출구 놓침: 차로를 제때 못 옮겨 나갈 곳을 지나친 차입니다. 다음 IC까지 갔다 오는 셈 치고 지연에 3분을 더합니다.\n용량: 그 팔이 이론상 한 시간에 받아낼 수 있는 차의 수입니다.",
      armDemand: "이 팔로 한 시간 동안 들어오는 차의 수입니다. 한쪽만 확 올려 보면, 교차로가 얼마나 편식에 약한지 볼 수 있습니다.",
      odShare: "이 팔에서 들어온 차 가운데 화살표 쪽 팔로 나가는 차의 비율입니다. 나머지는 모두 직진합니다. 고속도로 팔이라면 램프로 빠지는 비율, 일반도로 팔이라면 고속도로로 올라가는 비율입니다.",
      nearPct: "가까운 쪽으로 도는 차의 비율입니다(우측통행이면 우회전). 맞은편 차를 가로지르지 않아서, 교차로 입장에서는 비교적 고마운 손님입니다.",
      farPct: "맞은편 차 흐름을 가로질러 도는 차의 비율입니다(우측통행이면 좌회전). 교차로를 가장 힘들게 만드는 움직임이라, 이 값을 올리면 형식마다 버티는 정도가 확 갈립니다.",
      exitPct: "고속도로 차 가운데 이 IC에서 빠져나가는 비율입니다(출구 하나당). 다이아몬드에서는 이 차들이 램프 끝의 신호나 회전교차로를 지나야 해서, 많아지면 램프 대기열이 고속도로까지 밀려올 수 있습니다.",
      joinPct: "일반도로 차 가운데 고속도로로 올라가는 비율입니다(방향 하나당). 클로버형에서는 이 중 절반이 루프를 한 바퀴 돌아 올라가기 때문에, 엇갈림 구간이 바빠집니다.",
      heavy: "버스와 화물차의 비율입니다. 차체가 길고, 출발이 굼뜨고, 앞차와 거리를 넉넉히 둡니다. 그래서 같은 대수라도 도로를 더 많이 차지합니다.",
      crashes: "아차사고 하나하나가 이 확률로 실제 사고가 됩니다. 사고 차는 비상등을 켠 채 3분 동안 길을 막습니다. 10%면 아차사고 10번에 1번입니다. 그래서 아차사고가 잦은 교차로일수록 사고도 잦습니다. 꺼짐: 아차사고까지만.",
      crashNow: "사고 장면을 한 번 보고 싶을 때: 양쪽 화면에서 다음 아차사고가 확률과 상관없이 사고가 됩니다.",
      indicator: "회전교차로를 나가기 전에 깜빡이를 켜는 운전자의 비율입니다. 깜빡이가 없으면 진입하려던 차는 그 차가 나갈지 몰라서 괜히 기다립니다. 깜빡이 하나가 흐름을 얼마나 바꾸는지 볼 수 있습니다.",
      react: "길이 열리고 나서 실제로 출발하기까지 걸리는 시간입니다. 녹색불이 켜졌는데 앞차가 한참 안 가던 기억이 있다면, 바로 그 시간입니다. 길수록 정지선 대기열이 천천히 풀립니다.",
      work: "고속도로 한쪽 방향의 안쪽 차로를 다리를 지나 100m쯤부터 막습니다. 도로 공사 구간이라고 보시면 됩니다. 그 차로의 차들이 모두 옆으로 끼어들어야 해서, 차가 많으면 정체가 IC 전체를 거슬러 올라옵니다. 출근길에 흔히 보는 그 정체입니다. 시뮬레이션을 멈추지 않고 켜고 끌 수 있고, 반대 방향은 비교용으로 뚫려 있습니다. 참고로 한번 길게 생긴 정체는 생길 때보다 풀릴 때가 훨씬 오래 걸립니다.",
      gap: "양보해야 하는 차가 받아들이는 최소한의 틈입니다(초). 크게 하면 신중한 운전자, 작게 하면 대담한 운전자가 됩니다. 신중할수록 안전하지만, 그만큼 뒤에 선 줄은 길어집니다. 회전교차로에서는 실제 운전자를 재서 얻은 값(다음 차가 오기까지 5초 안팎)을 기준으로 씁니다. 기본값 2.0이면 그대로이고, 1초 올리거나 내릴 때마다 그 기준도 1초씩 움직입니다.",
      ring: "회전교차로 링의 반지름입니다. 크게 만들면 진입이 여유로워지지만, 한 바퀴 도는 길도 길어집니다. 너무 작게 만들면 버스가 서운해합니다.",
      phasing: "신호가 시간을 어떻게 나눠 줄지 정합니다. 비보호는 맞은편을 가로지르는 회전 차가 틈을 보고 알아서 가는 방식이고, 보호는 그 차들에게 전용 녹색을 따로 주는 방식입니다. 자동은 차로 수를 보고 알맞은 쪽을 고릅니다.",
      control: "신호가 녹색 시간을 정하는 방법입니다. 고정은 정해진 주기를 그대로 반복하고, Webster는 교통량을 보고 주기를 계산합니다. 차량 감응은 차가 계속 오면 녹색을 늘리고, 끊기면 다음 방향으로 넘깁니다. 눈치 빠른 신호등이라고 보면 됩니다.",
      cycle: "고정 신호에서 모든 방향이 한 번씩 녹색을 받는 데 걸리는 시간입니다(초). 길게 하면 한 번에 많이 보내지만, 빨간불 앞에서 기다리는 시간도 길어집니다.",
      bgm: "라디오 음량", vol: "효과음 음량", sound: "소리 켜기/끄기: 도로 소음과 효과음, 라디오 Arte Reverie FM이 함께 나옵니다. 음량은 효과음·배경음을 따로 조절할 수 있습니다. 난폭 운전자 때문에 아차사고가 나면 경적, 급제동하면 끼익, 실제 충돌 옵션에서는 충돌음이 납니다(x8 이상에서는 도로 소음만). 두 화면이 나란히 있으면 왼쪽 화면 소리는 왼쪽, 오른쪽은 오른쪽에서 들립니다.", zin: "확대", zout: "축소", zreset: "시점 초기화", zfit: "IC 전체 보기 / 원래 시야로", fs: "전체화면 (F 키)",
    },
    manual: "설명서는 아래에 있습니다. 교통공학 학위는 필요 없습니다.", sfxLbl: "효과음", bgmLbl: "배경음", composer: "작곡·연주", onAir: "지금부터 Arte Reverie FM입니다. 교통 정보와 Arte Reverie의 노래만 나갑니다.",
    slogan: "교차로 두 개를 위한 유일한 라디오", teaser: "교차로 두 개를 위한 유일한 라디오 · 지금 방송 중", teaserGo: "▶ 켜서 듣기",
    radioHint: "📻 눌러 보세요! 교통 라디오가 나옵니다 (소리 주의)", statsBtn: "통계", zfitBtn: "IC 전체", fsExit: "나가기", fsBoth: "A + B", fsOnly: (k) => `${k}만`, glossaryLbl: "통계 용어",
    terminals: (a, b) => `램프 신호  북 ${a}  ·  남 ${b}`, ringQueues: (a, b) => `회전교차로 진입 대기  북 ${a}  ·  남 ${b}`, termPhase: (i, st) => `${i}/3 ${st}`,
    missed: (n) => `출구 놓침 ${n}대${n ? " · 내비 재탐색 중" : ""}`,
    weaveHw: (e, w) => `엇갈림 본선  동행 ${e} · 서행 ${w} 대/km`, weaveSt: (s, n) => `엇갈림 일반도로  남행 ${s} · 북행 ${n} 대/km`,
    icPreset: { night: "새벽 3시 고속도로", rush: "출근길 정체", ramps: "다들 여기서 내림", weave: "엇갈림 지옥", lawless: "무법지대" },
    demand: "교통량 (팔당 veh/h)", side: "통행 방향", right: "우측", left: "좌측",
    speed: "시뮬레이션 속도", presets: "프리셋", play: "재생", pause: "일시정지", reset: "처음부터",
    view: "보기", style: "차량 표시",
    legendSpeed: ["정지", "제 속도"], legendDest: "색 = 차가 빠져나갈 방향", styles: ["실사", "속도별", "목적지별"], overlay: "흐름 오버레이",
    on: "켬", off: "끔",
    preset: { quiet: "한산한 동네", rush: "출근길", oneBusy: "한쪽만 붐빔", turnHell: (t) => `${t} 지옥`, lawless: "무법지대" },
    aggr: "난폭 운전자 비율 (%)", showAggr: "난폭 운전자 표시", crashes: "사고 확률", crashNow: "사고 한 번", crashGo: "지금", crashWait: "대기 중… (다시 누르면 취소)", crashHalf: (w, d) => `${d} 완료 · ${w} 대기 중`,
    crashesNote: "아차사고가 실제 사고로 이어지는 확률입니다. 뒤차가 제때 반응하지 못해 정말로 들이받고, 사고 차는 3분 동안 길을 막습니다. 꺼짐: 아차사고까지만.",
    legendAggr: "난폭 운전자", legendNear: "아차사고",
    nearMiss: "아차사고", nearUnit: (n) => `${n}건 (15분)`, crashCount: (n) => `충돌 ${n}건`,
    turnNear: (side) => (side === "R" ? "우회전" : "좌회전"),
    turnFar: (side) => (side === "R" ? "좌회전" : "우회전"),
    turnWord: (side) => (side === "R" ? "좌회전" : "우회전"),
    armDemand: (n) => `${n}쪽 교통량 (veh/h)`,
    odShare: (a, b) => `  ${a} → ${b}`,
    nearPct: (t) => `${t} 비율 (%)`, farPct: (t) => `${t} 비율 (%)`,
    work: "고속도로 공사", works: ["없음", "1차로", "2차로"],
    heavy: "버스·화물차 비율 (%)", indicator: "출구 깜빡이 비율 (%)", react: "출발 반응 시간 (초)",
    gap: "수락 간격 (초)", ring: "링 반지름 (m)", phasing: "신호 현시", control: "신호 제어", cycle: "고정 주기 (초)",
    phasings: (far) => ["2현시 비보호", "방향별 분리", `보호 ${far}`],
    phasingAuto: (far) => `자동 (1차로: 2현시 비보호, 2·3차로: 보호 ${far})`,
    lanes: "방향당 차로",
    controlsList: ["고정 주기", "Webster", "차량 감응"],
    arms: ["북", "동", "남", "서"],
    clock: (t, x, paused, real) => `t = ${t}  ·  x${x}${real ? ` (차가 많아 실제 x${real})` : ""}${paused ? "  ·  일시정지" : ""}`,
    total: (q) => `전체 수요 ${q} veh/h`,
    throughput: "처리량", delay: "평균 지연", stops: "정지 횟수", inNet: "도로 위", queued: "진입 대기",
    los: "LOS", vehH: "veh/h", sec: "초",
    phase: (i, n, st, t) => `현시 ${i}/${n} ${st} ${t}초`, stages: ["녹색", "황색", "전적색"],
    actuated: "차량 감응", cycleLbl: (c) => `주기 ${c}초`,
    turboInfo: "터보: 동서 출구 2차로, 남북 1차로",
    ringInfo: (r, g) => `링 반지름 ${r} m, 수락 간격 ${g}초`, rbInfo: (s, r) => `출구 깜빡이 ${s}%, 반응 ${r}초`,
    stopInfo: (g) => `동서 도로 우선, 수락 간격 ${g}초`, stopInfo2: (r) => `남북은 일단 정지, 반응 ${r}초`,
    tableHead: ["", "수요", "처리", "지연", "대기", "용량"],
    chartFlow: "처리량 (veh/h, 최근 15분)", chartDelay: "차량당 평균 지연 (초)",
    rendering: "풍경을 그리는 중…",
    footer: "기획과 디자인: Arte Bang · 코드는 AI의 도움을 받아 제작",
  },
};

// ---------------------------------------------------------------- state
let lang;
try { lang = localStorage.getItem("lang"); } catch (e) {}
if (lang !== "en" && lang !== "ko") lang = (navigator.language || "").toLowerCase().startsWith("ko") ? "ko" : "en";
const T = () => TEXT[lang];

const loadJSON = (k, d) => { try { return Object.assign(d, JSON.parse(localStorage.getItem(k)) || {}); } catch (e) { return d; } };
const saveJSON = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };
const settings = loadJSON("jl-settings-v1", { side: "R", speedIdx: 2, style: 0, overlay: false, showAggr: true, types: ["signal", "roundabout"], sigLanes: [1, 1],
  grade: 0, icTypes: ["diamond", "diamondStop"], layer: 0 });
if (!TYPES.includes(settings.types[0]) || isInterchange(settings.types[0])) settings.types[0] = "signal";
if (!TYPES.includes(settings.types[1]) || isInterchange(settings.types[1])) settings.types[1] = "roundabout";
settings.icTypes = (settings.icTypes || []).map((t) => (IC_TYPES.includes(t) ? t : "diamond"));
if (settings.icTypes.length !== 2) settings.icTypes = ["diamond", "diamond"];
const IC = () => settings.grade === 1;
const curTypes = () => (IC() ? settings.icTypes : settings.types);
const saveSettings = () => saveJSON("jl-settings-v1", settings);

const P = defaultParams();
// each road type keeps its own traffic: switching back and forth restores it
const demandOf = [P.demand.slice(), [600, 3600, 600, 3600]];
// interchange OD: per arm, the share (%) turning to the arm on the near side and on the far side
P.icShares = [[20, 20], [8, 8], [20, 20], [8, 8]];
const setIcShares = (exit, join) => { P.icShares = [0, 1, 2, 3].map((a) => (a % 2 ? [exit, exit] : [join, join])); };
const avgShare = (odd) => { const a = P.icShares.filter((_, i) => i % 2 === odd); return Math.round(a.reduce((x, s) => x + s[0] + s[1], 0) / (2 * a.length)); };
const applyShares = () => { P.armShares = IC() ? P.icShares.map((s) => s.slice()) : null; };
if (IC()) P.demand = demandOf[1].slice();
applyShares();
const pair = new Pair(curTypes()[0], curTypes()[1], P);
let running = true, accum = 0;
const mirror = () => settings.side === "R";
// canonical arm index <-> displayed compass direction (0 N, 1 E, 2 S, 3 W): the mirror swaps E and W
const dispOf = (a) => (mirror() ? [0, 3, 2, 1][a] : a);
const armName = (a) => T().arms[dispOf(a)];
const isPhone = () => window.matchMedia("(max-width: 699px)").matches;

const $ = (id) => document.getElementById(id);
const el = (tag, attrs = {}, kids = []) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === "class") e.className = v; else if (k === "text") e.textContent = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v); else e.setAttribute(k, v);
  }
  for (const c of [].concat(kids)) if (c) e.append(c);
  return e;
};

// ---------------------------------------------------------------- scenery (worker)
const sprites = buildSprites();
const groundCache = new Map(), groundPending = new Set();
let worker = null;
try {
  worker = new Worker(new URL("./ground-worker.js?v=7d7", import.meta.url), { type: "module" });
  worker.onmessage = (e) => storeGround(e.data);
  worker.onerror = () => { worker = null; };
} catch (e) { worker = null; }

function storeGround({ key, W, half, idx, deck, n, rgba }) {
  const c = document.createElement("canvas");
  c.width = W; c.height = W;
  c.getContext("2d").putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer || rgba), W, W), 0, 0);
  const g = groundCache.get(key) || { layers: [], byIdx: [], got: 0 };
  if (deck) g.deck = { canvas: c, half };
  else { g.byIdx[idx] = { canvas: c, half }; g.layers = g.byIdx.filter(Boolean); }   // (drawn coarse first, whatever order they came in)
  groundCache.set(key, g);
  if (++g.got >= n) groundPending.delete(key);
  updateLoading();
}
const groundKey = (sim) => (isRingType(sim.type) ? `${sim.type}|${P.ringRadius}` : sim.type);
function requestGround(sim) {
  const key = groundKey(sim);
  if (groundCache.has(key) || groundPending.has(key)) return;
  groundPending.add(key);
  const specs = isInterchange(sim.type) ? IC_GROUND : FLAT_GROUND;
  const msg = { key, type: sim.type, ringRadius: P.ringRadius, specs };
  // one image per message: the sharp middle of every panel first, the rest after
  if (worker) specs.forEach((sp, i) => {
    const m = { ...msg, specs: [{ ...sp, n: specs.length }] };
    if (i === 0) worker.postMessage(m); else setTimeout(() => worker && worker.postMessage(m), 0);
  });
  else import("./ground.js?v=7d7").then(async ({ renderGround }) => {   // fallback: paint on the main thread
    const { buildNetwork } = await import("./network.js?v=7d7");
    const net = buildNetwork(msg.type, P);
    const { renderDeck, deckPx } = await import("./ground.js?v=7d7");
    specs.forEach((sp, i) => setTimeout(() => {
      const W = sp.deck ? deckPx(net, sp.k) : sp.W;
      storeGround({ key, W, half: W / (2 * sp.k), idx: sp.idx, deck: !!sp.deck, n: specs.length,
        rgba: sp.deck ? renderDeck(net, sp.k) : renderGround(net, sp.k, sp.W, sprites.looks, sprites.byKind[0].length, sp.lhalf) });
    }, 30 + 50 * i));
  });
  updateLoading();
}

// ---------------------------------------------------------------- panels
const panels = ["panelA", "panelB"].map((id, i) => {
  const root = $(id), canvas = root.querySelector("canvas");
  return { i, root, canvas, ctx: canvas.getContext("2d"), view: new PanelView(), loading: root.querySelector(".loading"), dpr: 1,
    fx: { flash: new Map(), rings: [] } };
});
function spanOf(sim) { return sim.net.interchange ? IC_SPAN : VIEW_SPAN; }
function fitView(p) {   // after a change of junction kind: a new default zoom
  const sim = pair.sims[p.i];
  p.view.wide = !!sim.net.interchange;
  p.root.querySelector("[data-zoom=fit]").hidden = !p.view.wide;
  p.view.setSize(p.view.w, p.view.h, spanOf(sim));
  p.view.reset();
}
function updateLoading() {
  for (const p of panels) {
    const key = groundKey(pair.sims[p.i]);
    p.loading.hidden = groundCache.has(key);
    p.loading.textContent = T().rendering;
  }
}
for (const p of panels) {
  p.view.wide = !!pair.sims[p.i].net.interchange;
  p.root.querySelector("[data-zoom=fit]").hidden = !p.view.wide;
  new ResizeObserver(() => {
    const r = p.canvas.getBoundingClientRect();
    p.dpr = Math.min(2, window.devicePixelRatio || 1);
    p.canvas.width = Math.max(1, Math.round(r.width * p.dpr));
    p.canvas.height = Math.max(1, Math.round(r.height * p.dpr));
    p.view.setSize(r.width, r.height, spanOf(pair.sims[p.i]));
  }).observe(p.canvas);

  // mouse: drag to pan, wheel to zoom. touch: one finger scrolls the page, two fingers pan and zoom.
  const pts = new Map();
  let pinch = null;
  const local = (e) => { const r = p.canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  p.canvas.addEventListener("pointerdown", (e) => {
    pts.set(e.pointerId, { xy: local(e), type: e.pointerType });
    if (e.pointerType === "mouse") p.canvas.setPointerCapture(e.pointerId);
    const touches = [...pts.values()].filter((q) => q.type !== "mouse");
    if (touches.length === 2) {
      const [a, b] = touches.map((q) => q.xy);
      pinch = { d: Math.hypot(a[0] - b[0], a[1] - b[1]), mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] };
    }
  });
  p.canvas.addEventListener("pointermove", (e) => {
    const q = pts.get(e.pointerId);
    if (!q) return;
    const xy = local(e), prev = q.xy;
    q.xy = xy;
    if (q.type === "mouse") { p.view.panX += xy[0] - prev[0]; p.view.panY += xy[1] - prev[1]; p.view.clampPan(); return; }
    const touches = [...pts.values()].filter((t) => t.type !== "mouse");
    if (touches.length === 2 && pinch) {
      const [a, b] = touches.map((t) => t.xy);
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]), mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      p.view.panX += mid[0] - pinch.mid[0]; p.view.panY += mid[1] - pinch.mid[1];
      if (pinch.d > 10) p.view.zoomAt(mid[0], mid[1], d / pinch.d);
      pinch = { d, mid };
    }
  });
  const end = (e) => { pts.delete(e.pointerId); if ([...pts.values()].filter((t) => t.type !== "mouse").length < 2) pinch = null; };
  p.canvas.addEventListener("pointerup", end);
  p.canvas.addEventListener("pointercancel", end);
  // keep two-finger gestures for ourselves (one finger still scrolls the page)
  p.canvas.addEventListener("touchmove", (e) => { if (e.touches.length >= 2) e.preventDefault(); }, { passive: false });
  p.canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    const [x, y] = local(e);
    p.view.zoomAt(x, y, Math.exp(-e.deltaY * 0.0015));
  }, { passive: false });
  p.root.querySelectorAll("[data-zoom]").forEach((b) => b.addEventListener("click", () => {
    const z = b.dataset.zoom;
    if (z === "reset") p.view.reset();
    else if (z === "fit") {   // the whole interchange, or back
      const [zmin] = p.view.limits();
      if (p.view.z <= zmin * 1.05) p.view.reset();
      else { p.view.reset(); p.view.zoomAt(p.view.w / 2, p.view.h / 2, zmin / p.view.z); }
    } else p.view.zoomAt(p.view.w / 2, p.view.h / 2, z === "in" ? 1.4 : 1 / 1.4);
  }));
  p.root.querySelector("[data-stats]").addEventListener("click", () => { settings.stats = ((settings.stats || 0) + 1) % 3; saveSettings(); refreshAll(); });
}

// ---------------------------------------------------------------- help
// A label with help: hover (mouse) shows a floating tip, a click or tap opens a note under it.
const tipBox = $("tip");
function tip(row, key) {
  const lab = row.querySelector("label");
  if (!lab) return row;
  lab.classList.add("tipped");
  lab.dataset.tipkey = key;
  lab.addEventListener("click", () => {
    const open = row.querySelector(":scope > .help");
    if (open) { open.remove(); return; }
    const h = el("div", { class: "help", text: T().tips[key] });
    h.dataset.tipkey = key;
    row.append(h);
    tipBox.hidden = true;
  });
  return row;
}
document.addEventListener("pointerover", (e) => {
  if (e.pointerType !== "mouse") return;
  const t = e.target.closest("[data-tipkey]:not(.help)");
  if (!t) { tipBox.hidden = true; return; }
  tipBox.textContent = T().tips[t.dataset.tipkey] || "";
  tipBox.hidden = false;
  const r = t.getBoundingClientRect(), w = tipBox.offsetWidth, h = tipBox.offsetHeight;
  let x = Math.min(Math.max(6, r.left), innerWidth - w - 6), y = r.bottom + 6;
  if (y + h > innerHeight - 6) y = r.top - h - 6;
  tipBox.style.left = `${x}px`; tipBox.style.top = `${y}px`;
});
document.addEventListener("pointerdown", () => { tipBox.hidden = true; });

// ---------------------------------------------------------------- controls
const refreshers = [];
refreshers.push(() => renderExplainFigs(settings.side));   // phasing diagrams follow the drive side
initExplainToys();
refreshers.push(() => { for (const h of document.querySelectorAll(".help")) h.textContent = T().tips[h.dataset.tipkey]; });   // re-run after language / drive-side / preset changes
const refreshAll = () => refreshers.forEach((f) => f());

function rangeRow(label, min, max, step, get, set, fmt = (v) => String(v), show = null) {
  const lab = el("label"), val = el("span", { class: "val" });
  const inp = el("input", { type: "range", min, max: typeof max === "function" ? max() : max, step });
  const row = el("div", { class: "row" }, [lab, val, inp]);
  // every slider re-syncs the whole panel, so values tied to this one (the average and
  // the four arms, the two turn shares, the phone copy) follow at once
  inp.addEventListener("input", () => { set(+inp.value); refreshAll(); updateTopline(); });
  refreshers.push(() => {
    if (show) row.hidden = !show();
    if (typeof max === "function") inp.max = max();
    lab.textContent = label(); val.textContent = fmt(get());
    if (document.activeElement !== inp) inp.value = get();   // leave the one being dragged alone
  });
  return row;
}
function segRow(label, options, get, set, show = null) {
  const lab = el("label"), seg = el("div", { class: "seg" });
  const row = el("div", { class: "row full" }, [lab, seg]);
  const buttons = options.map((o) => {
    const b = el("button", { type: "button", onclick: () => { set(o.v); refreshAll(); } });
    seg.append(b);
    return [o, b];
  });
  refreshers.push(() => {
    if (show) row.hidden = !show();
    lab.textContent = label();
    for (const [o, b] of buttons) { b.textContent = o.label(); b.setAttribute("aria-pressed", String(get() === o.v)); }
  });
  return row;
}
function selectRow(label, options, get, set, show = null) {
  const lab = el("label"), sel = el("select");
  const row = el("div", { class: "row full" }, [lab, sel]);
  sel.addEventListener("change", () => { set(sel.value); refreshAll(); });
  refreshers.push(() => {
    if (show) row.hidden = !show();
    lab.textContent = label();
    sel.innerHTML = "";
    for (const o of options()) sel.append(el("option", { value: o.v, text: o.label }));
    sel.value = String(get());
  });
  return row;
}

const meanDemand = () => Math.round(P.demand.reduce((a, b) => a + b, 0) / 4);
function setMeanDemand(v) {
  const m = P.demand.reduce((a, b) => a + b, 0) / 4;
  P.demand = m > 0 ? P.demand.map((q) => clamp(Math.round(q * v / m), 0, 1800)) : [v, v, v, v];
}
function setType(i, type) {
  curTypes()[i] = type; saveSettings();
  pair.setType(i, type);
  requestGround(pair.sims[i]);
  fitView(panels[i]);
  updateLoading();
}
function setGrade(g) {
  if (g === settings.grade) return;
  demandOf[settings.grade] = P.demand.slice();
  settings.grade = g; saveSettings();
  P.demand = demandOf[g].slice();
  applyShares();
  for (let i = 0; i < 2; i++) pair.setType(i, curTypes()[i]);
  for (const p of panels) { requestGround(pair.sims[p.i]); fitView(p); }
  updateLoading();
}
function applyPreset(name) {
  if (IC()) {
    P.demand = [600, 3600, 600, 3600]; setIcShares(8, 20); P.aggrPct = 5;
    if (name === "night") P.demand = [150, 1200, 150, 1200];
    if (name === "rush") P.demand = [750, 4400, 750, 4400];
    if (name === "ramps") setIcShares(20, 30);
    if (name === "weave") {   // lots of crossing turns: busy loops, so busy weaving sections
      P.icShares = [[15, 35], [6, 15], [15, 35], [6, 15]]; P.demand = [700, 4000, 700, 4000];
    }
    if (name === "lawless") P.aggrPct = 25;
    applyShares();
    pair.resetAll();
    refreshAll();
    return;
  }
  P.demand = [450, 450, 450, 450]; P.nearPct = 20; P.farPct = 20; P.aggrPct = 5;
  if (name === "quiet") P.demand = [250, 250, 250, 250];
  if (name === "rush") P.demand = [650, 650, 650, 650];
  if (name === "oneBusy") P.demand = [900, 300, 300, 300];   // north is north in both drive sides
  if (name === "turnHell") { P.farPct = 40; P.nearPct = 15; }
  if (name === "lawless") P.aggrPct = 25;
  pair.resetAll();
  for (const s of pair.sims) s.replan();
  refreshAll();
}
function playButtons() {
  const play = el("button", { type: "button", class: "btn go", onclick: () => { running = !running; refreshAll(); } });
  const reset = el("button", { type: "button", class: "btn", onclick: () => { pair.resetAll(); accum = 0; } });
  refreshers.push(() => { play.textContent = running ? T().pause : T().play; reset.textContent = T().reset; });
  return el("div", { class: "playrow" }, [play, reset]);
}

// Key for the two colour-coded vehicle styles (and the flow overlay, which uses the speed colours).
function styleLegend() {
  const box = el("div", { class: "legend" });
  refreshers.push(() => {
    box.replaceChildren();
    if (settings.style === 2) {
      box.append(el("span", { class: "k", text: T().legendDest }));
      const row = el("span", { class: "sw" });
      for (let d = 0; d < 4; d++) {
        const a = dispOf(d);
        row.append(el("i", { style: `background:${DEST_COL[a]}` }), el("span", { text: T().arms[d] }));
      }
      box.append(row);
    } else if (settings.style === 1 || settings.overlay) {
      box.append(el("span", { class: "sw" }, [
        el("span", { text: T().legendSpeed[0] }), el("b", { class: "grad" }), el("span", { text: T().legendSpeed[1] }),
      ]));
    }
    if (settings.showAggr) {
      box.append(el("span", { class: "sw" }, [
        el("i", { class: "ol" }), el("span", { text: T().legendAggr }), el("i", { class: "ring" }), el("span", { text: T().legendNear }),
      ]));
    }
    box.hidden = !box.childElementCount;
  });
  return box;
}

// "one crash, please": in each panel the next near miss becomes a crash (whatever the chance)
function crashNowRow() {
  // (pressed again while waiting: the panels still waiting are let off; a crash already had stays)
  const waiting = () => pair.sims.some((s) => s.forceCrash);
  const lab = el("label"), b = el("button", { type: "button", class: "btn", onclick: () => {
    const on = !waiting();
    for (const s of pair.sims) s.forceCrash = on;
    upd();
  } });
  const upd = () => {
    lab.textContent = T().crashNow;
    const w = pair.sims.map((s) => !!s.forceCrash);
    b.textContent = !w.some(Boolean) ? T().crashGo : w.every(Boolean) ? T().crashWait : T().crashHalf(w[0] ? "A" : "B", w[0] ? "B" : "A");
    b.setAttribute("aria-pressed", String(w.some(Boolean)));
  };
  refreshers.push(upd); setInterval(upd, 500);
  return el("div", { class: "row" }, [lab, b]);
}
function toggleRow(label, get, set, show = null) {
  const lab = el("label"), b = el("button", { type: "button", class: "btn", onclick: () => { set(!get()); refreshAll(); } });
  const row = el("div", { class: "row" }, [lab, b]);
  refreshers.push(() => { if (show) row.hidden = !show(); lab.textContent = label(); b.textContent = get() ? T().on : T().off; b.setAttribute("aria-pressed", String(get())); });
  return row;
}

// Junction picker for one panel; a signalised junction also gets 1 / 2 / 3 lanes each way.
function typeRow(i) {
  const lab = el("label"), sel = el("select"), seg = el("div", { class: "seg lanes" }), segLab = el("span", { class: "k" });
  sel.addEventListener("change", () => {
    const v = sel.value;
    setType(i, v === "signal" ? (settings.sigLanes[i] > 1 ? `signal${settings.sigLanes[i]}` : "signal") : v);
    refreshAll();
  });
  const btns = [1, 2, 3].map((n) => {
    const b = el("button", { type: "button", onclick: () => { settings.sigLanes[i] = n; setType(i, n > 1 ? `signal${n}` : "signal"); refreshAll(); } });
    b.textContent = String(n); seg.append(b); return b;
  });
  const sub = el("div", { class: "lanerow" }, [segLab, seg]);
  refreshers.push(() => {
    lab.textContent = `${"AB"[i]} · ${i ? T().panelB : T().panelA}`;
    sel.innerHTML = "";
    for (const t of IC() ? IC_TYPES : BASE_TYPES) sel.append(el("option", { value: t, text: T().junction[t] }));
    const cur = curTypes()[i], sig = isSignalType(cur);
    sel.value = sig ? "signal" : cur;
    sub.hidden = !sig;
    segLab.textContent = T().lanes;
    btns.forEach((b, k) => b.setAttribute("aria-pressed", String(sig && signalLanesOf(cur) === k + 1)));
  });
  return el("div", { class: "row full" }, [lab, sel, sub]);
}

function buildControls() {
  // flat: one slider for the mean demand per arm; interchange: highway and cross street
  const demandRow = () => el("div", { class: "rows" }, [
    tip(rangeRow(() => T().demand, 0, 1600, 25, meanDemand, setMeanDemand, undefined, () => !IC()), "demand"),
    tip(rangeRow(() => T().hwDemand, 0, 6000, 100, () => P.demand[1], (v) => { P.demand[1] = P.demand[3] = v; }, undefined, IC), "hwDemand"),
    tip(rangeRow(() => T().crDemand, 0, 1500, 25, () => P.demand[0], (v) => { P.demand[0] = P.demand[2] = v; }, undefined, IC), "crDemand"),
  ]);

  const wide = (n) => { n.classList.add("wide"); return n; };   // (a whole line in the open drawer: A and B then pair up)
  const speedRow = () => tip(segRow(() => T().speed, SPEEDS.map((x, i) => ({ v: i, label: () => `x${x}` })), () => settings.speedIdx, (v) => { settings.speedIdx = v; saveSettings(); }), "speed");
  const pkSpeed = speedRow(); pkSpeed.classList.add("pk-speed");   // (phones have it in full screen; their drawer stays short)
  $("peek").append(playButtons(), demandRow(), pkSpeed);

  $("basic").append(
    wide(tip(segRow(() => T().grade, [0, 1].map((v) => ({ v, label: () => T().grades[v] })), () => settings.grade, setGrade), "grade")),
    tip(typeRow(0), "type"), tip(typeRow(1), "type"),
    demandRow(),
    tip(rangeRow(() => T().aggr, 0, 30, 1, () => P.aggrPct, (v) => { P.aggrPct = v; }), "aggr"),
    tip(segRow(() => T().side, [{ v: "R", label: () => T().right }, { v: "L", label: () => T().left }],
      () => settings.side, (v) => { settings.side = v; saveSettings(); }), "side"),
    speedRow(),
  );
  const presetLab = el("label"), presets = el("div", { class: "presets" });
  const pdefs = [["quiet", () => T().preset.quiet], ["rush", () => T().preset.rush], ["oneBusy", () => T().preset.oneBusy],
    ["turnHell", () => T().preset.turnHell(T().turnWord(settings.side))], ["lawless", () => T().preset.lawless]];
  const idefs = [["night", () => T().icPreset.night], ["rush", () => T().icPreset.rush], ["ramps", () => T().icPreset.ramps], ["weave", () => T().icPreset.weave], ["lawless", () => T().icPreset.lawless]];
  const pbtns = pdefs.map(([k, f]) => { const b = el("button", { type: "button", class: "btn", onclick: () => applyPreset(k) }); presets.append(b); return [b, f, 0]; });
  pbtns.push(...idefs.map(([k, f]) => { const b = el("button", { type: "button", class: "btn", onclick: () => applyPreset(k) }); presets.append(b); return [b, f, 1]; }));
  refreshers.push(() => { presetLab.textContent = T().presets; for (const [b, f, g] of pbtns) { b.textContent = f(); b.hidden = g !== settings.grade; } });
  $("basic").append(wide(tip(el("div", { class: "row full" }, [presetLab, presets]), "presets")), wide(playButtons()));

  const viewH = el("h2");
  refreshers.push(() => { viewH.textContent = T().view; });
  const ov = el("button", { type: "button", class: "btn", onclick: () => { settings.overlay = !settings.overlay; saveSettings(); refreshAll(); } });
  const ovLab = el("label");
  refreshers.push(() => { ovLab.textContent = T().overlay; ov.textContent = settings.overlay ? T().on : T().off; ov.setAttribute("aria-pressed", String(settings.overlay)); });
  $("view").append(
    tip(segRow(() => T().style, [0, 1, 2].map((v) => ({ v, label: () => T().styles[v] })), () => settings.style, (v) => { settings.style = v; saveSettings(); }), "style"),
    styleLegend(),
    tip(el("div", { class: "row" }, [ovLab, ov]), "overlay"),
    tip(toggleRow(() => T().showAggr, () => settings.showAggr, (v) => { settings.showAggr = v; saveSettings(); }), "showAggr"),
    tip(segRow(() => T().level, [0, 1, 2].map((v) => ({ v, label: () => T().levels[v] })), () => settings.layer, (v) => { settings.layer = v; saveSettings(); }, IC), "layer"),
    tip(segRow(() => T().statsLbl, [0, 1, 2].map((v) => ({ v, label: () => T().statsLv[v] })), () => settings.stats || 0, (v) => { settings.stats = v; saveSettings(); }), "stats"),
    (() => { const l = el("label"); refreshers.push(() => { l.textContent = T().glossaryLbl; }); return tip(el("div", { class: "row full" }, [l]), "glossary"); })(),
  );

  const adv = $("xset");
  // per-arm demand, listed N E S W as shown on screen
  for (let d = 0; d < 4; d++) {
    const arm = () => dispOf(d);   // dispOf is its own inverse
    adv.append(tip(rangeRow(() => T().armDemand(T().arms[d]), 0, () => (IC() && arm() % 2 ? 6000 : IC() ? 1500 : 2400), 50, () => P.demand[arm()], (v) => { P.demand[arm()] = v; }), "armDemand"));
    // interchange: where this arm's traffic goes (the rest goes straight on)
    for (const k of [0, 1])
      adv.append(tip(rangeRow(() => T().odShare(armName(arm()), armName((arm() + (k ? 3 : 1)) % 4)), 0, 45, 1,
        () => P.icShares[arm()][k], (v) => { P.icShares[arm()][k] = Math.min(v, 100 - P.icShares[arm()][1 - k]); applyShares(); }, (v) => `${v}%`, IC), "odShare"));
  }
  const flat = () => !IC();
  adv.append(
    tip(rangeRow(() => T().nearPct(T().turnNear(settings.side)), 0, 60, 5, () => P.nearPct, (v) => { P.nearPct = Math.min(v, 100 - P.farPct); }, undefined, flat), "nearPct"),
    tip(rangeRow(() => T().farPct(T().turnFar(settings.side)), 0, 60, 5, () => P.farPct, (v) => { P.farPct = Math.min(v, 100 - P.nearPct); }, undefined, flat), "farPct"),
    tip(rangeRow(() => T().exitPct, 0, 30, 1, () => avgShare(1), (v) => { P.icShares[1] = [v, v]; P.icShares[3] = [v, v]; applyShares(); }, undefined, IC), "exitPct"),
    tip(rangeRow(() => T().joinPct, 0, 45, 5, () => avgShare(0), (v) => { P.icShares[0] = [v, v]; P.icShares[2] = [v, v]; applyShares(); }, undefined, IC), "joinPct"),
    tip(rangeRow(() => T().heavy, 0, 40, 2, () => P.heavyPct, (v) => { P.heavyPct = v; }), "heavy"),
    tip(rangeRow(() => T().crashes, 0, 30, 1, () => P.crashPct | 0, (v) => { P.crashPct = v; P.crashes = v > 0; }, (v) => (v ? `${v}%` : T().off)), "crashes"),
    (() => { const n = el("p", { class: "note" }); refreshers.push(() => { n.textContent = T().crashesNote; }); return n; })(),
    tip(crashNowRow(), "crashNow"),
    tip(rangeRow(() => T().indicator, 0, 100, 10, () => P.indicatorPct, (v) => { P.indicatorPct = v; }, undefined, () => flat() || settings.icTypes.includes("diamondRbt")), "indicator"),
    tip(segRow(() => T().work, [0, 1, 2].map((v) => ({ v, label: () => T().works[v] })), () => P.workZone | 0, (v) => { P.workZone = v; }, IC), "work"),
    tip(rangeRow(() => T().react, 0, 3, 0.2, () => P.reactTime, (v) => { P.reactTime = v; }, (v) => v.toFixed(1)), "react"),
    tip(rangeRow(() => T().gap, 1, 4, 0.2, () => P.gapAccept, (v) => { P.gapAccept = v; }, (v) => v.toFixed(1)), "gap"),
    tip(rangeRow(() => T().ring, 12, 30, 2, () => P.ringRadius, (v) => {
      if (v === P.ringRadius) return;
      P.ringRadius = v; pair.rebuild();
      for (const s of pair.sims) requestGround(s);
    }, undefined, flat), "ring"),
    tip(selectRow(() => T().phasing, () => [{ v: "-1", label: T().phasingAuto(T().turnFar(settings.side)) },
      ...T().phasings(T().turnFar(settings.side)).map((label, v) => ({ v: String(v), label }))],
      () => P.phasing, (v) => { P.phasing = +v; pair.resetAll(); }, flat), "phasing"),
    tip(selectRow(() => T().control, () => T().controlsList.map((label, v) => ({ v: String(v), label })),
      () => P.control, (v) => { P.control = +v; for (const s of pair.sims) s.replan(); }), "control"),
    tip(rangeRow(() => T().cycle, 40, 180, 5, () => P.fixedCycle, (v) => { P.fixedCycle = v; for (const s of pair.sims) s.replan(); }), "cycle"),
  );

  // phone: bottom sheet
  const sheet = $("ctrl"), handle = $("sheetHandle");
  const setOpen = (open) => {
    sheet.classList.toggle("open", open);
    if (!open) sheet.scrollTo({ top: 0, behavior: "smooth" });   // (closed, it shows its top: play, demand, speed)
    handle.setAttribute("aria-expanded", String(open));
    handle.firstElementChild.textContent = open ? T().lessControls : T().moreControls;
  };
  handle.addEventListener("click", () => setOpen(!sheet.classList.contains("open")));
  // closes from anywhere: a press outside the drawer, or Esc
  document.addEventListener("pointerdown", (e) => { if (sheet.classList.contains("open") && !sheet.contains(e.target)) setOpen(false); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && sheet.classList.contains("open")) setOpen(false); });
  // (the drawer's closed height, and what the stage needs besides the panels: the page reserves
  // room for the first, and the panels shrink on a short screen so that both fit above it)
  const root = document.documentElement;
  const setPeek = () => sheet.classList.contains("open") || root.style.setProperty("--peek", `${handle.offsetHeight + $("peek").offsetHeight + 6}px`);
  const fitStage = () => {
    const bar = $("radioBar"), top = $("stage").querySelector(".topline");
    const barH = bar.hidden ? 0 : bar.offsetHeight + parseFloat(getComputedStyle(bar).marginTop);
    root.style.setProperty("--stageX", `${top.offsetHeight + 10 + barH + 26}px`);
  };
  const ro = new ResizeObserver(() => { setPeek(); fitStage(); });
  for (const n of [$("peek"), handle, $("radioBar"), $("stage").querySelector(".topline")]) ro.observe(n);
  refreshers.push(() => { handle.firstElementChild.textContent = sheet.classList.contains("open") ? T().lessControls : T().moreControls; });
}

// ---------------------------------------------------------------- text and stats
const fmtTime = (s) => { s = Math.floor(s); const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60; return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(x).padStart(2, "0")}`; };

// the first minute is too short for rates to mean anything
const WARM = 60, warm = (sim) => sim.time >= WARM && (sim.served > 0 || sim.standstill());
const num = (sim, v, dp) => (warm(sim) ? v.toFixed(dp) : "–");
// LOS: flat junctions only (an interchange's mean delay mixes highway traffic sailing through with
// the ramps and terminals, and there is no one grade for the whole of it)
const losTxt = (sim, d, pre) => (sim.net.interchange ? "" : pre(warm(sim) ? losLetter(d, !sim.net.signalised) : "–"));
function statLines(sim, i) {
  const t = T(), rb = !sim.net.signalised, d = sim.meanDelay();
  const lines = [
    `${"AB"[i]} · ${t.junction[sim.type]}`,
    `${t.throughput}  ${num(sim, sim.flow(), 0)} ${t.vehH}`,
    `${t.delay}  ${num(sim, d, 1)} ${t.sec}${losTxt(sim, d, (g) => `  ·  ${t.los} ${g}`)}`,
    `${t.stops}  ${num(sim, sim.stopsPerVeh(), 2)}`,
    `${t.nearMiss}  ${t.nearUnit(sim.nearMisses())}${P.crashes || sim.crashes ? "  ·  " + t.crashCount(sim.crashes) : ""}`,
    `${t.inNet} ${sim.veh.length}  ·  ${t.queued} ${sim.waitingTotal()}`,
  ];
  if (sim.net.interchange) {
    const ph = (g) => t.termPhase(g.phase + 1, t.stages[g.stage]);
    if (sim.sigs.length) lines.push(t.terminals(ph(sim.sigs[0]), ph(sim.sigs[1])));
    if (sim.net.rings) {   // cars standing in the approaches (ramp queue included), north and south roundabout
      const q = [0, 0], L = sim.net.lanes;
      for (const V of sim.veh) {
        const A = L[V.route[V.ri]];
        if (V.v < 2 && !A.internal && (A.stopLine || A.next.some((n) => L[n].stopLine))) q[A.pts[A.pts.length - 1].y < 0 ? 0 : 1]++;
      }
      lines.push(t.ringQueues(q[0], q[1]));
    }
    if (sim.weaveDens) {   // weaving sections: highway [eastbound, westbound], cross street [southbound, northbound]
      const d = sim.weaveDens.map((x) => x.toFixed(0));
      lines.push(mirror() ? t.weaveHw(d[1], d[0]) : t.weaveHw(d[0], d[1]), t.weaveSt(d[2], d[3]));   // (drawn mirrored: east and west swap)
    }
    lines.push(t.missed(sim.counts.missedExit || 0));
  } else if (sim.net.roundabout) {
    lines.push(t.ringInfo(P.ringRadius, P.gapAccept.toFixed(1)), t.rbInfo(P.indicatorPct, P.reactTime.toFixed(1)));
    if (sim.net.type === "turbo") lines.push(t.turboInfo);
  }
  else if (rb) lines.push(t.stopInfo(P.gapAccept.toFixed(1)), t.stopInfo2(P.reactTime.toFixed(1)));
  else {
    const g = sim.sig;
    lines.push(t.phase(g.phase + 1, g.phases.length, t.stages[g.stage], g.t.toFixed(1)), P.control === 2 ? t.actuated : t.cycleLbl(g.cycle.toFixed(0)));
  }
  return lines;
}
function briefLine(sim, i) {
  const t = T(), d = sim.meanDelay(), rb = !sim.net.signalised;
  return `${"AB"[i]} · ${t.junction[sim.type]} · ${t.delay} ${num(sim, d, 1)} ${t.sec}${losTxt(sim, d, (g) => ` · ${t.los} ${g}`)}`;
}
function statTable(sim) {
  const t = T(), rows = [t.tableHead];
  for (let d = 0; d < 4; d++) {
    const a = dispOf(d), cap = sim.armCapacity(a);
    rows.push([t.arms[d], P.demand[a].toFixed(0), num(sim, sim.armFlow(a), 0), num(sim, sim.armDelay(a), 1), String(sim.queueNow[a]),
      !warm(sim) || cap <= 0 || cap > 9999 ? "–" : cap.toFixed(0)]);
  }
  return rows;
}

function updateCompare() {
  const t = T(), [a, b] = pair.sims;
  const cell = (cls, txt) => el("span", { class: cls, text: txt });
  const da = a.meanDelay(), db = b.meanDelay();
  $("cmp").replaceChildren(
    cell("h k", ""), cell("h a", `A · ${t.junction[a.type]}`), cell("h b", `B · ${t.junction[b.type]}`),
    cell("k", t.throughput), cell("", num(a, a.flow(), 0)), cell("", num(b, b.flow(), 0)),
    cell("k", t.delay),
    cell("", warm(a) ? `${da.toFixed(1)} ${t.sec}${losTxt(a, da, (g) => ` (${g})`)}` : "–"),
    cell("", warm(b) ? `${db.toFixed(1)} ${t.sec}${losTxt(b, db, (g) => ` (${g})`)}` : "–"),
    cell("k", t.nearMiss), cell("", String(a.nearMisses())), cell("", String(b.nearMisses())),
  );
}

function updateTopline() {
  $("clock").textContent = T().clock(fmtTime(pair.time), SPEEDS[settings.speedIdx], !running, actualSpeed());
  $("demandLine").textContent = T().total(P.demand.reduce((x, y) => x + y, 0));
}

// ---------------------------------------------------------------- charts
function niceCeil(v) {
  const p = Math.pow(10, Math.floor(Math.log10(Math.max(v, 1e-9))));
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p;
  return 10 * p;
}
function drawChart(canvas, title, series, ref) {
  const r = canvas.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
  if (canvas.width !== Math.round(r.width * dpr)) { canvas.width = Math.round(r.width * dpr); canvas.height = Math.round(r.height * dpr); }
  const ctx = canvas.getContext("2d"), w = r.width, h = r.height;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  ctx.font = "11px Galmuri11, monospace"; ctx.textBaseline = "top";
  ctx.fillStyle = "#e8e6f5"; ctx.fillText(title, 10, 8);
  const px = 46, py = 30, pw = w - 58, ph = h - 54;
  let ymax = 10;
  for (const s of series) for (const v of s.v) ymax = Math.max(ymax, v);
  if (ref > 0) ymax = Math.max(ymax, ref);
  ymax = 4 * niceCeil(ymax * 1.05 / 4);
  const t1 = series[0].t;
  let tmax = Math.max(10, t1.length ? t1[t1.length - 1] : 0), tmin = t1.length ? t1[0] : 0;
  if (tmax - tmin < 10) tmin = Math.max(0, tmax - 10);
  const X = (t) => px + pw * (t - tmin) / (tmax - tmin), Y = (v) => py + ph - ph * clamp(v / ymax, 0, 1);
  ctx.strokeStyle = "#2a2340"; ctx.lineWidth = 1; ctx.fillStyle = "#8a84a8";
  for (let i = 0; i <= 4; i++) {
    const yy = Math.round(py + ph - ph * i / 4) + 0.5;
    ctx.beginPath(); ctx.moveTo(px, yy); ctx.lineTo(px + pw, yy); ctx.stroke();
    ctx.fillText((ymax * i / 4).toFixed(0), 6, yy - 6);
  }
  ctx.fillText(`${tmin.toFixed(0)} min`, px, py + ph + 6);
  const tl = `${tmax.toFixed(0)} min`; ctx.fillText(tl, px + pw - ctx.measureText(tl).width, py + ph + 6);
  if (ref > 0) { ctx.setLineDash([5, 5]); ctx.strokeStyle = "#8a84a8"; ctx.beginPath(); ctx.moveTo(px, Y(ref)); ctx.lineTo(px + pw, Y(ref)); ctx.stroke(); ctx.setLineDash([]); }
  for (const s of series) {
    ctx.strokeStyle = s.color; ctx.lineWidth = 2; ctx.beginPath();
    s.t.forEach((t, i) => (i ? ctx.lineTo(X(t), Y(s.v[i])) : ctx.moveTo(X(t), Y(s.v[i]))));
    ctx.stroke();
  }
  let lx = w - 12;
  for (const s of series.slice().reverse()) {
    const tw = ctx.measureText(s.name).width;
    lx -= tw; ctx.fillStyle = "#8a84a8"; ctx.fillText(s.name, lx, 8);
    lx -= 14; ctx.fillStyle = s.color; ctx.fillRect(lx, 10, 9, 8); lx -= 12;
  }
}
function updateCharts() {
  const [a, b] = pair.sims, t = T();
  const css = getComputedStyle(document.documentElement);
  const cA = css.getPropertyValue("--colA").trim() || "#ffa300", cB = css.getPropertyValue("--colB").trim() || "#22f2ff";
  const total = P.demand.reduce((x, y) => x + y, 0);
  drawChart($("chartFlow"), t.chartFlow, [{ name: "A", color: cA, t: a.histT, v: a.histFlow }, { name: "B", color: cB, t: b.histT, v: b.histFlow }], total);
  drawChart($("chartDelay"), t.chartDelay, [{ name: "A", color: cA, t: a.histT, v: a.histDelay }, { name: "B", color: cB, t: b.histT, v: b.histDelay }], -1);
}

// ---------------------------------------------------------------- language
function applyLang(next) {
  lang = next;
  try { localStorage.setItem("lang", lang); } catch (e) {}
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach((n) => { const v = T()[n.dataset.i18n]; if (typeof v === "string") n.textContent = v; });
  document.title = (lang === "ko" ? "교차로 실험실" : "Junction Lab") + " · ARTE_BANG";
  document.querySelectorAll(".lang button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.lang === lang)));
  refreshAll(); updateLoading(); updateCharts(); radioRelang();
}
document.querySelectorAll(".lang button").forEach((b) => b.addEventListener("click", () => applyLang(b.dataset.lang)));
// (the advanced settings button toggles itself inline in index.html, so it works even if this module fails)
// "the manual is further down": a smooth scroll to it
document.querySelectorAll(".mlink").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); $("explain").scrollIntoView({ behavior: "smooth" }); }));

// Simulation events -> short-lived marks on the panel (wall-clock time, so they
// stay visible at any simulation speed).
function drainEvents(sim, fx, now, hear) {
  for (const e of sim.events) {
    if (hear) hear(e);
    if (e.kind === "nearMiss" || e.kind === "crash") fx.rings.push({ x: e.x, y: e.y, t0: now, kind: e.kind });
    else fx.flash.set(e.vid, now + 1500);
  }
  sim.events.length = 0;
  if (fx.rings.length > 80) fx.rings.splice(0, fx.rings.length - 80);
  while (fx.rings.length && now - fx.rings[0].t0 > 2600) fx.rings.shift();
  if (fx.flash.size > 50) for (const [k, t] of fx.flash) if (t < now) fx.flash.delete(k);
}

// ---------------------------------------------------------------- panel buttons, full screen
refreshers.push(() => {
  for (const p of panels) {
    const lv = settings.stats || 0;
    p.root.querySelector("[data-stats]").textContent = `${T().statsBtn} ${["●●", "●○", "○○"][lv]}`;
    p.root.querySelector("[data-zoom=fit]").textContent = T().zfitBtn;
  }
});
const stage = $("stage");
function setFull(on) {
  if (on === stage.classList.contains("fs")) return;
  stage.classList.toggle("fs", on);
  stage.classList.remove("solo-A", "solo-B");
  refreshAll();
  // the real thing where the browser allows it; otherwise the panels just fill the window
  if (on && stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
  if (!on && document.fullscreenElement) document.exitFullscreen().catch(() => {});
  tipBox.hidden = true;
}
$("fsBtn").addEventListener("click", () => setFull(!stage.classList.contains("fs")));
document.addEventListener("fullscreenchange", () => { if (!document.fullscreenElement) setFull(false); });
document.addEventListener("keydown", (e) => {
  if (e.target.closest && e.target.closest("select, input[type=text]")) return;
  if (e.key === "f" || e.key === "F") setFull(!stage.classList.contains("fs"));
  else if (e.key === "Escape") setFull(false);
});
for (const p of panels)   // full screen: a panel's A/B tag shows that panel alone (and back)
  p.root.querySelector(".tag").addEventListener("click", () => {
    if (!stage.classList.contains("fs")) return;
    const k = `solo-${"AB"[p.i]}`, had = stage.classList.contains(k);
    stage.classList.remove("solo-A", "solo-B");
    if (!had) stage.classList.add(k);
    refreshAll();
  });
{   // the thin bar of controls shown in full screen
  const play = el("button", { type: "button", class: "btn go", onclick: () => { running = !running; refreshAll(); } });
  const spd = el("button", { type: "button", class: "btn", onclick: () => { settings.speedIdx = (settings.speedIdx + 1) % SPEEDS.length; saveSettings(); refreshAll(); } });
  const exit = el("button", { type: "button", class: "btn", onclick: () => setFull(false) });
  // which panels: both, or A or B alone
  const views = el("div", { class: "seg" });
  const vb = ["", "A", "B"].map((k) => {
    const b = el("button", { type: "button", onclick: () => { stage.classList.remove("solo-A", "solo-B"); if (k) stage.classList.add(`solo-${k}`); refreshAll(); } });
    views.append(b); return [k, b];
  });
  refreshers.push(() => {
    play.textContent = running ? T().pause : T().play; spd.textContent = `x${SPEEDS[settings.speedIdx]}`; exit.textContent = T().fsExit;
    for (const [k, b] of vb) {
      b.textContent = k ? T().fsOnly(k) : T().fsBoth;
      b.setAttribute("aria-pressed", String(k ? stage.classList.contains(`solo-${k}`) : !stage.classList.contains("solo-A") && !stage.classList.contains("solo-B")));
    }
  });
  $("fsctl").append(play, spd, views, exit);
}

// ---------------------------------------------------------------- sound
// The speaker button: off -> road noise -> Arte Reverie FM (road noise and music). Always starts off.
const sound = new Sound(), radio = new Radio(sound);
let soundMode = 0;
const NOTE = `<rect x="11" y="3" width="1" height="8"/><rect x="12" y="3" width="3" height="1"/><rect x="14" y="4" width="1" height="5"/><rect x="9" y="10" width="3" height="3"/><rect x="12" y="8" width="3" height="3"/>`;
const SPK = (waves, note) => `<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" shape-rendering="crispEdges" fill="currentColor">
  <rect x="1" y="6" width="3" height="4"/><rect x="4" y="5" width="1" height="6"/><rect x="5" y="4" width="1" height="8"/>
  <rect x="6" y="3" width="1" height="10"/><rect x="7" y="2" width="1" height="12"/>${note ? NOTE : waves
    ? `<rect x="10" y="6" width="1" height="4"/><rect x="12" y="4" width="1" height="2"/><rect x="13" y="6" width="1" height="4"/><rect x="12" y="10" width="1" height="2"/>`
    : `<rect x="10" y="5" width="1" height="1"/><rect x="11" y="6" width="1" height="1"/><rect x="12" y="7" width="2" height="2"/><rect x="14" y="5" width="1" height="1"/><rect x="13" y="6" width="1" height="1"/><rect x="11" y="9" width="1" height="1"/><rect x="10" y="10" width="1" height="1"/><rect x="14" y="10" width="1" height="1"/><rect x="13" y="9" width="1" height="1"/>`}</svg>`;
function soundPanels() {
  const [ra, rb] = panels.map((p) => p.root.getBoundingClientRect());
  const shownA = ra.width > 0, shownB = rb.width > 0;
  const apart = shownA && shownB && rb.left >= ra.right - 4;   // side by side: A left, B right
  return panels.map((p) => ({
    sim: pair.sims[p.i], view: p.view, mirror: mirror(),
    visible: p.i === 0 ? shownA : shownB, pan: apart ? (p.i === 0 ? -0.6 : 0.6) : 0,
  }));
}
const announcer = new Announcer({
  P, radio,
  junction: (type) => T().junction[type],
  arm: (sim, a) => (lang === "en" ? ["north", "east", "south", "west"][dispOf(a)] : armName(a).replace(/쪽$/, "")),
  side: (i) => {
    const [ra, rb] = panels.map((p) => p.root.getBoundingClientRect());
    const apart = rb.left >= ra.right - 4;
    return (lang === "en" ? (apart ? ["left", "right"] : ["top", "bottom"]) : apart ? ["왼쪽", "오른쪽"] : ["위쪽", "아래쪽"])[i];
  },
  lang: () => lang,
  los: (sim) => (sim.net.interchange || !warm(sim) ? null : losLetter(sim.meanDelay(), !sim.net.signalised)),
  speed: () => SPEEDS[settings.speedIdx], running: () => running, leftHand: () => settings.side === "L",
});
// the radio's display, a ticker: the lines run from right to left, with a breath of 10-18 s between
// one leaving the right edge and the next coming in (while it is empty, the station's slogan stands
// there, dimmed); what is playing stands at the right end
const TICK = 70, BREATH = [10, 18];   // px a second; s between two lines (at random)
const ticker = { items: [], last: 0, nextAt: 0 };
function tickerAdd(text, link, x, ad) {
  const tx = el("span", { class: ad ? "tx spot" : "tx" });
  tx.append(el("span", { class: "sep", text: "◆" }));
  tx.append(document.createTextNode(text));
  if (link) { tx.append(" "); tx.append(el("a", { href: link, target: "_blank", rel: "noopener", text: "▶" })); }
  $("radioTrack").append(tx);
  const it = { el: tx, x: x ?? $("radioTrack").clientWidth, w: tx.scrollWidth };
  tx.style.transform = `translateX(${it.x}px)`;
  ticker.items.push(it);
}
function tickerStep(now) {
  const W = $("radioTrack").clientWidth, dt = Math.min(0.1, Math.max(0, (now - ticker.last) / 1000));
  ticker.last = now;
  if (!W) return;
  for (const it of ticker.items) { it.x -= TICK * dt; it.el.style.transform = `translateX(${it.x.toFixed(1)}px)`; }
  while (ticker.items.length && ticker.items[0].x + ticker.items[0].w < 0) ticker.items.shift().el.remove();
  idleStep(now, W);
  const tail = ticker.items[ticker.items.length - 1];
  if (tail && tail.x + tail.w > W) { ticker.nextAt = 0; return; }   // (the last line still coming in)
  if (!ticker.nextAt) ticker.nextAt = Math.max(now + 1000 * (BREATH[0] + (BREATH[1] - BREATH[0]) * Math.random()), idle ? idle.at + idle.read : 0);
  if (now < ticker.nextAt) return;
  ticker.nextAt = 0;
  const line = announcer.next(pair.sims);
  tickerAdd(line.text, line.link, W, line.ad);
}
// the empty ticker: the slogan and a piece of advice, in turn, in two lines at most (a smaller
// type if it needs more). Advice waits to be read before the next line comes in
let idle = null;   // { at, read } while it stands
function idleStep(now, W) {
  const box = $("radioIdle"), empty = !ticker.items.length;
  if (!empty) { if (idle) { idle = null; box.classList.remove("on"); } return; }
  if (!idle) {
    const tip = announcer.tip(pair.sims);
    box.textContent = tip || T().slogan; box.classList.toggle("tip", !!tip); box.classList.remove("small");
    box.classList.add("on");
    if (box.offsetHeight > $("radioTrack").clientHeight + 1) box.classList.add("small");
    idle = { at: now, read: tip ? 1000 * Math.max(5, 0.09 * tip.length) : 0 };
    if (ticker.nextAt) ticker.nextAt = Math.max(ticker.nextAt, now + idle.read);
  }
}
// the long corner: the ticker stops, and the station's lines stand in the bar one after another
// (as long as each takes to read), the music stopped, then the next song
let corner = null;   // { timer }
function runCorner(next, go) {
  if (!soundMode) return;
  tickerClear(); $("radioIdle").classList.remove("on");
  const box = $("radioCorner"), make = () => announcer.corner(pair.sims, lang === "ko" ? next.ko : next.en);
  let lines = make();
  box.hidden = false; $("radioTrack").hidden = true;
  let k = 0, parts = [];
  const show = () => {
    if (!parts.length) {
      if (k >= lines.length) { endCorner(); go(); return; }
      const L = lines[k++];
      box.classList.toggle("spot", !!L.ad); parts = cornerParts(L, box);
    }
    const P = parts.shift();
    fillCorner(box, P.text, P.links, P.more);
    box.classList.remove("in"); void box.offsetWidth; box.classList.add("in");
    corner = { relang, timer: setTimeout(show, 1000 * Math.min(9, Math.max(4, 1.5 + 0.08 * P.text.length))) };
  };
  // the language changed in the middle: the same part of the corner again, in the new language
  const relang = () => { clearTimeout(corner.timer); lines = make(); k = Math.max(0, k - 1); parts = []; show(); };
  show();
}
// one part of a corner line: its words, the links (on the last part), ▸ if more is to come
function fillCorner(box, text, links, more) {
  const inner = el("span");
  inner.append(document.createTextNode(text));
  for (const [label, href] of links || []) { inner.append(" "); inner.append(el("a", { href, target: "_blank", rel: "noopener", text: `▶ ${label}` })); }
  if (more) inner.append(el("span", { class: "more", text: " ▸" }));
  box.replaceChildren(inner);
  return inner;
}
// a corner line cut into parts of two rows at most, at the ends of sentences (or, for a sentence
// too long by itself, between words), measured in the bar as it is now
function cornerParts(L, box) {
  const maxH = 2 * parseFloat(getComputedStyle(box).lineHeight) + 2;
  const fits = (text, last) => fillCorner(box, text, last ? L.links : null, !last).offsetHeight <= maxH;
  const units = (L.text.match(/.*?[.?!][’'”]?(?:\s+|$)|.+$/g) || [L.text]).filter((u) => u.trim());
  const out = []; let cur = "";
  while (units.length) {
    const u = units.shift();
    if (fits((cur + u).trim(), !units.length)) { cur += u; continue; }
    if (!cur) {
      const commas = u.match(/.*?,\s+|.+$/g) || [u], words = u.match(/\S+\s*/g) || [u];
      if (commas.length > 1) { units.unshift(...commas); continue; }   // (at a comma first, then between words)
      if (words.length > 1) { units.unshift(...words); continue; }
      cur = u; continue;   // (one word longer than two rows: it stands as it is)
    }
    out.push(cur.trim()); cur = ""; units.unshift(u);
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((text, i) => ({ text, links: i === out.length - 1 ? L.links : null, more: i < out.length - 1 }));
}
function endCorner() {
  if (corner) clearTimeout(corner.timer);
  corner = null; $("radioCorner").hidden = true; $("radioTrack").hidden = false; ticker.nextAt = 0;
}
// the language changed: the station switches at once (what was running in the old one goes)
function radioRelang() {
  if (!soundMode) return;
  if (corner) corner.relang();
  else tickerClear();
}
function tickerClear() {
  idle = null; $("radioIdle").classList.remove("on"); for (const it of ticker.items) it.el.remove(); ticker.items = []; ticker.nextAt = 0; }
{
  const b = $("sndBtn"), vol = $("sndVol"), bgm = $("bgmVol");
  vol.value = settings.sfxVol ?? 70; sound.setVolume(+vol.value);
  bgm.value = settings.bgmVol ?? 60; radio.setVolume(+bgm.value);
  vol.addEventListener("input", () => { sound.setVolume(+vol.value); settings.sfxVol = +vol.value; saveSettings(); });
  bgm.addEventListener("input", () => { radio.setVolume(+bgm.value); settings.bgmVol = +bgm.value; saveSettings(); });
  const show = () => {
    b.innerHTML = SPK(soundMode > 0, soundMode === 2); b.setAttribute("aria-pressed", String(soundMode > 0));
    $("sfxRow").hidden = $("bgmRow").hidden = soundMode === 0;
    $("radioBar").hidden = false; $("radioBar").classList.toggle("off", soundMode === 0);
    if (soundMode) $("radioHint").hidden = true;
    $("radioHint").style.setProperty("--barH", `${$("radioBar").offsetHeight}px`);   // (phones: the bubble hangs below it)
  };
  // sound off, the folded bar is a button too; the first time a bubble points at it (for 20 s,
  // or until the sound is turned on: then never again)
  $("radioBar").addEventListener("click", (e) => { if (!soundMode && !e.target.closest("a")) b.click(); });
  if (!settings.radioHinted) {
    $("radioHint").hidden = false;
    setTimeout(() => { $("radioHint").hidden = true; }, 20000);
  }
  let nowSong = null;
  const drawSong = () => {   // (on a phone only the title: the credit part is hidden there)
    if (!nowSong) return;
    $("radioSong").replaceChildren(document.createTextNode(`♪ ${lang === "ko" ? nowSong.ko : nowSong.en}`), el("span", { class: "by", text: ` — Arte Reverie (${T().composer})` }));
  };
  const onSong = (song) => { nowSong = song; drawSong(); };
  refreshers.push(drawSong);   // (the title follows the language)
  b.addEventListener("click", () => {
    // one press: road noise, effects and the radio together (either can be turned down on its own)
    soundMode = soundMode ? 0 : 2;
    if (soundMode && !settings.radioHinted) { settings.radioHinted = true; saveSettings(); }
    show();   // (the ticker must be on screen before a line is measured for it)
    if (soundMode) {
      if (!sound.start(panels.length)) { soundMode = 0; show(); return; }
      tickerClear(); announcer.reset(); ticker.last = performance.now();
      tickerAdd(T().onAir);
      radio.start(onSong, runCorner);
    } else { radio.stop(); sound.stop(); tickerClear(); endCorner(); }
    show();
  });
  document.addEventListener("visibilitychange", () => radio.hidden(document.hidden));
  show();
}

// ---------------------------------------------------------------- main loop
buildControls();
applyLang(lang);
for (const s of pair.sims) requestGround(s);

let last = performance.now(), lastSlow = 0, lastChart = 0, simRate = 1;
const actualSpeed = () => (running && simRate < 0.85 * SPEEDS[settings.speedIdx] ? Math.max(1, Math.round(simRate)) : 0);
function frame(now) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (running) {
    accum += dt * SPEEDS[settings.speedIdx];
    // at most ~14 ms of simulation a frame, so the picture stays smooth: with a great many cars
    // the run simply goes slower than asked (the clock shows the speed actually reached)
    let steps = 0;
    const t0 = performance.now();
    while (accum >= DT && steps < 240) {
      pair.step(); accum -= DT; steps++;
      if (performance.now() - t0 > 14) { accum = 0; break; }
    }
    if (steps >= 240) accum = 0;   // cannot keep up: drop the backlog rather than spiral
    if (dt > 0) simRate += (steps * DT / dt - simRate) * Math.min(1, dt * 2);
  }
  // small panels: the numbers move out of the picture into the compare bar above it
  const shown = panels.filter((p) => p.root.offsetWidth > 0).map((p) => p.view.w);   // (full screen may show one panel only)
  const compact = isPhone() || Math.min(...shown, 1e9) < 470;
  document.body.classList.toggle("compact", compact);
  const ears = soundPanels(), quiet = SPEEDS[settings.speedIdx] >= 8;
  for (const p of panels) {
    const sim = pair.sims[p.i];
    drainEvents(sim, p.fx, now, (e) => { if (soundMode) sound.event(p.i, ears[p.i], e, quiet); announcer.event(p.i, e, sim.time); });
    drawPanel(p.ctx, p.view, sim, {
      dpr: p.dpr, mirror: mirror(), ground: groundCache.get(groundKey(sim)) || null,
      sprites, style: settings.style, overlay: settings.overlay, time: sim.time,
      showAggr: settings.showAggr, fx: p.fx, now, layer: settings.layer,
    });
    const lvl = settings.stats || 0;   // 0 everything, 1 one line, 2 none
    // small panels: the numbers live in the compare bar, except in full screen (one line at most)
    const fs = stage.classList.contains("fs"), sb = p.root.querySelector("[data-stats]"), hideSb = compact && !fs;
    if (sb.hidden !== hideSb) sb.hidden = hideSb;
    if (!compact && lvl === 0) drawStats(p.ctx, p.view, statLines(sim, p.i), statTable(sim), p.dpr);
    else if ((!compact || fs) && lvl < 2) drawStats(p.ctx, p.view, [briefLine(sim, p.i)], null, p.dpr);
    drawArmLabels(p.ctx, p.view, sim, mirror(), [0, 1, 2, 3].map(armName), p.dpr, settings.style);
  }
  if (soundMode) sound.update(ears, quiet, running);
  if (soundMode === 2) { announcer.tick(pair.sims); if (!corner) tickerStep(now); }
  if (now - lastSlow > 250) { lastSlow = now; updateTopline(); if (compact) updateCompare(); }
  if (now - lastChart > 1000) { lastChart = now; updateCharts(); }
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// for debugging in the console
window.junctionLab = { pair, P, settings, panels, sound, radio, announcer };
