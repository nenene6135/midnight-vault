// 午夜金庫 — 前端
const $ = s => document.querySelector(s);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const GADGET_INFO = {
  scope:  { name: '夜視鏡',     icon: '🔭', desc: '選一張隊友的蓋牌，公開它是奇數、偶數，還是特殊線。', need: 'enemyTile' },
  stetho: { name: '聽診器',     icon: '🩺', desc: '選一位隊友和一個數字，公開他手上還剩幾個。', need: 'enemyGuess' },
  calm:   { name: '鎮定劑',     icon: '💊', desc: '保全警戒度 -1。', need: null },
  smoke:  { name: '煙霧彈',     icon: '🌫️', desc: '下一次失誤不會增加警戒度。', need: null },
  pick:   { name: '備用撬鎖器', icon: '🧰', desc: '你的「雙指探鎖」可以多用一次。', need: null },
  note:   { name: '便條紙',     icon: '📝', desc: '公開你自己的一張鎖芯作為線索。', need: 'ownTile' },
  thermo: { name: '熱像儀',     icon: '🌡️', desc: '選一張隊友的蓋牌和一個數字，看它比這個數字大、小，還是剛好就是。', need: 'enemyTileGuess' },
};
const TIER_NAME = { novice: '新手訓練', inter: '進階訓練', expert: '期末考', vault2: '第二金庫' };

let ws = null;
let state = null;
let sel = freshSel();
let lastActionKey = null;
let endDismissed = false;
let reconnectTimer = null;
let deadline = null;

function freshSel(mode = 'dual') { return { mode, targetId: null, tileIds: [], guess: null, gadgetId: null, ownTileId: null }; }

const store = {
  get() { try { return JSON.parse(sessionStorage.getItem('mv-session')); } catch { return null; } },
  set(v) { sessionStorage.setItem('mv-session', JSON.stringify(v)); },
  clear() { const s = this.get(), l = this.last(); if (s && l && l.token === s.token) localStorage.removeItem('mv-last'); sessionStorage.removeItem('mv-session'); },
  // 分頁關掉後還記得上一個房間，首頁會出現「回到房間」
  last() { try { return JSON.parse(localStorage.getItem('mv-last')); } catch { return null; } },
};

// ---------- 任務進度（存在這台電腦） ----------
const progress = {
  cleared() { try { return new Set(JSON.parse(localStorage.getItem('mv-cleared') || '[]')); } catch { return new Set(); } },
  add(id) { const s = this.cleared(); s.add(id); localStorage.setItem('mv-cleared', JSON.stringify([...s])); },
  allUnlocked() { return localStorage.getItem('mv-unlock-all') === '1'; },
  unlocked(id) {
    if (id === 1 || this.allUnlocked()) return true;
    const c = this.cleared();
    return id <= 8 ? c.has(id - 1) : c.has(8);
  },
};

// 進度代碼：24 個任務位元＋1 個「全部解鎖」＋10 位元檢查碼，共 35 位元＝7 個字
const CODE_CHARS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const codeCheck = v => (v + 613) % 1021; // 1021 是質數：打錯任何一個字都驗得出來
function progressCode() {
  let v = progress.allUnlocked() ? 2 ** 24 : 0;
  progress.cleared().forEach(id => { if (id >= 1 && id <= 24) v += 2 ** (id - 1); });
  let n = v * 1024 + codeCheck(v), s = '';
  for (let i = 0; i < 7; i++) { s = CODE_CHARS[n % 32] + s; n = Math.floor(n / 32); }
  return `MV-${s.slice(0, 3)}-${s.slice(3)}`;
}
function readProgressCode(text) {
  const s = text.toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/^MV(?=.{7}$)/, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (s.length !== 7) return null;
  let n = 0;
  for (const c of s) { const d = CODE_CHARS.indexOf(c); if (d < 0) return null; n = n * 32 + d; }
  const v = Math.floor(n / 1024);
  if (v >= 2 ** 25 || n % 1024 !== codeCheck(v)) return null;
  const ids = [];
  for (let id = 1; id <= 24; id++) if (Math.floor(v / 2 ** (id - 1)) % 2) ids.push(id);
  return { ids, all: v >= 2 ** 24 };
}

function connect(onOpen) {
  clearTimeout(reconnectTimer);
  if (ws) { ws.onclose = null; ws.onmessage = null; try { ws.close(); } catch {} }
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
// 手機切回來時立刻確認連線：已經斷了就馬上重連，沒回應也重連
let pongTimer = null;
function checkLink() {
  if (document.hidden || !store.get() || !ws || ws.readyState === 0) return;
  if (ws.readyState !== 1) return connect();
  ws.send('{"type":"ping"}');
  clearTimeout(pongTimer);
  pongTimer = setTimeout(() => { if (store.get()) { toast('連線中斷，重新連線中…'); connect(); } }, 4000);
}
document.addEventListener('visibilitychange', checkLink);
addEventListener('online', checkLink);
function sendMsg(obj) {
  if (ws && ws.readyState === 0) { ws.addEventListener('open', () => ws.send(JSON.stringify(obj)), { once: true }); return; }
  if (!ws || ws.readyState !== 1) { connect(() => ws.send(JSON.stringify(obj))); return; }
  ws.send(JSON.stringify(obj));
}

function handle(msg) {
  clearTimeout(pongTimer);
  if (msg.type === 'pong') return;
  if (msg.type === 'joined') { const s = { code: msg.code, token: msg.token }; store.set(s); localStorage.setItem('mv-last', JSON.stringify(s)); return; }
  if (msg.type === 'replaced') { sessionStorage.removeItem('mv-session'); state = null; show('home'); toast('你的座位已經在另一個視窗或裝置開啟'); return; }
  if (msg.type === 'avatars') { avatars = msg.map || {}; if (state) render(); return; }
  if (msg.type === 'kicked') { store.clear(); state = null; show('home'); toast('你已被房主移出房間'); return; }
  if (msg.type === 'resumeFailed' || msg.type === 'left') { store.clear(); state = null; show('home'); if (msg.type === 'resumeFailed') toast(msg.gone ? '這個房間已經結束了' : '這個座位已經換到別的裝置，或已經空出來了'); return; }
  if (msg.type === 'error') { toast(msg.text); return; }
  if (msg.type === 'state') {
    const before = state, prev = state && state.game;
    state = msg;
    playSounds(before);
    const g = state.game;
    const pendingChanged = JSON.stringify(g && g.pending) !== JSON.stringify(prev && prev.pending);
    if (!g || !prev || g.phase !== prev.phase || g.turnId !== prev.turnId || g.round !== prev.round || (pendingChanged && sel.mode !== 'gadget')) {
      sel = freshSel();
      if (!g || !['won', 'lost'].includes(g.phase)) endDismissed = false;
    }
    queueGadgetPops(g);
    deadline = g && g.timeLeft != null ? Date.now() + g.timeLeft : null;
    if (g && g.orig && g.phase === 'won') progress.add(g.settings.mission);
    // 把名字和憑證記在一起，同一台電腦開兩個分頁也不會對錯人
    const meNow = state.players.find(p => p.id === state.you), last = store.last(), cur = store.get();
    if (meNow && last && cur && last.token === cur.token && last.name !== meNow.name) localStorage.setItem('mv-last', JSON.stringify({ ...last, name: meNow.name }));
    render();
  }
}

// ---------- 手機版面 ----------
const mqMobile = matchMedia('(max-width: 860px), (max-height: 500px) and (orientation: landscape)');
const mqLand = matchMedia('(max-height: 500px) and (orientation: landscape)');
const SIDE_W = 300; // 手機橫放時右側操作區寬度，要和 style.css 一致
// 手牌永遠是一整排，由左到右直接看完，不換行：張數越多牌越窄，字跟著縮
function rowStyle(n, isMe, standCount) {
  const phone = mqMobile.matches;
  let avail = phone ? innerWidth - 22 : innerWidth - 300 - 92;
  if (mqLand.matches) avail = isMe ? (standCount > 1 ? avail / 2 - 8 : avail) : avail - SIDE_W - 10;
  const slot = avail / n;
  const gap = slot < 24 ? 1 : phone || slot < 36 ? 2 : 6;
  const w = Math.min(phone ? 44 : isMe ? 54 : 46, slot - gap);
  const cap = phone ? (isMe ? 24 : 20) : isMe ? 30 : 25;
  const fs = Math.min(cap, Math.max(14, w * 0.62));
  // 兩位數太寬時壓成窄體
  const sx = Math.min(1, (w - 3) / (fs * 1.2));
  return { tight: w < 22, css: `--n:${n};--gap:${gap}px;--fs:${fs.toFixed(1)}px;--sx:${sx.toFixed(3)}` };
}
let lastW = innerWidth;
addEventListener('resize', () => { if (innerWidth !== lastW) { lastW = innerWidth; if (state && state.game) render(); } });
$('#btn-menu').onclick = e => { e.stopPropagation(); $('#game').classList.toggle('menu-open'); };
document.addEventListener('click', () => $('#game').classList.remove('menu-open'));
const openLog = () => { $('#game').classList.add('log-open'); $('#log').scrollTop = $('#log').scrollHeight; };
$('#btn-log').onclick = openLog;
$('#ticker').onclick = openLog;
$('#log-close').onclick = () => $('#game').classList.remove('log-open');
$('#game-settings').onclick = () => $('#game-settings').classList.toggle('open');

function show(id) {
  if (id === 'home') { const l = store.last(); $('#btn-back').classList.toggle('hidden', !l); if (l) $('#btn-back').textContent = `回到房間 ${l.code}`; }
  ['home', 'lobby', 'game'].forEach(s => $('#' + s).classList.toggle('hidden', s !== id));
}

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), Math.max(2800, text.length * 130));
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
$('#btn-create').onclick = () => { const name = getName(); if (name) sendMsg({ type: 'create', name, avatar: myAvatar() }); };
$('#btn-join').onclick = () => {
  const name = getName(); if (!name) return;
  const code = $('#code').value.trim().toUpperCase();
  if (code.length !== 4) return toast('請輸入 4 碼房號');
  const last = store.last();
  sendMsg({ type: 'join', name, code, avatar: myAvatar(), token: last && last.code === code && last.name === name ? last.token : undefined });
};
$('#btn-back').onclick = () => { const l = store.last(); if (!l) return; store.set(l); sendMsg({ type: 'resume', code: l.code, token: l.token }); };
$('#code').addEventListener('keydown', e => { if (e.key === 'Enter') $('#btn-join').click(); });

