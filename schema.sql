-- 《星界紀元：蒼穹之約》PostgreSQL / Supabase 資料表結構 (v4.1)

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
  status TEXT NOT NULL DEFAULT 'active', -- active | sold | cancelled
  buyer_id TEXT,
  buyer_name TEXT,
  created_at BIGINT NOT NULL,
  sold_at BIGINT
);

CREATE TABLE IF NOT EXISTS seller_payouts (
  seller_id TEXT PRIMARY KEY,
  gold BIGINT NOT NULL DEFAULT 0,
  updated_at BIGINT NOT NULL
);
