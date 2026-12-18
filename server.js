// 午夜金庫 Midnight Vault — 合作推理連線遊戲伺服器
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const PORT = process.env.PORT || 3000;
const PUBLIC = path.join(__dirname, 'public');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map();

const MAX_PLAYERS = 5;
const MIN_PLAYERS = 2;
const VALUES = 12;
const COPIES = 4;

// 道具（原創）：剪掉 2 個對應數字的鎖芯後解鎖，各用一次
const GADGETS = {
  scope:  { name: '夜視鏡',     desc: '選一張隊友的蓋牌，公開它是奇數、偶數，還是特殊線（感應器／警報線）。' },
  stetho: { name: '聽診器',     desc: '選一位隊友和一個數字，公開他手上還剩幾個這個數字。' },
  calm:   { name: '鎮定劑',     desc: '保全警戒度 -1。' },
  smoke:  { name: '煙霧彈',     desc: '下一次失誤不會增加警戒度。' },
  pick:   { name: '備用撬鎖器', desc: '你的「雙指探鎖」可以多用一次。' },
  note:   { name: '便條紙',     desc: '公開你自己的一張鎖芯作為線索。' },
  radio:  { name: '無線電',     desc: '指定下一位行動的隊友（取代正常順序）。' },
};

const PRESETS = {
  rookie:   { alarms: 1, alarmPool: 1, sensors: 0, sensorPool: 0, maxAlert: 6, clues: 2, gadgets: true, detector: true },
  standard: { alarms: 1, alarmPool: 1, sensors: 2, sensorPool: 2, maxAlert: 5, clues: 1, gadgets: true, detector: true },
  hard:     { alarms: 2, alarmPool: 3, sensors: 2, sensorPool: 3, maxAlert: 4, clues: 1, gadgets: true, detector: true },
};

function makeCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  let c;
  do { c = Array.from({ length: 4 }, () => chars[Math.floor(Math.random() * chars.length)]).join(''); } while (rooms.has(c));
  return c;
}
function shuffle(a) {
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
function send(ws, msg) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg)); }
const clamp = (v, lo, hi, d) => { v = Number(v); return Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d; };

function newRoom(code) {
  return { code, players: [], hostId: null, settings: { preset: 'rookie', ...PRESETS.rookie }, game: null };
}

// ---------- 遊戲邏輯 ----------
function startGame(room) {
  const s = room.settings;
  const n = room.players.length;
  const tiles = [];
  let uid = 0;
  for (let v = 1; v <= VALUES; v++) for (let c = 0; c < COPIES; c++) tiles.push({ id: uid++, kind: 'core', value: v, sort: v });

  // 警報線與感應器：位置公開標示在數字盤上；「不確定」模式下只公開候選位置
  const alarmCand = shuffle(Array.from({ length: 11 }, (_, i) => i + 1)).slice(0, s.alarmPool).sort((a, b) => a - b);
  const alarmReal = shuffle([...alarmCand]).slice(0, s.alarms);
  const sensorCand = shuffle(Array.from({ length: 11 }, (_, i) => i + 1)).slice(0, s.sensorPool).sort((a, b) => a - b);
  const sensorReal = shuffle([...sensorCand]).slice(0, s.sensors);
  alarmReal.forEach(k => tiles.push({ id: uid++, kind: 'alarm', value: null, sort: k + 0.5 }));
  sensorReal.forEach(k => tiles.push({ id: uid++, kind: 'sensor', value: null, sort: k + 0.1 }));

  shuffle(tiles);
  room.players.forEach(p => { p.tiles = []; });
  tiles.forEach((t, i) => {
    Object.assign(t, { cut: false, clue: false, revealed: false, parity: null });
    room.players[i % n].tiles.push(t);
  });
  room.players.forEach(p => p.tiles.sort((a, b) => a.sort - b.sort || a.id - b.id));

  let gadgets = [];
  if (s.gadgets) {
    const keys = shuffle(Object.keys(GADGETS)).slice(0, Math.min(n + 1, Object.keys(GADGETS).length));
    const nums = shuffle(Array.from({ length: VALUES }, (_, i) => i + 1));
    gadgets = keys.map((key, i) => ({ id: i, key, num: nums[i], unlocked: false, used: false })).sort((a, b) => a.num - b.num);
  }

  room.game = {
    phase: 'setup',
    settings: { ...s },
    round: (room.round = (room.round || 0) + 1),
    alert: 0,
    maxAlert: s.maxAlert,
    turn: 0,
    setupCount: {},
    clues: s.clues,
    detector: {},
    shield: false,
    nextOverride: null,
    gadgets,
    marks: {
      alarms: alarmCand.map(k => ({ pos: k + 0.5, certain: s.alarmPool === s.alarms })),
      alarmCount: s.alarms,
      sensors: sensorCand.map(k => ({ pos: k + 0.1, certain: s.sensorPool === s.sensors })),
      sensorCount: s.sensors,
    },
    log: [],
    lastAction: null,
  };
  room.players.forEach(p => { room.game.detector[p.id] = s.detector ? 1 : 0; room.game.setupCount[p.id] = 0; });
  log(room, `行動開始！${n} 名怪盜潛入金庫。請每人公開 ${s.clues} 個自己的鎖芯作為「線索」。`);
}

