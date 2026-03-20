ALTER TABLE collector_triggers
  ADD COLUMN IF NOT EXISTS attempt_count INT NOT NULL DEFAULT 0;

ALTER TABLE collector_triggers
  ADD COLUMN IF NOT EXISTS next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

CREATE INDEX IF NOT EXISTS idx_collector_triggers_status_next_attempt
  ON collector_triggers(status, next_attempt_at, created_at);

