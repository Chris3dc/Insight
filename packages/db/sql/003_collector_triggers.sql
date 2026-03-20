CREATE TABLE IF NOT EXISTS collector_triggers (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  project_key TEXT,
  repo_url TEXT NOT NULL,
  branch TEXT,
  event_name TEXT,
  payload JSONB,
  status TEXT NOT NULL DEFAULT 'pending',
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_collector_triggers_status_created_at
  ON collector_triggers(status, created_at);

