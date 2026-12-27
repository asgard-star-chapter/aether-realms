'use strict';
// Simulated cloud-login responses against the real cloudLoginAndPullRoster
// extracted from index.html. Run: npm run check
const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');

const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const source = html.slice(
  html.indexOf('  async function cloudLoginAndPullRoster('),
  html.indexOf('  function updateTitleAccountUI()')
);
assert.ok(source.includes('cloudLoginAndPullRoster'), 'function not found in index.html');

async function run(characterResponse) {
  const calls = [];
  const ctx = {
    MAX_CHAR_SLOTS: 3,
    getCloudApiBase: () => 'https://test.invalid',
    cloudFetchRetryWake: async (url, opts, ms) => { calls.push(ms); return { ok: true, json: async () => ({ ok: true, token: 'test', user: { username: 'hero' } }) }; },
    cloudFetchWithTimeout: async (url, opts, ms) => {
      calls.push(ms);
      return url.endsWith('/login')
        ? { ok: true, json: async () => ({ ok: true, token: 'test', user: { username: 'hero' } }) }
        : characterResponse;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(source, ctx);
  const result = await ctx.cloudLoginAndPullRoster('hero', 'test');
  return { result, calls };
}

(async () => {
  const hero = { name: 'Hero', classId: 'vanguard', lv: 1 };
  let r = await run({ ok: true, json: async () => ({ ok: true, character: { characters: [hero] }, updatedAt: 123 }) });
  assert.equal(r.result.ok, true);
  assert.equal(r.result.data.characters[0].name, 'Hero');
  assert.equal(r.result.revision, 123);
  assert.equal(r.calls[0], 90000);

  r = await run({ ok: true, json: async () => ({ ok: true, data: { name: 'Mage', classId: 'mage', lv: 2 }, updatedAt: 124 }) });
  assert.equal(r.result.ok, true);
  assert.equal(r.result.data.classId, 'mage');

  r = await run({ ok: false, json: async () => ({ ok: false }) });
  assert.equal(r.result.ok, false);

  r = await run({ ok: true, json: async () => ({ ok: true, character: null, updatedAt: null }) });
  assert.equal(r.result.ok, true);
  assert.equal(r.result.data, null);

  // A roster without a server revision must be rejected (save protection).
  r = await run({ ok: true, json: async () => ({ ok: true, character: { characters: [hero] } }) });
  assert.equal(r.result.ok, false);

  console.log('PASS: roster response, legacy response, failed read, empty roster, missing revision rejected, login timeout');
})().catch((e) => { console.error(e); process.exitCode = 1; });