function log(room, text) {
  room.game.log.push(text);
  if (room.game.log.length > 100) room.game.log.shift();
}
const playerById = (room, id) => room.players.find(p => p.id === id);
const uncut = p => p.tiles.filter(t => !t.cut);
const matches = (t, guess) => guess === 'S' ? t.kind === 'sensor' : (t.kind === 'core' && t.value === guess);
const guessName = g => g === 'S' ? '感應器' : String(g);
function parseGuess(v) { if (v === 'S') return 'S'; const n = Number(v); return n >= 1 && n <= VALUES ? n : null; }

function advanceTurn(room) {
  const g = room.game;
  const n = room.players.length;
  if (g.nextOverride != null) {
    const idx = room.players.findIndex(p => p.id === g.nextOverride);
    g.nextOverride = null;
    if (idx >= 0 && uncut(room.players[idx]).length) { g.turn = idx; return; }
  }
  for (let i = 1; i <= n; i++) {
    const idx = (g.turn + i) % n;
    if (uncut(room.players[idx]).length) { g.turn = idx; return; }
  }
}

function afterCut(room) {
  const g = room.game;
  for (const gd of g.gadgets) {
    if (gd.unlocked) continue;
    const cutCount = room.players.reduce((a, p) => a + p.tiles.filter(t => t.cut && t.kind === 'core' && t.value === gd.num).length, 0);
    if (cutCount >= 2) { gd.unlocked = true; log(room, `🔓 道具「${GADGETS[gd.key].name}」解鎖了！（已破解兩個 ${gd.num}）`); }
  }
  const done = room.players.every(p => p.tiles.every(t => t.kind === 'alarm' || t.cut));
  if (done) {
    g.phase = 'won';
    room.players.forEach(p => p.tiles.forEach(t => { if (!t.cut) t.revealed = true; }));
    log(room, '🎉 所有鎖芯和感應器都破解完畢，金庫大門開啟！任務成功！');
    return true;
  }
  return false;
}

function mistake(room, text) {
  const g = room.game;
  if (g.shield) {
    g.shield = false;
    log(room, text + ' 🌫️ 煙霧彈掩護，警戒度沒有上升。');
    return false;
  }
  g.alert++;
  log(room, `${text} 保全警戒度 ${g.alert}/${g.maxAlert}。`);
  if (g.alert >= g.maxAlert) {
    g.phase = 'lost';
    room.players.forEach(p => p.tiles.forEach(t => { t.revealed = true; }));
    log(room, '🚔 保全警戒度到達極限，巡邏隊衝進金庫，任務失敗。');
    return true;
  }
  return false;
}

function boom(room, text) {
  room.game.phase = 'lost';
  room.players.forEach(p => p.tiles.forEach(t => { t.revealed = true; }));
  log(room, text);
}

function revealDesc(t) { return t.kind === 'sensor' ? '感應器' : t.kind === 'alarm' ? '警報線' : String(t.value); }

