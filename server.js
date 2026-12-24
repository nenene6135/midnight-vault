// 午夜金庫 Midnight Vault — 合作推理連線遊戲伺服器
// 兩種模式：簡易模式（simple）與原作模式（mission，照原作核心規則＋原創任務關卡）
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

const wss = new WebSocketServer({ server, maxPayload: 64 * 1024 });
const rooms = new Map();

const MAX_PLAYERS = 5;
const MIN_PLAYERS = 2;
const VALUES = 12;
const COPIES = 4;
// 大頭貼：前端先縮成 96×96，這裡只收小張的圖片資料
const AVATAR_RE = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
const AVATAR_MAX = 24000;
const cleanAvatar = v => (typeof v === 'string' && (/^animal:[0-9]$/.test(v) || (v.length <= AVATAR_MAX && AVATAR_RE.test(v))) ? v : null);
const CHOICE_TIMEOUT = 30000;

// 道具（原創）：剪掉對應數字的鎖芯後解鎖，各用一次
const GADGETS = {
  scope:  { name: '夜視鏡',     desc: '選一張隊友的蓋牌，公開它是奇數、偶數，還是特殊線（感應器／警報線）。' },
  stetho: { name: '聽診器',     desc: '選一位隊友和一個數字，公開他手上還剩幾個這個數字。' },
  calm:   { name: '鎮定劑',     desc: '保全警戒度 -1。' },
  smoke:  { name: '煙霧彈',     desc: '下一次失誤不會增加警戒度。' },
  pick:   { name: '備用撬鎖器', desc: '使用者的「雙指探鎖」可以多用一次。' },
  note:   { name: '便條紙',     desc: '公開使用者自己的一張鎖芯作為線索。' },
  thermo: { name: '熱像儀',     desc: '選一張隊友的蓋牌和一個數字，公開那張牌比這個數字大、小，還是剛好就是它。' },
};

const PRESETS = {
  rookie:   { alarms: 1, alarmPool: 1, sensors: 0, sensorPool: 0, maxAlert: 6, clues: 2, gadgets: true, detector: true },
  standard: { alarms: 1, alarmPool: 1, sensors: 2, sensorPool: 2, maxAlert: 5, clues: 1, gadgets: true, detector: true },
  hard:     { alarms: 2, alarmPool: 3, sensors: 2, sensorPool: 3, maxAlert: 4, clues: 1, gadgets: true, detector: true },
};

