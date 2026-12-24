// 音效全部由瀏覽器即時合成，沒有外部音檔（合成方式和《笨蛋魔法師》共用同一套）
const SFX = (() => {
  let ac = null, vol = 1;
  const LEVEL = { deal: 1.5, pick: 2, clue: 1.6, turn: 0.7, probe: 1.3, cut: 0.8, fail: 0.8, alert: 1.5, boom: 0.5, unlock: 0.9, tick: 2.2, win: 0.9, lose: 1.7, scope: 1.2, calm: 0.7, smoke: 1, pick2: 0.9, note: 1, thermo: 1 };
  function kit(ctx, dest, name) {
    const comp = ctx.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 8; comp.attack.value = 0.003;
    const out = ctx.createGain(); out.gain.value = LEVEL[name] || 0.6; out.connect(comp).connect(dest);
    const wet = ctx.createGain(), rev = ctx.createConvolver(), len = Math.floor(ctx.sampleRate * 1.8), ir = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = ir.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len) ** 3; }
    rev.buffer = ir; wet.gain.value = 0.35; wet.connect(rev).connect(out);
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), nd = nb.getChannelData(0); for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const t0 = ctx.currentTime + 0.03;
    const env = (at, dur, vol, atk) => {
      const g = ctx.createGain(), t = t0 + at, a = Math.min(atk, dur * 0.8);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + a); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      g.connect(out); g.connect(wet); return g;
    };
    const glide = (param, f, t, dur) => { [].concat(f).forEach((v, i, all) => (i ? param.exponentialRampToValueAtTime(v, t + dur * i / (all.length - 1)) : param.setValueAtTime(v, t))); };
    // f 可給單一頻率或 [起, 中, 迄] 滑音
    function tone(at, dur, f, vol, o = {}) {
      const s = ctx.createOscillator(), t = t0 + at; s.type = o.type || 'sine'; s.detune.value = o.detune || 0; glide(s.frequency, f, t, dur);
      if (o.vib) { const l = ctx.createOscillator(), lg = ctx.createGain(); l.frequency.value = o.vib[0]; lg.gain.value = o.vib[1]; l.connect(lg).connect(s.detune); l.start(t); l.stop(t + dur); }
      let n = s;
      if (o.drive) { const w = ctx.createWaveShaper(); w.curve = Float32Array.from({ length: 257 }, (_, i) => Math.tanh((i / 128 - 1) * o.drive)); n = n.connect(w); }
      if (o.lp) { const b = ctx.createBiquadFilter(); b.type = 'lowpass'; b.Q.value = o.q || 1; glide(b.frequency, o.lp, t, dur); n = n.connect(b); }
      n.connect(env(at, dur, vol, o.atk ?? 0.01)); s.start(t); s.stop(t + dur + 0.02);
    }
    function noise(at, dur, type, f, vol, o = {}) {
      const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), t = t0 + at; s.buffer = nb; s.loop = true;
      b.type = type; b.Q.value = o.q || 0.8; glide(b.frequency, f, t, dur);
      s.connect(b).connect(env(at, dur, vol, o.atk ?? 0.01)); s.start(t, Math.random()); s.stop(t + dur + 0.02);
    }
    const boom = (at, v = 1) => { tone(at, 0.9, [150, 32], v, { atk: 0.004 }); noise(at, 0.55, 'lowpass', [2600, 140], v * 0.8); noise(at, 1.3, 'lowpass', [300, 60], v * 0.6); };
    const bell = (at, f, v = 0.25, d = 0.7) => { tone(at, d, f, v, { atk: 0.004 }); tone(at, d * 0.5, f * 2.76, v * 0.25, { atk: 0.003 }); };
    return { tone, noise, boom, bell };
  }
  // 轉盤的喀、鎖舌彈開的喀噠
  const click = (k, t, v = 0.4, f = 2600) => { k.noise(t, 0.035, 'bandpass', f, v, { q: 4, atk: 0.001 }); k.tone(t, 0.04, [f * 0.45, f * 0.25], v * 0.35, { type: 'triangle', atk: 0.001 }); };
  const clunk = (k, t, v = 0.6) => { k.tone(t, 0.16, [190, 85], v, { type: 'triangle', atk: 0.002 }); k.noise(t, 0.09, 'bandpass', 900, v * 0.8, { q: 1.5, atk: 0.001 }); };
  const siren = (k, t, n, v) => { for (let i = 0; i < n; i++) k.tone(t + i * 0.19, 0.17, i % 2 ? 740 : 988, v, { type: 'square', lp: 2200, atk: 0.008 }); };
  const sounds = {
    deal(k) { for (let i = 0; i < 9; i++) k.noise(i * 0.075, 0.07, 'bandpass', [1400 + (i % 3) * 300, 3400], 0.35, { q: 1.2, atk: 0.004 }); clunk(k, 0.78, 0.4); },
    pick(k) { click(k, 0, 0.32, 3000); },
    clue(k) { click(k, 0, 0.4, 2000); k.bell(0.05, 988, 0.12, 0.4); },
    turn(k) { k.bell(0, 659, 0.24); k.bell(0.11, 988, 0.24); },
    probe(k) { click(k, 0, 0.45, 2300); click(k, 0.16, 0.45, 2700); k.tone(0.3, 0.45, [330, 392], 0.14, { atk: 0.05, vib: [6, 20] }); },
    cut(k) { [0, 0.08, 0.15, 0.21].forEach((t, i) => click(k, t, 0.35 + i * 0.05, 2000 + i * 320)); clunk(k, 0.3, 0.75); [659, 831, 988, 1319].forEach((f, i) => k.bell(0.38 + i * 0.07, f, 0.2, 0.6)); },
    fail(k) { click(k, 0, 0.5, 1700); k.noise(0.06, 0.2, 'bandpass', [2400, 700], 0.6, { q: 5, atk: 0.004 }); clunk(k, 0.1, 0.7); [[0.3, 233], [0.5, 175]].forEach(([t, f]) => k.tone(t, 0.24, [f, f * 0.93], 0.22, { type: 'sawtooth', lp: 900, atk: 0.02 })); },
    alert(k) { siren(k, 0, 4, 0.16); },
    boom(k) { click(k, 0, 0.6, 3400); siren(k, 0.06, 5, 0.22); k.boom(0.5, 1.1); k.boom(0.72, 0.7); k.noise(0.5, 1.6, 'lowpass', [3200, 160], 0.6, { atk: 0.02 }); },
    unlock(k) { k.noise(0, 0.22, 'bandpass', [700, 4200], 0.4, { q: 2, atk: 0.05 }); clunk(k, 0.2, 0.4); [784, 988, 1175, 1568].forEach((f, i) => k.bell(0.28 + i * 0.06, f, 0.17, 0.6)); },
    tick(k) { click(k, 0, 0.5, 1800); },
    win(k) {
      for (let i = 0; i < 8; i++) click(k, i * 0.07, 0.35, 1900 + (i % 2) * 500);
      clunk(k, 0.62, 0.9); k.tone(0.75, 0.75, [92, 140, 108], 0.2, { type: 'sawtooth', lp: [500, 1100, 600], vib: [13, 45], atk: 0.15 });
      [523, 659, 784, 1047, 988, 1047, 1319].forEach((f, i) => { const t = 1.35 + [0, 0.12, 0.24, 0.36, 0.6, 0.72, 0.84][i], d = i === 6 ? 1 : 0.26; k.tone(t, d, f, 0.17, { type: 'triangle' }); k.tone(t, d, f / 2, 0.1, { type: 'sawtooth', lp: 1400 }); k.bell(t, f * 2, 0.07); });
    },
    lose(k) { siren(k, 0, 8, 0.13); [[1.25, 311], [1.55, 294], [1.85, 277]].forEach(([t, f]) => k.tone(t, 0.28, [f, f * 0.97], 0.22, { type: 'sawtooth', lp: 1000, atk: 0.02 })); k.tone(2.15, 0.9, [262, 220], 0.24, { type: 'sawtooth', lp: 900, vib: [6, 50], atk: 0.02 }); },
    // 七種道具
    scope(k) { k.tone(0, 0.7, [300, 1500], 0.16, { atk: 0.2, vib: [18, 40] }); k.tone(0.72, 0.09, 1760, 0.2); k.tone(0.86, 0.12, 1760, 0.2); },
    stetho(k) { [0, 0.2, 0.75, 0.95].forEach((t, i) => k.tone(t, 0.2, [i % 2 ? 95 : 120, 60], 0.9, { type: 'triangle', atk: 0.006 })); },
    calm(k) { [1047, 880, 784, 659].forEach((f, i) => k.bell(i * 0.15, f, 0.18, 0.9)); k.tone(0, 1.2, [392, 330], 0.1, { atk: 0.3 }); },
    smoke(k) { k.tone(0, 0.12, [260, 90], 0.5); k.noise(0.05, 1.3, 'bandpass', [3200, 900, 500], 0.6, { q: 0.7, atk: 0.12 }); },
    pick2(k) { [0, 0.09, 0.2, 0.28, 0.41].forEach((t, i) => k.bell(t, 1900 + (i * 733) % 1400, 0.15, 0.25)); clunk(k, 0.5, 0.4); },
    note(k) { [0, 0.13, 0.24, 0.38].forEach(t => k.noise(t, 0.1, 'highpass', [2600, 4200], 0.4, { atk: 0.02 })); click(k, 0.56, 0.4, 2000); },
    thermo(k) { [440, 554, 698, 880].forEach((f, i) => k.tone(i * 0.13, 0.1, f, 0.2, { type: 'square', lp: 1800 })); k.bell(0.56, 1175, 0.18); },
  };
  function start(name) {
    if (!vol || !ac || ac.state !== 'running' || document.hidden) return;
    const g = ac.createGain(); g.gain.value = vol; g.connect(ac.destination);
    sounds[name](kit(ac, g, name));
    setTimeout(() => g.disconnect(), 6000);
  }
  return {
    unlock() { try { ac = ac || new AudioContext(); if (ac.state !== 'running') ac.resume().catch(() => {}); } catch { /* 沒有音效也能玩 */ } },
    volume(v) { vol = v; },
    play(name, delay = 0) { if (delay) setTimeout(start, delay, name); else start(name); },
    // 比較前後兩次狀態，決定要播哪些音效：[名稱, 延遲毫秒]
    plan(prev, g, me, wasLobby) {
      if (!g) return [];
      if (!prev || prev.round !== g.round) return prev || wasLobby ? [['deal', 0]] : [];   // 重新整理網頁時不出聲
      const out = [], la = JSON.stringify(g.lastAction) !== JSON.stringify(prev.lastAction) && g.lastAction, ended = g.phase !== prev.phase && ['won', 'lost'].includes(g.phase);
      const used = (g.gadgetEvents || []).slice((prev.gadgetEvents || []).length), alarmed = g.alert > prev.alert;
      if (la) out.push([{ success: 'cut', fail: 'fail', boom: 'boom' }[la.kind] || 'cut', 0]);
      if (used.length) out.push([used[0].key === 'pick' ? 'pick2' : used[0].key, 0]);
      const wait = la || used.length ? 800 : 0;
      if (alarmed && !ended) out.push(['alert', wait]);
      if (g.gadgets.some(x => x.unlocked && !(prev.gadgets.find(y => y.id === x.id) || x).unlocked) && !ended) out.push(['unlock', wait]);
      if (ended) { out.push([g.phase === 'won' ? 'win' : 'lose', la && la.kind === 'boom' ? 1300 : wait]); return out; }
      const sum = x => Object.values(x.setupCount || {}).reduce((a, b) => a + b, 0);
      if (g.phase === 'setup' && sum(g) > sum(prev)) out.push(['clue', 0]);
      if (g.pending && !prev.pending) out.push(['probe', 0]);
      const mine = x => x.phase === 'play' && (x.pending ? x.pending.targetId === me : x.turnId === me);
      if (mine(g) && (!mine(prev) || (la && prev.turnId === me && !g.pending))) out.push(['turn', out.length ? wait + (alarmed || out.some(x => x[0] === 'unlock') ? 900 : 200) : 0]);
      return out;
    },
    names: Object.keys(sounds),
    // 測試用：離線算出波形，檢查音量與長度
    async render(name) {
      const o = new OfflineAudioContext(1, 44100 * 5, 44100); sounds[name](kit(o, o.destination, name));
      const d = (await o.startRendering()).getChannelData(0); let peak = 0, sum = 0, last = 0;
      for (let i = 0; i < d.length; i++) { const v = Math.abs(d[i]); peak = Math.max(peak, v); sum += v * v; if (v > 0.01) last = i; }
      return [name, +peak.toFixed(2), +Math.sqrt(sum / Math.max(1, last)).toFixed(3), +(last / 44100).toFixed(2)];
    },
  };
})();
