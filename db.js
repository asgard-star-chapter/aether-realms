'use strict';

const fs = require('fs');
const path = require('path');
const { assertSafeWrite } = require('./save-protection');

/**
 * Dual-mode persistence layer:
 * - If process.env.DATABASE_URL is set -> PostgreSQL / Supabase (pg.Pool + JSONB + ACID transactions)
 * - Otherwise -> Atomic local JSON files in DATA_DIR (zero-config local testing)
 */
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
          CREATE TABLE IF NOT EXISTS seller_payouts (
            seller_id TEXT PRIMARY KEY,
            gold BIGINT NOT NULL DEFAULT 0,
            updated_at BIGINT NOT NULL
          );
        `);
      },
      async findUserByUsername(username) {
        const key = String(username || '').toLowerCase();
        const { rows } = await pool.query(
          'SELECT id, username, salt, hash, created_at FROM users WHERE username_lower = $1 LIMIT 1',
          [key]
        );
        if (!rows.length) return null;
        const r = rows[0];
        return { id: r.id, username: r.username, salt: r.salt, hash: r.hash, createdAt: Number(r.created_at) };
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
          assertSafeWrite(previous, data, expectedUpdatedAt);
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
      async claimPayout(sellerId) {
        return this.runInTransaction(async (client) => {
          const { rows } = await client.query('SELECT gold FROM seller_payouts WHERE seller_id = $1 FOR UPDATE', [sellerId]);
          const amt = Number(rows[0]?.gold || 0);
          if (amt <= 0) return 0;
          await client.query('UPDATE seller_payouts SET gold = 0, updated_at = $2 WHERE seller_id = $1', [sellerId, Date.now()]);
          return amt;
        });
      },
      async loadGuilds() {
        const { rows } = await pool.query('SELECT name, leader, members, notice FROM guilds');
        return rows.map(r => ({ name: r.name, leader: r.leader, members: Array.isArray(r.members) ? r.members : [], notice: r.notice || '' }));
      },
      async saveGuild(g) {
        await pool.query(`INSERT INTO guilds (name, leader, members, notice, updated_at) VALUES ($1,$2,$3::jsonb,$4,$5)
          ON CONFLICT (name) DO UPDATE SET leader=EXCLUDED.leader, members=EXCLUDED.members, notice=EXCLUDED.notice, updated_at=EXCLUDED.updated_at`,
          [g.name, g.leader, JSON.stringify([...g.members]), g.notice || '', Date.now()]);
      },
      async deleteGuild(name) { await pool.query('DELETE FROM guilds WHERE name=$1', [name]); },
      async getLeaderboardCharacters(limit = 100) {
        const { rows } = await pool.query('SELECT user_id, data, updated_at FROM characters ORDER BY updated_at DESC LIMIT $1', [limit]);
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

  return {
    mode: 'json',
    pool: null,
    async init() { ensureDir(); },
    async findUserByUsername(username) {
      return users[String(username || '').toLowerCase()] || null;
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
      assertSafeWrite(previous, data, expectedUpdatedAt);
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
    async claimPayout(sellerId) {
      const amt = Number(payouts[sellerId] || 0);
      if (amt <= 0) return 0;
      payouts[sellerId] = 0;
      writeJsonAtomic(PAYOUTS_FILE, payouts);
      return amt;
    },
    async loadGuilds() { return readJson(GUILDS_FILE, []); },
    async saveGuild(g) { const all = readJson(GUILDS_FILE, []).filter(x => x.name !== g.name); all.push({ name: g.name, leader: g.leader, members: [...g.members], notice: g.notice || '' }); writeJsonAtomic(GUILDS_FILE, all); },
    async deleteGuild(name) { writeJsonAtomic(GUILDS_FILE, readJson(GUILDS_FILE, []).filter(x => x.name !== name)); },
    async getLeaderboardCharacters(limit = 100) {
      return Object.entries(characters)
        .map(([userId, rec]) => ({ userId, data: rec.data, updatedAt: rec.updatedAt || 0 }))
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

module.exports = { createStore };
