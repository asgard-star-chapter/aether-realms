'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { WebSocket } = require('ws');
const { Pool } = require('pg');

const root = path.resolve(__dirname, '..');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const postgres = process.env.TEST_DATABASE_URL || '';
// Never use the application's production DATABASE_URL; this is an explicit test-only connection.
async function port() {
  const socket = net.createServer();
  socket.listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const p = socket.address().port;
  await new Promise((resolve, reject) => socket.close(e => e ? reject(e) : resolve()));
  return p;
}
async function start(dir, dbUrl) {
  const p = await port();
  const child = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: { ...process.env, PORT: String(p), DATA_DIR: dir, DATABASE_URL: dbUrl,
      PG_SSL: 'false', AUTH_SECRET: 'integration-test-only-not-for-production', ALLOWED_ORIGINS: 'https://allowed.example', ADMIN_KEY: 'integration-admin-key', GM_KEY: 'integration-gm-key', SUPPORT_KEY: 'integration-support-key' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let logs = '';
  child.stdout.on('data', d => { logs += d; });
  child.stderr.on('data', d => { logs += d; });
  const base = 'http://127.0.0.1:' + p;
  async function request(route, { token, body, adminKey } = {}) {
    const response = await fetch(base + route, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(adminKey ? { 'X-Admin-Key': adminKey } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(5000)
    });
    return { status: response.status, data: await response.json() };
  }
  async function stop() {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const done = once(child, 'exit');
    child.kill('SIGTERM');
    await done;
  }
  for (let i = 0; i < 100; i++) {
    if (child.exitCode !== null) break;
    try { const health = await request('/health'); if (health.status === 200 && health.data.ok) return { request, base, stop, health: health.data }; } catch {}
    await delay(100);
  }
  await stop();
  throw new Error('Server startup failed: ' + logs);
}
function socketClient(base) {
  const ws = new WebSocket(base.replace(/^http/, 'ws'));
  const inbox = [];
  let notify = () => {};
  ws.on('message', raw => { inbox.push(JSON.parse(raw.toString())); notify(); });
  async function take(type, predicate = () => true) {
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline) {
      const i = inbox.findIndex(x => x.type === type && predicate(x));
      if (i >= 0) return inbox.splice(i, 1)[0];
      await new Promise(resolve => { const timer = setTimeout(resolve, 100); notify = () => { clearTimeout(timer); resolve(); }; });
    }
    throw new Error('Missing WebSocket message: ' + type);
  }
  return { ws, take, has: type => inbox.some(x => x.type === type), send: message => ws.send(JSON.stringify(message)) }; // v3627
}
function roster(lv, gold) {
  const characters = [{ name: '銀月奧丁', classId: 'vanguard', lv, gold, diamonds: 1000, worldHorns: 5, inventory: [], diamondSpentTotal: 0 }, // v3546/v3589 economy fixture
    { name: '星界旅人', classId: 'vanguard', lv: 1, gold: 120, inventory: [], diamondSpentTotal: 0 }];
  return { __isRoster: true, characters, activeCharSlot: 0, save: characters[0] };
}
test('real HTTP + WebSocket + isolated persistence: ' + (postgres ? 'PostgreSQL' : 'JSON'), { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-ci-'));
  let server, socket, pool;
  const suffix = Date.now().toString(36);
  const user = 'test_' + suffix;
  const other = 'alt_' + suffix;
  const pass = 'test-password-123';
  try {
    server = await start(dir, postgres);
    assert.equal(server.health.storage, postgres ? 'postgres' : 'json');
    // CORS allowlist (v3081): listed origin reflected, foreign origin gets no ACAO, security headers set
    const okCors = await fetch(server.base + '/health', { headers: { Origin: 'https://allowed.example' } });
    assert.equal(okCors.headers.get('access-control-allow-origin'), 'https://allowed.example');
    assert.equal(okCors.headers.get('x-content-type-options'), 'nosniff');
    const badCors = await fetch(server.base + '/health', { headers: { Origin: 'https://evil.example' } });
    assert.equal(badCors.headers.get('access-control-allow-origin'), null);
    const request = (...args) => server.request(...args);
    assert.equal((await request('/api/character')).status, 401);
    const register = await request('/api/auth/register', { body: { username: user, password: pass } });
    assert.equal(register.status, 201);
    let token = register.data.token;
    const login = await request('/api/auth/login', { body: { username: user, password: pass } });
    assert.equal(login.status, 200);
    const token2 = login.data.token;
    // v3207 cloud change-password: wrong current rejected, old password stops working
    assert.equal((await request('/api/auth/change-password', { token, body: { currentPassword: 'wrong-pass', newPassword: 'new-pass-456' } })).status, 401);
    const changed = await request('/api/auth/change-password', { token, body: { currentPassword: pass, newPassword: 'new-pass-456' } });
    assert.equal(changed.status, 200);
    assert.ok(changed.data.token && changed.data.token !== token); // v3751 fresh token issued
    const oldToken = token; token = changed.data.token;
    assert.equal((await request('/api/character', { token: oldToken })).status, 401); // v3751 pre-change token revoked
    assert.equal((await request('/api/character', { token: changed.data.token })).status, 200);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: pass } })).status, 401);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'new-pass-456' } })).status, 200);
    const secondUser = await request('/api/auth/register', { body: { username: other, password: pass } });
    assert.equal(secondUser.status, 201);
    const initial = await request('/api/character', { token });
    assert.equal(initial.data.character, null);
    assert.equal(initial.data.updatedAt, null);
    const first = await request('/api/character', { token, body: { data: roster(1, 120), expectedUpdatedAt: null } });
    assert.equal(first.status, 200);
    const version1 = first.data.updatedAt;
    const second = await request('/api/character', { token, body: { data: roster(2, 612), expectedUpdatedAt: version1 } });
    assert.equal(second.status, 200);
    const version2 = second.data.updatedAt;
    assert.ok(version2 > version1);
    assert.equal((await request('/api/character', { token: token2 })).status, 401); // v3751 login token from before password change revoked
    const relogin = await request('/api/auth/login', { body: { username: user, password: 'new-pass-456' } });
    const stale = await request('/api/character', { token: relogin.data.token, body: { data: roster(1, 120), expectedUpdatedAt: version1 } });
    assert.equal(stale.status, 409);
    assert.equal(stale.data.code, 'SAVE_CONFLICT');
    assert.equal((await request('/api/character', { token, body: { data: roster(2, 120) } })).status, 409);
    assert.equal((await request('/api/character', { token, body: { data: roster(1, 120), expectedUpdatedAt: version2 } })).status, 409);
    assert.equal((await request('/api/character', { token: secondUser.data.token })).data.character, null);
    const current = await request('/api/character', { token });
    const _stripIds = d => { const c = JSON.parse(JSON.stringify(d)); for (const ch of c.characters || []) delete ch.characterId; if (c.save) delete c.save.characterId; return c; }; // v3621 server-owned ids
    assert.deepEqual(_stripIds(current.data.character), roster(2, 612));
    // Character name uniqueness across accounts + within one roster.
    const availOther = await request('/api/character/name-available?name=' + encodeURIComponent('銀月奧丁'), { token: secondUser.data.token });
    assert.equal(availOther.data.available, false);
    const availOwn = await request('/api/character/name-available?name=' + encodeURIComponent('銀月奧丁'), { token });
    assert.equal(availOwn.data.available, true);
    const dupSave = await request('/api/character', { token: secondUser.data.token, body: { data: roster(1, 120), expectedUpdatedAt: null } });
    assert.equal(dupSave.status, 409); assert.equal(dupSave.data.code, 'NAME_TAKEN');
    const selfDup = roster(2, 612); selfDup.characters[1] = { ...selfDup.characters[1], name: '銀月奧丁' };
    const selfDupSave = await request('/api/character', { token, body: { data: selfDup, expectedUpdatedAt: version2 } });
    assert.equal(selfDupSave.status, 409); assert.equal(selfDupSave.data.code, 'NAME_TAKEN');
    socket = socketClient(server.base);
    await once(socket.ws, 'open');
    socket.send({ type: 'join', token, name: '銀月奧丁', cls: 'vanguard', mapId: 'town', channel: 1 });
    await socket.take('welcome');
    const authOk1 = await socket.take('authOk'); assert.ok(authOk1.sessionId); // v3597
    socket.send({ type: 'load_char' });
    const loaded = await socket.take('charLoaded');
    assert.deepEqual(_stripIds(loaded.character), roster(2, 612));
    socket.send({ type: 'save_char', data: roster(1, 120), expectedUpdatedAt: version1 });
    await socket.take('error', e => e.code === 'SAVE_CONFLICT');
    socket.send({ type: 'auction_list_get' });
    await socket.take('auctionData');
    const race = await Promise.all([700, 800].map(gold => request('/api/character', { token, body: { data: roster(3, gold), expectedUpdatedAt: version2, sessionId: authOk1.sessionId, activeCharName: '銀月奧丁' } }))); // v3597 live session may save
    assert.deepEqual(race.map(r => r.status).sort(), [200,409]);
    const after = await request('/api/character', { token });
    assert.equal(after.data.character.characters[0].lv, 3);
    assert.ok([700,800].includes(after.data.character.characters[0].gold));
    assert.equal(after.data.character.characters[1].gold, 120);
    // Whisper + presence: second player joins, receives whisper only, presence reports online.
    const socket2 = socketClient(server.base);
    await once(socket2.ws, 'open');
    socket2.send({ type: 'join', token: secondUser.data.token, name: '拍賣旅人', cls: 'mage', mapId: 'town', channel: 1 });
    await socket2.take('welcome');
    const authOk2 = await socket2.take('authOk'); assert.ok(authOk2.sessionId); // v3597
    socket.send({ type: 'chat', scope: 'whisper', to: '拍賣旅人', text: '密語測試' });
    const whisper = await socket2.take('chat', m => m.scope === 'whisper');
    assert.equal(whisper.text, '密語測試'); assert.equal(whisper.name, '銀月奧丁');
    const echo = await socket.take('chat', m => m.scope === 'whisperOut');
    assert.equal(echo.toName, '拍賣旅人');
    socket.send({ type: 'presence', names: ['拍賣旅人', '不存在的人'] });
    const presence = await socket.take('presence');
    assert.deepEqual(presence.online, ['拍賣旅人']);
    // --- Authoritative economy: trade + auction against saved rosters ---
    const join2 = await socket.take('playerJoin', m => m.player.name === '拍賣旅人');
    const item = { uid: 'econ-1', name: '測試劍', slot: 'weapon', lv: 5, atk: 10 };
    const sellerSave = await request('/api/character', { token: secondUser.data.token, body: {
      data: { __isRoster: true, activeCharSlot: 0, characters: [{ name: '拍賣旅人', classId: 'mage', lv: 5, gold: 500, inventory: [item] }] },
      expectedUpdatedAt: null, sessionId: authOk2.sessionId, activeCharName: '拍賣旅人' } });
    assert.equal(sellerSave.status, 200);
    const goldBefore = (await request('/api/character', { token })).data.character.characters[0].gold;
    socket.send({ type: 'trade_request', targetId: join2.player.id });
    const invite = await socket2.take('tradeInvite');
    socket2.send({ type: 'trade_accept', fromId: invite.fromId });
    await socket.take('tradeState'); await socket2.take('tradeState');
    socket.send({ type: 'trade_update', gold: 100, items: [] });
    await socket.take('tradeState'); await socket2.take('tradeState');
    socket2.send({ type: 'trade_update', gold: 0, items: [item] });
    await socket.take('tradeState'); await socket2.take('tradeState');
    socket.send({ type: 'trade_lock' }); socket2.send({ type: 'trade_lock' });
    await socket.take('tradeState', m => m.sides.a.locked && m.sides.b.locked);
    socket.send({ type: 'trade_confirm' }); socket2.send({ type: 'trade_confirm' });
    const done1 = await socket.take('tradeComplete');
    const done2 = await socket2.take('tradeComplete');
    assert.ok(Number.isSafeInteger(done1.revision) && Number.isSafeInteger(done2.revision));
    let c1 = (await request('/api/character', { token })).data.character.characters[0];
    let c2 = (await request('/api/character', { token: secondUser.data.token })).data.character.characters[0];
    assert.equal(c1.gold, goldBefore - 100); assert.equal(c1.inventory[0].uid, 'econ-1');
    assert.equal(c2.gold, 600); assert.equal(c2.inventory.length, 0);
    // Fabricated auction item must be rejected (not in saved inventory).
    socket2.send({ type: 'auction_create', item: { uid: 'fake-1', name: '偽造神裝' }, price: 1 });
    await socket2.take('error', e => /找不到該道具/.test(e.message));
    // List -> buy -> claim, all settled in saved rosters.
    socket.send({ type: 'auction_create', item, price: 200 });
    const listed = await socket.take('auctionListed');
    c1 = (await request('/api/character', { token })).data.character.characters[0];
    assert.equal(c1.inventory.length, 0);
    socket2.send({ type: 'auction_buy', id: listed.listing.id });
    const bought = await socket2.take('auctionBought');
    assert.ok(Number.isSafeInteger(bought.revision));
    c2 = (await request('/api/character', { token: secondUser.data.token })).data.character.characters[0];
    assert.equal(c2.gold, 400); assert.equal(c2.inventory[0].uid, 'econ-1');
    socket.send({ type: 'auction_claim' });
    const claimed = await socket.take('auctionClaimed');
    assert.equal(claimed.gold, 200);
    c1 = (await request('/api/character', { token })).data.character.characters[0];
    assert.equal(c1.gold, goldBefore - 100 + 200);
    // Own-listing buy + insufficient gold + cancel returns the item.
    socket2.send({ type: 'auction_create', item, price: 99999 });
    const listed2 = await socket2.take('auctionListed');
    socket2.send({ type: 'auction_buy', id: listed2.listing.id });
    await socket2.take('error', e => /自己上架/.test(e.message));
    socket.send({ type: 'auction_buy', id: listed2.listing.id });
    await socket.take('error', e => /金幣不足/.test(e.message));
    // Online stall: opening a stall flags the seller's listings for buyers.
    socket2.send({ type: 'stall_open', name: '測試攤位' });
    const stallState = await socket2.take('stallState');
    assert.equal(stallState.open, true); assert.equal(stallState.stallName, '測試攤位');
    const stallData = await socket.take('auctionData', m => m.listings.some(l => l.id === listed2.listing.id && l.stall));
    assert.equal(stallData.listings.find(l => l.id === listed2.listing.id).stallName, '測試攤位');
    socket2.send({ type: 'stall_close' });
    assert.equal((await socket2.take('stallState')).open, false);
    socket2.send({ type: 'auction_cancel', id: listed2.listing.id });
    await socket2.take('auctionCancelled');
    c2 = (await request('/api/character', { token: secondUser.data.token })).data.character.characters[0];
    assert.equal(c2.inventory[0].uid, 'econ-1');
    // Locked item cannot be auction-listed server-side (v3444).
    const c2meta = (await request('/api/character', { token: secondUser.data.token })).data;
    const lockSave = await request('/api/character', { token: secondUser.data.token, body: {
      data: { __isRoster: true, activeCharSlot: 0, characters: [{ name: '拍賣旅人', classId: 'mage', lv: 5, gold: c2.gold, inventory: [item], lockedUids: ['econ-1'] }] },
      expectedUpdatedAt: c2meta.updatedAt, sessionId: authOk2.sessionId, activeCharName: '拍賣旅人' } });
    assert.equal(lockSave.status, 200);
    socket2.send({ type: 'auction_create', item, price: 200 });
    await socket2.take('error', e => /鎖定裝備不可上架/.test(e.message));
    c2 = (await request('/api/character', { token: secondUser.data.token })).data.character.characters[0];
    assert.equal(c2.inventory[0].uid, 'econ-1');
    // Server-authoritative boss drop roll: legend only for the killer.
    socket.send({ type: 'seed_mobs', seedMobs: [{ uid: 'boss-test-1', type: 'testboss', name: '測試王', lv: 5, gx: 18, gy: 18, hp: 100, maxHp: 100, isBoss: true, exp: 50, gold: 30, faith: 2 }] });
    await socket.take('mobSnapshot', m => m.mobs.some(x => x.uid === 'boss-test-1'));
    socket2.send({ type: 'mob_hit', uid: 'boss-test-1', dmg: 10 });
    await socket.take('mobUpdate', m => m.uid === 'boss-test-1');
    await delay(160);
    socket.send({ type: 'mob_hit', uid: 'boss-test-1', dmg: 99999 });
    const killerLoot = await socket.take('lootShare', m => m.uid === 'boss-test-1');
    assert.deepEqual(killerLoot.dropItems, ['legend', 'rare']);
    assert.equal(killerLoot.isKiller, true);
    assert.match(killerLoot.killId, /^k_[0-9a-f]{12}_\d+$/); // v3813 globally unique kill event id (boot+seq, was uid#killSeq)
    const helperLoot = await socket2.take('lootShare', m => m.uid === 'boss-test-1');
    assert.ok(Array.isArray(helperLoot.dropItems) && !helperLoot.dropItems.includes('legend'));
    assert.equal(helperLoot.isKiller, false);
    assert.equal(helperLoot.killId, killerLoot.killId); // same kill event for every recipient
    // v3350 AoE batch: one mob_hits message damages every target (shared rate limit used to drop all but first).
    socket.send({ type: 'move', mapId: 'aoetest', channel: 1, gx: 18, gy: 18 });
    await socket.take('snapshot', m => m.mapId === 'aoetest');
    socket.send({ type: 'seed_mobs', seedMobs: [1,2,3].map(i => ({ uid: 'aoe-' + i, type: 'x', name: '範圍怪' + i, lv: 5, gx: 18, gy: 18, hp: 100, maxHp: 100, isBoss: false, exp: 1, gold: 1, faith: 1 })) });
    await socket.take('mobSnapshot', m => m.mobs.some(x => x.uid === 'aoe-3'));
    socket.send({ type: 'mob_hits', hits: [1,2,3].map(i => ({ uid: 'aoe-' + i, dmg: 10, gx: 18, gy: 18 })) });
    for (const i of [1,2,3]) {
      const upd = await socket.take('mobUpdate', m => m.uid === 'aoe-' + i);
      assert.equal(upd.hp, 90, 'AoE target aoe-' + i + ' must take damage');
    }
    socket.send({ type: 'move', mapId: 'town', channel: 1, gx: 18, gy: 18 });
    await socket.take('snapshot', m => m.mapId === 'town');
    // Guests cannot move assets.
    const guest = socketClient(server.base);
    await once(guest.ws, 'open');
    guest.send({ type: 'join', name: '訪客甲', cls: 'vanguard', mapId: 'town', channel: 1 });
    await guest.take('welcome');
    // v3291: server spawns shared monsters; forged client seed is ignored.
    guest.send({ type: 'move', mapId: 'meadow', channel: 3, gx: 18, gy: 18, seedMobs: [1,2,3,4,5].map(i => ({ uid: 'fake-boss-' + i, type: 'x', name: '偽王' + i, lv: 5, gx: 999, gy: -5, hp: 100, maxHp: 100, isBoss: true, exp: 99999, gold: 99999, faith: 999 })) });
    const seedSnap = await guest.take('snapshot', m => m.mapId === 'meadow' && Array.isArray(m.mobs) && m.mobs.length > 0);
    assert.equal(seedSnap.mobs.length, 76); // 32 slime + 26 shroom + 18 sprite
    assert.ok(seedSnap.mobs.every(m => String(m.uid).startsWith('s_meadow_')));
    assert.ok(!seedSnap.mobs.some(m => m.isBoss));
    assert.ok(seedSnap.mobs.every(m => m.gx >= 0 && m.gx <= 36 && m.gy >= 0 && m.gy <= 36));
    // Legacy unknown-map seed still capped: excess bosses demoted, coords clamped.
    guest.send({ type: 'move', mapId: 'seedtest', channel: 3, gx: 18, gy: 18 });
    await guest.take('snapshot', m => m.mapId === 'seedtest');
    guest.send({ type: 'seed_mobs', seedMobs: [1,2,3,4,5].map(i => ({ uid: 'fake-boss-' + i, type: 'x', name: '偽王' + i, lv: 5, gx: 999, gy: -5, hp: 100, maxHp: 100, isBoss: true, exp: 1, gold: 1, faith: 1 })) });
    const legacySnap = await guest.take('mobSnapshot', m => Array.isArray(m.mobs) && m.mobs.length === 5);
    assert.equal(legacySnap.mobs.filter(m => m.isBoss).length, 2);
    assert.ok(legacySnap.mobs.every(m => m.gx >= 0 && m.gx <= 40 && m.gy >= 0 && m.gy <= 40));
    guest.send({ type: 'move', mapId: 'town', channel: 1, gx: 18, gy: 18 });
    // Party recruit board: open, list, join from list, minLv gate.
    socket.send({ type: 'party_join', partyId: 'RECRUIT1' });
    await socket.take('partyState', m => m.partyId === 'RECRUIT1');
    socket.send({ type: 'party_recruit_open', title: '一起打王', minLv: 1 });
    const recMine = await socket.take('partyRecruits');
    assert.equal(recMine.mine, 'RECRUIT1');
    assert.ok(recMine.recruits.some(r => r.partyId === 'RECRUIT1' && r.title === '一起打王' && r.members === 1));
    socket2.send({ type: 'party_recruit_list' });
    const recList = await socket2.take('partyRecruits');
    assert.ok(recList.recruits.some(r => r.partyId === 'RECRUIT1' && r.leaderName === '銀月奧丁'));
    socket2.send({ type: 'party_join', partyId: 'RECRUIT1' });
    const joined = await socket2.take('partyState', m => m.partyId === 'RECRUIT1');
    assert.equal(joined.members.length, 2);
    guest.send({ type: 'party_join', partyId: 'GUEST9' });
    await guest.take('partyState', m => m.partyId === 'GUEST9');
    guest.send({ type: 'party_recruit_open', title: '高等團', minLv: 99 });
    await guest.take('partyRecruits', m => m.mine === 'GUEST9');
    socket2.send({ type: 'party_join', partyId: 'GUEST9' });
    await socket2.take('error', e => /招募門檻/.test(e.message));
    guest.send({ type: 'party_recruit_close' });
    const recClosed = await guest.take('partyRecruits');
    assert.ok(!recClosed.recruits.some(r => r.partyId === 'GUEST9'));
    guest.send({ type: 'party_leave' });
    await guest.take('partyState', m => m.partyId === null);
    // Chat channels: world + party (both in RECRUIT1) + guild (create/apply/approve).
    await delay(700);
    socket.send({ type: 'chat', scope: 'world', text: '世界頻道測試' }); // v3546 consumes 1 horn
    assert.equal((await socket2.take('chat', m => m.scope === 'world')).text, '世界頻道測試');
    const hornSpent = await socket.take('economyResult', m => m.action === 'world_chat');
    assert.equal(hornSpent.worldHorns, 4); assert.equal(hornSpent.diamonds, 1000);
    await delay(700);
    socket2.send({ type: 'chat', scope: 'world', text: '沒喇叭不該發出' }); // v3546 no horn -> rejected
    await socket2.take('error', e => e.code === 'NEED_HORN');
    await delay(700);
    socket.send({ type: 'chat', scope: 'party', text: '隊伍頻道測試' });
    assert.equal((await socket2.take('chat', m => m.scope === 'party')).text, '隊伍頻道測試');
    socket.send({ type: 'guild_create', name: '測試公會' }); // v3546 costs 300 diamonds
    const guildSpent = await socket.take('economyResult', m => m.action === 'guild_create');
    assert.equal(guildSpent.cost, 300); assert.equal(guildSpent.diamonds, 700);
    await socket.take('guildState', m => m.guild && m.guild.name === '測試公會');
    // v3546 economy: bag expand 50 / monthly 300 / horn buy 12, then insufficient balance
    socket.send({ type: 'economy_spend', action: 'bag_expand' });
    const bagSpent = await socket.take('economyResult', m => m.action === 'bag_expand');
    assert.equal(bagSpent.diamonds, 650); assert.equal(bagSpent.bagExtraSlots, 6);
    socket.send({ type: 'economy_spend', action: 'monthly_card' });
    const mcSpent = await socket.take('economyResult', m => m.action === 'monthly_card');
    assert.equal(mcSpent.diamonds, 350); assert.ok(mcSpent.monthlyCard.until > Date.now() + 29 * 86400000);
    socket.send({ type: 'economy_spend', action: 'horn_buy', requestId: 'eco_integ_0001' }); // v3615
    const hornBought = await socket.take('economyResult', m => m.action === 'horn_buy');
    assert.equal(hornBought.diamonds, 338); assert.equal(hornBought.worldHorns, 7);
    // v3554 guardian diamond slots: 30 then 50 (step), server-computed from saved count
    socket.send({ type: 'economy_spend', action: 'guardian_unlock' });
    const g1 = await socket.take('economyResult', m => m.action === 'guardian_unlock');
    assert.equal(g1.cost, 30); assert.equal(g1.diamonds, 308); assert.equal(g1.guardianDiamondUnlocked, 1);
    socket.send({ type: 'economy_spend', action: 'guardian_unlock' });
    const g2 = await socket.take('economyResult', m => m.action === 'guardian_unlock');
    assert.equal(g2.cost, 50); assert.equal(g2.diamonds, 258); assert.equal(g2.guardianDiamondUnlocked, 2);
    // v3555 zodiac pass: 60 diamonds, ~1h expiry, repeat purchase rejected without charge
    socket.send({ type: 'economy_spend', action: 'zodiac_pass' });
    const zp = await socket.take('economyResult', m => m.action === 'zodiac_pass');
    assert.equal(zp.cost, 60); assert.equal(zp.diamonds, 198); assert.equal(zp.diamondSpentTotal, 802); // v3589 300+50+300+12+30+50+60
    assert.ok(zp.zodiacPassUntil > Date.now() + 55 * 60000 && zp.zodiacPassUntil < Date.now() + 65 * 60000);
    socket.send({ type: 'economy_spend', action: 'zodiac_pass' });
    await socket.take('error', e => /不需重複購買/.test(e.message));
    socket.send({ type: 'economy_spend', action: 'monthly_card' });
    await socket.take('error', e => /鑽石不足/.test(e.message));
    // v3615 idempotency: replaying the horn_buy requestId must not charge or grant again,
    // and must report current balances (198), not the stale receipt balances (338).
    socket.send({ type: 'economy_spend', action: 'horn_buy', requestId: 'eco_integ_0001' });
    const dupSpent = await socket.take('economyResult', m => m.action === 'horn_buy');
    assert.equal(dupSpent.duplicate, true); assert.equal(dupSpent.diamonds, 198); assert.equal(dupSpent.worldHorns, 7);
    socket.send({ type: 'economy_spend', action: 'bag_expand', requestId: 'eco_integ_0001' });
    await socket.take('error', e => /請求編號已用於其他操作/.test(e.message));
    const econChar = (await request('/api/character', { token })).data.character.characters[0];
    assert.equal(econChar.diamonds, 198); assert.equal(econChar.worldHorns, 7); assert.equal(econChar.bagExtraSlots, 6);
    assert.equal(econChar.guardianDiamondUnlocked, 2); assert.ok(econChar.zodiacPassUntil > Date.now()); assert.equal(econChar.diamondSpentTotal, 802); // v3589
    // v3564 forged server-owned fields in a client save are reverted to cloud values
    const econFull = await request('/api/character', { token });
    const forged = JSON.parse(JSON.stringify(econFull.data.character));
    forged.characters[0].monthlyCard = { until: Date.now() + 3650 * 86400000, lastClaim: '' };
    forged.characters[0].guardianDiamondUnlocked = 99; forged.characters[0].zodiacPassUntil = Date.now() + 3650 * 86400000; forged.characters[0].diamondSpentTotal = 999999; // v3589 forge attempt
    forged.characters[0].economyReceipts = []; // v3615 erase-receipts replay attempt
    const forgeSave = await request('/api/character', { token, body: { data: forged, expectedUpdatedAt: econFull.data.updatedAt, sessionId: authOk1.sessionId, activeCharName: '銀月奧丁' } });
    assert.equal(forgeSave.status, 200);
    const afterForge = (await request('/api/character', { token })).data.character.characters[0];
    assert.equal(afterForge.monthlyCard.until, econChar.monthlyCard.until);
    assert.equal(afterForge.guardianDiamondUnlocked, 2); assert.equal(afterForge.zodiacPassUntil, econChar.zodiacPassUntil); assert.equal(afterForge.diamondSpentTotal, 802); // v3589 forged cumulative reverted
    assert.ok(Array.isArray(afterForge.economyReceipts) && afterForge.economyReceipts.some(r => r.id === 'eco_integ_0001')); // v3615 receipts preserved
    socket2.send({ type: 'guild_join', name: '測試公會' });
    await delay(300);
    socket.send({ type: 'guild_apply_review', targetName: '拍賣旅人', approve: true });
    await socket2.take('guildState', m => m.guild && m.guild.name === '測試公會');
    await delay(700);
    socket.send({ type: 'guild_chat', text: '公會頻道測試' });
    assert.equal((await socket2.take('chat', m => m.scope === 'guild')).text, '公會頻道測試');
    socket.send({ type: 'party_recruit_close' });
    await socket.take('partyRecruits');
    socket2.send({ type: 'party_leave' });
    await socket2.take('partyState', m => m.partyId === null);
    socket.send({ type: 'party_leave' });
    await socket.take('partyState', m => m.partyId === null);
    guest.send({ type: 'auction_claim' });
    await guest.take('error', e => /登入雲端帳號/.test(e.message));
    guest.send({ type: 'trade_request', targetId: join2.player.id });
    await guest.take('error', e => /登入雲端帳號/.test(e.message));
    guest.ws.close();
    socket2.ws.close();
    const closed = once(socket.ws, 'close'); socket.ws.close(); await closed; socket = null;
    await server.stop(); server = await start(dir, postgres);
    // v3487 GM backend: no key / wrong key rejected, right key works, ban blocks login, adjust + audit.
    assert.equal((await request('/api/admin/overview')).status, 403);
    assert.equal((await request('/api/admin/overview', { adminKey: 'wrong' })).status, 403);
    const ov = await request('/api/admin/overview', { adminKey: 'integration-admin-key' });
    assert.equal(ov.status, 200); assert.ok(ov.data.stats.accounts >= 2);
    const found = await request('/api/admin/users?q=' + encodeURIComponent(user), { adminKey: 'integration-admin-key' });
    assert.equal(found.data.users.length, 1);
    assert.equal(found.data.users[0].characters[0].name, '銀月奧丁');
    assert.ok(!JSON.stringify(found.data).includes('salt'));
    const targetId = found.data.users[0].id;
    const goldNow = found.data.users[0].characters[0].gold;
    const adj = await request('/api/admin/adjust', { adminKey: 'integration-admin-key',
      body: { userId: targetId, charName: '銀月奧丁', patch: { goldDelta: 500, diamonds: 30 } } });
    assert.equal(adj.status, 200); assert.equal(adj.data.character.gold, goldNow + 500);
    assert.equal(adj.data.character.diamonds, 30);
    // v3489-v3492 GM batch2: grant mail, mute/unmute, auction monitor, audit filter
    const grant = await request('/api/admin/grant', { adminKey: 'integration-admin-key',
      body: { userId: targetId, charName: '銀月奧丁', mail: { title: '測試補償', gold: 777, diamonds: 5,
        item: { slot: 'weapon', rarity: 'rare', lv: 10, name: '測試星劍' } } } });
    assert.equal(grant.status, 200);
    assert.equal(grant.data.mail.gold, 777);
    assert.equal(grant.data.mail.item.slot, 'weapon');
    assert.ok(grant.data.mail.item.atk > 0 && grant.data.mail.item.price > 0);
    const emptyGrant = await request('/api/admin/grant', { adminKey: 'integration-admin-key',
      body: { userId: targetId, charName: '銀月奧丁', mail: { title: '空' } } });
    assert.equal(emptyGrant.status, 400);
    const afterGrant = await request('/api/character', { token });
    const gmMail = afterGrant.data.character.characters[0].gmMail;
    assert.equal(gmMail.length, 1); assert.equal(gmMail[0].claimed, false);
    assert.equal((await request('/api/admin/mute', { adminKey: 'integration-admin-key',
      body: { userId: targetId, hours: 24 } })).status, 200);
    const mutedSearch = await request('/api/admin/users?q=' + encodeURIComponent(user), { adminKey: 'integration-admin-key' });
    assert.ok(mutedSearch.data.users[0].mutedUntil > Date.now());
    assert.equal(mutedSearch.data.users[0].characters[0].gmMailUnclaimed, 1);
    assert.equal((await request('/api/admin/mute', { adminKey: 'integration-admin-key',
      body: { userId: targetId, hours: 0 } })).status, 200);
    const auc = await request('/api/admin/auctions', { adminKey: 'integration-admin-key' });
    assert.equal(auc.status, 200); assert.ok(Array.isArray(auc.data.auctions));
    assert.equal((await request('/api/admin/auction/delist', { adminKey: 'integration-admin-key',
      body: { id: 'no-such-listing' } })).status, 400);
    const grantAudit = await request('/api/admin/audit?action=grant', { adminKey: 'integration-admin-key' });
    assert.ok(grantAudit.data.entries.length >= 1);
    assert.ok(grantAudit.data.entries.every(e => e.action === 'grant'));
    assert.equal((await request('/api/admin/ban', { adminKey: 'integration-admin-key',
      body: { userId: targetId, days: 1, reason: '整合測試' } })).status, 200);
    const bannedLogin = await request('/api/auth/login', { body: { username: user, password: 'new-pass-456' } });
    assert.equal(bannedLogin.status, 403); assert.match(bannedLogin.data.error, /封禁/);
    assert.equal((await request('/api/admin/ban', { adminKey: 'integration-admin-key',
      body: { userId: targetId, days: 0, reason: '' } })).status, 200);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'new-pass-456' } })).status, 200);
    const audit = await request('/api/admin/audit', { adminKey: 'integration-admin-key' });
    assert.ok(audit.data.entries.some(e => e.action === 'adjust'));
    assert.ok(audit.data.entries.some(e => e.action === 'ban'));
    // v3491 GM reset password: old fails, new works, password never in audit
    assert.equal((await request('/api/admin/reset-password', { adminKey: 'integration-admin-key',
      body: { userId: targetId, password: 'gm-reset-789' } })).status, 200);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'new-pass-456' } })).status, 401);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } })).status, 200);
    const audit2 = await request('/api/admin/audit', { adminKey: 'integration-admin-key' });
    assert.ok(!JSON.stringify(audit2.data).includes('gm-reset-789'));
    // v3752 GM rename account: unique, saves kept (same accountId), old name dead, old token revoked, audited
    const preRenameLogin = await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } });
    assert.equal(preRenameLogin.status, 200);
    const renamed = 'renamed_' + suffix;
    assert.equal((await request('/api/admin/rename-account', { adminKey: 'integration-gm-key',
      body: { userId: targetId, newUsername: renamed } })).status, 403); // super only
    assert.equal((await request('/api/admin/rename-account', { adminKey: 'integration-admin-key',
      body: { userId: targetId, newUsername: other } })).status, 409); // name taken
    assert.equal((await request('/api/admin/rename-account', { adminKey: 'integration-admin-key',
      body: { userId: targetId, newUsername: 'x!' } })).status, 400); // invalid
    const renameRes = await request('/api/admin/rename-account', { adminKey: 'integration-admin-key',
      body: { userId: targetId, newUsername: renamed } });
    assert.equal(renameRes.status, 200); assert.equal(renameRes.data.newUsername, renamed);
    assert.equal((await request('/api/character', { token: preRenameLogin.data.token })).status, 401); // old token revoked
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } })).status, 401); // old name dead
    const renamedLogin = await request('/api/auth/login', { body: { username: renamed, password: 'gm-reset-789' } });
    assert.equal(renamedLogin.status, 200); assert.equal(renamedLogin.data.user.id, targetId); // same accountId
    const keptSave = await request('/api/character', { token: renamedLogin.data.token });
    assert.equal(keptSave.status, 200); assert.ok(keptSave.data.character); // saves retained
    // v3752 GM reset revokes pre-reset token too
    assert.equal((await request('/api/admin/reset-password', { adminKey: 'integration-admin-key',
      body: { userId: targetId, password: 'gm-reset-999' } })).status, 200);
    assert.equal((await request('/api/character', { token: renamedLogin.data.token })).status, 401);
    assert.equal((await request('/api/auth/login', { body: { username: renamed, password: 'gm-reset-789' } })).status, 401);
    assert.equal((await request('/api/auth/login', { body: { username: renamed, password: 'gm-reset-999' } })).status, 200);
    const audit3 = await request('/api/admin/audit', { adminKey: 'integration-admin-key' });
    const renameAudit = audit3.data.entries.find(e => e.action === 'rename_account');
    assert.ok(renameAudit && renameAudit.target === targetId && renameAudit.detail.newUsername === renamed && renameAudit.detail.role === 'super');
    assert.ok(audit3.data.entries.some(e => e.action === 'reset_password' && e.detail.role === 'super'));
    assert.ok(!JSON.stringify(audit3.data).includes('gm-reset-999'));
    // restore original name/password for downstream tests
    assert.equal((await request('/api/admin/rename-account', { adminKey: 'integration-admin-key',
      body: { userId: targetId, newUsername: user } })).status, 200);
    assert.equal((await request('/api/admin/reset-password', { adminKey: 'integration-admin-key',
      body: { userId: targetId, password: 'gm-reset-789' } })).status, 200);
    token = (await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } })).data.token; // v3752 old token revoked, refresh for downstream
    // v3493-v3495 roles + analytics (delete-character tested on throwaway account below)
    const supOv = await request('/api/admin/overview', { adminKey: 'integration-support-key' });
    assert.equal(supOv.status, 200); assert.equal(supOv.data.role, 'support');
    assert.equal((await request('/api/admin/announce', { adminKey: 'integration-support-key', body: { text: 'x' } })).status, 403);
    const gmOv = await request('/api/admin/overview', { adminKey: 'integration-gm-key' });
    assert.equal(gmOv.data.role, 'gm');
    assert.equal((await request('/api/admin/ban', { adminKey: 'integration-gm-key', body: { userId: targetId, days: 1 } })).status, 403);
    assert.equal((await request('/api/admin/mute', { adminKey: 'integration-gm-key', body: { userId: targetId, hours: 0 } })).status, 200);
    const analytics = await request('/api/admin/analytics', { adminKey: 'integration-support-key' });
    assert.equal(analytics.status, 200);
    assert.ok(analytics.data.analytics.lvBuckets);
    assert.ok(Array.isArray(analytics.data.analytics.topGold));
    // v3506-v3508 GM global rates: public read, super-only write, schedule, audit
    const pubRates = await request('/api/server-rates');
    assert.equal(pubRates.status, 200); assert.equal(pubRates.data.rates.effective.exp, 1);
    assert.equal((await request('/api/admin/rates', { adminKey: 'integration-gm-key', body: { exp: 2 } })).status, 403);
    assert.equal((await request('/api/admin/rates', { adminKey: 'integration-support-key', body: { exp: 2 } })).status, 403);
    const setRates = await request('/api/admin/rates', { adminKey: 'integration-admin-key',
      body: { label: '測試活動', exp: 2, gold: 1.5, drop: 3, faith: 0.5, startsAt: 0, endsAt: 0 } });
    assert.equal(setRates.status, 200);
    assert.equal(setRates.data.rates.effective.exp, 2);
    assert.equal(setRates.data.rates.effective.drop, 3);
    // Live kill under rates: lootShare rewards are multiplied server-side.
    const ratesSocket = socketClient(server.base);
    await once(ratesSocket.ws, 'open');
    ratesSocket.send({ type: 'join', token, name: '銀月奧丁', cls: 'vanguard', mapId: 'town', channel: 1 });
    const ratesWelcome = await ratesSocket.take('welcome');
    assert.equal(ratesWelcome.rates.effective.exp, 2); // welcome carries live rates
    ratesSocket.send({ type: 'seed_mobs', seedMobs: [{ uid: 'rates-1', type: 'slime', name: '果凍史萊姆', lv: 1, gx: 18, gy: 18, hp: 34, maxHp: 34, isBoss: false, exp: 28, gold: 12, faith: 2 }] });
    await ratesSocket.take('mobSnapshot', m => m.mobs.some(x => x.uid === 'rates-1'));
    await delay(160);
    ratesSocket.send({ type: 'mob_hit', uid: 'rates-1', dmg: 9999 });
    const ratesLoot = await ratesSocket.take('lootShare', m => m.uid === 'rates-1');
    assert.equal(ratesLoot.rates.exp, 2);
    assert.ok(ratesLoot.exp > 28, 'exp multiplied by GM rate: ' + ratesLoot.exp);
    assert.ok(ratesLoot.gold > 12, 'gold multiplied by GM rate: ' + ratesLoot.gold);
    assert.equal(ratesLoot.faith, 1); // 2 * 0.5
    ratesSocket.ws.close();
    const pubRates2 = await request('/api/server-rates');
    assert.equal(pubRates2.data.rates.effective.gold, 1.5);
    assert.equal(pubRates2.data.rates.config.label, '測試活動');
    const future = await request('/api/admin/rates', { adminKey: 'integration-admin-key',
      body: { label: '排程活動', exp: 5, gold: 5, drop: 5, faith: 5, startsAt: Date.now() + 3600000, endsAt: Date.now() + 7200000 } });
    assert.equal(future.status, 200);
    assert.equal(future.data.rates.upcoming, true);
    assert.equal(future.data.rates.effective.exp, 1); // not yet active
    const badWindow = await request('/api/admin/rates', { adminKey: 'integration-admin-key',
      body: { exp: 2, startsAt: Date.now() + 7200000, endsAt: Date.now() + 3600000 } });
    assert.ok(badWindow.status >= 400);
    const clamped = await request('/api/admin/rates', { adminKey: 'integration-admin-key',
      body: { exp: 99, gold: -3, drop: 2, faith: 1 } });
    assert.equal(clamped.data.rates.config.exp, 10);
    assert.equal(clamped.data.rates.config.gold, 0);
    const ratesAudit = await request('/api/admin/audit?action=rates_update', { adminKey: 'integration-admin-key' });
    assert.ok(ratesAudit.data.entries.length >= 3);
    const resetRates = await request('/api/admin/rates', { adminKey: 'integration-admin-key',
      body: { label: '', exp: 1, gold: 1, drop: 1, faith: 1, startsAt: 0, endsAt: 0 } });
    assert.equal(resetRates.data.rates.effective.exp, 1);
    // v3737 GM monster difficulty: presets only, mob>type>map>global override, newborns, audit, reset
    const { normalizeMobDifficulty, resolveMobDifficulty } = require('../db');
    assert.throws(() => normalizeMobDifficulty({ global: { hp: 4 } }, true), /非法/);
    assert.throws(() => normalizeMobDifficulty({ maps: { 'bad key!': { hp: 10 } } }, true), /非法/);
    assert.throws(() => normalizeMobDifficulty({ global: { hp: 5 } }, true), /非法/); // v3740 legacy preset not writable
    assert.equal(normalizeMobDifficulty({ global: { hp: 5, atk: 50, def: 1 } }).global.hp, 5); // stored legacy preserved
    assert.equal(normalizeMobDifficulty({}).global.hp, 1); // default unchanged
    const mdCfg = { global: { hp: 50, atk: 50, def: 50 }, maps: { meadow: { hp: 1, atk: 1, def: 1 } },
      types: { slime: { hp: 30, atk: 20, def: 10 } }, mobs: { s_meadow_0: { hp: 10, atk: 1, def: 1 } } };
    assert.equal(resolveMobDifficulty(mdCfg, { mapId: 'meadow', type: 'slime', uid: 's_meadow_0' }).scope, 'mob');
    assert.equal(resolveMobDifficulty(mdCfg, { mapId: 'meadow', type: 'slime' }).hp, 30); // type beats map, no stacking
    assert.equal(resolveMobDifficulty(mdCfg, { mapId: 'meadow', type: 'shroom' }).hp, 1); // explicit map x1 overrides global x50
    assert.equal(resolveMobDifficulty(mdCfg, { mapId: 'ruins', type: 'golem' }).hp, 50);
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-gm-key', body: { action: 'set', scope: 'global', hp: 10, atk: 10, def: 10 } })).status, 403);
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-support-key', body: { action: 'reset' } })).status, 403);
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'set', scope: 'global', hp: 4, atk: 1, def: 1 } })).status, 400); // illegal preset rejected
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'set', scope: 'map', key: 'bad key!', hp: 10, atk: 1, def: 1 } })).status, 400);
    for (const body of [
      { action: 'set', scope: 'global', hp: 20, atk: 10, def: 1 },
      { action: 'set', scope: 'map', key: 'meadow', hp: 50, atk: 1, def: 1 },
      { action: 'set', scope: 'type', key: 'slime', hp: 30, atk: 20, def: 10 },
      { action: 'set', scope: 'mob', key: 's_meadow_0', hp: 10, atk: 1, def: 1 },
    ]) assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body })).status, 200);
    const mdPreview = await request('/api/admin/mob-difficulty?mapId=meadow&type=slime&uid=s_meadow_0', { adminKey: 'integration-admin-key' });
    assert.equal(mdPreview.data.preview.scope, 'mob');
    assert.equal(mdPreview.data.preview.effectiveHp, 340); // 34 x10
    assert.deepEqual(mdPreview.data.presets, [1, 10, 20, 30, 40, 50]); // v3740
    const mdSocket = socketClient(server.base);
    await once(mdSocket.ws, 'open');
    mdSocket.send({ type: 'join', token, name: '銀月奧丁', cls: 'vanguard', mapId: 'meadow', channel: 3 });
    const mdWelcome = await mdSocket.take('welcome');
    assert.equal(mdWelcome.mobDifficulty.global.hp, 20);
    const mdSlime = mdWelcome.mobs.find(m => m.uid === 's_meadow_1');
    assert.equal(mdSlime.maxHp, 1020); // type hp x30 beats map x50/global x20
    assert.deepEqual(mdSlime.diff, { hp: 30, atk: 20, def: 10 });
    assert.equal(mdWelcome.mobs.find(m => m.uid === 's_meadow_0').maxHp, 340); // single-mob override
    assert.equal(mdWelcome.mobs.find(m => m.type === 'shroom').maxHp, 2700); // map hp x50, no overflow/clamp
    mdSocket.ws.close();
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'delete', scope: 'mob', key: 's_meadow_0' } })).status, 200);
    const mdPreview2 = await request('/api/admin/mob-difficulty?mapId=meadow&type=slime&uid=s_meadow_0', { adminKey: 'integration-admin-key' });
    assert.equal(mdPreview2.data.preview.scope, 'type'); // delete restores wider scope
    const mdAudit = await request('/api/admin/audit?action=mob_difficulty_update', { adminKey: 'integration-admin-key' });
    assert.ok(mdAudit.data.entries.length >= 5);
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'reset' } })).status, 200);
    const mdPreview3 = await request('/api/admin/mob-difficulty?mapId=meadow&type=slime', { adminKey: 'integration-admin-key' });
    assert.deepEqual([mdPreview3.data.preview.hp, mdPreview3.data.preview.atk, mdPreview3.data.preview.def], [1, 1, 1]);
    // v3738 GM difficulty completion: unknown ids rejected, preview atk/def,
    // seed baseHp respawn, world boss spawn multiplier (isolated, reset after)
    for (const body of [
      { action: 'set', scope: 'map', key: 'nosuchmap38', hp: 10, atk: 1, def: 1 },
      { action: 'set', scope: 'type', key: 'nosuchtype38', hp: 10, atk: 1, def: 1 },
      { action: 'set', scope: 'mob', key: 's_meadow_999', hp: 10, atk: 1, def: 1 },
      { action: 'set', scope: 'mob', key: 'whatever-1', hp: 10, atk: 1, def: 1 },
    ]) assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body })).status, 400, 'unknown id rejected: ' + body.key);
    const mdAfterBad = await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key' });
    assert.deepEqual([mdAfterBad.data.difficulty.maps, mdAfterBad.data.difficulty.types, mdAfterBad.data.difficulty.mobs], [{}, {}, {}]); // nothing stored
    assert.ok(mdAfterBad.data.catalog.maps.includes('tower') && mdAfterBad.data.catalog.maps.includes('frostlamp')); // client-only maps in catalog
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'set', scope: 'map', key: 'tower', hp: 10, atk: 1, def: 1 } })).status, 200);
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'delete', scope: 'map', key: 'tower' } })).status, 200);
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'set', scope: 'global', hp: 20, atk: 30, def: 10 } })).status, 200);
    const mdPv38 = await request('/api/admin/mob-difficulty?mapId=meadow&type=slime', { adminKey: 'integration-admin-key' });
    assert.deepEqual([mdPv38.data.preview.baseHp, mdPv38.data.preview.effectiveHp], [34, 680]);
    assert.deepEqual([mdPv38.data.preview.baseAtk, mdPv38.data.preview.effectiveAtk], [6, 180]); // min(8, cap 6) x30
    assert.deepEqual([mdPv38.data.preview.baseDef, mdPv38.data.preview.effectiveDef], [2, 20]);
    assert.match(mdPv38.data.preview.authorityNote, /非完整伺服器權威/);
    assert.match(mdPv38.data.preview.appliesTo, /世界王新生/);
    // seed mob: seeded under global hp x20 (hp 200 = base 10 x20), then global
    // hp x30, kill it, respawn must recompute maxHp = baseHp 10 x30 = 300
    const seedSocket = socketClient(server.base);
    await once(seedSocket.ws, 'open');
    seedSocket.send({ type: 'join', token, name: '銀月奧丁', cls: 'vanguard', mapId: 'seeddiff38', channel: 3 });
    await seedSocket.take('welcome');
    seedSocket.send({ type: 'seed_mobs', seedMobs: [{ uid: 'seed38-1', type: 'slime', name: '種子史萊姆', lv: 5, gx: 18, gy: 18, hp: 200, maxHp: 200, isBoss: false, exp: 1, gold: 1, faith: 1 }] });
    const seedSnap38 = await seedSocket.take('mobSnapshot', m => m.mobs.some(x => x.uid === 'seed38-1'));
    const seedMob38 = seedSnap38.mobs.find(x => x.uid === 'seed38-1');
    assert.deepEqual([seedMob38.maxHp, seedMob38.baseHp, seedMob38.diff.hp], [200, 10, 20]);
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'set', scope: 'global', hp: 30, atk: 1, def: 1 } })).status, 200);
    seedSocket.send({ type: 'mob_hit', uid: 'seed38-1', dmg: 99999, gx: 18, gy: 18 });
    await seedSocket.take('mobDead', m => m.uid === 'seed38-1');
    const respawn38 = await seedSocket.take('mobSpawn', m => m.mob && m.mob.uid === 'seed38-1');
    assert.deepEqual([respawn38.mob.maxHp, respawn38.mob.hp, respawn38.mob.baseHp, respawn38.mob.diff.hp], [300, 300, 10, 30]);
    seedSocket.ws.close();
    // world boss spawn takes global multiplier (type > map > global)
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'set', scope: 'global', hp: 50, atk: 50, def: 50 } })).status, 200); // v3740 x50 isolated
    const wbBefore38 = await request('/api/worldboss');
    if (!wbBefore38.data.worldBoss.active) {
      const wbSpawn38 = await request('/api/admin/worldboss/spawn', { adminKey: 'integration-admin-key', body: {} });
      assert.equal(wbSpawn38.status, 200);
      assert.equal(wbSpawn38.data.worldBoss.diff.hp, 50);
      assert.ok(wbSpawn38.data.worldBoss.baseMaxHp >= 540000);
      assert.equal(wbSpawn38.data.worldBoss.maxHp, wbSpawn38.data.worldBoss.baseMaxHp * 50);
      assert.ok(Number.isSafeInteger(wbSpawn38.data.worldBoss.maxHp)); // x50 no overflow
      assert.equal(wbSpawn38.data.worldBoss.hp, wbSpawn38.data.worldBoss.maxHp);
    } else {
      assert.ok(wbBefore38.data.worldBoss.diff, 'world boss state carries spawn difficulty');
    }
    assert.equal((await request('/api/admin/mob-difficulty', { adminKey: 'integration-admin-key', body: { action: 'reset' } })).status, 200);
    const mdPvReset38 = await request('/api/admin/mob-difficulty?mapId=meadow&type=slime', { adminKey: 'integration-admin-key' });
    assert.deepEqual([mdPvReset38.data.preview.hp, mdPvReset38.data.preview.atk, mdPvReset38.data.preview.def], [1, 1, 1]); // isolated values restored
    // v3509-v3511 GM ops: pet/AI limits + override, diamond price/power, daily restart, immediate restart cancel
    const pubOps = await request('/api/server-ops');
    assert.equal(pubOps.status, 200); assert.equal(pubOps.data.ops.petLimit, 4);
    assert.equal(pubOps.data.ops.aiNormalLimit, 4); assert.equal(pubOps.data.ops.aiDiamondLimit, 10);
    assert.equal((await request('/api/admin/ops', { adminKey: 'integration-gm-key', body: { petLimit: 6 } })).status, 403);
    assert.equal((await request('/api/admin/ops', { adminKey: 'integration-support-key', body: { petLimit: 6 } })).status, 403);
    const setOps = await request('/api/admin/ops', { adminKey: 'integration-admin-key',
      body: { petLimit: 6, aiNormalLimit: 5, aiDiamondLimit: 3, diamondPrice: 50, diamondPriceStep: 10,
        diamondPower: 2, dailyRestartEnabled: true, restartHour: 5, restartMinute: 30,
        overrides: { [user]: { petLimit: 8, aiNormalLimit: 7 } } } });
    assert.equal(setOps.status, 200);
    assert.equal(setOps.data.ops.petLimit, 6);
    assert.equal(setOps.data.maintenance.autoRestart, true);
    assert.equal(setOps.data.maintenance.tz, 'Asia/Taipei 05:30');
    const opsSocket = socketClient(server.base);
    await once(opsSocket.ws, 'open');
    opsSocket.send({ type: 'join', token, name: '銀月奧丁', cls: 'vanguard', mapId: 'town', channel: 1 });
    const opsWelcome = await opsSocket.take('welcome');
    assert.equal(opsWelcome.ops.petLimit, 8); // per-player override wins
    assert.equal(opsWelcome.ops.aiNormalLimit, 7);
    assert.equal(opsWelcome.ops.diamondPower, 2);
    opsSocket.ws.close();
    const clampedOps = await request('/api/admin/ops', { adminKey: 'integration-admin-key',
      body: { petLimit: 99, aiNormalLimit: 99, aiDiamondLimit: -1, diamondPower: 99, restartHour: 99 } });
    assert.equal(clampedOps.data.ops.petLimit, 8);
    assert.equal(clampedOps.data.ops.aiNormalLimit, 14);
    assert.equal(clampedOps.data.ops.aiDiamondLimit, 0);
    assert.equal(clampedOps.data.ops.diamondPower, 5);
    // immediate restart requires confirm; schedule then cancel (never actually exits in test)
    assert.ok((await request('/api/admin/restart', { adminKey: 'integration-admin-key', body: { delaySec: 60 } })).status >= 400);
    assert.equal((await request('/api/admin/restart', { adminKey: 'integration-gm-key', body: { confirm: 'RESTART', delaySec: 600 } })).status, 403);
    const sched = await request('/api/admin/restart', { adminKey: 'integration-admin-key',
      body: { confirm: 'RESTART', delaySec: 600, message: '測試重啟' } });
    assert.equal(sched.status, 200); assert.ok(sched.data.restartAt > Date.now());
    const cancelled = await request('/api/admin/restart/cancel', { adminKey: 'integration-admin-key', body: {} });
    assert.equal(cancelled.data.cancelled, true);
    const opsAudit = await request('/api/admin/audit?action=ops_update', { adminKey: 'integration-admin-key' });
    assert.ok(opsAudit.data.entries.length >= 2);
    const restartAudit = await request('/api/admin/audit?action=server_restart', { adminKey: 'integration-admin-key' });
    assert.ok(restartAudit.data.entries.length >= 1);
    // v3512-v3514 GM maintenance mode + chat filter + report tickets
    const maintOps = await request('/api/admin/ops', { adminKey: 'integration-admin-key',
      body: { petLimit: 4, aiNormalLimit: 4, aiDiamondLimit: 10, diamondPrice: 30, diamondPriceStep: 20,
        diamondPower: 1.5, dailyRestartEnabled: false, restartHour: 4, restartMinute: 0, overrides: {},
        maintenanceEnabled: true, maintenanceMessage: '測試維護中', maintenanceWhitelist: [other],
        chatFilterWords: ['badword', '詐騙詞'] } });
    assert.equal(maintOps.status, 200);
    assert.equal(maintOps.data.ops.maintenanceEnabled, true);
    const maintLogin = await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } });
    assert.equal(maintLogin.status, 503); assert.match(maintLogin.data.error, /測試維護中/);
    assert.equal((await request('/api/auth/login', { body: { username: other, password: pass } })).status, 200); // whitelist exempt
    assert.equal((await request('/api/auth/register', { body: { username: 'new_' + suffix, password: pass } })).status, 503);
    const pubMaint = await request('/api/server-ops');
    assert.equal(pubMaint.data.ops.maintenanceEnabled, true);
    assert.equal(pubMaint.data.ops.maintenanceWhitelist, undefined); // whitelist stays admin-only
    const chatSocket = socketClient(server.base);
    await once(chatSocket.ws, 'open');
    chatSocket.send({ type: 'join', token, name: '銀月奧丁', cls: 'vanguard', mapId: 'town', channel: 1 });
    await chatSocket.take('welcome');
    chatSocket.send({ type: 'chat', scope: 'world', text: 'hello BADWORD 和 詐騙詞 test' });
    const filtered = await chatSocket.take('chat', m => m.scope === 'world');
    assert.ok(!/badword/i.test(filtered.text) && !filtered.text.includes('詐騙詞') && filtered.text.includes('***'));
    chatSocket.ws.close();
    assert.equal((await request('/api/report', { body: { category: 'scam', detail: 'x' } })).status, 401);
    const rep = await request('/api/report', { token, body: { category: 'scam', targetName: '壞人甲', reporterName: '銀月奧丁', detail: '私訊詐騙送鑽' } });
    assert.equal(rep.status, 201); assert.ok(rep.data.report.id);
    assert.equal((await request('/api/report', { token, body: { category: 'scam', targetName: '壞人甲', detail: '重複' } })).status, 400);
    const repList = await request('/api/admin/reports?status=open', { adminKey: 'integration-support-key' });
    assert.ok(repList.data.reports.some(r => String(r.id) === String(rep.data.report.id) && r.targetName === '壞人甲'));
    assert.equal((await request('/api/admin/reports/resolve', { adminKey: 'integration-support-key', body: { id: rep.data.report.id, status: 'resolved' } })).status, 403);
    assert.equal((await request('/api/admin/reports/resolve', { adminKey: 'integration-gm-key', body: { id: rep.data.report.id, status: 'resolved', note: '已禁言' } })).status, 200);
    const repAudit = await request('/api/admin/audit?action=report_resolve', { adminKey: 'integration-admin-key' });
    assert.ok(repAudit.data.entries.length >= 1);
    const resetOps = await request('/api/admin/ops', { adminKey: 'integration-admin-key',
      body: { petLimit: 4, aiNormalLimit: 4, aiDiamondLimit: 10, diamondPrice: 30, diamondPriceStep: 20,
        diamondPower: 1.5, dailyRestartEnabled: false, restartHour: 4, restartMinute: 0, overrides: {},
        maintenanceEnabled: false, maintenanceWhitelist: [], chatFilterWords: [] } });
    assert.equal(resetOps.data.ops.petLimit, 4);
    assert.equal(resetOps.data.ops.maintenanceEnabled, false);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } })).status, 200);
    assert.equal(resetOps.data.maintenance.autoRestart, false);
    // v3519-v3521 GM IP ban + trade ledger + forced-update floor
    const banOps = await request('/api/admin/ops', { adminKey: 'integration-admin-key',
      body: { petLimit: 4, aiNormalLimit: 4, aiDiamondLimit: 10, diamondPrice: 30, diamondPriceStep: 20,
        diamondPower: 1.5, dailyRestartEnabled: false, restartHour: 4, restartMinute: 0, overrides: {},
        bannedIps: ['127.0.0.1', '::1'], minClientVersion: 9999 } });
    assert.equal(banOps.status, 200);
    assert.deepEqual(banOps.data.ops.bannedIps, ['127.0.0.1', '::1']);
    const ipBannedLogin = await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } });
    assert.equal(ipBannedLogin.status, 403); assert.equal(ipBannedLogin.data.code, 'IP_BANNED');
    assert.equal((await request('/api/auth/register', { body: { username: 'ipban_' + suffix, password: pass } })).status, 403);
    const pubOps2 = await request('/api/server-ops');
    assert.equal(pubOps2.data.ops.minClientVersion, 9999);
    assert.equal(pubOps2.data.ops.bannedIps, undefined); // ban list stays admin-only
    const trades = await request('/api/admin/trades?limit=10', { adminKey: 'integration-support-key' });
    assert.equal(trades.status, 200); assert.ok(Array.isArray(trades.data.trades));
    assert.equal((await request('/api/admin/trades')).status, 403);
    const unbanOps = await request('/api/admin/ops', { adminKey: 'integration-admin-key',
      body: { petLimit: 4, aiNormalLimit: 4, aiDiamondLimit: 10, diamondPrice: 30, diamondPriceStep: 20,
        diamondPower: 1.5, dailyRestartEnabled: false, restartHour: 4, restartMinute: 0, overrides: {},
        bannedIps: [], minClientVersion: 0 } });
    assert.equal(unbanOps.data.ops.minClientVersion, 0);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } })).status, 200);
    // v3522 anomaly scan: support read ok, no key 403, shape sane
    const anom = await request('/api/admin/anomalies', { adminKey: 'integration-support-key' });
    assert.equal(anom.status, 200); assert.ok(Array.isArray(anom.data.anomalies));
    assert.ok(anom.data.scannedAccounts >= 1); assert.equal(typeof anom.data.totalAlerts, 'number');
    assert.equal((await request('/api/admin/anomalies')).status, 403);
    // v3525 login logs: failed + successful attempts recorded, support read, no key 403
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'wrong-pass-000' } })).status, 401);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } })).status, 200);
    const llogs = await request('/api/admin/login-logs?limit=50&username=' + encodeURIComponent(user), { adminKey: 'integration-support-key' });
    assert.equal(llogs.status, 200); assert.ok(Array.isArray(llogs.data.logs));
    assert.ok(llogs.data.logs.some(l => l.success === false && l.reason === 'bad_password'));
    assert.ok(llogs.data.logs.some(l => l.success === true && l.reason === 'login'));
    assert.equal((await request('/api/admin/login-logs')).status, 403);
    // v3567 device ban: banned device cannot login/register, list admin-only, unban restores
    const devOps = await request('/api/admin/ops', { adminKey: 'integration-admin-key',
      body: { petLimit: 4, aiNormalLimit: 4, aiDiamondLimit: 10, diamondPrice: 30, diamondPriceStep: 20,
        diamondPower: 1.5, dailyRestartEnabled: false, restartHour: 4, restartMinute: 0, overrides: {},
        bannedDevices: ['dev_testbanned0001'] } });
    assert.equal(devOps.status, 200); assert.deepEqual(devOps.data.ops.bannedDevices, ['dev_testbanned0001']);
    const devLogin = await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789', deviceId: 'dev_testbanned0001' } });
    assert.equal(devLogin.status, 403); assert.equal(devLogin.data.code, 'DEVICE_BANNED');
    assert.equal((await request('/api/auth/register', { body: { username: 'devban_' + suffix, password: pass, deviceId: 'dev_testbanned0001' } })).status, 403);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789', deviceId: 'dev_otherdevice001' } })).status, 200);
    const pubOps3 = await request('/api/server-ops');
    assert.equal(pubOps3.data.ops.bannedDevices, undefined);
    const undevOps = await request('/api/admin/ops', { adminKey: 'integration-admin-key',
      body: { petLimit: 4, aiNormalLimit: 4, aiDiamondLimit: 10, diamondPrice: 30, diamondPriceStep: 20,
        diamondPower: 1.5, dailyRestartEnabled: false, restartHour: 4, restartMinute: 0, overrides: {}, bannedDevices: [] } });
    assert.deepEqual(undevOps.data.ops.bannedDevices, []);
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789', deviceId: 'dev_testbanned0001' } })).status, 200);
    // v3568 login throttle: 12 failures lock that IP+username, correct password gets 429, other user unaffected
    const throttleUser = 'thr_' + suffix;
    assert.equal((await request('/api/auth/register', { body: { username: throttleUser, password: pass } })).status, 201);
    for (let i = 0; i < 12; i++) assert.equal((await request('/api/auth/login', { body: { username: throttleUser, password: 'wrong-' + i } })).status, 401);
    const locked = await request('/api/auth/login', { body: { username: throttleUser, password: pass } });
    assert.equal(locked.status, 429); assert.equal(locked.data.code, 'LOGIN_THROTTLE');
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'gm-reset-789' } })).status, 200);
    const restored = await request('/api/character', { token });
    assert.equal(restored.data.character.characters[0].gold, goldBefore + 100 + 500); // +500 GM adjust v3487
    assert.ok(restored.data.updatedAt > after.data.updatedAt);
    if (postgres) {
      pool = new Pool({ connectionString: postgres, ssl: false });
      const history = await pool.query('SELECT h.data FROM character_save_history h JOIN users u ON u.id=h.user_id WHERE u.username=$1 ORDER BY h.id', [user]);
      assert.deepEqual(history.rows.map(x => x.data.characters[0].gold), [120,612,goldBefore + 100,goldBefore + 100,goldBefore + 600]); // last = snapshot before v3489 grant;
    } else {
      const data = JSON.parse(fs.readFileSync(path.join(dir,'character_save_history.json'),'utf8'));
      assert.deepEqual(Object.values(data)[0].map(x => x.data.characters[0].gold), [120,612,goldBefore + 100,goldBefore + 100,goldBefore + 600]); // last = snapshot before v3489 grant;
    }
  } finally {
    if (socket) socket.ws.terminate();
    if (server) await server.stop();
    if (pool) await pool.end();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('unique character session: same character double-open is replaced (v3597)', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-session-'));
  let server; const socks = [];
  const suffix = Date.now().toString(36);
  try {
    server = await start(dir, postgres);
    const request = (...args) => server.request(...args);
    const reg = await request('/api/auth/register', { body: { username: 'sess_' + suffix, password: 'test-password-123' } });
    assert.equal(reg.status, 201);
    const token = reg.data.token;
    const saved = await request('/api/character', { token, body: { data: roster(2, 612), expectedUpdatedAt: null } });
    assert.equal(saved.status, 200);
    const join = async (name) => {
      const c = socketClient(server.base); socks.push(c);
      await once(c.ws, 'open');
      c.send({ type: 'join', token, name, cls: 'vanguard', mapId: 'town', channel: 1 });
      await c.take('welcome');
      const ok = await c.take('authOk');
      assert.ok(ok.sessionId, 'authOk carries sessionId');
      return { c, sessionId: ok.sessionId };
    };
    const a = await join('銀月奧丁');
    const aClosed = once(a.c.ws, 'close');
    const b = await join('銀月奧丁'); // same character, second connection wins
    const replaced = await a.c.take('sessionReplaced');
    assert.equal(replaced.code, 'SESSION_REPLACED');
    const [closeCode] = await aClosed;
    assert.equal(closeCode, 4001);
    assert.notEqual(a.sessionId, b.sessionId);
    // Replaced tab cannot save over the live session (stale id and no id alike).
    const staleSave = await request('/api/character', { token, body: { data: roster(2, 9999), expectedUpdatedAt: saved.data.updatedAt, sessionId: a.sessionId, activeCharName: '銀月奧丁' } });
    assert.equal(staleSave.status, 409); assert.equal(staleSave.data.code, 'SESSION_REPLACED');
    const noIdSave = await request('/api/character', { token, body: { data: roster(2, 9999), expectedUpdatedAt: saved.data.updatedAt } });
    assert.equal(noIdSave.status, 409); assert.equal(noIdSave.data.code, 'SESSION_REPLACED');
    // v3612/v3633 roster bypass: omitting activeCharName and pointing save
    // at an alt carries the live character in characters[]; the save lands
    // for the alt but the live character is merge-protected from cloud.
    const bypassData = roster(2, 8888); bypassData.save = bypassData.characters[1];
    const bypassSave = await request('/api/character', { token, body: { data: bypassData, expectedUpdatedAt: saved.data.updatedAt } });
    assert.equal(bypassSave.status, 200, 'alt save lands with merge-protect (v3633)');
    const afterStale = await request('/api/character', { token });
    assert.equal(afterStale.data.character.characters[0].gold, 612, 'replaced save did not land');
    // Live session saves and plays normally.
    const liveSave = await request('/api/character', { token, body: { data: roster(3, 700), expectedUpdatedAt: afterStale.data.updatedAt, sessionId: b.sessionId, activeCharName: '銀月奧丁' } });
    assert.equal(liveSave.status, 200);
    b.c.send({ type: 'chat', scope: 'map', text: '新連線正常' });
    const chat = await b.c.take('chat', m => m.text === '新連線正常');
    assert.equal(chat.name, '銀月奧丁');
    // A different character of the same account does not kick the live one.
    const alt = await join('星界旅人');
    b.c.send({ type: 'presence', names: ['銀月奧丁'] });
    assert.deepEqual((await b.c.take('presence')).online, ['銀月奧丁']);
    alt.c.ws.close();
    // Clean disconnect releases the session: re-login works, no replacement.
    b.c.ws.close();
    await delay(300);
    const b2 = await join('銀月奧丁');
    b2.c.send({ type: 'presence', names: ['銀月奧丁'] });
    assert.deepEqual((await b2.c.take('presence')).online, ['銀月奧丁']);
    const reloginSave = await request('/api/character', { token, body: { data: roster(3, 701), expectedUpdatedAt: liveSave.data.updatedAt, sessionId: b2.sessionId, activeCharName: '銀月奧丁' } });
    assert.equal(reloginSave.status, 200);
  } finally {
    for (const c of socks) try { c.ws.terminate(); } catch {}
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('immutable characterId migration/forgery + WS roster gate (v3621-v3626)', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-charid-'));
  let server; const socks = [];
  const suffix = Date.now().toString(36);
  try {
    server = await start(dir, postgres);
    const request = (...args) => server.request(...args);
    const reg = await request('/api/auth/register', { body: { username: 'cid_' + suffix, password: 'test-password-123' } });
    assert.equal(reg.status, 201);
    const token = reg.data.token;
    const saved = await request('/api/character', { token, body: { data: roster(2, 612), expectedUpdatedAt: null } });
    assert.equal(saved.status, 200);
    assert.equal(saved.data.characterIds.length, 2, 'server assigns characterIds');
    const [idMain, idAlt] = saved.data.characterIds.map(x => x.characterId);
    assert.match(idMain, /^char_[0-9a-f]{16,}$/); assert.notEqual(idMain, idAlt);
    // Forged/changed id is reverted to the server-owned one.
    const forged = roster(2, 613); forged.characters[0].characterId = 'char_000000000000000000000000';
    forged.characters[1].characterId = idMain; // duplicate claim also re-issued/reverted
    const forgedSave = await request('/api/character', { token, body: { data: forged, expectedUpdatedAt: saved.data.updatedAt } });
    assert.equal(forgedSave.status, 200);
    assert.equal(forgedSave.data.characterIds[0].characterId, idMain, 'forged id reverted');
    assert.equal(forgedSave.data.characterIds[1].characterId, idAlt, 'duplicate id claim reverted');
    const join = async (name) => {
      const c = socketClient(server.base); socks.push(c);
      await once(c.ws, 'open');
      c.send({ type: 'join', token, name, cls: 'vanguard', mapId: 'town', channel: 1 });
      c.send({ type: 'chat', scope: 'map', text: '進場立即封包' }); // v3627 regression: packets during identity lookup must not false-kick
      c.send({ type: 'move', gx: 19, gy: 18, mapId: 'town' });
      await c.take('welcome');
      const ok = await c.take('authOk');
      await delay(300);
      assert.equal(c.has('sessionReplaced'), false, 'single-tab entry is never self-kicked (v3627)');
      return { c, sessionId: ok.sessionId, characterId: ok.characterId };
    };
    const main = await join('銀月奧丁');
    assert.equal(main.characterId, idMain, 'authOk carries immutable characterId');
    const alt = await join('星界旅人');
    assert.equal(alt.characterId, idAlt);
    // v3633: WS roster save from the alt lands for the alt while the
    // actively-played main is merge-protected from the cloud copy.
    const cur = await request('/api/character', { token });
    alt.c.send({ type: 'save_char', data: roster(2, 9999), expectedUpdatedAt: cur.data.updatedAt });
    const merged = await alt.c.take('charSaved');
    assert.ok(merged.updatedAt, 'alt WS save lands with merge-protect (v3633)');
    const after = await request('/api/character', { token });
    assert.equal(after.data.character.characters[0].gold, 613, 'live main progress untouched');
    // Once main disconnects, the alt save lands normally.
    main.c.ws.close(); await delay(300);
    alt.c.send({ type: 'save_char', data: roster(2, 700), expectedUpdatedAt: after.data.updatedAt });
    const okSave = await alt.c.take('charSaved');
    assert.equal(okSave.characterId, idAlt);
    const final = await request('/api/character', { token });
    assert.equal(final.data.character.characters[0].gold, 700);
    assert.equal(final.data.character.characters[0].characterId, idMain, 'id stable across saves');
  } finally {
    for (const c of socks) try { c.ws.terminate(); } catch {}
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('server-authoritative appearance sync (v3630-v3632)', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-appear-'));
  let server; const socks = [];
  const suffix = Date.now().toString(36);
  try {
    server = await start(dir, postgres);
    const request = (...args) => server.request(...args);
    const reg = await request('/api/auth/register', { body: { username: 'ap_' + suffix, password: 'test-password-123' } });
    assert.equal(reg.status, 201);
    const data = roster(3, 500);
    Object.assign(data.characters[0], { gender: 'f', hairStyle: 'twin', hairColor: '#38bdf8', eyeColor: '#c084fc', heightScale: 1.1, widthScale: 0.9, equip: { weapon: { weaponType: 'sword', rarity: 'epic' } } });
    data.save = data.characters[0];
    const saved = await request('/api/character', { token: reg.data.token, body: { data, expectedUpdatedAt: null } });
    assert.equal(saved.status, 200);
    // Observer joins first (unauthenticated guest view of the room).
    const obs = socketClient(server.base); socks.push(obs);
    await once(obs.ws, 'open');
    obs.send({ type: 'join', name: '觀察者', cls: 'mage', mapId: 'town', channel: 1 });
    await obs.take('welcome');
    // Player claims mage/male/huge in join; cloud save must win.
    const c = socketClient(server.base); socks.push(c);
    await once(c.ws, 'open');
    c.send({ type: 'join', token: reg.data.token, name: '銀月奧丁', cls: 'mage', gender: 'm', heightScale: 9, widthScale: 9, mapId: 'town', channel: 1 });
    await c.take('welcome'); c.sessionId = (await c.take('authOk')).sessionId;
    const joined = await obs.take('playerJoin', m => m.player && m.player.name === '銀月奧丁');
    assert.equal(joined.player.cls, 'vanguard', 'class from cloud save, not join claim');
    assert.equal(joined.player.gender, 'f');
    assert.equal(joined.player.hairStyle, 'twin');
    assert.equal(joined.player.heightScale, 1.1);
    assert.equal(joined.player.widthScale, 0.9);
    assert.equal(joined.player.weaponType, 'sword');
    // Move cannot impersonate another class; epic weapon rarity now syncs.
    c.send({ type: 'move', gx: 19, gy: 18, mapId: 'town', cls: 'mage', weaponIcon: '🗡️', weaponRarity: 'epic', weaponType: 'sword' });
    const upd = await obs.take('playerUpdate', m => m.player && m.player.name === '銀月奧丁' && m.player.weaponRarity === 'epic');
    assert.equal(upd.player.cls, 'vanguard', 'move cannot change authenticated class');
    assert.equal(upd.player.gender, 'f');
  } finally {
    for (const c of socks) try { c.ws.terminate(); } catch {}
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});


test('hurt/death/revive action sync with separate throttles (v3638-v3639)', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-act-'));
  let server; const socks = [];
  try {
    server = await start(dir, postgres);
    const obs = socketClient(server.base); socks.push(obs);
    await once(obs.ws, 'open');
    obs.send({ type: 'join', name: '動作觀察', cls: 'mage', mapId: 'town', channel: 1 });
    await obs.take('welcome');
    const c = socketClient(server.base); socks.push(c);
    await once(c.ws, 'open');
    c.send({ type: 'join', name: '動作主角', cls: 'vanguard', mapId: 'town', channel: 1 });
    await c.take('welcome');
    await obs.take('playerJoin', m => m.player && m.player.name === '動作主角');
    // cast then hurt immediately: separate throttles, neither is swallowed
    c.send({ type: 'action', kind: 'cast', color: '#c084fc' });
    c.send({ type: 'action', kind: 'hurt' });
    const cast = await obs.take('playerAction', m => m.kind === 'cast');
    assert.equal(cast.color, '#c084fc');
    await obs.take('playerAction', m => m.kind === 'hurt');
    c.send({ type: 'action', kind: 'death' });
    await obs.take('playerAction', m => m.kind === 'death');
    await delay(950);
    c.send({ type: 'action', kind: 'revive' });
    await obs.take('playerAction', m => m.kind === 'revive');
    // unknown kind falls back to swing, never broadcast verbatim
    await delay(150);
    c.send({ type: 'action', kind: 'bogus-kind' });
    const fb = await obs.take('playerAction');
    assert.equal(fb.kind, 'swing');
  } finally {
    for (const c of socks) try { c.ws.terminate(); } catch {}
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('world boss kill settlement: spawn, shield phases, reward (v3653)', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-wb-'));
  let server; const socks = [];
  const suffix = Date.now().toString(36);
  try {
    server = await start(dir, postgres);
    const request = (...args) => server.request(...args);
    const reg = await request('/api/auth/register', { body: { username: 'wb_' + suffix, password: 'test-password-123' } });
    assert.equal(reg.status, 201);
    const saved = await request('/api/character', { token: reg.data.token, body: { data: roster(250, 500), expectedUpdatedAt: null } });
    assert.equal(saved.status, 200);
    const c = socketClient(server.base); socks.push(c);
    await once(c.ws, 'open');
    c.send({ type: 'join', token: reg.data.token, name: '銀月奧丁', cls: 'vanguard', mapId: 'town', channel: 1 });
    await c.take('welcome'); c.sessionId = (await c.take('authOk')).sessionId;
    const spawn = await request('/api/admin/worldboss/spawn', { adminKey: 'integration-admin-key', body: {} });
    assert.equal(spawn.status, 200);
    assert.equal(spawn.data.worldBoss.active, true);
    const maxHp = spawn.data.worldBoss.maxHp;
    assert.ok(maxHp >= 400000 && maxHp <= 1000000, 'killable hp pool: ' + maxHp);
    // Lv.250 damage cap is 500+250^2*20; hit every 130ms (server limit 120ms)
    // until defeated: hp + two 10% phase shields must all drain, never stick.
    let lastHp = maxHp, sawShield = false, reward = null;
    for (let i = 0; i < 220 && !reward; i++) {
      c.send({ type: 'worldboss_hit', dmg: 100000, isCrit: false });
      await delay(135);
      if (c.has('worldBossReward')) reward = await c.take('worldBossReward');
      if (i % 8 === 7 && !reward) {
        const h = await request('/health');
        if (h.data.worldBoss && h.data.worldBoss.active) {
          if (h.data.worldBoss.shield > 0) sawShield = true;
          assert.ok(h.data.worldBoss.hp <= lastHp, 'world boss hp never rises');
          lastHp = h.data.worldBoss.hp;
        }
      }
    }
    assert.ok(reward, 'world boss defeated and reward settled');
    assert.equal(reward.rank, 1);
    assert.ok(reward.exp > 0 && reward.gold > 0 && reward.fragments >= 5);
    const end = await c.take('worldBossEnd');
    assert.equal(end.result.defeated, true);
    const h2 = await request('/health');
    assert.equal(h2.data.worldBoss.active, false);
  } finally {
    for (const c of socks) try { c.ws.terminate(); } catch {}
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('world boss same character reconnect/dual-login merges into one row, reward once (v3746)', { timeout: 90000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-wbdup-'));
  let server; const socks = [];
  const suffix = Date.now().toString(36);
  const join = async (name) => {
    const c = socketClient(server.base); socks.push(c);
    await once(c.ws, 'open');
    c.send({ type: 'join', token: join.token, name, cls: 'vanguard', mapId: 'town', channel: 1 });
    await c.take('welcome'); c.sessionId = (await c.take('authOk')).sessionId;
    return c;
  };
  const hit = async (c) => { c.send({ type: 'worldboss_hit', dmg: 100000, isCrit: false }); await delay(150); };
  try {
    server = await start(dir, postgres);
    const request = (...args) => server.request(...args);
    const reg = await request('/api/auth/register', { body: { username: 'wbdup_' + suffix, password: 'test-password-123' } });
    assert.equal(reg.status, 201);
    join.token = reg.data.token;
    const saved = await request('/api/character', { token: join.token, body: { data: roster(250, 500), expectedUpdatedAt: null } });
    assert.equal(saved.status, 200);
    const spawn = await request('/api/admin/worldboss/spawn', { adminKey: 'integration-admin-key', body: {} });
    assert.equal(spawn.status, 200);
    assert.equal(spawn.data.worldBoss.active, true);

    // first connection hits, then disconnects (logout/reconnect path)
    const c1 = await join('銀月奧丁');
    await hit(c1); await hit(c1);
    c1.ws.terminate(); await delay(300);

    // reconnect as the same character: still one participant / one row
    const c2 = await join('銀月奧丁');
    await hit(c2);
    let wb = (await request('/api/worldboss')).data.worldBoss;
    assert.equal(wb.participants, 1, 'unique participant after reconnect');
    assert.equal(wb.leaderboard.length, 1, 'one leaderboard row after reconnect');
    assert.ok(wb.leaderboard[0].dmg >= 200000, 'damage merged across connections: ' + wb.leaderboard[0].dmg);

    // dual login: newest connection replaces c2, damage still merges
    const c3 = await join('銀月奧丁');
    await hit(c3);
    wb = (await request('/api/worldboss')).data.worldBoss;
    assert.equal(wb.participants, 1, 'unique participant after dual login');
    assert.equal(wb.leaderboard.length, 1, 'one leaderboard row after dual login');

    // alt character is a separate participant
    const alt = await join('星界旅人');
    alt.send({ type: 'worldboss_hit', dmg: 1000, isCrit: false }); await delay(200);
    wb = (await request('/api/worldboss')).data.worldBoss;
    assert.equal(wb.participants, 2, 'alt counts separately');
    assert.equal(new Set(wb.leaderboard.map(r => r.name)).size, wb.leaderboard.length, 'no duplicate names');

    // kill the boss from c3; each character rewarded exactly once
    let reward = null;
    for (let i = 0; i < 220 && !reward; i++) {
      c3.send({ type: 'worldboss_hit', dmg: 100000, isCrit: false });
      await delay(135);
      if (c3.has('worldBossReward')) reward = await c3.take('worldBossReward');
    }
    assert.ok(reward, 'main character rewarded');
    assert.equal(reward.rank, 1);
    await delay(600);
    assert.equal(c3.has('worldBossReward'), false, 'no second reward for same character');
    const altReward = await alt.take('worldBossReward');
    assert.equal(altReward.rank, 2);
    const end = await c3.take('worldBossEnd');
    assert.equal(end.result.participants, 2);
    assert.equal(end.result.ranking.length, 2);
  } finally {
    for (const c of socks) try { c.ws.terminate(); } catch {}
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('world boss reward reliable delivery: replay until ack after save (v3747/v3748)', { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-wboff-'));
  let server; const socks = [];
  const suffix = Date.now().toString(36);
  const join = async (name) => {
    const c = socketClient(server.base); socks.push(c);
    await once(c.ws, 'open');
    c.send({ type: 'join', token: join.token, name, cls: 'vanguard', mapId: 'town', channel: 1 });
    await c.take('welcome'); c.sessionId = (await c.take('authOk')).sessionId;
    return c;
  };
  process.env.WB_REWARD_RETRY_MS = '1500'; // v3748 timeout replay observable in-test
  try {
    server = await start(dir, postgres);
    const request = (...args) => server.request(...args);
    const reg = await request('/api/auth/register', { body: { username: 'wboff_' + suffix, password: 'test-password-123' } });
    assert.equal(reg.status, 201);
    join.token = reg.data.token;
    const saved = await request('/api/character', { token: join.token, body: { data: roster(250, 500), expectedUpdatedAt: null } });
    assert.equal(saved.status, 200);
    const spawn = await request('/api/admin/worldboss/spawn', { adminKey: 'integration-admin-key', body: {} });
    assert.equal(spawn.status, 200);

    // dual login, two different characters of one account: separate rows
    const main = await join('銀月奧丁');
    const alt = await join('星界旅人');
    alt.send({ type: 'worldboss_hit', dmg: 1000, isCrit: false }); await delay(200);
    main.send({ type: 'worldboss_hit', dmg: 100000, isCrit: false }); await delay(200);
    let wb = (await request('/api/worldboss')).data.worldBoss;
    assert.equal(wb.participants, 2, 'two characters count separately');

    // alt disconnects before the kill; main finishes the boss
    alt.ws.terminate(); await delay(300);
    let reward = null;
    for (let i = 0; i < 220 && !reward; i++) {
      main.send({ type: 'worldboss_hit', dmg: 100000, isCrit: false });
      await delay(135);
      if (main.has('worldBossReward')) reward = await main.take('worldBossReward');
    }
    assert.ok(reward, 'online main rewarded');
    assert.equal(reward.rank, 1);
    assert.ok(reward.rewardId, 'online reward carries persistent unique key');
    main.send({ type: 'wb_reward_ack', rewardId: reward.rewardId }); // client saved, then ack
    await delay(800); // offline queue write settles

    // main relogging must not claim the alt character's reward
    main.ws.terminate(); await delay(300);
    const main2 = await join('銀月奧丁');
    await delay(500);
    assert.equal(main2.has('worldBossReward'), false, 'other character cannot claim offline reward');

    // alt relogs: offline reward delivered; no ack yet (save not confirmed)
    const alt2 = await join('星界旅人');
    const off = await alt2.take('worldBossReward');
    assert.equal(off.rank, 2);
    assert.equal(off.offline, true);
    assert.ok(off.rewardId, 'offline reward carries persistent unique key');
    assert.ok(off.exp > 0 && off.gold > 0, 'offline reward carries exp/gold');
    // timeout replay while still connected and unacked: same key, client credits once
    const replay = await alt2.take('worldBossReward');
    assert.equal(replay.rewardId, off.rewardId, 'timeout replay uses same unique key');
    // disconnect without ack, then server restart: reward must survive and replay
    alt2.ws.terminate(); await delay(300);
    await server.stop();
    server = await start(dir, postgres);
    const alt3 = await join('星界旅人');
    const off2 = await alt3.take('worldBossReward');
    assert.equal(off2.rewardId, off.rewardId, 'unacked reward replayed after restart');
    // client credits, persists the key in the actual save, then acks
    const cur = await request('/api/character', { token: join.token });
    const data = cur.data.character;
    const altChar = data.characters.find(c => c.name === '星界旅人');
    altChar.wbRewardIds = [off.rewardId];
    altChar.gold = (altChar.gold || 0) + off.gold;
    data.save = altChar; data.activeCharSlot = 1; // real client: save points at the active character
    const saved2 = await request('/api/character', { token: join.token, body: { data, expectedUpdatedAt: cur.data.updatedAt, sessionId: alt3.sessionId, activeCharName: '星界旅人' } }); // v3748 real client saves with its char session
    assert.equal(saved2.status, 200, JSON.stringify(saved2.data));
    const verify = await request('/api/character', { token: join.token });
    assert.deepEqual(verify.data.character.characters.find(c => c.name === '星界旅人').wbRewardIds, [off.rewardId], 'reward key persisted in save');
    alt3.send({ type: 'wb_reward_ack', rewardId: off.rewardId });
    await delay(500);
    alt3.ws.terminate(); await delay(300);
    const alt4 = await join('星界旅人');
    await delay(2000); // past one retry interval
    assert.equal(alt4.has('worldBossReward'), false, 'acked reward not redelivered');
  } finally {
    delete process.env.WB_REWARD_RETRY_MS;
    for (const c of socks) try { c.ws.terminate(); } catch {}
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('token revocation persists across restart (v3754)', { timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-revoke-'));
  const user = 'revoke_' + Date.now().toString(36);
  let server;
  try {
    server = await start(dir, postgres);
    let request = (...args) => server.request(...args);
    const register = await request('/api/auth/register', { body: { username: user, password: 'revoke-pass-1' } });
    assert.equal(register.status, 201);
    const oldToken = register.data.token;
    const changed = await request('/api/auth/change-password', { token: oldToken,
      body: { currentPassword: 'revoke-pass-1', newPassword: 'revoke-pass-2' } });
    assert.equal(changed.status, 200);
    const newToken = changed.data.token;
    assert.equal((await request('/api/character', { token: oldToken })).status, 401);
    assert.equal((await request('/api/character', { token: newToken })).status, 200);
    await server.stop();
    server = await start(dir, postgres); // restart: revocation must reload from PG/JSON store
    request = (...args) => server.request(...args);
    assert.equal((await request('/api/character', { token: oldToken })).status, 401, 'old token still revoked after restart');
    assert.equal((await request('/api/character', { token: newToken })).status, 200, 'new token still valid after restart');
    assert.equal((await request('/api/auth/login', { body: { username: user, password: 'revoke-pass-2' } })).status, 200);
  } finally {
    if (server) await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
