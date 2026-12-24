// 斷線後回到原本座位的測試：npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');
const WebSocket = require('ws');

const PORT = 3990;
let server;
before(async () => {
  server = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], { env: { ...process.env, PORT, MV_LOBBY_MS: 300, MV_EMPTY_MS: 700, MV_PING_MS: 150 } });
  await new Promise(r => server.stdout.once('data', r));
});
after(() => server.kill());

const wait = ms => new Promise(r => setTimeout(r, ms));
async function client(opts) {
  const ws = new WebSocket('ws://localhost:' + PORT, opts);
  const c = { ws, msgs: [], state: null, joined: null, say: m => ws.send(JSON.stringify(m)) };
  ws.on('message', d => { const m = JSON.parse(d); c.msgs.push(m); if (m.type === 'state') c.state = m; if (m.type === 'joined') c.joined = m; });
  c.until = async (f, what = f) => { for (let i = 0; i < 150; i++) { if (f(c)) return; await wait(20); } throw new Error('等不到：' + what); };
  c.got = async type => { await c.until(x => x.msgs.some(m => m.type === type), type); return c.msgs.filter(m => m.type === type).pop(); };
  await new Promise(r => ws.once('open', r));
  return c;
}
async function table(...names) {
  const all = [];
  for (const name of names) {
    const c = await client();
    c.say(all.length ? { type: 'join', name, code: all[0].joined.code } : { type: 'create', name });
    await c.until(x => x.joined && x.state);
    all.push(c);
  }
  return all;
}
const seat = (c, id) => c.state.players.find(p => p.id === id);
const hand = c => c.state.game.stands.find(s => s.id === c.state.you).tiles.map(t => t.id + ':' + t.kind + t.value).join();

test('遊戲中斷線：用同樣的名字和房號回到原本的座位和手牌', async () => {
  const [a, b] = await table('甲', '乙');
  const code = a.joined.code, bId = b.state.you, oldToken = b.joined.token;
  a.say({ type: 'start' });
  await b.until(x => x.state.game);
  const before = hand(b);

  const d = await client();
  d.say({ type: 'join', code, name: '乙' });
  assert.match((await d.got('error')).text, /還在線上/);

  b.ws.close();
  await a.until(x => !seat(x, bId).connected);
  d.msgs.length = 0;
  d.say({ type: 'join', code, name: '路人' });
  assert.match((await d.got('error')).text, /乙/);

  d.say({ type: 'join', code: code.toLowerCase(), name: ' 乙 ' });
  await d.until(x => x.state);
  assert.equal(d.state.you, bId);
  assert.equal(hand(d), before);
  await a.until(x => seat(x, bId).connected);
  assert.equal(a.state.players.length, 2);

  // 舊裝置的憑證失效，不能把座位搶回去
  const e = await client();
  e.say({ type: 'resume', code, token: oldToken });
  assert.equal((await e.got('resumeFailed')).gone, false);
  [a, d, e].forEach(c => c.ws.close());
});

test('房主斷線回來還是房主；同一個座位在新視窗打開時，舊視窗停用', async () => {
  const [a, b] = await table('甲', '乙');
  const { code } = a.joined, aId = a.state.you;
  a.say({ type: 'start' });
  await b.until(x => x.state.game);
  a.ws.close();
  await b.until(x => !seat(x, aId).connected);
  const a2 = await client();
  a2.say({ type: 'join', code, name: '甲' });
  await a2.until(x => x.state);
  assert.equal(a2.state.hostId, aId);

  const a3 = await client();
  a3.say({ type: 'resume', code, token: a2.joined.token });
  await a3.until(x => x.state);
  await a2.got('replaced');
  a2.say({ type: 'backToLobby' });
  await wait(100);
  assert.ok(b.state.game, '被取代的視窗不能再操作');
  assert.ok(seat(b, aId).connected);
  [b, a3].forEach(c => c.ws.close());
});

test('會議室：短暫斷線保留座位，太久才空出來', async () => {
  const [a, b] = await table('甲', '乙');
  const { code } = a.joined, bId = b.state.you;
  b.ws.close();
  await a.until(x => !seat(x, bId).connected);
  const b2 = await client();
  b2.say({ type: 'join', code, name: '乙' });
  await b2.until(x => x.state);
  assert.equal(b2.state.you, bId);
  await wait(400);
  assert.equal(a.state.players.length, 2);
  b2.ws.close();
  await a.until(x => x.state.players.length === 1);
  a.ws.close();
});

test('全部的人都斷線：先保留房間，太久才關掉', async () => {
  const [a, b] = await table('甲', '乙');
  const { code } = a.joined;
  a.say({ type: 'start' });
  await b.until(x => x.state.game);
  a.ws.close(); b.ws.close();
  await wait(450);
  const a2 = await client();
  a2.say({ type: 'join', code, name: '甲' });
  await a2.until(x => x.state && x.state.game);
  await wait(500);
  a2.ws.close(); // 重新計時，不會被前一次的計時提早關掉
  await wait(350);
  const b2 = await client();
  b2.say({ type: 'join', code, name: '乙' });
  await b2.until(x => x.state && x.state.game);
  b2.ws.close();
  await wait(900);
  const c = await client();
  c.say({ type: 'join', code, name: '甲' });
  assert.match((await c.got('error')).text, /找不到/);
  c.ws.close();
});

test('連線默默死掉（沒有收到關閉通知）也會變成離線，座位可以接回', async () => {
  const a = await client();
  a.say({ type: 'create', name: '甲' });
  await a.until(x => x.state);
  const b = await client({ autoPong: false }); // 不回應伺服器的檢查，模擬手機沒訊號
  b.say({ type: 'join', name: '乙', code: a.joined.code });
  await b.until(x => x.state);
  a.say({ type: 'start' });
  await a.until(x => x.state.game && x.state.players.some(p => !p.connected));
  const b2 = await client();
  b2.say({ type: 'join', name: '乙', code: a.joined.code });
  await b2.until(x => x.state);
  assert.equal(b2.state.you, b.state.you);
  await wait(500);
  assert.ok(a.state.players.every(p => p.connected), '正常的連線不會被誤判成斷線');
  [a, b2].forEach(c => c.ws.close());
});
