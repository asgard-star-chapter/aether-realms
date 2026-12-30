'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../db');
const { assertSafeWrite } = require('../save-protection');
const make = (lv, gold) => {
  const char = { name: '銀月奧丁', classId: 'vanguard', lv, gold };
  return { __isRoster: true, characters: [char], activeCharSlot: 0, save: char };
};
test('reject stale saves and preserve current progress, including after restart', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aether-save-'));
  const priorUrl = process.env.DATABASE_URL;
  delete process.env.DATABASE_URL;
  try {
    const store = createStore(dir);
    await store.init();
    const first = await store.saveCharacter('u_test', make(1, 120), null);
    const second = await store.saveCharacter('u_test', make(2, 612), first);
    assert.ok(second > first);
    await assert.rejects(store.saveCharacter('u_test', make(1, 120), first), { code: 'SAVE_CONFLICT' });
    await assert.rejects(store.saveCharacter('u_test', make(1, 120)), { code: 'SAVE_CONFLICT' });
    const current = await store.getCharacter('u_test');
    assert.deepEqual(current.data, make(2, 612));
    const history = JSON.parse(fs.readFileSync(path.join(dir, 'character_save_history.json'), 'utf8'));
    assert.equal(history.u_test[0].data.characters[0].gold, 120);
    assert.deepEqual((await createStore(dir).getCharacter('u_test')).data, make(2, 612));
    const results = await Promise.allSettled([store.saveCharacter('u_test', make(3, 700), second), store.saveCharacter('u_test', make(3, 800), second)]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter(r => r.status === 'rejected').length, 1);
  } finally {
    if (priorUrl !== undefined) process.env.DATABASE_URL = priorUrl;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
test('flat legacy writes cannot replace a roster', () => {
  assert.throws(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, make(2, 612).save, 5), { code: 'SAVE_CONFLICT' });
});
test('legitimate gold spending is allowed', () => {
  assert.doesNotThrow(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, make(2, 200), 5));
});
test('reordering distinct characters is allowed', () => {
  const old = make(2, 612); old.characters.push({ name: '其他角色', lv: 7 });
  const next = { ...old, characters: [...old.characters].reverse() };
  assert.doesNotThrow(() => assertSafeWrite({ data: old, updatedAt: 5 }, next, 5));
});

test('every save must include a server revision, even if the level is unchanged', () => {
  assert.throws(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, make(2, 120)), { code: 'SAVE_CONFLICT' });
  assert.throws(() => assertSafeWrite(null, make(1, 120)), { code: 'SAVE_CONFLICT' });
  assert.doesNotThrow(() => assertSafeWrite(null, make(1, 120), null));
  assert.throws(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, make(2, 120), 4), { code: 'SAVE_CONFLICT' });
});
test('save field validation rejects cheated values', () => {
  assert.throws(() => assertSafeWrite(null, make(999, 120), null), { code: 'SAVE_CONFLICT' });
  assert.throws(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, make(2, 99999999), 5), { code: 'SAVE_CONFLICT' });
  assert.throws(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, make(50, 612), 5), { code: 'SAVE_CONFLICT' });
  const bad = make(2, 612); bad.characters[0].inventory = [{ name: 'x', lv: 1, atk: 999999 }];
  assert.doesNotThrow(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, bad, 5)); // v3423 clamp, not reject
  assert.equal(bad.characters[0].inventory[0].atk, 105);
  assert.doesNotThrow(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, make(3, 1500), 5));
});

test('recovery import bypasses gain caps but not revision/field checks (v3201)', () => {
  const rec = make(50, 999999); rec.__recoveryImport = true;
  assert.doesNotThrow(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, rec, 5));
  assert.throws(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, rec, 4), { code: 'SAVE_CONFLICT' });
  const bad = make(999, 120); bad.__recoveryImport = true;
  assert.throws(() => assertSafeWrite(null, bad, null), { code: 'SAVE_CONFLICT' });
});

test('null gold (NaN serialized) never overwrites + price normalized (v3426)', () => {
  const bad = make(2, 612); bad.characters[0].gold = null;
  assert.throws(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, bad, 5), { code: 'SAVE_CONFLICT' });
  const legacy = make(2, 612);
  legacy.characters[0].inventory = [{ name: '晨曦長劍', lv: 1, atk: 5 }];
  legacy.characters[0].equip = { weapon: { name: '晨曦長劍', lv: 1, price: 'x' } };
  assert.doesNotThrow(() => assertSafeWrite({ data: make(2, 612), updatedAt: 5 }, legacy, 5));
  assert.equal(legacy.characters[0].inventory[0].price, 44);
  assert.equal(legacy.characters[0].equip.weapon.price, 44);
});

