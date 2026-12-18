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
  maybeAutoTour();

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

// 根據排列順序推算一張蓋牌可能的範圍
function tileRange(stand, tileId) {
  const idx = stand.tiles.findIndex(t => t.id === tileId);
  let lo = 1, hi = 12;
  for (let i = idx - 1; i >= 0; i--) { const t = stand.tiles[i]; if (t.kind === 'core') { lo = t.value; break; } }
  for (let i = idx + 1; i < stand.tiles.length; i++) { const t = stand.tiles[i]; if (t.kind === 'core') { hi = t.value; break; } }
  return { lo, hi };
}

const WAIT_TIPS = [
  '鎖芯一定<b>由小到大</b>排列，看隊友公開的線索，就能推測旁邊的牌大概是多少。',
  '每次有人<b>猜錯</b>，那張牌的真實數字都會公開，這是新的線索！',
  '看右上角的數字表：某個數字只剩 <b>×0</b> 的話，就不用再考慮它了。',
  '如果某個數字剩下的全都在你手上，輪到你時可以<b>獨自破解</b>，不用冒險猜。',
  '可以跟隊友討論推理，但<b>不能直接說出自己手上的數字</b>。',
  '<b>警報線</b>也照順序藏在某兩個數字之間——兩張相鄰的牌數字差很大時要小心。',
];
let tipIdx = Math.floor(Math.random() * WAIT_TIPS.length);
setInterval(() => { tipIdx = (tipIdx + 1) % WAIT_TIPS.length; const el = document.querySelector('.tip-rot'); if (el) el.innerHTML = '💡 ' + WAIT_TIPS[tipIdx]; }, 9000);

