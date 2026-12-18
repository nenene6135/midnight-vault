// 午夜金庫 — 前端
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let ws = null;
let state = null;
let sel = { targetId: null, tileId: null, value: null };
let lastActionKey = null;
let endDismissed = false;
let reconnectTimer = null;

// 每個分頁各自記住身分（重新整理後可回到房間）
const store = {
  get() { try { return JSON.parse(sessionStorage.getItem('mv-session')); } catch { return null; } },
  set(v) { sessionStorage.setItem('mv-session', JSON.stringify(v)); },
  clear() { sessionStorage.removeItem('mv-session'); },
};

function connect(onOpen) {
  const proto = location.protocol === 'https:' ? 'wss' : 'ws';
  ws = new WebSocket(`${proto}://${location.host}`);
  ws.onopen = () => {
    const s = store.get();
    if (s && s.code && s.token) ws.send(JSON.stringify({ type: 'resume', code: s.code, token: s.token }));
    if (onOpen) onOpen();
  };
  ws.onmessage = e => handle(JSON.parse(e.data));
  ws.onclose = () => {
    if (store.get()) {
      toast('連線中斷，重新連線中…');
      clearTimeout(reconnectTimer);
      reconnectTimer = setTimeout(() => connect(), 1500);
    }
  };
}
function sendMsg(obj) {
  if (ws && ws.readyState === 0) { ws.addEventListener('open', () => ws.send(JSON.stringify(obj)), { once: true }); return; }
  if (!ws || ws.readyState !== 1) { connect(() => ws.send(JSON.stringify(obj))); return; }
  ws.send(JSON.stringify(obj));
}

function handle(msg) {
  if (msg.type === 'joined') { store.set({ code: msg.code, token: msg.token }); return; }
  if (msg.type === 'resumeFailed' || msg.type === 'left') { store.clear(); state = null; show('home'); return; }
  if (msg.type === 'error') { toast(msg.text); return; }
  if (msg.type === 'state') {
    const prevPhase = state && state.game && state.game.phase;
    state = msg;
    if (!state.game || state.game.phase !== prevPhase) {
      sel = { targetId: null, tileId: null, value: null };
      if (!state.game || !['won', 'lost'].includes(state.game.phase)) endDismissed = false;
    }
    render();
  }
}

function show(id) {
  ['home', 'lobby', 'game'].forEach(s => $('#' + s).classList.toggle('hidden', s !== id));
}

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
}

// ---------- 首頁 ----------
$('#name').value = localStorage.getItem('mv-name') || '';
const urlRoom = new URLSearchParams(location.search).get('room');
if (urlRoom) $('#code').value = urlRoom.toUpperCase();

function getName() {
  const n = $('#name').value.trim();
  if (!n) { toast('請先輸入你的代號'); $('#name').focus(); return null; }
  localStorage.setItem('mv-name', n);
  return n;
}
$('#btn-create').onclick = () => { const name = getName(); if (name) sendMsg({ type: 'create', name }); };
$('#btn-join').onclick = () => {
  const name = getName(); if (!name) return;
  const code = $('#code').value.trim().toUpperCase();
  if (code.length !== 4) return toast('請輸入 4 碼房號');
  sendMsg({ type: 'join', name, code });
};
$('#code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-join').click(); });

// ---------- 等待室 ----------
$('#btn-copy').onclick = () => {
  const url = `${location.origin}${location.pathname}?room=${state.code}`;
  navigator.clipboard.writeText(url).then(() => toast('已複製邀請連結'), () => toast(url));
};
$('#btn-start').onclick = () => sendMsg({ type: 'start' });
$('#btn-leave').onclick = () => { sendMsg({ type: 'leave' }); store.clear(); show('home'); };
$('#set-alarms').onchange = $('#set-alert').onchange = () =>
  sendMsg({ type: 'settings', alarms: $('#set-alarms').value, maxAlert: $('#set-alert').value });

function renderLobby() {
  show('lobby');
  $('#room-code').textContent = state.code;
  const isHost = state.hostId === state.you;
  $('#player-list').innerHTML = state.players.map(p => `
    <li><span>${esc(p.name)}${p.id === state.you ? '（你）' : ''}</span>
    <span>${p.id === state.hostId ? '<span class="tag">房主</span>' : ''} ${p.connected ? '' : '<span class="off">離線</span>'}</span></li>
  `).join('') + Array.from({ length: 5 - state.players.length }, () => '<li class="muted">— 空位 —</li>').join('');
  $('#set-alarms').value = state.settings.alarms;
  $('#set-alert').value = state.settings.maxAlert;
  $('#set-alarms').disabled = $('#set-alert').disabled = !isHost;
  $('#btn-start').classList.toggle('hidden', !isHost);
  $('#btn-start').disabled = state.players.length < 2;
  $('#btn-start').textContent = state.players.length < 2 ? '至少需要 2 人' : '開始行動';
  $('#wait-host').classList.toggle('hidden', isHost);
}

