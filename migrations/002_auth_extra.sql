CREATE TABLE IF NOT EXISTS e2_login_throttle(
  username TEXT PRIMARY KEY,
  fails INTEGER NOT NULL DEFAULT 0,
  last_at TEXT
);
CREATE TABLE IF NOT EXISTS e2_reset_tokens(
  token_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL,
  subject_id INTEGER NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