// ---------- 大頭貼 ----------
let avatars = {};
const AVATAR_OK = /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+=*$/;
// 選擇存成 mv-look：0～9 是動物，photo 是自己的照片（照片另外存在 mv-avatar）
const myPhoto = () => { const a = localStorage.getItem('mv-avatar'); return a && AVATAR_OK.test(a) ? a : null; };
function myLook() {
  const v = localStorage.getItem('mv-look');
  if (myPhoto() && (v === 'photo' || v === null)) return 'photo';
  if (/^\d$/.test(v || '')) return v;
  const r = String(Math.floor(Math.random() * LOOKS.length));
  localStorage.setItem('mv-look', r);
  return r;
}
const myAvatar = () => myLook() === 'photo' ? myPhoto() : 'animal:' + myLook();
const faceHTML = (src, mood, big) => AVATAR_OK.test(src) ? `<span class="avatar photo"><img src="${src}" alt=""></span>` : `<span class="avatar">${animal(Number(src.slice(7)), mood, big)}</span>`;
function avatarHTML(p, mood = 'ok') {
  const src = avatars[p.id];
  if (src && (AVATAR_OK.test(src) || /^animal:\d$/.test(src))) return faceHTML(src, mood);
  return faceHTML('animal:' + [...p.id].reduce((a, ch) => a + ch.charCodeAt(0), 0) % LOOKS.length, mood); // 沒有選過的人固定分到一隻
}
function renderMyAvatar() {
  const look = myLook(), photo = myPhoto();
  document.querySelectorAll('[data-looks]').forEach(box => {
    box.innerHTML = LOOKS.map((L, i) => `<button type="button" data-look="${i}" class="${look === String(i) ? 'on' : ''}" aria-pressed="${look === String(i)}" aria-label="${L.name}">${faceHTML('animal:' + i)}</button>`).join('')
      + (photo ? `<button type="button" data-look="photo" class="${look === 'photo' ? 'on' : ''}" aria-pressed="${look === 'photo'}" aria-label="我的照片">${faceHTML(photo)}</button>` : '');
  });
  document.querySelectorAll('[data-photo]').forEach(b => { b.textContent = photo ? '換一張照片' : '使用自己的照片'; });
  // 封面：自己站在金庫前面，另外四隻在旁邊
  const pals = LOOKS.map((_, i) => i).filter(i => String(i) !== look).sort((a, b) => (a * 7 + 4) % 10 - (b * 7 + 4) % 10).slice(0, 4);
  $('#party').innerHTML = pals.map(i => `<div class="pal">${animal(i, 'ok', true)}</div>`).join('') + `<div class="p-safe">${SAFE}</div><div class="p-me">${look === 'photo' ? `<img class="me-photo" src="${photo}" alt="">` : animal(Number(look), 'ok', true)}</div>`;
}
function chooseLook(v) {
  localStorage.setItem('mv-look', v);
  renderMyAvatar();
  if (state) sendMsg({ type: 'avatar', avatar: myAvatar() });
}
$('#avatar-file').onchange = async e => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try { openCropper(await loadImage(file)); } catch { toast('這張圖片打不開，換一張試試'); }
};
function loadImage(file) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  return img.decode().then(() => img).finally(() => URL.revokeObjectURL(url));
}

// 裁切視窗：拖曳移動、滑桿／滾輪／雙指縮放，圓圈裡的範圍就是大頭貼
const crop = { img: null, zoom: 1, cx: 0, cy: 0, base: 1, pts: new Map(), pinch: null };
const CROP_VIEW = 480;  // 畫布內部尺寸（畫面上顯示 240px）
const CROP_HOLE = 400;  // 圓圈直徑
function openCropper(img) {
  crop.img = img;
  crop.base = CROP_HOLE / Math.min(img.naturalWidth, img.naturalHeight);
  crop.zoom = 1;
  crop.cx = img.naturalWidth / 2;
  crop.cy = img.naturalHeight / 2;
  $('#ae-zoom').value = 1;
  $('#avatar-edit').classList.remove('hidden');
  drawCrop();
}
function clampCrop() {
  const s = crop.base * crop.zoom, half = CROP_HOLE / 2 / s;
  const { naturalWidth: w, naturalHeight: h } = crop.img;
  crop.cx = Math.min(Math.max(crop.cx, half), w - half);
  crop.cy = Math.min(Math.max(crop.cy, half), h - half);
}
function paintCrop(ctx, size, area) {
  const k = size / area, s = crop.base * crop.zoom * k;
  ctx.fillStyle = '#fdf9ee';
  ctx.fillRect(0, 0, size, size);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(crop.img, size / 2 - crop.cx * s, size / 2 - crop.cy * s, crop.img.naturalWidth * s, crop.img.naturalHeight * s);
}
function drawCrop() {
  clampCrop();
  const ctx = $('#ae-canvas').getContext('2d');
  paintCrop(ctx, CROP_VIEW, CROP_VIEW);
  ctx.save();
  ctx.fillStyle = 'rgba(253,249,238,.72)';
  ctx.beginPath();
  ctx.rect(0, 0, CROP_VIEW, CROP_VIEW);
  ctx.arc(CROP_VIEW / 2, CROP_VIEW / 2, CROP_HOLE / 2, 0, Math.PI * 2, true);
  ctx.fill('evenodd');
  ctx.strokeStyle = '#2b2422';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(CROP_VIEW / 2, CROP_VIEW / 2, CROP_HOLE / 2, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}
function setZoom(z) { crop.zoom = Math.min(5, Math.max(1, z)); $('#ae-zoom').value = crop.zoom; drawCrop(); }
const cv = $('#ae-canvas');
const cssScale = () => CROP_VIEW / cv.getBoundingClientRect().width;
cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); crop.pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); crop.pinch = null; });
cv.addEventListener('pointermove', e => {
  const p = crop.pts.get(e.pointerId);
  if (!p) return;
  if (crop.pts.size === 1) {
    const s = crop.base * crop.zoom / cssScale();
    crop.cx -= (e.clientX - p.x) / s;
    crop.cy -= (e.clientY - p.y) / s;
  }
  crop.pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (crop.pts.size === 2) {
    const [a, b] = [...crop.pts.values()];
    const d = Math.hypot(a.x - b.x, a.y - b.y);
    if (crop.pinch) setZoom(crop.zoom * d / crop.pinch);
    crop.pinch = d;
  }
  drawCrop();
});
['pointerup', 'pointercancel'].forEach(t => cv.addEventListener(t, e => { crop.pts.delete(e.pointerId); crop.pinch = null; }));
cv.addEventListener('wheel', e => { e.preventDefault(); setZoom(crop.zoom * (e.deltaY < 0 ? 1.08 : 1 / 1.08)); }, { passive: false });
$('#ae-zoom').oninput = e => setZoom(Number(e.target.value));
$('#ae-cancel').onclick = () => { $('#avatar-edit').classList.add('hidden'); crop.img = null; };
$('#ae-ok').onclick = () => {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  paintCrop(c.getContext('2d'), 128, CROP_HOLE);
  localStorage.setItem('mv-avatar', c.toDataURL('image/jpeg', 0.85));
  $('#avatar-edit').classList.add('hidden');
  $('#look').classList.add('hidden');
  crop.img = null;
  chooseLook('photo');
};
document.addEventListener('click', e => {
  const look = e.target.closest('[data-look]');
  if (look) { chooseLook(look.dataset.look); $('#look').classList.add('hidden'); }
  else if (e.target.closest('[data-photo]')) $('#avatar-file').click();
  else if (e.target.closest('[data-avatar-pick]')) $('#look').classList.remove('hidden');
});
$('#look-close').onclick = () => $('#look').classList.add('hidden');
$('#look').addEventListener('click', e => { if (e.target.id === 'look') $('#look').classList.add('hidden'); });
document.querySelectorAll('[data-ico]').forEach(el => { el.innerHTML = el.dataset.ico === 'alarm' ? ALARM_ICO : SENSOR_ICO; });
renderMyAvatar();

// ---------- 進度代碼視窗 ----------
function renderProgressPop() {
  const ids = [...progress.cleared()].sort((a, b) => a - b);
  $('#pg-now').textContent = (ids.length ? `已通過 ${ids.length} 個任務（${ids.join('、')}）` : '還沒有通過任務') + (progress.allUnlocked() ? '，已全部解鎖' : '');
  $('#pg-code').textContent = progressCode();
}
function progressMsg(text, ok) { $('#pg-msg').textContent = text; $('#pg-msg').className = 'pg-msg ' + (ok ? 'ok' : 'bad'); }
document.querySelectorAll('[data-progress]').forEach(b => b.onclick = () => { $('#pg-input').value = ''; progressMsg('', true); renderProgressPop(); $('#progress-pop').classList.remove('hidden'); });
$('#pg-close').onclick = () => $('#progress-pop').classList.add('hidden');
$('#progress-pop').onclick = e => { if (e.target.id === 'progress-pop') $('#progress-pop').classList.add('hidden'); };
$('#pg-copy').onclick = () => {
  const code = progressCode();
  const manual = () => { getSelection().selectAllChildren($('#pg-code')); progressMsg('沒辦法自動複製，請長按上面的代碼複製', false); };
  if (!navigator.clipboard) return manual();
  navigator.clipboard.writeText(code).then(() => progressMsg('已複製，貼到另一台裝置就可以了', true), manual);
};
$('#pg-apply').onclick = () => {
  const r = readProgressCode($('#pg-input').value);
  if (!r) return progressMsg('代碼不正確，請檢查有沒有漏字或打錯', false);
  const before = progress.cleared().size;
  r.ids.forEach(id => progress.add(id));
  if (r.all) localStorage.setItem('mv-unlock-all', '1');
  const added = progress.cleared().size - before;
  $('#pg-input').value = '';
  renderProgressPop();
  if (state && !state.game) render();
  progressMsg(added ? `已套用，新增 ${added} 個過關紀錄` : '已套用，這台裝置本來就有這些進度', true);
};
$('#pg-input').addEventListener('keydown', e => { if (e.key === 'Enter') $('#pg-apply').click(); });