function renderActions(myStand, myTurn, g) {
  const box = $('#actions');
  if (g.phase === 'setup' && !g.setupDone[state.you]) {
    const t = sel.tileId != null ? myStand.tiles.find(t => t.id === sel.tileId) : null;
    box.innerHTML = `<div class="act-block">
      <div class="act-title">開局：放一個線索 <small>從你的鎖芯中選一個公開給全隊看</small></div>
      <div class="hint">${t ? `你選了 <b>${t.value}</b>。公開後所有人都會看到這張是 ${t.value}，幫助大家推理它左右兩邊的牌。` : '點選下方<b>你自己</b>的一張鎖芯（不能選警報線）。建議選你有好幾張的數字，或位置在中間的牌。'}</div>
      <div class="act-row"><button class="btn" id="btn-clue" ${t ? '' : 'disabled'}>公開為線索</button></div>
    </div>`;
    $('#btn-clue').onclick = () => { sendMsg({ type: 'setupClue', tileId: sel.tileId }); sel = { targetId: null, tileId: null, value: null }; };
    return;
  }
  if (g.phase === 'setup') {
    box.innerHTML = `<div class="tip-rot">💡 ${WAIT_TIPS[tipIdx]}</div>`;
    return;
  }
  if (g.phase !== 'play') { box.innerHTML = ''; return; }
  if (!myTurn) {
    box.innerHTML = `<div class="hint">現在是 <b>${esc(nameOf(g.turnId))}</b> 的回合。你可以趁現在觀察牌面、跟隊友討論。</div><div class="tip-rot">💡 ${WAIT_TIPS[tipIdx]}</div>`;
    return;
  }

  const myUncut = myStand.tiles.filter(t => !t.cut);
  const myValues = [...new Set(myUncut.filter(t => t.kind === 'core').map(t => t.value))].sort((a, b) => a - b);
  const soloValues = myValues.filter(v => myUncut.filter(t => t.kind === 'core' && t.value === v).length === g.remaining[v]);
  const onlyAlarms = myUncut.length > 0 && myUncut.every(t => t.kind === 'alarm');
  if (sel.value != null && !myValues.includes(sel.value)) sel.value = null;

  let range = null;
  if (sel.tileId != null) {
    const st = g.stands.find(s => s.id === sel.targetId);
    range = tileRange(st, sel.tileId);
  }

  let html = '';
  if (soloValues.length) {
    html += `<div class="act-block">
      <div class="act-title">獨自破解 <small>✨ 安全行動！這些數字剩下的全在你手上，不用猜</small></div>
      <div class="act-row">${soloValues.map(v => `<button class="btn solo-btn" data-v="${v}">破解全部的 ${v}</button>`).join('')}</div>
    </div>`;
  }
  if (onlyAlarms) {
    html += `<div class="act-block">
      <div class="act-title">拆除警報線 <small>你剩下的全是警報線，可以安全拆除</small></div>
      <div class="act-row"><button class="btn danger" id="btn-defuse">拆除我的警報線</button></div>
    </div>`;
  }
  if (myValues.length) {
    const s1 = sel.tileId != null;
    const s2 = sel.value != null;
    let rangeHtml = '';
    if (range) {
      const inRange = myValues.filter(v => v >= range.lo && v <= range.hi);
      rangeHtml = `<div class="range-hint">🔍 根據排列順序，這張牌應該在 <b>${range.lo}～${range.hi}</b> 之間${range.hi - range.lo >= 4 ? '（範圍很大，風險較高）' : ''}。` +
        (inRange.length ? `你手上符合範圍的數字：<b>${inRange.join('、')}</b>` : `<br>⚠ 你手上沒有這個範圍內的數字，換一張牌試試看。`) +
        `<br><small>也要留意：它有可能是警報線。</small></div>`;
    }
    html += `<div class="act-block">
      <div class="act-title">聯手破解 <small>猜隊友一張蓋牌的數字；猜對兩人各破解一張，猜錯警戒度 +1</small></div>
      <div class="hint"><span class="step-tag ${s1 ? '' : 'off'}">1</span>${s1 ? `已選 <b>${esc(nameOf(sel.targetId))}</b> 的一張牌（再點一次可取消）` : '點選上方<b>隊友</b>的一張蓋著的牌'}</div>
      ${rangeHtml}
      <div class="hint"><span class="step-tag ${s2 ? '' : 'off'}">2</span>猜它是幾？<small>（只能猜你自己手上也有的數字）</small></div>
      <div class="act-row">
        ${myValues.map(v => `<button class="btn num-btn ${sel.value === v ? 'sel' : ''} ${range && (v < range.lo || v > range.hi) ? 'unlikely' : ''}" data-v="${v}" title="${range && (v < range.lo || v > range.hi) ? '根據排列順序，這張不太可能是 ' + v : ''}">${v}</button>`).join('')}
      </div>
      <div class="act-row"><span class="step-tag ${s1 && s2 ? '' : 'off'}">3</span>
        <button class="btn" id="btn-dual" ${s1 && s2 ? '' : 'disabled'}>${s1 && s2 ? `確認：猜 ${esc(nameOf(sel.targetId))} 的這張是 ${sel.value}` : '確認破解'}</button>
      </div>
    </div>`;
  }
  box.innerHTML = html;

  box.querySelectorAll('.num-btn').forEach(b => b.onclick = () => {
    const v = Number(b.dataset.v);
    sel.value = sel.value === v ? null : v; render();
  });
  const dual = $('#btn-dual');
  if (dual) dual.onclick = () => {
    if (range && (sel.value < range.lo || sel.value > range.hi) &&
        !confirm(`根據排列順序，這張牌應該在 ${range.lo}～${range.hi} 之間，猜 ${sel.value} 幾乎一定會錯。確定要猜嗎？`)) return;
    sendMsg({ type: 'dualCut', targetId: sel.targetId, tileId: sel.tileId, value: sel.value });
    sel = { targetId: null, tileId: null, value: null };
  };
  box.querySelectorAll('.solo-btn').forEach(b => b.onclick = () => sendMsg({ type: 'soloCut', value: Number(b.dataset.v) }));
  const df = $('#btn-defuse');
  if (df) df.onclick = () => sendMsg({ type: 'defuseAlarms' });
}

// ---------- 圖解規則 ----------
let helpPage = 0;
function openHelp(page = 0) {
  helpPage = page;
  $('#help').classList.remove('hidden');
  renderHelp();
}
function renderHelp() {
  const pages = document.querySelectorAll('.help-page');
  pages.forEach((p, i) => p.classList.toggle('active', i === helpPage));
  $('#help-dots').innerHTML = Array.from(pages, (_, i) => `<i class="${i === helpPage ? 'on' : ''}" data-i="${i}"></i>`).join('');
  $('#help-dots').querySelectorAll('i').forEach(d => d.onclick = () => { helpPage = Number(d.dataset.i); renderHelp(); });
  $('#help-prev').disabled = helpPage === 0;
  $('#help-next').textContent = helpPage === pages.length - 1 ? '我懂了！' : '下一頁';
  document.querySelector('.help-pages').scrollTop = 0;
}
document.querySelectorAll('[data-help]').forEach(b => b.onclick = () => openHelp(0));
$('#help-close').onclick = () => $('#help').classList.add('hidden');
$('#help').onclick = e => { if (e.target.id === 'help') $('#help').classList.add('hidden'); };
$('#help-prev').onclick = () => { if (helpPage > 0) { helpPage--; renderHelp(); } };
$('#help-next').onclick = () => {
  const n = document.querySelectorAll('.help-page').length;
  if (helpPage < n - 1) { helpPage++; renderHelp(); } else $('#help').classList.add('hidden');
};
document.addEventListener('keydown', e => {
  if ($('#help').classList.contains('hidden')) return;
  if (e.key === 'Escape') $('#help').classList.add('hidden');
  if (e.key === 'ArrowRight') $('#help-next').click();
  if (e.key === 'ArrowLeft') $('#help-prev').click();
});

