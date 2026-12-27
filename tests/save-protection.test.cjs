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