// ---------- 聲音 ----------
// 0～100。存檔 game-vols 和《笨蛋魔法師》共用，在桌遊櫃裡調一次，兩款都一樣
const vols = { bgm: 60, sfx: 100 };
try {
  const old = localStorage.getItem('mv-bgm'), v = JSON.parse(localStorage.getItem('game-vols')) || (old === null ? {} : { bgm: Number(old) });
  for (const k in vols) if (v[k] >= 0 && v[k] <= 100) vols[k] = v[k];
} catch { /* 用預設值 */ }
function setVols() { BGM.volume(vols.bgm / 100); SFX.volume(vols.sfx / 100); }
const showVol = k => { $('#vol-' + k).value = vols[k]; $('#out-' + k).textContent = vols[k] ? vols[k] + '%' : '關'; };
setVols();
for (const k in vols) {
  showVol(k);
  $('#vol-' + k).oninput = e => { vols[k] = Number(e.target.value); localStorage.setItem('game-vols', JSON.stringify(vols)); setVols(); showVol(k); BGM.unlock(); };
}
$('#vol-sfx').onchange = () => SFX.play('turn');
['pointerup', 'keydown'].forEach(t => addEventListener(t, () => { SFX.unlock(); BGM.unlock(); }));
function playSounds(prevState) {
  const list = SFX.plan(prevState && prevState.game, state.game, state.you, !!prevState && !prevState.game);
  if (list.length) BGM.duck(['win', 'lose'].includes(list[list.length - 1][0]) ? 4 : 1.6);
  list.forEach(x => SFX.play(...x));
}
document.querySelectorAll('[data-sound]').forEach(b => b.onclick = () => $('#sound').classList.remove('hidden'));
$('#sound-ok').onclick = () => $('#sound').classList.add('hidden');
$('#sound').onclick = e => { if (e.target.id === 'sound') $('#sound').classList.add('hidden'); };

// ---------- 道具結果視窗 ----------
let gadgetSeen = null; // { round, n }：這一局已經看過幾則
let gadgetQueue = [];
function queueGadgetPops(g) {
  if (!g) { gadgetSeen = null; gadgetQueue = []; $('#gadget-pop').classList.add('hidden'); return; }
  const ev = g.gadgetEvents || [];
  // 剛打開或重新整理網頁：之前用過的不再跳出來
  if (!gadgetSeen) { gadgetSeen = { round: g.round, n: ev.length }; return; }
  if (gadgetSeen.round !== g.round) { gadgetSeen = { round: g.round, n: 0 }; gadgetQueue = []; $('#gadget-pop').classList.add('hidden'); }
  gadgetQueue.push(...ev.slice(gadgetSeen.n));
  gadgetSeen.n = ev.length;
  if ($('#gadget-pop').classList.contains('hidden')) nextGadgetPop();
}
function nextGadgetPop() {
  const ev = gadgetQueue.shift();
  $('#gadget-pop').classList.toggle('hidden', !ev);
  if (!ev) return;
  const info = GADGET_INFO[ev.key];
  const p = state.players.find(p => p.id === ev.playerId);
  $('#gp-icon').innerHTML = GADGET_ART[ev.key];
  $('#gp-title').textContent = info.name;
  $('#gp-who').innerHTML = p ? `${avatarHTML(p)}<span>${ev.playerId === state.you ? '你' : esc(p.name)} 使用了道具</span>` : '';
  $('#gp-text').textContent = ev.text.replace(/^\S+ /, '');
}
$('#gp-ok').onclick = nextGadgetPop;
$('#gadget-pop').onclick = e => { if (e.target.id === 'gadget-pop') nextGadgetPop(); };

// ---------- 等待室 ----------
$('#btn-copy').onclick = () => {
  const url = `${location.origin}${location.pathname}?room=${state.code}`;
  navigator.clipboard.writeText(url).then(() => toast('已複製邀請連結'), () => toast(url));
};
$('#btn-start').onclick = () => sendMsg({ type: 'start' });
$('#btn-leave').onclick = () => { sendMsg({ type: 'leave' }); store.clear(); show('home'); };
document.querySelectorAll('.mode-btn').forEach(b => b.onclick = () => sendMsg({ type: 'settings', mode: b.dataset.mode }));
document.querySelectorAll('.preset').forEach(b => b.onclick = () => sendMsg({ type: 'settings', preset: b.dataset.preset }));
$('#set-alertOverride').onchange = () => sendMsg({ type: 'settings', alertOverride: $('#set-alertOverride').value });
$('#btn-unlock-all').onclick = () => ask('全部解鎖？', '如果你們已經玩過，可以直接開放所有任務（只影響這台電腦）。', '全部解鎖', () => { localStorage.setItem('mv-unlock-all', '1'); render(); });
const SET_IDS = ['alarms', 'alarmPool', 'sensors', 'sensorPool', 'alert', 'clues', 'gadgets', 'detector'];
SET_IDS.forEach(k => $('#set-' + k).onchange = () => sendMsg({
  type: 'settings',
  settings: {
    alarms: $('#set-alarms').value, alarmPool: $('#set-alarmPool').value,
    sensors: $('#set-sensors').value, sensorPool: $('#set-sensorPool').value,
    maxAlert: $('#set-alert').value, clues: $('#set-clues').value,
    gadgets: $('#set-gadgets').checked, detector: $('#set-detector').checked,
  },
}));
function poolOptions(sel, base, val) {
  sel.innerHTML = [0, 1, 2].map(d => base + d).filter(v => v <= 11 && (base > 0 || v === 0))
    .map(v => `<option value="${v}">${v === base ? `${v}（確定位置）` : `${v} 選 ${base}`}</option>`).join('');
  sel.value = val;
}

function renderLobby() {
  show('lobby');
  $('#room-code').textContent = state.code;
  const isHost = state.hostId === state.you;
  const s = state.settings;
  const mission = s.mode === 'mission';
  $('#player-list').innerHTML = state.players.map(p => `
    <li><span class="pl-name">${p.id === state.you ? `<button type="button" class="avatar-edit" data-avatar-pick title="更換大頭貼">${avatarHTML(p)}</button>` : avatarHTML(p)}${esc(p.name)}${p.id === state.you ? '（你）' : ''}</span>
    <span>${p.id === state.hostId ? '<span class="tag">房主</span>' : ''} ${p.connected ? '' : '<span class="off">離線</span>'}${isHost && p.id !== state.you ? ` <button class="kick" data-kick="${p.id}" title="把 ${esc(p.name)} 移出房間">移出</button>` : ''}</span></li>
  `).join('') + Array.from({ length: 5 - state.players.length }, () => '<li class="muted">— 空位 —</li>').join('');
  document.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => {
    const id = b.dataset.kick;
    ask('移出玩家？', `確定要把 <b>${esc(nameOf(id))}</b> 移出房間嗎？對方之後還是可以用房號重新加入。`, '移出', () => sendMsg({ type: 'kick', playerId: id }));
  });

  document.querySelectorAll('.mode-btn').forEach(b => { b.classList.toggle('on', b.dataset.mode === s.mode); b.disabled = !isHost; });
  $('#simple-panel').classList.toggle('hidden', mission);
  $('#mission-panel').classList.toggle('hidden', !mission);

  // 簡易模式
  document.querySelectorAll('.preset').forEach(b => { b.classList.toggle('on', s.preset === b.dataset.preset); b.disabled = !isHost; });
  $('#set-alarms').value = s.alarms;
  poolOptions($('#set-alarmPool'), s.alarms, s.alarmPool);
  $('#set-sensors').value = s.sensors;
  poolOptions($('#set-sensorPool'), s.sensors, s.sensorPool);
  $('#set-alert').value = s.maxAlert;
  $('#set-clues').value = s.clues;
  $('#set-gadgets').checked = s.gadgets;
  $('#set-detector').checked = s.detector;
  SET_IDS.forEach(k => { $('#set-' + k).disabled = !isHost; });
  $('#custom').classList.toggle('is-custom', s.preset === 'custom');

  // 原作模式
  let locked = false;
  if (mission) {
    const cleared = progress.cleared();
    let html = '', lastTier = null;
    state.missions.forEach(m => {
      if (m.tier !== lastTier) { html += `<div class="tier">${TIER_NAME[m.tier]}</div>`; lastTier = m.tier; }
      const open = progress.unlocked(m.id);
      html += `<button class="mission ${s.mission === m.id ? 'on' : ''} ${open ? '' : 'locked'}" data-m="${m.id}" ${isHost && open ? '' : 'disabled'}>
        <span class="m-no">${m.id}</span><span class="m-name">${esc(m.name)}</span><span class="m-st">${cleared.has(m.id) ? '✓' : open ? '' : '🔒'}</span></button>`;
    });
    $('#mission-list').innerHTML = html;
    document.querySelectorAll('.mission[data-m]').forEach(b => b.onclick = () => sendMsg({ type: 'settings', mission: Number(b.dataset.m) }));
    const e = state.effective;
    locked = isHost && !progress.unlocked(e.mission);
    $('#mission-detail').innerHTML = `
      <div class="md-head"><span class="md-no">任務 ${e.mission}</span><b>${esc(e.missionName)}</b><span class="md-tier">${TIER_NAME[e.tier]}</span></div>
      <p>${esc(e.missionBrief)}</p>
      <div class="md-chips">${settingsChips(e)}</div>
      ${locked ? '<p class="red">這個任務還沒解鎖：請先通過前一個任務。</p>' : ''}`;
    const n = state.players.length;
    const auto = Math.max(1, e.maxAlert - 1);
    const sel = $('#set-alertOverride');
    sel.innerHTML = `<option value="0">自動（依人數）</option>` + Array.from({ length: 8 }, (_, i) => i + 1).map(v => `<option value="${v}">${v} 次</option>`).join('');
    sel.value = s.alertOverride || 0;
    sel.disabled = !isHost;
    sel.title = `目前 ${n} 人，可失誤 ${auto} 次`;
    $('#btn-unlock-all').classList.toggle('hidden', !isHost || progress.allUnlocked());
  }

  $('#btn-start').classList.toggle('hidden', !isHost);
  $('#btn-start').disabled = state.players.length < 2 || locked;
  $('#btn-start').textContent = state.players.length < 2 ? '至少需要 2 人' : locked ? '任務尚未解鎖' : mission ? `開始任務 ${state.effective.mission}` : '開始行動';
  $('#wait-host').classList.toggle('hidden', isHost);
}