// ---------- 遊戲 ----------
$('#btn-again').onclick = () => sendMsg({ type: 'start' });
$('#btn-lobby').onclick = () => sendMsg({ type: 'backToLobby' });
$('#btn-view').onclick = () => { endDismissed = true; $('#end-overlay').classList.add('hidden'); };

function render() {
  if (!state) return show('home');
  if (!state.game) return renderLobby();
  renderGame();
}

function nameOf(id) { const p = state.players.find(p => p.id === id); return p ? p.name : '?'; }

function renderGame() {
  show('game');
  const g = state.game;
  const me = state.you;
  const myStand = g.stands.find(s => s.id === me);
  const myTurn = g.phase === 'play' && g.turnId === me;
  $('#g-code').textContent = state.code;

  // 警戒度
  $('#alert-meter').innerHTML = Array.from({ length: g.maxAlert }, (_, i) => `<i class="${i < g.alert ? 'on' : ''}"></i>`).join('');
  // 剩餘數量
  $('#remain').innerHTML = Object.entries(g.remaining).map(([v, c]) =>
    `<div class="r ${c === 0 ? 'done' : ''}" title="數字 ${v} 還剩 ${c} 個"><b>${v}</b><small>×${c}</small></div>`).join('');

  // 動畫判斷
  const la = g.lastAction;
  const laKey = la ? JSON.stringify(la) + g.log.length : null;
  const flash = laKey && laKey !== lastActionKey ? la : null;
  lastActionKey = laKey;

  // 座位：從自己的下一位開始
  const order = state.players.map(p => p.id);
  const myIdx = order.indexOf(me);
  const others = order.slice(myIdx + 1).concat(order.slice(0, myIdx));

  $('#others').innerHTML = others.map(id => standHTML(id, false, myTurn, g)).join('');
  $('#me').innerHTML = standHTML(me, true, myTurn, g);

  // 套用動畫
  if (flash) {
    const ids = flash.tileIds || (flash.tileId != null ? [flash.tileId] : []);
    const cls = flash.kind === 'success' ? 'flash-ok' : 'flash-bad';
    ids.forEach(id => { const el = document.querySelector(`.tile[data-id="${id}"]`); if (el) el.classList.add(cls); });
  }

  // 點擊
  document.querySelectorAll('.tile.pickable').forEach(el => {
    el.onclick = () => onTileClick(el.dataset.owner, Number(el.dataset.id));
  });

  // 橫幅
  const banner = $('#banner');
  banner.classList.toggle('mine', myTurn);
  if (g.phase === 'setup') {
    banner.textContent = g.setupDone[me] ? '等待其他人佈置線索…' : '佈置線索：點選你的一個鎖芯公開給隊友';
    banner.classList.toggle('mine', !g.setupDone[me]);
  } else if (g.phase === 'play') {
    banner.textContent = myTurn ? '輪到你行動了' : `等待 ${nameOf(g.turnId)} 行動中…`;
  } else banner.textContent = g.phase === 'won' ? '任務成功' : '任務失敗';

  renderActions(myStand, myTurn, g);

  // 紀錄
  const logEl = $('#log');
  logEl.innerHTML = g.log.map(t => `<p>${esc(t)}</p>`).join('');
  logEl.scrollTop = logEl.scrollHeight;

  // 結算
  const ended = g.phase === 'won' || g.phase === 'lost';
  $('#end-overlay').classList.toggle('hidden', !ended || endDismissed);
  if (ended) {
    const isHost = state.hostId === me;
    $('#end-title').textContent = g.phase === 'won' ? '金庫已開啟' : '行動失敗';
    $('#end-title').className = 'end-title ' + (g.phase === 'won' ? 'win' : 'lose');
    $('#end-sub').textContent = g.log[g.log.length - 1] || '';
    $('#btn-again').classList.toggle('hidden', !isHost);
    $('#btn-lobby').classList.toggle('hidden', !isHost);
    $('#end-wait').classList.toggle('hidden', isHost);
  }
  // 結束後在桌面上加一個返回按鈕
  if (ended && endDismissed) {
    $('#actions').innerHTML = `<div class="act-row"><button class="btn" id="btn-reopen">回到結算畫面</button></div>`;
    $('#btn-reopen').onclick = () => { endDismissed = false; render(); };
  }
}

