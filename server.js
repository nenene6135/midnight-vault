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
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server });
const rooms = new Map(); // code -> room

const MAX_PLAYERS = 5;
const MIN_PLAYERS = 2;
const VALUES = 12;
const COPIES = 4;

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

function newRoom(code) {
  return {
    code,
    players: [], // {id, token, name, ws, connected, tiles:[]}
    hostId: null,
    settings: { alarms: 1, maxAlert: 4 },
    game: null,
  };
}

// ---------- 遊戲邏輯 ----------
function startGame(room) {
  const n = room.players.length;
  const tiles = [];
  let uid = 0;
  for (let v = 1; v <= VALUES; v++) for (let c = 0; c < COPIES; c++) tiles.push({ id: uid++, kind: 'core', value: v, sort: v });
  // 警報線：插在 0.5 ~ 11.5 之間的隨機位置
  const spots = shuffle(Array.from({ length: VALUES }, (_, i) => i + 0.5)).slice(0, room.settings.alarms);
  for (const s of spots) tiles.push({ id: uid++, kind: 'alarm', value: null, sort: s });
  shuffle(tiles);
  room.players.forEach(p => { p.tiles = []; });
  tiles.forEach((t, i) => {
    t.cut = false; t.clue = false; t.wrongGuesses = [];
    room.players[i % n].tiles.push(t);
  });
  room.players.forEach(p => p.tiles.sort((a, b) => a.sort - b.sort || a.id - b.id));
  room.game = {
    phase: 'setup', // setup -> play -> won/lost
    alert: 0,
    maxAlert: room.settings.maxAlert,
    turn: 0,
    setupDone: {},
    log: [],
    lastAction: null,
    result: null,
  };
  log(room, `行動開始！${n} 名怪盜潛入金庫。請每人選一個自己的鎖芯公開作為「線索」。`);
}

function log(room, text) {
  room.game.log.push(text);
  if (room.game.log.length > 80) room.game.log.shift();
}

function playerById(room, id) { return room.players.find(p => p.id === id); }
function remainingTiles(p) { return p.tiles.filter(t => !t.cut); }
function hasUncut(p) { return remainingTiles(p).length > 0; }

function advanceTurn(room) {
  const g = room.game;
  const n = room.players.length;
  for (let i = 1; i <= n; i++) {
    const idx = (g.turn + i) % n;
    if (hasUncut(room.players[idx])) { g.turn = idx; return; }
  }
}

function checkWin(room) {
  const allCoresCut = room.players.every(p => p.tiles.every(t => t.kind !== 'core' || t.cut));
  if (allCoresCut) {
    room.game.phase = 'won';
    room.players.forEach(p => p.tiles.forEach(t => { if (!t.cut) t.revealed = true; }));
    log(room, '🎉 所有鎖芯破解完畢，金庫大門開啟！任務成功！');
    return true;
  }
  return false;
}

function lose(room, reason) {
  room.game.phase = 'lost';
  room.players.forEach(p => p.tiles.forEach(t => { t.revealed = true; }));
  log(room, reason);
}