// ---------- 遊戲 ----------
$('#btn-again').onclick = () => sendMsg({ type: 'start' });
$('#btn-next').onclick = () => sendMsg({ type: 'start', mission: state.game.settings.mission + 1 });
$('#btn-lobby').onclick = () => sendMsg({ type: 'backToLobby' });
$('#btn-view').onclick = () => { endDismissed = true; $('#end-overlay').classList.add('hidden'); };

function render() {
  if (!state) return show('home');
  if (!state.game) return renderLobby();
  renderGame();
}

const nameOf = id => { const p = state.players.find(p => p.id === id); return p ? p.name : '?'; };
const guessName = g => g === 'S' ? '感應器' : String(g);
const posLabel = p => { const k = Math.floor(p); return Math.abs(p - k - 0.5) < 0.01 ? `${k}½` : `${k}⁺`; };

// 從公開資訊算出每個數字還剩幾個（被剪掉的牌是公開的，所以大家都算得出來）
function computeRemaining(g) {
  const cut = {};
  let sensorsCut = 0;
  g.stands.forEach(s => s.tiles.forEach(t => {
    if (!t.cut) return;
    if (t.kind === 'core') cut[t.value] = (cut[t.value] || 0) + 1;
    if (t.kind === 'sensor') sensorsCut++;
  }));
  const rem = {};
  for (let v = 1; v <= 12; v++) rem[v] = 4 - (cut[v] || 0);
  return { rem, sensorsLeft: g.marks.sensorCount - sensorsCut };
}

function gadgetUsable(g, gd, myTurn) {
  if (!gd.unlocked || gd.used || g.phase !== 'play' || g.pending) return false;
  return g.orig ? true : myTurn;
}

function renderGame() {
  show('game');
  const g = state.game;
  const me = state.you;
  const myStand = g.stands.find(s => s.id === me);
  const myTurn = g.phase === 'play' && g.turnId === me && !g.pending;
  $('#g-code').textContent = state.code;

  $('#alert-meter').innerHTML = Array.from({ length: g.maxAlert }, (_, i) => `<i class="${i < g.alert ? 'on' : ''}" ${i === g.maxAlert - 1 ? 'title="亮到這格就失敗"' : ''}></i>`).join('');
  $('#shield').classList.toggle('hidden', !g.shield);
  document.querySelectorAll('.host-only').forEach(b => b.classList.toggle('hidden', state.hostId !== me));
  renderSettings(g);
  renderBoard(g);
  renderGadgets(g, myTurn);

  const la = g.lastAction;
  const laKey = la ? JSON.stringify(la) + g.log.length : null;
  const flash = laKey && laKey !== lastActionKey ? la : null;
  lastActionKey = laKey;

  const order = state.players.map(p => p.id);
  const myIdx = order.indexOf(me);
  const others = order.slice(myIdx + 1).concat(order.slice(0, myIdx));
  // 重畫時讓光框接著跑，不要每次從頭開始
  document.documentElement.style.setProperty('--spin-at', `-${Date.now() % 2400}ms`);
  $('#others').innerHTML = others.map(id => standHTML(id, false, myTurn, g)).join('');
  $('#me').innerHTML = standHTML(me, true, myTurn, g);

  if (flash) {
    const cls = flash.kind === 'success' ? 'flash-ok' : 'flash-bad';
    (flash.tileIds || []).forEach(id => { const el = document.querySelector(`.tile[data-id="${id}"]`); if (el) el.classList.add(cls); });
  }
  document.querySelectorAll('.tile.pickable').forEach(el => {
    el.onclick = () => onTileClick(el.dataset.owner, Number(el.dataset.id));
  });

  renderBanner();
  renderActions(myStand, myTurn, g);
  maybeAutoTour();

  const logEl = $('#log');
  logEl.innerHTML = g.log.map(t => `<p>${esc(t)}</p>`).join('');
  logEl.scrollTop = logEl.scrollHeight;
  $('#ticker').textContent = g.log[g.log.length - 1] || '';
  // 操作區變高時，選到的隊友牌不要被擠出畫面
  if (mqMobile.matches) { const s = document.querySelector('#others .tile.selected'); if (s) s.closest('.stand').scrollIntoView({ block: 'nearest' }); }

  const ended = g.phase === 'won' || g.phase === 'lost';
  $('#end-overlay').classList.toggle('hidden', !ended || endDismissed);
  if (ended) {
    const isHost = state.hostId === me;
    const hasNext = g.orig && g.phase === 'won' && state.missions.some(m => m.id === g.settings.mission + 1);
    $('#end-cast').innerHTML = state.players.map(p => avatarHTML(p, g.phase === 'won' ? 'win' : 'ko')).join('');
    $('#end-title').textContent = g.phase === 'won' ? (g.orig ? '任務成功' : '金庫已開啟') : '行動失敗';
    $('#end-title').className = 'end-title ' + (g.phase === 'won' ? 'win' : 'lose');
    $('#end-sub').textContent = g.log.filter(l => /🎉|🚨|🚔/.test(l)).pop() || g.log[g.log.length - 1] || '';
    $('#btn-next').classList.toggle('hidden', !isHost || !hasNext);
    $('#btn-again').classList.toggle('hidden', !isHost);
    $('#btn-again').textContent = g.orig ? (g.phase === 'won' ? '再玩一次這個任務' : '重新挑戰（換下一位隊長）') : '再來一局';
    $('#btn-again').classList.toggle('gold', !hasNext);
    $('#btn-lobby').classList.toggle('hidden', !isHost);
    $('#end-wait').classList.toggle('hidden', isHost);
  }
  if (ended && endDismissed) {
    $('#actions').innerHTML = `<div class="act-row"><button class="btn" id="btn-reopen">回到結算畫面</button></div>`;
    $('#btn-reopen').onclick = () => { endDismissed = false; render(); };
  }
}

function renderBanner() {
  if (!state || !state.game) return;
  const g = state.game;
  const me = state.you;
  const banner = $('#banner');
  const need = g.clues - (g.setupCount[me] || 0);
  let text = '', mine = false;
  if (g.phase === 'setup') {
    text = need > 0 ? `佈置線索：點選你的鎖芯公開給隊友（還要 ${need} 張）` : '等待其他人佈置線索…';
    const off = state.players.filter(p => !p.connected && (g.setupCount[p.id] || 0) < g.clues).map(p => esc(p.name));
    if (need <= 0 && off.length) text = `${off.join('、')} 斷線了，用同樣的名字和房號 ${state.code} 就能回來`;
    mine = need > 0;
  } else if (g.phase === 'play') {
    if (g.pending) {
      mine = g.pending.targetId === me;
      text = mine ? `${nameOf(g.pending.actorId)} 對你使用了雙指探鎖，請做選擇` : `等待 ${nameOf(g.pending.targetId)} 做選擇…`;
    } else {
      mine = g.turnId === me;
      const p = state.players.find(p => p.id === g.turnId);
      text = mine ? '輪到你行動了' : p && !p.connected ? `${esc(p.name)} 斷線了，用同樣的名字和房號 ${state.code} 就能回來` : `等待 ${esc(nameOf(g.turnId))} 行動中…`;
    }
    if (deadline) {
      const sec = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      text += ` <span class="timer ${sec <= 10 ? 'low' : ''}">⏱ ${sec} 秒</span>`;
    }
  } else text = g.phase === 'won' ? '任務成功' : '任務失敗';
  banner.innerHTML = text;
  banner.classList.toggle('mine', mine);
}
let tickSec = 0;
setInterval(() => {
  if (!deadline) return;
  renderBanner();
  const sec = Math.ceil((deadline - Date.now()) / 1000);
  if (sec !== tickSec && sec > 0 && sec <= 10) SFX.play('tick');
  tickSec = sec;
}, 500);

function visibleSpecial(g) {
  const found = [];
  g.stands.forEach(s => s.tiles.forEach(t => { if (t.kind === 'alarm' || t.kind === 'sensor') found.push(t); }));
  return found;
}

