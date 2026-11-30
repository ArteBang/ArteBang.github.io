// Sound: everything synthesised with Web Audio, nothing downloaded.
//  - road noise, one stream per panel, as heard from a flat up the road: a soft bed of tyre noise
//    and idling that grows with the cars on screen; now and then (10-25 s apart) one car pulling
//    away hard is heard on its own; very rarely a car that had waited at a red light starts its
//    engine again as it moves off (stop-start)
//  - the tyre squeal, the engine and the engine starting are recordings (sounds/*.mp3, from Splice,
//    royalty-free), each played a little faster or slower every time; until the squeal has loaded,
//    a synthesised one
//  - event sounds: a horn when an aggressive driver causes a near miss (at most one every 2 s), a
//    tyre squeal on hard braking (over 6 m/s²; at most about three a minute, or it grates), a crash (with the crash option); none at x8 and over
//  - each panel's sound on its own side when the panels sit side by side, else in the middle
// The context starts on the click that turns sound on (browsers allow sound only after one).

const HORN_GAP = 2, SQUEAL_GAP = [15, 25], BRAKE_LIMIT = -6, ROAD = 0.3;   // (squeals 15-25 s apart at random, a panel; ROAD: the bed of road noise at full load)
const LEVEL = 1.1, FADE = 0.5;   // master level, and the fade when sound goes on or off (s)
const FADE_CURVE = Float32Array.from({ length: 64 }, (_, i) => Math.cos((i / 63) * Math.PI / 2));
const REV_GAP = [10, 25], REV = 0.22;   // seconds between engines heard on their own (at random), and how loud
const START_P = 0.04, START_GAP = 45, START = 0.3, START_WAIT = 8;   // engine starting: chance, s apart at least, how loud, red-light wait (sim s)
// sample-and-hold noise at rate hz (for the jitter of a tyre slipping and gripping)
function steps(ac, secs, hz) {
  const n = Math.floor(ac.sampleRate * secs), b = ac.createBuffer(1, n, ac.sampleRate), d = b.getChannelData(0), k = Math.floor(ac.sampleRate / hz);
  let v = 0;
  for (let i = 0; i < n; i++) { if (i % k === 0) v = Math.random() * 2 - 1; d[i] = v; }
  return b;
}
function grit(ac, amount) {   // soft clipping, to roughen a sound
  const w = ac.createWaveShaper(), n = 1024, c = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; c[i] = Math.tanh(amount * x) / Math.tanh(amount); }
  w.curve = c; return w;
}

function noiseBuffer(ac, secs, brown) {
  const n = Math.floor(ac.sampleRate * secs), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < n; i++) {
    const w = Math.random() * 2 - 1;
    if (brown) { last = (last + 0.02 * w) / 1.02; d[i] = last * 3.5; } else d[i] = w;
  }
  return buf;
}