// 原創任務（照原作結構：新手 1–3、進階 4–7、期末考 8、破關後開啟第二金庫 9–16）
// alertMod：可失誤次數 = 玩家人數 + alertMod
const MISSIONS = [
  { id: 1,  tier: 'novice', name: '初次潛入',   brief: '只有一般鎖芯。熟悉聯手破解與獨自破解。',
    alarms: 0, alarmPool: 0, sensors: 0, sensorPool: 0, gadgets: false, detector: false, alertMod: 1 },
  { id: 2,  tier: 'novice', name: '第一道警報', brief: '加入 1 條警報線，位置標示在數字盤上。被猜到就失敗！',
    alarms: 1, alarmPool: 1, sensors: 0, sensorPool: 0, gadgets: false, detector: false, alertMod: 1 },
  { id: 3,  tier: 'novice', name: '金色感應器', brief: '加入 2 個感應器。所有感應器算同一種，要猜「◆」。',
    alarms: 1, alarmPool: 1, sensors: 2, sensorPool: 2, gadgets: false, detector: false, alertMod: 0 },
  { id: 4,  tier: 'inter',  name: '保全倉庫',   brief: '開放道具：破解 2 個對應數字後解鎖，任何人隨時可用。',
    alarms: 1, alarmPool: 1, sensors: 2, sensorPool: 2, gadgets: true, detector: false, alertMod: 0 },
  { id: 5,  tier: 'inter',  name: '專家出動',   brief: '開放雙指探鎖：每人每局一次，同一個牌架的兩張牌猜一個數字。',
    alarms: 1, alarmPool: 1, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 0 },
  { id: 6,  tier: 'inter',  name: '模糊情報',   brief: '警報線的位置不確定：數字盤標出 2 個可能位置，只有 1 條是真的。',
    alarms: 1, alarmPool: 2, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 0 },
  { id: 7,  tier: 'inter',  name: '雙重迷霧',   brief: '感應器的位置也不確定了。',
    alarms: 1, alarmPool: 2, sensors: 2, sensorPool: 3, gadgets: true, detector: true, alertMod: 0 },
  { id: 8,  tier: 'expert', name: '期末考：主金庫', brief: '所有機制全開，容錯更少。通過後開啟「第二金庫」。',
    alarms: 2, alarmPool: 3, sensors: 3, sensorPool: 4, gadgets: true, detector: true, alertMod: -1 },
  { id: 9,  tier: 'vault2', name: '斷電',       brief: '特殊規則：猜錯時不公開真實數字，只公開它是奇數、偶數或特殊線。',
    alarms: 1, alarmPool: 1, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 0, rules: ['blackout'] },
  { id: 10, tier: 'vault2', name: '故障的數字盤', brief: '特殊規則：數字盤不顯示每個數字還剩幾個。',
    alarms: 1, alarmPool: 2, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 0, rules: ['hiddenBoard'] },
  { id: 11, tier: 'vault2', name: '巡邏隊',     brief: '特殊規則：每繞完 3 輪（輪回隊長時算 1 輪），警戒度自動 +1。',
    alarms: 1, alarmPool: 1, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 2, rules: ['patrol'] },
  { id: 12, tier: 'vault2', name: '倒數計時',   brief: '特殊規則：每回合限時 45 秒，超時警戒度 +1 並換下一位。',
    alarms: 1, alarmPool: 2, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 0, rules: ['timer'] },
  { id: 13, tier: 'vault2', name: '無聲潛入',   brief: '特殊規則：開局沒有任何線索。',
    alarms: 1, alarmPool: 1, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 1, rules: ['noClues'] },
  { id: 14, tier: 'vault2', name: '裝備短缺',   brief: '特殊規則：道具只有一半，而且要破解 3 個對應數字才會解鎖。',
    alarms: 2, alarmPool: 2, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 0, rules: ['scarce'] },
  { id: 15, tier: 'vault2', name: '重兵把守',   brief: '特殊規則：3 條警報線，位置都已確定。',
    alarms: 3, alarmPool: 3, sensors: 2, sensorPool: 2, gadgets: true, detector: true, alertMod: 0 },
  { id: 16, tier: 'vault2', name: '最後的金庫', brief: '特殊規則：斷電＋巡邏隊，警報線和感應器的位置都不確定。',
    alarms: 2, alarmPool: 3, sensors: 2, sensorPool: 3, gadgets: true, detector: true, alertMod: 2, rules: ['blackout', 'patrol'] },
];
const RULE_TEXT = {
  blackout: '斷電：猜錯只公開奇偶',
  hiddenBoard: '數字盤故障：不顯示剩餘數量',
  patrol: '巡邏隊：每 3 輪警戒度 +1',
  timer: '倒數計時：每回合 45 秒',
  noClues: '無聲潛入：開局沒有線索',
  scarce: '裝備短缺：道具減半、要破解 3 個',
};
const PATROL_EVERY = 3;
const TIMER_MS = Number(process.env.MV_TIMER_MS) || 45000;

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
  return { code, players: [], hostId: null, settings: { mode: 'simple', preset: 'rookie', ...PRESETS.rookie, mission: 1, alertOverride: 0 }, game: null, captain: null, lastCaptainId: null, seatSeq: 0, round: 0 };
}

// 原作模式下這一局實際使用的設定
function effectiveSettings(room) {
  const s = room.settings;
  const n = room.players.length;
  if (s.mode !== 'mission') return { ...s, rules: [] };
  const m = MISSIONS.find(m => m.id === s.mission) || MISSIONS[0];
  const rules = m.rules || [];
  return {
    mode: 'mission', mission: m.id, missionName: m.name, missionBrief: m.brief, tier: m.tier,
    alarms: m.alarms, alarmPool: m.alarmPool, sensors: m.sensors, sensorPool: m.sensorPool,
    gadgets: m.gadgets, detector: m.detector,
    clues: rules.includes('noClues') ? 0 : 1,
    maxAlert: s.alertOverride ? s.alertOverride + 1 : Math.max(2, n + 1 + (m.alertMod || 0)),
    rules, alertOverride: s.alertOverride,
  };
}

// ---------- 遊戲邏輯 ----------
function clearTimers(room) {
  if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
  if (room.choiceTimer) { clearTimeout(room.choiceTimer); room.choiceTimer = null; }
}

