'use strict';

const fs = require('fs');
const path = require('path');
const { assertSafeWrite } = require('./save-protection');

// v3748: gold allowance for a save that newly credits pending world-boss
// rewards. Only ids the server actually queued (rows) and that were not in
// the previous save count, matched to the same character; forged ids get 0.
function wbGoldAllowance(rows, previousData, incomingData) {
  const rosterOf = d => (!d || typeof d !== 'object' ? [] : Array.isArray(d.characters) ? d.characters : (d.name ? [d] : []));
  const prevIds = new Map();
  for (const c of rosterOf(previousData)) if (c && c.name) prevIds.set(c.name, new Set(Array.isArray(c.wbRewardIds) ? c.wbRewardIds : []));
  const allowance = {};
  for (const c of rosterOf(incomingData)) {
    if (!c || !c.name || !Array.isArray(c.wbRewardIds)) continue;
    const seen = prevIds.get(c.name) || new Set();
    for (const id of c.wbRewardIds) {
      if (seen.has(id)) continue;
      const row = (rows || []).find(r => r.id === id &&
        ((r.characterId && c.characterId && r.characterId === c.characterId) ||
         (!r.characterId && r.nameLower === String(c.name).trim().toLowerCase())));
      if (row) allowance[c.name] = (allowance[c.name] || 0) + Math.max(0, Number(row.gold) || 0);
    }
  }
  return allowance;
}

/**
 * Dual-mode persistence layer:
 * - If process.env.DATABASE_URL is set -> PostgreSQL / Supabase (pg.Pool + JSONB + ACID transactions)
 * - Otherwise -> Atomic local JSON files in DATA_DIR (zero-config local testing)
 */

// === Authoritative economy helpers (trade / auction) ===
// Roster saves are {characters:[char,...], activeCharSlot, save:mirror}.
// All asset mutations operate on the named character inside the roster and
// bump updated_at so the client's versioned save stays in sync (revision).
function pickChar(data, name) {
  if (!data || typeof data !== 'object') return null;
  if (Array.isArray(data.characters)) {
    return data.characters.find(c => c && c.name === name)
      || data.characters[Number(data.activeCharSlot) || 0]
      || data.characters[0] || null;
  }
  return data;
}
// v3703 PG load test finding: the leaderboard pulled 150 full rosters
// (~44KB each) per request with no cache. Project only the summary fields
// the board needs, in SQL for PG and in JS for the JSON fallback.
function leaderboardSummary(data) {
  const c = pickChar(data) || {};
  const kills = c.kills && typeof c.kills === 'object'
    ? Object.values(c.kills).reduce((s, n) => s + (Number(n) || 0), 0) : 0;
  return {
    name: c.name || '', classId: c.classId || '', lv: Math.max(0, Number(c.lv) || 0), // v3705 leaderboard Lv.0
    gearScore: Number(c.gearScore) || 0, gold: Number(c.gold) || 0, killsTotal: kills,
  };
}
// v3815 GM snapshot P0: freeze the pre-operation save as a JSON string
// BEFORE mutating it. The PG GM ops alias rows[0].data and mutate in
// place; serializing rows[0].data after the mutation stored the
// post-operation state as the "before" snapshot, so restore could not
// undo the action. History inserts must write this frozen string.
function preMutationSnapshotJson(data) { return JSON.stringify(data); }
function syncMirror(data, char) {
  if (data && Array.isArray(data.characters) && data.save && char && data.save.name === char.name) data.save = char;
}
function econChar(data, name) {
  const c = pickChar(data, name);
  if (!c) throw new Error('找不到雲端角色，請先執行一次雲端存檔');
  if (!Array.isArray(c.inventory)) c.inventory = [];
  c.gold = Math.max(0, Math.floor(Number(c.gold) || 0));
  return c;
}
function isLockedUid(c, uid) {
  return Array.isArray(c.lockedUids) && c.lockedUids.map(String).includes(String(uid));
}
function applyTrade(dA, nameA, offerA, dB, nameB, offerB) {
  const cA = econChar(dA, nameA), cB = econChar(dB, nameB);
  if (cA.gold < offerA.gold) throw new Error(`${nameA} 金幣不足`);
  if (cB.gold < offerB.gold) throw new Error(`${nameB} 金幣不足`);
  const uidsA = new Set(offerA.items.map(it => String(it.uid)));
  const uidsB = new Set(offerB.items.map(it => String(it.uid)));
  const movedA = cA.inventory.filter(it => it && uidsA.has(String(it.uid)));
  const movedB = cB.inventory.filter(it => it && uidsB.has(String(it.uid)));
  if (movedA.length !== uidsA.size) throw new Error(`${nameA} 背包中部分道具已不存在，請先存檔後再交易`);
  if (movedB.length !== uidsB.size) throw new Error(`${nameB} 背包中部分道具已不存在，請先存檔後再交易`);
  if (movedA.some(it => isLockedUid(cA, it.uid))) throw new Error(`${nameA} 有鎖定裝備不可交易，請先解鎖`);
  if (movedB.some(it => isLockedUid(cB, it.uid))) throw new Error(`${nameB} 有鎖定裝備不可交易，請先解鎖`);
  if (cA.inventory.length - movedA.length + movedB.length > 300) throw new Error(`${nameA} 背包空間不足`);
  if (cB.inventory.length - movedB.length + movedA.length > 300) throw new Error(`${nameB} 背包空間不足`);
  cA.gold = cA.gold - offerA.gold + offerB.gold;
  cB.gold = cB.gold - offerB.gold + offerA.gold;
  cA.inventory = [...cA.inventory.filter(it => !it || !uidsA.has(String(it.uid))), ...movedB];
  cB.inventory = [...cB.inventory.filter(it => !it || !uidsB.has(String(it.uid))), ...movedA];
  syncMirror(dA, cA); syncMirror(dB, cB);
  return { movedA, movedB };
}
function takeItem(data, name, uid) {
  const c = econChar(data, name);
  const idx = c.inventory.findIndex(it => it && String(it.uid) === String(uid));
  if (idx < 0) throw new Error('雲端背包中找不到該道具，請先存檔後再上架');
  if (isLockedUid(c, uid)) throw new Error('鎖定裝備不可上架，請先解鎖');
  const [item] = c.inventory.splice(idx, 1);
  syncMirror(data, c);
  return item;
}
function giveItem(data, name, item) {
  const c = econChar(data, name);
  if (c.inventory.length >= 300) throw new Error('背包空間不足（上限 300）');
  c.inventory.push(item);
  syncMirror(data, c);
}
function addGold(data, name, delta) {
  const c = econChar(data, name);
  if (c.gold + delta < 0) throw new Error('金幣不足');
  c.gold += delta;
  syncMirror(data, c);
  return c.gold;
}


// v3546 economy rules: server-authoritative diamond/horn spending on the saved roster.
const ECONOMY_ACTIONS = { guild_create: 300, bag_expand: 50, monthly_card: 300, horn_buy: 12, world_chat: 0, guardian_unlock: 0, zodiac_pass: 0 }; // v3554/v3555 dynamic-cost actions
function applyEconomySpend(data, name, action, opsInput, requestId) { // v3554 ops; v3615 idempotent requestId
  const reqId = (typeof requestId === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(requestId)) ? requestId : '';
  if (!(action in ECONOMY_ACTIONS)) throw new Error('未知的經濟操作');
  const ops = normalizeServerOps(opsInput || {});
  const c = econChar(data, name);
  // v3615 idempotency: a retried/duplicated spend request returns its stored
  // receipt without charging again (double-click, WS retry, reconnect resend).
  if (reqId) {
    const receipts = Array.isArray(c.economyReceipts) ? c.economyReceipts : [];
    const dup = receipts.find(r => r && r.id === reqId);
    if (dup) {
      if (dup.action !== action) throw new Error('請求編號已用於其他操作，請重新操作');
      // v3615 refresh balances from current save: a stale receipt must never
      // roll the client back to old diamond/horn counts.
      return { ...dup.result, duplicate: true,
        diamonds: Math.max(0, Math.floor(Number(c.diamonds) || 0)),
        worldHorns: Math.max(0, Math.floor(Number(c.worldHorns) || 0)),
        bagExtraSlots: Math.floor(Number(c.bagExtraSlots) || 0),
        guardianDiamondUnlocked: Math.max(0, Math.floor(Number(c.guardianDiamondUnlocked) || 0)),
        zodiacPassUntil: Math.max(0, Math.floor(Number(c.zodiacPassUntil) || 0)),
        diamondSpentTotal: Math.max(0, Math.floor(Number(c.diamondSpentTotal) || 0)),
        monthlyCard: (c.monthlyCard && typeof c.monthlyCard === 'object') ? { until: Number(c.monthlyCard.until) || 0, lastClaim: c.monthlyCard.lastClaim || '' } : dup.result.monthlyCard };
    }
  }

  c.diamonds = Math.max(0, Math.floor(Number(c.diamonds) || 0));
  c.worldHorns = Math.max(0, Math.floor(Number(c.worldHorns) || 0));
  c.guardianDiamondUnlocked = Math.max(0, Math.floor(Number(c.guardianDiamondUnlocked) || 0)); // v3554
  c.zodiacPassUntil = Math.max(0, Math.floor(Number(c.zodiacPassUntil) || 0)); // v3555
  c.diamondSpentTotal = Math.max(0, Math.floor(Number(c.diamondSpentTotal) || 0)); // v3589 cumulative diamond spend (server-owned)
  let cost = ECONOMY_ACTIONS[action];
  if (action === 'guardian_unlock') { // v3554 price/limit from GM ops, computed server-side from saved unlock count
    if (c.guardianDiamondUnlocked >= ops.guardianDiamondLimit) throw new Error(`鑽石守護神名額已達上限（${ops.guardianDiamondLimit} 種）`);
    cost = ops.guardianDiamondPrice + c.guardianDiamondUnlocked * ops.guardianDiamondPriceStep;
  }
  if (action === 'zodiac_pass') { // v3555 1-hour unlimited-entry pass; never double-charge while active
    if (c.zodiacPassUntil > Date.now()) throw new Error(`星宮通行證仍有效（剩餘約 ${Math.ceil((c.zodiacPassUntil - Date.now()) / 60000)} 分鐘），期間無限進出，不需重複購買`);
    cost = ops.zodiacPassPrice;
  }
  if (action === 'bag_expand' && Math.floor(Number(c.bagExtraSlots) || 0) >= 60) throw new Error('背包已達最高 96 格上限');
  if (action === 'world_chat' && c.worldHorns < 1) { const e = new Error('世界頻道發言需要世界喇叭 ×1，請至商城社交分頁購買（💎12 得 3 個）'); e.code = 'NEED_HORN'; throw e; }
  if (c.diamonds < cost) throw new Error(`星界鑽石不足（需要 💎${cost}，持有 💎${c.diamonds}）`);
  c.diamonds -= cost;
  c.diamondSpentTotal += cost; // v3589 aura/title unlock progress
  if (action === 'bag_expand') c.bagExtraSlots = Math.min(60, Math.floor(Number(c.bagExtraSlots) || 0) + 6);
  if (action === 'horn_buy') c.worldHorns += 3;
  if (action === 'world_chat') c.worldHorns -= 1;
  if (action === 'guardian_unlock') c.guardianDiamondUnlocked += 1; // v3554
  if (action === 'zodiac_pass') c.zodiacPassUntil = Date.now() + ops.zodiacPassMinutes * 60000; // v3555
  if (action === 'monthly_card') {
    const mc = (c.monthlyCard && typeof c.monthlyCard === 'object') ? c.monthlyCard : { until: 0, lastClaim: '' };
    mc.until = Math.max(Date.now(), Number(mc.until) || 0) + 30 * 86400000;
    c.monthlyCard = mc;
  }
  syncMirror(data, c);
  const _result = { action, cost, diamonds: c.diamonds, worldHorns: c.worldHorns,
    bagExtraSlots: Math.floor(Number(c.bagExtraSlots) || 0),
    monthlyCard: (c.monthlyCard && typeof c.monthlyCard === 'object') ? { until: Number(c.monthlyCard.until) || 0, lastClaim: c.monthlyCard.lastClaim || '' } : null,
    guardianDiamondUnlocked: c.guardianDiamondUnlocked, zodiacPassUntil: c.zodiacPassUntil, diamondSpentTotal: c.diamondSpentTotal }; // v3554/v3555/v3589
  if (reqId) { // v3615 keep last 20 receipts, server-owned (save guard preserves)
    c.economyReceipts = [...(Array.isArray(c.economyReceipts) ? c.economyReceipts : []), { id: reqId, action, result: _result, at: Date.now() }].slice(-20);
    syncMirror(data, c);
  }
  return _result;
}