function renderBoard(g) {
  const seen = visibleSpecial(g);
  const hidden = g.remaining == null;
  const markHTML = (m, kind) => {
    // 這種特殊線已經全部破解：剩下的候選位置都是假的，一起變灰
    const allCut = seen.filter(t => t.kind === kind && t.cut).length >= g.marks[kind + 'Count'];
    const isFound = allCut || seen.some(t => t.kind === kind && Math.abs(t.pos - m.pos) < 0.01 && t.cut);
    const icon = kind === 'alarm' ? ALARM_ICO : SENSOR_ICO;
    const tip = allCut ? (kind === 'alarm' ? '警報線已全部拆除' : '感應器已全部破解') : kind === 'alarm'
      ? (m.certain ? `警報線在 ${Math.floor(m.pos)} 和 ${Math.floor(m.pos) + 1} 之間` : `可能有警報線在 ${Math.floor(m.pos)} 和 ${Math.floor(m.pos) + 1} 之間（不確定）`)
      : (m.certain ? `感應器緊接在 ${Math.floor(m.pos)} 後面` : `可能有感應器緊接在 ${Math.floor(m.pos)} 後面（不確定）`);
    return `<div class="mark ${kind} ${m.certain ? '' : 'maybe'} ${isFound ? 'found' : ''}" title="${tip}">${icon}${m.certain ? '' : '?'}</div>`;
  };
  let html = '';
  for (let v = 1; v <= 12; v++) {
    const c = hidden ? null : g.remaining[v];
    html += `<div class="cell ${c === 0 ? 'done' : ''}" title="${hidden ? '數字盤故障中' : `數字 ${v} 還剩 ${c} 個沒破解`}"><b>${v}</b><small>${hidden ? '?' : c === 0 ? '✓' : '×' + c}</small></div>`;
    g.marks.sensors.filter(m => Math.floor(m.pos) === v).forEach(m => { html += markHTML(m, 'sensor'); });
    g.marks.alarms.filter(m => Math.floor(m.pos) === v).forEach(m => { html += markHTML(m, 'alarm'); });
  }
  let legend = '';
  if (g.marks.alarms.length) legend += `<span>${ALARM_ICO} 警報線 ${g.marks.alarmCount} 條${g.marks.alarms.some(m => !m.certain) ? `（${g.marks.alarms.length} 個可能位置）` : ''}</span>`;
  if (g.marks.sensors.length) legend += `<span>${SENSOR_ICO} 感應器 ${g.marks.sensorCount} 個${g.marks.sensors.some(m => !m.certain) ? `（${g.marks.sensors.length} 個可能位置）` : ''}${hidden ? '' : `，剩 ${g.sensorsLeft}`}</span>`;
  if (hidden) legend += `<span class="red">數字盤故障：剩餘數量不顯示</span>`;
  $('#board').innerHTML = `<div class="board-row">${html}</div>${legend ? `<div class="board-legend">${legend}</div>` : ''}`;
}

function renderGadgets(g, myTurn) {
  const box = $('#gadgets');
  if (!g.gadgets.length) { box.innerHTML = ''; return; }
  const cutCount = v => g.stands.reduce((a, s) => a + s.tiles.filter(t => t.cut && t.kind === 'core' && t.value === v).length, 0);
  box.innerHTML = `<span class="gadgets-title">道具${g.orig ? '<small>隨時可用</small>' : ''}</span>` + g.gadgets.map(gd => {
    const info = GADGET_INFO[gd.key];
    const usable = gadgetUsable(g, gd, myTurn);
    const short = gd.used ? '已使用' : gd.unlocked ? '可使用' : `${Math.min(gd.need, cutCount(gd.num))}/${gd.need}`;
    const status = gd.used ? '已使用' : gd.unlocked ? (usable ? '點擊使用' : '可使用') : `破解 ${Math.min(gd.need, cutCount(gd.num))}/${gd.need} 個 ${gd.num}`;
    return `<button class="gadget ${gd.used ? 'used' : gd.unlocked ? 'ready' : 'locked'} ${sel.mode === 'gadget' && sel.gadgetId === gd.id ? 'sel' : ''}" data-g="${gd.id}" data-usable="${usable ? 1 : ''}" title="${info.desc}">
      <span class="g-num">${gd.num}</span><span class="g-icon">${GADGET_ART[gd.key]}</span><span class="g-name">${info.name}</span><span class="g-st"><span class="full">${status}</span><span class="short">${short}</span></span>
    </button>`;
  }).join('');
  box.querySelectorAll('.gadget').forEach(b => b.onclick = () => {
    const id = Number(b.dataset.g);
    // 還不能用的道具：點一下看說明（手機沒有滑鼠提示）
    if (!b.dataset.usable) { const i = GADGET_INFO[g.gadgets.find(x => x.id === id).key]; toast(`${i.icon} ${i.name}：${i.desc}`); return; }
    sel = sel.mode === 'gadget' && sel.gadgetId === id ? freshSel() : { ...freshSel('gadget'), gadgetId: id };
    render();
  });
}

function standHTML(id, isMe, myTurn, g) {
  const stand = g.stands.find(s => s.id === id);
  const p = state.players.find(p => p.id === id);
  const left = stand.tiles.filter(t => !t.cut).length;
  const isTurn = g.phase === 'play' && g.turnId === id;
  const setupPick = g.phase === 'setup' && isMe && (g.setupCount[state.you] || 0) < g.clues;
  const gd = sel.mode === 'gadget' ? g.gadgets.find(x => x.id === sel.gadgetId) : null;
  const need = gd ? GADGET_INFO[gd.key].need : null;
  const pd = g.pending;
  const choosing = pd && pd.targetId === state.you && isMe;
  const iHave = new Set(g.stands.find(s => s.id === state.you).tiles.filter(t => !t.cut && t.kind !== 'alarm').map(t => t.kind === 'sensor' ? 'S' : t.value));
  const tileHTML = t => {
    const classes = ['tile'];
    classes.push(t.kind === null ? 'hidden-face' : t.kind);
    if (t.cut) classes.push('cut');
    if (t.clue) classes.push('clue');
    if (t.first) classes.push('first');
    // 已知數字、我手上也有：可以安全聯手破解，用跑動的光框標出來
    if (!isMe && myTurn && !gd && sel.mode === 'dual' && !t.cut && (t.kind === 'sensor' ? iHave.has('S') : t.kind === 'core' && iHave.has(t.value))) classes.push('can-cut');
    let pickable = false;
    if (setupPick && t.kind === 'core' && !t.cut && !t.clue) pickable = true;
    if (choosing && pd.tileIds.includes(t.id)) pickable = true;
    if (gd) {
      if (!isMe && !t.cut && (need === 'enemyTile' || need === 'enemyGuess' || need === 'enemyTileGuess')) pickable = true;
      if (isMe && need === 'ownTile' && !t.cut && t.kind === 'core' && !t.clue) pickable = true;
    } else if (myTurn && !t.cut) {
      if (!isMe && (sel.mode === 'dual' || sel.mode === 'detector')) pickable = true;
      // 自選要一起公開的是自己哪一張（有多張相同時）
      if (isMe && sel.guess != null && (sel.guess === 'S' ? t.kind === 'sensor' : t.kind === 'core' && t.value === sel.guess)) pickable = true;
    }
    if (pickable) classes.push('pickable');
    if (sel.tileIds.includes(t.id) || sel.ownTileId === t.id || (need === 'enemyGuess' && sel.targetId === id && !isMe)) classes.push('selected');
    if (pd && pd.tileIds.includes(t.id)) classes.push('pending');
    const label = t.kind === 'core' ? (t.value > 9 ? `<span class="two">${t.value}</span>` : t.value) : t.kind === 'alarm' ? ALARM_ICO : t.kind === 'sensor' ? SENSOR_ICO : '';
    const clueMark = t.first && t.cut ? '<span class="clue-mark">首張</span>' : t.clue && !t.cut ? `<span class="clue-mark">${t.first ? '首張' : isMe ? '已公開' : '線索'}</span>` : '';
    const parity = !t.cut && (t.kind === null || isMe) && (t.parity || t.cmp) ? `<span class="parity">${t.parity ? (t.parity === 'odd' ? '奇' : t.parity === 'even' ? '偶' : '特') : ''}${t.cmp ? `${t.cmp.rel === '>' ? '＞' : '＜'}${t.cmp.n}` : ''}</span>` : '';
    const title = t.first ? `開局公開的第一張牌${t.cut ? '（已破解）' : ''}` : t.kind === 'alarm' ? `警報線（${posLabel(t.pos)}）` : t.kind === 'sensor' ? `感應器（${posLabel(t.pos)}）` : '';
    return `<div class="${classes.join(' ')}" data-id="${t.id}" data-owner="${id}" title="${title}">${label}${clueMark}${parity}</div>`;
  };
  const count = stand.standCount || 1;
  const tileRows = ts => {
    const row = rowStyle(ts.length, isMe, count);
    return `<div class="tiles ${row.tight ? 'tight' : ''}" style="${row.css}">${ts.map(tileHTML).join('')}</div>`;
  };
  let rows = '';
  for (let k = 0; k < count; k++) {
    const ts = stand.tiles.filter(t => (t.stand || 0) === k);
    rows += `${count > 1 ? `<div class="rack"><div class="stand-label">牌架 ${'AB'[k]}</div>` : ''}${tileRows(ts)}`;
    if (count > 1) rows += '</div>';
  }
  let badge = '';
  if (g.captainId === id) badge += '<span class="badge captain">隊長</span>';
  if (g.phase === 'setup') badge += (g.setupCount[id] || 0) >= g.clues ? '<span class="badge">已佈置</span>' : '<span class="badge off">佈置中</span>';
  if (isTurn) badge += '<span class="badge">行動中</span>';
  if (!p.connected) badge += ' <span class="badge off">離線</span>';
  const det = g.detector[id] || 0;
  const detBadge = det > 0 ? `<span class="det" title="雙指探鎖剩餘次數">🖐️×${det}</span>` : '';
  return `<div class="stand ${isTurn ? 'turn' : ''}">
    <div class="stand-head">${avatarHTML(p)}<span class="nm">${esc(p.name)}${isMe ? '（你）' : ''}</span>${badge}${detBadge}<span class="cnt">剩餘 ${left}</span></div>
    <div class="racks">${rows}</div>
  </div>`;
}