function startGame(room) {
  clearTimers(room);
  const s = effectiveSettings(room);
  const orig = s.mode === 'mission';
  const n = room.players.length;

  // 隊長：原作模式第一局隨機，之後每局交給左手邊（下一位）
  // （依加入順序輪流，跟打亂後的座位無關，這樣每個人都輪得到）
  const bySeat = [...room.players].sort((a, b) => a.seat - b.seat);
  shuffle(room.players); // 每一局重新打亂座位
  if (orig) {
    const last = bySeat.findIndex(p => p.id === room.lastCaptainId);
    const cap = last < 0 ? bySeat[Math.floor(Math.random() * n)] : bySeat[(last + 1) % n];
    room.lastCaptainId = cap.id;
    room.captain = room.players.indexOf(cap);
  } else room.captain = null;

  const tiles = [];
  let uid = 0;
  for (let v = 1; v <= VALUES; v++) for (let c = 0; c < COPIES; c++) tiles.push({ id: uid++, kind: 'core', value: v, sort: v });
  const alarmCand = shuffle(Array.from({ length: 11 }, (_, i) => i + 1)).slice(0, s.alarmPool).sort((a, b) => a - b);
  const alarmReal = shuffle([...alarmCand]).slice(0, s.alarms);
  const sensorCand = shuffle(Array.from({ length: 11 }, (_, i) => i + 1)).slice(0, s.sensorPool).sort((a, b) => a - b);
  const sensorReal = shuffle([...sensorCand]).slice(0, s.sensors);
  alarmReal.forEach(k => tiles.push({ id: uid++, kind: 'alarm', value: null, sort: k + 0.5 }));
  sensorReal.forEach(k => tiles.push({ id: uid++, kind: 'sensor', value: null, sort: k + 0.1 }));
  shuffle(tiles);

  // 牌架：原作模式 2 人每人 2 個；3 人隊長 2 個；4–5 人每人 1 個
  const slots = [];
  room.players.forEach((p, i) => {
    p.tiles = [];
    let count = 1;
    if (orig && n === 2) count = 2;
    if (orig && n === 3 && i === room.captain) count = 2;
    p.standCount = count;
    for (let k = 0; k < count; k++) slots.push({ p, stand: k });
  });
  tiles.forEach((t, i) => {
    const slot = slots[i % slots.length];
    Object.assign(t, { cut: false, clue: false, first: false, revealed: false, parity: null, stand: slot.stand });
    slot.p.tiles.push(t);
  });
  room.players.forEach(p => p.tiles.sort((a, b) => a.stand - b.stand || a.sort - b.sort || a.id - b.id));

  let gadgets = [];
  if (s.gadgets) {
    const scarce = s.rules.includes('scarce');
    const count = orig ? (scarce ? Math.ceil(n / 2) : n) : Math.min(n + 1, 7);
    const keys = shuffle(Object.keys(GADGETS)).slice(0, Math.min(count, Object.keys(GADGETS).length));
    const nums = shuffle(Array.from({ length: VALUES }, (_, i) => i + 1));
    gadgets = keys.map((key, i) => ({ id: i, key, num: nums[i], need: scarce ? 3 : 2, unlocked: false, used: false })).sort((a, b) => a.num - b.num);
  }

  room.round++;
  room.game = {
    phase: 'setup',
    orig,
    settings: s,
    rules: s.rules,
    round: room.round,
    captainId: orig ? room.players[room.captain].id : null,
    alert: 0,
    maxAlert: s.maxAlert,
    turn: orig ? room.captain : 0,
    setupCount: {},
    clues: s.clues,
    detector: {},
    shield: false,
    nextOverride: null,
    pending: null,
    deadline: null,
    gadgets,
    gadgetEvents: [],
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
  if (orig) log(room, `📁 任務 ${s.mission}「${s.missionName}」開始！隊長是 ${room.players[room.captain].name}。${s.missionBrief}`);
  else log(room, `行動開始！${n} 名怪盜潛入金庫。`);
  if (s.clues > 0) log(room, `請每人公開 ${s.clues} 個自己的鎖芯作為「線索」。`);
  else beginPlay(room);
}

function beginPlay(room) {
  const g = room.game;
  g.phase = 'play';
  if (!g.orig) g.turn = Math.floor(Math.random() * room.players.length);
  if (!uncut(room.players[g.turn]).length) advanceTurn(room, true);
  log(room, `${g.clues ? '線索佈置完成。' : ''}由 ${room.players[g.turn].name} ${g.orig ? '（隊長）' : ''}先行動。`);
  startTurnTimer(room);
}

function startTurnTimer(room) {
  const g = room.game;
  if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
  g.deadline = null;
  if (!g.rules.includes('timer') || g.phase !== 'play' || g.pending) return;
  g.deadline = Date.now() + TIMER_MS;
  const turnAt = g.turn, round = g.round;
  room.turnTimer = setTimeout(() => {
    room.turnTimer = null;
    const gg = room.game;
    if (!gg || gg.round !== round || gg.phase !== 'play' || gg.turn !== turnAt || gg.pending) return;
    if (!mistake(room, `⏰ ${room.players[turnAt].name} 超過時間沒有行動！`)) { advanceTurn(room); startTurnTimer(room); }
    broadcast(room);
  }, TIMER_MS);
}

function log(room, text) {
  room.game.log.push(text);
  if (room.game.log.length > 120) room.game.log.shift();
}
const playerById = (room, id) => room.players.find(p => p.id === id);
const uncut = p => p.tiles.filter(t => !t.cut);
const matches = (t, guess) => guess === 'S' ? t.kind === 'sensor' : (t.kind === 'core' && t.value === guess);
const guessName = g => g === 'S' ? '感應器' : String(g);
function parseGuess(v) { if (v === 'S') return 'S'; const n = Number(v); return n >= 1 && n <= VALUES ? n : null; }

function advanceTurn(room, noPatrol) {
  const g = room.game;
  const n = room.players.length;
  const from = g.turn;
  let next = null;
  if (g.nextOverride != null) {
    const idx = room.players.findIndex(p => p.id === g.nextOverride);
    g.nextOverride = null;
    if (idx >= 0 && uncut(room.players[idx]).length) next = idx;
  }
  if (next == null) {
    for (let i = 1; i <= n; i++) {
      const idx = (g.turn + i) % n;
      if (uncut(room.players[idx]).length) { next = idx; break; }
    }
  }
  if (next == null) return;
  g.turn = next;
  // 巡邏隊：輪回（或越過）隊長時警戒度 +1
  if (!noPatrol && g.rules.includes('patrol') && g.orig) {
    const rel = i => (i - room.captain + n) % n;
    if (rel(next) <= rel(from)) {
      g.laps = (g.laps || 0) + 1;
      const left = PATROL_EVERY - (g.laps % PATROL_EVERY);
      if (left === PATROL_EVERY) mistake(room, `🚓 巡邏隊經過（第 ${g.laps} 輪），`);
      else if (left === 1) log(room, '🚓 注意：再繞一輪巡邏隊就會經過！');
    }
  }
}

function afterCut(room) {
  const g = room.game;
  for (const gd of g.gadgets) {
    if (gd.unlocked) continue;
    const cutCount = room.players.reduce((a, p) => a + p.tiles.filter(t => t.cut && t.kind === 'core' && t.value === gd.num).length, 0);
    if (cutCount >= gd.need) { gd.unlocked = true; log(room, `🔓 道具「${GADGETS[gd.key].name}」解鎖了！（已破解 ${gd.need} 個 ${gd.num}）`); }
  }
  // 原作模式：所有牌架清空（警報線也要公開）才算成功；簡易模式警報線可以留著
  const done = room.players.every(p => p.tiles.every(t => t.cut || (!g.orig && t.kind === 'alarm')));
  if (done) {
    g.phase = 'won';
    clearTimers(room);
    room.players.forEach(p => p.tiles.forEach(t => { if (!t.cut) t.revealed = true; }));
    log(room, g.orig ? `🎉 所有牌架都清空了！任務 ${g.settings.mission}「${g.settings.missionName}」成功！` : '🎉 所有鎖芯和感應器都破解完畢，金庫大門開啟！任務成功！');
    return true;
  }
  return false;
}

function lose(room, text) {
  const g = room.game;
  g.phase = 'lost';
  clearTimers(room);
  room.players.forEach(p => p.tiles.forEach(t => { t.revealed = true; }));
  log(room, text);
  if (g.orig) log(room, '下一局會由下一位擔任隊長，重新挑戰。');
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
  if (g.alert >= g.maxAlert) { lose(room, '🚔 保全警戒度到達極限，巡邏隊衝進金庫，任務失敗。'); return true; }
  return false;
}

function revealDesc(t) { return t.kind === 'sensor' ? '感應器' : t.kind === 'alarm' ? '警報線' : String(t.value); }
function parityOf(t) { return t.kind === 'core' ? (t.value % 2 ? 'odd' : 'even') : 'special'; }
const parityName = p => p === 'odd' ? '奇數' : p === 'even' ? '偶數' : '特殊線';

// 猜錯後在那張牌上放資訊（斷電規則只公開奇偶）
function placeInfo(room, t) {
  if (room.game.rules.includes('blackout')) { t.parity = parityOf(t); return `那張牌是${parityName(t.parity)}（斷電中，只公開奇偶）。`; }
  t.clue = true;
  return `那其實是 ${revealDesc(t)}（已公開）。`;
}

function pickOwn(player, guess, preferId) {
  const mine = uncut(player).filter(t => matches(t, guess));
  return mine.find(t => t.id === preferId) || mine[0];
}

function endTurn(room) { advanceTurn(room); if (room.game.phase === 'play') startTurnTimer(room); }

// 雙指探鎖：需要被指的隊友選擇時，暫停等待
function resolvePending(room, chosenId) {
  const g = room.game;
  const pd = g.pending;
  if (!pd) return;
  g.pending = null;
  if (room.choiceTimer) { clearTimeout(room.choiceTimer); room.choiceTimer = null; }
  const actor = playerById(room, pd.actorId);
  const target = playerById(room, pd.targetId);
  const t = target.tiles.find(x => x.id === chosenId);
  if (pd.kind === 'detCut') {
    const mine = pickOwn(actor, pd.guess, pd.ownTileId);
    t.cut = true; mine.cut = true;
    g.lastAction = { kind: 'success', tileIds: [t.id, mine.id] };
    log(room, `🖐️ ${actor.name} 的雙指探鎖成功！${target.name} 選了其中一張，兩人一起破解了 ${guessName(pd.guess)}。`);
    if (afterCut(room)) return;
  } else {
    const info = placeInfo(room, t);
    g.lastAction = { kind: 'fail', tileIds: pd.tileIds };
    if (mistake(room, `🖐️ ${actor.name} 用雙指探鎖猜 ${target.name} 的兩張牌之一是 ${guessName(pd.guess)}，但都不是。${target.name} 選了其中一張：${info}`)) return;
  }
  endTurn(room);
}

function setPending(room, pd) {
  const g = room.game;
  g.pending = pd;
  if (room.turnTimer) { clearTimeout(room.turnTimer); room.turnTimer = null; }
  g.deadline = null;
  const round = g.round;
  room.choiceTimer = setTimeout(() => {
    room.choiceTimer = null;
    if (!room.game || room.game.round !== round || room.game.pending !== pd) return;
    const pick = pd.tileIds[Math.floor(Math.random() * pd.tileIds.length)];
    log(room, `（${playerById(room, pd.targetId).name} 沒有在時間內選擇，系統隨機決定。）`);
    resolvePending(room, pick);
    broadcast(room);
  }, CHOICE_TIMEOUT);
  const target = playerById(room, pd.targetId);
  if (!target.connected) { log(room, `（${target.name} 離線中，系統隨機決定。）`); resolvePending(room, pd.tileIds[Math.floor(Math.random() * pd.tileIds.length)]); }
}

function useGadget(room, player, msg) {
  const g = room.game;
  const gd = g.gadgets.find(x => x.id === msg.gadgetId);
  if (!gd) return '找不到這個道具';
  if (!gd.unlocked) return `這個道具還沒解鎖（要先破解 ${gd.need} 個 ${gd.num}）`;
  if (gd.used) return '這個道具已經用過了';
  if (gd.key === 'scope') {
    const target = playerById(room, msg.targetId);
    const t = target && target !== player && target.tiles.find(t => t.id === msg.tileId);
    if (!t || t.cut) return '請選擇隊友的一張未破解的牌';
    t.parity = parityOf(t);
    log(room, `🔭 ${player.name} 使用夜視鏡：${target.name} 的那張牌是${t.parity === 'special' ? '特殊線（感應器或警報線）' : parityName(t.parity)}。`);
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
    log(room, `🧰 ${player.name} 拿到備用撬鎖器：雙指探鎖次數 +1。`);
  } else if (gd.key === 'note') {
    const t = player.tiles.find(t => t.id === msg.tileId);
    if (!t || t.cut || t.kind !== 'core' || t.clue) return '請選擇你自己一張還沒公開的鎖芯';
    t.clue = true;
    log(room, `📝 ${player.name} 使用便條紙：公開自己有一個鎖芯是 ${t.value}。`);
  } else if (gd.key === 'thermo') {
    const target = playerById(room, msg.targetId);
    const t = target && target !== player && target.tiles.find(t => t.id === msg.tileId);
    const n = Number(msg.guess);
    if (!t || t.cut) return '請選擇隊友的一張未破解的牌';
    if (!(n >= 1 && n <= VALUES && Number.isInteger(n))) return '請選擇一個數字';
    // 特殊線用它在數字盤上的位置比較（例如 4½ 比 4 大）
    if (t.kind === 'core' && t.value === n) {
      t.clue = true;
      log(room, `🌡️ ${player.name} 使用熱像儀：${target.name} 的那張牌剛好就是 ${n}（已公開）。`);
    } else {
      t.cmp = { rel: t.sort > n ? '>' : '<', n };
      log(room, `🌡️ ${player.name} 使用熱像儀：${target.name} 的那張牌比 ${n} ${t.sort > n ? '大' : '小'}。`);
    }
  }
  gd.used = true;
  g.gadgetEvents.push({ key: gd.key, playerId: player.id, text: g.log[g.log.length - 1] });
  return null;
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
    t.first = true; // 開局公開的牌，破解後畫面上仍會特別標示
    g.setupCount[player.id]++;
    log(room, `${player.name} 公開線索：有一個鎖芯是 ${t.value}。`);
    if (room.players.every(p => g.setupCount[p.id] >= g.clues)) beginPlay(room);
    return null;
  }

  if (g.phase !== 'play') return '遊戲不在進行中';

  if (msg.type === 'choose') {
    const pd = g.pending;
    if (!pd || pd.targetId !== player.id) return '現在不需要你選擇';
    if (!pd.tileIds.includes(msg.tileId)) return '請從被指到的兩張牌中選一張';
    resolvePending(room, msg.tileId);
    return null;
  }
  if (g.pending) return `等待 ${playerById(room, g.pending.targetId).name} 做選擇…`;

  // 原作模式：道具任何人隨時可用；簡易模式只能在自己回合
  if (msg.type === 'gadget') {
    if (!g.orig && room.players[g.turn].id !== player.id) return '簡易模式只能在自己的回合使用道具';
    return useGadget(room, player, msg);
  }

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
      lose(room, `🚨 ${player.name} 猜 ${target.name} 的牌是 ${guessName(guess)}——結果是警報線！警報大作，任務失敗。`);
      return null;
    }
    if (matches(tt, guess)) {
      tt.cut = true; mine.cut = true;
      g.lastAction = { kind: 'success', tileIds: [tt.id, mine.id] };
      log(room, `✅ ${player.name} 與 ${target.name} 聯手破解了兩個 ${guessName(guess)}！`);
      if (afterCut(room)) return null;
    } else {
      const info = placeInfo(room, tt);
      g.lastAction = { kind: 'fail', tileIds: [tt.id] };
      if (mistake(room, `❌ ${player.name} 猜 ${target.name} 的牌是 ${guessName(guess)}，猜錯了！${info}`)) return null;
    }
    endTurn(room);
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
    if (g.orig && ts[0].stand !== ts[1].stand) return '雙指探鎖的兩張牌要在同一個牌架上';
    if (guess == null) return '請選擇要猜的數字';
    const mine = pickOwn(player, guess, msg.ownTileId);
    if (!mine) return `你手上必須也有未破解的 ${guessName(guess)}`;
    g.detector[player.id]--;
    const hits = ts.filter(t => matches(t, guess));
    if (g.orig) {
      // 原作：兩張都對由隊友選要剪哪張；都不對由隊友選要放資訊的那張；其中一張是警報線時資訊放在另一張
      if (hits.length === 2) { log(room, `🖐️ ${player.name} 對 ${target.name} 使用雙指探鎖（猜 ${guessName(guess)}），等待 ${target.name} 選擇…`); setPending(room, { kind: 'detCut', actorId: player.id, targetId: target.id, tileIds: ts.map(t => t.id), guess, ownTileId: mine.id }); return null; }
      if (hits.length === 1) { resolveDetHit(room, player, target, hits[0], mine, guess); return null; }
      const safe = ts.filter(t => t.kind !== 'alarm');
      if (safe.length === 2) { log(room, `🖐️ ${player.name} 對 ${target.name} 使用雙指探鎖（猜 ${guessName(guess)}），等待 ${target.name} 選擇…`); setPending(room, { kind: 'detInfo', actorId: player.id, targetId: target.id, tileIds: ts.map(t => t.id), guess }); return null; }
      const info = safe[0] ? placeInfo(room, safe[0]) : '';
      g.lastAction = { kind: 'fail', tileIds: ts.map(t => t.id) };
      if (mistake(room, `🖐️ ${player.name} 用雙指探鎖猜 ${target.name} 的兩張牌之一是 ${guessName(guess)}，但都不是。${info}`)) return null;
      endTurn(room);
      return null;
    }
    // 簡易模式
    if (hits.length) { resolveDetHit(room, player, target, hits[0], mine, guess); return null; }
    const safe = ts.filter(t => t.kind !== 'alarm');
    const shown = safe[Math.floor(Math.random() * safe.length)];
    const info = shown ? placeInfo(room, shown) : '';
    g.lastAction = { kind: 'fail', tileIds: ts.map(t => t.id) };
    if (mistake(room, `🖐️ ${player.name} 使用雙指探鎖猜 ${target.name} 的兩張牌之一是 ${guessName(guess)}，但都不是。${info}`)) return null;
    endTurn(room);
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
    endTurn(room);
    return null;
  }

  if (msg.type === 'defuseAlarms') {
    const rem = uncut(player);
    if (!rem.length || rem.some(t => t.kind !== 'alarm')) return '只有在你剩下的全是警報線時才能拆除';
    rem.forEach(t => { t.cut = true; });
    g.lastAction = { kind: 'success', tileIds: rem.map(t => t.id) };
    log(room, `🔧 ${player.name} 安全公開並拆除了 ${rem.length} 條警報線。`);
    if (afterCut(room)) return null;
    endTurn(room);
    return null;
  }

  return '未知的行動';
}

