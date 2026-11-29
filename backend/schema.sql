-- PostgreSQL schema for the SortRight backend (used by store-pg.js; store-pg also creates it automatically).
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL DEFAULT '', ward TEXT NOT NULL,
  streak_count INT NOT NULL DEFAULT 0, streak_last TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS drops (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), t BIGINT NOT NULL,
  item_id TEXT, bin_id TEXT, ward TEXT, ok BOOLEAN NOT NULL, reasons JSONB NOT NULL DEFAULT '[]',
  pts INT NOT NULL DEFAULT 0, hash TEXT, distance INT, spot TEXT
);
ALTER TABLE drops ADD COLUMN IF NOT EXISTS spot TEXT;  -- for databases created before spot checks existed
CREATE INDEX IF NOT EXISTS drops_user_t ON drops (user_id, t);
CREATE TABLE IF NOT EXISTS reports (
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL, type TEXT NOT NULL, ward TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', landmark TEXT NOT NULL DEFAULT '', loc JSONB, photo TEXT, image_hash TEXT,
  status TEXT NOT NULL, assignee TEXT, admin_note TEXT NOT NULL DEFAULT '',
  supporters INT NOT NULL DEFAULT 1, supported_by JSONB NOT NULL DEFAULT '[]',
  created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL, history JSONB NOT NULL DEFAULT '[]'
);
CREATE INDEX IF NOT EXISTS reports_status ON reports (status);
CREATE SEQUENCE IF NOT EXISTS report_seq START 106;
CREATE TABLE IF NOT EXISTS daily_stats (
  date TEXT NOT NULL, ward TEXT NOT NULL, attempts INT NOT NULL DEFAULT 0, ok INT NOT NULL DEFAULT 0,
  PRIMARY KEY (date, ward)
);
CREATE TABLE IF NOT EXISTS quiz_answers (
  user_id TEXT NOT NULL, day TEXT NOT NULL, qid TEXT NOT NULL, choice INT NOT NULL, correct BOOLEAN NOT NULL,
  PRIMARY KEY (user_id, day, qid)
);
CREATE TABLE IF NOT EXISTS ledger (
  id BIGSERIAL PRIMARY KEY, user_id TEXT NOT NULL, t BIGINT NOT NULL, kind TEXT NOT NULL, pts INT NOT NULL
);
