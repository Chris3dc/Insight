CREATE TABLE IF NOT EXISTS branches (
  id BIGSERIAL PRIMARY KEY,
  project_id BIGINT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  remote_name TEXT NOT NULL DEFAULT 'origin',
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  last_scanned_at TIMESTAMPTZ,
  last_scanned_sha TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, name)
);

CREATE TABLE IF NOT EXISTS branch_commit_refs (
  id BIGSERIAL PRIMARY KEY,
  branch_id BIGINT NOT NULL REFERENCES branches(id) ON DELETE CASCADE,
  project_id BIGINT NOT NULL,
  sha TEXT NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_id, sha),
  FOREIGN KEY (project_id, sha) REFERENCES commit_events(project_id, sha) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_branches_project_id ON branches(project_id);
CREATE INDEX IF NOT EXISTS idx_branches_project_name ON branches(project_id, name);
CREATE INDEX IF NOT EXISTS idx_branch_commit_refs_branch_id ON branch_commit_refs(branch_id);
CREATE INDEX IF NOT EXISTS idx_branch_commit_refs_project_sha ON branch_commit_refs(project_id, sha);