test('rebirth resets to true Lv.0, server-validated anti re-claim (v3705)', () => {
  const mk = (lv, rebirth, exp = 0, faithPts = 1000) => {
    const char = { name: '銀月奧丁', classId: 'vanguard', lv, gold: 612, rebirth, exp, faithPts };
    return { __isRoster: true, characters: [char], activeCharSlot: 0, save: char };
  };
  // legit first rebirth: Lv.100 -> Lv.0 exp 0 count 1
  assert.doesNotThrow(() => assertSafeWrite({ data: mk(100, 0, 500), updatedAt: 5 }, mk(0, 1, 0, 500), 5));
  // second rebirth needs Lv.115
  assert.doesNotThrow(() => assertSafeWrite({ data: mk(115, 1, 0), updatedAt: 5 }, mk(0, 2, 0, 0), 5));
  assert.throws(() => assertSafeWrite({ data: mk(114, 1, 0), updatedAt: 5 }, mk(0, 2, 0, 0), 5), { code: 'SAVE_CONFLICT' });
  // cannot re-claim from Lv.0 without re-levelling
  assert.throws(() => assertSafeWrite({ data: mk(0, 1, 0), updatedAt: 5 }, mk(0, 2, 0, 0), 5), { code: 'SAVE_CONFLICT' });
  // count +1 without the lv/exp reset is rejected
  assert.throws(() => assertSafeWrite({ data: mk(100, 0, 0), updatedAt: 5 }, mk(100, 1, 0, 500), 5), { code: 'SAVE_CONFLICT' });
  assert.throws(() => assertSafeWrite({ data: mk(100, 0, 0), updatedAt: 5 }, mk(0, 1, 50, 500), 5), { code: 'SAVE_CONFLICT' });
  // count jump >1 / decrease rejected
  assert.throws(() => assertSafeWrite({ data: mk(250, 0, 0), updatedAt: 5 }, mk(0, 2, 0, 0), 5), { code: 'SAVE_CONFLICT' });
  assert.throws(() => assertSafeWrite({ data: mk(50, 2, 0), updatedAt: 5 }, mk(50, 1, 0), 5), { code: 'SAVE_CONFLICT' });
  // plain level regression still rejected; Lv.0 without rebirth invalid even on first save
  assert.throws(() => assertSafeWrite({ data: mk(50, 1, 0), updatedAt: 5 }, mk(0, 1, 0), 5), { code: 'SAVE_CONFLICT' });
  assert.throws(() => assertSafeWrite(null, mk(0, 0, 0), null), { code: 'SAVE_CONFLICT' });
  assert.doesNotThrow(() => assertSafeWrite(null, mk(0, 1, 0), null));
  // levelling back up from Lv.0 is normal progress
  assert.doesNotThrow(() => assertSafeWrite({ data: mk(0, 1, 0), updatedAt: 5 }, mk(1, 1, 20), 5));
  assert.doesNotThrow(() => assertSafeWrite({ data: mk(0, 1, 100), updatedAt: 5 }, mk(0, 1, 150), 5));
});

test('passive levels validation caps at Lv.10 (v3732)', () => {
  const ok = make(20, 612); ok.characters[0].passiveLevels = { pv1: 10, pv2: 2 };
  assert.doesNotThrow(() => assertSafeWrite(null, ok, null));
  const empty = make(20, 612); empty.characters[0].passiveLevels = {};
  assert.doesNotThrow(() => assertSafeWrite(null, empty, null));
  for (const bad of [{ pv1: 11 }, { pv1: 99 }, { pv1: -1 }, { pv1: 2.5 },
                     { pv1: '5' }, { pv1: null }, { nope: 5 }, { pv1: NaN }]) {
    const m = make(20, 612); m.characters[0].passiveLevels = bad;
    assert.throws(() => assertSafeWrite(null, m, null), { code: 'SAVE_CONFLICT' }, JSON.stringify(bad));
  }
  for (const bad of [[1, 2], 'pv1', 5, null]) {
    const m = make(20, 612); m.characters[0].passiveLevels = bad;
    assert.throws(() => assertSafeWrite(null, m, null), { code: 'SAVE_CONFLICT' });
  }
});

test('bonus stats validation caps creation pool at 8 total (v3733)', () => {
  const ok = make(20, 612); ok.characters[0].bonusStats = { str: 5, dex: 3, con: 0 };
  assert.doesNotThrow(() => assertSafeWrite(null, ok, null));
  const empty = make(20, 612); empty.characters[0].bonusStats = {};
  assert.doesNotThrow(() => assertSafeWrite(null, empty, null));
  for (const bad of [{ str: 9 }, { str: 999999 }, { str: 5, dex: 4 },
                     { str: -1 }, { str: 2.5 }, { str: '5' }, { str: null },
                     { vit: 5 }, { nope: 5 }, { str: NaN }]) {
    const m = make(20, 612); m.characters[0].bonusStats = bad;
    assert.throws(() => assertSafeWrite(null, m, null), { code: 'SAVE_CONFLICT' }, JSON.stringify(bad));
  }
  for (const bad of [[8], 'str', 8, null]) {
    const m = make(20, 612); m.characters[0].bonusStats = bad;
    assert.throws(() => assertSafeWrite(null, m, null), { code: 'SAVE_CONFLICT' });
  }
});

test('item enhance/lv clamped on save, not rejected (v3735)', () => {
  const m = make(20, 612);
  m.characters[0].inventory = [
    { name: 'x', lv: 99999, enh: 999, plus: 999, enhance: 999, atk: 99999999, price: 100 },
    { name: 'y', lv: 18, enh: 7, plus: 7, atk: 50, price: 100 },
    { name: 'z', level: -5, enh: 'junk', price: 100 },
  ];
  m.characters[0].equipment = { weapon: { name: 'w', lv: 300, plus: 42, atk: 10, price: 100 } };
  assert.doesNotThrow(() => assertSafeWrite(null, m, null));
  const [x, y, z] = m.characters[0].inventory;
  assert.equal(x.lv, 250);
  assert.equal(x.enh, 15); assert.equal(x.plus, 15); assert.equal(x.enhance, 15);
  assert.ok(x.atk <= 100 + 250 * 250 * 5); // stat cap from clamped lv
  assert.equal(y.lv, 18); assert.equal(y.enh, 7); assert.equal(y.plus, 7); assert.equal(y.atk, 50);
  assert.equal(z.level, 1); assert.equal(z.enh, 0);
  assert.equal(m.characters[0].equipment.weapon.lv, 250);
  assert.equal(m.characters[0].equipment.weapon.plus, 15);
});