function onTileClick(ownerId, tileId) {
  const g = state.game;
  SFX.play('pick');
  if (g.phase === 'setup' || (g.pending && g.pending.targetId === state.you)) {
    sel.tileIds = sel.tileIds[0] === tileId ? [] : [tileId];
    return render();
  }
  if (ownerId === state.you && sel.mode !== 'gadget') {
    sel.ownTileId = sel.ownTileId === tileId ? null : tileId;
    return render();
  }
  const gd = sel.mode === 'gadget' ? g.gadgets.find(x => x.id === sel.gadgetId) : null;
  const need = gd ? GADGET_INFO[gd.key].need : null;
  if (need === 'enemyGuess') { sel.targetId = sel.targetId === ownerId ? null : ownerId; return render(); }
  if (sel.mode === 'detector') {
    const standOf = id => g.stands.find(s => s.id === ownerId).tiles.find(t => t.id === id).stand;
    const sameStand = !g.orig || !sel.tileIds.length || standOf(sel.tileIds[0]) === standOf(tileId);
    if (sel.targetId !== ownerId || !sameStand) { sel.targetId = ownerId; sel.tileIds = [tileId]; if (!sameStand) toast('原作模式：兩張牌要在同一個牌架上'); }
    else if (sel.tileIds.includes(tileId)) sel.tileIds = sel.tileIds.filter(x => x !== tileId);
    else sel.tileIds = [...sel.tileIds, tileId].slice(-2);
    if (!sel.tileIds.length) sel.targetId = null;
    return render();
  }
  if (sel.tileIds[0] === tileId) { sel.tileIds = []; sel.targetId = null; }
  else { sel.tileIds = [tileId]; sel.targetId = ownerId; }
  render();
}

// 根據排列順序推算一張蓋牌可能的範圍（只看同一個牌架）
function tileRange(stand, tileId) {
  const me = stand.tiles.find(t => t.id === tileId);
  const tiles = stand.tiles.filter(t => (t.stand || 0) === (me.stand || 0));
  const idx = tiles.findIndex(t => t.id === tileId);
  let lo = 1, hi = 12;
  for (let i = idx - 1; i >= 0; i--) {
    const t = tiles[i];
    if (t.kind === 'core') { lo = t.value; break; }
    if (t.kind) { lo = Math.ceil(t.pos); break; }
  }
  for (let i = idx + 1; i < tiles.length; i++) {
    const t = tiles[i];
    if (t.kind === 'core') { hi = t.value; break; }
    if (t.kind) { hi = Math.floor(t.pos); break; }
  }
  // 熱像儀：比 n 大 → 至少 n+1（特殊線可能就在 n 後面）；比 n 小 → 最多 n-1
  let loX = lo, hiX = hi;
  if (me.cmp && me.cmp.rel === '>' && me.cmp.n >= lo) { lo = me.cmp.n + 1; loX = me.cmp.n; }
  if (me.cmp && me.cmp.rel === '<' && me.cmp.n <= hi) { hi = me.cmp.n - 1; hiX = me.cmp.n; }
  return { lo, hi, loX, hiX };
}
function rangeHint(g, stand, tileId) {
  const r = tileRange(stand, tileId);
  const t = stand.tiles.find(t => t.id === tileId);
  let s = `🔍 這張牌應該在 <b>${r.lo}～${r.hi}</b> 之間`;
  if (r.hi - r.lo >= 5) s += '（範圍很大，風險較高）';
  s += '。';
  if (t.cmp) s += ` 熱像儀：比 <b>${t.cmp.n}</b> ${t.cmp.rel === '>' ? '大' : '小'}。`;
  if (t.parity) s += ` 已知它是<b>${t.parity === 'odd' ? '奇數' : t.parity === 'even' ? '偶數' : '特殊線'}</b>。`;
  const known = visibleSpecial(g);
  // 真的那幾個都已經看到了，其他候選位置就一定是假的
  const allKnown = kind => known.filter(x => x.kind === kind).length >= g.marks[kind + 'Count'];
  const unknown = (m, kind) => !allKnown(kind) && !known.some(x => x.kind === kind && Math.abs(x.pos - m.pos) < 0.01);
  const alarmsIn = g.marks.alarms.filter(m => m.pos > r.loX && m.pos < r.hiX && unknown(m, 'alarm'));
  if (alarmsIn.length) s += `<br><span class="red">⚠ 這段範圍內${alarmsIn.some(m => !m.certain) ? '可能' : ''}藏有警報線（${alarmsIn.map(m => posLabel(m.pos)).join('、')}）</span>`;
  const sensorsIn = g.marks.sensors.filter(m => m.pos > r.loX && m.pos < r.hiX && unknown(m, 'sensor'));
  if (sensorsIn.length) s += `<br><span class="sensor-c">◆ 這段範圍內${sensorsIn.some(m => !m.certain) ? '可能' : ''}有感應器（${sensorsIn.map(m => posLabel(m.pos)).join('、')}）</span>`;
  // 手機版：濃縮成一行
  const marks = (list, icon, cls) => list.length ? ` <span class="${cls}">${icon}${list.some(m => !m.certain) ? '?' : ''} ${list.map(m => posLabel(m.pos)).join('、')}</span>` : '';
  const parity = t.parity ? `・<b>${t.parity === 'odd' ? '奇數' : t.parity === 'even' ? '偶數' : '特殊線'}</b>` : '';
  const short = `🔍 應為 <b>${r.lo > r.hi ? '特殊線' : `${r.lo}～${r.hi}`}</b>${parity}${alarmsIn.length || sensorsIn.length ? '，可能碰到' : ''}${marks(alarmsIn, '⚠', 'red')}${marks(sensorsIn, '◆', 'sensor-c')}`;
  return { html: `<span class="full">${s}</span><span class="short">${short}</span>`, range: r };
}

const WAIT_TIPS = [
  '鎖芯一定<b>由小到大</b>排列，看隊友公開的線索，就能推測旁邊的牌大概是多少。',
  '每次有人<b>猜錯</b>，那張牌的真實數字都會公開，這是新的線索！',
  '看數字盤：某個數字顯示 <b>✓</b> 就是全部破解了，不用再考慮它。',
  '數字盤上的 <b class="red">⚠</b> 標示警報線的位置，例如 4½ 代表它夾在 4 和 5 之間。',
  '你自己的手牌也是線索：你沒有的數字，一定都在隊友那裡。',
  '如果某個數字剩下的全都在你手上，輪到你時可以<b>獨自破解</b>，不用冒險猜。',
  '<b>雙指探鎖</b>就算碰到警報線也不會爆炸，適合用在附近可能有警報線的時候。',
  '破解道具卡上標的數字，就能<b>解鎖道具</b>。使用道具不會花掉回合！',
  '可以跟隊友討論戰術，但<b>不能說出或暗示自己手上的數字</b>。',
];
let tipIdx = Math.floor(Math.random() * WAIT_TIPS.length);
setInterval(() => { tipIdx = (tipIdx + 1) % WAIT_TIPS.length; const el = document.querySelector('.tip-rot'); if (el) el.innerHTML = '💡 ' + WAIT_TIPS[tipIdx]; }, 9000);

// 目前選的是隊友牌架上的第幾張
function tilePlace(g) {
  const st = g.stands.find(s => s.id === sel.targetId);
  const t = st.tiles.find(t => t.id === sel.tileIds[0]);
  const row = st.tiles.filter(x => (x.stand || 0) === (t.stand || 0));
  return `${st.standCount > 1 ? `牌架 ${'AB'[t.stand]} ` : ''}第 ${row.indexOf(t) + 1} 張`;
}

function guessButtons(options, range, current) {
  return options.map(v => {
    const unlikely = range && v !== 'S' && (v < range.lo || v > range.hi);
    return `<button class="btn num-btn ${v === 'S' ? 'sensor-btn' : ''} ${current === v ? 'sel' : ''} ${unlikely ? 'unlikely' : ''}" data-v="${v}" ${unlikely ? `title="根據排列，不太可能是 ${v}"` : ''}>${v === 'S' ? SENSOR_ICO : v}</button>`;
  }).join('');
}

function renderGadgetPanel(box, g) {
  const me = state.you;
  const gd = g.gadgets.find(x => x.id === sel.gadgetId);
  const info = GADGET_INFO[gd.key];
  let body = '', ready = false;
  if (info.need === null) { body = '<div class="hint">這個道具不需要選擇目標。</div>'; ready = true; }
  if (info.need === 'enemyTile') { body = `<div class="hint">${sel.tileIds.length ? `已選 <b>${esc(nameOf(sel.targetId))}</b> 的一張牌` : '點選上方<b>隊友</b>的一張蓋牌。'}</div>`; ready = sel.tileIds.length === 1; }
  if (info.need === 'ownTile') { body = `<div class="hint">${sel.tileIds.length ? '已選好你的一張鎖芯' : '點選下方<b>你自己</b>一張還沒公開的鎖芯。'}</div>`; ready = sel.tileIds.length === 1; }
  if (info.need === 'enemyGuess') {
    body = `<div class="hint">${sel.targetId ? `已選 <b>${esc(nameOf(sel.targetId))}</b>` : '點選上方任一位<b>隊友</b>的牌來選人'}，再選要問的數字：</div>
      <div class="act-row">${Array.from({ length: 12 }, (_, i) => i + 1).concat(g.marks.sensorCount ? ['S'] : []).map(v => `<button class="btn num-btn ${sel.guess === v ? 'sel' : ''}" data-v="${v}">${v === 'S' ? SENSOR_ICO : v}</button>`).join('')}</div>`;
    ready = sel.targetId && sel.guess != null;
  }
  if (info.need === 'enemyTileGuess') {
    body = `<div class="hint">${sel.tileIds.length ? `已選 <b>${esc(nameOf(sel.targetId))}</b> 的一張牌` : '先點選上方<b>隊友</b>的一張蓋牌'}，再選要比較的數字：</div>
      <div class="act-row nums">${Array.from({ length: 12 }, (_, i) => i + 1).map(v => `<button class="btn num-btn ${sel.guess === v ? 'sel' : ''}" data-v="${v}">${v}</button>`).join('')}</div>`;
    ready = sel.tileIds.length === 1 && sel.guess != null;
  }
  if (info.need === 'player') {
    body = `<div class="hint">選擇下一位要行動的隊友：</div><div class="act-row">${state.players.filter(p => p.id !== me).map(p => `<button class="btn pl-btn ${sel.targetId === p.id ? 'num-sel' : ''}" data-p="${p.id}">${esc(p.name)}</button>`).join('')}</div>`;
    ready = !!sel.targetId;
  }
  box.innerHTML = `<div class="act-block gadget-block">
    <div class="act-title">${GADGET_ART[gd.key]} 使用道具：${info.name} <small>${info.desc}（不會花掉回合）</small></div>
    ${body}
    <div class="act-row"><button class="btn" id="btn-gadget" ${ready ? '' : 'disabled'}>使用 ${info.name}</button><button class="btn ghost" id="btn-cancel">取消</button></div>
  </div>`;
  box.querySelectorAll('.num-btn').forEach(b => b.onclick = () => { const v = b.dataset.v === 'S' ? 'S' : Number(b.dataset.v); sel.guess = sel.guess === v ? null : v; render(); });
  box.querySelectorAll('.pl-btn').forEach(b => b.onclick = () => { sel.targetId = b.dataset.p; render(); });
  $('#btn-cancel').onclick = () => { sel = freshSel(); render(); };
  $('#btn-gadget').onclick = () => {
    sendMsg({ type: 'gadget', gadgetId: gd.id, targetId: sel.targetId, tileId: sel.tileIds[0], guess: sel.guess });
    sel = freshSel();
  };
}

