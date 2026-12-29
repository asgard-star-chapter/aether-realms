'use strict';
/**
 * PostgreSQL load test for the m1-test persistence layer (v3703).
 *
 * Safety: refuses to run against anything that does not look like a local or
 * throwaway test database. Production / trial hosts (Render, Neon, Supabase)
 * are hard-blocked by hostname. A remote database is only accepted when
 * PG_LOAD_ALLOW_REMOTE=1 AND the database name contains "loadtest" or "test".
 * Never point this at the live DATABASE_URL.
 *
 * Usage:
 *   DATABASE_URL=postgres://user:pass@127.0.0.1:5433/aether_loadtest \
 *     node scripts/pg-load-test.cjs [--users 240] [--seconds 30] [--cleanup]
 *
 * Scenarios (all through db.js createStore, the real code path):
 *   1. burst-save      N users save a realistic roster at the same instant
 *   2. sustained-mix   N users loop save/read for --seconds, plus leaderboard
 *   3. same-account    20 concurrent saves, one expectedUpdatedAt: 1 winner
 *   4. auction-race    20 buyers, one listing: exactly 1 success
 *   5. history-cap     character_save_history stays bounded per account
 * Output: JSON report on stdout (last line) + human summary on stderr.
 */
const { createStore } = require('../db');

function parseArgs(argv) {
  const out = { users: 240, seconds: 30, cleanup: false };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--users') out.users = Math.max(8, Math.min(1000, Number(argv[++i]) || 240));
    else if (argv[i] === '--seconds') out.seconds = Math.max(5, Math.min(300, Number(argv[++i]) || 30));
    else if (argv[i] === '--cleanup') out.cleanup = true;
  }
  return out;
}