function standHTML(id, isMe, myTurn, g) {
  const stand = g.stands.find(s => s.id === id);
  const p = state.players.find(p => p.id === id);
  const left = stand.tiles.filter(t => !t.cut).length;
  const isTurn = g.phase === 'play' && g.turnId === id;
  const setupPick = g.phase === 'setup' && isMe && !g.setupDone[state.you];
  const tiles = stand.tiles.map(t => {
    const visible = t.kind !== null;
    const classes = ['tile'];
    if (!visible) classes.push('hidden-face'); else classes.push(t.kind);
    if (t.cut) classes.push('cut');
    if (t.clue) classes.push('clue');
    let pickable = false;
    if (setupPick && t.kind === 'core' && !t.cut) pickable = true;
    if (myTurn && !isMe && !t.cut) pickable = true;
    if (pickable) classes.push('pickable');
    if (sel.tileId === t.id) classes.push('selected');
    const label = t.kind === 'core' ? t.value : t.kind === 'alarm' ? '⚠' : '';
    const clueMark = t.clue && !t.cut && !isMe ? '<span class="clue-mark">線索</span>' : (t.clue && !t.cut && isMe ? '<span class="clue-mark">已公開</span>' : '');
    return `<div class="${classes.join(' ')}" data-id="${t.id}" data-owner="${id}" title="${t.kind === 'alarm' ? '警報線' : ''}">${label}${clueMark}</div>`;
  }).join('');
  let badge = '';
  if (g.phase === 'setup') badge = g.setupDone[id] ? '<span class="badge">已佈置</span>' : '<span class="badge off">佈置中</span>';
  if (isTurn) badge = '<span class="badge">行動中</span>';
  if (!p.connected) badge += ' <span class="badge off">離線</span>';
  return `<div class="stand ${isTurn ? 'turn' : ''}">
    <div class="stand-head"><span class="nm">${esc(p.name)}${isMe ? '（你）' : ''}</span>${badge}<span class="cnt">剩餘 ${left}</span></div>
    <div class="tiles">${tiles}</div>
  </div>`;
}

function onTileClick(ownerId, tileId) {
  const g = state.game;
  if (sel.tileId === tileId) sel = { ...sel, targetId: null, tileId: null };
  else sel = { ...sel, targetId: ownerId, tileId };
  render();
}

function renderActions(myStand, myTurn, g) {
  const box = $('#actions');
  if (g.phase === 'setup' && !g.setupDone[state.you]) {
    box.innerHTML = `<div class="act-row"><span class="hint">${sel.tileId != null ? '確定要把這個鎖芯公開給隊友嗎？' : '點選下方你的一個鎖芯（不能選警報線）。'}</span>
      <button class="btn" id="btn-clue" ${sel.tileId != null ? '' : 'disabled'}>公開為線索</button></div>`;
    $('#btn-clue').onclick = () => { sendMsg({ type: 'setupClue', tileId: sel.tileId }); sel = { targetId: null, tileId: null, value: null }; };
    return;
  }
  if (g.phase !== 'play' || !myTurn) {
    box.innerHTML = g.phase === 'play'
      ? `<div class="hint">提示：仔細觀察每個人公開的線索和排列順序——鎖芯一定由小到大排好，警報線也藏在順序裡。</div>`
      : '';
    return;
  }
  const myUncut = myStand.tiles.filter(t => !t.cut);
  const myValues = [...new Set(myUncut.filter(t => t.kind === 'core').map(t => t.value))].sort((a, b) => a - b);
  const soloValues = myValues.filter(v => myUncut.filter(t => t.kind === 'core' && t.value === v).length === g.remaining[v]);
  const onlyAlarms = myUncut.length > 0 && myUncut.every(t => t.kind === 'alarm');
  if (sel.value != null && !myValues.includes(sel.value)) sel.value = null;

  let html = '';
  if (myValues.length) {
    const targetText = sel.tileId != null ? `已選 <b>${esc(nameOf(sel.targetId))}</b> 的鎖芯` : '① 先點選上方隊友的一個鎖芯';
    html += `<div class="act-row"><span class="lab">聯手破解</span><span class="hint">${targetText}</span></div>
      <div class="act-row"><span class="lab">② 猜數字</span>
        ${myValues.map(v => `<button class="btn num-btn ${sel.value === v ? 'sel' : ''}" data-v="${v}">${v}</button>`).join('')}
      </div>
      <div class="act-row"><span class="lab"></span>
        <button class="btn" id="btn-dual" ${sel.tileId != null && sel.value != null ? '' : 'disabled'}>確認破解</button>
      </div>`;
  }
  if (soloValues.length) {
    html += `<div class="act-row"><span class="lab">獨自破解</span>
      ${soloValues.map(v => `<button class="btn solo-btn" data-v="${v}">破解全部 ${v}</button>`).join('')}
    </div>`;
  }
  if (onlyAlarms) {
    html += `<div class="act-row"><span class="lab">拆除</span><button class="btn danger" id="btn-defuse">拆除我的警報線</button></div>`;
  }
  box.innerHTML = html;

  box.querySelectorAll('.num-btn').forEach(b => b.onclick = () => { sel.value = Number(b.dataset.v); render(); });
  const dual = $('#btn-dual');
  if (dual) dual.onclick = () => {
    sendMsg({ type: 'dualCut', targetId: sel.targetId, tileId: sel.tileId, value: sel.value });
    sel = { targetId: null, tileId: null, value: null };
  };
  box.querySelectorAll('.solo-btn').forEach(b => b.onclick = () => sendMsg({ type: 'soloCut', value: Number(b.dataset.v) }));
  const df = $('#btn-defuse');
  if (df) df.onclick = () => sendMsg({ type: 'defuseAlarms' });
}

// 啟動
connect();
if (!store.get()) show('home');