function pickOwn(player, guess, preferId) {
  const mine = uncut(player).filter(t => matches(t, guess));
  return mine.find(t => t.id === preferId) || mine[0];
}

function handleAction(room, player, msg) {
  const g = room.game;
  if (!g) return '遊戲尚未開始';

  if (msg.type === 'setupClue') {
    if (g.phase !== 'setup') return '現在不是放線索的階段';
    if (g.setupCount[player.id] >= g.clues) return '你的線索已經放完了';
    const t = player.tiles.find(t => t.id === msg.tileId);
    if (!t || t.kind !== 'core') return '只能選擇自己的一般鎖芯';
    if (t.clue) return '這張已經公開了';
    t.clue = true;
    g.setupCount[player.id]++;
    log(room, `${player.name} 公開線索：有一個鎖芯是 ${t.value}。`);
    if (room.players.every(p => g.setupCount[p.id] >= g.clues)) {
      g.phase = 'play';
      g.turn = Math.floor(Math.random() * room.players.length);
      if (!uncut(room.players[g.turn]).length) advanceTurn(room);
      log(room, `線索佈置完成。由 ${room.players[g.turn].name} 先行動。`);
    }
    return null;
  }

  if (g.phase !== 'play') return '遊戲不在進行中';
  if (room.players[g.turn].id !== player.id) return '還沒輪到你';

  if (msg.type === 'dualCut') {
    const target = playerById(room, msg.targetId);
    const guess = parseGuess(msg.guess);
    if (!target || target.id === player.id) return '請選擇隊友的牌';
    const tt = target.tiles.find(t => t.id === msg.tileId);
    if (!tt || tt.cut) return '這個位置已經破解了';
    if (guess == null) return '請選擇要猜的數字';
    const mine = pickOwn(player, guess, msg.ownTileId);
    if (!mine) return `你手上必須也有未破解的 ${guessName(guess)} 才能聯手破解`;

    if (tt.kind === 'alarm') {
      tt.cut = true;
      g.lastAction = { kind: 'boom', tileIds: [tt.id] };
      boom(room, `🚨 ${player.name} 猜 ${target.name} 的牌是 ${guessName(guess)}——結果是警報線！警報大作，任務失敗。`);
      return null;
    }
    if (matches(tt, guess)) {
      tt.cut = true; mine.cut = true;
      g.lastAction = { kind: 'success', tileIds: [tt.id, mine.id] };
      log(room, `✅ ${player.name} 與 ${target.name} 聯手破解了兩個 ${guessName(guess)}！`);
      if (afterCut(room)) return null;
    } else {
      tt.clue = true;
      g.lastAction = { kind: 'fail', tileIds: [tt.id] };
      if (mistake(room, `❌ ${player.name} 猜 ${target.name} 的牌是 ${guessName(guess)}，猜錯了！那其實是 ${revealDesc(tt)}（已公開）。`)) return null;
    }
    advanceTurn(room);
    return null;
  }

  if (msg.type === 'detector') {
    if (!(g.detector[player.id] > 0)) return '你的雙指探鎖已經用完了';
    const target = playerById(room, msg.targetId);
    const guess = parseGuess(msg.guess);
    if (!target || target.id === player.id) return '請選擇同一位隊友的兩張牌';
    const ids = Array.isArray(msg.tileIds) ? msg.tileIds : [];
    const ts = ids.map(id => target.tiles.find(t => t.id === id));
    if (ts.length !== 2 || ts.some(t => !t || t.cut) || ts[0] === ts[1]) return '請選擇同一位隊友的兩張未破解的牌';
    if (guess == null) return '請選擇要猜的數字';
    const mine = pickOwn(player, guess, msg.ownTileId);
    if (!mine) return `你手上必須也有未破解的 ${guessName(guess)}`;
    g.detector[player.id]--;
    const hit = ts.find(t => matches(t, guess));
    if (hit) {
      hit.cut = true; mine.cut = true;
      g.lastAction = { kind: 'success', tileIds: [hit.id, mine.id] };
      log(room, `🖐️ ${player.name} 使用雙指探鎖，在 ${target.name} 的兩張牌中找到了 ${guessName(guess)}，成功破解！`);
      if (afterCut(room)) return null;
    } else {
      const safe = ts.filter(t => t.kind !== 'alarm');
      const shown = safe[Math.floor(Math.random() * safe.length)];
      if (shown) shown.clue = true;
      g.lastAction = { kind: 'fail', tileIds: ts.map(t => t.id) };
      if (mistake(room, `🖐️ ${player.name} 使用雙指探鎖猜 ${target.name} 的兩張牌之一是 ${guessName(guess)}，但都不是。` + (shown ? `其中一張公開為 ${revealDesc(shown)}。` : ''))) return null;
    }
    advanceTurn(room);
    return null;
  }

  if (msg.type === 'soloCut') {
    const guess = parseGuess(msg.guess);
    if (guess == null) return '請選擇數字';
    const mine = uncut(player).filter(t => matches(t, guess));
    if (!mine.length) return `你沒有未破解的 ${guessName(guess)}`;
    const othersHave = room.players.some(p => p.id !== player.id && uncut(p).some(t => matches(t, guess)));
    if (othersHave) return `還有其他 ${guessName(guess)} 不在你手上，不能獨自破解`;
    mine.forEach(t => { t.cut = true; });
    g.lastAction = { kind: 'success', tileIds: mine.map(t => t.id) };
    log(room, `🗝️ ${player.name} 獨自破解了剩下的 ${mine.length} 個 ${guessName(guess)}！`);
    if (afterCut(room)) return null;
    advanceTurn(room);
    return null;
  }

  if (msg.type === 'defuseAlarms') {
    const rem = uncut(player);
    if (!rem.length || rem.some(t => t.kind !== 'alarm')) return '只有在你剩下的全是警報線時才能拆除';
    rem.forEach(t => { t.cut = true; });
    g.lastAction = { kind: 'success', tileIds: rem.map(t => t.id) };
    log(room, `🔧 ${player.name} 安全拆除了 ${rem.length} 條警報線。`);
    if (afterCut(room)) return null;
    advanceTurn(room);
    return null;
  }

  if (msg.type === 'gadget') {
    const gd = g.gadgets.find(x => x.id === msg.gadgetId);
    if (!gd) return '找不到這個道具';
    if (!gd.unlocked) return `這個道具還沒解鎖（要先破解兩個 ${gd.num}）`;
    if (gd.used) return '這個道具已經用過了';
    const G = GADGETS[gd.key];
    if (gd.key === 'scope') {
      const target = playerById(room, msg.targetId);
      const t = target && target !== player && target.tiles.find(t => t.id === msg.tileId);
      if (!t || t.cut) return '請選擇隊友的一張未破解的牌';
      t.parity = t.kind === 'core' ? (t.value % 2 ? 'odd' : 'even') : 'special';
      log(room, `🔭 ${player.name} 使用夜視鏡：${target.name} 的那張牌是${t.parity === 'odd' ? '奇數' : t.parity === 'even' ? '偶數' : '特殊線（感應器或警報線）'}。`);
    } else if (gd.key === 'stetho') {
      const target = playerById(room, msg.targetId);
      const v = parseGuess(msg.guess);
      if (!target || target === player || v == null) return '請選擇隊友和數字';
      const c = uncut(target).filter(t => matches(t, v)).length;
      log(room, `🩺 ${player.name} 使用聽診器：${target.name} 手上還有 ${c} 個 ${guessName(v)}。`);
    } else if (gd.key === 'calm') {
      if (g.alert === 0) return '警戒度已經是 0 了';
      g.alert--;
      log(room, `💊 ${player.name} 使用鎮定劑：保全警戒度降為 ${g.alert}/${g.maxAlert}。`);
    } else if (gd.key === 'smoke') {
      if (g.shield) return '煙霧彈已經在生效中';
      g.shield = true;
      log(room, `🌫️ ${player.name} 丟出煙霧彈：下一次失誤不會增加警戒度。`);
    } else if (gd.key === 'pick') {
      g.detector[player.id] = (g.detector[player.id] || 0) + 1;
      log(room, `🪛 ${player.name} 拿到備用撬鎖器：雙指探鎖次數 +1。`);
    } else if (gd.key === 'note') {
      const t = player.tiles.find(t => t.id === msg.tileId);
      if (!t || t.cut || t.kind !== 'core' || t.clue) return '請選擇你自己一張還沒公開的鎖芯';
      t.clue = true;
      log(room, `📝 ${player.name} 使用便條紙：公開自己有一個鎖芯是 ${t.value}。`);
    } else if (gd.key === 'radio') {
      const target = playerById(room, msg.targetId);
      if (!target || !uncut(target).length) return '請選擇還有牌的隊友';
      g.nextOverride = target.id;
      log(room, `📻 ${player.name} 使用無線電：下一位由 ${target.name} 行動。`);
    }
    gd.used = true;
    return null; // 道具不消耗回合
  }

  return '未知的行動';
}

