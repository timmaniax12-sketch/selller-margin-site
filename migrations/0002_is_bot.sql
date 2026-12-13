-- Human-visitor only analytics (is_bot)
-- track.js no longer stores bot / crawler / data-center requests at all.
-- This column marks already-stored historical rows that were not people.
-- /api/admin/analytics and /api/views count only rows with is_bot = 0.

ALTER TABLE analytics_events ADD COLUMN is_bot INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_events_human_created
  ON analytics_events(event_type, created_at)
  WHERE is_bot = 0;
