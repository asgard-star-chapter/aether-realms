'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const { createStore, resolveMobDifficulty, MOB_DIFFICULTY_PRESETS } = require('./db'); // v3737

const PORT = Number(process.env.PORT || 8080);
const CHANNELS = Math.max(1, Math.min(9, Number(process.env.CHANNELS || 3)));
const MAX_PER_CHANNEL = Math.max(10, Number(process.env.MAX_PER_CHANNEL || process.env.MAX_PER_ROOM || 80));
const CHAT_COOLDOWN_MS = 600;
const MAX_MOBS_PER_ROOM = 120;
const RESPAWN_TICK_MS = 250;
const MAX_BODY_BYTES = 512 * 1024;
const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const ADMIN_KEY = String(process.env.ADMIN_KEY || '').trim();
const GM_KEY = String(process.env.GM_KEY || '').trim(); // v3493 role tier: grant/mute/kick/announce only
const SUPPORT_KEY = String(process.env.SUPPORT_KEY || '').trim(); // v3493 role tier: read-only
// CORS: set ALLOWED_ORIGINS=https://example.com,https://foo to tighten.
// Same-origin and localhost are always allowed; unset keeps '*' for
// backwards compatibility with any legacy cross-origin client.
const ALLOWED_ORIGINS = String(process.env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean);
function corsOrigin(req) {
  const origin = String(req.headers.origin || '');
  if (!origin) return ALLOWED_ORIGINS.length ? '' : '*';
  try {
    const u = new URL(origin);
    if (u.host === String(req.headers.host || '')) return origin;
    if (u.hostname === 'localhost' || u.hostname === '127.0.0.1') return origin;
  } catch { return ''; }
  if (ALLOWED_ORIGINS.includes(origin)) return origin;
  return ALLOWED_ORIGINS.length ? '' : '*';
}
// Trade/auction asset mutations are server-authoritative (db.js *Atomic /
// economyTrade): both sides must be cloud accounts, items/gold are taken
// from the saved roster inside one transaction, and the response carries
// the new save revision so the client versioned save stays in sync.

// === World Boss Schedule Config (Default: every 2 hours on the hour, 30 min window) ===
const WORLD_BOSS_INTERVAL_MS = Math.max(60000, Number(process.env.WORLD_BOSS_INTERVAL_MS || 2 * 60 * 60 * 1000));
const WORLD_BOSS_DURATION_MS = Math.max(60000, Number(process.env.WORLD_BOSS_DURATION_MS || 30 * 60 * 1000));
const WORLD_BOSS_WARN_MS = 5 * 60 * 1000;
const WORLD_BOSS_POOL = [ // v3650 hp tuned to real player dps (was 4.6M-7.5M, unkillable in window)
  { type: 'genesisdragon', name: '蒼穹星龍・艾瑟瑞斯', lv: 180, maxHp: 720000, exp: 180000, gold: 120000, faith: 800, mapId: 'genesis' },
  { type: 'chaoslord',     name: '混沌主宰・阿薩托斯', lv: 195, maxHp: 900000, exp: 210000, gold: 150000, faith: 950, mapId: 'chaosrift' },
  { type: 'solartitan',    name: '烈陽泰坦・赫利俄斯', lv: 170, maxHp: 620000, exp: 160000, gold: 110000, faith: 700, mapId: 'solarforge' },
  { type: 'eternaldragon', name: '永恆古龍・克洛諾斯', lv: 160, maxHp: 540000, exp: 145000, gold: 95000,  faith: 620, mapId: 'dawncrest' },
];
let worldBossIdx = 0;

const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const SECRET_FILE = path.join(DATA_DIR, '.secret');
// Public deployment must be explicit and durable: a generated secret or JSON
// files on an ephemeral host would log everyone out / lose saves on restart.
// Local development (no NODE_ENV=production / RENDER / REQUIRE_PUBLIC_CONFIG)
// keeps the zero-config JSON behaviour.
const PUBLIC_DEPLOYMENT = process.env.NODE_ENV === 'production'
  || process.env.RENDER === 'true'
  || process.env.REQUIRE_PUBLIC_CONFIG === '1';
if (PUBLIC_DEPLOYMENT && !String(process.env.DATABASE_URL || '').trim()) {
  console.error('[Aether Realms] DATABASE_URL is required in public deployment mode; refusing to start with ephemeral JSON storage.');
  process.exit(1);
}
if (PUBLIC_DEPLOYMENT && !String(process.env.AUTH_SECRET || '').trim()) {
  console.error('[Aether Realms] AUTH_SECRET is required in public deployment mode; set a stable secret in the hosting platform.');
  process.exit(1);
}

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
let AUTH_SECRET = process.env.AUTH_SECRET || '';
if (!AUTH_SECRET) {
  console.warn('[Aether Realms] AUTH_SECRET not set: using a local development secret file. Do not use this for a public server.');
  if (fs.existsSync(SECRET_FILE)) AUTH_SECRET = fs.readFileSync(SECRET_FILE, 'utf8').trim();
  else {
    AUTH_SECRET = crypto.randomBytes(32).toString('hex');
    try { fs.writeFileSync(SECRET_FILE, AUTH_SECRET, { mode: 0o600 }); } catch {}
  }
}
if (!PUBLIC_DEPLOYMENT && !String(process.env.DATABASE_URL || '').trim()) {
  console.warn('[Aether Realms] DATABASE_URL not set: using local JSON storage for development only.');
}

const db = createStore(DATA_DIR);

// v3506 GM global rates (exp/gold/drop/faith): server-authoritative, persisted,
// scheduled window, broadcast live so online players see/feel it immediately.
let serverRatesConfig = { exp: 1, gold: 1, drop: 1, faith: 1, label: '', startsAt: 0, endsAt: 0, updatedAt: 0 };
// v3737 GM monster difficulty: server-authoritative, persisted, broadcast live.
// Applies to newly spawned/respawned monsters only; rewards/CD/speed untouched.
let serverMobDifficulty = { global: { hp: 1, atk: 1, def: 1 }, maps: {}, types: {}, mobs: {}, updatedAt: 0 };
function mobDifficultyFor(mapId, type, uid) { return resolveMobDifficulty(serverMobDifficulty, { mapId, type, uid }); }
function refreshMobDifficultyOnRespawn(m, mapId) { // v3737 newborn takes current config
  const d = mobDifficultyFor(mapId || m.mapId || '', m.type, m.uid);
  m.diff = { hp: d.hp, atk: d.atk, def: d.def };
  if (m.baseHp > 0) m.maxHp = Math.max(1, Math.round(m.baseHp * d.hp)); // v3738 server + seed mobs both carry baseHp
  return d;
}
function effectiveRates(now = Date.now()) {
  const c = serverRatesConfig;
  const active = (!c.startsAt || now >= c.startsAt) && (!c.endsAt || now < c.endsAt);
  return active ? { exp: c.exp, gold: c.gold, drop: c.drop, faith: c.faith }
    : { exp: 1, gold: 1, drop: 1, faith: 1 };
}
function publicRatesState(now = Date.now()) {
  const c = serverRatesConfig;
  return { config: { ...c }, effective: effectiveRates(now),
    active: (!c.startsAt || now >= c.startsAt) && (!c.endsAt || now < c.endsAt),
    upcoming: !!(c.startsAt && now < c.startsAt), serverNow: now };
}
function ratesText(r) {
  return `經驗×${r.exp}、金幣×${r.gold}、掉寶×${r.drop}、信仰×${r.faith}`;
}
function broadcastRates(announce) {
  const state = publicRatesState();
  broadcastAll({ type: 'serverRates', rates: state });
  if (announce) broadcastAll({ type: 'chat', scope: 'system', name: '📢 系統公告', from: '📢 系統公告',
    text: announce, at: Date.now() });
  return state;
}
let _ratesSig = '';
const ratesTimer = setInterval(() => { // schedule start/end transitions go live without restart
  const sig = JSON.stringify(effectiveRates()) + '|' + publicRatesState().active;
  if (_ratesSig && sig !== _ratesSig) {
    const st = publicRatesState();
    broadcastRates(st.active
      ? `🎉 全服倍率活動${st.config.label ? '【' + st.config.label + '】' : ''}開始：${ratesText(st.effective)}${st.config.endsAt ? '，至 ' + new Date(st.config.endsAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) : ''}！`
      : '全服倍率活動已結束，經驗／金幣／掉寶／信仰恢復 ×1。');
  }
  _ratesSig = sig;
}, 15000);
if (ratesTimer.unref) ratesTimer.unref();
// v3509 GM ops: pet/AI limits (global + per-player override), diamond AI price/power,
// daily restart schedule. Persisted in server_settings, broadcast live.
let serverOpsConfig = { petLimit: 4, aiNormalLimit: 4, aiDiamondLimit: 10, diamondPrice: 30,
  diamondPriceStep: 20, diamondPower: 1.5, guardianNormalLimit: 1, guardianDiamondLimit: 8, // v3554
  guardianDiamondPrice: 30, guardianDiamondPriceStep: 20, guardianDiamondPower: 1.5, // v3554
  zodiacPassPrice: 60, zodiacPassMinutes: 60, // v3555
  dailyRestartEnabled: false, restartHour: 4, restartMinute: 0,
  overrides: {}, maintenanceEnabled: false, maintenanceMessage: '伺服器維護中，請稍後再登入。',
  maintenanceWhitelist: [], chatFilterWords: [], updatedAt: 0 }; // v3512 v3513