function handleAction(room, player, msg) {
  const g = room.game;
  if (!g) return 'error:遊戲尚未開始';

  if (msg.type === 'setupClue') {
    if (g.phase !== 'setup') return 'error:現在不是放線索的階段';
    if (g.setupDone[player.id]) return 'error:你已經放過線索了';
    const t = player.tiles.find(t => t.id === msg.tileId);
    if (!t || t.kind !== 'core') return 'error:只能選擇自己的鎖芯（不能選警報線）';
    t.clue = true;
    g.setupDone[player.id] = true;
    log(room, `${player.name} 公開線索：有一個鎖芯是 ${t.value}。`);
    if (room.players.every(p => g.setupDone[p.id])) {
      g.phase = 'play';
      g.turn = Math.floor(Math.random() * room.players.length);
      if (!hasUncut(room.players[g.turn])) advanceTurn(room);
      log(room, `線索佈置完成。由 ${room.players[g.turn].name} 先行動。`);
    }
    return null;
  }

  if (g.phase !== 'play') return 'error:遊戲不在進行中';
  if (room.players[g.turn].id !== player.id) return 'error:還沒輪到你';

  if (msg.type === 'dualCut') {
    const target = playerById(room, msg.targetId);
    const v = Number(msg.value);
    if (!target || target.id === player.id) return 'error:請選擇隊友的鎖芯';
    const tt = target.tiles.find(t => t.id === msg.tileId);
    if (!tt || tt.cut) return 'error:這個位置已經破解了';
    if (!(v >= 1 && v <= VALUES)) return 'error:請選擇要猜的數字';
    const mine = remainingTiles(player).find(t => t.kind === 'core' && t.value === v);
    if (!mine) return `error:你手上必須也有未破解的 ${v} 才能聯手破解`;

    if (tt.kind === 'alarm') {
      tt.cut = true;
      g.lastAction = { kind: 'boom', actor: player.id, target: target.id, tileId: tt.id };
      lose(room, `🚨 ${player.name} 猜 ${target.name} 的鎖芯是 ${v}——結果是警報線！警報大作，任務失敗。`);
      return null;
    }
    if (tt.value === v) {
      tt.cut = true; mine.cut = true;
      g.lastAction = { kind: 'success', actor: player.id, target: target.id, tileIds: [tt.id, mine.id] };
      log(room, `✅ ${player.name} 與 ${target.name} 聯手破解了兩個 ${v}！`);
      if (checkWin(room)) return null;
    } else {
      g.alert++;
      tt.clue = true;
      tt.wrongGuesses.push(v);
      g.lastAction = { kind: 'fail', actor: player.id, target: target.id, tileId: tt.id };
      log(room, `❌ ${player.name} 猜 ${target.name} 的鎖芯是 ${v}，猜錯了！那其實是 ${tt.value}（已公開為線索）。保全警戒度 ${g.alert}/${g.maxAlert}。`);
      if (g.alert >= g.maxAlert) {
        lose(room, '🚔 保全警戒度到達極限，巡邏隊衝進金庫，任務失敗。');
        return null;
      }
    }
    advanceTurn(room);
    return null;
  }

  if (msg.type === 'soloCut') {
    const v = Number(msg.value);
    const mine = remainingTiles(player).filter(t => t.kind === 'core' && t.value === v);
    if (!mine.length) return `error:你沒有未破解的 ${v}`;
    const othersHave = room.players.some(p => p.id !== player.id && remainingTiles(p).some(t => t.kind === 'core' && t.value === v));
    if (othersHave) return `error:還有其他 ${v} 不在你手上，不能獨自破解`;
    mine.forEach(t => { t.cut = true; });
    g.lastAction = { kind: 'success', actor: player.id, tileIds: mine.map(t => t.id) };
    log(room, `🗝️ ${player.name} 獨自破解了剩下的 ${mine.length} 個 ${v}！`);
    if (checkWin(room)) return null;
    advanceTurn(room);
    return null;
  }

  if (msg.type === 'defuseAlarms') {
    const rem = remainingTiles(player);
    if (!rem.length || rem.some(t => t.kind !== 'alarm')) return 'error:只有在你剩下的全是警報線時才能拆除';
    rem.forEach(t => { t.cut = true; });
    g.lastAction = { kind: 'success', actor: player.id, tileIds: rem.map(t => t.id) };
    log(room, `🔧 ${player.name} 安全拆除了 ${rem.length} 條警報線。`);
    if (checkWin(room)) return null;
    advanceTurn(room);
    return null;
  }

  return 'error:未知的行動';
}