function applyAdminPatch(char, patch) { // v3486 GM: only whitelisted numeric fields, always clamped finite
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, Math.floor(Number(v) || 0)));
  const fields = { lv: [1, 999], exp: [0, 1e12], gold: [0, 1e12], diamonds: [0, 1e9], faith: [0, 1e9] };
  for (const [f, [lo, hi]] of Object.entries(fields)) {
    if (patch[f] !== undefined) char[f] = clamp(patch[f], lo, hi);
    if (patch[f + 'Delta'] !== undefined) char[f] = clamp((Number(char[f]) || 0) + (Number(patch[f + 'Delta']) || 0), lo, hi);
  }
  return char;
}
const GM_SLOTS = { weapon:'⚔️', helmet:'🪖', armor:'🥋', undershirt:'👕', cloak:'🧥', belt:'🎗️', pants:'👖', greaves:'🦵', boots:'🥾', necklace:'📿', earring:'💎', ring:'💍', medal:'🎖️', wing:'🪽' }; // v3489 GM grant
const GM_RARITIES = { common:['普通',1], fine:['精良',1.35], rare:['稀有',1.75], legend:['傳說',2.6] };
function buildGmMail(input) { // v3489 GM grant: whitelist + clamp everything, never trust raw item JSON
  const src = (input && typeof input === 'object') ? input : {};
  const clamp = (v, hi) => Math.min(hi, Math.max(0, Math.floor(Number(v) || 0)));
  const mail = { id: 'gm_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
    title: String(src.title || 'GM 發放').replace(/[<>"\r\n]/g, '').slice(0, 40) || 'GM 發放',
    body: String(src.body || '').replace(/[<>"\r\n]/g, '').slice(0, 200),
    gold: clamp(src.gold, 1e9), diamonds: clamp(src.diamonds, 1e6), faith: clamp(src.faith, 1e6),
    potHp: clamp(src.potHp, 999), potMp: clamp(src.potMp, 999), item: null, claimed: false, at: Date.now() };
  const it = (src.item && typeof src.item === 'object') ? src.item : null;
  if (it && GM_SLOTS[it.slot]) {
    const lv = Math.min(250, Math.max(1, Math.floor(Number(it.lv) || 1)));
    const rarKey = GM_RARITIES[it.rarity] ? it.rarity : 'rare';
    const [rarName, mult] = GM_RARITIES[rarKey];
    const base = String(it.name || '星界裝備').replace(/[<>"\r\n]/g, '').slice(0, 24) || '星界裝備';
    const item = { uid: 'gm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7), slot: it.slot,
      rarity: rarKey, lv, name: rarName + '・' + base, baseName: base, icon: GM_SLOTS[it.slot],
      classId: typeof it.classId === 'string' ? it.classId.slice(0, 20) : null,
      weaponType: null, weaponTypeName: null, risk: null, plus: 0,
      price: Math.round((28 + lv * 16) * mult), atk: 0, def: 0, hp: 0, mp: 0, gmGrant: true };
    if (it.slot === 'weapon') item.atk = Math.round((6 + lv * 4) * mult);
    else if (['armor','helmet','cloak','pants','greaves'].includes(it.slot)) { item.def = Math.round((3 + lv * 2) * mult); item.hp = Math.round((14 + lv * 8) * mult); }
    else if (['necklace','earring','ring','medal','wing'].includes(it.slot)) { item.atk = Math.round((2 + lv * 1.5) * mult); item.hp = Math.round((10 + lv * 6) * mult); item.mp = Math.round((10 + lv * 5) * mult); }
    else { item.hp = Math.round((15 + lv * 8) * mult); item.mp = Math.round((8 + lv * 5) * mult); }
    mail.item = item;
  }
  if (!mail.gold && !mail.diamonds && !mail.faith && !mail.potHp && !mail.potMp && !mail.item) throw new Error('發放內容不可全為空');
  return mail;
}

function normalizeGiftCode(code) { // v3497 gift codes
  const c = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9_-]{3,31}$/.test(c)) throw new Error('禮包碼需為 4-32 字英數/底線/連字號');
  return c;
}
function buildGiftReward(input) { // v3497 validate via buildGmMail whitelist/clamp, store plain reward
  const mail = buildGmMail({ ...(input || {}), title: (input && input.title) || '禮包碼獎勵' });
  return { title: mail.title, body: mail.body, gold: mail.gold, diamonds: mail.diamonds,
    faith: mail.faith, potHp: mail.potHp, potMp: mail.potMp,
    item: (input && input.item) ? input.item : null };
}
function normalizeServerRates(input) { // v3506 GM global rates: clamp 0-10x, schedule window validated
  const src = (input && typeof input === 'object') ? input : {};
  const rate = (v) => { const n = Number(v); return Number.isFinite(n) ? Math.round(Math.min(10, Math.max(0, n)) * 100) / 100 : 1; };
  const startsAt = Math.max(0, Math.floor(Number(src.startsAt) || 0));
  const endsAt = Math.max(0, Math.floor(Number(src.endsAt) || 0));
  if (startsAt && endsAt && endsAt <= startsAt) throw new Error('倍率活動結束時間必須晚於開始時間');
  return { exp: rate(src.exp), gold: rate(src.gold), drop: rate(src.drop), faith: rate(src.faith),
    label: String(src.label || '').replace(/[<>"\r\n]/g, '').trim().slice(0, 40),
    startsAt, endsAt, updatedAt: Math.max(0, Math.floor(Number(src.updatedAt) || 0)) };
}
function normalizeServerOps(input) { // v3509 GM ops: pet/AI limits, diamond AI price/power, daily restart, per-player overrides
  const src = (input && typeof input === 'object') ? input : {};
  const int = (v, d, lo, hi) => { const n = Math.floor(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
  const overrides = {};
  if (src.overrides && typeof src.overrides === 'object') {
    for (const [k, v] of Object.entries(src.overrides).slice(0, 50)) {
      const name = String(k || '').trim().toLowerCase().slice(0, 40);
      if (!name || !v || typeof v !== 'object') continue;
      const o = {};
      if (v.petLimit !== undefined) o.petLimit = int(v.petLimit, 4, 1, 8);
      if (v.aiNormalLimit !== undefined) o.aiNormalLimit = int(v.aiNormalLimit, 4, 0, 14);
      if (v.aiDiamondLimit !== undefined) o.aiDiamondLimit = int(v.aiDiamondLimit, 10, 0, 14);
      if (v.guardianNormalLimit !== undefined) o.guardianNormalLimit = int(v.guardianNormalLimit, 1, 0, 9); // v3554
      if (v.guardianDiamondLimit !== undefined) o.guardianDiamondLimit = int(v.guardianDiamondLimit, 8, 0, 16); // v3554
      if (Object.keys(o).length) overrides[name] = o;
    }
  }
  const dp = Number(src.diamondPower);
  const gp = Number(src.guardianDiamondPower); // v3554
  const cleanList = (v, max, len) => [...new Set((Array.isArray(v) ? v : String(v || '').split(/[\n,，、]/))
    .map(x => String(x || '').replace(/[<>\"\r]/g, '').trim().slice(0, len)).filter(Boolean))].slice(0, max); // v3512 v3513
  return {
    petLimit: int(src.petLimit, 4, 1, 8),
    aiNormalLimit: int(src.aiNormalLimit, 4, 0, 14),
    aiDiamondLimit: int(src.aiDiamondLimit, 10, 0, 14),
    diamondPrice: int(src.diamondPrice, 30, 0, 10000),
    diamondPriceStep: int(src.diamondPriceStep, 20, 0, 1000),
    diamondPower: Number.isFinite(dp) ? Math.round(Math.min(5, Math.max(0.1, dp)) * 100) / 100 : 1.5,
    guardianNormalLimit: int(src.guardianNormalLimit, 1, 0, 9), // v3554 general guardian slots
    guardianDiamondLimit: int(src.guardianDiamondLimit, 8, 0, 16), // v3554 diamond guardian slots (repeatable picks)
    guardianDiamondPrice: int(src.guardianDiamondPrice, 30, 0, 10000),
    guardianDiamondPriceStep: int(src.guardianDiamondPriceStep, 20, 0, 1000),
    guardianDiamondPower: Number.isFinite(gp) ? Math.round(Math.min(5, Math.max(0.1, gp)) * 100) / 100 : 1.5,
    zodiacPassPrice: int(src.zodiacPassPrice, 60, 0, 10000), // v3555 star-palace pass
    zodiacPassMinutes: int(src.zodiacPassMinutes, 60, 5, 1440),
    dailyRestartEnabled: src.dailyRestartEnabled === true,
    restartHour: int(src.restartHour, 4, 0, 23),
    restartMinute: int(src.restartMinute, 0, 0, 59),
    overrides,
    maintenanceEnabled: src.maintenanceEnabled === true, // v3512 GM maintenance mode
    maintenanceMessage: String(src.maintenanceMessage || '伺服器維護中，請稍後再登入。').replace(/[<>\"\r\n]/g, '').trim().slice(0, 200) || '伺服器維護中，請稍後再登入。',
    maintenanceWhitelist: cleanList(src.maintenanceWhitelist, 50, 40).map(x => x.toLowerCase()),
    chatFilterWords: cleanList(src.chatFilterWords, 100, 20), // v3513 GM chat keyword filter
    bannedIps: cleanList(src.bannedIps, 200, 45).map(x => x.toLowerCase()), // v3519 GM IP ban (admin-only, never sent to players)
    bannedDevices: cleanList(src.bannedDevices, 200, 64).map(x => x.toLowerCase()), // v3567 GM device ban (admin-only)
    minClientVersion: int(src.minClientVersion, 0, 0, 999999), // v3521 GM forced update floor (0 = off)
    updatedAt: Math.max(0, Math.floor(Number(src.updatedAt) || 0)),
  };
}
// v3737 GM monster difficulty (AETHER-GM-MONSTER-DIFFICULTY-001): per-stat
// HP/ATK/DEF multipliers from presets only, scoped global/map/type/single mob.
// Priority mob > type > map > global, override (never stacked). Default x1.
// v3740 GM shortcut presets changed to x1/10/20/30/40/50 (default x1 unchanged).
const MOB_DIFFICULTY_PRESETS = [1, 10, 20, 30, 40, 50];
// Legacy stored values are preserved on non-strict load so an existing GM
// setting is never silently reset; strict writes accept new presets only.
const MOB_DIFFICULTY_LEGACY = [1.5, 2, 3, 5];
function normalizeMobDifficulty(input, strict = false) {
  const src = (input && typeof input === 'object') ? input : {};
  const idOk = (v) => /^[A-Za-z0-9_-]{1,64}$/.test(String(v || ''));
  const entry = (v, label) => {
    const e = (v && typeof v === 'object') ? v : {};
    const out = {};
    for (const k of ['hp', 'atk', 'def']) {
      const n = e[k] === undefined ? 1 : Number(e[k]);
      if (!MOB_DIFFICULTY_PRESETS.includes(n)) {
        if (strict) throw new Error(`怪物強度倍率非法（${label} ${k}=${e[k]}），只允許 ${MOB_DIFFICULTY_PRESETS.join('／')}`);
        out[k] = MOB_DIFFICULTY_LEGACY.includes(n) ? n : 1; // v3740 keep legacy stored value
      } else out[k] = n;
    }
    return out;
  };
  const scoped = (v, label) => {
    const out = {};
    if (v && typeof v === 'object') {
      const keys = Object.keys(v);
      if (strict && keys.length > 200) throw new Error(`怪物強度${label}設定超過 200 筆上限`);
      for (const k of keys.slice(0, 200)) {
        if (!idOk(k)) { if (strict) throw new Error(`怪物強度${label}編號非法：${k}`); continue; }
        out[k] = entry(v[k], `${label}:${k}`); // all-x1 kept: explicit override of a wider scope
      }
    }
    return out;
  };
  return { global: entry(src.global, '全服'), maps: scoped(src.maps, '地圖'),
    types: scoped(src.types, '類型'), mobs: scoped(src.mobs, '單怪'),
    updatedAt: Math.max(0, Math.floor(Number(src.updatedAt) || 0)) };
}
function resolveMobDifficulty(config, sel = {}) {
  const c = normalizeMobDifficulty(config || {});
  const pick = (e, scope, key) => e ? { hp: e.hp, atk: e.atk, def: e.def, scope, key } : null;
  return pick(sel.uid && c.mobs[String(sel.uid)], 'mob', String(sel.uid || ''))
    || pick(sel.type && c.types[String(sel.type)], 'type', String(sel.type || ''))
    || pick(sel.mapId && c.maps[String(sel.mapId)], 'map', String(sel.mapId || ''))
    || { ...c.global, scope: 'global', key: '' };
}
function createStore(dataDir) {
  const databaseUrl = String(process.env.DATABASE_URL || '').trim();
  const usePg = databaseUrl.length > 0;

  if (usePg) {
    const { Pool } = require('pg');
    const isLocal = /localhost|127\.0\.0\.1/.test(databaseUrl);
    const disableSsl = String(process.env.PG_SSL || '').toLowerCase() === 'false';
    const pool = new Pool({
      connectionString: databaseUrl,
      ssl: (isLocal || disableSsl) ? false : { rejectUnauthorized: false },
      max: Number(process.env.PG_POOL_MAX || 10),
      idleTimeoutMillis: 30000,
    });

    return {
      mode: 'postgres',
      pool,
      async init() {
        await pool.query(`
          CREATE TABLE IF NOT EXISTS users (
            id TEXT PRIMARY KEY,
            username TEXT NOT NULL,
            username_lower TEXT NOT NULL UNIQUE,
            salt TEXT NOT NULL,
            hash TEXT NOT NULL,
            created_at BIGINT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS characters (
            user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
            data JSONB NOT NULL,
            updated_at BIGINT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS character_save_history (
            id BIGSERIAL PRIMARY KEY,
            user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            data JSONB NOT NULL,
            updated_at BIGINT NOT NULL,
            archived_at BIGINT NOT NULL
          );
          CREATE INDEX IF NOT EXISTS character_save_history_user_idx
            ON character_save_history (user_id, id DESC);
          CREATE INDEX IF NOT EXISTS characters_updated_idx
            ON characters (updated_at DESC); -- v3703 leaderboard ordering
          CREATE TABLE IF NOT EXISTS trade_logs (
            id BIGSERIAL PRIMARY KEY,
            from_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            to_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
            payload JSONB NOT NULL,
            created_at BIGINT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS auction_listings (
            id TEXT PRIMARY KEY,
            seller_id TEXT NOT NULL,
            seller_name TEXT NOT NULL,
            item JSONB NOT NULL,
            price BIGINT NOT NULL,
            status TEXT NOT NULL DEFAULT 'active',
            buyer_id TEXT,
            buyer_name TEXT,
            created_at BIGINT NOT NULL,
            sold_at BIGINT
          );
          CREATE TABLE IF NOT EXISTS guilds (
            name TEXT PRIMARY KEY,
            leader TEXT NOT NULL,
            members JSONB NOT NULL DEFAULT '[]',
            notice TEXT NOT NULL DEFAULT '',
            updated_at BIGINT NOT NULL
          );
          ALTER TABLE guilds ADD COLUMN IF NOT EXISTS extra JSONB NOT NULL DEFAULT '{}'; -- v3199 guild roles/contrib/warehouse/applications
          ALTER TABLE users ADD COLUMN IF NOT EXISTS banned_until BIGINT NOT NULL DEFAULT 0; -- v3486 GM ban
          ALTER TABLE users ADD COLUMN IF NOT EXISTS ban_reason TEXT NOT NULL DEFAULT ''; -- v3486 GM ban
          ALTER TABLE users ADD COLUMN IF NOT EXISTS muted_until BIGINT NOT NULL DEFAULT 0; -- v3490 GM mute
          CREATE TABLE IF NOT EXISTS admin_audit (id BIGSERIAL PRIMARY KEY, action TEXT NOT NULL, target TEXT NOT NULL DEFAULT '', detail JSONB NOT NULL DEFAULT '{}', created_at BIGINT NOT NULL); -- v3486 GM audit
          CREATE TABLE IF NOT EXISTS gift_codes (code TEXT PRIMARY KEY, reward JSONB NOT NULL, max_uses INT NOT NULL DEFAULT 0, used_count INT NOT NULL DEFAULT 0, expires_at BIGINT NOT NULL DEFAULT 0, disabled BOOLEAN NOT NULL DEFAULT FALSE, created_at BIGINT NOT NULL); -- v3497 gift codes
          CREATE TABLE IF NOT EXISTS server_settings (key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at BIGINT NOT NULL); -- v3506 GM rates
          CREATE TABLE IF NOT EXISTS login_logs (id BIGSERIAL PRIMARY KEY, username TEXT NOT NULL DEFAULT '', success BOOLEAN NOT NULL DEFAULT FALSE, reason TEXT NOT NULL DEFAULT '', ip TEXT NOT NULL DEFAULT '', created_at BIGINT NOT NULL); -- v3525 login logs
          ALTER TABLE login_logs ADD COLUMN IF NOT EXISTS device TEXT NOT NULL DEFAULT ''; -- v3567 device id for GM device ban
          CREATE TABLE IF NOT EXISTS player_reports (id BIGSERIAL PRIMARY KEY, reporter_user_id TEXT NOT NULL, reporter_name TEXT NOT NULL DEFAULT '', target_name TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT 'other', detail TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', gm_note TEXT NOT NULL DEFAULT '', created_at BIGINT NOT NULL, resolved_at BIGINT NOT NULL DEFAULT 0); -- v3514 player reports
          CREATE TABLE IF NOT EXISTS gift_code_redemptions (code TEXT NOT NULL, user_id TEXT NOT NULL, char_name TEXT NOT NULL DEFAULT '', at BIGINT NOT NULL, PRIMARY KEY (code, user_id)); -- v3497
          CREATE TABLE IF NOT EXISTS seller_payouts (
            seller_id TEXT PRIMARY KEY,
            gold BIGINT NOT NULL DEFAULT 0,
            updated_at BIGINT NOT NULL
          );
          CREATE TABLE IF NOT EXISTS wb_pending_rewards (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, character_id TEXT NOT NULL DEFAULT '', name_lower TEXT NOT NULL DEFAULT '', payload JSONB NOT NULL, created_at BIGINT NOT NULL); -- v3747 offline world-boss rewards
          CREATE TABLE IF NOT EXISTS token_revocations (user_id TEXT PRIMARY KEY, revoked_before BIGINT NOT NULL); -- v3754 persisted token revocation (survives restart)
        `);
      },
      async findUserByUsername(username) {
        const key = String(username || '').toLowerCase();
        const { rows } = await pool.query(
          'SELECT id, username, salt, hash, created_at, banned_until, ban_reason, muted_until FROM users WHERE username_lower = $1 LIMIT 1',
          [key]
        );
        if (!rows.length) return null;
        const r = rows[0];
        return { id: r.id, username: r.username, salt: r.salt, hash: r.hash, createdAt: Number(r.created_at), bannedUntil: Number(r.banned_until) || 0, banReason: r.ban_reason || '', mutedUntil: Number(r.muted_until) || 0 }; // v3486+v3490
      },
      async updateUserPassword(userId, salt, hash) { // v3207 cloud change-password
        const r = await pool.query('UPDATE users SET salt = $2, hash = $3 WHERE id = $1', [userId, salt, hash]);
        return r.rowCount > 0;
      },
      async adminRenameUser(userId, newUsername) { // v3752 GM rename login account; id/saves untouched
        const cur = await pool.query('SELECT id, username FROM users WHERE id = $1 LIMIT 1', [userId]);
        if (!cur.rows.length) return { ok: false, code: 'NOT_FOUND' };
        const oldUsername = cur.rows[0].username;
        if (oldUsername.toLowerCase() === newUsername.toLowerCase()) return { ok: false, code: 'SAME_NAME', oldUsername };
        try {
          const r = await pool.query('UPDATE users SET username = $2, username_lower = $3 WHERE id = $1', [userId, newUsername, newUsername.toLowerCase()]);
          if (!r.rowCount) return { ok: false, code: 'NOT_FOUND' };
        } catch (e) { if (e && e.code === '23505') return { ok: false, code: 'NAME_TAKEN', oldUsername }; throw e; }
        return { ok: true, oldUsername, newUsername };
      },
      async setTokenRevokedBefore(userId, revokedBefore) { // v3754 monotonic: never move the cutoff backwards
        await pool.query(
          `INSERT INTO token_revocations (user_id, revoked_before) VALUES ($1, $2)
           ON CONFLICT (user_id) DO UPDATE SET revoked_before = GREATEST(token_revocations.revoked_before, EXCLUDED.revoked_before)`,
          [String(userId), Math.floor(Number(revokedBefore) || 0)]);
      },
      async listTokenRevocations(cutoff) { // v3754 load at startup; prune rows older than token TTL
        if (cutoff) await pool.query('DELETE FROM token_revocations WHERE revoked_before < $1', [Math.floor(cutoff)]);
        const { rows } = await pool.query('SELECT user_id, revoked_before FROM token_revocations');
        return rows.map(r => ({ userId: r.user_id, revokedBefore: Number(r.revoked_before) || 0 }));
      },
      async createUser(user) {
        await pool.query(
          'INSERT INTO users (id, username, username_lower, salt, hash, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
          [user.id, user.username, user.username.toLowerCase(), user.salt, user.hash, user.createdAt]
        );
        return user;
      },
      async getCharacter(userId) {
        const { rows } = await pool.query(
          'SELECT data, updated_at FROM characters WHERE user_id = $1 LIMIT 1',
          [userId]
        );
        if (!rows.length) return null;
        return { data: rows[0].data, updatedAt: Number(rows[0].updated_at) };
      },
      async saveCharacter(userId, data, expectedUpdatedAt) {
        return this.runInTransaction(async (client) => {
          // Lock the account even for the first save, when no character row exists.
          await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
          const { rows } = await client.query(
            'SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [userId]);
          const previous = rows.length ? { data: rows[0].data, updatedAt: Number(rows[0].updated_at) } : null;
          const wbRows = (await client.query(
            'SELECT id, character_id, name_lower, payload FROM wb_pending_rewards WHERE user_id = $1', [userId]))
            .rows.map(r => ({ id: r.id, characterId: r.character_id, nameLower: r.name_lower, gold: r.payload && r.payload.gold }));
          assertSafeWrite(previous, data, expectedUpdatedAt, wbGoldAllowance(wbRows, previous && previous.data, data)); // v3748
          const updatedAt = Math.max(Date.now(), (previous?.updatedAt || 0) + 1);
          if (previous) {
            await client.query(
              'INSERT INTO character_save_history (user_id, data, updated_at, archived_at) VALUES ($1, $2::jsonb, $3, $4)',
              [userId, JSON.stringify(previous.data), previous.updatedAt, updatedAt]);
            // Bound retained snapshots per account; no current character data is deleted.
            await client.query(
              'DELETE FROM character_save_history WHERE user_id = $1 AND id NOT IN (SELECT id FROM character_save_history WHERE user_id = $1 ORDER BY id DESC LIMIT 100)',
              [userId]);
          }
          await client.query(
            `INSERT INTO characters (user_id, data, updated_at)
             VALUES ($1, $2::jsonb, $3)
             ON CONFLICT (user_id)
             DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
            [userId, JSON.stringify(data), updatedAt]);
          return updatedAt;
        });
      },
      async logTrade(fromUserId, toUserId, payload) {
        await pool.query(
          'INSERT INTO trade_logs (from_user_id, to_user_id, payload, created_at) VALUES ($1, $2, $3::jsonb, $4)',
          [fromUserId || null, toUserId || null, JSON.stringify(payload || {}), Date.now()]
        );
      },
      async runInTransaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn(client);
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => {});
          throw err;
        } finally {
          client.release();
        }
      },
      async listAuctions(limit = 60) {
        const { rows } = await pool.query(
          "SELECT id, seller_id, seller_name, item, price, status, created_at FROM auction_listings WHERE status = 'active' ORDER BY created_at DESC LIMIT $1",
          [limit]
        );
        return rows.map(r => ({
          id: r.id, sellerId: r.seller_id, sellerName: r.seller_name,
          item: r.item, price: Number(r.price), status: r.status, createdAt: Number(r.created_at),
        }));
      },
      async createAuction(listing) {
        await pool.query(
          'INSERT INTO auction_listings (id, seller_id, seller_name, item, price, status, created_at) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)',
          [listing.id, listing.sellerId, listing.sellerName, JSON.stringify(listing.item), listing.price, 'active', listing.createdAt]
        );
        return listing;
      },
      async cancelAuction(id, sellerId) {
        const { rows } = await pool.query(
          "UPDATE auction_listings SET status = 'cancelled' WHERE id = $1 AND seller_id = $2 AND status = 'active' RETURNING id, item, price",
          [id, sellerId]
        );
        return rows[0] || null;
      },
      async buyAuction(id, buyerId, buyerName) {
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query(
            "SELECT id, seller_id, seller_name, item, price, status FROM auction_listings WHERE id = $1 FOR UPDATE",
            [id]
          );
          if (!rows.length) throw new Error('商品不存在');
          const row = rows[0];
          if (row.status !== 'active') throw new Error('商品已被買走或已下架');
          if (row.seller_id === buyerId) throw new Error('無法購買自己上架的商品');
          const now = Date.now();
          await client.query(
            "UPDATE auction_listings SET status = 'sold', buyer_id = $2, buyer_name = $3, sold_at = $4 WHERE id = $1",
            [id, buyerId, buyerName, now]
          );
          await client.query(
            `INSERT INTO seller_payouts (seller_id, gold, updated_at)
             VALUES ($1, $2, $3)
             ON CONFLICT (seller_id)
             DO UPDATE SET gold = seller_payouts.gold + EXCLUDED.gold, updated_at = EXCLUDED.updated_at`,
            [row.seller_id, Number(row.price), now]
          );
          await client.query(
            'INSERT INTO trade_logs (from_user_id, to_user_id, payload, created_at) VALUES ($1, $2, $3::jsonb, $4)',
            [row.seller_id, buyerId, JSON.stringify({ auctionId: id, price: Number(row.price), item: row.item }), now]
          );
          return { id: row.id, sellerId: row.seller_id, sellerName: row.seller_name, item: row.item, price: Number(row.price) };
        });
      },
      async getPendingPayout(sellerId) {
        const { rows } = await pool.query('SELECT gold FROM seller_payouts WHERE seller_id = $1', [sellerId]);
        return Number(rows[0]?.gold || 0);
      },
      async queueWbReward(rec) { // v3747 idempotent by boss+character id
        await pool.query(
          `INSERT INTO wb_pending_rewards (id, user_id, character_id, name_lower, payload, created_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6) ON CONFLICT (id) DO NOTHING`,
          [rec.id, rec.userId, rec.characterId || '', rec.nameLower || '', JSON.stringify(rec.payload), rec.createdAt || Date.now()]);
      },
      async listWbRewards(userId, characterId, nameLower) { // v3748 peek only: row survives until client ack after save
        const { rows } = await pool.query(
          `SELECT id, payload FROM wb_pending_rewards WHERE user_id = $1
             AND ((character_id <> '' AND character_id = $2) OR (character_id = '' AND name_lower = $3))
           ORDER BY created_at LIMIT 20`,
          [userId, characterId || '', nameLower || '']);
        return rows.map(r => ({ ...r.payload, rewardId: r.id }));
      },
      async ackWbReward(userId, rewardId) { // v3748 delete only own row, only after client saved the credit
        await pool.query('DELETE FROM wb_pending_rewards WHERE id = $1 AND user_id = $2', [rewardId, userId]);
      },
      async claimPayout(sellerId) {
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT gold FROM seller_payouts WHERE seller_id = $1 FOR UPDATE', [sellerId]);
          const amt = Number(rows[0]?.gold || 0);
          if (amt <= 0) return 0;
          await client.query('UPDATE seller_payouts SET gold = 0, updated_at = $2 WHERE seller_id = $1', [sellerId, Date.now()]);
          return amt;
        });
      },
      async economyTrade({ aId, aName, bId, bName, offerA, offerB }) {
        return this.runInTransaction(async (client) => {
          const [firstId, secondId] = [aId, bId].sort();
          const { rows } = await client.query(
            'SELECT user_id, data, updated_at FROM characters WHERE user_id IN ($1, $2) ORDER BY user_id FOR UPDATE',
            [firstId, secondId]);
          const rec = new Map(rows.map(r => [r.user_id, r]));
          if (!rec.get(aId) || !rec.get(bId)) throw new Error('請雙方先執行一次雲端存檔再進行交易');
          const dA = rec.get(aId).data, dB = rec.get(bId).data;
          const { movedA, movedB } = applyTrade(dA, aName, offerA, dB, bName, offerB);
          const now = Date.now();
          const revA = Math.max(now, Number(rec.get(aId).updated_at) + 1);
          const revB = Math.max(now, Number(rec.get(bId).updated_at) + 1);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1', [aId, JSON.stringify(dA), revA]);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1', [bId, JSON.stringify(dB), revB]);
          await client.query('INSERT INTO trade_logs (from_user_id, to_user_id, payload, created_at) VALUES ($1, $2, $3::jsonb, $4)',
            [aId, bId, JSON.stringify({ offerA: { gold: offerA.gold, items: movedA }, offerB: { gold: offerB.gold, items: movedB } }), now]);
          return { movedA, movedB, revA, revB };
        });
      },
      async auctionCreateAtomic({ sellerId, sellerName, uid, price, listingId }) {
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [sellerId]);
          if (!rows.length) throw new Error('請先執行一次雲端存檔再上架');
          const data = rows[0].data;
          const item = takeItem(data, sellerName, uid);
          const now = Date.now();
          const revision = Math.max(now, Number(rows[0].updated_at) + 1);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1', [sellerId, JSON.stringify(data), revision]);
          await client.query('INSERT INTO auction_listings (id, seller_id, seller_name, item, price, status, created_at) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)',
            [listingId, sellerId, sellerName, JSON.stringify(item), price, 'active', now]);
          return { listing: { id: listingId, sellerId, sellerName, item, price, status: 'active', createdAt: now }, revision };
        });
      },
      async auctionCancelAtomic({ id, sellerId, sellerName }) {
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT id, seller_id, item, price, status FROM auction_listings WHERE id = $1 FOR UPDATE', [id]);
          const row = rows[0];
          if (!row || row.status !== 'active' || row.seller_id !== sellerId) throw new Error('無法下架（可能已售出或非本人商品）');
          const { rows: crows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [sellerId]);
          if (!crows.length) throw new Error('找不到雲端角色');
          const data = crows[0].data;
          giveItem(data, sellerName, row.item);
          const revision = Math.max(Date.now(), Number(crows[0].updated_at) + 1);
          await client.query("UPDATE auction_listings SET status = 'cancelled' WHERE id = $1", [id]);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1', [sellerId, JSON.stringify(data), revision]);
          return { id, item: row.item, revision };
        });
      },
      async auctionBuyAtomic({ id, buyerId, buyerName }) {
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT id, seller_id, seller_name, item, price, status FROM auction_listings WHERE id = $1 FOR UPDATE', [id]);
          const row = rows[0];
          if (!row) throw new Error('商品不存在');
          if (row.status !== 'active') throw new Error('商品已被買走或已下架');
          if (row.seller_id === buyerId) throw new Error('無法購買自己上架的商品');
          const price = Number(row.price);
          const { rows: crows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [buyerId]);
          if (!crows.length) throw new Error('請先執行一次雲端存檔再購買');
          const data = crows[0].data;
          addGold(data, buyerName, -price);
          giveItem(data, buyerName, row.item);
          const now = Date.now();
          const revision = Math.max(now, Number(crows[0].updated_at) + 1);
          await client.query("UPDATE auction_listings SET status = 'sold', buyer_id = $2, buyer_name = $3, sold_at = $4 WHERE id = $1", [id, buyerId, buyerName, now]);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1', [buyerId, JSON.stringify(data), revision]);
          await client.query(`INSERT INTO seller_payouts (seller_id, gold, updated_at) VALUES ($1, $2, $3)
            ON CONFLICT (seller_id) DO UPDATE SET gold = seller_payouts.gold + EXCLUDED.gold, updated_at = EXCLUDED.updated_at`,
            [row.seller_id, price, now]);
          await client.query('INSERT INTO trade_logs (from_user_id, to_user_id, payload, created_at) VALUES ($1, $2, $3::jsonb, $4)',
            [row.seller_id, buyerId, JSON.stringify({ auctionId: id, price, item: row.item }), now]);
          return { id: row.id, sellerName: row.seller_name, item: row.item, price, revision };
        });
      },
      async claimPayoutAtomic({ sellerId, sellerName }) {
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT gold FROM seller_payouts WHERE seller_id = $1 FOR UPDATE', [sellerId]);
          const amt = Number(rows[0]?.gold || 0);
          if (amt <= 0) return { gold: 0, revision: null };
          const { rows: crows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [sellerId]);
          if (!crows.length) throw new Error('找不到雲端角色');
          const data = crows[0].data;
          addGold(data, sellerName, amt);
          const revision = Math.max(Date.now(), Number(crows[0].updated_at) + 1);
          await client.query('UPDATE seller_payouts SET gold = 0, updated_at = $2 WHERE seller_id = $1', [sellerId, Date.now()]);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1', [sellerId, JSON.stringify(data), revision]);
          return { gold: amt, revision };
        });
      },
      async economySpendAtomic({ userId, name, action, ops, requestId }) { // v3546 v3554
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [userId]);
          if (!rows.length) throw new Error('請先執行一次雲端存檔再進行此操作');
          const data = rows[0].data;
          const result = applyEconomySpend(data, name, action, ops, requestId); // v3554
          const revision = Math.max(Date.now(), Number(rows[0].updated_at) + 1);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1', [userId, JSON.stringify(data), revision]);
          return { ...result, revision };
        });
      },
      async loadGuilds() {
        const { rows } = await pool.query('SELECT name, leader, members, notice, extra FROM guilds'); // v3199
        return rows.map(r => ({ name: r.name, leader: r.leader, members: Array.isArray(r.members) ? r.members : [], notice: r.notice || '', extra: (r.extra && typeof r.extra === 'object') ? r.extra : {} })); // v3199
      },
      async saveGuild(g) {
        await pool.query(`INSERT INTO guilds (name, leader, members, notice, extra, updated_at) VALUES ($1,$2,$3::jsonb,$4,$5::jsonb,$6)
          ON CONFLICT (name) DO UPDATE SET leader=EXCLUDED.leader, members=EXCLUDED.members, notice=EXCLUDED.notice, extra=EXCLUDED.extra, updated_at=EXCLUDED.updated_at`,
          [g.name, g.leader, JSON.stringify([...g.members]), g.notice || '', JSON.stringify(g.extra || {}), Date.now()]); // v3199
      },
      async deleteGuild(name) { await pool.query('DELETE FROM guilds WHERE name=$1', [name]); },
      async getLeaderboardCharacters(limit = 100) {
        // v3703: summary projection only — never ship full rosters to the board.
        const { rows } = await pool.query(
          `SELECT user_id, updated_at, jsonb_build_object(
             'name', COALESCE(c->>'name', ''),
             'classId', COALESCE(c->>'classId', ''),
             'lv', COALESCE((c->>'lv')::numeric, 1),
             'gearScore', COALESCE((c->>'gearScore')::numeric, 0),
             'gold', COALESCE((c->>'gold')::numeric, 0),
             'killsTotal', COALESCE((SELECT SUM(value::numeric) FROM jsonb_each_text(
                CASE WHEN jsonb_typeof(c->'kills') = 'object' THEN c->'kills' ELSE '{}'::jsonb END)
                WHERE value ~ '^-?[0-9]+(\\.[0-9]+)?$'), 0)
           ) AS data
           FROM (SELECT user_id, data, updated_at FROM characters
                 ORDER BY updated_at DESC LIMIT $1) top,
           LATERAL (SELECT CASE
             WHEN jsonb_typeof(top.data->'characters') = 'array'
               THEN top.data->'characters'->GREATEST(0, LEAST(
                 COALESCE(NULLIF(top.data->>'activeCharSlot', '')::int, 0),
                 GREATEST(jsonb_array_length(top.data->'characters') - 1, 0)))
             ELSE top.data END AS c) picked
           ORDER BY updated_at DESC`, [limit]);
        return rows.map(r => ({ userId: r.user_id, data: r.data, updatedAt: Number(r.updated_at) }));
      },
      async isCharacterNameTaken(nameKey, excludeUserId) {
        const { rows } = await pool.query(
          `SELECT user_id FROM characters
           WHERE user_id <> $2 AND EXISTS (
             SELECT 1 FROM jsonb_array_elements(
               CASE WHEN jsonb_typeof(data->'characters') = 'array' THEN data->'characters'
                    ELSE jsonb_build_array(data) END) AS c
             WHERE lower(btrim(c->>'name')) = $1)
           LIMIT 1`, [nameKey, excludeUserId || '']);
        return rows.length > 0;
      },
      async adminSearchUsers(q, limit = 30) { // v3486 GM
        const like = '%' + String(q || '').toLowerCase() + '%';
        const { rows } = await pool.query(
          `SELECT u.id, u.username, u.created_at, u.banned_until, u.ban_reason, u.muted_until, c.data, c.updated_at
             FROM users u LEFT JOIN characters c ON c.user_id = u.id
            WHERE $1 = '%%' OR lower(u.username) LIKE $1 OR lower(COALESCE(c.data::text,'')) LIKE $1
            ORDER BY u.created_at DESC LIMIT $2`, [like, limit]);
        return rows.map(r => ({ id: r.id, username: r.username, createdAt: Number(r.created_at),
          bannedUntil: Number(r.banned_until) || 0, banReason: r.ban_reason || '', mutedUntil: Number(r.muted_until) || 0,
          data: r.data || null, updatedAt: r.updated_at ? Number(r.updated_at) : null }));
      },
      async adminSetBan(userId, until, reason) { // v3486 GM
        const r = await pool.query('UPDATE users SET banned_until = $2, ban_reason = $3 WHERE id = $1', [userId, until, reason || '']);
        return r.rowCount > 0;
      },
      async adminSetMute(userId, until) { // v3490 GM mute
        const r = await pool.query('UPDATE users SET muted_until = $2 WHERE id = $1', [userId, until]);
        return r.rowCount > 0;
      },
      async adminGrantMail(userId, charName, mailInput) { // v3489 GM grant mail (snapshot + revision bump)
        const mail = buildGmMail(mailInput);
        return this.runInTransaction(async (client) => {
          await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
          const { rows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [userId]);
          if (!rows.length) throw new Error('此帳號尚無雲端存檔');
          const data = rows[0].data; const prevAt = Number(rows[0].updated_at);
          const char = pickChar(data, charName);
          if (!char || (charName && char.name !== charName)) throw new Error('找不到角色：' + charName);
          const snapshotJson = preMutationSnapshotJson(data); // v3815 freeze before mutate
          if (!Array.isArray(char.gmMail)) char.gmMail = [];
          char.gmMail = [...char.gmMail.slice(-49), mail]; syncMirror(data, char);
          const updatedAt = Math.max(Date.now(), prevAt + 1);
          await client.query('INSERT INTO character_save_history (user_id, data, updated_at, archived_at) VALUES ($1,$2::jsonb,$3,$4)',
            [userId, snapshotJson, prevAt, updatedAt]);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1',
            [userId, JSON.stringify(data), updatedAt]);
          return { mail, updatedAt };
        });
      },
      async adminDelistAuction(id) { // v3491 GM delist: cancel + return item to seller bag
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT id, seller_id, seller_name, item, price, status FROM auction_listings WHERE id = $1 FOR UPDATE', [id]);
          if (!rows.length) throw new Error('商品不存在');
          const row = rows[0];
          if (row.status !== 'active') throw new Error('商品已不在上架中');
          await client.query("UPDATE auction_listings SET status = 'cancelled' WHERE id = $1", [id]);
          let returned = false;
          const { rows: crows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [row.seller_id]);
          if (crows.length) {
            const data = crows[0].data; const char = pickChar(data, row.seller_name);
            if (char) { if (!Array.isArray(char.inventory)) char.inventory = [];
              char.inventory.push(row.item); syncMirror(data, char); returned = true;
              const updatedAt = Math.max(Date.now(), Number(crows[0].updated_at) + 1);
              await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1',
                [row.seller_id, JSON.stringify(data), updatedAt]); }
          }
          return { id: row.id, sellerId: row.seller_id, sellerName: row.seller_name, item: row.item, price: Number(row.price), returned };
        });
      },
      async adminAudit(action, target, detail) { // v3486 GM
        await pool.query('INSERT INTO admin_audit (action, target, detail, created_at) VALUES ($1,$2,$3::jsonb,$4)',
          [action, String(target || ''), JSON.stringify(detail || {}), Date.now()]);
      },
      async adminListAudit(limit = 50, action = '') { // v3486 GM, v3492 action filter
        const { rows } = action
          ? await pool.query('SELECT action, target, detail, created_at FROM admin_audit WHERE action = $2 ORDER BY id DESC LIMIT $1', [limit, action])
          : await pool.query('SELECT action, target, detail, created_at FROM admin_audit ORDER BY id DESC LIMIT $1', [limit]);
        return rows.map(r => ({ action: r.action, target: r.target, detail: r.detail, createdAt: Number(r.created_at) }));
      },
      async adminDeleteCharacter(userId, charName) { // v3495 GM delete (snapshot first, recoverable from history)
        return this.runInTransaction(async (client) => {
          await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
          const { rows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [userId]);
          if (!rows.length) throw new Error('此帳號尚無雲端存檔');
          const data = rows[0].data; const prevAt = Number(rows[0].updated_at);
          if (!Array.isArray(data.characters)) throw new Error('舊格式存檔不支援刪除角色');
          const idx = data.characters.findIndex(c => c && c.name === charName);
          if (idx < 0) throw new Error('找不到角色：' + charName);
          const snapshotJson = preMutationSnapshotJson(data); // v3815 freeze before mutate
          const removed = data.characters.splice(idx, 1)[0];
          if (data.save && data.save.name === charName) data.save = data.characters[0] || null;
          if (Number(data.activeCharSlot) >= data.characters.length) data.activeCharSlot = Math.max(0, data.characters.length - 1);
          const updatedAt = Math.max(Date.now(), prevAt + 1);
          await client.query('INSERT INTO character_save_history (user_id, data, updated_at, archived_at) VALUES ($1,$2::jsonb,$3,$4)',
            [userId, snapshotJson, prevAt, updatedAt]);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1',
            [userId, JSON.stringify(data), updatedAt]);
          return { removed: { name: removed.name, lv: removed.lv }, remaining: data.characters.length, updatedAt };
        });
      },
    async adminAdjustCharacter(userId, charName, patch) { // v3486 GM: snapshot + clamped patch + mirror sync
        return this.runInTransaction(async (client) => {
          await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
          const { rows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [userId]);
          if (!rows.length) throw new Error('此帳號尚無雲端存檔');
          const data = rows[0].data; const prevAt = Number(rows[0].updated_at);
          const char = pickChar(data, charName);
          if (!char || (charName && char.name !== charName)) throw new Error('找不到角色：' + charName);
          const before = { lv: char.lv, exp: char.exp, gold: char.gold, diamonds: char.diamonds, faith: char.faith };
          const snapshotJson = preMutationSnapshotJson(data); // v3815 freeze before mutate
          applyAdminPatch(char, patch); syncMirror(data, char);
          const updatedAt = Math.max(Date.now(), prevAt + 1);
          await client.query('INSERT INTO character_save_history (user_id, data, updated_at, archived_at) VALUES ($1,$2::jsonb,$3,$4)',
            [userId, snapshotJson, prevAt, updatedAt]);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1',
            [userId, JSON.stringify(data), updatedAt]);
          return { before, after: { lv: char.lv, exp: char.exp, gold: char.gold, diamonds: char.diamonds, faith: char.faith }, updatedAt };
        });
      },
      async adminCreateGiftCode(input) { // v3497 gift codes (super only at route)
        const code = normalizeGiftCode(input && input.code);
        const reward = buildGiftReward(input && input.reward);
        const maxUses = Math.min(100000, Math.max(0, Math.floor(Number(input && input.maxUses) || 0)));
        const expiresAt = Math.max(0, Math.floor(Number(input && input.expiresAt) || 0));
        try {
          await pool.query('INSERT INTO gift_codes (code, reward, max_uses, used_count, expires_at, disabled, created_at) VALUES ($1,$2::jsonb,$3,0,$4,FALSE,$5)',
            [code, JSON.stringify(reward), maxUses, expiresAt, Date.now()]);
        } catch (e) { if (e && e.code === '23505') throw new Error('禮包碼已存在'); throw e; }
        return { code, reward, maxUses, usedCount: 0, expiresAt, disabled: false };
      },
      async adminListGiftCodes() { // v3497
        const { rows } = await pool.query('SELECT code, reward, max_uses, used_count, expires_at, disabled, created_at FROM gift_codes ORDER BY created_at DESC LIMIT 200');
        return rows.map(r => ({ code: r.code, reward: r.reward, maxUses: r.max_uses, usedCount: r.used_count,
          expiresAt: Number(r.expires_at) || 0, disabled: !!r.disabled, createdAt: Number(r.created_at) }));
      },
      async adminDisableGiftCode(codeInput) { // v3497
        const code = normalizeGiftCode(codeInput);
        const r = await pool.query('UPDATE gift_codes SET disabled = TRUE WHERE code = $1', [code]);
        if (!r.rowCount) throw new Error('禮包碼不存在');
        return { code, disabled: true };
      },
      async redeemGiftCode(userId, charName, codeInput) { // v3497 atomic: one per account, mail reward
        const code = normalizeGiftCode(codeInput);
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT code, reward, max_uses, used_count, expires_at, disabled FROM gift_codes WHERE code = $1 FOR UPDATE', [code]);
          if (!rows.length) throw new Error('禮包碼不存在');
          const g = rows[0];
          if (g.disabled) throw new Error('此禮包碼已停用');
          if (Number(g.expires_at) > 0 && Number(g.expires_at) < Date.now()) throw new Error('此禮包碼已過期');
          if (g.max_uses > 0 && g.used_count >= g.max_uses) throw new Error('此禮包碼已兌換完畢');
          const dup = await client.query('SELECT code FROM gift_code_redemptions WHERE code = $1 AND user_id = $2', [code, userId]);
          if (dup.rows.length) throw new Error('此帳號已兌換過此禮包碼');
          const mail = buildGmMail({ ...(g.reward || {}), title: (g.reward && g.reward.title) || '禮包碼獎勵' });
          const { rows: crows } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [userId]);
          if (!crows.length) throw new Error('此帳號尚無雲端存檔');
          const data = crows[0].data; const prevAt = Number(crows[0].updated_at);
          const char = pickChar(data, charName);
          if (!char || (charName && char.name !== charName)) throw new Error('找不到角色：' + charName);
          const snapshotJson = preMutationSnapshotJson(data); // v3815 freeze before mutate
          if (!Array.isArray(char.gmMail)) char.gmMail = [];
          char.gmMail = [...char.gmMail.slice(-49), mail]; syncMirror(data, char);
          const updatedAt = Math.max(Date.now(), prevAt + 1);
          await client.query('INSERT INTO character_save_history (user_id, data, updated_at, archived_at) VALUES ($1,$2::jsonb,$3,$4)',
            [userId, snapshotJson, prevAt, updatedAt]);
          await client.query('UPDATE characters SET data = $2::jsonb, updated_at = $3 WHERE user_id = $1',
            [userId, JSON.stringify(data), updatedAt]);
          await client.query('INSERT INTO gift_code_redemptions (code, user_id, char_name, at) VALUES ($1,$2,$3,$4)', [code, userId, char.name, Date.now()]);
          await client.query('UPDATE gift_codes SET used_count = used_count + 1 WHERE code = $1', [code]);
          return { code, mail, updatedAt };
        });
      },
      async adminListSnapshots(userId) { // v3503 save history snapshots
        const { rows } = await pool.query(
          'SELECT id, data, updated_at, archived_at FROM character_save_history WHERE user_id = $1 ORDER BY id DESC LIMIT 50', [userId]);
        return rows.map(r => ({ id: String(r.id), updatedAt: Number(r.updated_at), archivedAt: Number(r.archived_at),
          characters: (Array.isArray(r.data && r.data.characters) ? r.data.characters : [r.data]).filter(Boolean)
            .map(c => ({ name: c.name, lv: c.lv, gold: c.gold })) }));
      },
      async adminRestoreSnapshot(userId, snapshotId) { // v3503 restore (current archived first, recoverable)
        return this.runInTransaction(async (client) => {
          await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [userId]);
          const { rows } = await client.query(
            'SELECT data, updated_at FROM character_save_history WHERE user_id = $1 AND id = $2', [userId, snapshotId]);
          if (!rows.length) throw new Error('找不到此存檔快照');
          const { rows: cur } = await client.query('SELECT data, updated_at FROM characters WHERE user_id = $1 FOR UPDATE', [userId]);
          const updatedAt = Math.max(Date.now(), (cur.length ? Number(cur[0].updated_at) : 0) + 1);
          if (cur.length) await client.query(
            'INSERT INTO character_save_history (user_id, data, updated_at, archived_at) VALUES ($1,$2::jsonb,$3,$4)',
            [userId, preMutationSnapshotJson(cur[0].data), Number(cur[0].updated_at), updatedAt]); // v3815
          await client.query(
            `INSERT INTO characters (user_id, data, updated_at) VALUES ($1,$2::jsonb,$3)
             ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at`,
            [userId, JSON.stringify(rows[0].data), updatedAt]);
          return { snapshotId: String(snapshotId), snapshotUpdatedAt: Number(rows[0].updated_at), updatedAt };
        });
      },
      async createReport(input) { // v3514 player report ticket (rate limited)
        const now = Date.now();
        const { rows: recent } = await pool.query('SELECT COUNT(*)::int AS cnt FROM player_reports WHERE reporter_user_id = $1 AND created_at > $2', [input.userId, now - 3600000]);
        if ((recent[0]?.cnt || 0) >= 5) throw new Error('檢舉太頻繁，請一小時後再送出');
        const { rows: dup } = await pool.query("SELECT id FROM player_reports WHERE reporter_user_id = $1 AND target_name = $2 AND category = $3 AND status = 'open' LIMIT 1", [input.userId, input.targetName, input.category]);
        if (dup.length) throw new Error('你已有一筆相同對象的待處理檢舉');
        const { rows } = await pool.query(`INSERT INTO player_reports (reporter_user_id, reporter_name, target_name, category, detail, created_at)
          VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, created_at`, [input.userId, input.reporterName, input.targetName, input.category, input.detail, now]);
        return { id: String(rows[0].id), createdAt: Number(rows[0].created_at), status: 'open' };
      },
      async adminListReports(status = '') { // v3514
        const { rows } = status
          ? await pool.query('SELECT * FROM player_reports WHERE status = $1 ORDER BY id DESC LIMIT 100', [status])
          : await pool.query('SELECT * FROM player_reports ORDER BY id DESC LIMIT 100');
        return rows.map(r => ({ id: String(r.id), reporterUserId: r.reporter_user_id, reporterName: r.reporter_name,
          targetName: r.target_name, category: r.category, detail: r.detail, status: r.status, gmNote: r.gm_note,
          createdAt: Number(r.created_at), resolvedAt: Number(r.resolved_at || 0) }));
      },
      async recordLoginLog(input) { // v3525 login audit (never throws to caller path)
        try { await pool.query('INSERT INTO login_logs (username, success, reason, ip, device, created_at) VALUES ($1,$2,$3,$4,$5,$6)',
          [String(input.username||'').slice(0,64), !!input.success, String(input.reason||'').slice(0,32), String(input.ip||'').slice(0,64), String(input.device||'').slice(0,64), Date.now()]); // v3567
          await pool.query('DELETE FROM login_logs WHERE id NOT IN (SELECT id FROM login_logs ORDER BY id DESC LIMIT 5000)');
        } catch {}
      },
      async adminListLoginLogs(limit = 100, username = '') { // v3525 GM login audit (read-only)
        const n = Math.min(200, Math.max(1, Math.floor(Number(limit) || 100)));
        const q = String(username||'').trim().toLowerCase();
        const { rows } = q
          ? await pool.query('SELECT * FROM login_logs WHERE lower(username) LIKE $1 ORDER BY id DESC LIMIT $2', ['%'+q+'%', n])
          : await pool.query('SELECT * FROM login_logs ORDER BY id DESC LIMIT $1', [n]);
        return rows.map(r => ({ id: String(r.id), username: r.username, success: !!r.success, reason: r.reason, ip: r.ip, device: r.device || '', createdAt: Number(r.created_at) })); // v3567
      },
      async adminListTradeLogs(limit = 100) { // v3520 GM trade ledger (read-only)
        const n = Math.min(200, Math.max(1, Math.floor(Number(limit) || 100)));
        const { rows } = await pool.query(`SELECT t.id, t.from_user_id, t.to_user_id, t.payload, t.created_at,
          fu.username AS from_name, tu.username AS to_name FROM trade_logs t
          LEFT JOIN users fu ON fu.id = t.from_user_id LEFT JOIN users tu ON tu.id = t.to_user_id
          ORDER BY t.id DESC LIMIT $1`, [n]);
        return rows.map(r => ({ id: String(r.id), fromUserId: r.from_user_id, toUserId: r.to_user_id,
          fromName: r.from_name || '', toName: r.to_name || '', payload: r.payload || {}, createdAt: Number(r.created_at) }));
      },
      async adminResolveReport(id, status, note) { // v3514
        const { rows } = await pool.query('UPDATE player_reports SET status = $1, gm_note = $2, resolved_at = $3 WHERE id = $4 RETURNING id, status',
          [status, note, status === 'open' ? 0 : Date.now(), Number(id) || 0]);
        if (!rows.length) throw new Error('找不到此檢舉工單');
        return { id: String(rows[0].id), status: rows[0].status };
      },
      async getServerRates() { // v3506 GM global rates (persisted)
        const { rows } = await pool.query("SELECT value FROM server_settings WHERE key = 'rates' LIMIT 1");
        return normalizeServerRates(rows.length ? rows[0].value : {});
      },
      async setServerRates(input) { // v3506
        const rates = { ...normalizeServerRates(input), updatedAt: Date.now() };
        await pool.query(`INSERT INTO server_settings (key, value, updated_at) VALUES ('rates', $1::jsonb, $2)
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
          [JSON.stringify(rates), rates.updatedAt]);
        return rates;
      },
      async getServerOps() { // v3509
        const { rows } = await pool.query("SELECT value FROM server_settings WHERE key = 'ops' LIMIT 1");
        return normalizeServerOps(rows.length ? rows[0].value : {});
      },
      async setServerOps(input) { // v3509
        const ops = { ...normalizeServerOps(input), updatedAt: Date.now() };
        await pool.query(`INSERT INTO server_settings (key, value, updated_at) VALUES ('ops', $1::jsonb, $2)
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
          [JSON.stringify(ops), ops.updatedAt]);
        return ops;
      },
      async getChangelogAnnouncements() { // v3683
        const { rows } = await pool.query("SELECT value FROM server_settings WHERE key = 'changelog_announcements' LIMIT 1");
        return rows.length && Array.isArray(rows[0].value) ? rows[0].value : [];
      },
      async setChangelogAnnouncements(list) { // v3683
        const v = Array.isArray(list) ? list.slice(0, 50) : [];
        await pool.query(`INSERT INTO server_settings (key, value, updated_at) VALUES ('changelog_announcements', $1::jsonb, $2)
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
          [JSON.stringify(v), Date.now()]);
        return v;
      },
      async getMobDifficulty() { // v3737
        const { rows } = await pool.query("SELECT value FROM server_settings WHERE key = 'mob_difficulty' LIMIT 1");
        return normalizeMobDifficulty(rows.length ? rows[0].value : {});
      },
      async setMobDifficulty(input) { // v3737 strict: illegal preset/id rejected, never clamped
        const cfg = { ...normalizeMobDifficulty(input, true), updatedAt: Date.now() };
        await pool.query(`INSERT INTO server_settings (key, value, updated_at) VALUES ('mob_difficulty', $1::jsonb, $2)
          ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
          [JSON.stringify(cfg), cfg.updatedAt]);
        return cfg;
      },
      async getCounts() {
        const [uRes, cRes, tRes] = await Promise.all([
          pool.query('SELECT COUNT(*)::int AS cnt FROM users'),
          pool.query('SELECT COUNT(*)::int AS cnt FROM characters'),
          pool.query('SELECT COUNT(*)::int AS cnt FROM trade_logs'),
        ]);
        return {
          accounts: uRes.rows[0]?.cnt || 0,
          savedCharacters: cRes.rows[0]?.cnt || 0,
          trades: tRes.rows[0]?.cnt || 0,
        };
      },
      async close() {
        await pool.end();
      },
    };
  }

  // === Local JSON Fallback ===
  const USERS_FILE = path.join(dataDir, 'users.json');
  const CHARS_FILE = path.join(dataDir, 'characters.json');
  const HISTORY_FILE = path.join(dataDir, 'character_save_history.json');
  const TRADES_FILE = path.join(dataDir, 'trade_logs.json');
  const AUCTIONS_FILE = path.join(dataDir, 'auctions.json');
  const PAYOUTS_FILE = path.join(dataDir, 'payouts.json');
  const GUILDS_FILE = path.join(dataDir, 'guilds.json');
  const AUDIT_FILE = path.join(dataDir, 'admin_audit.json'); // v3486 GM
  const GIFT_FILE = path.join(dataDir, 'gift_codes.json'); // v3497 gift codes
  const SETTINGS_FILE = path.join(dataDir, 'server_settings.json'); // v3506 GM rates
  const REPORTS_FILE = path.join(dataDir, 'player_reports.json'); // v3514 player reports
  const LOGIN_LOGS_FILE = path.join(dataDir, 'login_logs.json'); // v3525 login logs
  const WB_REWARDS_FILE = path.join(dataDir, 'wb_pending_rewards.json'); // v3747 offline world-boss rewards
  const TOKEN_REVOCATIONS_FILE = path.join(dataDir, 'token_revocations.json'); // v3754 persisted token revocation

  function ensureDir() {
    if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  }
  function readJson(file, fallback) {
    try {
      if (!fs.existsSync(file)) return fallback;
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      return fallback;
    }
  }
  function writeJsonAtomic(file, obj) {
    ensureDir();
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj), 'utf8');
    fs.renameSync(tmp, file);
  }

  const users = readJson(USERS_FILE, {});
  const characters = readJson(CHARS_FILE, {});
  const history = readJson(HISTORY_FILE, {});
  const tradeLogs = readJson(TRADES_FILE, []);
  const auctions = readJson(AUCTIONS_FILE, []);
  const payouts = readJson(PAYOUTS_FILE, {});
  const auditLog = readJson(AUDIT_FILE, []); // v3486 GM
  const giftStore = readJson(GIFT_FILE, { codes: {}, redemptions: [] }); // v3497
  const settingsStore = readJson(SETTINGS_FILE, {}); // v3506
  const reportStore = readJson(REPORTS_FILE, []); // v3514
  const loginLogStore = readJson(LOGIN_LOGS_FILE, []); // v3525
  const wbRewardStore = readJson(WB_REWARDS_FILE, []); // v3747
  const tokenRevocationStore = readJson(TOKEN_REVOCATIONS_FILE, {}); // v3754 userId -> revokedBefore ms
  if (!giftStore.codes) giftStore.codes = {}; if (!Array.isArray(giftStore.redemptions)) giftStore.redemptions = [];

  return {
    mode: 'json',
    pool: null,
    async init() { ensureDir(); },
    async findUserByUsername(username) {
      return users[String(username || '').toLowerCase()] || null;
    },
    async updateUserPassword(userId, salt, hash) { // v3207
      const u = Object.values(users).find(x => x && x.id === userId);
      if (!u) return false;
      u.salt = salt; u.hash = hash;
      writeJsonAtomic(USERS_FILE, users);
      return true;
    },
    async adminRenameUser(userId, newUsername) { // v3752 GM rename; rekey login name only, id/characters untouched
      const entry = Object.entries(users).find(([, x]) => x && x.id === userId);
      if (!entry) return { ok: false, code: 'NOT_FOUND' };
      const [oldKey, u] = entry; const oldUsername = u.username;
      const newKey = newUsername.toLowerCase();
      if (oldKey === newKey) return { ok: false, code: 'SAME_NAME', oldUsername };
      if (users[newKey]) return { ok: false, code: 'NAME_TAKEN', oldUsername };
      delete users[oldKey]; u.username = newUsername; users[newKey] = u;
      writeJsonAtomic(USERS_FILE, users);
      return { ok: true, oldUsername, newUsername };
    },
    async setTokenRevokedBefore(userId, revokedBefore) { // v3754 monotonic cutoff, atomic write
      const key = String(userId); const ts = Math.floor(Number(revokedBefore) || 0);
      if ((Number(tokenRevocationStore[key]) || 0) >= ts) return;
      tokenRevocationStore[key] = ts;
      writeJsonAtomic(TOKEN_REVOCATIONS_FILE, tokenRevocationStore);
    },
    async listTokenRevocations(cutoff) { // v3754 load at startup; prune rows older than token TTL
      let pruned = false;
      if (cutoff) for (const k of Object.keys(tokenRevocationStore)) {
        if ((Number(tokenRevocationStore[k]) || 0) < cutoff) { delete tokenRevocationStore[k]; pruned = true; }
      }
      if (pruned) writeJsonAtomic(TOKEN_REVOCATIONS_FILE, tokenRevocationStore);
      return Object.entries(tokenRevocationStore).map(([userId, revokedBefore]) => ({ userId, revokedBefore: Number(revokedBefore) || 0 }));
    },
    async createUser(user) {
      const key = user.username.toLowerCase();
      if (users[key]) {
        const err = new Error('DUPLICATE_USER');
        err.code = '23505';
        throw err;
      }
      users[key] = user;
      writeJsonAtomic(USERS_FILE, users);
      return user;
    },
    async getCharacter(userId) {
      return characters[userId] || null;
    },
    async saveCharacter(userId, data, expectedUpdatedAt) {
      const previous = Object.hasOwn(characters, userId) ? characters[userId] : null;
      const wbRows = wbRewardStore.filter(r => r.userId === userId)
        .map(r => ({ id: r.id, characterId: r.characterId, nameLower: r.nameLower, gold: r.payload && r.payload.gold }));
      assertSafeWrite(previous, data, expectedUpdatedAt, wbGoldAllowance(wbRows, previous && previous.data, data)); // v3748
      const updatedAt = Math.max(Date.now(), (previous?.updatedAt || 0) + 1);
      if (previous) {
        const records = [...(history[userId] || []), { ...previous, archivedAt: updatedAt }].slice(-100);
        const nextHistory = { ...history, [userId]: records };
        writeJsonAtomic(HISTORY_FILE, nextHistory);
        history[userId] = records;
      }
      const next = { ...characters, [userId]: { data, updatedAt } };
      writeJsonAtomic(CHARS_FILE, next);
      characters[userId] = next[userId];
      return updatedAt;
    },
    async logTrade(fromUserId, toUserId, payload) {
      tradeLogs.push({ id: tradeLogs.length + 1, fromUserId, toUserId, payload, createdAt: Date.now() });
      if (tradeLogs.length > 2000) tradeLogs.splice(0, tradeLogs.length - 2000);
      writeJsonAtomic(TRADES_FILE, tradeLogs);
    },
    async runInTransaction(fn) {
      return fn(null);
    },
    async listAuctions(limit = 60) {
      return auctions.filter(a => a.status === 'active').sort((a, b) => b.createdAt - a.createdAt).slice(0, limit);
    },
    async createAuction(listing) {
      auctions.push(listing);
      writeJsonAtomic(AUCTIONS_FILE, auctions);
      return listing;
    },
    async cancelAuction(id, sellerId) {
      const a = auctions.find(x => x.id === id && x.sellerId === sellerId && x.status === 'active');
      if (!a) return null;
      a.status = 'cancelled';
      writeJsonAtomic(AUCTIONS_FILE, auctions);
      return { id: a.id, item: a.item, price: a.price };
    },
    async buyAuction(id, buyerId, buyerName) {
      const a = auctions.find(x => x.id === id);
      if (!a) throw new Error('商品不存在');
      if (a.status !== 'active') throw new Error('商品已被買走或已下架');
      if (a.sellerId === buyerId) throw new Error('無法購買自己上架的商品');
      a.status = 'sold'; a.buyerId = buyerId; a.buyerName = buyerName; a.soldAt = Date.now();
      payouts[a.sellerId] = (Number(payouts[a.sellerId]) || 0) + Number(a.price);
      writeJsonAtomic(AUCTIONS_FILE, auctions);
      writeJsonAtomic(PAYOUTS_FILE, payouts);
      await this.logTrade(a.sellerId, buyerId, { auctionId: id, price: a.price, item: a.item });
      return { id: a.id, sellerId: a.sellerId, sellerName: a.sellerName, item: a.item, price: a.price };
    },
    async getPendingPayout(sellerId) {
      return Number(payouts[sellerId] || 0);
    },
    async queueWbReward(rec) { // v3747 idempotent by boss+character id
      if (wbRewardStore.some(r => r.id === rec.id)) return;
      wbRewardStore.push(rec);
      writeJsonAtomic(WB_REWARDS_FILE, wbRewardStore);
    },
    async listWbRewards(userId, characterId, nameLower) { // v3748 peek only: survives until ack
      return wbRewardStore.filter(r => r.userId === userId &&
        ((r.characterId && characterId && r.characterId === characterId) || (!r.characterId && r.nameLower === nameLower)))
        .slice(0, 20).map(r => ({ ...r.payload, rewardId: r.id }));
    },
    async ackWbReward(userId, rewardId) { // v3748 delete only own row after client save
      const i = wbRewardStore.findIndex(r => r.id === rewardId && r.userId === userId);
      if (i < 0) return;
      wbRewardStore.splice(i, 1);
      writeJsonAtomic(WB_REWARDS_FILE, wbRewardStore);
    },
    async claimPayout(sellerId) {
      const amt = Number(payouts[sellerId] || 0);
      if (amt <= 0) return 0;
      payouts[sellerId] = 0;
      writeJsonAtomic(PAYOUTS_FILE, payouts);
      return amt;
    },
    async economyTrade({ aId, aName, bId, bName, offerA, offerB }) {
      const rA = characters[aId], rB = characters[bId];
      if (!rA || !rB) throw new Error('請雙方先執行一次雲端存檔再進行交易');
      const dA = JSON.parse(JSON.stringify(rA.data)), dB = JSON.parse(JSON.stringify(rB.data));
      const { movedA, movedB } = applyTrade(dA, aName, offerA, dB, bName, offerB);
      const now = Date.now();
      rA.data = dA; rA.updatedAt = Math.max(now, (rA.updatedAt || 0) + 1);
      rB.data = dB; rB.updatedAt = Math.max(now, (rB.updatedAt || 0) + 1);
      writeJsonAtomic(CHARS_FILE, characters);
      await this.logTrade(aId, bId, { offerA: { gold: offerA.gold, items: movedA }, offerB: { gold: offerB.gold, items: movedB } });
      return { movedA, movedB, revA: rA.updatedAt, revB: rB.updatedAt };
    },
    async auctionCreateAtomic({ sellerId, sellerName, uid, price, listingId }) {
      const rec = characters[sellerId];
      if (!rec) throw new Error('請先執行一次雲端存檔再上架');
      const data = JSON.parse(JSON.stringify(rec.data));
      const item = takeItem(data, sellerName, uid);
      const now = Date.now();
      rec.data = data; rec.updatedAt = Math.max(now, (rec.updatedAt || 0) + 1);
      const listing = { id: listingId, sellerId, sellerName, item, price, status: 'active', createdAt: now };
      auctions.push(listing);
      writeJsonAtomic(CHARS_FILE, characters); writeJsonAtomic(AUCTIONS_FILE, auctions);
      return { listing, revision: rec.updatedAt };
    },
    async auctionCancelAtomic({ id, sellerId, sellerName }) {
      const a = auctions.find(x => x.id === id);
      if (!a || a.status !== 'active' || a.sellerId !== sellerId) throw new Error('無法下架（可能已售出或非本人商品）');
      const rec = characters[sellerId];
      if (!rec) throw new Error('找不到雲端角色');
      const data = JSON.parse(JSON.stringify(rec.data));
      giveItem(data, sellerName, a.item);
      a.status = 'cancelled';
      rec.data = data; rec.updatedAt = Math.max(Date.now(), (rec.updatedAt || 0) + 1);
      writeJsonAtomic(CHARS_FILE, characters); writeJsonAtomic(AUCTIONS_FILE, auctions);
      return { id, item: a.item, revision: rec.updatedAt };
    },
    async auctionBuyAtomic({ id, buyerId, buyerName }) {
      const a = auctions.find(x => x.id === id);
      if (!a) throw new Error('商品不存在');
      if (a.status !== 'active') throw new Error('商品已被買走或已下架');
      if (a.sellerId === buyerId) throw new Error('無法購買自己上架的商品');
      const rec = characters[buyerId];
      if (!rec) throw new Error('請先執行一次雲端存檔再購買');
      const data = JSON.parse(JSON.stringify(rec.data));
      addGold(data, buyerName, -Number(a.price));
      giveItem(data, buyerName, a.item);
      a.status = 'sold'; a.buyerId = buyerId; a.buyerName = buyerName; a.soldAt = Date.now();
      payouts[a.sellerId] = (Number(payouts[a.sellerId]) || 0) + Number(a.price);
      rec.data = data; rec.updatedAt = Math.max(Date.now(), (rec.updatedAt || 0) + 1);
      writeJsonAtomic(CHARS_FILE, characters); writeJsonAtomic(AUCTIONS_FILE, auctions); writeJsonAtomic(PAYOUTS_FILE, payouts);
      await this.logTrade(a.sellerId, buyerId, { auctionId: id, price: a.price, item: a.item });
      return { id: a.id, sellerName: a.sellerName, item: a.item, price: Number(a.price), revision: rec.updatedAt };
    },
    async claimPayoutAtomic({ sellerId, sellerName }) {
      const amt = Number(payouts[sellerId] || 0);
      if (amt <= 0) return { gold: 0, revision: null };
      const rec = characters[sellerId];
      if (!rec) throw new Error('找不到雲端角色');
      const data = JSON.parse(JSON.stringify(rec.data));
      addGold(data, sellerName, amt);
      payouts[sellerId] = 0;
      rec.data = data; rec.updatedAt = Math.max(Date.now(), (rec.updatedAt || 0) + 1);
      writeJsonAtomic(CHARS_FILE, characters); writeJsonAtomic(PAYOUTS_FILE, payouts);
      return { gold: amt, revision: rec.updatedAt };
    },
    async economySpendAtomic({ userId, name, action, ops, requestId }) { // v3546 v3554
      const rec = characters[userId];
      if (!rec) throw new Error('請先執行一次雲端存檔再進行此操作');
      const data = JSON.parse(JSON.stringify(rec.data));
      const result = applyEconomySpend(data, name, action, ops, requestId); // v3554
      rec.data = data; rec.updatedAt = Math.max(Date.now(), (rec.updatedAt || 0) + 1);
      writeJsonAtomic(CHARS_FILE, characters);
      return { ...result, revision: rec.updatedAt };
    },
    async loadGuilds() { return readJson(GUILDS_FILE, []); },
    async saveGuild(g) { const all = readJson(GUILDS_FILE, []).filter(x => x.name !== g.name); all.push({ name: g.name, leader: g.leader, members: [...g.members], notice: g.notice || '', extra: g.extra || {} }); writeJsonAtomic(GUILDS_FILE, all); },
    async deleteGuild(name) { writeJsonAtomic(GUILDS_FILE, readJson(GUILDS_FILE, []).filter(x => x.name !== name)); },
    async getLeaderboardCharacters(limit = 100) {
      return Object.entries(characters)
        .map(([userId, rec]) => ({ userId, data: leaderboardSummary(rec.data), updatedAt: rec.updatedAt || 0 }))
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .slice(0, limit);
    },
    async isCharacterNameTaken(nameKey, excludeUserId) {
      for (const [uid, rec] of Object.entries(characters)) {
        if (String(uid) === String(excludeUserId)) continue;
        const list = Array.isArray(rec?.data?.characters) ? rec.data.characters : [rec?.data];
        for (const c of list) if (String(c?.name || '').trim().toLowerCase() === nameKey) return true;
      }
      return false;
    },
    async adminSearchUsers(q, limit = 30) { // v3486 GM
      const needle = String(q || '').toLowerCase();
      return Object.values(users)
        .filter(u => u && (!needle || u.username.toLowerCase().includes(needle)
          || JSON.stringify(characters[u.id]?.data || '').toLowerCase().includes(needle)))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)).slice(0, limit)
        .map(u => ({ id: u.id, username: u.username, createdAt: u.createdAt || 0,
          bannedUntil: Number(u.bannedUntil) || 0, banReason: u.banReason || '', mutedUntil: Number(u.mutedUntil) || 0,
          data: characters[u.id]?.data || null, updatedAt: characters[u.id]?.updatedAt || null }));
    },
    async adminSetBan(userId, until, reason) { // v3486 GM
      const u = Object.values(users).find(x => x && x.id === userId);
      if (!u) return false;
      u.bannedUntil = until; u.banReason = reason || '';
      writeJsonAtomic(USERS_FILE, users);
      return true;
    },
    async adminSetMute(userId, until) { // v3490 GM mute
      const u = Object.values(users).find(x => x && x.id === userId);
      if (!u) return false;
      u.mutedUntil = until; writeJsonAtomic(USERS_FILE, users);
      return true;
    },
    async adminGrantMail(userId, charName, mailInput) { // v3489 GM grant mail
      const mail = buildGmMail(mailInput);
      const prev = characters[userId];
      if (!prev) throw new Error('此帳號尚無雲端存檔');
      const data = JSON.parse(JSON.stringify(prev.data));
      const char = pickChar(data, charName);
      if (!char || (charName && char.name !== charName)) throw new Error('找不到角色：' + charName);
      if (!Array.isArray(char.gmMail)) char.gmMail = [];
      char.gmMail = [...char.gmMail.slice(-49), mail]; syncMirror(data, char);
      const updatedAt = Math.max(Date.now(), (prev.updatedAt || 0) + 1);
      const records = [...(history[userId] || []), { ...prev, archivedAt: updatedAt }].slice(-100);
      writeJsonAtomic(HISTORY_FILE, { ...history, [userId]: records }); history[userId] = records;
      const next = { ...characters, [userId]: { data, updatedAt } };
      writeJsonAtomic(CHARS_FILE, next); characters[userId] = next[userId];
      return { mail, updatedAt };
    },
    async adminDelistAuction(id) { // v3491 GM delist
      const a = auctions.find(x => x.id === id);
      if (!a) throw new Error('商品不存在');
      if (a.status !== 'active') throw new Error('商品已不在上架中');
      a.status = 'cancelled'; writeJsonAtomic(AUCTIONS_FILE, auctions);
      let returned = false;
      const prev = characters[a.sellerId];
      if (prev) {
        const data = JSON.parse(JSON.stringify(prev.data));
        const char = pickChar(data, a.sellerName);
        if (char) { if (!Array.isArray(char.inventory)) char.inventory = [];
          char.inventory.push(a.item); syncMirror(data, char); returned = true;
          const updatedAt = Math.max(Date.now(), (prev.updatedAt || 0) + 1);
          const next = { ...characters, [a.sellerId]: { data, updatedAt } };
          writeJsonAtomic(CHARS_FILE, next); characters[a.sellerId] = next[a.sellerId]; }
      }
      return { id: a.id, sellerId: a.sellerId, sellerName: a.sellerName, item: a.item, price: a.price, returned };
    },
    async adminAudit(action, target, detail) { // v3486 GM
      auditLog.push({ action, target: String(target || ''), detail: detail || {}, createdAt: Date.now() });
      if (auditLog.length > 5000) auditLog.splice(0, auditLog.length - 5000);
      writeJsonAtomic(AUDIT_FILE, auditLog);
    },
    async adminListAudit(limit = 50, action = '') { // v3486 GM, v3492 filter
      return auditLog.filter(e => !action || e.action === action).slice(-limit).reverse();
    },
    async adminDeleteCharacter(userId, charName) { // v3495 GM delete (snapshot first)
    const prev = characters[userId];
    if (!prev) throw new Error('此帳號尚無雲端存檔');
    const data = JSON.parse(JSON.stringify(prev.data));
    if (!Array.isArray(data.characters)) throw new Error('舊格式存檔不支援刪除角色');
    const idx = data.characters.findIndex(c => c && c.name === charName);
    if (idx < 0) throw new Error('找不到角色：' + charName);
    const removed = data.characters.splice(idx, 1)[0];
    if (data.save && data.save.name === charName) data.save = data.characters[0] || null;
    if (Number(data.activeCharSlot) >= data.characters.length) data.activeCharSlot = Math.max(0, data.characters.length - 1);
    const updatedAt = Math.max(Date.now(), (prev.updatedAt || 0) + 1);
    const records = [...(history[userId] || []), { ...prev, archivedAt: updatedAt }].slice(-100);
    writeJsonAtomic(HISTORY_FILE, { ...history, [userId]: records }); history[userId] = records;
    const next = { ...characters, [userId]: { data, updatedAt } };
    writeJsonAtomic(CHARS_FILE, next); characters[userId] = next[userId];
    return { removed: { name: removed.name, lv: removed.lv }, remaining: data.characters.length, updatedAt };
  },
    async adminAdjustCharacter(userId, charName, patch) { // v3486 GM
      const prev = characters[userId];
      if (!prev) throw new Error('此帳號尚無雲端存檔');
      const data = JSON.parse(JSON.stringify(prev.data));
      const char = pickChar(data, charName);
      if (!char || (charName && char.name !== charName)) throw new Error('找不到角色：' + charName);
      const before = { lv: char.lv, exp: char.exp, gold: char.gold, diamonds: char.diamonds, faith: char.faith };
      applyAdminPatch(char, patch); syncMirror(data, char);
      const updatedAt = Math.max(Date.now(), (prev.updatedAt || 0) + 1);
      const records = [...(history[userId] || []), { ...prev, archivedAt: updatedAt }].slice(-100);
      writeJsonAtomic(HISTORY_FILE, { ...history, [userId]: records }); history[userId] = records;
      const next = { ...characters, [userId]: { data, updatedAt } };
      writeJsonAtomic(CHARS_FILE, next); characters[userId] = next[userId];
      return { before, after: { lv: char.lv, exp: char.exp, gold: char.gold, diamonds: char.diamonds, faith: char.faith }, updatedAt };
    },
    async adminCreateGiftCode(input) { // v3497 gift codes
      const code = normalizeGiftCode(input && input.code);
      if (giftStore.codes[code]) throw new Error('禮包碼已存在');
      const entry = { code, reward: buildGiftReward(input && input.reward),
        maxUses: Math.min(100000, Math.max(0, Math.floor(Number(input && input.maxUses) || 0))),
        usedCount: 0, expiresAt: Math.max(0, Math.floor(Number(input && input.expiresAt) || 0)),
        disabled: false, createdAt: Date.now() };
      giftStore.codes[code] = entry; writeJsonAtomic(GIFT_FILE, giftStore);
      return entry;
    },
    async adminListGiftCodes() { // v3497
      return Object.values(giftStore.codes).sort((a, b) => b.createdAt - a.createdAt).slice(0, 200);
    },
    async adminDisableGiftCode(codeInput) { // v3497
      const code = normalizeGiftCode(codeInput);
      if (!giftStore.codes[code]) throw new Error('禮包碼不存在');
      giftStore.codes[code].disabled = true; writeJsonAtomic(GIFT_FILE, giftStore);
      return { code, disabled: true };
    },
    async redeemGiftCode(userId, charName, codeInput) { // v3497 one per account, mail reward
      const code = normalizeGiftCode(codeInput);
      const g = giftStore.codes[code];
      if (!g) throw new Error('禮包碼不存在');
      if (g.disabled) throw new Error('此禮包碼已停用');
      if (g.expiresAt > 0 && g.expiresAt < Date.now()) throw new Error('此禮包碼已過期');
      if (g.maxUses > 0 && g.usedCount >= g.maxUses) throw new Error('此禮包碼已兌換完畢');
      if (giftStore.redemptions.some(r => r.code === code && r.userId === userId)) throw new Error('此帳號已兌換過此禮包碼');
      const mail = buildGmMail({ ...(g.reward || {}), title: (g.reward && g.reward.title) || '禮包碼獎勵' });
      const prev = characters[userId];
      if (!prev) throw new Error('此帳號尚無雲端存檔');
      const data = JSON.parse(JSON.stringify(prev.data));
      const char = pickChar(data, charName);
      if (!char || (charName && char.name !== charName)) throw new Error('找不到角色：' + charName);
      if (!Array.isArray(char.gmMail)) char.gmMail = [];
      char.gmMail = [...char.gmMail.slice(-49), mail]; syncMirror(data, char);
      const updatedAt = Math.max(Date.now(), (prev.updatedAt || 0) + 1);
      const records = [...(history[userId] || []), { ...prev, archivedAt: updatedAt }].slice(-100);
      writeJsonAtomic(HISTORY_FILE, { ...history, [userId]: records }); history[userId] = records;
      const next = { ...characters, [userId]: { data, updatedAt } };
      writeJsonAtomic(CHARS_FILE, next); characters[userId] = next[userId];
      g.usedCount++; giftStore.redemptions.push({ code, userId, charName: char.name, at: Date.now() });
      writeJsonAtomic(GIFT_FILE, giftStore);
      return { code, mail, updatedAt };
    },
    async adminListSnapshots(userId) { // v3503 save history snapshots
      return (history[userId] || []).map((rec, i) => ({ id: String(i), updatedAt: rec.updatedAt || 0,
        archivedAt: rec.archivedAt || 0,
        characters: (Array.isArray(rec.data && rec.data.characters) ? rec.data.characters : [rec.data]).filter(Boolean)
          .map(c => ({ name: c.name, lv: c.lv, gold: c.gold })) })).reverse().slice(0, 50);
    },
    async adminRestoreSnapshot(userId, snapshotId) { // v3503 restore (current archived first)
      const rec = (history[userId] || [])[Number(snapshotId)];
      if (!rec) throw new Error('找不到此存檔快照');
      const prev = characters[userId];
      const updatedAt = Math.max(Date.now(), ((prev && prev.updatedAt) || 0) + 1);
      if (prev) {
        const records = [...(history[userId] || []), { ...prev, archivedAt: updatedAt }].slice(-100);
        writeJsonAtomic(HISTORY_FILE, { ...history, [userId]: records }); history[userId] = records;
      }
      const next = { ...characters, [userId]: { data: JSON.parse(JSON.stringify(rec.data)), updatedAt } };
      writeJsonAtomic(CHARS_FILE, next); characters[userId] = next[userId];
      return { snapshotId: String(snapshotId), snapshotUpdatedAt: rec.updatedAt || 0, updatedAt };
    },
    async createReport(input) { // v3514 player report ticket (rate limited)
      const now = Date.now();
      if (reportStore.filter(r => r.reporterUserId === input.userId && r.createdAt > now - 3600000).length >= 5)
        throw new Error('檢舉太頻繁，請一小時後再送出');
      if (reportStore.some(r => r.reporterUserId === input.userId && r.targetName === input.targetName && r.category === input.category && r.status === 'open'))
        throw new Error('你已有一筆相同對象的待處理檢舉');
      const rec = { id: String(now.toString(36) + Math.random().toString(36).slice(2, 6)), reporterUserId: input.userId,
        reporterName: input.reporterName, targetName: input.targetName, category: input.category,
        detail: input.detail, status: 'open', gmNote: '', createdAt: now, resolvedAt: 0 };
      reportStore.push(rec); if (reportStore.length > 2000) reportStore.splice(0, reportStore.length - 2000);
      writeJsonAtomic(REPORTS_FILE, reportStore);
      return { id: rec.id, createdAt: now, status: 'open' };
    },
    async adminListReports(status = '') { // v3514
      return reportStore.filter(r => !status || r.status === status).slice(-100).reverse();
    },
    async recordLoginLog(input) { // v3525 login audit
      try { loginLogStore.push({ id: String(Date.now().toString(36)+Math.random().toString(36).slice(2,6)),
        username: String(input.username||'').slice(0,64), success: !!input.success,
        reason: String(input.reason||'').slice(0,32), ip: String(input.ip||'').slice(0,64), device: String(input.device||'').slice(0,64), createdAt: Date.now() }); // v3567
        if (loginLogStore.length > 5000) loginLogStore.splice(0, loginLogStore.length - 5000);
        writeJsonAtomic(LOGIN_LOGS_FILE, loginLogStore); } catch {}
    },
    async adminListLoginLogs(limit = 100, username = '') { // v3525 GM login audit (read-only)
      const n = Math.min(200, Math.max(1, Math.floor(Number(limit) || 100)));
      const q = String(username||'').trim().toLowerCase();
      return loginLogStore.filter(r => !q || String(r.username).toLowerCase().includes(q)).slice(-n).reverse();
    },
    async adminListTradeLogs(limit = 100) { // v3520 GM trade ledger (read-only)
      const n = Math.min(200, Math.max(1, Math.floor(Number(limit) || 100)));
      const nameOf = (id) => { const u = Object.values(users).find(x => x && x.id === id); return u ? u.username : ''; };
      return tradeLogs.slice(-n).reverse().map(r => ({ id: String(r.id), fromUserId: r.fromUserId, toUserId: r.toUserId,
        fromName: nameOf(r.fromUserId), toName: nameOf(r.toUserId), payload: r.payload || {}, createdAt: r.createdAt }));
    },
    async adminResolveReport(id, status, note) { // v3514
      const rec = reportStore.find(r => String(r.id) === String(id));
      if (!rec) throw new Error('找不到此檢舉工單');
      rec.status = status; rec.gmNote = note; rec.resolvedAt = status === 'open' ? 0 : Date.now();
      writeJsonAtomic(REPORTS_FILE, reportStore);
      return { id: rec.id, status: rec.status };
    },
    async getServerRates() { return normalizeServerRates(settingsStore.rates || {}); }, // v3506
    async setServerRates(input) { // v3506
      const rates = { ...normalizeServerRates(input), updatedAt: Date.now() };
      settingsStore.rates = rates; writeJsonAtomic(SETTINGS_FILE, settingsStore);
      return rates;
    },
    async getServerOps() { return normalizeServerOps(settingsStore.ops || {}); }, // v3509
    async setServerOps(input) { // v3509
      const ops = { ...normalizeServerOps(input), updatedAt: Date.now() };
      settingsStore.ops = ops; writeJsonAtomic(SETTINGS_FILE, settingsStore);
      return ops;
    },
    async getChangelogAnnouncements() { return Array.isArray(settingsStore.changelogAnnouncements) ? settingsStore.changelogAnnouncements : []; }, // v3683
    async setChangelogAnnouncements(list) { // v3683
      settingsStore.changelogAnnouncements = Array.isArray(list) ? list.slice(0, 50) : [];
      writeJsonAtomic(SETTINGS_FILE, settingsStore);
      return settingsStore.changelogAnnouncements;
    },
    async getMobDifficulty() { return normalizeMobDifficulty(settingsStore.mobDifficulty || {}); }, // v3737
    async setMobDifficulty(input) { // v3737 strict
      const cfg = { ...normalizeMobDifficulty(input, true), updatedAt: Date.now() };
      settingsStore.mobDifficulty = cfg; writeJsonAtomic(SETTINGS_FILE, settingsStore);
      return cfg;
    },
    async getCounts() {
      return {
        accounts: Object.keys(users).length,
        savedCharacters: Object.keys(characters).length,
        trades: tradeLogs.length,
      };
    },
    async close() {},
  };
}

module.exports = { createStore, normalizeServerRates, normalizeServerOps, normalizeMobDifficulty, resolveMobDifficulty, MOB_DIFFICULTY_PRESETS, MOB_DIFFICULTY_LEGACY }; // v3506 v3509 v3737 v3740