export class Sound {
  constructor() {
    this.ac = null; this.on = false;
    this.panel = [];          // per panel: { pan, gain, tyre, lp, rumble, rumbleGain, lastHorn, nextSqueal, ... }
    this.braked = new Map();  // vehicle id -> time of its last squeal (s, audio clock)
  }
  start(nPanels, offline = null) {   // (offline: an OfflineAudioContext, to render a preview)
    if (!this.ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC && !offline) return false;
      this.ac = offline || new AC();
      const ac = this.ac;
      // master: faded in and out as sound goes on and off; sfx (into it): the effects' volume
      this.master = ac.createGain(); this.master.gain.value = 0;
      this.sfx = ac.createGain(); this.sfx.gain.value = this.sfxGain(); this.sfx.connect(this.master);
      const comp = ac.createDynamicsCompressor(); comp.threshold.value = -14; comp.ratio.value = 4;
      this.master.connect(comp).connect(ac.destination);
      this.white = noiseBuffer(ac, 2, false);
      const brown = noiseBuffer(ac, 4, true);
      for (let i = 0; i < nPanels; i++) {
        const pan = ac.createStereoPanner(), gain = ac.createGain();
        gain.gain.value = 0; pan.connect(this.sfx); gain.connect(pan);
        // the bed: tyre noise (brown noise, low-passed; the cut-off follows the speed)
        const tyre = ac.createBufferSource(); tyre.buffer = brown; tyre.loop = true;
        tyre.playbackRate.value = 0.97 + 0.06 * Math.random();
        const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 300; lp.Q.value = 0.3;
        tyre.connect(lp).connect(gain); tyre.start(0, Math.random() * 3);
        // ... and a far-off idling murmur (two detuned saws, low-passed) for queues
        const rumbleGain = ac.createGain(); rumbleGain.gain.value = 0;
        const rlp = ac.createBiquadFilter(); rlp.type = "lowpass"; rlp.frequency.value = 140;
        const rumble = [38, 41.5].map((f) => { const o = ac.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.connect(rlp); o.start(); return o; });
        rlp.connect(rumbleGain).connect(gain);
        this.panel.push({ pan, gain, lp, rumble, rumbleGain, lastHorn: -99, nextSqueal: 0, nextRev: 4 + 8 * Math.random(), lastStart: -99, stopped: new Map() });
      }
      this.loadSqueal();
      if (offline) { this.on = true; return true; }
      document.addEventListener("visibilitychange", () => {
        if (!this.ac) return;
        if (document.hidden) this.ac.suspend(); else if (this.on) this.ac.resume();
      });
    }
    this.on = true;
    clearTimeout(this.sleep);
    this.ac.resume();
    const t = this.ac.currentTime, m = this.master.gain;   // (fade in)
    m.cancelScheduledValues(t); m.setValueAtTime(m.value, t); m.linearRampToValueAtTime(LEVEL, t + FADE);
    return true;
  }
  loadSqueal() {
    if (this.squealBuf !== undefined) return;
    this.squealBuf = null; this.revBuf = null; this.rev2Buf = null; this.startBuf = null;
    const get = (name, key) => fetch(new URL(`sounds/${name}.mp3`, document.baseURI)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject()))
      .then((b) => this.ac.decodeAudioData(b)).then((buf) => { this[key] = buf; }).catch(() => {});
    get("squeal", "squealBuf"); get("rev", "revBuf"); get("rev2", "rev2Buf"); get("start", "startBuf");
  }
  // a recording, from offset off for len s (all of it if not given), at speed rate, fading at the end
  // (fade: the length of the fade at the end, s; a smooth quarter-cosine, not a straight cut)
  play(buf, pan, vol, rate, at, off = 0, len = null, fade = 0.15) {
    const ac = this.ac, t = at ?? ac.currentTime, b = ac.createBufferSource(), g = ac.createGain();
    const L = len ?? (buf.duration - off) / rate, F = Math.min(fade, L * 0.8);
    b.buffer = buf; b.playbackRate.value = rate;
    g.gain.setValueAtTime(1, t); g.gain.setValueCurveAtTime(FADE_CURVE, t + L - F, F);
    b.connect(g).connect(this.out(pan, vol)); b.start(t, off); b.stop(t + L + 0.02);
  }
  stop() {
    this.on = false;
    if (!this.ac) return;
    const t = this.ac.currentTime, m = this.master.gain;   // (fade out, then let the context sleep)
    m.cancelScheduledValues(t); m.setValueAtTime(m.value, t); m.linearRampToValueAtTime(0, t + FADE);
    clearTimeout(this.sleep);
    this.sleep = setTimeout(() => { if (!this.on) this.ac.suspend(); }, FADE * 1000 + 100);
  }
  // effects volume, 0..100 (as the slider shows it; heard roughly in proportion)
  setVolume(v) {
    this.vol = v;
    if (this.ac) this.sfx.gain.setTargetAtTime(this.sfxGain(), this.ac.currentTime, 0.05);
  }
  sfxGain() { const v = (this.vol ?? 70) / 100; return 2 * v * v; }
  // Each frame. panels: [{ sim, view, mirror, visible, pan }]; quiet: events off (x8 and over);
  // running: false when paused (the road noise fades out)
  update(panels, quiet, running) {
    if (!this.on || !this.ac || this.ac.state !== "running") return;
    const t = this.ac.currentTime;
    panels.forEach((q, k) => {
      const P = this.panel[k];
      if (!P) return;
      P.pan.pan.setTargetAtTime(q.pan, t, 0.1);
      if (!q.visible) { P.gain.gain.setTargetAtTime(0, t, 0.2); return; }
      // cars on screen: a loudness that grows with their number and speed, but saturates
      const { sim, view, mirror } = q;
      let load = 0, vs = 0, n = 0, slow = 0;
      const m = 30 / view.z, cand = [], R = 0.5 * Math.hypot(view.w, view.h);   // (a margin, so cars just off the edge still count a little)
      for (const V of sim.veh) {
        const p = sim.posAlong(V, 0), s = view.toScreen(p, mirror);
        if (s.x < -m || s.y < -m || s.x > view.w + m || s.y > view.h + m) continue;
        n++; vs += V.v;
        // a car that might be heard on its own: pulling away hard, or going past fast near the middle
        const d = Math.hypot(s.x - view.w / 2, s.y - view.h / 2) / R;
        if (V.acc > 1 && V.v > 1.5 && V.v < 10) cand.push([V.acc * (1 - 0.7 * Math.min(1, d)), V, s.x]);
        // a car moving off after a long wait (a red light): now and then its engine starts again
        if (V.v < 0.3) { if (!P.stopped.has(V.id)) P.stopped.set(V.id, sim.time); }
        else if (P.stopped.has(V.id)) {
          const waited = sim.time - P.stopped.get(V.id); P.stopped.delete(V.id);
          if (!quiet && running && this.startBuf && waited > START_WAIT && t - P.lastStart > START_GAP && Math.random() < START_P) {
            P.lastStart = t; this.play(this.startBuf, this.side(q, s.x), START, 0.95 + 0.1 * Math.random(), undefined, 0, null, 0.4);
          }
        }
        load += 0.12 + (V.v / 22) ** 2;
        if (V.v < 4) slow++;
        // hard braking: a squeal (one car at a time, not too often)
        if (!quiet && V.acc < BRAKE_LIMIT && V.v > 3 && t > P.nextSqueal && t - (this.braked.get(V.id) ?? -99) > 4) {
          P.nextSqueal = t + SQUEAL_GAP[0] + (SQUEAL_GAP[1] - SQUEAL_GAP[0]) * Math.random(); this.braked.set(V.id, t);
          this.squeal(P, this.side(q, s.x));
        }
      }
      const vMean = n ? vs / n : 0;
      const level = running ? 1 - Math.exp(-load / 6) : 0;
      P.gain.gain.setTargetAtTime(ROAD * level, t, 0.4);
      P.lp.frequency.setTargetAtTime(150 + 35 * vMean, t, 0.5);
      if (P.stopped.size > 300) for (const [id, ts] of P.stopped) if (sim.time - ts > 600) P.stopped.delete(id);
      if (running && t > P.nextRev && cand.length && (this.revBuf || this.rev2Buf)) {
        cand.sort((a, b) => b[0] - a[0]);
        const [, V, x] = cand[0];
        this.rev(this.side(q, x), (V.heavy ? 0.72 : 0.9) + 0.2 * Math.random());
        P.nextRev = t + REV_GAP[0] + (REV_GAP[1] - REV_GAP[0]) * Math.random();
      }
    });
    if (this.braked.size > 400) for (const [id, tt] of this.braked) if (t - tt > 5) this.braked.delete(id);
  }
  // an event from a panel's simulation (near miss, crash): called before the events are cleared
  event(k, q, e, quiet) {
    if (!this.on || !this.ac || this.ac.state !== "running" || quiet || !q.visible) return;
    const P = this.panel[k], t = this.ac.currentTime;
    const s = q.view.toScreen(e, q.mirror);
    if (s.x < 0 || s.y < 0 || s.x > q.view.w || s.y > q.view.h) return;
    if (e.kind === "crash") this.crash(P, this.side(q, s.x));
    else if (e.kind === "nearMiss" && e.aggr && t - P.lastHorn > HORN_GAP) { P.lastHorn = t; this.horn(P, this.side(q, s.x)); }
  }
  // one engine heard on its own: one of four takes cut from the two recordings (never the same twice
  // running), each a little faster or slower
  rev(pan, rate, at) {
    // [recording, from (s), how long (s), loudness, fade at the end (s): long, so it dies away]
    const takes = [
      [this.revBuf, 0, 3.2, 1, 1.4],    // a full rev, dying away
      [this.revBuf, 0, 1.6, 1, 0.9],    // just a blip of the throttle
      [this.rev2Buf, 0, 2.1, 1.6, 1.0], // a gentle pull away
      [this.rev2Buf, 2.2, 2.7, 1, 1.2], // a hard pull away
    ].map((tk, i) => [...tk, i]).filter((tk) => tk[0] && tk[5] !== this.lastTake);
    if (!takes.length) return;
    const [buf, off, len, vol, fade, i] = takes[Math.floor(Math.random() * takes.length)];
    this.lastTake = i;
    this.play(buf, pan, REV * vol, rate, at, off, Math.min(len, buf.duration - off) / rate, fade / rate);
  }
  side(q, x) { return Math.max(-1, Math.min(1, q.pan + 0.35 * (x / q.view.w - 0.5))); }

  // one-off voices, each through its own panner to the master
  out(pan, vol) {
    const ac = this.ac, p = ac.createStereoPanner(), g = ac.createGain();
    p.pan.value = pan; g.gain.value = vol; g.connect(p).connect(this.sfx);
    return g;
  }
  horn(P, pan, at) {
    const ac = this.ac, t = at ?? ac.currentTime, out = this.out(pan, 0.11);
    const twice = Math.random() < 0.4, k = 0.96 + 0.08 * Math.random();
    const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 2600; lp.Q.value = 2;
    const env = ac.createGain(); env.gain.value = 0;
    lp.connect(env).connect(out);
    const beeps = twice ? [[0, 0.16], [0.24, 0.42]] : [[0, 0.45]];
    for (const [a, b] of beeps) {
      env.gain.setValueAtTime(0, t + a); env.gain.linearRampToValueAtTime(1, t + a + 0.012);
      env.gain.setValueAtTime(1, t + b - 0.03); env.gain.linearRampToValueAtTime(0, t + b);
    }
    for (const f of [415, 523]) {   // (the usual two-tone car horn, a major third apart)
      const o = ac.createOscillator(); o.type = "sawtooth"; o.frequency.value = f * k;
      o.connect(lp); o.start(t); o.stop(t + beeps[beeps.length - 1][1] + 0.05);
    }
  }
  squeal(P, pan, at) {
    if (this.squealBuf) {   // the recording: part of it, a little faster or slower each time
      this.play(this.squealBuf, pan, 0.3, 0.9 + 0.2 * Math.random(), at, 0.12 * Math.random(), 0.55 + 0.4 * Math.random());
      return;
    }
    // a short scrub of rubber (ABS keeps it short): no clean tone, but a few bands of noise that
    // grip and slip at random (stick-slip), roughened, falling a little; and the scrape under it
    const ac = this.ac, t = at ?? ac.currentTime, dur = 0.3 + 0.2 * Math.random(), out = this.out(pan, 0.16);
    const env = ac.createGain(); env.connect(out);
    env.gain.setValueAtTime(0, t); env.gain.linearRampToValueAtTime(1, t + 0.02);
    env.gain.setValueAtTime(1, t + dur * 0.6); env.gain.linearRampToValueAtTime(0, t + dur);
    const sh = grit(ac, 3); sh.connect(env);
    const nz = ac.createBufferSource(); nz.buffer = this.white; nz.loop = true; nz.start(t, Math.random()); nz.stop(t + dur + 0.05);
    const f0 = 1500 + 600 * Math.random();
    for (const [k, q, g] of [[1, 3, 0.7], [1.55, 4, 0.5], [2.3, 5, 0.35]]) {
      const bp = ac.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = q;
      bp.frequency.setValueAtTime(f0 * k, t); bp.frequency.linearRampToValueAtTime(f0 * k * 0.85, t + dur);
      const jit = ac.createBufferSource(); jit.buffer = steps(ac, dur + 0.1, 70 + 60 * Math.random());
      const am = ac.createGain(); am.gain.value = g * 0.6;            // (0.6 steady, plus or minus the jitter)
      const jd = ac.createGain(); jd.gain.value = g * 0.4; jit.connect(jd).connect(am.gain);
      nz.connect(bp).connect(am).connect(sh); jit.start(t); jit.stop(t + dur + 0.05);
    }
    const sc = ac.createBiquadFilter(); sc.type = "lowpass"; sc.frequency.value = 600;
    const sg = ac.createGain(); sg.gain.value = 0.5; nz.connect(sc).connect(sg).connect(env);
  }
  crash(P, pan, at) {
    const ac = this.ac, t = at ?? ac.currentTime, out = this.out(pan, 0.3);
    // the thump
    const th = ac.createOscillator(), tg = ac.createGain(); th.frequency.setValueAtTime(90, t); th.frequency.exponentialRampToValueAtTime(40, t + 0.25);
    tg.gain.setValueAtTime(1, t); tg.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
    th.connect(tg).connect(out); th.start(t); th.stop(t + 0.4);
    // the crunch: noise, low-passed and falling
    const nz = ac.createBufferSource(); nz.buffer = this.white;
    const lp = ac.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.setValueAtTime(3500, t); lp.frequency.exponentialRampToValueAtTime(300, t + 0.6);
    const ng = ac.createGain(); ng.gain.setValueAtTime(0.9, t); ng.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    nz.connect(lp).connect(ng).connect(out); nz.start(t); nz.stop(t + 0.75);
    // bent metal: a few clangs that ring off
    for (let i = 0; i < 4; i++) {
      const o = ac.createOscillator(), g = ac.createGain(), at = t + 0.01 + 0.05 * Math.random();
      o.type = "triangle"; o.frequency.value = 500 + 2200 * Math.random();
      g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.18, at + 0.005); g.gain.exponentialRampToValueAtTime(0.001, at + 0.25 + 0.35 * Math.random());
      o.connect(g).connect(out); o.start(at); o.stop(at + 0.7);
    }
    // bits of glass
    for (let i = 0; i < 5; i++) {
      const at = t + 0.08 + 0.4 * Math.random(), b = ac.createBufferSource(); b.buffer = this.white;
      const hp = ac.createBiquadFilter(); hp.type = "bandpass"; hp.frequency.value = 5000 + 3000 * Math.random(); hp.Q.value = 6;
      const g = ac.createGain(); g.gain.setValueAtTime(0.5, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.06);
      b.connect(hp).connect(g).connect(out); b.start(at, Math.random()); b.stop(at + 0.08);
    }
  }
}