// ---------- 狀態視角 ----------
function viewFor(room, viewer) {
  const g = room.game;
  const base = {
    type: 'state',
    code: room.code,
    you: viewer.id,
    hostId: room.hostId,
    settings: room.settings,
    players: room.players.map(p => ({ id: p.id, name: p.name, connected: p.connected })),
    game: null,
  };
  if (!g) return base;
  const remaining = {};
  for (let v = 1; v <= VALUES; v++) remaining[v] = 0;
  room.players.forEach(p => p.tiles.forEach(t => { if (t.kind === 'core' && !t.cut) remaining[t.value]++; }));
  base.game = {
    phase: g.phase,
    alert: g.alert,
    maxAlert: g.maxAlert,
    turnId: room.players[g.turn] ? room.players[g.turn].id : null,
    setupDone: g.setupDone,
    log: g.log.slice(-40),
    lastAction: g.lastAction,
    remaining,
    alarmCount: room.settings.alarms,
    stands: room.players.map(p => ({
      id: p.id,
      tiles: p.tiles.map(t => {
        const visible = p.id === viewer.id || t.cut || t.clue || t.revealed;
        return {
          id: t.id,
          cut: t.cut,
          clue: t.clue,
          wrong: t.wrongGuesses,
          kind: visible ? t.kind : null,
          value: visible ? t.value : null,
        };
      }),
    })),
  };
  return base;
}

function broadcast(room) {
  room.players.forEach(p => send(p.ws, viewFor(room, p)));
}

// ---------- 連線 ----------
wss.on('connection', ws => {
  let room = null, player = null;

  ws.on('message', raw => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }

    if (msg.type === 'create' || msg.type === 'join' || msg.type === 'resume') {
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
      const name = String(msg.name || '').trim().slice(0, 12);
      if (!name) return send(ws, { type: 'error', text: '請輸入暱稱' });
      if (msg.type === 'create') {
        room = newRoom(makeCode());
        rooms.set(room.code, room);
      } else {
        room = rooms.get(String(msg.code || '').trim().toUpperCase());
        if (!room) return send(ws, { type: 'error', text: '找不到這個房間' });
        if (room.game) return send(ws, { type: 'error', text: '這個房間的遊戲已經開始了' });
        if (room.players.length >= MAX_PLAYERS) return send(ws, { type: 'error', text: '房間已滿（最多 5 人）' });
        if (room.players.some(p => p.name === name)) return send(ws, { type: 'error', text: '房間裡已經有人用這個暱稱' });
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
      const a = Math.max(1, Math.min(3, Number(msg.alarms) || 1));
      const m = Math.max(2, Math.min(8, Number(msg.maxAlert) || 4));
      room.settings = { alarms: a, maxAlert: m };
      broadcast(room);
      return;
    }
    if (msg.type === 'start') {
      if (!isHost) return;
      if (room.game && !['won', 'lost'].includes(room.game.phase)) return;
      if (room.players.length < MIN_PLAYERS) return send(ws, { type: 'error', text: '至少需要 2 名玩家' });
      startGame(room);
      broadcast(room);
      return;
    }
    if (msg.type === 'backToLobby') {
      if (!isHost || !room.game || !['won', 'lost'].includes(room.game.phase)) return;
      room.game = null;
      // 移除斷線的玩家
      room.players = room.players.filter(p => p.connected);
      if (!room.players.find(p => p.id === room.hostId) && room.players[0]) room.hostId = room.players[0].id;
      broadcast(room);
      return;
    }
    if (msg.type === 'leave') {
      leave();
      send(ws, { type: 'left' });
      return;
    }

    const err = handleAction(room, player, msg);
    if (err) return send(ws, { type: 'error', text: err.replace(/^error:/, '') });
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
    if (room.game) {
      player.connected = false;
      player.ws = null;
      broadcast(room);
      // 所有人離線 10 分鐘後清掉房間
      const r = room;
      setTimeout(() => { if (r.players.every(p => !p.connected)) rooms.delete(r.code); }, 10 * 60 * 1000);
    } else {
      // 大廳：保留 20 秒，讓重新整理頁面的人能回來
      player.connected = false;
      player.ws = null;
      broadcast(room);
      const r = room, p = player;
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