function resolveDetHit(room, player, target, hit, mine, guess) {
  const g = room.game;
  hit.cut = true; mine.cut = true;
  g.lastAction = { kind: 'success', tileIds: [hit.id, mine.id] };
  log(room, `🖐️ ${player.name} 使用雙指探鎖，在 ${target.name} 的兩張牌中找到了 ${guessName(guess)}，成功破解！`);
  if (afterCut(room)) return;
  endTurn(room);
}

// ---------- 狀態視角 ----------
function viewFor(room, viewer) {
  const g = room.game;
  const base = {
    type: 'state', code: room.code, you: viewer.id, hostId: room.hostId, settings: room.settings,
    effective: effectiveSettings(room),
    players: room.players.map(p => ({ id: p.id, name: p.name, connected: p.connected })),
    missions: MISSIONS.map(m => ({ id: m.id, tier: m.tier, name: m.name, brief: m.brief, alarms: m.alarms, alarmPool: m.alarmPool, sensors: m.sensors, sensorPool: m.sensorPool, gadgets: m.gadgets, detector: m.detector, alertMod: m.alertMod, rules: m.rules || [] })),
    ruleText: RULE_TEXT,
    game: null,
  };
  if (!g) return base;
  const hidden = g.rules.includes('hiddenBoard') && g.phase === 'play';
  const remaining = {};
  for (let v = 1; v <= VALUES; v++) remaining[v] = 0;
  let sensorsLeft = 0;
  room.players.forEach(p => p.tiles.forEach(t => {
    if (t.cut) return;
    if (t.kind === 'core') remaining[t.value]++;
    if (t.kind === 'sensor') sensorsLeft++;
  }));
  base.game = {
    phase: g.phase, orig: g.orig, settings: g.settings, rules: g.rules, round: g.round, captainId: g.captainId,
    alert: g.alert, maxAlert: g.maxAlert, shield: g.shield,
    turnId: room.players[g.turn] ? room.players[g.turn].id : null,
    setupCount: g.setupCount, clues: g.clues,
    detector: g.detector,
    gadgets: g.gadgets,
    gadgetEvents: g.gadgetEvents,
    marks: g.marks,
    pending: g.pending ? { kind: g.pending.kind, actorId: g.pending.actorId, targetId: g.pending.targetId, tileIds: g.pending.tileIds, guess: g.pending.guess } : null,
    patrolIn: g.rules.includes('patrol') ? PATROL_EVERY - ((g.laps || 0) % PATROL_EVERY) : null,
    timeLeft: g.deadline ? Math.max(0, g.deadline - Date.now()) : null,
    log: g.log.slice(-60),
    lastAction: g.lastAction,
    remaining: hidden ? null : remaining,
    sensorsLeft: hidden ? null : sensorsLeft,
    stands: room.players.map(p => ({
      id: p.id,
      standCount: p.standCount || 1,
      tiles: p.tiles.map(t => {
        const visible = p.id === viewer.id || t.cut || t.clue || t.revealed;
        return {
          id: t.id, cut: t.cut, clue: t.clue, first: t.first, parity: t.parity, cmp: t.cmp || null, stand: t.stand,
          kind: visible ? t.kind : null,
          value: visible ? t.value : null,
          pos: visible ? t.sort : null,
        };
      }),
    })),
  };
  return base;
}
// 大頭貼資料比較大，只在有變動或有人（重新）連上時才送，不跟著每次狀態更新
function sendAvatars(room, only) {
  const map = {};
  room.players.forEach(p => { if (p.avatar) map[p.id] = p.avatar; });
  (only ? [only] : room.players).forEach(p => send(p.ws, { type: 'avatars', map }));
}
function broadcast(room) { room.players.forEach(p => send(p.ws, viewFor(room, p))); }

