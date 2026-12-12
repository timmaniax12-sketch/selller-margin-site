CREATE TABLE IF NOT EXISTS analytics_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_type TEXT NOT NULL,
  path TEXT NOT NULL,
  title TEXT,
  category TEXT,
  query TEXT,
  target TEXT,
  referrer_host TEXT,
  device TEXT,
  country TEXT,
  region TEXT,
  visitor_id TEXT NOT NULL,
  session_id TEXT NOT NULL,
  duration_seconds INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
);
CREATE INDEX IF NOT EXISTS idx_events_created ON analytics_events(created_at);
CREATE INDEX IF NOT EXISTS idx_events_type_created ON analytics_events(event_type, created_at);
CREATE INDEX IF NOT EXISTS idx_events_path_created ON analytics_events(path, created_at);
CREATE INDEX IF NOT EXISTS idx_events_visitor_created ON analytics_events(visitor_id, created_at);
