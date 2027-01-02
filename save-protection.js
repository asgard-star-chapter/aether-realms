'use strict';

// Legacy clients have no stable character ID. Names are used only as a
// conservative regression check, never as authorization.
function roster(data) {
  if (!data || typeof data !== 'object') return [];
  return Array.isArray(data.characters) ? data.characters : [data];
}
const PASSIVE_IDS = new Set([
  'pv1','pv2','pv3','pm1','pm2','pm3','pr1','pr2','pr3',
  'pc1','pc2','pc3','pa1','pa2','pa3','pl1','pl2','pl3',
  'pb1','pb2','pb3','pbd1','pbd2','pbd3','pd1','pd2','pd3'
]);
const BONUS_STAT_KEYS = new Set(['str', 'dex', 'con', 'int', 'wis', 'cha']);
function conflict(reason) {
  const error = new Error(reason);
  error.code = 'SAVE_CONFLICT';
  throw error;
}
function assertSafeWrite(previous, incoming, expectedUpdatedAt, goldAllowance) { // v3748 goldAllowance: {charName: gold} from server-pending WB rewards
  if (!incoming || typeof incoming !== 'object' || Array.isArray(incoming)) {
    conflict('Invalid character save');
  }
  if (expectedUpdatedAt === undefined ||
      expectedUpdatedAt !== (previous ? Number(previous.updatedAt) : null)) {
    conflict('The cloud save changed; sign in again before saving');
  }
  // Field validation (also on first save)
  for (const c of roster(incoming)) {
    if (!c || typeof c !== 'object') continue;
    const lv = Number(c.lv ?? 1);
    // v3705 true Lv.0 exists only after rebirth (rebirth>=1); lv 0 without
    // a rebirth, or any out-of-range level, is still rejected.
    const rb = Number(c.rebirth ?? 0);
    if (!Number.isInteger(rb) || rb < 0 || rb > 10) conflict('Invalid rebirth count');
    if (!Number.isFinite(lv) || lv < 0 || lv > 250 || (lv === 0 && rb < 1)) conflict('Invalid character level');
    if (c.faithPts !== undefined && (!Number.isFinite(Number(c.faithPts)) || Number(c.faithPts) < 0)) conflict('Invalid currency field');
    for (const k of ['gold','diamond','diamonds','faith','exp']) {
      // v3426 NaN serializes to null: never let it overwrite real gold
      if (c[k] === null) conflict('Invalid currency field');
      if (c[k] !== undefined && (!Number.isFinite(Number(c[k])) || Number(c[k]) < 0)) conflict('Invalid currency field');
    }
    if (Number(c.gold || 0) > 2000000000) conflict('Gold cap exceeded');
    // v3732 passive talents cap at Lv.10; abnormal saves must not keep
    // over-cap bonus. Known ids mirror CLASS_PASSIVES in index.html
    // (9 classes x 3). Reject bad type/range/unknown key; the v3732
    // client sanitizes on load so legit players self-heal before saving.
    if (c.passiveLevels !== undefined) {
      const pl = c.passiveLevels;
      if (!pl || typeof pl !== 'object' || Array.isArray(pl)) conflict('Invalid passive levels');
      for (const [k, v] of Object.entries(pl)) {
        if (!PASSIVE_IDS.has(k)) conflict('Invalid passive levels');
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 10) conflict('Invalid passive levels');
      }
    }
    // v3733 creation bonus pool is a fixed 8 points total (CC_MAX_BONUS)
    // and never grows; abnormal saves must not keep inflated stats.
    // Reject bad type/unknown key/non-integer/out-of-range/over-total;
    // the v3733 client sanitizes on load so legit players self-heal.
    if (c.bonusStats !== undefined) {
      const bs = c.bonusStats;
      if (!bs || typeof bs !== 'object' || Array.isArray(bs)) conflict('Invalid bonus stats');
      let total = 0;
      for (const [k, v] of Object.entries(bs)) {
        if (!BONUS_STAT_KEYS.has(k)) conflict('Invalid bonus stats');
        if (typeof v !== 'number' || !Number.isInteger(v) || v < 0 || v > 8) conflict('Invalid bonus stats');
        total += v;
      }
      if (total > 8) conflict('Invalid bonus stats');
    }
    const inv = Array.isArray(c.inventory) ? c.inventory : [];
    // v3423 clamp/trim instead of rejecting the whole save forever: one
    // over-cap item or a full bag must not permanently block cloud saving.
    if (inv.length > 300) {
      const score = it => (it && typeof it === 'object') ? Number(it.lv || it.level || 1) * 1000 + Number(it.atk || 0) + Number(it.def || 0) : -1;
      c.inventory = [...inv].sort((a, b) => score(b) - score(a)).slice(0, 300);
    }
    for (const it of [...(c.inventory || []), ...Object.values(c.equipment || c.equip || {})]) {
      if (!it || typeof it !== 'object') continue;
      // v3735 item level never exceeds the Lv.250 character cap and
      // enhancement caps at +15; clamp abnormal saves instead of
      // letting ilv inflate the stat cap or plus inflate multipliers.
      if (it.lv !== undefined) it.lv = Math.max(1, Math.min(250, Math.floor(Number(it.lv) || 1)));
      else if (it.level === undefined) { // v3822 legacy generated items have no lv and were capped at 105; estimate from creation price and persist
        const _mult = { common: 1, fine: 1.35, uncommon: 1.35, rare: 1.75, epic: 1.9, legend: 2.35, mythic: 2.8 }[it.rarity] || 1;
        const _enh = Math.max(0, Math.min(15, Math.floor(Number(it.enh || it.plus) || 0)));
        const _price = Number(it.price) || 0;
        if (_price > 0) it.lv = Math.max(1, Math.min(250, Math.round(((_price / (_mult * Math.pow(1.18, _enh))) - 28) / 16)));
      }
      if (it.level !== undefined) it.level = Math.max(1, Math.min(250, Math.floor(Number(it.level) || 1)));
      for (const k of ['enh', 'plus', 'enhance']) {
        if (it[k] !== undefined) it[k] = Math.max(0, Math.min(15, Math.floor(Number(it[k]) || 0)));
      }
      const ilv = Math.max(1, Number(it.lv || it.level || 1));
      const cap = 100 + ilv * ilv * 5;
      // v3426 normalize missing/invalid sell price so clients never see NaN
      if (it.price === undefined || it.price === null || !Number.isFinite(Number(it.price)) || Number(it.price) <= 0) {
        it.price = Math.max(1, Math.round(28 + ilv * 16));
      } else if (Number(it.price) > 10000000) it.price = 10000000;
      for (const k of ['atk','def','hp','mp','crit','power']) {
        if (it[k] !== undefined && Number(it[k]) > cap) it[k] = cap; // v3423 clamp
      }
      if (it.stats && typeof it.stats === 'object') {
        for (const k of Object.keys(it.stats)) if (Number(it.stats[k]) > cap) it.stats[k] = cap; // v3423 clamp
      }
    }
  }
  if (!previous) return;
  // v3201: authenticated one-time recovery import (local progress was ahead
  // of cloud after an update). Revision + field validation above still apply;
  // only the regression/gain caps are skipped so login is never a dead end.
  if (incoming.__recoveryImport === true) return;
  if (Array.isArray(previous.data?.characters) && !Array.isArray(incoming.characters)) {
    conflict('A flat save cannot replace a character roster');
  }
  const old = roster(previous.data);
  const next = roster(incoming);
  for (const current of next) {
    if (!current || typeof current.name !== 'string' || !current.name.trim()) continue;
    const matches = old.filter(item => item && item.name === current.name);
    const level = Number(current.lv);
    for (const before of matches) {
      const oldLevel = Number(before.lv);
      // v3705 rebirth transition is the ONLY allowed level regression:
      // count exactly +1, previous level met the requirement for that
      // rebirth (100 + oldCount*15), and the new save is lv=0 exp=0.
      // Count decrease/jump, or +1 without the reset, is rejected, so the
      // rebirth bonus cannot be re-claimed without re-levelling.
      const oldRb = Number(before.rebirth ?? 0);
      const newRb = Number(current.rebirth ?? 0);
      if (newRb < oldRb) conflict('Rebirth count regression rejected');
      if (newRb > oldRb + 1) conflict('Rebirth count gain too large');
      const isRebirth = newRb === oldRb + 1;
      if (isRebirth && !(level === 0 && Number(current.exp || 0) === 0 &&
          Number.isFinite(oldLevel) && oldLevel >= 100 + oldRb * 15)) {
        conflict('Invalid rebirth transition');
      }
      if (!isRebirth && Number.isFinite(oldLevel) && oldLevel > 0 &&
          (!Number.isFinite(level) || level < oldLevel)) {
        conflict('Character level regression rejected');
      }
      if (Number.isFinite(oldLevel) && level > oldLevel + 3) conflict('Level gain too large');
      const goldGain = Number(current.gold || 0) - Number(before.gold || 0);
      const wbGold = Math.max(0, Number(goldAllowance && goldAllowance[current.name]) || 0); // v3748 credited WB reward gold is server-issued
      if (goldGain > 10000 + level * level * 50 + wbGold) conflict('Gold gain too large');
      const diaGain = Number(current.diamond ?? current.diamonds ?? 0) - Number(before.diamond ?? before.diamonds ?? 0);
      if (diaGain > 200) conflict('Diamond gain too large');
    }
  }
}
module.exports = { assertSafeWrite };