// ---------- 連線 ----------
const LOBBY_MS = Number(process.env.MV_LOBBY_MS) || 60000;      // 會議室斷線多久後空出座位
const EMPTY_MS = Number(process.env.MV_EMPTY_MS) || 10 * 60000; // 所有人都離線多久後關掉房間
const PING_MS = Number(process.env.MV_PING_MS) || 10000;        // 多久檢查一次連線是不是還活著

function dropRoom(room) { clearTimers(room); clearTimeout(room.emptyTimer); rooms.delete(room.code); }
// 所有人都離線時先保留房間，讓大家有時間連回來
function watchEmpty(room) {
  clearTimeout(room.emptyTimer);
  if (!room.players.length) return dropRoom(room);
  if (room.players.some(p => p.connected)) return;
  room.emptyTimer = setTimeout(() => dropRoom(room), EMPTY_MS);
}
// 讓這條連線坐進某個座位；原本開著的視窗會收到通知並停止自動重連，不會互相搶
function attach(room, p, ws) {
  if (p.ws && p.ws !== ws) { const old = p.ws; send(old, { type: 'replaced' }); setTimeout(() => { try { old.close(); } catch {} }, 200); }
  p.ws = ws; p.connected = true;
  clearTimeout(room.emptyTimer);
}
// 手機切到背景或沒訊號時，連線常常斷了卻沒通知，所以定期確認
setInterval(() => wss.clients.forEach(ws => {
  if (ws.alive === false) return ws.terminate();
  ws.alive = false;
  try { ws.ping(); } catch {}
}), PING_MS);