// ---------- 狀態視角 ----------
function viewFor(room, viewer) {
  const g = room.game;
  const base = {
    type: 'state', code: room.code, you: viewer.id, hostId: room.hostId, settings: room.settings,
    players: room.players.map(p => ({ id: p.id, name: p.name, connected: p.connected })),
    gadgetInfo: GADGETS, presets: PRESETS, game: null,
  };
  if (!g) return base;
  const remaining = {};
  for (let v = 1; v <= VALUES; v++) remaining[v] = 0;
  let sensorsLeft = 0;
  room.players.forEach(p => p.tiles.forEach(t => {
    if (t.cut) return;
    if (t.kind === 'core') remaining[t.value]++;
    if (t.kind === 'sensor') sensorsLeft++;
  }));
  base.game = {
    phase: g.phase, settings: g.settings, round: g.round, alert: g.alert, maxAlert: g.maxAlert, shield: g.shield,
    turnId: room.players[g.turn] ? room.players[g.turn].id : null,
    setupCount: g.setupCount, clues: g.clues,
    detector: g.detector,
    gadgets: g.gadgets,
    marks: g.marks,
    log: g.log.slice(-50),
    lastAction: g.lastAction,
    remaining, sensorsLeft,
    stands: room.players.map(p => ({
      id: p.id,
      tiles: p.tiles.map(t => {
        const visible = p.id === viewer.id || t.cut || t.clue || t.revealed;
        return {
          id: t.id, cut: t.cut, clue: t.clue, parity: t.parity,
          kind: visible ? t.kind : null,
          value: visible ? t.value : null,
          pos: visible ? t.sort : null,
        };
      }),
    })),
  };
  return base;
}
function broadcast(room) { room.players.forEach(p => send(p.ws, viewFor(room, p))); }

