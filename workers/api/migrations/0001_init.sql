-- Phase 2 Cloudflare D1 (SQLite) initial schema for Radar Conciertos.
-- Designed to support:
--   1. Multi-device profile/taste backups (`users`, `profile_snapshots`)
--   2. Shareable Radar links & friend taste comparison (`shared_radars`, `friendships`)
--   3. Collaborative concert plans ("quién se apunta a qué bolo") (`event_plans`)

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  handle TEXT UNIQUE NOT NULL,
  display_name TEXT NOT NULL,
  home_city TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS profile_snapshots (
  user_id TEXT NOT NULL,
  slot TEXT NOT NULL DEFAULT 'main',
  schema_version INTEGER NOT NULL DEFAULT 3,
  payload_json TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, slot),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS shared_radars (
  share_code TEXT PRIMARY KEY,
  owner_user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  visibility TEXT NOT NULL DEFAULT 'unlisted' CHECK (visibility IN ('unlisted', 'friends', 'public')),
  -- Compact taste summary (idol/love/like artist keys + top tags + interested event IDs)
  summary_json TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS friendships (
  user_a_id TEXT NOT NULL,
  user_b_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'blocked')),
  requested_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_a_id, user_b_id),
  CHECK (user_a_id < user_b_id),
  FOREIGN KEY (user_a_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (user_b_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS event_plans (
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  event_date TEXT NOT NULL,
  intent TEXT NOT NULL CHECK (intent IN ('interested', 'attended', 'passed')),
  note TEXT,
  visibility TEXT NOT NULL DEFAULT 'friends' CHECK (visibility IN ('private', 'friends')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  PRIMARY KEY (user_id, event_id),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_shared_radars_owner ON shared_radars(owner_user_id);
CREATE INDEX IF NOT EXISTS idx_event_plans_event_date ON event_plans(event_date, intent);
CREATE INDEX IF NOT EXISTS idx_event_plans_event_id ON event_plans(event_id);