wss.on('connection', ws => {
  let room = null, player = null;
  ws.alive = true;
  ws.on('pong', () => { ws.alive = true; });
  // 座位被別的視窗接手後，這條舊連線就不能再操作
  const mine = () => room && player && player.ws === ws;

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg) return;
    ws.alive = true;
    if (msg.type === 'ping') return send(ws, { type: 'pong' });
    if (['resume', 'create', 'join'].includes(msg.type) && mine()) return;

    if (msg.type === 'resume') {
      const r = rooms.get(String(msg.code || '').toUpperCase());
      const p = r && typeof msg.token === 'string' && r.players.find(p => p.token === msg.token);
      if (!p) return send(ws, { type: 'resumeFailed', gone: !r });
      room = r; player = p;
      attach(room, p, ws);
      send(ws, { type: 'joined', code: room.code, token: p.token });
      sendAvatars(room, p);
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
        // 斷線的人用同樣的名字（或這個瀏覽器記住的憑證）回到原本的座位
        const back = r.players.find(p => typeof msg.token === 'string' && p.token === msg.token) || r.players.find(p => !p.connected && p.name === name);
        if (back) {
          room = r; player = back;
          back.token = crypto.randomUUID(); // 換新憑證，舊裝置就不會再把座位搶回去
          attach(room, back, ws);
          send(ws, { type: 'joined', code: room.code, token: back.token });
          sendAvatars(room, back);
          broadcast(room);
          return;
        }
        if (r.game) {
          if (r.players.some(p => p.name === name)) return send(ws, { type: 'error', text: '這個名字目前還在線上；如果你剛斷線，請等半分鐘再試' });
          const away = r.players.filter(p => !p.connected).map(p => p.name);
          return send(ws, { type: 'error', text: away.length ? `遊戲已經開始。要回到原本的座位，請輸入斷線前的名字（${away.join('、')}）` : '這個房間的遊戲已經開始了' });
        }
        if (r.players.length >= MAX_PLAYERS) return send(ws, { type: 'error', text: '房間已滿（最多 5 人）' });
        if (r.players.some(p => p.name === name)) return send(ws, { type: 'error', text: '房間裡已經有人用這個名字；如果你剛斷線，請等半分鐘再試' });
        room = r;
      }
      player = { id: crypto.randomUUID(), token: crypto.randomUUID(), name, ws, connected: true, tiles: [], seat: room.seatSeq++, avatar: cleanAvatar(msg.avatar) };
      room.players.push(player);
      clearTimeout(room.emptyTimer);
      if (!room.hostId) room.hostId = player.id;
      room.captain = null;
      send(ws, { type: 'joined', code: room.code, token: player.token });
      sendAvatars(room);
      broadcast(room);
      return;
    }

    if (!mine()) return;
    const isHost = room.hostId === player.id;

    if (msg.type === 'avatar') {
      player.avatar = msg.avatar ? cleanAvatar(msg.avatar) : null;
      if (msg.avatar && !player.avatar) return send(ws, { type: 'error', text: '這張圖片沒辦法使用，換一張試試' });
      sendAvatars(room);
      return;
    }

    if (msg.type === 'settings') {
      if (!isHost || room.game) return;
      const cur = room.settings;
      if (msg.mode === 'simple' || msg.mode === 'mission') {
        room.settings = { ...cur, mode: msg.mode };
      } else if (msg.mission != null) {
        const m = MISSIONS.find(m => m.id === Number(msg.mission));
        if (m) room.settings = { ...cur, mode: 'mission', mission: m.id };
      } else if (msg.alertOverride != null) {
        room.settings = { ...cur, alertOverride: clamp(msg.alertOverride, 0, 9, 0) };
      } else if (msg.preset && PRESETS[msg.preset]) {
        room.settings = { ...cur, mode: 'simple', preset: msg.preset, ...PRESETS[msg.preset] };
      } else if (msg.settings) {
        const s = msg.settings;
        const alarms = clamp(s.alarms, 0, 3, 1);
        const sensors = clamp(s.sensors, 0, 4, 0);
        room.settings = {
          ...cur, mode: 'simple', preset: 'custom',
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
      if (msg.mission != null && room.settings.mode === 'mission') {
        const m = MISSIONS.find(m => m.id === Number(msg.mission));
        if (m) room.settings = { ...room.settings, mission: m.id };
      }
      startGame(room);
      if (restarting) log(room, `🔄 房主 ${player.name} 重新開始了這一局。`);
      broadcast(room);
      return;
    }
    if (msg.type === 'backToLobby') {
      if (!isHost || !room.game) return;
      clearTimers(room);
      room.game = null;
      const before = room.players.length;
      room.players = room.players.filter(p => p.connected).sort((a, b) => a.seat - b.seat);
      if (room.players.length !== before) room.captain = null;
      if (!room.players.find(p => p.id === room.hostId) && room.players[0]) room.hostId = room.players[0].id;
      broadcast(room);
      return;
    }
    if (msg.type === 'kick') {
      if (!isHost || room.game) return;
      const target = room.players.find(p => p.id === msg.playerId);
      if (!target || target === player) return;
      room.players = room.players.filter(p => p !== target);
      room.captain = null;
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
    if (!mine()) return;
    if (!room.game) {
      room.players = room.players.filter(p => p !== player);
      room.captain = null;
      if (room.hostId === player.id) room.hostId = room.players[0] ? room.players[0].id : null;
    } else {
      player.connected = false;
      player.ws = null;
    }
    watchEmpty(room);
    broadcast(room);
    room = null; player = null;
  }

  ws.on('close', () => {
    if (!room || !player || player.ws !== ws) return;
    player.connected = false;
    player.ws = null;
    broadcast(room);
    const r = room, p = player;
    watchEmpty(r);
    if (!room.game) {
      clearTimeout(p.lobbyTimer);
      p.lobbyTimer = setTimeout(() => {
        // 全部的人都離線時先保留（例如房主切到 LINE 傳連結）
        if (p.connected || r.game || !r.players.includes(p) || !r.players.some(x => x.connected)) return;
        r.players = r.players.filter(x => x !== p);
        r.captain = null;
        if (r.hostId === p.id) r.hostId = r.players[0] ? r.players[0].id : null;
        broadcast(r);
      }, LOBBY_MS);
    }
  });
});

server.listen(PORT, () => console.log(`午夜金庫 伺服器已啟動：http://localhost:${PORT}`));