// ---------- 連線 ----------
wss.on('connection', ws => {
  let room = null, player = null;

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'resume') {
      const r = rooms.get(String(msg.code || '').toUpperCase());
      const p = r && r.players.find(p => p.token === msg.token);
      if (!p) return send(ws, { type: 'resumeFailed' });
      room = r; player = p;
      if (p.ws && p.ws !== ws) try { p.ws.close(); } catch {}
      p.ws = ws; p.connected = true;
      broadcast(room);
      return;
    }
    if (msg.type === 'create' || msg.type === 'join') {
      const name = String(msg.name || '').trim().slice(0, 12);
      if (!name) return send(ws, { type: 'error', text: '請輸入暱稱' });
      if (msg.type === 'create') {
        room = newRoom(makeCode());
        rooms.set(room.code, room);
      } else {
        const r = rooms.get(String(msg.code || '').trim().toUpperCase());
        if (!r) return send(ws, { type: 'error', text: '找不到這個房間' });
        if (r.game) return send(ws, { type: 'error', text: '這個房間的遊戲已經開始了' });
        if (r.players.length >= MAX_PLAYERS) return send(ws, { type: 'error', text: '房間已滿（最多 5 人）' });
        if (r.players.some(p => p.name === name)) return send(ws, { type: 'error', text: '房間裡已經有人用這個暱稱' });
        room = r;
      }
      player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, ws, connected: true, tiles: [] };
      room.players.push(player);
      if (!room.hostId) room.hostId = player.id;
      send(ws, { type: 'joined', code: room.code, token: player.token });
      broadcast(room);
      return;
    }

    if (!room || !player) return;
    const isHost = room.hostId === player.id;

    if (msg.type === 'settings') {
      if (!isHost || room.game) return;
      if (msg.preset && PRESETS[msg.preset]) {
        room.settings = { preset: msg.preset, ...PRESETS[msg.preset] };
      } else {
        const s = msg.settings || {};
        const alarms = clamp(s.alarms, 0, 3, 1);
        const sensors = clamp(s.sensors, 0, 4, 0);
        room.settings = {
          preset: 'custom',
          alarms, alarmPool: clamp(s.alarmPool, alarms, Math.min(11, alarms + 2), alarms),
          sensors, sensorPool: clamp(s.sensorPool, sensors, Math.min(11, sensors + 2), sensors),
          maxAlert: clamp(s.maxAlert, 2, 9, 5),
          clues: clamp(s.clues, 0, 2, 1),
          gadgets: !!s.gadgets, detector: !!s.detector,
        };
      }
      broadcast(room);
      return;
    }
    if (msg.type === 'start') {
      if (!isHost) return;
      const restarting = room.game && !['won', 'lost'].includes(room.game.phase);
      if (restarting && !msg.force) return;
      if (room.players.length < MIN_PLAYERS) return send(ws, { type: 'error', text: '至少需要 2 名玩家' });
      startGame(room);
      if (restarting) log(room, `🔄 房主 ${player.name} 重新開始了這一局。`);
      if (room.game.clues === 0) {
        room.game.phase = 'play';
        room.game.turn = Math.floor(Math.random() * room.players.length);
        log(room, `由 ${room.players[room.game.turn].name} 先行動。`);
      }
      broadcast(room);
      return;
    }
    if (msg.type === 'backToLobby') {
      if (!isHost || !room.game) return;
      room.game = null;
      room.players = room.players.filter(p => p.connected);
      if (!room.players.find(p => p.id === room.hostId) && room.players[0]) room.hostId = room.players[0].id;
      broadcast(room);
      return;
    }
    if (msg.type === 'kick') {
      if (!isHost || room.game) return;
      const target = room.players.find(p => p.id === msg.playerId);
      if (!target || target === player) return;
      room.players = room.players.filter(p => p !== target);
      send(target.ws, { type: 'kicked' });
      if (target.ws) { const w = target.ws; target.ws = null; setTimeout(() => { try { w.close(); } catch {} }, 200); }
      broadcast(room);
      return;
    }
    if (msg.type === 'leave') {
      leave();
      send(ws, { type: 'left' });
      return;
    }

    const err = handleAction(room, player, msg);
    if (err) return send(ws, { type: 'error', text: err });
    broadcast(room);
  });

  function leave() {
    if (!room || !player) return;
    if (!room.game) {
      room.players = room.players.filter(p => p !== player);
      if (room.hostId === player.id) room.hostId = room.players[0] ? room.players[0].id : null;
    } else {
      player.connected = false;
      player.ws = null;
    }
    if (room.players.every(p => !p.connected)) rooms.delete(room.code);
    else broadcast(room);
    room = null; player = null;
  }

  ws.on('close', () => {
    if (!room || !player || player.ws !== ws) return;
    player.connected = false;
    player.ws = null;
    broadcast(room);
    const r = room, p = player;
    if (room.game) {
      setTimeout(() => { if (r.players.every(x => !x.connected)) rooms.delete(r.code); }, 10 * 60 * 1000);
    } else {
      setTimeout(() => {
        if (p.connected || r.game || !r.players.includes(p)) return;
        r.players = r.players.filter(x => x !== p);
        if (r.hostId === p.id) r.hostId = r.players[0] ? r.players[0].id : null;
        if (!r.players.length) rooms.delete(r.code); else broadcast(r);
      }, 20000);
    }
  });
});

server.listen(PORT, () => console.log(`午夜金庫 伺服器已啟動：http://localhost:${PORT}`));