function renderActions(myStand, myTurn, g) {
  const box = $('#actions');
  const me = state.you;
  if (g.phase === 'setup') {
    const need = g.clues - (g.setupCount[me] || 0);
    if (need <= 0) { box.innerHTML = `<div class="tip-rot">💡 ${WAIT_TIPS[tipIdx]}</div>`; return; }
    const t = sel.tileIds.length ? myStand.tiles.find(t => t.id === sel.tileIds[0]) : null;
    box.innerHTML = `<div class="act-block">
      <div class="act-title">開局：放線索 <small>還要公開 ${need} 張自己的鎖芯</small></div>
      <div class="hint">${t ? `你選了 <b>${t.value}</b>。公開後所有人都會看到這張是 ${t.value}，幫助大家推理它左右兩邊的牌。` : '點選<b>你自己</b>的一張一般鎖芯。建議選你有好幾張的數字，或位置在中間的牌。'}</div>
      <div class="act-row"><button class="btn" id="btn-clue" ${t ? '' : 'disabled'}>公開為線索</button></div>
    </div>`;
    $('#btn-clue').onclick = () => { sendMsg({ type: 'setupClue', tileId: sel.tileIds[0] }); sel = freshSel(); };
    return;
  }
  if (g.phase !== 'play') { box.innerHTML = ''; return; }

  // 被雙指探鎖指到：由你選擇
  if (g.pending && g.pending.targetId === me) {
    const pd = g.pending;
    const isCut = pd.kind === 'detCut';
    const t = sel.tileIds.length ? myStand.tiles.find(t => t.id === sel.tileIds[0]) : null;
    box.innerHTML = `<div class="act-block gadget-block">
      <div class="act-title">🖐️ ${esc(nameOf(pd.actorId))} 對你使用了雙指探鎖（猜 ${guessName(pd.guess)}）</div>
      <div class="hint">${isCut ? `你被指到的兩張<b>都是 ${guessName(pd.guess)}</b>，請選一張讓它被破解。` : '兩張都不是，請選一張<b>公開資訊</b>（另一張保持蓋著）。'}選擇時不能告訴隊友原因喔。</div>
      <div class="hint">${t ? '已選好。' : '點選下方你自己牌架上<b>發光的兩張</b>之一。'}</div>
      <div class="act-row"><button class="btn" id="btn-choose" ${t ? '' : 'disabled'}>${isCut ? '破解這張' : '公開這張'}</button></div>
    </div>`;
    $('#btn-choose').onclick = () => { sendMsg({ type: 'choose', tileId: sel.tileIds[0] }); sel = freshSel(); };
    return;
  }
  if (g.pending) { box.innerHTML = `<div class="hint">等待 <b>${esc(nameOf(g.pending.targetId))}</b> 選擇雙指探鎖的結果…</div>`; return; }

  if (sel.mode === 'gadget') { renderGadgetPanel(box, g); return; }

  if (!myTurn) {
    const anyGadget = g.orig && g.gadgets.some(gd => gadgetUsable(g, gd, false));
    box.innerHTML = `<div class="hint">現在是 <b>${esc(nameOf(g.turnId))}</b> 的回合。你可以趁現在觀察牌面、跟隊友討論。${anyGadget ? '<br>原作模式下，已解鎖的<b>道具你現在也能用</b>，點上方的道具卡即可。' : ''}</div><div class="tip-rot">💡 ${WAIT_TIPS[tipIdx]}</div>`;
    return;
  }

  const { rem, sensorsLeft } = computeRemaining(g);
  const myUncut = myStand.tiles.filter(t => !t.cut);
  const myValues = [...new Set(myUncut.filter(t => t.kind === 'core').map(t => t.value))].sort((a, b) => a - b);
  const mySensors = myUncut.filter(t => t.kind === 'sensor').length;
  const guessOpts = mySensors ? [...myValues, 'S'] : myValues;
  const soloValues = myValues.filter(v => myUncut.filter(t => t.kind === 'core' && t.value === v).length === rem[v]);
  if (mySensors && mySensors === sensorsLeft) soloValues.push('S');
  const onlyAlarms = myUncut.length > 0 && myUncut.every(t => t.kind === 'alarm');
  const detLeft = g.detector[me] || 0;
  if (sel.guess != null && !guessOpts.includes(sel.guess)) sel.guess = null;

  let html = '';
  if (soloValues.length) {
    html += `<div class="act-block solo ${sel.tileIds.length || sel.guess != null ? 'picking' : ''}">
      <div class="act-title">獨自破解 <small>✨ 安全行動！這些剩下的全在你手上，不用猜</small></div>
      <div class="act-row">${soloValues.map(v => `<button class="btn solo-btn" data-v="${v}">破解全部的 ${guessName(v)}</button>`).join('')}</div>
    </div>`;
  }
  if (onlyAlarms) {
    html += `<div class="act-block">
      <div class="act-title">${g.orig ? '公開警報線' : '拆除警報線'} <small>你剩下的全是警報線，可以安全公開${g.orig ? '（原作模式必須清空牌架才算成功）' : ''}</small></div>
      <div class="act-row"><button class="btn danger" id="btn-defuse">公開並拆除我的警報線</button></div>
    </div>`;
  }
  if (guessOpts.length) {
    const isDet = sel.mode === 'detector';
    const needTiles = isDet ? 2 : 1;
    const s1 = sel.tileIds.length === needTiles;
    const s2 = sel.guess != null;
    let hints = [];
    let range = null;
    if (sel.tileIds.length) {
      const st = g.stands.find(s => s.id === sel.targetId);
      hints = sel.tileIds.map(id => rangeHint(g, st, id));
      if (!isDet) range = hints[0].range;
    }
    const mode = `<div class="mode-tabs">
      <button class="mode ${!isDet ? 'on' : ''}" data-m="dual">聯手破解</button>
      <button class="mode ${isDet ? 'on' : ''}" data-m="detector" ${detLeft ? '' : 'disabled'}>🖐️ 雙指探鎖（剩 ${detLeft} 次）</button>
    </div>`;
    const desc = isDet
      ? `指<b>同一位隊友${g.orig ? '同一個牌架上' : ''}的兩張牌</b>猜一個數字，其中一張對就成功；都不對警戒度 +1，但<b>碰到警報線也不會爆炸</b>。${g.orig ? '兩張都對或都不對時，由隊友決定結果。' : ''}`
      : '猜隊友一張蓋牌的數字；猜對兩人各破解一張，猜錯警戒度 +1，<b class="red">點到警報線直接失敗</b>。';
    const step1 = isDet
      ? (s1 ? `已選 <b>${esc(nameOf(sel.targetId))}</b> 的兩張牌` : `點選上方<b>同一位隊友</b>的兩張蓋牌（已選 ${sel.tileIds.length}/2）`)
      : (s1 ? `已選 <b>${esc(nameOf(sel.targetId))}</b> 的${tilePlace(g)}<span class="nudge mobile-only"><button class="btn small" data-step="-1" aria-label="改選左邊一張">◀</button><button class="btn small" data-step="1" aria-label="改選右邊一張">▶</button></span>` : '點選上方<b>隊友</b>的一張蓋牌');
    const myCopies = sel.guess != null ? myUncut.filter(t => sel.guess === 'S' ? t.kind === 'sensor' : t.kind === 'core' && t.value === sel.guess).length : 0;
    html += `<div class="act-block">
      ${mode}
      <div class="hint mode-desc">${desc}</div>
      <div class="hint"><span class="step-tag ${s1 ? '' : 'off'}">1</span>${step1}</div>
      ${hints.map((h, i) => `<div class="range-hint">${hints.length > 1 ? `第 ${i + 1} 張：` : ''}${h.html}</div>`).join('')}
      <div class="hint step2"><span class="step-tag ${s2 ? '' : 'off'}">2</span>猜它是幾？<small>（只能猜你自己手上也有的<span class="wide-only">；◆ 是感應器</span>）</small></div>
      <div class="act-row nums">${guessButtons(guessOpts, range, sel.guess)}</div>
      ${myCopies > 1 ? `<div class="hint small-note copies-note">（可選）點自己的 ${guessName(sel.guess)} 可指定猜對時要公開哪一張${sel.ownTileId ? '：已選好' : ''}。</div>` : ''}
      <div class="act-row go-row"><span class="step-tag ${s1 && s2 ? '' : 'off'}">3</span>
        <button class="btn" id="btn-go" ${s1 && s2 ? '' : 'disabled'}>${s1 && s2 ? `確認：猜 ${esc(nameOf(sel.targetId))} 的${isDet ? '這兩張之一' : '這張'}是 ${guessName(sel.guess)}` : '確認'}</button>
      </div>
    </div>`;
    box.innerHTML = html;
    box.querySelectorAll('.mode').forEach(b => b.onclick = () => { sel = freshSel(b.dataset.m); render(); });
    box.querySelectorAll('.num-btn').forEach(b => b.onclick = () => {
      const v = b.dataset.v === 'S' ? 'S' : Number(b.dataset.v);
      sel.guess = sel.guess === v ? null : v; sel.ownTileId = null; render();
    });
    box.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
      const ts = g.stands.find(s => s.id === sel.targetId).tiles.filter(t => !t.cut);
      const t = ts[ts.findIndex(t => t.id === sel.tileIds[0]) + Number(b.dataset.step)];
      if (t) { sel.tileIds = [t.id]; render(); }
    });
    $('#btn-go').onclick = () => {
      const go = () => {
        if (isDet) sendMsg({ type: 'detector', targetId: sel.targetId, tileIds: sel.tileIds, guess: sel.guess, ownTileId: sel.ownTileId });
        else sendMsg({ type: 'dualCut', targetId: sel.targetId, tileId: sel.tileIds[0], guess: sel.guess, ownTileId: sel.ownTileId });
        sel = freshSel();
      };
      if (!isDet && range && sel.guess !== 'S' && (sel.guess < range.lo || sel.guess > range.hi))
        return ask('確定要猜嗎？', `根據排列順序，這張牌應該在 ${range.lo}～${range.hi} 之間，猜 ${sel.guess} 幾乎一定會錯。`, '還是要猜', go);
      go();
    };
  } else {
    box.innerHTML = html;
  }
  box.querySelectorAll('.solo-btn').forEach(b => b.onclick = () => sendMsg({ type: 'soloCut', guess: b.dataset.v === 'S' ? 'S' : Number(b.dataset.v) }));
  const df = $('#btn-defuse');
  if (df) df.onclick = () => sendMsg({ type: 'defuseAlarms' });
}

