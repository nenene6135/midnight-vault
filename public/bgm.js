// 背景音樂《踮腳尖》：原創曲，由瀏覽器即時演奏，沒有外部音檔
const BGM = (() => {
  const BEAT = 60 / 108, BAR = 4 * BEAT;   // 四拍子，每小節 8 個八分音符
  const SWING = 0.62;                      // 後半拍稍微晚一點，才有搖擺感
  const LOUD = 0.91;
  const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  const hz = n => { const m = n.match(/^([A-G])([#b]?)(\d)$/); return 440 * 2 ** ((SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12 * (+m[3] + 1) - 69) / 12); };
  const when = e => (Math.floor(e / 2) + (e % 2 ? SWING : 0)) * BEAT; // 第 e 個八分音符的時間
  // 和弦：[走路貝斯, 換一種走法, 撥弦和音]
  const CH = {
    Dm: ['D2 F2 A2 F2', 'D3 C3 A2 F2', 'F3 A3 D4'], Gm: ['G2 Bb2 D3 Bb2', 'G2 A2 Bb2 D3', 'G3 Bb3 D4'],
    A7: ['A2 C#3 E3 C#3', 'A2 G2 E2 C#3', 'G3 C#4 E4'], Bb: ['Bb2 D3 F3 D3', 'Bb2 A2 F2 D2', 'F3 Bb3 D4'],
    F: ['F2 A2 C3 A2', 'F2 G2 A2 C3', 'F3 A3 C4'], C7: ['C3 E3 G3 E3', 'C3 Bb2 G2 E2', 'E3 Bb3 C4'], Am: ['A2 C3 E3 C3', 'A2 G2 E2 C3', 'E3 A3 C4'],
  };
  // 旋律：音名:長度（八分音符），- 是休止；每段 8 小節
  const PART = {
    A: ['Dm Gm A7 Dm Dm Bb A7 Dm', 'D5:1 -:1 A4:1 -:1 F5:2 E5:1 D5:1 | Bb4:2 -:1 D5:1 G5:2 -:2 | E5:1 -:1 C#5:1 -:1 G5:2 F5:1 E5:1 | F5:2 D5:1 A4:3 -:2 | D5:1 -:1 A4:1 -:1 F5:2 G5:1 A5:1 | Bb5:3 A5:1 F5:2 D5:2 | G5:1 F5:1 E5:1 C#5:1 A4:2 C#5:2 | D5:3 -:5'],
    B: ['F C7 Dm Am Gm C7 A7 A7', 'C5:2 A5:3 G5:1 F5:2 | E5:2 G5:2 Bb5:3 -:1 | A5:2 F5:1 D5:3 E5:1 F5:1 | E5:4 C5:2 -:2 | D5:2 G5:3 F5:1 D5:2 | E5:1 F5:1 G5:2 Bb5:2 G5:2 | A5:2 -:1 G5:1 E5:2 C#5:2 | E5:1 -:1 C#5:1 -:1 A4:2 -:2'],
    T: ['Dm Dm Gm Gm Bb Gm A7 A7', 'D5:1 -:7 | -:4 A4:1 D5:1 F5:1 -:1 | G5:1 -:7 | -:4 D5:1 G5:1 Bb5:1 -:1 | F5:1 -:3 D5:1 -:3 | Bb4:1 -:3 D5:1 -:3 | E5:1 -:1 G5:1 -:1 C#5:1 -:1 E5:1 -:1 | A5:4 -:4'],
  };
  // 一輪的順序，和每一段由誰主奏（T 是屏住呼吸的安靜段落）
  const FORM = [['A', 'vibe'], ['A', 'reed'], ['B', 'vibe'], ['A', 'pluck'], ['T', 'pluck'], ['B', 'reed'], ['A', 'vibe+reed'], ['T', 'vibe']];
  const bars = FORM.flatMap(([p, lead]) => {
    const [chords, tune] = PART[p], mel = tune.split('|');
    return chords.split(' ').map((c, i) => ({ chord: CH[c], alt: i % 2, soft: p === 'T', lead, notes: mel[i].trim().split(' ').map(x => { const [n, d] = x.split(':'); return [n, +d]; }) }));
  });

  function band(ctx, dest) {
    const out = ctx.createGain(); out.gain.value = LOUD; out.connect(dest);
    const wet = ctx.createGain(), rev = ctx.createConvolver(), len = Math.floor(ctx.sampleRate * 1.6), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
    rev.buffer = ir; wet.gain.value = 0.25; wet.connect(rev).connect(out);
    const nb = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    function voice(t, dur, f, vol, { type = 'sine', atk = 0.004, lp = 0, vib = 0, hold = false } = {}) {
      const s = ctx.createOscillator(), g = ctx.createGain(); s.type = type; s.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + atk);
      if (hold) g.gain.setValueAtTime(vol, t + Math.max(atk, dur - 0.07));
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      if (vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = 5; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(vib, t + 0.3); l.connect(lg).connect(s.detune); l.start(t); l.stop(t + dur); }
      if (lp) { const b = ctx.createBiquadFilter(); b.type = 'lowpass'; b.frequency.value = lp; s.connect(b).connect(g); } else s.connect(g);
      g.connect(out); g.connect(wet); s.start(t); s.stop(t + dur + 0.02);
    }
    function noise(t, dur, vol, type, freq, q = 1) {
      const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = nb; b.type = type; b.frequency.value = freq; b.Q.value = q;
      g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur); s.connect(b).connect(g); g.connect(out); g.connect(wet); s.start(t, Math.random() * 0.8, dur + 0.02);
    }
    // 低音加一點高八度，手機的小喇叭也聽得到
    const bass = (t, f) => { voice(t, 0.42, f, 0.34, { type: 'triangle', lp: 700, atk: 0.008 }); voice(t, 0.2, f * 2, 0.09, { type: 'triangle' }); };
    const pluck = (t, f, v) => voice(t, 0.24, f, v, { type: 'triangle', lp: 2600 });
    const vibe = (t, f, v) => { voice(t, 1, f, v); voice(t, 0.18, f * 4, v * 0.2); };
    const reed = (t, d, f, v) => voice(t, d * 0.9, f, v, { type: 'square', lp: 1000, atk: 0.03, vib: 9, hold: true });
    return (bar, t) => {
      bar.chord[bar.alt].split(' ').forEach((n, i) => { if (!bar.soft || i % 2 === 0) bass(t + i * BEAT, hz(n)); });
      [1, 3].forEach(b => noise(t + b * BEAT, 0.07, bar.soft ? 0.34 : 0.26, 'bandpass', 2100, 2.5));                 // 彈指
      if (!bar.soft) {
        [1, 3, 5, 7].forEach(e => noise(t + when(e), 0.04, 0.035, 'highpass', 7000));                                // 輕輕的鈸
        [3, 6].forEach(e => bar.chord[2].split(' ').forEach(n => pluck(t + when(e), hz(n), 0.07)));                  // 撥弦和音
      }
      let e = 0;
      bar.notes.forEach(([n, d]) => {
        if (n !== '-') {
          const f = hz(n), at = t + when(e), len = when(e + d) - when(e);
          if (bar.lead.includes('vibe')) vibe(at, f, 0.17);
          if (bar.lead.includes('reed')) reed(at, len, f / 2, 0.075);
          if (bar.lead === 'pluck') { pluck(at, f, 0.26); pluck(at, f / 2, 0.16); }
        }
        e += d;
      });
    };
  }

  let ac = null, master = null, play = null, timer = 0, vol = 1, at = 0, next = 0;
  function pump() { while (next < ac.currentTime + 0.6) { play(bars[at], next); at = (at + 1) % bars.length; next += BAR; } }
  function sync() {
    if (!ac) return;
    // 音量 0 或切到別的 App 時暫停，不耗電
    if (!vol || document.hidden) { clearInterval(timer); timer = 0; ac.suspend().catch(() => {}); return; }
    ac.resume().catch(() => {});
    if (!timer) { next = Math.max(next, ac.currentTime + 0.1); pump(); timer = setInterval(pump, 150); }
  }
  document.addEventListener('visibilitychange', sync);
  return {
    // 瀏覽器規定要先點過畫面才能出聲
    unlock() {
      try {
        if (!ac) { if (!vol) return; ac = new AudioContext(); master = ac.createGain(); master.gain.value = vol ** 2; master.connect(ac.destination); play = band(ac, master); }
        if (!timer || ac.state !== 'running') sync();
      } catch { /* 沒有音樂也能玩 */ }
    },
    volume(v) { vol = v; if (master) master.gain.setTargetAtTime(v ** 2, ac.currentTime, 0.03); sync(); },
    // 有音效時先讓開，才聽得清楚
    duck(sec) { if (!ac || !vol) return; const g = master.gain, t = ac.currentTime; g.cancelScheduledValues(t); g.setTargetAtTime(vol ** 2 * 0.3, t, 0.08); g.setTargetAtTime(vol ** 2, t + sec, 0.4); },
    // 測試用
    state: () => ({ state: ac && ac.state, playing: !!timer, bar: at, gain: master && master.gain.value }),
    check: () => bars.map((b, i) => [i, b.notes.reduce((s, x) => s + x[1], 0)]).filter(x => x[1] !== 8),
    async render(rate = 44100) {
      const o = new OfflineAudioContext(2, Math.ceil((bars.length * BAR + 1.5) * rate), rate), p = band(o, o.destination);
      bars.forEach((b, i) => p(b, i * BAR + 0.02)); return o.startRendering();
    },
  };
})();