// ---------- 導覽（第一次進遊戲自動出現） ----------
const TOUR = [
  { el: '#me', text: '這是<b>你的牌架</b>。你看得到自己每張牌的數字，它們已經<b>由小到大</b>排好。紅色 ⚠ 是警報線（如果你有的話）。' },
  { el: '#others', text: '這是<b>隊友的牌架</b>，牌是蓋著的。但因為他們的牌也由小到大排列，<b>位置本身就是線索</b>：越左邊數字越小。' },
  { el: '.alert-wrap', text: '<b>保全警戒度</b>。每次有人猜錯就亮一格，全部亮滿任務就失敗。' },
  { el: '#remain', text: '<b>剩餘數字表</b>：每個數字還有幾個沒被破解。顯示 ×0 的數字已經全部解決了。' },
  { el: '#actions', text: '<b>操作區</b>。輪到你的時候，這裡會一步一步告訴你可以做什麼。現在是開局，請先<b>公開一張自己的牌當線索</b>。' },
  { el: '.log-panel', text: '<b>行動紀錄</b>：每個人做了什麼、猜對還是猜錯，都會記在這裡。' },
  { el: '.hud-btns', text: '忘記規則的話，隨時可以按這裡的<b>「規則」</b>看圖解，或按<b>「導覽」</b>重看這段說明。祝行動順利！🎩' },
];
let tourIdx = -1;
function startTour() { tourIdx = 0; $('#tour').classList.remove('hidden'); placeTour(); }
function endTour() { tourIdx = -1; $('#tour').classList.add('hidden'); localStorage.setItem('mv-tour-done', '1'); }
function placeTour() {
  if (tourIdx < 0) return;
  const step = TOUR[tourIdx];
  const el = document.querySelector(step.el);
  if (!el || !el.offsetParent) { if (tourIdx < TOUR.length - 1) { tourIdx++; return placeTour(); } return endTour(); }
  el.scrollIntoView({ block: 'nearest' });
  const r = el.getBoundingClientRect();
  const pad = 6;
  const hole = $('#tour-hole');
  Object.assign(hole.style, { top: r.top - pad + 'px', left: r.left - pad + 'px', width: r.width + pad * 2 + 'px', height: Math.min(r.height, innerHeight - 20) + pad * 2 + 'px' });
  $('#tour-step').textContent = `導覽 ${tourIdx + 1} / ${TOUR.length}`;
  $('#tour-text').innerHTML = step.text;
  $('#tour-next').textContent = tourIdx === TOUR.length - 1 ? '開始玩！' : '下一步';
  const b = $('#tour-bubble');
  const bw = b.offsetWidth, bh = b.offsetHeight;
  let top = r.bottom + 14;
  if (top + bh > innerHeight - 10) top = r.top - bh - 14;
  if (top < 10) top = Math.max(10, Math.min(innerHeight - bh - 10, r.top + 20));
  let left = Math.min(Math.max(10, r.left), innerWidth - bw - 10);
  b.style.top = top + 'px'; b.style.left = left + 'px';
}
$('#tour-next').onclick = () => { if (tourIdx < TOUR.length - 1) { tourIdx++; placeTour(); } else endTour(); };
$('#tour-skip').onclick = endTour;
$('#btn-tour').onclick = startTour;
addEventListener('resize', placeTour);
function maybeAutoTour() {
  if (tourIdx >= 0) return placeTour();
  if (localStorage.getItem('mv-tour-done')) return;
  if (state && state.game && state.game.phase === 'setup') setTimeout(startTour, 400);
}

// 啟動
connect();
if (!store.get()) show('home');
