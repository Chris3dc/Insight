CREATE TABLE IF NOT EXISTS projects (
  id BIGSERIAL PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  repo_url TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS commit_events (
  id BIGSERIAL PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  sha TEXT NOT NULL,
  author_name TEXT NOT NULL,
  author_email TEXT NOT NULL,
  authored_at TIMESTAMPTZ NOT NULL,
  message TEXT NOT NULL,
  files_changed INT NOT NULL DEFAULT 0,
  additions INT NOT NULL DEFAULT 0,
  deletions INT NOT NULL DEFAULT 0,
  is_merge BOOLEAN NOT NULL DEFAULT FALSE,
  ingested_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, sha)
);

CREATE INDEX IF NOT EXISTS idx_commit_events_authored_at ON commit_events(authored_at DESC);
CREATE INDEX IF NOT EXISTS idx_commit_events_author_email ON commit_events(author_email);
CREATE INDEX IF NOT EXISTS idx_commit_events_project_id ON commit_events(project_id);