function assertSafeTarget(databaseUrl) {
  if (!databaseUrl) throw new Error('DATABASE_URL is required (local/test PostgreSQL only)');
  let u;
  try { u = new URL(databaseUrl); } catch { throw new Error('DATABASE_URL is not a valid URL'); }
  const host = u.hostname.toLowerCase();
  const dbName = decodeURIComponent(u.pathname.replace(/^\//, '')).toLowerCase();
  if (/(render\.com|neon\.tech|supabase\.co|amazonaws\.com|railway\.app|fly\.dev)$/.test(host)) {
    throw new Error(`Refusing to load-test a managed/production host: ${host}`);
  }
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (!isLocal) {
    if (process.env.PG_LOAD_ALLOW_REMOTE !== '1') {
      throw new Error(`Refusing non-local host ${host}; set PG_LOAD_ALLOW_REMOTE=1 only for a throwaway test DB`);
    }
    if (!/(loadtest|test)/.test(dbName)) {
      throw new Error(`Refusing remote database "${dbName}": name must contain "loadtest" or "test"`);
    }
  }
  return { host, dbName };
}

// Realistic roster: one character, 120 inventory items, equipment, quests,
// pets, settings padding — roughly the size of a mid-game cloud save.
function makeRoster(name, tick) {
  const inventory = Array.from({ length: 120 }, (_, i) => ({
    uid: `it_${name}_${i}`, name: `裝備${i}`, lv: 10 + (i % 40), atk: 20 + i, def: 5 + (i % 30),
    price: 100 + i * 7, rarity: ['common', 'uncommon', 'rare', 'epic'][i % 4],
    stats: { str: i % 12, vit: i % 9, crit: (i % 7) / 10 },
  }));
  const char = {
    name, classId: 'vanguard', lv: 60, exp: 123456 + tick, gold: 500000 + tick,
    gearScore: 4200, kills: { slime: 1200, wolf: 860, boss: 12 },
    diamonds: 120, faith: 8000, hp: 9000, mp: 2400, inventory,
    equipment: { weapon: inventory[0], shield: inventory[1], helm: inventory[2], armor: inventory[3] },
    pets: [{ id: 'lumi', lv: 30 }, { id: 'snowball', lv: 25 }],
    quests: Array.from({ length: 40 }, (_, i) => ({ id: `q${i}`, state: i % 3, progress: i * 3 })),
    skills: Array.from({ length: 24 }, (_, i) => ({ id: `sk${i}`, lv: 1 + (i % 10) })),
    settings: { volume: 0.8, quality: 'high', pad: 'x'.repeat(4000) },
    tick,
  };
  return { characters: [char], activeCharSlot: 0, save: char };
}

function stats(samples) {
  if (!samples.length) return { n: 0 };
  const s = [...samples].sort((a, b) => a - b);
  const at = q => Math.round(s[Math.min(s.length - 1, Math.floor(q * s.length))] * 10) / 10;
  return {
    n: s.length,
    p50ms: at(0.5), p95ms: at(0.95), p99ms: at(0.99),
    maxMs: Math.round(s[s.length - 1] * 10) / 10,
    meanMs: Math.round((s.reduce((a, b) => a + b, 0) / s.length) * 10) / 10,
  };
}

async function timed(samples, errors, fn) {
  const t0 = process.hrtime.bigint();
  try {
    const r = await fn();
    samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
    return r;
  } catch (err) {
    samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
    errors.push(String(err && err.message || err).slice(0, 160));
    return null;
  }
}

async function main() {
  const args = parseArgs(process.argv);
  const target = assertSafeTarget(String(process.env.DATABASE_URL || '').trim());
  const store = createStore();
  if (store.mode !== 'postgres') throw new Error('store is not in postgres mode');
  const pool = store.pool;
  const report = { target, users: args.users, seconds: args.seconds, poolMax: Number(process.env.PG_POOL_MAX || 10), scenarios: {} };
  const log = (...a) => console.error('[pg-load]', ...a);

  await store.init();
  const { rows: ver } = await pool.query('SHOW server_version');
  report.serverVersion = ver[0].server_version;
  log(`connected ${target.host}/${target.dbName} PG ${report.serverVersion}, pool max ${report.poolMax}`);

  // --- seed users + first save -------------------------------------------
  const stamp = Date.now().toString(36);
  const users = Array.from({ length: args.users }, (_, i) => ({
    id: `loadtest_${stamp}_${i}`, username: `loadtest_${stamp}_${i}`, name: `壓測騎士${i}`,
  }));
  const revisions = new Map();
  const rosterBytes = Buffer.byteLength(JSON.stringify(makeRoster('x', 0)));
  report.rosterBytes = rosterBytes;
  let t0 = Date.now();
  for (const u of users) {
    await store.createUser({ id: u.id, username: u.username, salt: 's', hash: 'h', createdAt: Date.now() });
  }
  await Promise.all(users.map(async u => {
    revisions.set(u.id, await store.saveCharacter(u.id, makeRoster(u.name, 0), null));
  }));
  report.scenarios.seed = { users: users.length, ms: Date.now() - t0 };
  log(`seeded ${users.length} users, roster ~${rosterBytes} bytes, ${report.scenarios.seed.ms}ms`);

  // --- 1. burst save: every user saves at the same instant ----------------
  {
    const samples = [], errors = [];
    const start = Date.now();
    await Promise.all(users.map(u => timed(samples, errors, async () => {
      const rev = await store.saveCharacter(u.id, makeRoster(u.name, 1), revisions.get(u.id));
      revisions.set(u.id, rev);
    })));
    const wall = Date.now() - start;
    report.scenarios.burstSave = { ...stats(samples), wallMs: wall, savesPerSec: Math.round(users.length / (wall / 1000)), errors: errors.slice(0, 5), errorCount: errors.length };
    log('burst-save', JSON.stringify(report.scenarios.burstSave));
  }

  // --- 2. sustained mix: save/read loops + leaderboard readers ------------
  {
    const saveSamples = [], readSamples = [], boardSamples = [], errors = [];
    const deadline = Date.now() + args.seconds * 1000;
    let tick = 2, saves = 0, reads = 0, boards = 0;
    const workers = users.map(async u => {
      // de-synchronise start like real autosave jitter (not a thundering herd)
      await new Promise(r => setTimeout(r, Math.random() * 5000));
      while (Date.now() < deadline) {
        const myTick = tick++;
        const rev = await timed(saveSamples, errors, () =>
          store.saveCharacter(u.id, makeRoster(u.name, myTick), revisions.get(u.id)));
        if (rev) { revisions.set(u.id, rev); saves++; }
        await timed(readSamples, errors, () => store.getCharacter(u.id));
        reads++;
        // Real cloud autosave is ~60s/user; 3–7s think time compresses that
        // ~12x, so 240 users here ≈ 12x the steady-state save rate of a full
        // 3-channel server. The burst scenario covers the reconnect storm.
        await new Promise(r => setTimeout(r, 3000 + Math.random() * 4000));
      }
    });
    const boardWorkers = Array.from({ length: 4 }, async () => {
      while (Date.now() < deadline) {
        await timed(boardSamples, errors, () => store.getLeaderboardCharacters(150));
        boards++;
        await new Promise(r => setTimeout(r, 500));
      }
    });
    const poolWait = setInterval(() => {
      report.scenarios.sustainedMixPoolPeak = Math.max(
        report.scenarios.sustainedMixPoolPeak || 0, pool.waitingCount || 0);
    }, 100);
    const start = Date.now();
    await Promise.all([...workers, ...boardWorkers]);
    clearInterval(poolWait);
    const wall = (Date.now() - start) / 1000;
    report.scenarios.sustainedMix = {
      wallSec: Math.round(wall * 10) / 10, saves, reads, leaderboardReads: boards,
      savesPerSec: Math.round(saves / wall), opsPerSec: Math.round((saves + reads + boards) / wall),
      save: stats(saveSamples), read: stats(readSamples), leaderboard: stats(boardSamples),
      poolWaitingPeak: report.scenarios.sustainedMixPoolPeak || 0,
      errors: errors.slice(0, 5), errorCount: errors.length,
    };
    delete report.scenarios.sustainedMixPoolPeak;
    log('sustained-mix', JSON.stringify(report.scenarios.sustainedMix));
  }

  // --- 2b. leaderboard in isolation (no competing load) --------------------
  {
    const samples = [], errors = [];
    for (let i = 0; i < 20; i++) {
      await timed(samples, errors, () => store.getLeaderboardCharacters(150));
    }
    report.scenarios.leaderboardIsolated = { ...stats(samples), errors: errors.slice(0, 3), errorCount: errors.length };
    log('leaderboard-isolated', JSON.stringify(report.scenarios.leaderboardIsolated));
  }

  // --- 3. same-account contention -----------------------------------------
  {
    const u = users[0];
    const baseRev = revisions.get(u.id);
    const results = await Promise.allSettled(Array.from({ length: 20 }, (_, i) =>
      store.saveCharacter(u.id, makeRoster(u.name, 1000 + i), baseRev)));
    const ok = results.filter(r => r.status === 'fulfilled');
    const conflicts = results.filter(r => r.status === 'rejected' && r.reason && r.reason.code === 'SAVE_CONFLICT');
    const after = await store.getCharacter(u.id);
    if (ok.length) revisions.set(u.id, ok[0].value);
    report.scenarios.sameAccount = {
      attempts: 20, succeeded: ok.length, saveConflicts: conflicts.length,
      otherErrors: results.length - ok.length - conflicts.length,
      finalTick: after && after.data && after.data.characters[0].tick,
      pass: ok.length === 1 && conflicts.length === 19,
    };
    log('same-account', JSON.stringify(report.scenarios.sameAccount));
  }

  // --- 4. auction race ------------------------------------------------------
  {
    const seller = users[1];
    const listingId = `loadtest_auction_${stamp}`;
    await store.createAuction({
      id: listingId, sellerId: seller.id, sellerName: seller.name,
      item: { uid: 'race_item', name: '壓測拍賣品', lv: 50, price: 9999 }, price: 9999, createdAt: Date.now(),
    });
    const buyers = users.slice(2, 22);
    const results = await Promise.allSettled(buyers.map(b => store.buyAuction(listingId, b.id, b.name)));
    const ok = results.filter(r => r.status === 'fulfilled').length;
    const payout = await store.getPendingPayout(seller.id);
    report.scenarios.auctionRace = { attempts: buyers.length, succeeded: ok, sellerPayout: payout, pass: ok === 1 && payout === 9999 };
    log('auction-race', JSON.stringify(report.scenarios.auctionRace));
  }

  // --- 5. history bound + table sizes --------------------------------------
  {
    const { rows } = await pool.query(
      `SELECT COALESCE(SUM(c),0)::int AS total, MAX(c)::int AS max_per_user FROM (
         SELECT COUNT(*) AS c FROM character_save_history WHERE user_id LIKE $1 GROUP BY user_id) s`,
      [`loadtest_${stamp}_%`]);
    const { rows: sizes } = await pool.query(
      `SELECT relname, pg_total_relation_size(oid) AS bytes FROM pg_class
        WHERE relname IN ('characters','character_save_history','users','trade_logs')
        ORDER BY bytes DESC`);
    report.scenarios.historyCap = {
      historyRows: rows[0].total, maxPerUser: rows[0].max_per_user, cap: 100,
      pass: (rows[0].max_per_user || 0) <= 100,
      tableBytes: Object.fromEntries(sizes.map(r => [r.relname, Number(r.bytes)])),
    };
    log('history-cap', JSON.stringify(report.scenarios.historyCap));
  }

  // --- integrity: every seeded user still readable, revision advanced ------
  {
    let readable = 0;
    for (const u of users) { if (await store.getCharacter(u.id)) readable++; }
    const board = await store.getLeaderboardCharacters(150);
    const sample = board.find(r => r.data && /^壓測騎士\d+$/.test(r.data.name || ''));
    report.integrity = {
      usersReadable: readable, of: users.length,
      leaderboardRows: board.length,
      leaderboardSummaryOk: !!sample && sample.data.lv === 60 && sample.data.killsTotal === 2072
        && !('inventory' in sample.data) && !('characters' in sample.data),
      pass: readable === users.length && !!sample && sample.data.killsTotal === 2072,
    };
  }

  if (args.cleanup) {
    await pool.query('DELETE FROM auction_listings WHERE id LIKE $1', [`loadtest_auction_${stamp}`]);
    await pool.query('DELETE FROM seller_payouts WHERE seller_id LIKE $1', [`loadtest_${stamp}_%`]);
    await pool.query('DELETE FROM users WHERE id LIKE $1', [`loadtest_${stamp}_%`]);
    log('cleaned up loadtest rows');
  }

  report.pass = report.scenarios.burstSave.errorCount === 0
    && report.scenarios.sustainedMix.errorCount === 0
    && report.scenarios.sameAccount.pass
    && report.scenarios.auctionRace.pass
    && report.scenarios.historyCap.pass
    && report.integrity.pass;
  console.log(JSON.stringify(report, null, 1));
  await pool.end();
  process.exit(report.pass ? 0 : 1);
}

if (require.main === module) {
  main().catch(err => { console.error('[pg-load] FAILED:', err.message); process.exit(2); });
}
module.exports = { assertSafeTarget, makeRoster, stats };