// ---------- 本局設定 ----------
const PRESET_NAME = { rookie: '新手', standard: '標準', hard: '困難', custom: '自訂' };
function settingsChips(s) {
  const chips = [];
  if (s.mode === 'mission') chips.push(`<b>原作模式</b>`);
  else chips.push(`<b>簡易 · ${PRESET_NAME[s.preset] || '自訂'}</b>`);
  chips.push(s.alarms ? `<span class="red">⚠</span> 警報線 ${s.alarms} 條${s.alarmPool > s.alarms ? `（${s.alarmPool} 個可能位置）` : ''}` : '⚠ 無警報線');
  chips.push(s.sensors ? `<span class="sensor-c">◆</span> 感應器 ${s.sensors} 個${s.sensorPool > s.sensors ? `（${s.sensorPool} 個可能位置）` : ''}` : '◆ 無感應器');
  chips.push(`可失誤 ${s.maxAlert - 1} 次`);
  chips.push(`開局線索 ${s.clues} 張`);
  chips.push(`道具 ${s.gadgets ? '開' : '關'}`);
  chips.push(`雙指探鎖 ${s.detector ? '開' : '關'}`);
  (s.rules || []).forEach(r => chips.push(`<span class="rule-chip">★ ${esc((state.ruleText || {})[r] || r)}</span>`));
  return chips.map(x => `<span class="chip ${x.includes('rule-chip') ? 'key' : ''}">${x}</span>`).join('');
}
function renderSettings(g) {
  if (!g.settings) return;
  const s = g.settings;
  const title = s.mode === 'mission'
    ? `任務 ${s.mission}「${esc(s.missionName)}」 · 隊長 ${esc(nameOf(g.captainId))}`
    : `第 ${g.round} 局設定`;
  const patrol = g.patrolIn != null && g.phase === 'play' ? `<span class="chip key"><span class="red">🚓 巡邏隊還有 ${g.patrolIn} 輪</span></span>` : '';
  $('#game-settings').innerHTML = `<span class="gs-title">${title}</span>${settingsChips(s)}${patrol}`;
}

// ---------- 確認視窗 ----------
function ask(title, text, yesLabel, onYes) {
  $('#confirm-title').textContent = title;
  $('#confirm-text').innerHTML = text;
  $('#confirm-yes').textContent = yesLabel;
  $('#confirm').classList.remove('hidden');
  $('#confirm-yes').onclick = () => { $('#confirm').classList.add('hidden'); onYes(); };
}
$('#confirm-no').onclick = () => $('#confirm').classList.add('hidden');
$('#confirm').onclick = e => { if (e.target.id === 'confirm') $('#confirm').classList.add('hidden'); };
$('#btn-restart').onclick = () => {
  const ended = ['won', 'lost'].includes(state.game.phase);
  ask('重新開始這一局？', (ended ? '' : '目前的進度會全部清除，') + `用同樣的設定重新發牌給所有人。${state.game.orig ? '（原作模式會換下一位當隊長）' : ''}<div class="confirm-set">` + settingsChips(state.game.settings) + '</div>', '重新開始', () => sendMsg({ type: 'start', force: true }));
};
$('#btn-abort').onclick = () => {
  const ended = ['won', 'lost'].includes(state.game.phase);
  ask('回到會議室？', (ended ? '' : '這一局會直接結束，') + '所有人回到會議室，可以重新調整模式和設定。', '回會議室', () => sendMsg({ type: 'backToLobby' }));
};

// ---------- 圖解規則 ----------
$('#help-gadgets').innerHTML = Object.entries(GADGET_INFO).map(([k, g]) => `<div><span>${GADGET_ART[k]} <b>${g.name}</b></span>${g.desc}</div>`).join('');
let helpPage = 0;
function openHelp(page = 0) { helpPage = page; $('#help').classList.remove('hidden'); renderHelp(); }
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
  if (e.key === 'Escape') $('#sound').classList.add('hidden');
  if ($('#help').classList.contains('hidden')) return;
  if (e.key === 'Escape') $('#help').classList.add('hidden');
  if (e.key === 'ArrowRight') $('#help-next').click();
  if (e.key === 'ArrowLeft') $('#help-prev').click();
});

// ---------- 導覽 ----------
const TOUR = [
  { el: '#me', text: '這是<b>你的牌架</b>。你看得到自己每張牌，它們已經<b>由小到大</b>排好。紅色 ⚠ 是警報線、黃色 ◆ 是感應器（如果你有的話）。' },
  { el: '#others', text: '這是<b>隊友的牌架</b>，牌是蓋著的。但他們的牌也由小到大排列，<b>位置本身就是線索</b>：越左邊數字越小。' },
  { el: '#game-settings', text: '這一局的<b>設定</b>：模式、任務、隊長、特殊規則都列在這裡。' },
  { el: '#board', text: '<b>數字盤</b>：每個數字還剩幾個沒破解（✓ 代表全部完成）。<b class="red">⚠</b> 標出警報線的位置（例如 4½ 代表夾在 4 和 5 之間），◆ 是感應器。' },
  { el: '#gadgets', text: '<b>道具卡</b>：左上角的數字被破解到指定數量就會解鎖，全隊共用、用一次、不花回合。點一下可以看效果。' },
  { el: '.alert-wrap', text: '<b>保全警戒度</b>：每次失誤亮一格，全部亮滿任務就失敗。' },
  { el: '#actions', text: '<b>操作區</b>：輪到你的時候，這裡會一步一步告訴你可以做什麼。現在請先<b>公開自己的鎖芯當線索</b>。' },
  { el: '.log-panel', alt: '#btn-log', text: '<b>行動紀錄</b>：每個人做了什麼、猜對還是猜錯，都會記在這裡。' },
  { el: '.hud-btns', alt: '#btn-menu', text: '忘記規則的話，隨時可以按<b>「規則」</b>看圖解，或按<b>「導覽」</b>重看這段說明。祝行動順利！🎩' },
];
let tourIdx = -1, tourPending = false;
function startTour() { tourPending = false; tourIdx = 0; $('#tour').classList.remove('hidden'); placeTour(); }
function endTour() { tourIdx = -1; $('#tour').classList.add('hidden'); localStorage.setItem('mv-tour-done', '1'); }
function placeTour() {
  if (tourIdx < 0) return;
  const step = TOUR[tourIdx];
  let el = document.querySelector(step.el);
  if (step.alt && (!el || !el.offsetParent)) el = document.querySelector(step.alt);
  if (!el || !el.offsetParent || !el.offsetHeight) { if (tourIdx < TOUR.length - 1) { tourIdx++; return placeTour(); } return endTour(); }
  el.scrollIntoView({ block: 'nearest' });
  const r = el.getBoundingClientRect();
  const pad = 6;
  Object.assign($('#tour-hole').style, { top: r.top - pad + 'px', left: r.left - pad + 'px', width: r.width + pad * 2 + 'px', height: Math.min(r.height, innerHeight - 20) + pad * 2 + 'px' });
  $('#tour-step').textContent = `導覽 ${tourIdx + 1} / ${TOUR.length}`;
  $('#tour-text').innerHTML = step.text;
  $('#tour-next').textContent = tourIdx === TOUR.length - 1 ? '開始玩！' : '下一步';
  const b = $('#tour-bubble');
  const bw = b.offsetWidth, bh = b.offsetHeight;
  let top = r.bottom + 14;
  if (top + bh > innerHeight - 10) top = r.top - bh - 14;
  if (top < 10) top = Math.max(10, Math.min(innerHeight - bh - 10, r.top + 20));
  b.style.top = top + 'px';
  b.style.left = Math.min(Math.max(10, r.left), innerWidth - bw - 10) + 'px';
}
$('#tour-next').onclick = () => { if (tourIdx < TOUR.length - 1) { tourIdx++; placeTour(); } else endTour(); };
$('#tour-skip').onclick = endTour;
$('#btn-tour').onclick = startTour;
addEventListener('resize', placeTour);
function maybeAutoTour() {
  if (tourIdx >= 0) return placeTour();
  if (tourPending || localStorage.getItem('mv-tour-done')) return;
  if (state && state.game && state.game.phase === 'setup') { tourPending = true; setTimeout(startTour, 400); }
}

// 啟動
connect();
if (!store.get()) show('home');
