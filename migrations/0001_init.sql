-- Cloudflare D1 Schema for QR Studio Dynamic QR & Analytics

CREATE TABLE IF NOT EXISTS dynamic_qrs (
  id TEXT PRIMARY KEY,
  manage_token_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  destination_url TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  scan_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS dynamic_daily_stats (
  qr_id TEXT NOT NULL,
  day TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (qr_id, day),
  FOREIGN KEY (qr_id) REFERENCES dynamic_qrs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS dynamic_recent_scans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  qr_id TEXT NOT NULL,
  ts INTEGER NOT NULL,
  device TEXT NOT NULL,
  FOREIGN KEY (qr_id) REFERENCES dynamic_qrs(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_recent_scans_qr_ts ON dynamic_recent_scans(qr_id, ts DESC, id DESC);