function clientIp(req) { // v3519 behind Render proxy: first x-forwarded-for hop
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return (fwd || String(req.socket?.remoteAddress || '')).replace(/^::ffff:/, '').toLowerCase().slice(0, 45);
}
function ipBanned(req) { // v3519 GM IP ban blocks register/login
  const list = serverOpsConfig.bannedIps || [];
  return list.length > 0 && list.includes(clientIp(req));
}
function cleanDeviceId(v) { // v3567 client-generated persistent device id (not a hardware fingerprint)
  const s = String(v || '').trim().toLowerCase().slice(0, 64);
  return /^[a-z0-9_-]{8,64}$/.test(s) ? s : '';
}
function deviceBanned(deviceId) { // v3567 GM device ban blocks register/login
  const list = serverOpsConfig.bannedDevices || [];
  return !!deviceId && list.length > 0 && list.includes(deviceId);
}
// v3568 login brute-force throttle: 12 failures per IP+username in 10 min -> 5 min lockout (memory only)
const loginFails = new Map();
function loginThrottleKey(req, username) { return clientIp(req) + '|' + String(username || '').toLowerCase(); }
function loginLockedFor(req, username) {
  const rec = loginFails.get(loginThrottleKey(req, username));
  if (!rec) return 0;
  if (rec.lockedUntil > Date.now()) return Math.ceil((rec.lockedUntil - Date.now()) / 1000);
  if (Date.now() - rec.firstAt > 10 * 60 * 1000) loginFails.delete(loginThrottleKey(req, username));
  return 0;
}
function noteLoginFailure(req, username) {
  const k = loginThrottleKey(req, username); const now = Date.now();
  let rec = loginFails.get(k);
  if (!rec || now - rec.firstAt > 10 * 60 * 1000) rec = { count: 0, firstAt: now, lockedUntil: 0 };
  rec.count++; if (rec.count >= 12) rec.lockedUntil = now + 5 * 60 * 1000;
  loginFails.set(k, rec);
  if (loginFails.size > 5000) { for (const [kk, vv] of loginFails) if (now - vv.firstAt > 10 * 60 * 1000 && vv.lockedUntil < now) loginFails.delete(kk); }
}
function maintenanceBlock(username) { // v3512 GM maintenance mode (whitelist may still log in)
  const c = serverOpsConfig;
  if (!c.maintenanceEnabled) return null;
  if (username && (c.maintenanceWhitelist || []).includes(String(username).toLowerCase())) return null;
  return c.maintenanceMessage || '伺服器維護中，請稍後再登入。';
}
function filterChatText(text) { // v3513 GM keyword filter: mask configured words, case-insensitive
  let out = String(text || '');
  for (const w of (serverOpsConfig.chatFilterWords || [])) {
    if (!w) continue;
    out = out.replace(new RegExp(w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '***');
  }
  return out;
}
function effectiveOpsFor(username) {
  const c = serverOpsConfig;
  const o = (username && c.overrides && c.overrides[String(username).toLowerCase()]) || {};
  return { petLimit: o.petLimit ?? c.petLimit, aiNormalLimit: o.aiNormalLimit ?? c.aiNormalLimit,
    aiDiamondLimit: o.aiDiamondLimit ?? c.aiDiamondLimit, diamondPrice: c.diamondPrice,
    diamondPriceStep: c.diamondPriceStep, diamondPower: c.diamondPower,
    guardianNormalLimit: o.guardianNormalLimit ?? c.guardianNormalLimit ?? 1, // v3554
    guardianDiamondLimit: o.guardianDiamondLimit ?? c.guardianDiamondLimit ?? 8,
    guardianDiamondPrice: c.guardianDiamondPrice ?? 30, guardianDiamondPriceStep: c.guardianDiamondPriceStep ?? 20,
    guardianDiamondPower: c.guardianDiamondPower ?? 1.5,
    zodiacPassPrice: c.zodiacPassPrice ?? 60, zodiacPassMinutes: c.zodiacPassMinutes ?? 60, // v3555
    dailyRestartEnabled: c.dailyRestartEnabled, restartHour: c.restartHour, restartMinute: c.restartMinute,
    maintenanceEnabled: !!c.maintenanceEnabled, maintenanceMessage: c.maintenanceMessage || '', // v3512 (whitelist/filter/ban lists stay admin-only)
    minClientVersion: c.minClientVersion || 0, // v3521 forced-update floor
    override: Object.keys(o).length > 0, updatedAt: c.updatedAt };
}
function broadcastOps(announce) {
  for (const p of players.values()) send(p.ws, { type: 'serverOps', ops: effectiveOpsFor(p.username) });
  if (announce) broadcastAll({ type: 'chat', scope: 'system', name: '📢 系統公告', from: '📢 系統公告', text: announce, at: Date.now() });
}
// v3510 immediate restart: countdown announcements + client auto-save, then exit (Render restarts).
let pendingRestart = null; // { at, timers: [] }
function scheduleRestart(delaySec, message) {
  cancelRestart(false);
  const at = Date.now() + delaySec * 1000;
  const timers = [];
  const announce = (left) => {
    const text = `【伺服器重啟】${message || '伺服器將重新啟動'}，${left} 秒後重啟，請立即存檔（系統已自動存檔），重啟後重新登入即可。`;
    broadcastAll({ type: 'serverRestart', at, leftSec: left, text });
    broadcastAll({ type: 'chat', scope: 'system', name: '📢 系統公告', from: '📢 系統公告', text, at: Date.now() });
  };
  announce(delaySec);
  for (const left of [60, 30, 10, 5]) if (delaySec > left) timers.push(setTimeout(() => announce(left), (delaySec - left) * 1000));
  timers.push(setTimeout(() => {
    broadcastAll({ type: 'serverRestart', at, leftSec: 0, text: '【伺服器重啟】現在重新啟動，請稍候重新登入。' });
    console.log('[maintenance] GM immediate restart');
    setTimeout(() => process.exit(1), 800); // v3784 non-zero: Railway on-failure policy only restarts on failure; clean exit(0) left prod 404
  }, delaySec * 1000));
  timers.forEach(t => { if (t.unref) t.unref(); });
  pendingRestart = { at, timers };
  return at;
}
function cancelRestart(announce = true) {
  if (!pendingRestart) return false;
  pendingRestart.timers.forEach(clearTimeout);
  pendingRestart = null;
  if (announce) broadcastAll({ type: 'chat', scope: 'system', name: '📢 系統公告', from: '📢 系統公告',
    text: '【伺服器重啟】已取消原定重啟，可繼續遊玩。', at: Date.now() });
  return true;
}
function rollDropCount(baseProb, mult) { // v3506 expected drops scale with drop rate, capped at 2
  if (!(mult > 0) || !(baseProb > 0)) return 0;
  let n = Math.random() < Math.min(1, baseProb * mult) ? 1 : 0;
  if (mult > 1 && Math.random() < Math.min(1, baseProb * (mult - 1))) n++;
  return n;
}

// === Auth & Crypto Helpers ===
function hashPassword(password, salt) {
  return crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function verifyPassword(password, salt, expectedHex) {
  try {
    const a = Buffer.from(hashPassword(password, salt), 'hex');
    const b = Buffer.from(expectedHex, 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch { return false; }
}
const tokenRevokedBefore = new Map(); // v3751 uid -> ms; v3754 persisted via db (token_revocations), loaded at startup
async function revokeTokens(userId, at) { // v3754 memory + durable store, so restart cannot revive old tokens
  const ts = at || (Date.now() + 1);
  if ((tokenRevokedBefore.get(String(userId)) || 0) < ts) tokenRevokedBefore.set(String(userId), ts);
  await db.setTokenRevokedBefore(String(userId), ts);
  return ts;
}
function makeToken(user, iatOverride) {
  const payload = Buffer.from(JSON.stringify({ uid: user.id, un: user.username, iat: iatOverride || Date.now(), exp: Date.now() + TOKEN_TTL_MS })).toString('base64url');
  const sig = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}
function verifyToken(token) {
  try {
    if (!token || typeof token !== 'string') return null;
    const parts = token.split('.');
    if (parts.length !== 2) return null;
    const [payload, sig] = parts;
    const expected = crypto.createHmac('sha256', AUTH_SECRET).update(payload).digest('base64url');
    const a = Buffer.from(sig), b = Buffer.from(expected);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data || !data.uid || !data.exp || Date.now() > data.exp) return null;
    const revokedBefore = tokenRevokedBefore.get(data.uid) || 0; // v3751
    if (revokedBefore && (!data.iat || data.iat < revokedBefore)) return null;
    return data;
  } catch { return null; }
}
function normalizeUsername(raw) { return String(raw || '').trim().slice(0, 20); }
function isValidUsername(u) { return u.length >= 2 && u.length <= 20 && /^[A-Za-z0-9_\u4e00-\u9fff]+$/.test(u); }

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { reject(new Error('PAYLOAD_TOO_LARGE')); req.destroy(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try { const raw = Buffer.concat(chunks).toString('utf8'); resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(new Error('INVALID_JSON')); }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Admin-Key',
  });
  res.end(JSON.stringify(obj));
}

function getBearerToken(req) {
  const h = String(req.headers.authorization || '');
  return h.toLowerCase().startsWith('bearer ') ? h.slice(7).trim() : '';
}

async function saveCharSafe(userId, data, expectedUpdatedAt, opts = {}) { // v3633 opts: {ownPlayerId, sessionId} for roster merge-protect
  if (!userId || !data || typeof data !== 'object') return null;
  if (JSON.stringify(data).length > MAX_BODY_BYTES - 1024) return null;
  // Character name uniqueness: reject new names already used by another
  // account, or duplicated within this roster beyond what was already saved.
  // Roster saves store characters under `characters` (legacy flat saves are
  // the character itself); reading only `roster` silently disabled this.
  const rosterOf = d => (!d || typeof d !== 'object' ? []
    : Array.isArray(d.characters) ? d.characters
    : Array.isArray(d.roster) ? d.roster
    : (d.name ? [d] : []));
  const nameKey = n => String(n || '').trim().toLowerCase();
  const myNames = rosterOf(data).map(c => String(c && c.name || '').trim()).filter(Boolean);
  if (myNames.length) {
    const prev = await db.getCharacter(userId).catch(() => null);
    const prevCount = new Map();
    for (const c of rosterOf(prev && prev.data)) { const k = nameKey(c && c.name); if (k) prevCount.set(k, (prevCount.get(k) || 0) + 1); }
    const seen = new Map(); const fresh = [];
    for (const n of myNames) { const k = nameKey(n); const c = (seen.get(k) || 0) + 1; seen.set(k, c); if (c > (prevCount.get(k) || 0)) fresh.push(n); }
    for (const n of fresh) {
      const taken = (seen.get(nameKey(n)) > Math.max(1, prevCount.get(nameKey(n)) || 0))
        || await db.isCharacterNameTaken(nameKey(n), userId);
      if (taken) { const e = new Error('NAME_TAKEN'); e.code = 'NAME_TAKEN'; e.charName = n; throw e; }
    }
    // v3564 server-owned economy fields: monthly-card expiry (💎星界貴族 title),
    // diamond guardian slots and zodiac pass are only granted by economySpendAtomic;
    // a client roster save must not forge/extend them. Preserve cloud values per character.
    const prevByName = new Map();
    for (const c of rosterOf(prev && prev.data)) { const k = nameKey(c && c.name); if (k && !prevByName.has(k)) prevByName.set(k, c); }
    // v3621 immutable characterId: server-owned identity per character.
    // Assigned once (migration for legacy saves), preserved across saves;
    // a client-forged/changed/duplicated id is reverted or re-issued, so
    // session ownership keys on accountId+characterId, not just the name.
    const usedCharIds = new Set();
    for (const c of rosterOf(data)) {
      if (!c || typeof c !== 'object') continue;
      const pc = prevByName.get(nameKey(c.name));
      const _prevId = pc && /^char_[0-9a-f]{16,}$/.test(String(pc.characterId || '')) ? pc.characterId : '';
      if (_prevId && !usedCharIds.has(_prevId)) c.characterId = _prevId;
      else { let _nid; do { _nid = 'char_' + crypto.randomBytes(12).toString('hex'); } while (usedCharIds.has(_nid)); c.characterId = _nid; }
      usedCharIds.add(c.characterId);
      const prevUntil = pc && pc.monthlyCard ? Math.max(0, Number(pc.monthlyCard.until) || 0) : 0;
      if (c.monthlyCard && typeof c.monthlyCard === 'object') c.monthlyCard = { until: prevUntil, lastClaim: typeof c.monthlyCard.lastClaim === 'string' ? c.monthlyCard.lastClaim.slice(0, 16) : '' };
      else if (prevUntil) c.monthlyCard = { until: prevUntil, lastClaim: (pc.monthlyCard && pc.monthlyCard.lastClaim) || '' };
      if ('guardianDiamondUnlocked' in c || (pc && pc.guardianDiamondUnlocked)) c.guardianDiamondUnlocked = pc ? Math.max(0, Math.floor(Number(pc.guardianDiamondUnlocked) || 0)) : 0;
      if ('zodiacPassUntil' in c || (pc && pc.zodiacPassUntil)) c.zodiacPassUntil = pc ? Math.max(0, Number(pc.zodiacPassUntil) || 0) : 0;
      // v3589 cumulative diamond spend is server-owned: client cannot forge it;
      // a persisted diamond balance drop vs cloud counts as spend (shop/AI/etc.),
      // economySpendAtomic already counted its own cost so no double count there.
      // v3615 economy receipts are server-owned: a client save must not erase
      // them to replay an old spend requestId and get charged/granted twice.
      if ('economyReceipts' in c || (pc && pc.economyReceipts)) c.economyReceipts = (pc && Array.isArray(pc.economyReceipts)) ? pc.economyReceipts.slice(-20) : [];
      const _prevSpent = pc ? Math.max(0, Math.floor(Number(pc.diamondSpentTotal) || 0)) : 0;
      const _prevDia = pc ? Math.max(0, Math.floor(Number(pc.diamonds) || 0)) : null;
      const _nowDia = Math.max(0, Math.floor(Number(c.diamonds) || 0));
      c.diamondSpentTotal = _prevSpent + (_prevDia === null ? 0 : Math.max(0, _prevDia - _nowDia));
      // v3603 aura save guard: grandfather id is server-owned (captured once from
      // the pre-gate cloud save); a forged auraId/auraColor in a roster save is
      // reverted unless the spend gate or the grandfather right allows it.
      if ('auraId' in c || (pc && pc.auraId)) {
        const _gfId = pc && AURA_BY_ID[pc.auraGrandfatherId] ? pc.auraGrandfatherId : (pc && AURA_BY_ID[pc.auraId] ? pc.auraId : 'none');
        c.auraGrandfatherId = _gfId;
        const _wantColor = AURA_BY_ID[c.auraId] || '';
        if (_wantColor && auraAllowed(_wantColor, c.diamondSpentTotal, AURA_BY_ID[_gfId] || '')) c.auraColor = _wantColor;
        else if (pc && AURA_BY_ID[pc.auraId] && auraAllowed(AURA_BY_ID[pc.auraId], c.diamondSpentTotal, AURA_BY_ID[_gfId] || '')) { c.auraId = pc.auraId; c.auraColor = AURA_BY_ID[pc.auraId]; }
        else { c.auraId = 'none'; c.auraColor = ''; }
      }
    }
    // v3633 roster merge-protect: a character actively played by ANOTHER
    // session of this account is preserved from the cloud copy, so an alt
    // tab can save its own progress without overwriting (or being wholly
    // refused because of) the live character. Same-character stale tabs are
    // still refused by the gate before reaching here.
    if (Array.isArray(data.characters)) {
      for (let i = 0; i < data.characters.length; i++) {
        const c = data.characters[i]; if (!c || !c.name) continue;
        const pc = prevByName.get(nameKey(c.name)); if (!pc) continue;
        const sName = activeCharSessions.get(charSessionKey(userId, c.name));
        const sId = pc.characterId ? activeCharSessions.get(charSessionKeyById(userId, pc.characterId)) : null;
        const other = [sName, sId].find(s => s && s.playerId !== opts.ownPlayerId && String(opts.sessionId || '') !== s.sessionId);
        if (other) data.characters[i] = JSON.parse(JSON.stringify(pc));
      }
      if (data.save && data.save.name) {
        const _sv = data.characters.find(c => c && nameKey(c.name) === nameKey(data.save.name));
        if (_sv) data.save = JSON.parse(JSON.stringify(_sv));
      }
    }
    if (data.save && typeof data.save === 'object') { // v3621 keep active-char copy in sync
      const _sc = rosterOf(data).find(c => c && nameKey(c.name) === nameKey(data.save.name));
      if (_sc) data.save.characterId = _sc.characterId;
    }
  }
  return db.saveCharacter(userId, data, expectedUpdatedAt);
}

// v3603 aura five-color tiers are server-enforced: only the five original
// rotating-ring colors may broadcast, each gated by cumulative diamond spend.
// A color already applied before the diamond gate (cloud save) is grandfathered.
const AURA_TIERS = { '#f472b6': { id: 'rose', need: 1000 }, '#34d399': { id: 'jade', need: 5000 }, '#38bdf8': { id: 'sky', need: 10000 }, '#a78bfa': { id: 'violet', need: 20000 }, '#facc15': { id: 'gold', need: 30000 } };
const AURA_BY_ID = Object.fromEntries(Object.entries(AURA_TIERS).map(([color, t]) => [t.id, color]));
function auraAllowed(color, spent, grandfatherColor) {
  const c = String(color || '').toLowerCase();
  const tier = AURA_TIERS[c];
  if (!tier) return false;
  return Number(spent) >= tier.need || c === String(grandfatherColor || '').toLowerCase();
}

// v3293 verified level: damage caps must not trust client-reported lv.
// Level is read from the account's cloud save (matching character name);
// unsaved/new characters count as Lv.1 until their first save lands.
function rosterCharsOf(d) {
  if (!d || typeof d !== 'object') return [];
  if (Array.isArray(d.characters)) return d.characters;
  if (Array.isArray(d.roster)) return d.roster;
  return d.name ? [d] : [];
}
function verifiedLvFromData(data, name) {
  const chars = rosterCharsOf(data);
  const key = String(name || '').trim().toLowerCase();
  const mine = chars.find(c => String(c && c.name || '').trim().toLowerCase() === key);
  if (!mine) return 1;
  const lv = Number(mine.lv);
  return Number.isFinite(lv) ? Math.max(0, Math.min(250, Math.round(lv))) : 1; // v3705 verified Lv.0 after rebirth
}
async function refreshVerifiedLv(p) {
  if (!p || !p.accountId) return;
  try {
    const rec = await db.getCharacter(p.accountId);
    p.verifiedLv = verifiedLvFromData(rec && rec.data, p.name);
    if (p.lv > p.verifiedLv) p.lv = p.verifiedLv;
    const _mine = rosterCharsOf(rec && rec.data).find(c => String(c && c.name || '').trim().toLowerCase() === String(p.name || '').trim().toLowerCase());
    p.monthlyUntil = _mine && _mine.monthlyCard ? Math.max(0, Number(_mine.monthlyCard.until) || 0) : 0; // v3564 verified monthly expiry
    p.diamondSpentTotal = _mine ? Math.max(0, Math.floor(Number(_mine.diamondSpentTotal) || 0)) : 0; // v3589 verified cumulative spend
    p.characterId = _mine && /^char_[0-9a-f]{16,}$/.test(String(_mine.characterId || '')) ? _mine.characterId : (p.characterId || null); // v3621 immutable identity from cloud save
    p.grandfatherAura = _mine ? (AURA_BY_ID[_mine.auraGrandfatherId] || (AURA_TIERS[String(_mine.auraColor || '').toLowerCase()] ? String(_mine.auraColor).toLowerCase() : '')) : ''; // v3603 retained pre-gate aura
    if (_mine) p.pkProfile = pkProfileFromChar(_mine); // v3708 verified PK profile
    if (_mine) { // v3630 server-authoritative appearance: cloud save decides class/gender/hair/body, join/move claims cannot impersonate
      const _cls = String(_mine.classId || _mine.cls || '');
      if (['vanguard','mage','ranger','cleric','assassin','lancer','berserker','bard','druid'].includes(_cls)) p.cls = _cls;
      p.gender = _mine.gender === 'f' ? 'f' : 'm';
      if (['short','bob','long','ponytail','twin','spiky','bow','cat','crown','wing','none'].includes(_mine.hairStyle)) p.hairStyle = _mine.hairStyle;
      if (/^#[0-9a-f]{6}$/i.test(_mine.hairColor || '')) p.hairColor = _mine.hairColor;
      if (/^#[0-9a-f]{6}$/i.test(_mine.eyeColor || '')) p.eyeColor = _mine.eyeColor;
      p.heightScale = Math.min(1.15, Math.max(0.85, Number(_mine.heightScale) || 1));
      p.widthScale = Math.min(1.2, Math.max(0.85, Number(_mine.widthScale) || 1));
      const _w = _mine.equip && _mine.equip.weapon;
      p.weaponType = _w ? cleanText(_w.weaponType || '', 24) : '';
    }
  } catch { /* keep previous verifiedLv; cap falls back to Lv.1 */ }
}
function damageCapOf(p) {
  const _vl = Number(p && p.verifiedLv);
  const lv = Number.isFinite(_vl) ? Math.max(0, Math.min(250, Math.round(_vl))) : 1; // v3705 Lv.0 cap
  return 500 + lv * lv * 20; // verified-level damage cap (v3293)
}

// v3708 server-authoritative PK settlement: atk/crit/def are recomputed on
// the server from the verified cloud save only. Client-sent dmg/isCrit are
// ignored entirely (previously crit was client-rolled and dmg was trusted
// up to the verified-level cap). Every input is clamped to what a character
// of the verified level could legitimately hold, so a forged save field
// cannot inflate PK damage: stat total budget = base + 4 pts/level + slack,
// each equip field capped like save-protection (100 + itemLv^2*5) with the
// item level itself capped near the character level, totals level-capped.
// Transient multipliers the server cannot verify (buffs, guardian, pet,
// zodiac, mount, passive) are excluded: PK uses the conservative core build.
function pkProfileFromChar(c) {
  const lv = Math.max(0, Math.min(250, Math.round(Number(c && c.lv) || 0)));
  const cls = String((c && (c.classId || c.cls)) || '');
  const num = (v, lo, hi) => Math.max(lo, Math.min(hi, Number(v) || 0));
  const st = (c && c.stats) || {};
  const bs = (c && c.bonusStats) || {};
  const statCap = 40 + lv * 4;
  let str = num(st.str, 0, statCap) + num(bs.str, 0, statCap);
  let intel = num(st.int, 0, statCap) + num(bs.int, 0, statCap);
  let dex = num(st.dex, 0, statCap) + num(bs.dex, 0, statCap);
  let vit = num(st.vit, 0, statCap) + num(bs.con, 0, statCap);
  const budget = 90 + lv * 4; // base sum ~50 + 4/level + job-bonus slack
  const sum = str + intel + dex + vit;
  if (sum > budget) { const k = budget / sum; str *= k; intel *= k; dex *= k; vit *= k; }
  let eqAtk = 0, eqDef = 0, eqCrit = 0, eqStr = 0, eqInt = 0, eqDex = 0, eqVit = 0;
  const equip = (c && (c.equip || c.equipment)) || {};
  for (const it of Object.values(equip)) {
    if (!it || typeof it !== 'object') continue;
    let _ilvRaw = Math.round(Number(it.lv || it.level) || 0); // v3822 legacy items: estimate from creation price like save-protection
    if (!_ilvRaw && Number(it.price) > 0) {
      const _mult = { common: 1, fine: 1.35, uncommon: 1.35, rare: 1.75, epic: 1.9, legend: 2.35, mythic: 2.8 }[it.rarity] || 1;
      const _enh = Math.max(0, Math.min(15, Math.floor(Number(it.enh || it.plus) || 0)));
      _ilvRaw = Math.round(((Number(it.price) / (_mult * Math.pow(1.18, _enh))) - 28) / 16);
    }
    const ilv = Math.max(1, Math.min(lv + 15, _ilvRaw || 1));
    const cap = 100 + ilv * ilv * 5;
    eqAtk += num(it.atk, 0, cap); eqDef += num(it.def, 0, cap);
    eqCrit += num(it.crit, 0, 0.25);
    eqStr += num(it.str, 0, ilv * 2); eqInt += num(it.int, 0, ilv * 2);
    eqDex += num(it.dex, 0, ilv * 2); eqVit += num(it.vit, 0, ilv * 2);
  }
  eqAtk = Math.min(eqAtk, 150 + lv * lv * 1.5);
  eqDef = Math.min(eqDef, 150 + lv * lv * 1.5);
  const eqStatCap = 30 + lv * 3;
  str += Math.min(eqStr, eqStatCap); intel += Math.min(eqInt, eqStatCap);
  dex += Math.min(eqDex, eqStatCap); vit += Math.min(eqVit, eqStatCap);
  const isMag = cls === 'mage' || cls === 'cleric';
  const isDex = cls === 'ranger';
  let atk = (isMag ? intel * 2.6 + str * 0.5 : isDex ? dex * 2.2 + str * 1.1 : str * 2.4 + dex * 0.6) + lv * 3 + eqAtk;
  let def = vit * 1.4 + str * 0.4 + lv * 1.5 + eqDef;
  const rb = Math.max(0, Math.min(10, Math.floor(Number(c && c.rebirth) || 0)));
  atk *= (1 + rb * 0.02); def *= (1 + rb * 0.02);
  atk *= (1 + num(c && c.gems && c.gems.atk, 0, 50) * 0.01);
  atk *= (1 + num(c && c.enchants && c.enchants.weapon, 0, 20) * 0.015);
  const crit = Math.max(0, Math.min(0.75, 0.08 + dex * 0.012 + eqCrit));
  return { lv, atk: Math.max(1, Math.round(atk)), def: Math.max(0, Math.round(def)), crit };
}
function pkProfileOf(p) {
  if (p && p.pkProfile) return p.pkProfile;
  // No verified save seen yet: conservative Lv.1 core build.
  return pkProfileFromChar({ lv: Math.min(1, Number(p && p.verifiedLv) || 1), classId: p && p.cls, stats: { str: 10, int: 4, dex: 6, vit: 10 } });
}
function settlePkHit(attacker, target, rng) {
  const a = pkProfileOf(attacker);
  const t = pkProfileOf(target);
  const isCrit = (rng || Math.random)() < a.crit; // server-rolled, never client-claimed
  const variance = 0.92 + (rng || Math.random)() * 0.16;
  const mitigation = 150 / (150 + t.def); // target verified defense counts
  const raw = a.atk * (isCrit ? 1.6 : 1) * variance * 0.5 * mitigation; // PVP half scaling
  const dmg = Math.max(1, Math.round(Math.min(damageCapOf(attacker) * 0.5, raw)));
  return { dmg, isCrit };
}

// === Core Multiplayer State ===
const players = new Map();
const roomMobs = new Map();
// v3813: kill event ids must be unique across channels, pruned/recreated
// rooms and server restarts (mob uids s_<map>_<n> repeat in every channel
// and per-mob killSeq resets), so mint boot-scoped monotonic ids.
const KILL_BOOT_ID = crypto.randomBytes(6).toString('hex');
let killEventSeq = 0;
function nextKillId() { return 'k_' + KILL_BOOT_ID + '_' + (++killEventSeq); } // v3813
const parties = new Map();
const guilds = new Map(); // name -> {name, leader, members:Set<accountId>, notice, extra}
const pendingGuildInvites = new Map(); // v3198 accountId -> {guildName, fromName, expiresAt}
// v3199 guild expansion helpers
function normalizeGuild(g) {
  if (!g.extra || typeof g.extra !== 'object') g.extra = {};
  const e = g.extra;
  if (!e.info || typeof e.info !== 'object') e.info = {};
  if (!Array.isArray(e.applications)) e.applications = [];
  if (!Array.isArray(e.warehouse)) e.warehouse = [];
  e.exp = Math.max(0, Math.floor(Number(e.exp) || 0));
  e.warehouseGold = Math.max(0, Math.floor(Number(e.warehouseGold) || 0));
  return g;
}
function guildLevel(g) { normalizeGuild(g); return Math.min(20, 1 + Math.floor(Math.sqrt(g.extra.exp / 1000))); }
function guildRoleOf(g, accountId) {
  normalizeGuild(g);
  const info = g.extra.info[accountId];
  if (info && ['leader', 'officer', 'member'].includes(info.role)) return info.role;
  return 'member';
}
function syncGuildMemberInfo(g, p) {
  normalizeGuild(g);
  const prev = g.extra.info[p.accountId] || {};
  g.extra.info[p.accountId] = {
    name: p.name, cls: p.cls, lv: p.lv,
    role: prev.role || (p.name === g.leader ? 'leader' : 'member'),
    contrib: Math.max(0, Math.floor(Number(prev.contrib) || 0)),
    joinedAt: prev.joinedAt || Date.now(),
  };
}
function addGuildMember(g, p) {
  normalizeGuild(g);
  g.members.add(p.accountId);
  syncGuildMemberInfo(g, p);
  g.extra.applications = g.extra.applications.filter(a => a.accountId !== p.accountId);
  db.saveGuild(g).catch(() => {});
}
function guildStateMsg(g, p) {
  if (!g) return { type: 'guildState', guild: null };
  normalizeGuild(g);
  if (p && p.accountId && g.members.has(p.accountId)) syncGuildMemberInfo(g, p);
  const onlineIds = new Set([...players.values()].map(q => q.accountId).filter(Boolean));
  const myRole = p && p.accountId ? guildRoleOf(g, p.accountId) : 'member';
  const memberList = [...g.members].map(aid => {
    const info = g.extra.info[aid] || {};
    return { name: info.name || '成員', cls: info.cls || '', lv: info.lv ?? 1, // v3705
      role: info.role || (info.name === g.leader ? 'leader' : 'member'),
      contrib: Math.max(0, Math.floor(Number(info.contrib) || 0)), online: onlineIds.has(aid) };
  }).sort((a, b) => (b.online - a.online) || (b.contrib - a.contrib));
  return { type: 'guildState', guild: {
    name: g.name, leader: g.leader, members: g.members.size, notice: g.notice || '',
    level: guildLevel(g), exp: g.extra.exp, warehouseGold: g.extra.warehouseGold,
    warehouse: g.extra.warehouse.slice(0, 30), memberList, myRole,
    myContrib: p && p.accountId ? Math.max(0, Math.floor(Number(g.extra.info[p.accountId]?.contrib) || 0)) : 0,
    applications: (myRole === 'leader' || myRole === 'officer')
      ? g.extra.applications.map(a => ({ name: a.name, cls: a.cls, lv: a.lv })) : [],
  } };
}
function notifyGuildMembers(g, exceptId) {
  for (const q of players.values()) if (q.accountId && g.members.has(q.accountId) && q.id !== exceptId) send(q.ws, guildStateMsg(g, q));
}
const stalls = new Map(); // accountId -> {stallName, sellerName} online player stalls (v3074)
// v3597 unique active character session (GPT P0: same character double-open).
// key: accountId + '|' + lowercased character name -> { playerId, sessionId }.
// The newest authenticated join wins; the replaced connection is removed
// from players (so combat/trade/chat/save handlers can no longer reach it),
// notified with sessionReplaced, and closed. HTTP roster saves must carry
// the current sessionId while a session is active for that character.
const activeCharSessions = new Map();
function charSessionKey(accountId, name) { return String(accountId) + '|' + String(name || '').trim().toLowerCase(); }
function charSessionKeyById(accountId, characterId) { return String(accountId) + '|id:' + String(characterId || ''); } // v3621
function removePlayer(p, reason) {
  if (!p || players.get(p.id) !== p) return;
  const tid = playerTrade.get(p.id);
  if (tid) closeTrade(tid, reason || `${p.name} 已離線，交易自動取消`);
  leaveParty(p);
  players.delete(p.id);
  for (const _k of (p.sessionKeys || (p.sessionKey ? [p.sessionKey] : []))) { // v3621 name+id keys
    const cur = activeCharSessions.get(_k);
    if (cur && cur.playerId === p.id) activeCharSessions.delete(_k);
  }
  if (p.accountId && stalls.has(p.accountId) && ![...players.values()].some(q => q.accountId === p.accountId)) stalls.delete(p.accountId);
  broadcastRoom(p.roomKey, { type: 'playerLeave', id: p.id });
  pruneEmptyRoom(p.roomKey);
  broadcastChannels();
}
function claimCharSession(p) {
  if (!p || !p.accountId) return null;
  // v3621 register BOTH the name key and (when known) the immutable
  // characterId key, so a rename/forged-name payload cannot split identity.
  const keys = [charSessionKey(p.accountId, p.name)];
  if (p.characterId) keys.push(charSessionKeyById(p.accountId, p.characterId));
  const prevIds = new Set();
  for (const k of keys) { const prev = activeCharSessions.get(k); if (prev && prev.playerId !== p.id) prevIds.add(prev.playerId); }
  p.sessionKeys = keys;
  p.sessionKey = keys[keys.length - 1];
  p.sessionId = crypto.randomBytes(16).toString('hex');
  for (const k of keys) activeCharSessions.set(k, { playerId: p.id, sessionId: p.sessionId });
  for (const prevId of prevIds) {
    const old = players.get(prevId);
    if (old && old.accountId === p.accountId) {
      old.replaced = true;
      send(old.ws, { type: 'sessionReplaced', code: 'SESSION_REPLACED', message: '此角色已在其他裝置或分頁登入，本連線已結束。同一角色同時只能由一個連線遊玩。' });
      removePlayer(old, `${old.name} 已在其他連線登入，交易自動取消`);
      try { old.ws.close(4001, 'session replaced'); } catch {}
    }
  }
  return p.sessionId;
}
function registerCharIdKey(p) { // v3621 after identity known / first save assigns an id
  if (!p || !p.accountId || !p.characterId || !p.sessionId) return;
  const k = charSessionKeyById(p.accountId, p.characterId);
  const cur = activeCharSessions.get(k);
  if (cur && cur.playerId !== p.id) { // v3627 newest login also wins the id key
    const old = players.get(cur.playerId);
    if (old && old.accountId === p.accountId) {
      old.replaced = true;
      send(old.ws, { type: 'sessionReplaced', code: 'SESSION_REPLACED', message: '此角色已在其他裝置或分頁登入，本連線已結束。同一角色同時只能由一個連線遊玩。' });
      removePlayer(old, `${old.name} 已在其他連線登入，交易自動取消`);
      try { old.ws.close(4001, 'session replaced'); } catch {}
    }
  }
  activeCharSessions.set(k, { playerId: p.id, sessionId: p.sessionId });
  if (!p.sessionKeys) p.sessionKeys = [];
  if (!p.sessionKeys.includes(k)) p.sessionKeys.push(k);
}
function isCurrentCharSession(p) {
  if (!p || p.replaced) return false;
  if (!p.accountId) return true;
  const keys = p.sessionKeys && p.sessionKeys.length ? p.sessionKeys : [charSessionKey(p.accountId, p.name)];
  return keys.some(k => { const cur = activeCharSessions.get(k); return !!cur && cur.playerId === p.id && cur.sessionId === p.sessionId; });
}
// v3624 roster-save gate shared by HTTP + WS, refined v3633: refuse only
// when the saver's ACTIVE character (by name AND characterId) is played by
// another session (stale/replaced tab). Other roster characters played by
// another session are merge-protected inside saveCharSafe instead of
// refusing the whole save, so same-account alts can play side by side.
function rosterSaveBlockedByOtherSession(accountId, data, ownPlayerId, sessionId, activeName, activeId) {
  const name = String(activeName || data?.save?.name || data?.name || '').trim();
  const id = String(activeId || data?.save?.characterId || data?.characterId || '').trim();
  const sessions = [];
  if (name) sessions.push(activeCharSessions.get(charSessionKey(accountId, name)));
  if (/^char_[0-9a-f]{16,}$/.test(id)) sessions.push(activeCharSessions.get(charSessionKeyById(accountId, id)));
  return sessions.some(s => s && s.playerId !== ownPlayerId && String(sessionId || '') !== s.sessionId);
}
const partyRecruits = new Map(); // partyId -> {partyId, leaderId, leaderName, title, minLv, mapId, channel, expiresAt} (v3076)
function enrichListings(listings) {
  return (listings || []).map(l => {
    const st = stalls.get(l.sellerId);
    return st ? { ...l, stall: true, stallName: st.stallName } : l;
  });
}
// Active secure trades: tradeId -> session
const trades = new Map();
// playerId -> tradeId
const playerTrade = new Map();
let nextId = 1;
let nextTradeId = 1;

function cleanText(str, maxLen = 80) { return String(str || '').replace(/[\r\n\t]+/g, ' ').replace(/[<>"]/g, '').trim().slice(0, maxLen); } // v3260 strip markup chars from user text
function clampChannel(ch) { return Math.max(1, Math.min(CHANNELS, Math.floor(Number(ch) || 1))); }
function getRoomKey(ch, mapId) { return `${ch || 1}:${mapId || 'town'}`; }

function send(ws, payload) {
  if (ws && ws.readyState === 1) { try { ws.send(JSON.stringify(payload)); } catch {} }
}
function broadcastAll(payload, excludeId = null) {
  const raw = JSON.stringify(payload);
  for (const [id, p] of players.entries()) {
    if (id !== excludeId && p.ws.readyState === 1) { try { p.ws.send(raw); } catch {} }
  }
}
function broadcastRoom(roomKey, payload, excludeId = null) {
  const raw = JSON.stringify(payload);
  for (const [id, p] of players.entries()) {
    if (id !== excludeId && p.roomKey === roomKey && p.ws.readyState === 1) { try { p.ws.send(raw); } catch {} }
  }
}
function channelCounts() {
  const counts = {};
  for (let c = 1; c <= CHANNELS; c++) counts[c] = 0;
  for (const p of players.values()) counts[p.channel] = (counts[p.channel] || 0) + 1;
  return counts;
}
function countChannel(ch) { let n = 0; for (const p of players.values()) if (p.channel === ch) n++; return n; }
function countRoom(roomKey) { let n = 0; for (const p of players.values()) if (p.roomKey === roomKey) n++; return n; }

function publicState(p) {
  return {
    id: p.id, name: p.name, cls: p.cls, lv: p.lv,
    channel: p.channel, mapId: p.mapId, gx: p.gx, gy: p.gy,
    dir: p.dir, dir8: p.dir8 || 's', isMoving: p.isMoving, isRunning: p.isRunning, // v3374 comment no longer swallows movement fields
    hairStyle: p.hairStyle, hairColor: p.hairColor,
    weaponIcon: p.weaponIcon || '', weaponRarity: p.weaponRarity || '', helmetRarity: p.helmetRarity || '', // v3247
    partyId: p.partyId || null, guildName: p.guildName || null, hpPct: Number.isFinite(p.hpPct) ? p.hpPct : 100, // v3198/v3378
    riding: !!p.riding, mountId: p.mountId || '', festTitle: p.festTitle || '', // v3381
    petId: p.petId || '', petName: p.petName || '', // v3384
    wingRarity: p.wingRarity || '', cloakRarity: p.cloakRarity || '', auraColor: p.auraColor || '', guardian: p.guardian || 'none', // v3387/v3689
    armorRarity: p.armorRarity || '', eyeColor: p.eyeColor || '', // v3390
    gender: p.gender === 'f' ? 'f' : 'm', heightScale: p.heightScale || 1, widthScale: p.widthScale || 1, weaponType: p.weaponType || '', // v3630 appearance sync
    dead: !!(p.deadUntil && p.deadUntil > Date.now()), // v3645 late joiners see the tombstone too
    pkMode: !!p.pkMode, // v3698 opt-in wild PK flag
    male240: !!p.male240, // v3718 trial opt-in presence sync
  };
}
function publicMob(m) {
  return {
    uid: m.uid, type: m.type, name: m.name, lv: m.lv,
    gx: m.gx, gy: m.gy, hp: m.hp, maxHp: m.maxHp,
    shield: m.shield || 0, enraged: !!m.enraged, isBoss: !!m.isBoss,
    diff: m.diff || { hp: 1, atk: 1, def: 1 }, baseHp: m.baseHp || 0, // v3737/v3738 spawn-time difficulty + base
    exp: m.exp, gold: m.gold, faith: m.faith,
  };
}
function getRoomMobsList(roomKey) {
  ensureRoomMobs(roomKey, String(roomKey).split(':')[1] || ''); // v3291
  const map = roomMobs.get(roomKey);
  if (!map) return [];
  // v3290 relog guarantee: a joining player must never see an empty map.
  // Revive overdue respawns immediately; if every mob is dead, revive all.
  const now = Date.now();
  let alive = 0;
  for (const m of map.values()) {
    if (m.hp <= 0 && m.respawnAt > 0 && now >= m.respawnAt) {
      refreshMobDifficultyOnRespawn(m, String(roomKey).split(':')[1] || ''); // v3737
      m.hp = m.maxHp; m.shield = 0; m.bossPhase70 = false; m.bossPhase35 = false; m.enraged = false;
      m.respawnAt = 0; m.damageMap.clear(); m.gx = m.homeX; m.gy = m.homeY;
    }
    if (m.hp > 0) alive++;
  }
  if (alive === 0 && map.size > 0) {
    for (const m of map.values()) {
      refreshMobDifficultyOnRespawn(m, String(roomKey).split(':')[1] || ''); // v3737
      m.hp = m.maxHp; m.shield = 0; m.bossPhase70 = false; m.bossPhase35 = false; m.enraged = false;
      m.respawnAt = 0; m.damageMap.clear(); m.gx = m.homeX; m.gy = m.homeY;
    }
  }
  const out = [];
  for (const m of map.values()) if (m.hp > 0) out.push(publicMob(m));
  return out;
}
// v3291 server-authoritative monster spawn: the server owns the spawn table
// (mirrors client MAPS.spawns / MONSTER_TYPES, generated) and creates every
// shared-room monster itself. Clients no longer seed monsters; a forged
// seed_mobs payload cannot create fake bosses or inflated rewards.
const SERVER_MOB_TABLE = {"abyssslime": {"name": "龍淵史萊姆", "lv": 92, "hp": 52000, "atk": 1280, "def": 400, "exp": 26000, "gold": 13800, "faith": 230, "isBoss": false}, "astralguard": {"name": "星界聖衛", "lv": 85, "hp": 38000, "atk": 980, "def": 310, "exp": 19500, "gold": 10200, "faith": 195, "isBoss": false}, "auroralord": {"name": "晨曦天尊・歐洛拉", "lv": 125, "hp": 1740000, "atk": 4425, "def": 1170, "exp": 504000, "gold": 270000, "faith": 5760, "isBoss": true}, "b_alfking": {"name": "輝光聖王・亞爾夫", "lv": 95, "hp": 555000, "atk": 1980, "def": 533, "exp": 158400, "gold": 82800, "faith": 2430, "isBoss": true}, "b_fenrir": {"name": "巨狼・芬里爾幼體", "lv": 30, "hp": 36000, "atk": 278, "def": 81, "exp": 9360, "gold": 5040, "faith": 432, "isBoss": true}, "b_garm": {"name": "冥界守犬・加姆", "lv": 245, "hp": 17400000, "atk": 26100, "def": 6396, "exp": 5310000, "gold": 2916000, "faith": 31500, "isBoss": true}, "b_nidhogg": {"name": "毒龍・尼德霍格", "lv": 215, "hp": 11700000, "atk": 18600, "def": 4628, "exp": 3510000, "gold": 1890000, "faith": 23040, "isBoss": true}, "b_njord": {"name": "古森之神・尼約德", "lv": 65, "hp": 138000, "atk": 810, "def": 221, "exp": 37800, "gold": 19800, "faith": 936, "isBoss": true}, "b_odin": {"name": "神王化身・奧丁之影", "lv": 250, "hp": 23400000, "atk": 30750, "def": 7540, "exp": 7560000, "gold": 4320000, "faith": 45000, "isBoss": true}, "b_sindri": {"name": "熔鐵巨神・辛德里", "lv": 125, "hp": 1860000, "atk": 4575, "def": 1222, "exp": 558000, "gold": 297000, "faith": 6300, "isBoss": true}, "b_surtr": {"name": "炎魔之王・蘇爾特爾", "lv": 185, "hp": 7050000, "atk": 12150, "def": 3068, "exp": 2124000, "gold": 1116000, "faith": 15840, "isBoss": true}, "b_ymir": {"name": "霜巨之王・尤彌爾", "lv": 155, "hp": 3750000, "atk": 7650, "def": 1976, "exp": 1116000, "gold": 594000, "faith": 10080, "isBoss": true}, "boltbeast": {"name": "疾電魔狼", "lv": 40, "hp": 5200, "atk": 255, "def": 82, "exp": 2650, "gold": 1380, "faith": 68, "isBoss": false}, "boss": {"name": "墮落星龍・艾瑟隆", "lv": 10, "hp": 7350, "atk": 87, "def": 26, "exp": 1710, "gold": 936, "faith": 117, "isBoss": true}, "chaoslord": {"name": "混沌主宰・阿薩托", "lv": 225, "hp": 14400000, "atk": 20700, "def": 5096, "exp": 4320000, "gold": 2340000, "faith": 26100, "isBoss": true}, "chaosslime": {"name": "混沌史萊姆", "lv": 205, "hp": 1050000, "atk": 10400, "def": 3000, "exp": 520000, "gold": 280000, "faith": 1650, "isBoss": false}, "darkslime": {"name": "暗影史萊姆", "lv": 5, "hp": 220, "atk": 24, "def": 9, "exp": 95, "gold": 45, "faith": 6, "isBoss": false}, "dawnslime": {"name": "曙光史萊姆", "lv": 105, "hp": 92000, "atk": 1950, "def": 620, "exp": 48000, "gold": 25000, "faith": 340, "isBoss": false}, "dragonkin": {"name": "赤焰龍裔", "lv": 96, "hp": 72000, "atk": 1480, "def": 460, "exp": 35000, "gold": 19000, "faith": 280, "isBoss": false}, "eternaldragon": {"name": "星界龍皇・艾特諾", "lv": 100, "hp": 960000, "atk": 2775, "def": 728, "exp": 270000, "gold": 144000, "faith": 3600, "isBoss": true}, "forgegolem": {"name": "神爐炎偶", "lv": 190, "hp": 820000, "atk": 8300, "def": 2420, "exp": 410000, "gold": 220000, "faith": 1350, "isBoss": false}, "genesisdragon": {"name": "創世神龍・阿爾法", "lv": 250, "hp": 21600000, "atk": 28800, "def": 7020, "exp": 6840000, "gold": 3780000, "faith": 39600, "isBoss": true}, "genesisslime": {"name": "創世光球", "lv": 230, "hp": 1750000, "atk": 14600, "def": 4150, "exp": 880000, "gold": 460000, "faith": 2400, "isBoss": false}, "golem": {"name": "石碑守衛", "lv": 7, "hp": 440, "atk": 38, "def": 18, "exp": 190, "gold": 90, "faith": 12, "isBoss": false}, "icegolem": {"name": "寒冰巨偶", "lv": 10, "hp": 820, "atk": 60, "def": 24, "exp": 360, "gold": 180, "faith": 20, "isBoss": false}, "iceslime": {"name": "雪球史萊姆", "lv": 8, "hp": 460, "atk": 42, "def": 16, "exp": 210, "gold": 105, "faith": 12, "isBoss": false}, "imp": {"name": "火炎惡魔", "lv": 12, "hp": 1060, "atk": 76, "def": 26, "exp": 510, "gold": 260, "faith": 28, "isBoss": false}, "jadeslime": {"name": "翡翠史萊姆", "lv": 18, "hp": 1600, "atk": 105, "def": 38, "exp": 820, "gold": 420, "faith": 35, "isBoss": false}, "lavaslime": {"name": "熔岩史萊姆", "lv": 11, "hp": 880, "atk": 66, "def": 24, "exp": 410, "gold": 210, "faith": 24, "isBoss": false}, "leviathan": {"name": "深海利維坦・諾亞", "lv": 150, "hp": 3150000, "atk": 6975, "def": 1794, "exp": 936000, "gold": 504000, "faith": 8640, "isBoss": true}, "m_bloomsprite": {"name": "花靈妖精", "lv": 58, "hp": 9800, "atk": 420, "def": 135, "exp": 5100, "gold": 2650, "faith": 98, "isBoss": false}, "m_cinderhound": {"name": "熾焰獵犬", "lv": 176, "hp": 590000, "atk": 6850, "def": 2020, "exp": 295000, "gold": 155000, "faith": 1090, "isBoss": false}, "m_draugr": {"name": "幽冥英靈", "lv": 222, "hp": 1480000, "atk": 13200, "def": 3780, "exp": 740000, "gold": 395000, "faith": 2080, "isBoss": false}, "m_dwarfmech": {"name": "矮人齒輪兵", "lv": 108, "hp": 98000, "atk": 2050, "def": 650, "exp": 52000, "gold": 27000, "faith": 360, "isBoss": false}, "m_einherjar": {"name": "英靈殿武士", "lv": 230, "hp": 1780000, "atk": 14800, "def": 4200, "exp": 900000, "gold": 480000, "faith": 2450, "isBoss": false}, "m_feydeer": {"name": "翡翠神鹿", "lv": 48, "hp": 6200, "atk": 320, "def": 105, "exp": 3400, "gold": 1750, "faith": 75, "isBoss": false}, "m_firegiant": {"name": "火炎巨人", "lv": 166, "hp": 480000, "atk": 5900, "def": 1750, "exp": 245000, "gold": 128000, "faith": 980, "isBoss": false}, "m_frostgiant": {"name": "冰霜巨漢", "lv": 136, "hp": 215000, "atk": 3550, "def": 1080, "exp": 110000, "gold": 58000, "faith": 580, "isBoss": false}, "m_frostwyrm": {"name": "寒淵幼龍", "lv": 206, "hp": 1180000, "atk": 10800, "def": 3120, "exp": 590000, "gold": 315000, "faith": 1760, "isBoss": false}, "m_icebeast": {"name": "極地雪獸", "lv": 146, "hp": 295000, "atk": 4200, "def": 1260, "exp": 148000, "gold": 78000, "faith": 700, "isBoss": false}, "m_lightelf": {"name": "光精靈哨兵", "lv": 76, "hp": 22000, "atk": 760, "def": 240, "exp": 11800, "gold": 6100, "faith": 145, "isBoss": false}, "m_mistwraith": {"name": "冰霧幽靈", "lv": 196, "hp": 920000, "atk": 9300, "def": 2700, "exp": 460000, "gold": 245000, "faith": 1480, "isBoss": false}, "m_prismmoth": {"name": "稜光蝶仙", "lv": 86, "hp": 35000, "atk": 940, "def": 295, "exp": 18200, "gold": 9600, "faith": 185, "isBoss": false}, "m_runeconstruct": {"name": "符文鍛造偶", "lv": 118, "hp": 142000, "atk": 2520, "def": 790, "exp": 74000, "gold": 39000, "faith": 440, "isBoss": false}, "m_soulkeeper": {"name": "守魂法師", "lv": 232, "hp": 1850000, "atk": 14900, "def": 4220, "exp": 920000, "gold": 490000, "faith": 2480, "isBoss": false}, "m_troll": {"name": "丘陵巨魔", "lv": 16, "hp": 1400, "atk": 95, "def": 32, "exp": 720, "gold": 360, "faith": 28, "isBoss": false}, "m_valk_squire": {"name": "英靈見習", "lv": 24, "hp": 2300, "atk": 135, "def": 46, "exp": 1180, "gold": 600, "faith": 42, "isBoss": false}, "m_valkyrie": {"name": "女武神侍衛", "lv": 242, "hp": 2350000, "atk": 16900, "def": 4780, "exp": 1220000, "gold": 660000, "faith": 3050, "isBoss": false}, "magmadragon": {"name": "炎獄巨龍・伊格納", "lv": 14, "hp": 13800, "atk": 132, "def": 39, "exp": 3420, "gold": 1764, "faith": 216, "isBoss": true}, "mirrorqueen": {"name": "千面鏡皇・伊芙", "lv": 175, "hp": 5550000, "atk": 10425, "def": 2626, "exp": 1656000, "gold": 864000, "faith": 12960, "isBoss": true}, "mirrorslime": {"name": "鏡晶史萊姆", "lv": 155, "hp": 340000, "atk": 4950, "def": 1480, "exp": 170000, "gold": 90000, "faith": 780, "isBoss": false}, "mummyguard": {"name": "古墓守衛", "lv": 56, "hp": 10200, "atk": 410, "def": 132, "exp": 5100, "gold": 2650, "faith": 95, "isBoss": false}, "pharaoh": {"name": "太陽法老・阿蒙", "lv": 60, "hp": 126000, "atk": 765, "def": 208, "exp": 33300, "gold": 17100, "faith": 864, "isBoss": true}, "prismwraith": {"name": "稜鏡幻影", "lv": 165, "hp": 460000, "atk": 5750, "def": 1700, "exp": 230000, "gold": 120000, "faith": 940, "isBoss": false}, "reefguard": {"name": "滄溟海衛", "lv": 140, "hp": 255000, "atk": 3780, "def": 1140, "exp": 128000, "gold": 68000, "faith": 640, "isBoss": false}, "riftwalker": {"name": "裂隙行者", "lv": 70, "hp": 19800, "atk": 640, "def": 205, "exp": 9800, "gold": 5100, "faith": 135, "isBoss": false}, "sandslime": {"name": "流沙史萊姆", "lv": 50, "hp": 7400, "atk": 345, "def": 112, "exp": 3900, "gold": 2000, "faith": 80, "isBoss": false}, "seraphguard": {"name": "熾天聖衛", "lv": 240, "hp": 2250000, "atk": 16400, "def": 4620, "exp": 1150000, "gold": 620000, "faith": 2900, "isBoss": false}, "shroom": {"name": "跳跳蘑菇", "lv": 2, "hp": 54, "atk": 12, "def": 4, "exp": 40, "gold": 18, "faith": 3, "isBoss": false}, "skeleton": {"name": "古墓劍士", "lv": 6, "hp": 280, "atk": 30, "def": 12, "exp": 125, "gold": 58, "faith": 8, "isBoss": false}, "skyknight": {"name": "天穹翼衛", "lv": 115, "hp": 132000, "atk": 2380, "def": 740, "exp": 68000, "gold": 36000, "faith": 420, "isBoss": false}, "slime": {"name": "果凍史萊姆", "lv": 1, "hp": 34, "atk": 8, "def": 2, "exp": 28, "gold": 12, "faith": 2, "isBoss": false}, "solarslime": {"name": "烈陽史萊姆", "lv": 180, "hp": 620000, "atk": 7300, "def": 2150, "exp": 310000, "gold": 165000, "faith": 1120, "isBoss": false}, "solartitan": {"name": "焚天泰坦・赫利歐", "lv": 200, "hp": 9300000, "atk": 14700, "def": 3666, "exp": 2790000, "gold": 1476000, "faith": 18900, "isBoss": true}, "sprite": {"name": "風之精靈", "lv": 3, "hp": 76, "atk": 16, "def": 5, "exp": 58, "gold": 28, "faith": 4, "isBoss": false}, "starempress": {"name": "星界女皇・塞萊絲", "lv": 90, "hp": 480000, "atk": 1830, "def": 488, "exp": 129600, "gold": 68400, "faith": 1980, "isBoss": true}, "starslime": {"name": "星殞史萊姆", "lv": 79, "hp": 28000, "atk": 840, "def": 265, "exp": 14800, "gold": 7600, "faith": 165, "isBoss": false}, "stormslime": {"name": "雷鳴史萊姆", "lv": 34, "hp": 3600, "atk": 205, "def": 68, "exp": 1950, "gold": 980, "faith": 55, "isBoss": false}, "thundergiant": {"name": "雷霆巨人・托蘭", "lv": 45, "hp": 66000, "atk": 480, "def": 136, "exp": 16560, "gold": 8640, "faith": 576, "isBoss": true}, "tideslime": {"name": "深淵水母怪", "lv": 130, "hp": 185000, "atk": 3200, "def": 980, "exp": 92000, "gold": 48000, "faith": 520, "isBoss": false}, "treeguard": {"name": "翡翠古樹王", "lv": 30, "hp": 33000, "atk": 278, "def": 81, "exp": 8640, "gold": 4320, "faith": 360, "isBoss": true}, "voidfiend": {"name": "蝕星魔將", "lv": 215, "hp": 1380000, "atk": 11800, "def": 3380, "exp": 680000, "gold": 360000, "faith": 1950, "isBoss": false}, "voidlord": {"name": "虛空魔君・薩洛斯", "lv": 75, "hp": 246000, "atk": 1170, "def": 318, "exp": 64800, "gold": 33300, "faith": 1260, "isBoss": true}, "voidslime": {"name": "虛空史萊姆", "lv": 64, "hp": 14500, "atk": 545, "def": 175, "exp": 7600, "gold": 3900, "faith": 115, "isBoss": false}, "windsprite": {"name": "風語精靈獸", "lv": 24, "hp": 2400, "atk": 138, "def": 48, "exp": 1250, "gold": 640, "faith": 45, "isBoss": false}, "wolf": {"name": "冰霜雪狼", "lv": 9, "hp": 580, "atk": 50, "def": 19, "exp": 270, "gold": 135, "faith": 15, "isBoss": false}};
const SERVER_MAP_SPAWNS = {"meadow": {"size": 36, "spawns": [["slime", 32], ["shroom", 26], ["sprite", 18]]}, "ruins": {"size": 36, "spawns": [["darkslime", 28], ["skeleton", 26], ["golem", 18]]}, "frost": {"size": 36, "spawns": [["iceslime", 30], ["wolf", 24], ["icegolem", 16]]}, "volcano": {"size": 36, "spawns": [["lavaslime", 28], ["imp", 22], ["magmadragon", 1]]}, "skyforest": {"size": 15, "spawns": [["jadeslime", 20], ["windsprite", 16], ["treeguard", 1]]}, "stormpeak": {"size": 15, "spawns": [["stormslime", 20], ["boltbeast", 16], ["thundergiant", 1]]}, "sandtomb": {"size": 15, "spawns": [["sandslime", 20], ["mummyguard", 16], ["pharaoh", 1]]}, "voidrift": {"size": 15, "spawns": [["voidslime", 20], ["riftwalker", 16], ["voidlord", 1]]}, "starfall": {"size": 15, "spawns": [["starslime", 20], ["astralguard", 16], ["starempress", 1]]}, "eternal": {"size": 15, "spawns": [["abyssslime", 20], ["dragonkin", 16], ["eternaldragon", 1]]}, "dawncrest": {"size": 15, "spawns": [["dawnslime", 20], ["skyknight", 16], ["auroralord", 1]]}, "abysssea": {"size": 15, "spawns": [["tideslime", 20], ["reefguard", 16], ["leviathan", 1]]}, "mirrorvale": {"size": 15, "spawns": [["mirrorslime", 20], ["prismwraith", 16], ["mirrorqueen", 1]]}, "solarforge": {"size": 15, "spawns": [["solarslime", 20], ["forgegolem", 16], ["solartitan", 1]]}, "chaosrift": {"size": 15, "spawns": [["chaosslime", 20], ["voidfiend", 16], ["chaoslord", 1]]}, "r_midgard": {"size": 15, "spawns": [["m_troll", 18], ["m_valk_squire", 14], ["b_fenrir", 1]]}, "r_vanaheim": {"size": 15, "spawns": [["m_feydeer", 18], ["m_bloomsprite", 14], ["b_njord", 1]]}, "r_alfheim": {"size": 15, "spawns": [["m_lightelf", 18], ["m_prismmoth", 14], ["b_alfking", 1]]}, "r_svartalfheim": {"size": 15, "spawns": [["m_dwarfmech", 18], ["m_runeconstruct", 14], ["b_sindri", 1]]}, "r_jotunheim": {"size": 15, "spawns": [["m_frostgiant", 18], ["m_icebeast", 14], ["b_ymir", 1]]}, "r_muspelheim": {"size": 15, "spawns": [["m_firegiant", 18], ["m_cinderhound", 14], ["b_surtr", 1]]}, "r_niflheim": {"size": 15, "spawns": [["m_mistwraith", 18], ["m_frostwyrm", 14], ["b_nidhogg", 1]]}, "r_helheim": {"size": 15, "spawns": [["m_draugr", 18], ["m_soulkeeper", 14], ["b_garm", 1]]}, "r_asgard": {"size": 15, "spawns": [["m_einherjar", 18], ["m_valkyrie", 14], ["b_odin", 1]]}, "genesis": {"size": 15, "spawns": [["genesisslime", 20], ["seraphguard", 16], ["genesisdragon", 1]]}, "sanctum": {"size": 14, "spawns": [["boss", 1]]}};
function serverMobStatCaps(lv, isBoss) { // mirrors client mobStatCaps (v3738: atk/def for GM preview)
  const L = Math.max(1, Number(lv) || 1);
  return isBoss
    ? { hp: Math.round((300 * L + 1200) * (1 + L / 250)), atk: Math.round(6 * L + Math.pow(L, 1.35)), def: Math.round(6 * L + 20) }
    : { hp: Math.round((70 * L + 100) * (1 + L / 250)), atk: Math.round(5 * L + Math.pow(L, 1.3)), def: Math.round(4 * L + 10) };
}
// v3738 GM difficulty catalogs: unknown map/type/mob ids are rejected on set.
// Map catalog = server spawn maps + client-only maps whose local newborns
// still resolve map difficulty (town/yggdrasil/tower/frostlamp).
const MOB_DIFFICULTY_MAP_IDS = new Set([...Object.keys(SERVER_MAP_SPAWNS), 'town', 'yggdrasil', 'tower', 'frostlamp']);
let _mobDifficultyUidSet = null;
function mobDifficultyUidSet() { // every server-spawned uid s_<map>_<n>
  if (_mobDifficultyUidSet) return _mobDifficultyUidSet;
  const out = new Set();
  for (const [mapId, def] of Object.entries(SERVER_MAP_SPAWNS)) {
    let total = 0;
    for (const [, count] of def.spawns) total += count;
    for (let i = 0; i < Math.min(total, MAX_MOBS_PER_ROOM); i++) out.add(`s_${mapId}_${i}`);
  }
  _mobDifficultyUidSet = out;
  return out;
}
function validateMobDifficultyKey(scope, key) { // v3738 unknown id -> throw (400), never stored
  const known = scope === 'map' ? MOB_DIFFICULTY_MAP_IDS.has(key)
    : scope === 'type' ? Object.prototype.hasOwnProperty.call(SERVER_MOB_TABLE, key)
    : scope === 'mob' ? mobDifficultyUidSet().has(key) : false;
  if (!known) {
    const label = { map: '地圖', type: '類型', mob: '單怪' }[scope] || scope;
    throw new Error(`怪物強度${label}編號未知：${key}（不在目錄內，未儲存）`);
  }
}
function ensureRoomMobs(roomKey, mapId) {
  const def = SERVER_MAP_SPAWNS[mapId];
  if (!def) return false; // town/tower/unknown: no shared spawns
  const existing = roomMobs.get(roomKey);
  if (existing && existing.size > 0) return false;
  const map = new Map();
  let n = 0;
  for (const [type, count] of def.spawns) {
    const t = SERVER_MOB_TABLE[type];
    if (!t) continue;
    const baseHp = Math.min(t.hp, serverMobStatCaps(t.lv, t.isBoss).hp);
    for (let i = 0; i < count && map.size < MAX_MOBS_PER_ROOM; i++) {
      const gx = t.isBoss ? def.size / 2 : 2.6 + Math.random() * (def.size - 5.2);
      const gy = t.isBoss ? def.size * 0.36 : 2.6 + Math.random() * (def.size - 5.2);
      const uid = `s_${mapId}_${n++}`;
      const diff = mobDifficultyFor(mapId, type, uid); // v3737
      const hp = Math.max(1, Math.round(baseHp * diff.hp));
      map.set(uid, {
        uid, type, name: t.name, lv: t.lv, gx, gy, homeX: gx, homeY: gy, mapId, baseHp,
        diff: { hp: diff.hp, atk: diff.atk, def: diff.def },
        hp, maxHp: hp, shield: 0, bossPhase70: false, bossPhase35: false, enraged: false,
        isBoss: !!t.isBoss, exp: t.exp, gold: t.gold, faith: t.faith,
        respawnAt: 0, damageMap: new Map(),
      });
    }
  }
  if (map.size > 0) { roomMobs.set(roomKey, map); return true; }
  return false;
}
function seedRoomMobs(roomKey, rawMobs) {
  if (!Array.isArray(rawMobs) || rawMobs.length === 0) return false;
  const existing = roomMobs.get(roomKey);
  if (existing && existing.size > 0) {
    // Keep the first seed while monsters are alive or waiting to respawn.
    // If every monster is dead and no respawn is pending, the room would
    // otherwise stay empty forever, so allow a fresh seed to replace it.
    for (const m of existing.values()) {
      if (m.hp > 0) return false; // v3290: all-dead room accepts a fresh seed (relog empty-map fix)
    }
  }
  const map = new Map();
  const limit = Math.min(rawMobs.length, MAX_MOBS_PER_ROOM);
  let bossSeeded = 0; // v3093: at most 2 bosses per room seed (anti fake-boss farm)
  for (let i = 0; i < limit; i++) {
    const rm = rawMobs[i];
    if (!rm || rm.uid === undefined || rm.uid === null) continue;
    const uid = cleanText(String(rm.uid), 32);
    if (!uid || map.has(uid)) continue; // first entry wins; ignore duplicate uids
    if (!(Number(rm.hp) > 0)) continue; // never seed an already-dead monster
    const _lvCap = Math.max(1, Math.min(250, Math.round(Number(rm.lv) || 1)));
    const isBossSeed = !!rm.isBoss && bossSeeded < 2;
    if (isBossSeed) bossSeeded++;
    const _seedDiff = mobDifficultyFor(String(roomKey).split(':')[1] || '', cleanText(rm.type || 'slime', 28) || 'slime', uid); // v3737
    const _hpCap = (200 + _lvCap * _lvCap * 8) * (isBossSeed ? 25 : 1) * _seedDiff.hp;
    const maxHp = Math.max(1, Math.min(_hpCap, Math.round(Number(rm.maxHp || rm.hp) || 1)));
    const hp = Math.max(0, Math.min(maxHp, Math.round(Number(rm.hp) || maxHp)));
    // v3738 seed hp already includes the spawn-time hp multiplier (client
    // spawnMonster applied it); recover baseHp so respawn recomputes
    // maxHp = baseHp x current multiplier like server-spawned mobs.
    const baseHp = Math.max(1, Math.round(maxHp / _seedDiff.hp));
    const gx = Math.max(0, Math.min(40, Number.isFinite(Number(rm.gx)) ? Number(rm.gx) : 18)); // v3093 clamp to map bounds
    const gy = Math.max(0, Math.min(40, Number.isFinite(Number(rm.gy)) ? Number(rm.gy) : 18));
    map.set(uid, {
      uid, mapId: String(roomKey).split(':')[1] || '', diff: { hp: _seedDiff.hp, atk: _seedDiff.atk, def: _seedDiff.def }, // v3737
      type: cleanText(rm.type || 'slime', 28) || 'slime',
      name: cleanText(rm.name || '魔物', 24) || '魔物',
      lv: Math.max(1, Math.min(250, Math.round(Number(rm.lv) || 1))),
      gx, gy, homeX: gx, homeY: gy, hp, maxHp, baseHp, // v3738
      shield: 0, bossPhase70: false, bossPhase35: false, enraged: false,
      isBoss: isBossSeed, // v3093 excess seeded bosses demoted to normal mobs
      exp: Math.max(0, Math.min(50 + _lvCap * _lvCap * 2, Math.round(Number(rm.exp) || 0))),
      gold: Math.max(0, Math.min(30 + _lvCap * _lvCap, Math.round(Number(rm.gold) || 0))),
      faith: Math.max(0, Math.min(5 + _lvCap, Math.round(Number(rm.faith) || 0))),
      respawnAt: 0, damageMap: new Map(),
    });
  }
  if (map.size > 0) { roomMobs.set(roomKey, map); return true; }
  return false;
}
function broadcastChannels() {
  broadcastAll({ type: 'channels', online: players.size, channels: channelCounts(), maxPerChannel: MAX_PER_CHANNEL, channelCount: CHANNELS });
}
function sendPartyState(partyId) {
  const set = parties.get(partyId);
  if (!set || set.size === 0) { parties.delete(partyId); return; }
  const members = [];
  for (const pid of set) {
    const mp = players.get(pid);
    if (mp) members.push({ id: mp.id, name: mp.name, cls: mp.cls, lv: mp.lv, channel: mp.channel, mapId: mp.mapId, hpPct: Number.isFinite(mp.hpPct) ? mp.hpPct : 100 }); // v3378
  }
  const pkt = { type: 'partyState', partyId, members };
  for (const pid of set) { const mp = players.get(pid); if (mp) send(mp.ws, pkt); }
}
function recruitList() {
  const now = Date.now();
  const out = [];
  for (const [pid, r] of partyRecruits.entries()) {
    const set = parties.get(pid);
    if (!set || set.size === 0 || set.size >= 15 || r.expiresAt < now || !players.has(r.leaderId)) { partyRecruits.delete(pid); continue; }
    out.push({ partyId: pid, title: r.title, leaderName: r.leaderName, minLv: r.minLv, members: set.size, mapId: r.mapId, channel: r.channel });
  }
  return out;
}
function leaveParty(p) {
  if (!p || !p.partyId) return;
  const oldPid = p.partyId;
  p.partyId = null;
  const set = parties.get(oldPid);
  if (set) {
    set.delete(p.id);
    if (set.size === 0) { parties.delete(oldPid); partyRecruits.delete(oldPid); }
    else sendPartyState(oldPid);
  }
  send(p.ws, { type: 'partyState', partyId: null, members: [] });
}
function pruneEmptyRoom(roomKey) { if (countRoom(roomKey) === 0) roomMobs.delete(roomKey); }

// === Secure 2-Player Atomic Trade Engine (Anti-Duplication) ===
function sanitizeTradeOffer(raw) {
  const gold = Math.max(0, Math.min(1000000000, Math.floor(Number(raw?.gold) || 0)));
  const items = [];
  if (Array.isArray(raw?.items)) {
    const seen = new Set();
    for (const it of raw.items.slice(0, 10)) {
      if (!it || typeof it !== 'object') continue;
      const uid = String(it.uid || '').trim();
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      items.push(it);
    }
  }
  return { gold, items };
}

function sendTradeState(session) {
  const pA = players.get(session.a.id);
  const pB = players.get(session.b.id);
  const payload = {
    type: 'tradeState',
    tradeId: session.id,
    sides: {
      a: { id: session.a.id, name: session.a.name, gold: session.a.offer.gold, items: session.a.offer.items, locked: session.a.locked, confirmed: session.a.confirmed },
      b: { id: session.b.id, name: session.b.name, gold: session.b.offer.gold, items: session.b.offer.items, locked: session.b.locked, confirmed: session.b.confirmed },
    },
  };
  if (pA) send(pA.ws, payload);
  if (pB) send(pB.ws, payload);
}

function closeTrade(tradeId, reason = '交易已取消') {
  const session = trades.get(tradeId);
  if (!session) return;
  trades.delete(tradeId);
  playerTrade.delete(session.a.id);
  playerTrade.delete(session.b.id);
  const pA = players.get(session.a.id);
  const pB = players.get(session.b.id);
  const pkt = { type: 'tradeClosed', tradeId, reason };
  if (pA) send(pA.ws, pkt);
  if (pB) send(pB.ws, pkt);
}

async function executeAtomicTrade(session) {
  if (session.executing) return; // single-flight guard against double-click duplication
  session.executing = true;
  const pA = players.get(session.a.id);
  const pB = players.get(session.b.id);
  if (!pA || !pB) { closeTrade(session.id, '對方已離線，交易自動取消'); return; }
  if (!pA.accountId || !pB.accountId) { closeTrade(session.id, '雙方都需登入雲端帳號才能交易'); return; }
  const offerA = session.a.offer, offerB = session.b.offer;
  try {
    const r = await db.economyTrade({
      aId: pA.accountId, aName: pA.name, bId: pB.accountId, bName: pB.name, offerA, offerB,
    });
    trades.delete(session.id);
    playerTrade.delete(pA.id);
    playerTrade.delete(pB.id);
    send(pA.ws, { type: 'tradeComplete', tradeId: session.id, gave: { gold: offerA.gold, items: r.movedA }, received: { gold: offerB.gold, items: r.movedB }, partnerName: pB.name, revision: r.revA });
    send(pB.ws, { type: 'tradeComplete', tradeId: session.id, gave: { gold: offerB.gold, items: r.movedB }, received: { gold: offerA.gold, items: r.movedA }, partnerName: pA.name, revision: r.revB });
  } catch (err) {
    session.executing = false;
    session.a.locked = false; session.a.confirmed = false;
    session.b.locked = false; session.b.confirmed = false;
    const msg = err?.message || '交易驗證失敗，已自動回滾';
    send(pA.ws, { type: 'error', message: `交易失敗：${msg}` });
    send(pB.ws, { type: 'error', message: `交易失敗：${msg}` });
    sendTradeState(session);
  }
}

// === Scheduled 2-Hour World Boss & Damage Ranking Engine ===
function computeNextWorldBossTime(fromMs = Date.now()) {
  return Math.ceil((fromMs + 1000) / WORLD_BOSS_INTERVAL_MS) * WORLD_BOSS_INTERVAL_MS;
}

let worldBoss = null;
// v3534 restart inside the boss window must not skip the scheduled spawn:
// if we booted within WORLD_BOSS_DURATION after a boundary, spawn that boss now.
function computeInitialWorldBossTime(fromMs = Date.now()) {
  const boundary = Math.floor(fromMs / WORLD_BOSS_INTERVAL_MS) * WORLD_BOSS_INTERVAL_MS;
  return (fromMs - boundary < WORLD_BOSS_DURATION_MS) ? boundary : computeNextWorldBossTime(fromMs);
}
let nextWorldBossAt = computeInitialWorldBossTime();
let worldBossWarnedFor = 0;
let lastWbBroadcastAt = 0;
let lastWorldBossResult = null;

// v3746 stable character identity for world-boss participation: connection
// ids change on switch/logout/reconnect/dual-login, characterId does not.
function wbStableCharKey(p) {
  if (!p || !p.accountId) return null;
  const cid = String(p.characterId || '');
  if (/^char_[0-9a-f]{16,}$/.test(cid)) return 'id:' + p.accountId + ':' + cid;
  return 'name:' + p.accountId + ':' + String(p.name || '').trim().toLowerCase();
}
function wbEntryKey(e) {
  const cid = String(e.characterId || '');
  if (/^char_[0-9a-f]{16,}$/.test(cid)) return 'id:' + e.accountId + ':' + cid;
  return 'name:' + e.accountId + ':' + String(e.name || '').trim().toLowerCase();
}
function wbEntryMatchesPlayer(e, p) {
  if (!e || !p || e.accountId !== p.accountId) return false;
  if (e.characterId && p.characterId) return e.characterId === p.characterId;
  return String(e.name || '').trim().toLowerCase() === String(p.name || '').trim().toLowerCase();
}
function wbRecordDamage(p, amount) { // v3746 merge same character across connections
  const key = wbStableCharKey(p);
  if (!key || !worldBoss) return null;
  let entry = worldBoss.damageMap.get(key) || null;
  for (const [k, e] of [...worldBoss.damageMap.entries()]) {
    if (k !== key && wbEntryMatchesPlayer(e, p)) { // name-key before id known, or vice versa
      if (!entry) entry = e; else entry.dmg += e.dmg;
      worldBoss.damageMap.delete(k);
    }
  }
  if (!entry) entry = { id: p.id, accountId: p.accountId, characterId: p.characterId || null, name: p.name, cls: p.cls, dmg: 0, rewarded: false };
  entry.id = p.id; entry.accountId = p.accountId;
  if (p.characterId) entry.characterId = p.characterId;
  entry.name = p.name; entry.cls = p.cls;
  entry.dmg += amount;
  worldBoss.damageMap.set(key, entry);
  return entry;
}
const WB_REWARD_RETRY_MS = Math.max(250, Number(process.env.WB_REWARD_RETRY_MS) || 20000); // v3748 unacked replay interval
async function deliverPendingWbRewards(p, tries = 0) { // v3748 peek+send; row deleted only on client ack after save
  if (!p || !p.accountId) return;
  try {
    const rewards = await db.listWbRewards(p.accountId, p.characterId || '', String(p.name || '').trim().toLowerCase());
    let sent = 0;
    for (const r of rewards || []) if (r && r.type === 'worldBossReward') { send(p.ws, r); sent++; }
    if (sent && tries < 6 && players.get(p.id) === p && !p.replaced) { // timeout replay; client credit is idempotent by rewardId
      if (p._wbRetryTimer) clearTimeout(p._wbRetryTimer);
      p._wbRetryTimer = setTimeout(() => { if (players.get(p.id) === p && !p.replaced) deliverPendingWbRewards(p, tries + 1); }, WB_REWARD_RETRY_MS);
      if (p._wbRetryTimer.unref) p._wbRetryTimer.unref();
    }
  } catch (e) { console.error('listWbRewards failed', e?.message || e); }
}
function wbMergedEntries() { // v3746 unique participants even if legacy dup keys linger
  if (!worldBoss) return [];
  const byKey = new Map();
  for (const e of worldBoss.damageMap.values()) {
    const k = wbEntryKey(e);
    const cur = byKey.get(k);
    if (!cur) byKey.set(k, { ...e, key: k });
    else { cur.dmg += e.dmg; cur.id = e.id; if (e.characterId) cur.characterId = e.characterId; }
  }
  return [...byKey.values()];
}
function getWorldBossLeaderboard(limit = 10) {
  if (!worldBoss) return [];
  const entries = wbMergedEntries(); // v3746 one row per character
  let total = 0;
  for (const rec of entries) total += rec.dmg;
  entries.sort((a, b) => b.dmg - a.dmg);
  return entries.slice(0, limit).map((e, i) => ({
    rank: i + 1,
    id: e.id,
    name: e.name,
    cls: e.cls,
    dmg: e.dmg,
    pct: total > 0 ? Number(((e.dmg / total) * 100).toFixed(1)) : 0,
  }));
}

function publicWorldBossState() {
  if (!worldBoss) {
    return { active: false, nextSpawnAt: nextWorldBossAt, lastResult: lastWorldBossResult };
  }
  return {
    active: true,
    id: worldBoss.id,
    type: worldBoss.type,
    name: worldBoss.name,
    lv: worldBoss.lv,
    mapId: worldBoss.mapId,
    hp: worldBoss.hp,
    maxHp: worldBoss.maxHp,
    shield: worldBoss.shield,
    enraged: worldBoss.enraged,
    startedAt: worldBoss.startedAt,
    endsAt: worldBoss.endsAt,
    participants: wbMergedEntries().length, // v3746 unique characters
    baseMaxHp: worldBoss.baseMaxHp || worldBoss.maxHp, // v3738 pre-multiplier HP
    diff: worldBoss.diff || { hp: 1, atk: 1, def: 1 },
    leaderboard: getWorldBossLeaderboard(10),
  };
}

function spawnWorldBoss() {
  const tpl = WORLD_BOSS_POOL[worldBossIdx % WORLD_BOSS_POOL.length];
  worldBossIdx++;
  const now = Date.now();
  // v3738 world boss takes GM difficulty at spawn via existing priority
  // (type > map > global; no single-mob uid). HP is server-applied here;
  // world boss has no atk/def combat path, so atk/def multipliers are
  // recorded only -- not full server-authoritative settlement.
  const _wbDiff = mobDifficultyFor(tpl.mapId, tpl.type, null);
  const _wbMaxHp = Math.max(1, Math.round(tpl.maxHp * _wbDiff.hp));
  worldBoss = {
    id: 'wb_' + now,
    ...tpl,
    baseMaxHp: tpl.maxHp,
    maxHp: _wbMaxHp,
    diff: { hp: _wbDiff.hp, atk: _wbDiff.atk, def: _wbDiff.def, scope: _wbDiff.scope },
    hp: _wbMaxHp,
    shield: 0,
    phase70: false,
    phase35: false,
    enraged: false,
    startedAt: now,
    endsAt: now + WORLD_BOSS_DURATION_MS,
    damageMap: new Map(),
  };
  nextWorldBossAt = computeNextWorldBossTime(now + 1000);
  broadcastAll({ type: 'worldBossSpawn', boss: publicWorldBossState() });
  broadcastAll({
    type: 'chat', id: '0', name: '世界王公告', cls: 'vanguard', lv: 250, channel: 0, mapId: 'world', scope: 'world',
    text: `【${tpl.name} Lv.${tpl.lv}】已降臨！限時 30 分鐘，全服玩家可一起討伐爭奪傷害排行獎勵！`,
    ts: now,
  });
}

function finishWorldBoss(defeated) {
  if (!worldBoss) return;
  const wb = worldBoss;
  const ranking = getWorldBossLeaderboard(10);
  let totalDmg = 0;
  for (const r of wbMergedEntries()) totalDmg += r.dmg; // v3746

  lastWorldBossResult = {
    name: wb.name,
    defeated,
    endedAt: Date.now(),
    participants: wbMergedEntries().length, // v3746 unique characters
    ranking,
  };

  // Send individual rewards to all participants (v3746: one per character,
  // idempotent via rewardedKeys, delivered to its current connection)
  if (!wb.rewardedKeys) wb.rewardedKeys = new Set();
  const sorted = wbMergedEntries().sort((a, b) => b.dmg - a.dmg);
  sorted.forEach((entry, idx) => {
    const rank = idx + 1;
    if (wb.rewardedKeys.has(entry.key)) return;
    wb.rewardedKeys.add(entry.key);
    const p = [...players.values()].find(q => wbEntryMatchesPlayer(entry, q));
    const rankMult = rank === 1 ? 2.0 : rank === 2 ? 1.6 : rank === 3 ? 1.35 : rank <= 10 ? 1.15 : 0.85;
    const mult = defeated ? rankMult : rankMult * 0.45;
    const rewardMsg = {
      type: 'worldBossReward',
      bossName: wb.name,
      defeated,
      rank,
      dmg: entry.dmg,
      pct: totalDmg > 0 ? Number(((entry.dmg / totalDmg) * 100).toFixed(1)) : 0,
      exp: Math.round(wb.exp * mult * effectiveRates().exp), // v3506 GM rates
      gold: Math.round(wb.gold * mult * effectiveRates().gold),
      faith: Math.round(wb.faith * mult * effectiveRates().faith),
      legendChest: defeated && effectiveRates().drop > 0 && (rank <= 3 || (effectiveRates().drop >= 2 && rank <= 10)), // v3506 drop rate widens chest ranks
      fragments: defeated ? (rank === 1 ? 5 : rank <= 3 ? 4 : rank <= 10 ? 3 : 2) : 1, // v3087 pity fragments
    };
    if (entry.accountId) { // v3748 every account reward is persisted first (unique boss+character key), then delivered; ack deletes
      const rewardId = wb.id + ':' + entry.key;
      db.queueWbReward({
        id: rewardId, userId: entry.accountId,
        characterId: entry.characterId || '',
        nameLower: String(entry.name || '').trim().toLowerCase(),
        payload: { ...rewardMsg, rewardId, offline: !p }, createdAt: Date.now(),
      }).then(() => { if (p && players.get(p.id) === p && !p.replaced) return deliverPendingWbRewards(p); })
        .catch(e => console.error('queueWbReward failed', e?.message || e));
    } else if (p) send(p.ws, rewardMsg); // guest: no account to persist against
  });

  broadcastAll({ type: 'worldBossEnd', result: lastWorldBossResult, nextSpawnAt: nextWorldBossAt });
  broadcastAll({
    type: 'chat', id: '0', name: '世界王公告', cls: 'vanguard', lv: 250, channel: 0, mapId: 'world', scope: 'world',
    text: defeated
      ? `【${wb.name}】已被全服勇者討伐！第 1 名：${ranking[0]?.name || '—'}（${ranking[0]?.pct || 0}% 傷害）`
      : `【${wb.name}】討伐時間已結束，已依傷害貢獻發放參與獎勵。`,
    ts: Date.now(),
  });
  worldBoss = null;
}

// v3086: scheduled daily maintenance (04:00 Asia/Taipei = 20:00 UTC).
// AUTO_RESTART_DAILY=1 enables the actual graceful restart; otherwise only
// announcements/countdown are served so the schedule is visible first.
function nextMaintenanceAt(fromMs = Date.now()) { // v3510 GM-configured Taipei time
  const c = serverOpsConfig;
  const utcHour = ((c.restartHour - 8) % 24 + 24) % 24;
  const d = new Date(fromMs);
  let t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), utcHour, c.restartMinute, 0, 0);
  if (t <= fromMs) t += 24 * 60 * 60 * 1000;
  return t;
}
function dailyRestartOn() { return serverOpsConfig.dailyRestartEnabled || process.env.AUTO_RESTART_DAILY === '1'; }
function maintenanceState() {
  const c = serverOpsConfig;
  return {
    nextAt: nextMaintenanceAt(),
    windowMin: 10,
    autoRestart: dailyRestartOn(),
    tz: `Asia/Taipei ${String(c.restartHour).padStart(2, '0')}:${String(c.restartMinute).padStart(2, '0')}`,
    pendingRestartAt: pendingRestart ? pendingRestart.at : 0,
  };
}
let maintenanceWarnedFor = 0;
const maintenanceTimer = setInterval(() => {
  const now = Date.now();
  const at = nextMaintenanceAt(now - 60 * 1000); // tolerate the minute just passed
  const minsLeft = Math.ceil((at - now) / 60000);
  if ([30, 10, 5, 1].includes(minsLeft) && maintenanceWarnedFor !== at * 100 + minsLeft) {
    maintenanceWarnedFor = at * 100 + minsLeft;
    broadcastAll({
      type: 'chat', id: '0', name: '維護公告', cls: 'vanguard', lv: 250, channel: 0, mapId: 'world', scope: 'world',
      text: `【維護公告】每日維護將於 ${minsLeft} 分鐘後開始（${maintenanceState().tz}，約 10 分鐘），請先存檔並留意掉線重連。`,
      ts: now,
    });
  }
  if (dailyRestartOn() && now >= at && now - at < 60 * 1000 && process.uptime() > 120 && !pendingRestart) {
    console.log('[maintenance] scheduled daily restart at 04:00');
    broadcastAll({ type: 'serverRestart', at: now, leftSec: 0, text: '【每日維護】伺服器現在重新啟動，請稍候重新登入。' });
    setTimeout(() => process.exit(1), 800); // v3784 non-zero so Railway on-failure auto-restarts (2027-01-01 04:00 clean exit caused prod 404)
  }
}, 20000);
if (maintenanceTimer.unref) maintenanceTimer.unref();

const worldBossTimer = setInterval(() => {
  const now = Date.now();
  if (!worldBoss) {
    if (now >= nextWorldBossAt) {
      spawnWorldBoss();
    } else if (nextWorldBossAt - now <= WORLD_BOSS_WARN_MS && worldBossWarnedFor !== nextWorldBossAt) {
      worldBossWarnedFor = nextWorldBossAt;
      broadcastAll({
        type: 'worldBossNotice',
        message: '世界王將於 5 分鐘後降臨，請各位冒險者集結備戰！',
        spawnAt: nextWorldBossAt,
      });
    }
  } else if (now >= worldBoss.endsAt) {
    finishWorldBoss(false);
  }
}, 5000);

// v3703 PG load test: saved-board rows are cached 15s single-flight; the
// live-player overlay below still runs per request so online state is fresh.
let savedBoardCache = { at: 0, rows: null, pending: null };
async function savedLeaderboardRows() {
  const now = Date.now();
  if (savedBoardCache.rows && now - savedBoardCache.at < 15000) return savedBoardCache.rows;
  if (!savedBoardCache.pending) {
    savedBoardCache.pending = db.getLeaderboardCharacters(150)
      .then(rows => { savedBoardCache = { at: Date.now(), rows, pending: null }; return rows; })
      .catch(err => { savedBoardCache.pending = null; throw err; });
  }
  return savedBoardCache.pending;
}
async function buildLeaderboard() {
  const byKey = new Map();
  try {
    const saved = await savedLeaderboardRows();
    for (const row of saved) {
      const d = row.data || {};
      const name = cleanText(d.name || '星辰旅人', 18) || '星辰旅人';
      const totalKills = Number(d.killsTotal) || (d.kills && typeof d.kills === 'object'
        ? Object.values(d.kills).reduce((s, n) => s + (Number(n) || 0), 0)
        : 0);
      byKey.set(row.userId, {
        name,
        cls: cleanText(d.classId || 'vanguard', 18) || 'vanguard',
        lv: Math.max(0, Number(d.lv) || 0), // v3705 leaderboard true Lv.0
        power: Math.max(0, Math.round(Number(d.gearScore) || (Number(d.lv) || 1) * 30)),
        gold: Math.max(0, Math.round(Number(d.gold) || 0)),
        kills: totalKills,
        online: false,
      });
    }
  } catch {}
  for (const p of players.values()) {
    const key = p.accountId || ('live_' + p.id);
    const prev = byKey.get(key) || {};
    byKey.set(key, {
      name: p.name || prev.name || '星辰旅人',
      cls: p.cls || prev.cls || 'vanguard',
      lv: Math.max(p.lv || 1, prev.lv || 1),
      power: Math.max(p.power || 0, prev.power || 0),
      gold: p.gold || prev.gold || 0,
      kills: Math.max(p.kills || 0, prev.kills || 0),
      online: true,
    });
  }
  const all = [...byKey.values()];
  const top = (field) => all.slice().sort((a, b) => (b[field] || 0) - (a[field] || 0)).slice(0, 20);
  return { lv: top('lv'), power: top('power'), gold: top('gold'), kills: top('kills'), updatedAt: Date.now() };
}

function sendRoomSnapshot(p, isWelcome = false) {
  const mates = [];
  for (const other of players.values()) {
    if (other.id !== p.id && other.roomKey === p.roomKey) mates.push(publicState(other));
  }
  send(p.ws, {
    type: isWelcome ? 'welcome' : 'snapshot',
    id: p.id, online: players.size, channel: p.channel, mapId: p.mapId,
    channels: channelCounts(), maxPerChannel: MAX_PER_CHANNEL, channelCount: CHANNELS,
    players: mates, mobs: getRoomMobsList(p.roomKey),
    worldBoss: publicWorldBossState(), rates: publicRatesState(), ops: effectiveOpsFor(p.username), // v3506 v3509
    mobDifficulty: serverMobDifficulty, // v3737
  });
}

// === Static frontend (single-service deployment) ===
// Exact allowlist only: no directory traversal surface, no source/data files.
const STATIC_FILES = new Map([
  ['/', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/index.html', { file: 'index.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }],
  ['/version.json', { file: 'version.json', type: 'application/json; charset=utf-8', cache: 'no-cache' }],
  ['/changelog.json', { file: 'changelog.json', type: 'application/json; charset=utf-8', cache: 'no-cache' }], // v3683 player changelog single source
  ['/sw.js', { file: 'sw.js', type: 'text/javascript; charset=utf-8', cache: 'no-cache' }],
  ['/manifest.webmanifest', { file: 'manifest.webmanifest', type: 'application/manifest+json; charset=utf-8', cache: 'no-cache' }],
  ['/icon-192.png', { file: 'icon-192.png', type: 'image/png', cache: 'public, max-age=604800, stale-while-revalidate=86400' }],
  ['/icon-512.png', { file: 'icon-512.png', type: 'image/png', cache: 'public, max-age=604800, stale-while-revalidate=86400' }],
  ['/apple-touch-icon.png', { file: 'apple-touch-icon.png', type: 'image/png', cache: 'public, max-age=604800, stale-while-revalidate=86400' }],
  ['/vanguard-atlas.webp', { file: 'vanguard-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3460 atlas
  ['/vfx-vanguard-cleave.webp', { file: 'vfx-vanguard-cleave.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3692 skill VFX sheet
  ['/vfx-vanguard-whirl.webp', { file: 'vfx-vanguard-whirl.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3692 skill VFX sheet
  ['/vfx-mage-bolt.webp', { file: 'vfx-mage-bolt.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3692 skill VFX sheet
  ['/vfx-mage-frost.webp', { file: 'vfx-mage-frost.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3692 skill VFX sheet
  ['/vfx-ranger-multi.webp', { file: 'vfx-ranger-multi.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3692 skill VFX sheet
  ['/vfx-ranger-trap.webp', { file: 'vfx-ranger-trap.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3692 skill VFX sheet
  ['/vanguard-atlas-240.webp', { file: 'vanguard-atlas-240.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3691 paladin 240-frame atlas
  ['/male-paladin-atlas240-192.webp', { file: 'male-paladin-atlas240-192.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3715 GPT male paladin 240 trial atlas (192 cells)
  ['/mage-atlas.webp', { file: 'mage-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3476 mage atlas
  ['/ranger-atlas.webp', { file: 'ranger-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3479 ranger atlas
  ['/cleric-atlas.webp', { file: 'cleric-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3482 cleric atlas
  ['/assassin-atlas.webp', { file: 'assassin-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3485 assassin atlas
  ['/lancer-atlas.webp', { file: 'lancer-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3496 lancer atlas
  ['/berserker-atlas.webp', { file: 'berserker-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3500 berserker atlas
  ['/bard-atlas.webp', { file: 'bard-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3501 bard atlas
  ['/druid-atlas.webp', { file: 'druid-atlas.webp', type: 'image/webp', cache: 'public, max-age=604800, stale-while-revalidate=86400' }], // v3502 druid atlas
  ['/admin.html', { file: 'admin.html', type: 'text/html; charset=utf-8', cache: 'no-cache' }], // v3487 GM panel (API still requires ADMIN_KEY)
  ['/favicon.ico', { file: 'icon-192.png', type: 'image/png', cache: 'public, max-age=604800, stale-while-revalidate=86400' }],
]);
const _gzipCache = new Map();
function serveStatic(req, res, pathname) {
  const entry = STATIC_FILES.get(pathname);
  if (!entry || (req.method !== 'GET' && req.method !== 'HEAD')) return false;
  const filePath = path.join(__dirname, entry.file);
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) { res.writeHead(404); res.end('Not Found'); return; }
    const ae = String(req.headers['accept-encoding'] || '');
    const wantsBr = /\bbr\b/.test(ae) && entry.type.startsWith('text/') && typeof zlib.brotliCompressSync === 'function'; // v3300 brotli preferred
    const wantsGzip = !wantsBr && /gzip/.test(ae) && entry.type.startsWith('text/');
    const encTag = wantsBr ? '-br' : wantsGzip ? '-gz' : '';
    const etag = '"' + stat.size + '-' + Math.floor(stat.mtimeMs) + encTag + '"'; // v3303 ETag: unchanged build revalidates with 304 instead of full re-download
    const headers = { 'Content-Type': entry.type, 'Cache-Control': entry.cache, 'X-Content-Type-Options': 'nosniff', 'Vary': 'Accept-Encoding', 'ETag': etag };
    if (String(req.headers['if-none-match'] || '').split(',').map((t) => t.trim().replace(/^W\//, '')).includes(etag)) { res.writeHead(304, headers); res.end(); return; }
    if (wantsBr || wantsGzip) {
      const enc = wantsBr ? 'br' : 'gzip';
      const key = enc + ':' + entry.file + ':' + stat.mtimeMs + ':' + stat.size;
      let gz = _gzipCache.get(key);
      if (!gz) { const raw = fs.readFileSync(filePath); gz = wantsBr ? zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : zlib.gzipSync(raw, { level: 9 }); if (_gzipCache.size > 8) _gzipCache.clear(); _gzipCache.set(key, gz); }
      headers['Content-Encoding'] = enc; headers['Content-Length'] = gz.length;
      res.writeHead(200, headers);
      res.end(req.method === 'HEAD' ? undefined : gz);
      return;
    }
    headers['Content-Length'] = stat.size;
    res.writeHead(200, headers);
    if (req.method === 'HEAD') { res.end(); return; }
    fs.createReadStream(filePath).pipe(res);
  });
  return true;
}

// === HTTP Server (Health + Auth + Cloud Save + World Boss Status/Trigger) ===
const server = http.createServer(async (req, res) => {
  const _cors = corsOrigin(req);
  if (_cors) res.setHeader('Access-Control-Allow-Origin', _cors);
  res.setHeader('Vary', 'Origin');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Admin-Key');
  if (req.method === 'OPTIONS') { res.writeHead(204); res.end(); return; }

  let reqUrl = String(req.url || '/').split('?')[0];
  try { reqUrl = decodeURIComponent(reqUrl); } catch { res.writeHead(400); res.end('Bad Request'); return; }

  if (serveStatic(req, res, reqUrl)) return;

  if (reqUrl === '/health') {
    try {
      const counts = await db.getCounts();
      sendJson(res, 200, {
        ok: true,
        service: 'aether-realms-mmo-server',
        version: '4.2.1',
        storage: db.mode,
        online: players.size,
        channelCount: CHANNELS,
        maxPerChannel: MAX_PER_CHANNEL,
        channels: channelCounts(),
        activeRooms: roomMobs.size,
        activeTrades: trades.size,
        accounts: counts.accounts,
        savedCharacters: counts.savedCharacters,
        tradesLogged: counts.trades,
        worldBoss: publicWorldBossState(),
        maintenance: maintenanceState(), rates: publicRatesState(), ops: effectiveOpsFor(''), // v3506 v3509
        uptimeSec: Math.round(process.uptime()),
      });
    } catch {
      sendJson(res, 500, { ok: false, error: 'DATABASE_ERROR' });
    }
    return;
  }

  if (reqUrl === '/api/leaderboard' && req.method === 'GET') {
    try {
      const board = await buildLeaderboard();
      sendJson(res, 200, { ok: true, board });
    } catch {
      sendJson(res, 500, { ok: false, error: '排行榜讀取失敗' });
    }
    return;
  }
  if (reqUrl === '/api/changelog' && req.method === 'GET') { // v3683 GM-published changelog announcements (player-visible)
    try { // v3688 public: published only (drafts hidden), pinned first then newest
      const all = await db.getChangelogAnnouncements();
      const pub = all.filter(a => a && a.status !== 'draft')
        .sort((x, y) => (y.pinned ? 1 : 0) - (x.pinned ? 1 : 0) || (Number(y.at) || 0) - (Number(x.at) || 0));
      sendJson(res, 200, { ok: true, announcements: pub });
    } catch (e) { sendJson(res, 200, { ok: true, announcements: [] }); }
    return;
  }
  if (reqUrl === '/api/server-rates' && req.method === 'GET') { // v3506 player-visible rates
    sendJson(res, 200, { ok: true, rates: publicRatesState() });
    return;
  }
  if (reqUrl === '/api/server-ops' && req.method === 'GET') { // v3509 player-visible pet/AI limits (global)
    sendJson(res, 200, { ok: true, ops: effectiveOpsFor(''), maintenance: maintenanceState() });
    return;
  }
  if (reqUrl === '/api/worldboss' && req.method === 'GET') {
    sendJson(res, 200, { ok: true, worldBoss: publicWorldBossState() });
    return;
  }

  // v3487 GM backend: every /api/admin/* route requires ADMIN_KEY (timing-safe compare);
  // when ADMIN_KEY is unset the whole backend stays disabled. All writes are audited.
  const isAdminReq = reqUrl.startsWith('/api/admin/') || reqUrl === '/api/worldboss/spawn';
  if (isAdminReq) {
    const given = Buffer.from(String(req.headers['x-admin-key'] || ''));
    const matchKey = (k) => !!k && given.length === Buffer.from(k).length && crypto.timingSafeEqual(given, Buffer.from(k));
    const adminRole = matchKey(ADMIN_KEY) ? 'super' : matchKey(GM_KEY) ? 'gm' : matchKey(SUPPORT_KEY) ? 'support' : null; // v3493
    if (!adminRole) { sendJson(res, 403, { ok: false, error: ADMIN_KEY ? '需要正確的管理金鑰' : 'GM 後台未啟用（伺服器未設定 ADMIN_KEY）' }); return; }
    const GM_ALLOWED = ['/api/admin/grant', '/api/admin/mute', '/api/admin/kick', '/api/admin/announce', '/api/admin/worldboss/spawn', '/api/admin/reports/resolve', '/api/admin/changelog', '/api/admin/changelog/delete']; // v3514 v3683 changelog announcements
    if (req.method === 'POST' && adminRole === 'support') { sendJson(res, 403, { ok: false, error: '客服唯讀權限不可執行寫入操作' }); return; }
    if (req.method === 'POST' && adminRole === 'gm' && !GM_ALLOWED.includes(reqUrl)) { sendJson(res, 403, { ok: false, error: 'GM 權限不足，此操作需超級管理員' }); return; }
    try {
      const summarize = (row) => {
        const chars = row.data && Array.isArray(row.data.characters) ? row.data.characters
          : (row.data && row.data.name ? [row.data] : []);
        return { id: row.id, username: row.username, createdAt: row.createdAt,
          bannedUntil: row.bannedUntil || 0, banReason: row.banReason || '', mutedUntil: row.mutedUntil || 0, // v3490
          online: [...players.values()].some(p => p.accountId === row.id),
          characters: chars.filter(Boolean).map(c => ({ name: c.name, classId: c.classId || c.clsId || '',
            lv: Math.max(0, Number(c.lv) || 0), gold: Math.max(0, Math.floor(Number(c.gold) || 0)),
            diamonds: Math.max(0, Math.floor(Number(c.diamonds) || 0)),
            faith: Math.max(0, Math.floor(Number(c.faith) || 0)),
            inventory: Array.isArray(c.inventory) ? c.inventory.length : 0,
            gmMailUnclaimed: Array.isArray(c.gmMail) ? c.gmMail.filter(m => m && !m.claimed).length : 0,
            moveSnapshot: (() => { const m = c.moveSnapshot; if (!m || typeof m !== 'object') return null; const cl = (v, hi) => Math.min(hi, Math.max(0, Number(v) || 0)); return { speed: cl(m.speed, 100), base: cl(m.base, 20), guardian: cl(m.guardian, 10), mount: cl(m.mount, 10), passive: cl(m.passive, 10), zodiac: cl(m.zodiac, 10), gale: cl(m.gale, 1), patron: cl(m.patron, 1), totalPct: cl(m.totalPct, 20), at: Math.max(0, Number(m.at) || 0) }; })() })) }; // v3489 v3758 read-only move snapshot
      };
      if (reqUrl === '/api/admin/changelog' && req.method === 'GET') { // v3683
        sendJson(res, 200, { ok: true, announcements: await db.getChangelogAnnouncements() });
        return;
      }
      if (reqUrl === '/api/admin/overview' && req.method === 'GET') {
        const counts = await db.getCounts();
        const all = await db.adminSearchUsers('', 1000);
        let characters = 0, totalGold = 0, totalDiamonds = 0, banned = 0, muted = 0; // v3492 status detail
        for (const row of all) { const s = summarize(row); characters += s.characters.length;
          if (s.bannedUntil > Date.now()) banned++;
          if (s.mutedUntil > Date.now()) muted++;
          for (const c of s.characters) { totalGold += c.gold; totalDiamonds += c.diamonds; } }
        sendJson(res, 200, { ok: true, role: adminRole, stats: { online: players.size, accounts: counts.accounts,
          savedCharacters: counts.savedCharacters, characters, totalGold, totalDiamonds, banned, muted,
          trades: counts.trades, channels: channelCounts(), activeRooms: roomMobs.size,
          memoryMB: Math.round(process.memoryUsage().rss / 1048576), nodeVersion: process.version,
          worldBoss: publicWorldBossState(),
          storage: db.mode, uptimeSec: Math.round(process.uptime()),
          onlineList: [...players.values()].map(p => ({ name: p.name, lv: p.lv, mapId: p.mapId, username: p.username || '' })) } });
        return;
      }
      if (reqUrl === '/api/admin/users' && req.method === 'GET') {
        const q = new URL(req.url, 'http://x').searchParams.get('q') || '';
        const rows = await db.adminSearchUsers(q.slice(0, 40), 30);
        sendJson(res, 200, { ok: true, users: rows.map(summarize) });
        return;
      }
      if (reqUrl === '/api/admin/audit' && req.method === 'GET') {
        const action = cleanText(new URL(req.url, 'http://x').searchParams.get('action') || '', 32);
        sendJson(res, 200, { ok: true, entries: await db.adminListAudit(100, action) }); // v3492 filter
        return;
      }
      if (reqUrl === '/api/admin/analytics' && req.method === 'GET') { // v3494 data analytics
        const all = await db.adminSearchUsers('', 1000);
        const lvBuckets = { '1-9': 0, '10-29': 0, '30-59': 0, '60-99': 0, '100+': 0 };
        const classCounts = {}; const rich = []; const newByDay = {};
        const weekAgo = Date.now() - 7 * 86400000;
        for (const row of all) {
          if (row.createdAt >= weekAgo) { const d = new Date(row.createdAt).toISOString().slice(0, 10); newByDay[d] = (newByDay[d] || 0) + 1; }
          for (const c of summarize(row).characters) {
            const b = c.lv < 10 ? '1-9' : c.lv < 30 ? '10-29' : c.lv < 60 ? '30-59' : c.lv < 100 ? '60-99' : '100+';
            lvBuckets[b]++; classCounts[c.classId || 'unknown'] = (classCounts[c.classId || 'unknown'] || 0) + 1;
            rich.push({ name: c.name, lv: c.lv, gold: c.gold, diamonds: c.diamonds });
          }
        }
        rich.sort((a, b) => b.gold - a.gold);
        sendJson(res, 200, { ok: true, analytics: { lvBuckets, classCounts, newByDay, topGold: rich.slice(0, 10),
          sampledAccounts: all.length } });
        return;
      }
      if (reqUrl === '/api/admin/snapshots' && req.method === 'GET') { // v3503 save snapshots
        const userId = new URL(req.url, 'http://x').searchParams.get('userId') || '';
        sendJson(res, 200, { ok: true, snapshots: await db.adminListSnapshots(userId) });
        return;
      }
      if (reqUrl === '/api/admin/audit.csv' && req.method === 'GET') { // v3504 audit CSV export (super only)
        if (adminRole !== 'super') { sendJson(res, 403, { ok: false, error: '審計匯出需超級管理員' }); return; }
        const entries = await db.adminListAudit(1000, '');
        const escCsv = (v) => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
        const csv = '\ufefftime,action,target,detail\n' + entries.map(e =>
          [new Date(e.createdAt).toISOString(), e.action, e.target, JSON.stringify(e.detail || {})].map(escCsv).join(',')).join('\n');
        res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="aether-audit.csv"' });
        res.end(csv);
        return;
      }
      if (reqUrl === '/api/admin/gift-codes' && req.method === 'GET') { // v3497 gift code list
        sendJson(res, 200, { ok: true, codes: await db.adminListGiftCodes() });
        return;
      }
      if (reqUrl === '/api/admin/rates' && req.method === 'GET') { // v3506 GM rates (read: all roles)
        sendJson(res, 200, { ok: true, rates: publicRatesState() });
        return;
      }
      if (reqUrl === '/api/admin/mob-difficulty' && req.method === 'GET') { // v3737 read all roles + preview
        const q = new URL(req.url, 'http://x').searchParams;
        const sel = { mapId: cleanText(q.get('mapId') || '', 64), type: cleanText(q.get('type') || '', 64), uid: cleanText(q.get('uid') || '', 64) };
        const eff = mobDifficultyFor(sel.mapId, sel.type, sel.uid);
        const t = SERVER_MOB_TABLE[sel.type];
        const _caps = t ? serverMobStatCaps(t.lv, t.isBoss) : null;
        const baseHp = t ? Math.min(t.hp, _caps.hp) : null;
        const baseAtk = t ? Math.min(t.atk, _caps.atk) : null; // v3738 preview atk/def before/after
        const baseDef = t ? Math.min(t.def, _caps.def) : null;
        sendJson(res, 200, { ok: true, difficulty: serverMobDifficulty, presets: MOB_DIFFICULTY_PRESETS,
          catalog: { maps: [...MOB_DIFFICULTY_MAP_IDS], types: Object.entries(SERVER_MOB_TABLE).map(([id, v]) => ({ id, name: v.name, lv: v.lv, isBoss: !!v.isBoss })) },
          preview: { ...sel, ...eff, baseHp, effectiveHp: baseHp ? Math.max(1, Math.round(baseHp * eff.hp)) : null,
            baseAtk, effectiveAtk: baseAtk !== null ? Math.round(baseAtk * eff.atk) : null,
            baseDef, effectiveDef: baseDef !== null ? Math.round(baseDef * eff.def) : null,
            priority: '單怪 > 類型 > 地圖 > 全服（覆蓋不疊加）',
            appliesTo: '新生／重生怪物（含世界王新生，依類型 > 地圖 > 全服）；不改冷卻、速度、掉落與獎勵',
            authorityNote: 'HP 由伺服器於新生／重生時套用；攻／防倍率隨新生怪物下發、由戰鬥端套用，非完整伺服器權威結算。世界王僅 HP 套用（無攻防戰鬥路徑，攻／防倍率僅記錄）。' } });
        return;
      }
      if (reqUrl === '/api/admin/ops' && req.method === 'GET') { // v3509 GM ops (read: all roles)
        sendJson(res, 200, { ok: true, ops: serverOpsConfig, maintenance: maintenanceState() });
        return;
      }
      if (reqUrl === '/api/admin/reports' && req.method === 'GET') { // v3514 report tickets
        const status = cleanText(new URL(req.url, 'http://x').searchParams.get('status') || '', 16);
        sendJson(res, 200, { ok: true, reports: await db.adminListReports(['open','resolved','dismissed'].includes(status) ? status : '') });
        return;
      }
      if (reqUrl === '/api/admin/trades' && req.method === 'GET') { // v3520 trade ledger (all roles read)
        const q = new URL(req.url, 'http://x').searchParams;
        sendJson(res, 200, { ok: true, trades: await db.adminListTradeLogs(q.get('limit') || 100) });
        return;
      }
      if (reqUrl === '/api/admin/login-logs' && req.method === 'GET') { // v3525 login audit (all roles read)
        const q = new URL(req.url, 'http://x').searchParams;
        sendJson(res, 200, { ok: true, logs: await db.adminListLoginLogs(q.get('limit') || 100, cleanText(q.get('username') || '', 64)) });
        return;
      }
      if (reqUrl === '/api/admin/anomalies' && req.method === 'GET') { // v3522 anomaly scan (read-only, all roles)
        const all = await db.adminSearchUsers('', 1000);
        const alerts = [];
        const badNum = (v) => v !== undefined && v !== null && !Number.isFinite(Number(v));
        for (const row of all) {
          const chars = row.data && Array.isArray(row.data.characters) ? row.data.characters
            : (row.data && row.data.name ? [row.data] : []);
          for (const c of chars.filter(Boolean)) {
            const push = (type, detail) => alerts.push({ username: row.username, name: c.name || '', type, detail });
            for (const f of ['gold','diamonds','faith','exp','lv'])
              if (badNum(c[f])) push('nonfinite', f + '=' + String(c[f]).slice(0, 24));
            if (Number(c.gold) < 0) push('negative', 'gold=' + c.gold);
            if (Number(c.diamonds) < 0) push('negative', 'diamonds=' + c.diamonds);
            if (Number(c.gold) > 50000000) push('huge_gold', 'gold=' + Math.floor(Number(c.gold)));
            if (Number(c.diamonds) > 1000000) push('huge_diamonds', 'diamonds=' + Math.floor(Number(c.diamonds)));
            if (Number(c.lv) > 300) push('huge_lv', 'lv=' + c.lv);
            const inv = Array.isArray(c.inventory) ? c.inventory : [];
            if (inv.length > 400) push('huge_inventory', 'inventory=' + inv.length);
            const seen = new Set(); let dup = 0;
            for (const it of inv) { if (!it || it.uid === undefined) continue;
              const k = String(it.uid); if (seen.has(k)) dup++; seen.add(k); }
            if (dup) push('dup_uid', 'duplicate item uid x' + dup);
          }
        }
        sendJson(res, 200, { ok: true, anomalies: alerts.slice(0, 200),
          scannedAccounts: all.length, totalAlerts: alerts.length });
        return;
      }
      if (reqUrl === '/api/admin/auctions' && req.method === 'GET') { // v3491 auction monitor
        const list = await db.listAuctions(100);
        sendJson(res, 200, { ok: true, auctions: list.map(a => ({ id: a.id, sellerName: a.sellerName,
          itemName: a.item && a.item.name || '', rarity: a.item && a.item.rarity || '', price: a.price, createdAt: a.createdAt })) });
        return;
      }
      if (req.method === 'POST') {
        const body = await readJsonBody(req);
        if (reqUrl === '/api/admin/ban') {
          const days = Math.min(365, Math.max(0, Number(body.days) || 0));
          const until = days > 0 ? Date.now() + days * 86400000 : 0;
          const reason = cleanText(body.reason || '', 120);
          const ok = await db.adminSetBan(String(body.userId || ''), until, reason);
          if (!ok) { sendJson(res, 404, { ok: false, error: '找不到帳號' }); return; }
          let kicked = 0;
          if (until) for (const p of players.values()) if (p.accountId === body.userId) { try { p.ws.close(4003, 'banned'); kicked++; } catch {} }
          await db.adminAudit(days > 0 ? 'ban' : 'unban', body.userId, { days, reason, kicked });
          sendJson(res, 200, { ok: true, bannedUntil: until, kicked });
          return;
        }
        if (reqUrl === '/api/admin/kick') {
          let kicked = 0;
          for (const p of players.values()) if (p.accountId === body.userId) { try { p.ws.close(4002, 'kicked by GM'); kicked++; } catch {} }
          await db.adminAudit('kick', body.userId, { kicked });
          sendJson(res, 200, { ok: true, kicked });
          return;
        }
        if (reqUrl === '/api/admin/adjust') {
          const patch = (body.patch && typeof body.patch === 'object') ? body.patch : {};
          const result = await db.adminAdjustCharacter(String(body.userId || ''), cleanText(body.charName || '', 24), patch);
          await db.adminAudit('adjust', body.userId, { charName: body.charName, patch, before: result.before, after: result.after });
          sendJson(res, 200, { ok: true, character: result.after, updatedAt: result.updatedAt });
          return;
        }
        if (reqUrl === '/api/admin/changelog') { // v3683 publish; v3688 draft/pin/category
          const title = cleanText(body.title || '', 60);
          const text = cleanText(body.body || '', 500);
          if (!title || !text) { sendJson(res, 400, { ok: false, error: '公告標題與內容不可空白' }); return; }
          const cats = ['新增功能', '遊戲優化', '錯誤修復', '職業平衡', '活動公告', '已知問題'];
          const list = await db.getChangelogAnnouncements();
          const entry = { id: 'ann' + Date.now().toString(36), title, body: text, at: Date.now(),
            date: new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10),
            status: body.status === 'draft' ? 'draft' : 'published',
            pinned: !!body.pinned,
            category: cats.includes(body.category) ? body.category : '活動公告' };
          list.unshift(entry);
          await db.setChangelogAnnouncements(list.slice(0, 50));
          await db.adminAudit(entry.status === 'draft' ? 'changelog_draft' : 'changelog_publish', '', { title });
          sendJson(res, 200, { ok: true, entry, announcements: list.slice(0, 50) });
          return;
        }
        if (reqUrl === '/api/admin/changelog/update') { // v3688 draft->publish, pin toggle, edit
          const id = String(body.id || '');
          const cats = ['新增功能', '遊戲優化', '錯誤修復', '職業平衡', '活動公告', '已知問題'];
          const list = await db.getChangelogAnnouncements();
          const entry = list.find(a => a && a.id === id);
          if (!entry) { sendJson(res, 404, { ok: false, error: '找不到公告' }); return; }
          if (body.status === 'draft' || body.status === 'published') {
            entry.status = body.status;
            if (body.status === 'published') { entry.at = Date.now();
              entry.date = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10); }
          }
          if (typeof body.pinned === 'boolean') entry.pinned = body.pinned;
          if (cats.includes(body.category)) entry.category = body.category;
          if (body.title !== undefined) entry.title = cleanText(body.title || '', 60) || entry.title;
          if (body.body !== undefined) entry.body = cleanText(body.body || '', 500) || entry.body;
          await db.setChangelogAnnouncements(list);
          await db.adminAudit('changelog_update', '', { id, status: entry.status, pinned: !!entry.pinned });
          sendJson(res, 200, { ok: true, entry, announcements: list });
          return;
        }
        if (reqUrl === '/api/admin/changelog/delete') { // v3683
          const id = String(body.id || '');
          const list = (await db.getChangelogAnnouncements()).filter(a => a.id !== id);
          await db.setChangelogAnnouncements(list);
          await db.adminAudit('changelog_delete', '', { id });
          sendJson(res, 200, { ok: true, announcements: list });
          return;
        }
        if (reqUrl === '/api/admin/announce') {
          const text = cleanText(body.text || '', 200);
          if (!text) { sendJson(res, 400, { ok: false, error: '公告內容不可空白' }); return; }
          broadcastAll({ type: 'chat', scope: 'system', name: '📢 系統公告', from: '📢 系統公告', text, at: Date.now() }); // v3492 client reads msg.name
          await db.adminAudit('announce', '', { text, sent: players.size });
          sendJson(res, 200, { ok: true, sent: players.size });
          return;
        }
        if (reqUrl === '/api/admin/grant') { // v3489 GM item/currency grant via mail
          const charName = cleanText(body.charName || '', 24);
          const result = await db.adminGrantMail(String(body.userId || ''), charName, body.mail || {});
          let pushed = 0;
          for (const p of players.values()) if (p.accountId === body.userId && p.name === charName) { send(p.ws, { type: 'gmMail', mail: result.mail }); pushed++; }
          await db.adminAudit('grant', body.userId, { charName, mail: result.mail, pushed });
          sendJson(res, 200, { ok: true, mail: result.mail, pushed, updatedAt: result.updatedAt });
          return;
        }
        if (reqUrl === '/api/admin/mute') { // v3490 GM chat mute
          const hours = Math.min(24 * 365, Math.max(0, Number(body.hours) || 0));
          const until = hours > 0 ? Date.now() + hours * 3600000 : 0;
          const ok = await db.adminSetMute(String(body.userId || ''), until);
          if (!ok) { sendJson(res, 404, { ok: false, error: '找不到帳號' }); return; }
          for (const p of players.values()) if (p.accountId === body.userId) p.mutedUntil = until;
          await db.adminAudit(hours > 0 ? 'mute' : 'unmute', body.userId, { hours, until });
          sendJson(res, 200, { ok: true, mutedUntil: until });
          return;
        }
        if (reqUrl === '/api/admin/rename-account') { // v3752 GM rename login account (super only: not in GM_ALLOWED)
          const newUsername = normalizeUsername(body.newUsername);
          if (!isValidUsername(newUsername)) { sendJson(res, 400, { ok: false, error: '帳號需為 2～20 個中英數字或底線' }); return; }
          const r = await db.adminRenameUser(String(body.userId || ''), newUsername);
          if (!r.ok && r.code === 'NOT_FOUND') { sendJson(res, 404, { ok: false, error: '找不到帳號' }); return; }
          if (!r.ok && r.code === 'NAME_TAKEN') { sendJson(res, 409, { ok: false, code: 'NAME_TAKEN', error: '此帳號已被使用' }); return; }
          if (!r.ok) { sendJson(res, 400, { ok: false, code: r.code, error: '新帳號與目前相同' }); return; }
          await revokeTokens(body.userId); // v3752 old-name sessions revoked (v3754 persisted)
          let kicked = 0;
          for (const pl of players.values()) if (pl.accountId === body.userId) { try { pl.ws.close(4002, 'account renamed by GM'); kicked++; } catch {} }
          await db.adminAudit('rename_account', body.userId, { oldUsername: r.oldUsername, newUsername: r.newUsername, kicked, role: adminRole });
          sendJson(res, 200, { ok: true, oldUsername: r.oldUsername, newUsername: r.newUsername, kicked });
          return;
        }
        if (reqUrl === '/api/admin/reset-password') { // v3491 GM reset (password never audited); v3752 revoke old logins
          const password = String(body.password || '');
          if (password.length < 4 || password.length > 64) { sendJson(res, 400, { ok: false, error: '新密碼長度需為 4～64 字' }); return; }
          const salt = crypto.randomBytes(16).toString('hex');
          const ok = await db.updateUserPassword(String(body.userId || ''), salt, hashPassword(password, salt));
          if (!ok) { sendJson(res, 404, { ok: false, error: '找不到帳號' }); return; }
          await revokeTokens(body.userId); // v3752 pre-reset tokens revoked (v3754 persisted)
          let kicked = 0;
          for (const pl of players.values()) if (pl.accountId === body.userId) { try { pl.ws.close(4002, 'password reset by GM'); kicked++; } catch {} }
          await db.adminAudit('reset_password', body.userId, { kicked, role: adminRole });
          sendJson(res, 200, { ok: true, kicked });
          return;
        }
        if (reqUrl === '/api/admin/auction/delist') { // v3491 GM delist returns item to seller
          const r = await db.adminDelistAuction(String(body.id || ''));
          await db.adminAudit('auction_delist', r.sellerId, { id: r.id, sellerName: r.sellerName, itemName: r.item && r.item.name, price: r.price, returned: r.returned });
          sendJson(res, 200, { ok: true, delisted: { id: r.id, sellerName: r.sellerName, returned: r.returned } });
          return;
        }
        if (reqUrl === '/api/admin/delete-character') { // v3495 super only (role gate above), snapshot recoverable
          const charName = cleanText(body.charName || '', 24);
          if (body.confirm !== charName) { sendJson(res, 400, { ok: false, error: '請輸入角色名確認刪除' }); return; }
          const r = await db.adminDeleteCharacter(String(body.userId || ''), charName);
          let kicked = 0;
          for (const p of players.values()) if (p.accountId === body.userId && p.name === charName) { try { p.ws.close(4004, 'character deleted by GM'); kicked++; } catch {} }
          await db.adminAudit('delete_character', body.userId, { charName, removedLv: r.removed.lv, remaining: r.remaining, kicked, role: adminRole });
          sendJson(res, 200, { ok: true, removed: r.removed, remaining: r.remaining, kicked });
          return;
        }
        if (reqUrl === '/api/admin/gift-codes/create') { // v3497 super only (not in GM_ALLOWED)
          const entry = await db.adminCreateGiftCode(body || {});
          await db.adminAudit('gift_create', entry.code, { maxUses: entry.maxUses, expiresAt: entry.expiresAt, reward: entry.reward, role: adminRole });
          sendJson(res, 200, { ok: true, code: entry });
          return;
        }
        if (reqUrl === '/api/admin/gift-codes/disable') { // v3497 super only
          const r = await db.adminDisableGiftCode(body && body.code);
          await db.adminAudit('gift_disable', r.code, { role: adminRole });
          sendJson(res, 200, { ok: true, code: r });
          return;
        }
        if (reqUrl === '/api/admin/snapshots/restore') { // v3503 super only, confirm + kick online
          if (body.confirm !== 'RESTORE') { sendJson(res, 400, { ok: false, error: '請輸入 RESTORE 確認還原' }); return; }
          const r = await db.adminRestoreSnapshot(String(body.userId || ''), String(body.id || ''));
          let kicked = 0;
          for (const p of players.values()) if (p.accountId === body.userId) { try { p.ws.close(4005, 'save restored by GM'); kicked++; } catch {} }
          await db.adminAudit('snapshot_restore', body.userId, { snapshotId: r.snapshotId, snapshotUpdatedAt: r.snapshotUpdatedAt, kicked, role: adminRole });
          sendJson(res, 200, { ok: true, restored: r, kicked });
          return;
        }
        if (reqUrl === '/api/admin/rates') { // v3506 super only (not in GM_ALLOWED), audited, live broadcast
          const before = { ...serverRatesConfig };
          serverRatesConfig = await db.setServerRates(body || {});
          await db.adminAudit('rates_update', '', { before, after: serverRatesConfig, role: adminRole });
          const st = publicRatesState();
          _ratesSig = JSON.stringify(st.effective) + '|' + st.active;
          broadcastRates(st.active
            ? `🎉 全服倍率${st.config.label ? '【' + st.config.label + '】' : ''}即時生效：${ratesText(st.effective)}${st.config.endsAt ? '，至 ' + new Date(st.config.endsAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) : '（無結束時間）'}！`
            : st.upcoming
              ? `📅 全服倍率活動${st.config.label ? '【' + st.config.label + '】' : ''}已排程：${ratesText(st.config)}，${new Date(st.config.startsAt).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' })} 開始。`
              : '全服倍率已調整（目前時段未生效，經驗／金幣／掉寶／信仰 ×1）。');
          sendJson(res, 200, { ok: true, rates: st });
          return;
        }
        if (reqUrl === '/api/admin/mob-difficulty') { // v3737 super only, audited, broadcast; newborns only
          const before = JSON.parse(JSON.stringify(serverMobDifficulty));
          const next = JSON.parse(JSON.stringify(serverMobDifficulty));
          const action = String(body.action || 'set');
          const scope = String(body.scope || 'global');
          const key = String(body.key || '').trim();
          const bucket = { map: 'maps', type: 'types', mob: 'mobs' }[scope];
          if (action === 'reset') { next.global = { hp: 1, atk: 1, def: 1 }; next.maps = {}; next.types = {}; next.mobs = {}; }
          else if (scope === 'global') {
            if (action === 'delete') next.global = { hp: 1, atk: 1, def: 1 };
            else if (action === 'set') next.global = { hp: body.hp, atk: body.atk, def: body.def };
            else throw new Error('未知的怪物強度操作');
          } else if (bucket) {
            if (!/^[A-Za-z0-9_-]{1,64}$/.test(key)) throw new Error('怪物強度編號非法（英數、底線、連字號，1-64 字）');
            if (action === 'delete') delete next[bucket][key]; // delete stays allowed so legacy unknown entries can be cleaned up
            else if (action === 'set') { validateMobDifficultyKey(scope, key); next[bucket][key] = { hp: body.hp, atk: body.atk, def: body.def }; } // v3738 unknown id rejected
            else throw new Error('未知的怪物強度操作');
          } else throw new Error('未知的怪物強度範圍');
          serverMobDifficulty = await db.setMobDifficulty(next); // strict: illegal preset rejected
          await db.adminAudit('mob_difficulty_update', key, { action, scope, before, after: serverMobDifficulty, role: adminRole });
          broadcastAll({ type: 'mobDifficulty', difficulty: serverMobDifficulty });
          broadcastAll({ type: 'chat', scope: 'system', name: '📢 系統公告', from: '📢 系統公告',
            text: '⚔️ GM 已調整怪物強度，新生／重生的怪物即刻適用（已在場怪物不變）。', at: Date.now() });
          sendJson(res, 200, { ok: true, difficulty: serverMobDifficulty });
          return;
        }
        if (reqUrl === '/api/admin/ops') { // v3509 super only (not in GM_ALLOWED), audited, live broadcast
          const before = JSON.parse(JSON.stringify(serverOpsConfig));
          serverOpsConfig = await db.setServerOps(body || {});
          await db.adminAudit('ops_update', '', { before, after: serverOpsConfig, role: adminRole });
          const c = serverOpsConfig;
          broadcastOps(c.maintenanceEnabled // v3512
            ? `🛠️ 伺服器維護模式已開啟：${c.maintenanceMessage}（白名單帳號仍可登入，已在線玩家請先存檔）`
            : `⚙️ 上限已調整：出戰寵物 ${c.petLimit} 隻、一般 AI ${c.aiNormalLimit} 名、鑽石 AI 最多再 ${c.aiDiamondLimit} 名；守護神一般 ${c.guardianNormalLimit ?? 1} 種＋鑽石最多再 ${c.guardianDiamondLimit ?? 8} 種（💎${c.guardianDiamondPrice ?? 30} 起、鑽石級加成 ×${c.guardianDiamondPower ?? 1.5}）；星宮通行證 💎${c.zodiacPassPrice ?? 60}／${c.zodiacPassMinutes ?? 60} 分鐘無限進出；每日重啟 ${c.dailyRestartEnabled ? '開啟' : '關閉'}（台北 ${String(c.restartHour).padStart(2, '0')}:${String(c.restartMinute).padStart(2, '0')}）。`);
          sendJson(res, 200, { ok: true, ops: serverOpsConfig, maintenance: maintenanceState() });
          return;
        }
        if (reqUrl === '/api/admin/reports/resolve') { // v3514 GM/super handle ticket, audited
          const status = ['open','resolved','dismissed'].includes(body.status) ? body.status : 'resolved';
          const r = await db.adminResolveReport(String(body.id || ''), status, cleanText(body.note || '', 200));
          await db.adminAudit('report_resolve', r.id, { status, role: adminRole });
          sendJson(res, 200, { ok: true, report: r });
          return;
        }
        if (reqUrl === '/api/admin/restart') { // v3510 super only, confirm + countdown + auto-save notice
          if (body.confirm !== 'RESTART') { sendJson(res, 400, { ok: false, error: '請輸入 RESTART 確認立即重啟' }); return; }
          const delaySec = Math.min(600, Math.max(10, Math.floor(Number(body.delaySec) || 60)));
          const message = cleanText(body.message || '', 120);
          const at = scheduleRestart(delaySec, message);
          await db.adminAudit('server_restart', '', { delaySec, message, at, online: players.size, role: adminRole });
          sendJson(res, 200, { ok: true, restartAt: at, delaySec, online: players.size });
          return;
        }
        if (reqUrl === '/api/admin/restart/cancel') { // v3510 super only
          const cancelled = cancelRestart(true);
          await db.adminAudit('server_restart_cancel', '', { cancelled, role: adminRole });
          sendJson(res, 200, { ok: true, cancelled });
          return;
        }
        if (reqUrl === '/api/admin/worldboss/spawn' || reqUrl === '/api/worldboss/spawn') {
          if (!worldBoss) spawnWorldBoss();
          await db.adminAudit('worldboss_spawn', '', {});
          sendJson(res, 200, { ok: true, worldBoss: publicWorldBossState() });
          return;
        }
      }
      sendJson(res, 404, { ok: false, error: '未知 GM 操作' });
    } catch (e) {
      sendJson(res, 400, { ok: false, error: String(e && e.message || 'GM 操作失敗').slice(0, 200) });
    }
    return;
  }

  if (reqUrl === '/api/report' && req.method === 'POST') { // v3514 player report ticket
    const auth = verifyToken(getBearerToken(req));
    if (!auth) { sendJson(res, 401, { ok: false, error: '請先登入雲端帳號' }); return; }
    try {
      const body = await readJsonBody(req);
      const category = ['cheat','harass','scam','bug','other'].includes(body.category) ? body.category : 'other';
      const targetName = cleanText(body.targetName || '', 24);
      const detail = cleanText(body.detail || '', 300);
      if (!detail) { sendJson(res, 400, { ok: false, error: '請填寫檢舉說明' }); return; }
      const r = await db.createReport({ userId: auth.uid, reporterName: cleanText(body.reporterName || auth.un, 24),
        targetName, category, detail });
      await db.adminAudit('report_create', r.id, { userId: auth.uid, targetName, category });
      sendJson(res, 201, { ok: true, report: r });
    } catch (e) { sendJson(res, 400, { ok: false, error: String(e && e.message || '檢舉送出失敗').slice(0, 200) }); }
    return;
  }
  if (reqUrl === '/api/gift/redeem' && req.method === 'POST') { // v3497 player gift code redeem -> GM mail
    const auth = verifyToken(getBearerToken(req));
    if (!auth) { sendJson(res, 401, { ok: false, error: '請先登入雲端帳號' }); return; }
    try {
      const body = await readJsonBody(req);
      const charName = cleanText(body.charName || '', 24);
      const r = await db.redeemGiftCode(auth.uid, charName, body.code);
      let pushed = 0;
      for (const p of players.values()) if (p.accountId === auth.uid && p.name === charName) { send(p.ws, { type: 'gmMail', mail: r.mail }); pushed++; }
      await db.adminAudit('gift_redeem', r.code, { userId: auth.uid, charName, pushed });
      sendJson(res, 200, { ok: true, code: r.code, mail: r.mail, updatedAt: r.updatedAt });
    } catch (e) { sendJson(res, 400, { ok: false, error: String(e && e.message || '兌換失敗').slice(0, 200) }); }
    return;
  }
  if (reqUrl === '/api/auth/register' && req.method === 'POST') {
    if (ipBanned(req)) { sendJson(res, 403, { ok: false, code: 'IP_BANNED', error: '此網路位址已被封禁，無法註冊或登入。如有疑問請聯絡客服。' }); return; } // v3519
    try {
      const body = await readJsonBody(req);
      const username = normalizeUsername(body.username);
      const password = String(body.password || '');
      if (deviceBanned(cleanDeviceId(body.deviceId))) { db.recordLoginLog({ username, success: false, reason: 'device_banned', ip: clientIp(req), device: cleanDeviceId(body.deviceId) }); sendJson(res, 403, { ok: false, code: 'DEVICE_BANNED', error: '此裝置已被封禁，無法註冊或登入。如有疑問請聯絡客服。' }); return; } // v3567
      const maintReg = maintenanceBlock(username); // v3512
      if (maintReg) { sendJson(res, 503, { ok: false, code: 'MAINTENANCE', error: '🛠️ ' + maintReg }); return; }
      if (!isValidUsername(username)) { sendJson(res, 400, { ok: false, error: '帳號需為 2～20 字（中英文、數字或底線）' }); return; }
      if (password.length < 4 || password.length > 64) { sendJson(res, 400, { ok: false, error: '密碼長度需為 4～64 字' }); return; }
      if (await db.findUserByUsername(username)) { sendJson(res, 409, { ok: false, error: '此帳號已被註冊，請改用登入' }); return; }
      const salt = crypto.randomBytes(16).toString('hex');
      const user = { id: 'u_' + crypto.randomBytes(8).toString('hex'), username, salt, hash: hashPassword(password, salt), createdAt: Date.now() };
      await db.createUser(user);
      sendJson(res, 201, { ok: true, token: makeToken(user), user: { id: user.id, username: user.username } });
    } catch (e) {
      if (e && e.code === '23505') sendJson(res, 409, { ok: false, error: '此帳號已被註冊，請改用登入' });
      else sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 500, { ok: false, error: '註冊失敗，請稍後再試' });
    }
    return;
  }

  if (reqUrl === '/api/auth/login' && req.method === 'POST') {
    if (ipBanned(req)) { db.recordLoginLog({ username: '', success: false, reason: 'ip_banned', ip: clientIp(req) }); sendJson(res, 403, { ok: false, code: 'IP_BANNED', error: '此網路位址已被封禁，無法註冊或登入。如有疑問請聯絡客服。' }); return; } // v3519+v3525
    try {
      const body = await readJsonBody(req);
      const deviceId = cleanDeviceId(body.deviceId); // v3567
      if (deviceBanned(deviceId)) { db.recordLoginLog({ username: normalizeUsername(body.username), success: false, reason: 'device_banned', ip: clientIp(req), device: deviceId }); sendJson(res, 403, { ok: false, code: 'DEVICE_BANNED', error: '此裝置已被封禁，無法註冊或登入。如有疑問請聯絡客服。' }); return; }
      const lockSec = loginLockedFor(req, normalizeUsername(body.username)); // v3568
      if (lockSec > 0) { db.recordLoginLog({ username: normalizeUsername(body.username), success: false, reason: 'login_throttle', ip: clientIp(req), device: deviceId }); sendJson(res, 429, { ok: false, code: 'LOGIN_THROTTLE', error: '登入失敗次數過多，請 ' + Math.ceil(lockSec / 60) + ' 分鐘後再試（帳號與存檔不受影響）。' }); return; }
      const user = await db.findUserByUsername(normalizeUsername(body.username));
      if (!user || !verifyPassword(String(body.password || ''), user.salt, user.hash)) {
        noteLoginFailure(req, normalizeUsername(body.username)); // v3568
        db.recordLoginLog({ username: normalizeUsername(body.username), success: false, reason: user ? 'bad_password' : 'no_account', ip: clientIp(req), device: deviceId }); // v3525
        sendJson(res, 401, { ok: false, error: '帳號或密碼錯誤' });
        return;
      }
      loginFails.delete(loginThrottleKey(req, user.username)); // v3568 success clears failures
      const maintLogin = maintenanceBlock(user.username); // v3512 maintenance blocks login (whitelist exempt)
      if (maintLogin) { db.recordLoginLog({ username: user.username, success: false, reason: 'maintenance', ip: clientIp(req) }); sendJson(res, 503, { ok: false, code: 'MAINTENANCE', error: '🛠️ ' + maintLogin }); return; }
      if ((user.bannedUntil || 0) > Date.now()) { // v3487 GM ban blocks login
        db.recordLoginLog({ username: user.username, success: false, reason: 'banned', ip: clientIp(req) }); // v3525
        sendJson(res, 403, { ok: false, error: '此帳號已被封禁至 ' + new Date(user.bannedUntil).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) + (user.banReason ? '，原因：' + user.banReason : '') });
        return;
      }
      db.recordLoginLog({ username: user.username, success: true, reason: 'login', ip: clientIp(req), device: deviceId }); // v3525 v3567
      sendJson(res, 200, { ok: true, token: makeToken(user), user: { id: user.id, username: user.username } });
    } catch { sendJson(res, 500, { ok: false, error: '登入失敗，請稍後再試' }); }
    return;
  }

  if (reqUrl === '/api/auth/change-password' && req.method === 'POST') { // v3207
    const auth = verifyToken(getBearerToken(req));
    if (!auth) { sendJson(res, 401, { ok: false, error: '請先登入帳號' }); return; }
    try {
      const body = await readJsonBody(req);
      const current = String(body.currentPassword || '');
      const next = String(body.newPassword || '');
      if (next.length < 4 || next.length > 64) { sendJson(res, 400, { ok: false, error: '新密碼長度需為 4～64 字' }); return; }
      const user = await db.findUserByUsername(auth.un);
      if (!user || user.id !== auth.uid || !verifyPassword(current, user.salt, user.hash)) {
        sendJson(res, 401, { ok: false, error: '目前密碼不正確' }); return;
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const ok = await db.updateUserPassword(user.id, salt, hashPassword(next, salt));
      if (!ok) { sendJson(res, 500, { ok: false, error: '改密碼失敗，請稍後再試' }); return; }
      const revokeAt = await revokeTokens(user.id); // v3751 old sessions/tokens stop working (v3754 persisted)
      sendJson(res, 200, { ok: true, token: makeToken(user, revokeAt) });
    } catch (e) { sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 500, { ok: false, error: '改密碼失敗，請稍後再試' }); }
    return;
  }

  if (reqUrl === '/api/character' && req.method === 'GET') {
    const auth = verifyToken(getBearerToken(req));
    if (!auth) { sendJson(res, 401, { ok: false, error: '請先登入帳號' }); return; }
    try {
      const rec = await db.getCharacter(auth.uid);
      sendJson(res, 200, { ok: true, character: rec ? rec.data : null, data: rec ? rec.data : null, updatedAt: rec ? rec.updatedAt : null });
    } catch { sendJson(res, 500, { ok: false, error: '讀取雲端存檔失敗' }); }
    return;
  }

  if (reqUrl === '/api/character/name-available' && req.method === 'GET') {
    const auth = verifyToken(getBearerToken(req));
    if (!auth) { sendJson(res, 401, { ok: false, error: '請先登入帳號' }); return; }
    try {
      const q = new URL(req.url, 'http://localhost').searchParams;
      const name = String(q.get('name') || '').trim();
      if (name.length < 2 || name.length > 10) { sendJson(res, 400, { ok: false, error: '角色名字請輸入 2～10 個字' }); return; }
      const taken = await db.isCharacterNameTaken(name.toLowerCase(), auth.uid);
      sendJson(res, 200, { ok: true, name, available: !taken });
    } catch { sendJson(res, 500, { ok: false, error: '名字檢查失敗，請稍後再試' }); }
    return;
  }

  if (reqUrl === '/api/character' && req.method === 'POST') {
    const auth = verifyToken(getBearerToken(req));
    if (!auth) { sendJson(res, 401, { ok: false, error: '請先登入帳號' }); return; }
    try {
      const body = await readJsonBody(req);
      // v3597: while a character session is active, only that session may
      // save it. A replaced/old tab (stale or missing sessionId) is refused
      // instead of overwriting the live session's progress.
      // v3612: check EVERY character name in the roster payload, not just
      // the client-declared active name. Omitting/renaming activeCharName
      // (or pointing data.save at an alt) must not bypass the session gate,
      // because a roster save overwrites every character it carries.
      const _probe = JSON.parse(JSON.stringify(body.data || {}));
      if (body.activeCharName) { _probe.save = _probe.save || {}; _probe.save.name = _probe.save.name || body.activeCharName; }
      if (body.activeCharId) { _probe.save = _probe.save || {}; _probe.save.characterId = _probe.save.characterId || body.activeCharId; }
      if (rosterSaveBlockedByOtherSession(auth.uid, _probe, null, body.sessionId, body.activeCharName, body.activeCharId)) { // v3621/v3624 name+id gate, v3633 active-char only
        sendJson(res, 409, { ok: false, code: 'SESSION_REPLACED', error: '此角色已在其他裝置或分頁遊玩，本連線的存檔已被拒絕，以免覆蓋目前進度。' });
        return;
      }
      const updatedAt = await saveCharSafe(auth.uid, body.data, body.expectedUpdatedAt, { sessionId: body.sessionId }); // v3633 merge-protect live roster chars
      if (!updatedAt) { sendJson(res, 400, { ok: false, error: '存檔資料無效或超過大小上限' }); return; }
      const characterIds = (Array.isArray(body.data?.characters) ? body.data.characters : [])
        .filter(c => c && c.name && c.characterId).map(c => ({ name: c.name, characterId: c.characterId })); // v3621
      sendJson(res, 200, { ok: true, updatedAt, characterIds });
    } catch (e) {
      if (e.code === 'NAME_TAKEN') sendJson(res, 409, { ok: false, code: e.code, error: `角色名稱「${e.charName || ''}」已被使用，請換一個名字再建立` });
      else if (e.code === 'SAVE_CONFLICT') sendJson(res, 409, { ok: false, code: e.code, reason: e.message, error: '雲端存檔衝突（' + e.message + '），原有資料未被覆蓋' }); // v3424 reason detail
      else sendJson(res, e.message === 'PAYLOAD_TOO_LARGE' ? 413 : 500, { ok: false, error: '雲端存檔失敗' });
    }
    return;
  }

  res.writeHead(404);
  res.end('Not Found');
});

// === WebSocket Server ===
const wss = new WebSocketServer({ server });

wss.on('connection', (ws) => {
  const id = String(nextId++);
  ws._playerId = id;
  ws._isAlive = true;
  ws.on('pong', () => { ws._isAlive = true; });

  ws.on('message', async (buf) => {
    let msg;
    try { msg = JSON.parse(String(buf)); } catch { return; }
    if (!msg || typeof msg.type !== 'string') return;

    if (msg.type === 'join') {
      const channel = clampChannel(msg.channel);
      if (countChannel(channel) >= MAX_PER_CHANNEL) {
        send(ws, { type: 'error', message: `第 ${channel} 線目前已滿（${MAX_PER_CHANNEL} 人），請切換其他分流` });
        return;
      }
      const mapId = cleanText(msg.mapId || 'town', 32) || 'town';
      const roomKey = getRoomKey(channel, mapId);
      const auth = msg.token ? verifyToken(msg.token) : null;
      const p = {
        id, ws,
        accountId: auth ? auth.uid : null,
        username: auth ? auth.un : null,
        name: cleanText(msg.name || '星辰旅人', 18) || '星辰旅人',
        cls: cleanText(msg.cls || 'vanguard', 18) || 'vanguard',
        lv: Math.max(0, Math.min(250, Number.isFinite(Number(msg.lv)) ? Number(msg.lv) : 1)), power: Math.max(0, Number(msg.power) || 0), gold: Math.max(0, Number(msg.gold) || 0), kills: Math.max(0, Number(msg.kills) || 0),
        channel, mapId, roomKey,
        gx: Number(msg.gx) || 18, gy: Number(msg.gy) || 18,
        dir: cleanText(msg.dir || 'down', 8),
        isMoving: false, isRunning: false,
        hairStyle: cleanText(msg.hairStyle || 'bow', 16),
        hairColor: cleanText(msg.hairColor || '#f472b6', 16),
        gender: msg.gender === 'f' ? 'f' : 'm', // v3630
        heightScale: Math.min(1.15, Math.max(0.85, Number(msg.heightScale) || 1)),
        widthScale: Math.min(1.2, Math.max(0.85, Number(msg.widthScale) || 1)),
        weaponType: cleanText(msg.weaponType || '', 24),
        partyId: null, lastChatAt: 0, pkMode: !!msg.pkMode, male240: !!msg.male240, // v3698/v3718
      };
      const _sameWs = players.get(id);
      if (_sameWs) removePlayer(_sameWs); // v3597 re-join on one socket (channel/character switch) leaves no ghost
      players.set(id, p);
      // v3627 claim synchronously before any await: queued move/chat packets
      // processed during identity lookup must not read as a replaced session
      // (that false positive kicked every single-tab player seconds after entry).
      if (auth) claimCharSession(p); // v3597 newest login replaces any older connection
      if (auth) { await refreshVerifiedLv(p); // v3293 + v3621 characterId
        registerCharIdKey(p); // v3627 add immutable-id key once known
        try { const u = await db.findUserByUsername(auth.un); p.mutedUntil = u ? (u.mutedUntil || 0) : 0; } catch { p.mutedUntil = 0; } } // v3490
      if (players.get(id) !== p || p.replaced) return; // replaced while verifying identity
      sendRoomSnapshot(p, true);
      if (auth) send(ws, { type: 'authOk', user: { id: auth.uid, username: auth.un }, sessionId: p.sessionId || null, characterId: p.characterId || null });
      if (auth) await deliverPendingWbRewards(p); // v3747
      broadcastRoom(roomKey, { type: 'playerJoin', player: publicState(p) }, id);
      broadcastChannels();
      return;
    }

    const p = players.get(id);
    if (!p) return;
    if (p.accountId && !p.sessionId && !p.replaced) return; // v3627 join identity still verifying: drop, never false-kick
    if (p.replaced || (p.accountId && !isCurrentCharSession(p))) { // v3597 replaced connection cannot fight/trade/save
      send(ws, { type: 'sessionReplaced', code: 'SESSION_REPLACED', message: '此角色已在其他裝置或分頁登入，本連線已結束。' });
      return;
    }

    // --- Cloud Auth & Save ---
    if (msg.type === 'auth') {
      const auth = verifyToken(msg.token);
      if (!auth) { send(ws, { type: 'error', message: '登入狀態已失效，請重新登入' }); return; }
      p.accountId = auth.uid; p.username = auth.un;
      claimCharSession(p); // v3597 + v3627 claim before any await (self-kick race)
      await refreshVerifiedLv(p); // v3293 + v3621 identity
      registerCharIdKey(p); // v3627
      try { const u = await db.findUserByUsername(auth.un); p.mutedUntil = u ? (u.mutedUntil || 0) : 0; } catch {} // v3490
      send(ws, { type: 'authOk', user: { id: auth.uid, username: auth.un }, sessionId: p.sessionId || null, characterId: p.characterId || null });
      await deliverPendingWbRewards(p); // v3747
      return;
    }
    if (msg.type === 'wb_reward_ack') { // v3748 client saved the credit; now the pending row may be deleted
      if (p.accountId) db.ackWbReward(p.accountId, String(msg.rewardId || '').slice(0, 200)).catch(e => console.error('ackWbReward failed', e?.message || e));
      return;
    }
    if (msg.type === 'save_char') {
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入帳號再進行雲端存檔' }); return; }
      // v3624 a roster save from this character must not overwrite an alt
      // that is actively played by another connection of the same account.
      if (rosterSaveBlockedByOtherSession(p.accountId, msg.data, p.id, p.sessionId, p.name, p.characterId)) { // v3633 active-char only
        send(ws, { type: 'error', code: 'SESSION_REPLACED', message: '名單中有角色正在其他連線遊玩，本次存檔已被拒絕，以免覆蓋其進度。' });
        return;
      }
      try {
        const updatedAt = await saveCharSafe(p.accountId, msg.data, msg.expectedUpdatedAt, { ownPlayerId: p.id, sessionId: p.sessionId }); // v3633
        if (updatedAt) { p.verifiedLv = verifiedLvFromData(msg.data, p.name); if (p.lv > p.verifiedLv) p.lv = p.verifiedLv; // v3705 rebirth save drops verified lv to 0 (was Math.max, kept old cap)
          const _mine2 = rosterCharsOf(msg.data).find(c => c && String(c.name || '').trim().toLowerCase() === String(p.name || '').trim().toLowerCase());
          if (_mine2) p.pkProfile = pkProfileFromChar(_mine2); // v3708 refresh verified PK profile on save
          if (_mine2 && _mine2.characterId) { p.characterId = _mine2.characterId; registerCharIdKey(p); } // v3621
          send(ws, { type: 'charSaved', updatedAt, characterId: p.characterId || null }); } // v3293 level-ups raise cap after save
        else send(ws, { type: 'error', message: '雲端存檔失敗（資料格式無效）' });
      } catch (e) { send(ws, { type: 'error', code: (e.code === 'SAVE_CONFLICT' || e.code === 'NAME_TAKEN') ? e.code : undefined, message: e.code === 'NAME_TAKEN' ? `角色名稱「${e.charName || ''}」已被使用，請換一個名字再建立` : e.code === 'SAVE_CONFLICT' ? '雲端存檔衝突，請重新登入，原有資料未被覆蓋' : '資料庫寫入失敗，請稍後再試' }); }
      return;
    }
    if (msg.type === 'load_char') {
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入帳號再讀取雲端存檔' }); return; }
      try {
        const rec = await db.getCharacter(p.accountId);
        send(ws, { type: 'charLoaded', character: rec ? rec.data : null, updatedAt: rec ? rec.updatedAt : null });
      } catch { send(ws, { type: 'error', message: '資料庫讀取失敗，請稍後再試' }); }
      return;
    }

    // --- Secure 2-Player Trade ---
    if (msg.type === 'trade_request') {
      const target = players.get(String(msg.targetId || ''));
      if (!target || target.id === p.id) { send(ws, { type: 'error', message: '找不到該玩家' }); return; }
      if (!p.accountId || !target.accountId) { send(ws, { type: 'error', message: '雙方都需登入雲端帳號才能交易' }); return; }
      if (playerTrade.has(p.id) || playerTrade.has(target.id)) { send(ws, { type: 'error', message: '目前已有進行中的交易' }); return; }
      send(target.ws, { type: 'tradeInvite', fromId: p.id, fromName: p.name, fromLv: p.lv });
      return;
    }
    if (msg.type === 'trade_accept') {
      const from = players.get(String(msg.fromId || ''));
      if (!from || from.id === p.id) return;
      if (!p.accountId || !from.accountId) { send(ws, { type: 'error', message: '雙方都需登入雲端帳號才能交易' }); return; }
      if (playerTrade.has(p.id) || playerTrade.has(from.id)) { send(ws, { type: 'error', message: '無法建立交易（已有交易進行中）' }); return; }
      const tid = 'tr_' + (nextTradeId++);
      const session = {
        id: tid,
        executing: false,
        a: { id: from.id, name: from.name, offer: { gold: 0, items: [] }, locked: false, confirmed: false },
        b: { id: p.id, name: p.name, offer: { gold: 0, items: [] }, locked: false, confirmed: false },
      };
      trades.set(tid, session);
      playerTrade.set(from.id, tid);
      playerTrade.set(p.id, tid);
      sendTradeState(session);
      return;
    }
    if (msg.type === 'trade_decline') {
      const from = players.get(String(msg.fromId || ''));
      if (from) send(from.ws, { type: 'error', message: `${p.name} 婉拒了你的交易邀請` });
      return;
    }
    if (msg.type === 'trade_update') {
      const tid = playerTrade.get(p.id);
      const session = tid && trades.get(tid);
      if (!session || session.executing) return;
      const side = session.a.id === p.id ? session.a : session.b;
      side.offer = sanitizeTradeOffer(msg);
      // Anti-scam: any offer change resets BOTH sides' lock & confirm
      session.a.locked = false; session.a.confirmed = false;
      session.b.locked = false; session.b.confirmed = false;
      sendTradeState(session);
      return;
    }
    if (msg.type === 'trade_lock') {
      const tid = playerTrade.get(p.id);
      const session = tid && trades.get(tid);
      if (!session || session.executing) return;
      const side = session.a.id === p.id ? session.a : session.b;
      side.locked = true;
      sendTradeState(session);
      return;
    }
    if (msg.type === 'trade_confirm') {
      const tid = playerTrade.get(p.id);
      const session = tid && trades.get(tid);
      if (!session || session.executing) return;
      if (!session.a.locked || !session.b.locked) {
        send(ws, { type: 'error', message: '雙方都鎖定交易內容後才能確認交換' });
        return;
      }
      const side = session.a.id === p.id ? session.a : session.b;
      side.confirmed = true;
      if (session.a.confirmed && session.b.confirmed) {
        await executeAtomicTrade(session);
      } else {
        sendTradeState(session);
      }
      return;
    }
    if (msg.type === 'trade_cancel') {
      const tid = playerTrade.get(p.id);
      if (tid) closeTrade(tid, `${p.name} 取消了交易`);
      return;
    }

    // --- Offline Auction House (server-authoritative, cloud accounts only) ---
    if (msg.type === 'auction_list_get') {
      try {
        const listings = await db.listAuctions(60);
        const pendingGold = p.accountId ? await db.getPendingPayout(p.accountId) : 0;
        send(ws, { type: 'auctionData', listings: enrichListings(listings), pendingGold });
      } catch {
        send(ws, { type: 'error', message: '讀取拍賣行失敗' });
      }
      return;
    }
    if (msg.type === 'auction_create') {
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入雲端帳號再上架拍賣' }); return; }
      const price = Math.floor(Number(msg.price) || 0);
      const uid = String(msg.item?.uid || msg.uid || '').trim();
      if (!uid || price < 1 || price > 1000000000) {
        send(ws, { type: 'error', message: '上架價格或道具格式無效' });
        return;
      }
      try {
        const listingId = 'auc_' + Date.now() + '_' + Math.floor(Math.random() * 999999);
        const r = await db.auctionCreateAtomic({ sellerId: p.accountId, sellerName: p.name, uid, price, listingId });
        send(ws, { type: 'auctionListed', listing: r.listing, revision: r.revision });
        const listings = await db.listAuctions(60);
        broadcastAll({ type: 'auctionData', listings: enrichListings(listings) });
      } catch (e) {
        send(ws, { type: 'error', message: e?.message || '拍賣上架失敗，請稍後再試' });
      }
      return;
    }
    if (msg.type === 'auction_cancel') {
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入雲端帳號' }); return; }
      try {
        const r = await db.auctionCancelAtomic({ id: String(msg.id || ''), sellerId: p.accountId, sellerName: p.name });
        send(ws, { type: 'auctionCancelled', id: r.id, item: r.item, revision: r.revision });
        const listings = await db.listAuctions(60);
        broadcastAll({ type: 'auctionData', listings: enrichListings(listings) });
      } catch (e) {
        send(ws, { type: 'error', message: e?.message || '下架失敗' });
      }
      return;
    }
    if (msg.type === 'auction_buy') {
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入雲端帳號再購買' }); return; }
      try {
        const r = await db.auctionBuyAtomic({ id: String(msg.id || ''), buyerId: p.accountId, buyerName: p.name });
        send(ws, { type: 'auctionBought', id: r.id, item: r.item, price: r.price, sellerName: r.sellerName, revision: r.revision });
        const listings = await db.listAuctions(60);
        broadcastAll({ type: 'auctionData', listings: enrichListings(listings) });
      } catch (e) {
        send(ws, { type: 'error', message: e?.message || '購買失敗' });
      }
      return;
    }
    if (msg.type === 'leaderboard_get') {
      try {
        const board = await buildLeaderboard();
        send(ws, { type: 'leaderboardData', board });
      } catch {
        send(ws, { type: 'error', message: '讀取伺服器排行榜失敗' });
      }
      return;
    }
    if (msg.type === 'stall_open' || msg.type === 'stall_close') {
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入雲端帳號再擺攤' }); return; }
      if (msg.type === 'stall_open') {
        const stallName = cleanText(msg.name || '', 16) || `${p.name}的攤位`;
        stalls.set(p.accountId, { stallName, sellerName: p.name });
        send(ws, { type: 'stallState', open: true, stallName });
      } else {
        stalls.delete(p.accountId);
        send(ws, { type: 'stallState', open: false, stallName: '' });
      }
      try { broadcastAll({ type: 'auctionData', listings: enrichListings(await db.listAuctions(60)) }); } catch {}
      return;
    }
    if (msg.type === 'auction_claim') {
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入雲端帳號' }); return; }
      try {
        const r = await db.claimPayoutAtomic({ sellerId: p.accountId, sellerName: p.name });
        send(ws, { type: 'auctionClaimed', gold: r.gold, revision: r.revision });
      } catch (e) {
        send(ws, { type: 'error', message: e?.message || '領取收益失敗' });
      }
      return;
    }

    // --- Scheduled World Boss Combat ---
    if (msg.type === 'worldboss_hit') {
      if (!worldBoss || worldBoss.hp <= 0) return;
      if (!p.accountId) return; // authenticated accounts only, same as mob_hit
      const _wbNow = Date.now();
      if (p.lastWbHitAt && _wbNow - p.lastWbHitAt < 120) return; // v3350 worldboss timer separate
      p.lastWbHitAt = _wbNow;
      const _wbCap = damageCapOf(p);
      const rawDmg = Math.max(1, Math.min(_wbCap, Math.round(Number(msg.dmg) || 0)));
      let dmg = rawDmg;
      if (worldBoss.shield > 0) {
        const absorbed = Math.min(worldBoss.shield, dmg);
        worldBoss.shield -= absorbed;
        dmg -= absorbed;
      }
      const applied = Math.min(worldBoss.hp, Math.max(0, dmg));
      worldBoss.hp -= applied;

      wbRecordDamage(p, Math.max(applied, 1)); // v3746 stable character key, merged across connections

      if (worldBoss.hp > 0) {
        const pct = worldBoss.hp / worldBoss.maxHp;
        if ((pct <= 0.70 && !worldBoss.phase70) || (pct <= 0.35 && !worldBoss.phase35)) {
          if (pct <= 0.70 && !worldBoss.phase70) worldBoss.phase70 = true;
          else worldBoss.phase35 = true;
          worldBoss.shield = Math.max(worldBoss.shield, Math.round(worldBoss.maxHp * 0.10));
        }
        if (pct <= 0.50 && !worldBoss.enraged) worldBoss.enraged = true;

        const now = Date.now();
        if (now - lastWbBroadcastAt >= 450) {
          lastWbBroadcastAt = now;
          broadcastAll({ type: 'worldBossState', boss: publicWorldBossState() });
        }
      } else {
        finishWorldBoss(true);
      }
      return;
    }

    // --- Channel Switch / Move / Mobs / Party / Action / Chat ---
    if (msg.type === 'switch_channel') {
      const nextCh = clampChannel(msg.channel);
      if (nextCh === p.channel) { sendRoomSnapshot(p, false); return; }
      if (countChannel(nextCh) >= MAX_PER_CHANNEL) {
        send(ws, { type: 'error', message: `第 ${nextCh} 線目前已滿（${MAX_PER_CHANNEL} 人），無法切線` });
        return;
      }
      const oldRoom = p.roomKey, nextRoom = getRoomKey(nextCh, p.mapId);
      broadcastRoom(oldRoom, { type: 'playerLeave', id }, id);
      p.channel = nextCh; p.roomKey = nextRoom;
      pruneEmptyRoom(oldRoom);
      sendRoomSnapshot(p, false);
      broadcastRoom(nextRoom, { type: 'playerJoin', player: publicState(p) }, id);
      broadcastChannels();
      if (p.partyId) sendPartyState(p.partyId);
      return;
    }

    if (msg.type === 'move') {
      const nextMap = cleanText(msg.mapId || p.mapId, 32) || p.mapId;
      const nextCh = msg.channel ? clampChannel(msg.channel) : p.channel;
      const nextRoom = getRoomKey(nextCh, nextMap);
      const _ngx = Math.max(0, Math.min(40, Number.isFinite(Number(msg.gx)) ? Number(msg.gx) : p.gx)); // v3093
      const _ngy = Math.max(0, Math.min(40, Number.isFinite(Number(msg.gy)) ? Number(msg.gy) : p.gy));
      const _now = Date.now();
      if (nextRoom === p.roomKey && p.lastMoveAt) {
        const _dt = Math.max(0.05, (_now - p.lastMoveAt) / 1000);
        const _dist = Math.hypot(_ngx - p.gx, _ngy - p.gy);
        const _maxDist = 9 * _dt + 1.5; // generous speed cap, blocks teleports
        if (_dist > _maxDist) {
          p.gx += (_ngx - p.gx) / _dist * _maxDist;
          p.gy += (_ngy - p.gy) / _dist * _maxDist;
        } else { p.gx = _ngx; p.gy = _ngy; }
      } else { p.gx = _ngx; p.gy = _ngy; }
      p.lastMoveAt = _now;
      p.dir = cleanText(msg.dir || p.dir, 8);
      if (['e','se','s','sw','w','nw','n','ne'].includes(msg.dir8)) p.dir8 = msg.dir8; // v3357
      p.isMoving = !!msg.isMoving; p.isRunning = !!msg.isRunning;
      if (typeof msg.pkMode === 'boolean') p.pkMode = msg.pkMode; // v3698 PK opt-in sync
      if (typeof msg.male240 === 'boolean') p.male240 = msg.male240; // v3718 trial opt-in sync
      if (msg.lv !== undefined && Number.isFinite(Number(msg.lv))) p.lv = Math.max(0, Math.min(Number.isFinite(Number(p.verifiedLv)) ? Number(p.verifiedLv) : 250, Number(msg.lv))); // v3293+v3705 display lv 0..verified
      if (Number.isFinite(Number(msg.power))) p.power = Math.max(0, Math.round(Number(msg.power)));
      if (Number.isFinite(Number(msg.gold))) p.gold = Math.max(0, Math.round(Number(msg.gold)));
      if (Number.isFinite(Number(msg.kills))) p.kills = Math.max(0, Math.round(Number(msg.kills)));
      if (msg.cls && !p.accountId) p.cls = cleanText(msg.cls, 18) || p.cls; // v3630 authenticated class is server-decided, move cannot impersonate another class
      // v3247 appearance sync (sanitized)
      if (['short','bob','long','ponytail','twin','spiky','bow','cat','crown','wing','none'].includes(msg.hairStyle)) p.hairStyle = msg.hairStyle; // v3293
      if (/^#[0-9a-f]{6}$/i.test(msg.hairColor || '')) p.hairColor = msg.hairColor;
      if (typeof msg.weaponIcon === 'string') p.weaponIcon = cleanText(msg.weaponIcon, 8);
      if (['common','fine','rare','legend','mythic','epic','uncommon'].includes(msg.weaponRarity)) p.weaponRarity = msg.weaponRarity; else if (msg.weaponRarity === '') p.weaponRarity = ''; // v3630 epic/mythic weapon glow sync
      if (typeof msg.weaponType === 'string') p.weaponType = cleanText(msg.weaponType, 24); // v3630
      if (msg.gender === 'f' || msg.gender === 'm') p.gender = msg.gender; // v3630
      if (Number.isFinite(Number(msg.heightScale))) p.heightScale = Math.min(1.15, Math.max(0.85, Number(msg.heightScale)));
      if (Number.isFinite(Number(msg.widthScale))) p.widthScale = Math.min(1.2, Math.max(0.85, Number(msg.widthScale)));
      if (['common','fine','rare','legend','mythic','epic','uncommon'].includes(msg.helmetRarity)) p.helmetRarity = msg.helmetRarity; else if (msg.helmetRarity === '') p.helmetRarity = ''; // v3630
      if (msg.name && !p.accountId) p.name = cleanText(msg.name, 18) || p.name; // v3597 authenticated character identity is fixed at join
      p.riding = !!msg.riding; // v3381 remote mount/title sync (whitelisted)
      if (['white_horse','frost_wolf','chocobo','gold_tiger','jade_deer','thunder_griffin','sky_dragon','shadow_dragon','nine_fox','unicorn','magic_carpet','cloud_whale'].includes(msg.mountId)) p.mountId = msg.mountId; else if (msg.mountId === '') p.mountId = '';
      if (typeof msg.festTitle === 'string') { const _ft = cleanText(msg.festTitle, 24); p.festTitle = ((_ft === '星界貴族' && !(Number(p.monthlyUntil) > Date.now())) || (_ft === '金主爸爸' && !(Number(p.diamondSpentTotal) >= 30000))) ? '' : _ft; } // v3564/v3589 gated titles only broadcast while server-verified
      if (['lumi','fox','penguin','star_fairy','forest_sprite','thunder_fox','shadow_fox','aurora_penguin','royal_penguin','tiger'].includes(msg.petId)) p.petId = msg.petId; else if (msg.petId === '') p.petId = ''; // v3384
      if (typeof msg.petName === 'string') p.petName = cleanText(msg.petName, 12);
      if (['common','fine','rare','legend','mythic','epic','uncommon'].includes(msg.wingRarity)) p.wingRarity = msg.wingRarity; else if (msg.wingRarity === '') p.wingRarity = ''; // v3387
      if (['common','fine','rare','legend','mythic','epic','uncommon'].includes(msg.cloakRarity)) p.cloakRarity = msg.cloakRarity; else if (msg.cloakRarity === '') p.cloakRarity = '';
      if (['none','helios','luna','thor','zephyr','gaia','freya','ignis','astra','nox'].includes(msg.guardian)) p.guardian = msg.guardian; // v3689 guardian formation sync whitelist
      if (msg.auraColor === '') p.auraColor = ''; else if (auraAllowed(msg.auraColor, p.diamondSpentTotal, p.grandfatherAura)) p.auraColor = String(msg.auraColor).toLowerCase(); else p.auraColor = ''; // v3603 five-color whitelist + spend gate, forged colors never broadcast
      if (['common','fine','rare','legend','mythic','epic','uncommon'].includes(msg.armorRarity)) p.armorRarity = msg.armorRarity; else if (msg.armorRarity === '') p.armorRarity = ''; // v3390
      if (/^#[0-9a-f]{6}$/i.test(msg.eyeColor || '')) p.eyeColor = msg.eyeColor; else if (msg.eyeColor === '') p.eyeColor = '';
      if (Number.isFinite(Number(msg.hpPct))) { // v3378 hp sync + throttled party refresh
        const _hp = Math.max(0, Math.min(100, Math.round(Number(msg.hpPct))));
        const _changed = Math.abs(_hp - (p.hpPct ?? 100)) >= 2;
        p.hpPct = _hp;
        if (_hp > 0 && p.deadUntil) p.deadUntil = 0; // v3645 alive hp clears dead flag
        if (_changed && p.partyId && _now - (p.lastPartyHpAt || 0) >= 1000) { p.lastPartyHpAt = _now; sendPartyState(p.partyId); }
      }

      if (nextRoom !== p.roomKey) {
        if (nextCh !== p.channel && countChannel(nextCh) >= MAX_PER_CHANNEL) {
          send(ws, { type: 'error', message: `第 ${nextCh} 線目前已滿` }); return;
        }
        const oldRoom = p.roomKey, chChanged = nextCh !== p.channel;
        p.mapId = nextMap; p.channel = nextCh; p.roomKey = nextRoom;
        broadcastRoom(oldRoom, { type: 'playerLeave', id }, id);
        pruneEmptyRoom(oldRoom);
          sendRoomSnapshot(p, false);
        broadcastRoom(nextRoom, { type: 'playerJoin', player: publicState(p) }, id);
        if (chChanged) broadcastChannels();
        if (p.partyId) sendPartyState(p.partyId);
      } else {
        // v3291: server spawns shared monsters; if this move filled an
        // empty room, push the authoritative snapshot to everyone in it.
        if (ensureRoomMobs(p.roomKey, p.mapId)) {
          broadcastRoom(p.roomKey, { type: 'mobSnapshot', mapId: p.mapId, mobs: getRoomMobsList(p.roomKey) });
        }
        broadcastRoom(p.roomKey, { type: 'playerUpdate', player: publicState(p) }, id);
      }
      return;
    }

    if (msg.type === 'pk_hit') { // v3698 opt-in wild PK: server validates every hit
      const PK_SAFE_MAPS = ['town', 'yggdrasil']; // mirrors client map.safe
      if (!p.accountId || !p.pkMode) return; // authenticated + opted in only
      if (PK_SAFE_MAPS.includes(p.mapId)) return; // safe maps never allow PK
      const _pkNow = Date.now();
      if (_pkNow - (p.lastPkHitAt || 0) < 450) return; // hit rate limit
      const target = players.get(cleanText(String(msg.targetId || ''), 64));
      if (!target || target.id === p.id || !target.accountId || !target.pkMode) return; // both sides opted in
      if (target.roomKey !== p.roomKey) return; // same channel + map only
      if (p.partyId && target.partyId && p.partyId === target.partyId) return; // party members protected
      if (target.deadUntil && target.deadUntil > _pkNow) return; // already down
      if (Math.hypot(target.gx - p.gx, target.gy - p.gy) > 8) return; // melee/ranged reach cap
      p.lastPkHitAt = _pkNow;
      // v3708 server-authoritative settlement: client dmg/isCrit ignored;
      // atk, crit roll, variance and target-defense mitigation all settle
      // here from verified cloud-save profiles, capped at half the
      // verified-level mob cap so PK cannot one-shot.
      const { dmg, isCrit } = settlePkHit(p, target);
      send(target.ws, { type: 'pk_hit', fromId: p.id, fromName: p.name, dmg, isCrit });
      send(ws, { type: 'pk_result', targetId: target.id, dmg, isCrit });
      return;
    }

    if (msg.type === 'pet_switch') { // v3681 atomic pet deployment switch: validate + broadcast primary pet
      const PET_IDS = ['lumi','fox','penguin','star_fairy','forest_sprite','thunder_fox','shadow_fox','aurora_penguin','royal_penguin','tiger'];
      const _now = Date.now();
      if (_now - (p.lastPetSwitchAt || 0) < 400) return; // anti double-click / spam, roster already applied once
      if (!PET_IDS.includes(msg.primaryId)) return;
      if (msg.inId && !PET_IDS.includes(msg.inId)) return;
      if (msg.outId && !PET_IDS.includes(msg.outId)) return;
      if (msg.inId && msg.outId && msg.inId === msg.outId) return;
      p.lastPetSwitchAt = _now;
      p.petId = msg.primaryId;
      if (typeof msg.petName === 'string') p.petName = cleanText(msg.petName, 12);
      broadcastRoom(p.roomKey, { type: 'playerUpdate', player: publicState(p) }, id);
      send(ws, { type: 'pet_switch_ack', primaryId: p.petId, inId: msg.inId || '', outId: msg.outId || '' });
      return;
    }

    if (msg.type === 'seed_mobs') {
      // v3291: client seed payloads are ignored for known maps (server
      // spawn table is authoritative); only unknown maps keep legacy seed.
      if (!SERVER_MAP_SPAWNS[p.mapId] && Array.isArray(msg.seedMobs)) seedRoomMobs(p.roomKey, msg.seedMobs);
      ensureRoomMobs(p.roomKey, p.mapId);
      broadcastRoom(p.roomKey, { type: 'mobSnapshot', mapId: p.mapId, mobs: getRoomMobsList(p.roomKey) });
      return;
    }

    const handleMobHit = (hitMsg) => { // v3350 per-target limit, AoE-safe
      if (!p.accountId) return; // authenticated accounts only
      const _hitNow = Date.now();
      if (!p._hitAtByUid) p._hitAtByUid = new Map();
      const _uidKey = cleanText(String(hitMsg.uid || ''), 32);
      if (p._hitAtByUid.get(_uidKey) && _hitNow - p._hitAtByUid.get(_uidKey) < 100) return; // per-target limit
      p._hitAtByUid.set(_uidKey, _hitNow);
      if (p._hitAtByUid.size > 300) { for (const [k, t] of p._hitAtByUid) if (_hitNow - t > 5000) p._hitAtByUid.delete(k); }
      const uid = cleanText(String(hitMsg.uid || ''), 32);
      const _dmgCap = damageCapOf(p);
      const rawDmg = Math.max(1, Math.min(_dmgCap, Math.round(Number(hitMsg.dmg) || 0)));
      if (!uid || rawDmg <= 0) return;
      const mobs = roomMobs.get(p.roomKey);
      const m = mobs ? mobs.get(uid) : null;
      if (!m || m.hp <= 0) {
        // v3290: ghost mob (client/server desync after relog) must not eat
        // hits forever at hp=1; resync the attacker with the real snapshot.
        send(ws, { type: 'mobSnapshot', mapId: p.mapId, mobs: getRoomMobsList(p.roomKey) });
        return;
      }
      // v3290: a mob that chased the player far from home is still hittable;
      // trust the reported position when it is near the attacker (map-clamped).
      const _rgx = Number(hitMsg.gx), _rgy = Number(hitMsg.gy);
      if (Number.isFinite(_rgx) && Number.isFinite(_rgy) && Math.hypot(_rgx - p.gx, _rgy - p.gy) <= 10) {
        m.gx = Math.max(0, Math.min(40, _rgx)); m.gy = Math.max(0, Math.min(40, _rgy));
      }
      if (Math.hypot(m.gx - p.gx, m.gy - p.gy) > 10) {
        send(ws, { type: 'mobUpdate', uid: m.uid, hp: m.hp, maxHp: m.maxHp, shield: m.shield || 0, gx: m.gx, gy: m.gy });
        return;
      }

      let dmg = rawDmg, shieldBroken = false, phaseShield = false, enragedNow = false;
      if (m.isBoss && m.shield > 0) {
        const absorbed = Math.min(m.shield, dmg);
        m.shield -= absorbed; dmg -= absorbed;
        if (m.shield <= 0) shieldBroken = true;
      }
      const applied = Math.min(m.hp, Math.max(0, dmg));
      m.hp -= applied;
      if (rawDmg > 0) m.damageMap.set(p.id, (m.damageMap.get(p.id) || 0) + Math.max(applied, Math.min(rawDmg, 1)));

      if (m.isBoss && m.hp > 0) {
        const hpPct = m.hp / m.maxHp;
        if ((hpPct <= 0.70 && !m.bossPhase70) || (hpPct <= 0.35 && !m.bossPhase35)) {
          if (hpPct <= 0.70 && !m.bossPhase70) m.bossPhase70 = true; else m.bossPhase35 = true;
          m.shield = Math.max(m.shield || 0, Math.round(m.maxHp * 0.12));
          phaseShield = true;
        }
        if (hpPct <= 0.50 && !m.enraged) { m.enraged = true; enragedNow = true; }
      }

      if (m.hp > 0) {
        broadcastRoom(p.roomKey, {
          type: 'mobUpdate', uid: m.uid, hp: m.hp, maxHp: m.maxHp,
          shield: m.shield || 0, enraged: !!m.enraged, shieldBroken, phaseShield, enragedNow, gx: m.gx, gy: m.gy, // v3255
          byId: p.id, dmg: rawDmg, isCrit: !!hitMsg.isCrit,
        });
      } else {
        m.hp = 0;
        m.killSeq = (m.killSeq || 0) + 1; // v3750 per-mob kill count (uid is stable across respawns)
        const killId = nextKillId(); // v3813 globally unique kill event id (was uid#killSeq, recycled across channels/restarts)
        const respawnInMs = m.isBoss ? 4000 : 650;
        m.respawnAt = Date.now() + respawnInMs;
        const recipients = new Set();
        let totalDmg = 0;
        for (const [cid, cdmg] of m.damageMap.entries()) {
          const cp = players.get(cid);
          if (cp && cp.roomKey === p.roomKey) { recipients.add(cid); totalDmg += cdmg; }
        }
        recipients.add(p.id);
        if (p.partyId && parties.has(p.partyId)) {
          for (const pid of parties.get(p.partyId)) {
            const mp = players.get(pid);
            if (mp && mp.roomKey === p.roomKey) recipients.add(pid);
          }
        }
        const partyCount = recipients.size;
        const partyBonusMult = partyCount > 1 ? Math.min(1.5, 1 + (partyCount - 1) * 0.10) : 1.0;

        broadcastRoom(p.roomKey, {
          type: 'mobDead', uid: m.uid, killId, typeKey: m.type, name: m.name, lv: m.lv,
          isBoss: m.isBoss, gx: m.gx, gy: m.gy, killerId: p.id, killerName: p.name, respawnInMs, partyCount,
        });
        for (const rid of recipients) {
          const rp = players.get(rid);
          if (!rp) continue;
          const myDmg = m.damageMap.get(rid) || 0;
          const dmgShare = totalDmg > 0 ? Math.max(0.2, myDmg / totalDmg) : 1;
          // Server-authoritative equipment drop roll (v3071): the client no
          // longer rolls its own drops, and boss legendaries go to the killer
          // only instead of every participant duplicating legend+rare.
          const _isKiller = rid === p.id;
          const _R = effectiveRates(); // v3506 GM global rates, server-authoritative
          const dropItems = [];
          if (m.isBoss) {
            if (_isKiller && _R.drop > 0) { dropItems.push('legend', 'rare');
              if (_R.drop > 1 && Math.random() < Math.min(1, (_R.drop - 1) * 0.5)) dropItems.push('rare'); }
            else if (!_isKiller) for (let i = 0; i < rollDropCount(0.30, _R.drop); i++) dropItems.push('rare');
          } else if (_isKiller) {
            for (let i = 0; i < rollDropCount(0.25, _R.drop); i++) dropItems.push('normal');
          }
          send(rp.ws, {
            type: 'lootShare', uid: m.uid, killId, mobType: m.type, mobName: m.name, lv: m.lv,
            gx: m.gx, gy: m.gy, isBoss: m.isBoss,
            exp: Math.max(_R.exp > 0 ? 1 : 0, Math.round(m.exp * partyBonusMult * _R.exp * (partyCount > 1 ? Math.max(0.55, Math.min(1.0, dmgShare + 0.35)) : 1))),
            gold: Math.max(_R.gold > 0 ? 1 : 0, Math.round(m.gold * _R.gold * (partyCount > 1 ? Math.max(0.5, Math.min(1.0, dmgShare + 0.30)) : 1))),
            faith: Math.max(0, Math.round(m.faith * _R.faith)),
            partyCount, partyBonusMult: Number(partyBonusMult.toFixed(2)), isKiller: _isKiller, dropItems, rates: _R, // v3506
          });
        }
        m.damageMap.clear();
      }
      return;
    };
    if (msg.type === 'mob_hit') { handleMobHit(msg); return; }
    if (msg.type === 'mob_hits') { // v3350 AoE batch capped
      if (Array.isArray(msg.hits)) for (const h of msg.hits.slice(0, 24)) if (h && typeof h === 'object') handleMobHit(h);
      return;
    }
    if (msg.type === 'economy_spend') { // v3546 bag expand / monthly card / horn purchase, server-verified
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入雲端帳號再進行此操作' }); return; }
      const action = ['bag_expand', 'monthly_card', 'horn_buy', 'guardian_unlock', 'zodiac_pass'].includes(msg.action) ? msg.action : null; // v3554/v3555
      if (!action) { send(ws, { type: 'error', message: '未知的經濟操作' }); return; }
      try {
        const spent = await db.economySpendAtomic({ userId: p.accountId, name: p.name, action, ops: effectiveOpsFor(p.username), requestId: msg.requestId }); // v3554 GM price/limit; v3615 idempotent
        if (spent && spent.monthlyCard) p.monthlyUntil = Math.max(0, Number(spent.monthlyCard.until) || 0); // v3564
        if (spent && Number.isFinite(Number(spent.diamondSpentTotal))) p.diamondSpentTotal = Math.max(0, Math.floor(Number(spent.diamondSpentTotal))); // v3589
        send(ws, { type: 'economyResult', ...spent });
      } catch (e) { send(ws, { type: 'error', message: e.message || '操作失敗' }); }
      return;
    }
    if (msg.type && msg.type.startsWith('guild_')) { // v3199 expanded guild
      if (!p.accountId) { send(ws, { type: 'error', message: '請先登入帳號再使用公會' }); return; }
      const gname = cleanText(msg.name || '', 16);
      const myGuild = [...guilds.values()].find(g => g.members.has(p.accountId));
      if (myGuild) normalizeGuild(myGuild);
      const myRole = myGuild ? guildRoleOf(myGuild, p.accountId) : null;
      const isMgr = myRole === 'leader' || myRole === 'officer';
      const findMemberByName = (g, nm) => [...g.members].find(aid => (g.extra.info[aid]?.name || '') === nm);
      if (msg.type === 'guild_create') { // v3546 creating a guild costs 300 diamonds (server-verified)
        if (!gname) { send(ws, { type: 'error', message: '請輸入公會名稱' }); return; }
        if (myGuild) { send(ws, { type: 'error', message: '你已在公會中' }); return; }
        if (guilds.has(gname)) { send(ws, { type: 'error', message: '公會名稱已存在' }); return; }
        let spent;
        try { spent = await db.economySpendAtomic({ userId: p.accountId, name: p.name, action: 'guild_create' }); }
        catch (e) { send(ws, { type: 'error', message: e.message || '建立公會失敗' }); return; }
        if (guilds.has(gname)) { send(ws, { type: 'error', message: '公會名稱已存在' }); return; }
        const g = normalizeGuild({ name: gname, leader: p.name, members: new Set([p.accountId]), notice: '歡迎加入公會！', extra: {} });
        guilds.set(gname, g); syncGuildMemberInfo(g, p); g.extra.info[p.accountId].role = 'leader';
        db.saveGuild(g).catch(()=>{}); p.guildName = gname;
        send(ws, { type: 'economyResult', ...spent });
        send(ws, guildStateMsg(g, p)); return;
      }
      if (msg.type === 'guild_join' || msg.type === 'guild_apply') {
        const g = guilds.get(gname);
        if (!g) { send(ws, { type: 'error', message: '找不到該公會' }); return; }
        normalizeGuild(g);
        if (myGuild) { send(ws, { type: 'error', message: myGuild === g ? '你已在本公會' : '請先離開目前公會' }); return; }
        if (g.extra.applications.some(a => a.accountId === p.accountId)) { send(ws, { type: 'error', message: '已送出申請，等待審核' }); return; }
        g.extra.applications.push({ accountId: p.accountId, name: p.name, cls: p.cls, lv: p.lv, at: Date.now() });
        db.saveGuild(g).catch(()=>{});
        send(ws, { type: 'error', message: `已申請加入公會【${g.name}】，等待會長／幹部審核` });
        notifyGuildMembers(g, p.id);
        return;
      }
      if (msg.type === 'guild_leave') {
        if (myGuild) {
          const wasLeader = myRole === 'leader';
          myGuild.members.delete(p.accountId);
          delete myGuild.extra.info[p.accountId];
          if (!myGuild.members.size) { guilds.delete(myGuild.name); db.deleteGuild(myGuild.name).catch(()=>{}); }
          else {
            if (wasLeader) { // auto-transfer to highest-contrib remaining member
              const next = [...myGuild.members].sort((a, b) => (myGuild.extra.info[b]?.contrib || 0) - (myGuild.extra.info[a]?.contrib || 0))[0];
              if (myGuild.extra.info[next]) { myGuild.extra.info[next].role = 'leader'; myGuild.leader = myGuild.extra.info[next].name; }
            }
            db.saveGuild(myGuild).catch(()=>{}); notifyGuildMembers(myGuild, p.id);
          }
        }
        p.guildName = null; send(ws, guildStateMsg(null, p)); return;
      }
      if (msg.type === 'guild_list') {
        send(ws, { type: 'guildList', guilds: [...guilds.values()].map(g => { normalizeGuild(g); return { name: g.name, leader: g.leader, members: g.members.size, level: guildLevel(g) }; }) });
        if (myGuild) { p.guildName = myGuild.name; send(ws, guildStateMsg(myGuild, p)); } return;
      }
      if (msg.type === 'guild_chat') {
        if ((p.mutedUntil || 0) > Date.now()) { send(ws, { type: 'error', message: '你已被禁言，無法使用公會聊天' }); return; } // v3490
        if (!myGuild) { send(ws, { type: 'error', message: '尚未加入公會，輸入 /guild create 名稱 建立' }); return; }
        const text = filterChatText(cleanText(msg.text || '', 100)); if (!text) return; // v3513
        for (const q of players.values()) if (q.accountId && myGuild.members.has(q.accountId)) send(q.ws, { type: 'chat', scope: 'guild', id: p.id, name: p.name, text });
        return;
      }
      if (!myGuild) { send(ws, { type: 'error', message: '尚未加入公會' }); return; }
      if (msg.type === 'guild_notice') {
        if (!isMgr) { send(ws, { type: 'error', message: '只有會長／幹部可編輯公告' }); return; }
        myGuild.notice = cleanText(msg.text || '', 120);
        db.saveGuild(myGuild).catch(()=>{}); send(ws, guildStateMsg(myGuild, p)); notifyGuildMembers(myGuild, p.id); return;
      }
      if (msg.type === 'guild_apply_review') {
        if (!isMgr) { send(ws, { type: 'error', message: '只有會長／幹部可審核申請' }); return; }
        const idx = myGuild.extra.applications.findIndex(a => a.name === cleanText(msg.targetName || '', 16));
        if (idx < 0) { send(ws, { type: 'error', message: '找不到該申請' }); return; }
        const app = myGuild.extra.applications[idx];
        myGuild.extra.applications.splice(idx, 1);
        if (msg.approve) {
          if ([...guilds.values()].some(g => g !== myGuild && g.members.has(app.accountId))) { send(ws, { type: 'error', message: '對方已加入其他公會' }); db.saveGuild(myGuild).catch(()=>{}); send(ws, guildStateMsg(myGuild, p)); return; }
          myGuild.members.add(app.accountId);
          myGuild.extra.info[app.accountId] = { name: app.name, cls: app.cls, lv: app.lv, role: 'member', contrib: 0, joinedAt: Date.now() };
          for (const q of players.values()) if (q.accountId === app.accountId) { q.guildName = myGuild.name; send(q.ws, guildStateMsg(myGuild, q)); }
        }
        db.saveGuild(myGuild).catch(()=>{}); send(ws, guildStateMsg(myGuild, p)); notifyGuildMembers(myGuild, p.id); return;
      }
      if (msg.type === 'guild_kick' || msg.type === 'guild_promote' || msg.type === 'guild_transfer') {
        const targetName = cleanText(msg.targetName || '', 16);
        const targetId = findMemberByName(myGuild, targetName);
        if (!targetId || targetId === p.accountId) { send(ws, { type: 'error', message: '找不到該成員' }); return; }
        const targetRole = guildRoleOf(myGuild, targetId);
        if (msg.type === 'guild_kick') {
          if (!isMgr || targetRole === 'leader' || (myRole === 'officer' && targetRole === 'officer')) { send(ws, { type: 'error', message: '權限不足，無法踢出該成員' }); return; }
          myGuild.members.delete(targetId); delete myGuild.extra.info[targetId];
          for (const q of players.values()) if (q.accountId === targetId) { q.guildName = null; send(q.ws, guildStateMsg(null, q)); send(q.ws, { type: 'error', message: `你已被移出公會【${myGuild.name}】` }); }
        } else if (msg.type === 'guild_promote') {
          if (myRole !== 'leader') { send(ws, { type: 'error', message: '只有會長可任免幹部' }); return; }
          if (myGuild.extra.info[targetId]) myGuild.extra.info[targetId].role = targetRole === 'officer' ? 'member' : 'officer';
        } else {
          if (myRole !== 'leader') { send(ws, { type: 'error', message: '只有會長可轉讓會長' }); return; }
          if (myGuild.extra.info[p.accountId]) myGuild.extra.info[p.accountId].role = 'officer';
          if (myGuild.extra.info[targetId]) myGuild.extra.info[targetId].role = 'leader';
          myGuild.leader = targetName;
        }
        db.saveGuild(myGuild).catch(()=>{}); send(ws, guildStateMsg(myGuild, p)); notifyGuildMembers(myGuild, p.id); return;
      }
      if (msg.type === 'guild_donate') {
        const amt = Math.max(0, Math.min(1000000, Math.floor(Number(msg.amount) || 0)));
        if (!amt) return;
        const nowD = Date.now();
        if (nowD - (p.lastGuildDonateAt || 0) < 2000) { send(ws, { type: 'error', message: '捐獻太頻繁' }); return; }
        p.lastGuildDonateAt = nowD;
        syncGuildMemberInfo(myGuild, p);
        myGuild.extra.info[p.accountId].contrib += amt;
        myGuild.extra.exp += amt;
        myGuild.extra.warehouseGold += amt;
        db.saveGuild(myGuild).catch(()=>{}); send(ws, guildStateMsg(myGuild, p)); return;
      }
      if (msg.type === 'guild_warehouse_withdraw') {
        if (!isMgr) { send(ws, { type: 'error', message: '只有會長／幹部可提領公會倉庫' }); return; }
        const amt = Math.max(0, Math.min(myGuild.extra.warehouseGold, Math.floor(Number(msg.amount) || 0)));
        if (!amt) { send(ws, { type: 'error', message: '倉庫金幣不足' }); return; }
        myGuild.extra.warehouseGold -= amt;
        db.saveGuild(myGuild).catch(()=>{});
        send(ws, { type: 'guildWarehouseWithdraw', amount: amt });
        send(ws, guildStateMsg(myGuild, p)); notifyGuildMembers(myGuild, p.id); return;
      }
      return;
    }
    // v3198 click-player invites: party / guild
    if (msg.type === 'social_invite') {
      const target = players.get(String(msg.targetId || ''));
      if (!target || target.id === p.id) { send(ws, { type: 'error', message: '找不到該玩家' }); return; }
      const nowI = Date.now();
      if (nowI - (p.lastInviteAt || 0) < 3000) { send(ws, { type: 'error', message: '邀請太頻繁，請稍候再試' }); return; }
      p.lastInviteAt = nowI;
      if (msg.kind === 'party') {
        if (!p.partyId) {
          const pid = ('P' + p.id).toUpperCase().slice(0, 16);
          if (!parties.has(pid)) parties.set(pid, new Set());
          parties.get(pid).add(p.id); p.partyId = pid; sendPartyState(pid);
        }
        if ((parties.get(p.partyId)?.size || 0) >= 15) { send(ws, { type: 'error', message: '隊伍已達 15 人上限' }); return; }
        send(target.ws, { type: 'socialInvite', kind: 'party', fromId: p.id, fromName: p.name, fromLv: p.lv, partyId: p.partyId });
        return;
      }
      if (msg.kind === 'guild') {
        if (!p.accountId || !target.accountId) { send(ws, { type: 'error', message: '雙方都需登入雲端帳號才能邀請公會' }); return; }
        const myGuild = [...guilds.values()].find(g => g.members.has(p.accountId));
        if (!myGuild) { send(ws, { type: 'error', message: '你尚未加入公會，無法邀請' }); return; }
        const role = guildRoleOf(myGuild, p.accountId);
        if (role !== 'leader' && role !== 'officer') { send(ws, { type: 'error', message: '只有會長／幹部可以邀請加入公會' }); return; }
        if (myGuild.members.has(target.accountId)) { send(ws, { type: 'error', message: '對方已在本公會' }); return; }
        if ([...guilds.values()].some(g => g.members.has(target.accountId))) { send(ws, { type: 'error', message: '對方已加入其他公會' }); return; }
        pendingGuildInvites.set(target.accountId, { guildName: myGuild.name, fromName: p.name, expiresAt: nowI + 5 * 60 * 1000 });
        send(target.ws, { type: 'socialInvite', kind: 'guild', fromId: p.id, fromName: p.name, fromLv: p.lv, guildName: myGuild.name });
        return;
      }
      return;
    }
    if (msg.type === 'social_invite_accept') {
      const from = players.get(String(msg.fromId || ''));
      if (msg.kind === 'party') {
        if (!from || !from.partyId || !parties.has(from.partyId)) { send(ws, { type: 'error', message: '邀請已失效' }); return; }
        const pid = from.partyId;
        if (p.partyId && p.partyId !== pid) leaveParty(p);
        const set = parties.get(pid);
        if (set.size >= 15 && !set.has(p.id)) { send(ws, { type: 'error', message: '隊伍已達 15 人上限' }); return; }
        set.add(p.id); p.partyId = pid; sendPartyState(pid);
        broadcastRoom(p.roomKey, { type: 'playerUpdate', player: publicState(p) }, id);
        send(from.ws, { type: 'error', message: `${p.name} 已接受組隊邀請` });
        return;
      }
      if (msg.kind === 'guild') {
        if (!p.accountId) return;
        const pend = pendingGuildInvites.get(p.accountId);
        if (!pend || pend.expiresAt < Date.now()) { send(ws, { type: 'error', message: '公會邀請已失效' }); return; }
        pendingGuildInvites.delete(p.accountId);
        const g = guilds.get(pend.guildName);
        if (!g) { send(ws, { type: 'error', message: '公會已不存在' }); return; }
        if ([...guilds.values()].some(x => x.members.has(p.accountId))) { send(ws, { type: 'error', message: '你已加入公會' }); return; }
        addGuildMember(g, p); p.guildName = g.name;
        send(ws, guildStateMsg(g, p));
        if (from) send(from.ws, { type: 'error', message: `${p.name} 已加入公會【${g.name}】` });
        return;
      }
      return;
    }
    if (msg.type === 'social_invite_decline') {
      const from = players.get(String(msg.fromId || ''));
      if (from) send(from.ws, { type: 'error', message: `${p.name} 婉拒了你的${msg.kind === 'guild' ? '公會' : '組隊'}邀請` });
      return;
    }
    if (msg.type === 'party_join') {
      const pid = cleanText(msg.partyId || '', 16).toUpperCase();
      if (!pid) return;
      const _rec = partyRecruits.get(pid);
      if (_rec && p.partyId !== pid && (p.lv ?? 1) < _rec.minLv) { send(ws, { type: 'error', message: `隊伍【${pid}】招募門檻 Lv.${_rec.minLv}，你的等級不足` }); return; }
      if (p.partyId && p.partyId !== pid) leaveParty(p);
      if (!parties.has(pid)) parties.set(pid, new Set());
      const set = parties.get(pid);
      if (set.size >= 15 && !set.has(p.id)) { send(ws, { type: 'error', message: `隊伍【${pid}】已達 15 人上限` }); return; }
      set.add(p.id); p.partyId = pid;
      sendPartyState(pid);
      broadcastRoom(p.roomKey, { type: 'playerUpdate', player: publicState(p) }, id);
      return;
    }
    if (msg.type === 'party_leave') {
      leaveParty(p);
      broadcastRoom(p.roomKey, { type: 'playerUpdate', player: publicState(p) }, id);
      return;
    }
    if (msg.type === 'party_recruit_open') {
      if (!p.partyId || !parties.has(p.partyId)) { send(ws, { type: 'error', message: '先建立/加入同步隊伍，才能發布招募' }); return; }
      const nowR = Date.now();
      if (nowR - (p.lastRecruitAt || 0) < 5000) { send(ws, { type: 'error', message: '招募發布太頻繁，請稍候再試' }); return; }
      p.lastRecruitAt = nowR;
      partyRecruits.set(p.partyId, {
        partyId: p.partyId, leaderId: p.id, leaderName: p.name,
        title: cleanText(msg.title || '一起冒險打寶！', 40) || '一起冒險打寶！',
        minLv: Math.max(1, Math.min(250, Math.floor(Number(msg.minLv) || 1))),
        mapId: p.mapId, channel: p.channel, expiresAt: nowR + 30 * 60 * 1000
      });
      send(ws, { type: 'partyRecruits', recruits: recruitList(), mine: p.partyId });
      return;
    }
    if (msg.type === 'party_recruit_close') {
      if (p.partyId && partyRecruits.get(p.partyId)?.leaderId === p.id) partyRecruits.delete(p.partyId);
      send(ws, { type: 'partyRecruits', recruits: recruitList(), mine: null });
      return;
    }
    if (msg.type === 'party_recruit_list') {
      send(ws, { type: 'partyRecruits', recruits: recruitList(), mine: (p.partyId && partyRecruits.has(p.partyId)) ? p.partyId : null });
      return;
    }
    if (msg.type === 'action') {
      // v3375/v3376: whitelist kind/emote + rate limit (swing/cast 120ms, emote 700ms)
      const kind = ['swing', 'cast', 'emote', 'hurt', 'death', 'revive'].includes(msg.kind) ? msg.kind : 'swing'; // v3638/v3639
      const nowAct = Date.now();
      // hurt/death/revive throttle separately so they never swallow swing/cast (and vice versa)
      if (kind === 'hurt' || kind === 'death' || kind === 'revive') {
        const _ak = 'lastAction_' + kind;
        if (nowAct - (p[_ak] || 0) < (kind === 'hurt' ? 240 : 900)) return;
        p[_ak] = nowAct;
      } else {
        const minGap = kind === 'emote' ? 700 : 120;
        if (nowAct - (p.lastActionAt || 0) < minGap) return;
        p.lastActionAt = nowAct;
      }
      const EMOTES = ['😄', '❤️', '💢', '💧', '✨', '😴', '👋', '🎉'];
      const emote = kind === 'emote' && EMOTES.includes(msg.emote) ? msg.emote : '';
      const color = /^#[0-9a-f]{6}$/i.test(msg.color || '') ? msg.color : '#f5d68a';
      if (kind === 'death') { p.deadUntil = Date.now() + 3000; p.hpPct = 0; } // v3645 server remembers death for snapshots
      if (kind === 'revive') { p.deadUntil = 0; if (!(p.hpPct > 0)) p.hpPct = 60; } // v3645
      const skillId = kind === 'cast' && /^[a-z0-9_]{1,24}$/.test(msg.skillId || '') ? msg.skillId : ''; // v3674
      // v3711 cast target coords for remote VFX replay: finite + clamped to map bounds, cast only
      const _clampT = v => Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.max(-20, Math.min(220, Math.round(Number(v) * 100) / 100)) : null;
      const tx = kind === 'cast' ? _clampT(msg.tx) : null;
      const ty = kind === 'cast' ? _clampT(msg.ty) : null;
      broadcastRoom(p.roomKey, { type: 'playerAction', id, kind, color, emote, skillId, tx, ty }, id);
      return;
    }
    if (msg.type === 'presence') {
      const nowP = Date.now();
      if (nowP - (p.lastPresenceAt || 0) < 2000) return;
      p.lastPresenceAt = nowP;
      const wanted = (Array.isArray(msg.names) ? msg.names : []).slice(0, 50).map(n => cleanText(n, 16)).filter(Boolean);
      const onlineNames = new Set([...players.values()].map(q => String(q.name || '').toLowerCase()));
      send(ws, { type: 'presence', online: wanted.filter(n => onlineNames.has(n.toLowerCase())) });
      return;
    }
    if (msg.type === 'chat') {
      if ((p.mutedUntil || 0) > Date.now()) { send(ws, { type: 'error', message: '你已被禁言至 ' + new Date(p.mutedUntil).toLocaleString('zh-TW', { timeZone: 'Asia/Taipei' }) }); return; } // v3490
      const now = Date.now();
      if (now - p.lastChatAt < CHAT_COOLDOWN_MS) return;
      const text = filterChatText(cleanText(msg.text, 100)); // v3513 keyword filter (world/map/party/whisper)
      if (!text) return;
      p.lastChatAt = now;
      if (msg.scope === 'whisper') {
        const to = cleanText(msg.to || '', 16);
        const target = [...players.values()].find(q => q.id !== p.id && String(q.name || '').toLowerCase() === to.toLowerCase());
        if (!target) { send(ws, { type: 'error', message: `找不到在線玩家【${to || '?'}】，對方可能離線或不在本服` }); return; }
        send(target.ws, { type: 'chat', id, name: p.name, cls: p.cls, lv: p.lv, scope: 'whisper', text, ts: now });
        send(ws, { type: 'chat', id, name: p.name, scope: 'whisperOut', toName: target.name, text, ts: now });
        return;
      }
      const scope = msg.scope === 'world' ? 'world' : (msg.scope === 'party' ? 'party' : 'map');
      const packet = { type: 'chat', id, name: p.name, cls: p.cls, lv: p.lv, channel: p.channel, mapId: p.mapId, scope, text, ts: now };
      if (scope === 'world') { // v3546 world channel requires consuming 1 world horn (server-verified)
        if (!p.accountId) { send(ws, { type: 'error', message: '世界頻道需登入雲端帳號並消耗世界喇叭 ×1' }); return; }
        try {
          const spent = await db.economySpendAtomic({ userId: p.accountId, name: p.name, action: 'world_chat' });
          send(ws, { type: 'economyResult', ...spent });
        } catch (e) { send(ws, { type: 'error', code: e.code || undefined, message: e.message || '世界頻道發言失敗' }); return; }
        broadcastAll(packet);
      }
      else if (scope === 'party') {
        if (!p.partyId || !parties.has(p.partyId)) { send(ws, { type: 'error', message: '尚未加入隊伍，無法使用隊伍頻道' }); return; }
        for (const pid of parties.get(p.partyId)) { const m = players.get(pid); if (m) send(m.ws, packet); }
      }
      else broadcastRoom(p.roomKey, packet);
    }
  });

  ws.on('close', () => {
    const p = players.get(id);
    if (p) removePlayer(p); // v3597 also releases the character session for a clean re-login
  });
});

const respawnTimer = setInterval(() => {
  const now = Date.now();
  for (const [roomKey, mobs] of roomMobs.entries()) {
    for (const m of mobs.values()) {
      if (m.hp <= 0 && m.respawnAt > 0 && now >= m.respawnAt) {
        refreshMobDifficultyOnRespawn(m, String(roomKey).split(':')[1] || ''); // v3737 newborn config
        m.hp = m.maxHp; m.shield = 0; m.bossPhase70 = false; m.bossPhase35 = false; m.enraged = false;
        m.respawnAt = 0; m.damageMap.clear();
        if (!m.isBoss) {
          m.gx = Math.max(2.6, Math.min(33.4, m.homeX + (Math.random() - 0.5) * 3.0));
          m.gy = Math.max(2.6, Math.min(33.4, m.homeY + (Math.random() - 0.5) * 3.0));
        } else {
          m.gx = m.homeX; m.gy = m.homeY;
        }
        broadcastRoom(roomKey, { type: 'mobSpawn', mob: publicMob(m) });
      }
    }
  }
}, RESPAWN_TICK_MS);

const pingTimer = setInterval(() => {
  for (const [id, p] of players.entries()) {
    if (!p.ws._isAlive) {
      try { p.ws.terminate(); } catch {}
      removePlayer(p, `${p.name} 連線逾時，交易自動取消`); // v3597
      continue;
    }
    p.ws._isAlive = false;
    try { p.ws.ping(); } catch {}
  }
}, 25000);

server.on('close', () => {
  clearInterval(pingTimer);
  clearInterval(respawnTimer);
  clearInterval(worldBossTimer);
  db.close().catch(() => {});
});

(async () => {
  await db.init();
  try { for (const r of await db.listTokenRevocations(Date.now() - TOKEN_TTL_MS)) tokenRevokedBefore.set(String(r.userId), r.revokedBefore); } catch (e) { console.error('token revocation load failed', e); } // v3754
  try { serverOpsConfig = await db.getServerOps(); } catch (e) { console.error('ops load failed', e); } // v3509
  try { serverMobDifficulty = await db.getMobDifficulty(); } catch (e) { console.error('mob difficulty load failed', e); } // v3737
  try { serverRatesConfig = await db.getServerRates(); _ratesSig = JSON.stringify(effectiveRates()) + '|' + publicRatesState().active; } catch (e) { console.error('rates load failed', e); } // v3506
  try { for (const g of await db.loadGuilds()) guilds.set(g.name, normalizeGuild({ name: g.name, leader: g.leader, members: new Set(g.members), notice: g.notice || '', extra: g.extra || {} })); } catch (e) { console.error('guild load failed', e); }
  server.listen(PORT, () => {
    console.log(`[Aether Realms MMO v4.2] Listening on :${PORT} | storage=${db.mode} | ${CHANNELS} ch | nextWorldBoss=${new Date(nextWorldBossAt).toISOString()}`);
  });
})().catch((err) => {
  console.error('[Aether Realms MMO v4.2] Startup failed:', err);
  process.exit(1);
});
