import Database from "better-sqlite3";

export type Db = Database.Database;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS rules (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, json TEXT NOT NULL,
  rule_hash TEXT NOT NULL, summary TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS keys (
  id TEXT PRIMARY KEY, rule_id TEXT NOT NULL REFERENCES rules(id), customer_id TEXT NOT NULL,
  agent_id TEXT NOT NULL, agent_public_key TEXT NOT NULL,
  secret_hash TEXT NOT NULL UNIQUE, status TEXT NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY, key_id TEXT NOT NULL REFERENCES keys(id), rule_id TEXT NOT NULL REFERENCES rules(id),
  idempotency_key TEXT, request_hash TEXT NOT NULL,
  cart_id TEXT, shop_id TEXT, cart_json TEXT, cart_hash TEXT,
  amount_tetri INTEGER NOT NULL, refunded_tetri INTEGER NOT NULL DEFAULT 0,
  period_start TEXT NOT NULL, state TEXT NOT NULL, reasons TEXT NOT NULL,
  tbc_pay_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
  UNIQUE (key_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS payments_cart ON payments(cart_id);
CREATE INDEX IF NOT EXISTS payments_rule ON payments(rule_id, state);
CREATE TABLE IF NOT EXISTS receipts (
  seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, payment_id TEXT NOT NULL REFERENCES payments(id),
  signed TEXT NOT NULL, at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY, at TEXT NOT NULL, kind TEXT NOT NULL, subject_id TEXT NOT NULL, reasons TEXT, data TEXT
);
CREATE TABLE IF NOT EXISTS approvals (
  id TEXT PRIMARY KEY, payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id),
  grant_json TEXT NOT NULL, signed_cart TEXT NOT NULL, reasons TEXT NOT NULL,
  created_at TEXT NOT NULL, approved_at TEXT
);
CREATE TABLE IF NOT EXISTS delivery_events (
  hash TEXT PRIMARY KEY, payment_id TEXT NOT NULL REFERENCES payments(id), kind TEXT NOT NULL,
  signed TEXT NOT NULL, received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS flagged_shops (shop_id TEXT PRIMARY KEY, reason TEXT NOT NULL, at TEXT NOT NULL);
-- One row per receipt seal: receipts from_seq..to_seq, their Merkle root and the devnet transaction.
CREATE TABLE IF NOT EXISTS seals (
  from_seq INTEGER PRIMARY KEY, to_seq INTEGER NOT NULL, merkle_root TEXT NOT NULL, solana_tx TEXT NOT NULL, at TEXT NOT NULL
);
-- One dispute per payment: the DisputeDecision as JSON, and the customer's complaint as they wrote it.
CREATE TABLE IF NOT EXISTS disputes (
  id TEXT PRIMARY KEY, payment_id TEXT NOT NULL UNIQUE REFERENCES payments(id), text TEXT NOT NULL, json TEXT NOT NULL, created_at TEXT NOT NULL
);
-- One task cap per key; a new one replaces it. Payments after after_rowid count against it.
CREATE TABLE IF NOT EXISTS tasks (key_id TEXT PRIMARY KEY REFERENCES keys(id), json TEXT NOT NULL, after_rowid INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, public_key BLOB NOT NULL, counter INTEGER NOT NULL,
  transports TEXT NOT NULL, created_at TEXT NOT NULL
);
-- Customer sessions. id is the SHA-256 of the cookie's token; the token itself is never stored.
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, method TEXT NOT NULL, credential_id TEXT,
  created_at TEXT NOT NULL, authenticated_at TEXT NOT NULL, expires_at TEXT NOT NULL, ended_at TEXT
);
-- One row per challenge the bank issued. A used row keeps the assertion and what the customer was shown.
CREATE TABLE IF NOT EXISTS passkey_challenges (
  challenge TEXT PRIMARY KEY, purpose TEXT NOT NULL, hash TEXT, expires_at TEXT NOT NULL,
  used_at TEXT, subject_id TEXT, assertion TEXT, shown TEXT
);
`;

export function openDb(path: string): Db {
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.exec(SCHEMA);
  return db;
}
