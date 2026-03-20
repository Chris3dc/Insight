WITH ranked AS (
  SELECT
    id,
    repo_url,
    MAX(id) OVER (PARTITION BY repo_url) AS keep_id
  FROM projects
  WHERE repo_url IS NOT NULL
),
mapping AS (
  SELECT id AS drop_id, keep_id
  FROM ranked
  WHERE id <> keep_id
)
INSERT INTO commit_events (
  project_id,
  sha,
  author_name,
  author_email,
  authored_at,
  message,
  files_changed,
  additions,
  deletions,
  is_merge
)
SELECT
  m.keep_id,
  ce.sha,
  ce.author_name,
  ce.author_email,
  ce.authored_at,
  ce.message,
  ce.files_changed,
  ce.additions,
  ce.deletions,
  ce.is_merge
FROM commit_events ce
JOIN mapping m ON m.drop_id = ce.project_id
ON CONFLICT (project_id, sha) DO NOTHING;

WITH ranked AS (
  SELECT
    id,
    repo_url,
    MAX(id) OVER (PARTITION BY repo_url) AS keep_id
  FROM projects
  WHERE repo_url IS NOT NULL
),
mapping AS (
  SELECT id AS drop_id, keep_id
  FROM ranked
  WHERE id <> keep_id
)
INSERT INTO branches (
  project_id,
  name,
  remote_name,
  last_seen_at,
  last_scanned_at,
  last_scanned_sha,
  created_at
)
SELECT
  m.keep_id,
  b.name,
  b.remote_name,
  b.last_seen_at,
  b.last_scanned_at,
  b.last_scanned_sha,
  b.created_at
FROM branches b
JOIN mapping m ON m.drop_id = b.project_id
ON CONFLICT (project_id, name) DO UPDATE
SET
  remote_name = EXCLUDED.remote_name,
  last_seen_at = CASE
    WHEN branches.last_seen_at >= EXCLUDED.last_seen_at THEN branches.last_seen_at
    ELSE EXCLUDED.last_seen_at
  END,
  last_scanned_at = CASE
    WHEN branches.last_scanned_at IS NULL THEN EXCLUDED.last_scanned_at
    WHEN EXCLUDED.last_scanned_at IS NULL THEN branches.last_scanned_at
    WHEN branches.last_scanned_at >= EXCLUDED.last_scanned_at THEN branches.last_scanned_at
    ELSE EXCLUDED.last_scanned_at
  END,
  last_scanned_sha = COALESCE(EXCLUDED.last_scanned_sha, branches.last_scanned_sha);

WITH ranked AS (
  SELECT
    id,
    repo_url,
    MAX(id) OVER (PARTITION BY repo_url) AS keep_id
  FROM projects
  WHERE repo_url IS NOT NULL
),
mapping AS (
  SELECT id AS drop_id, keep_id
  FROM ranked
  WHERE id <> keep_id
)
INSERT INTO branch_commit_refs (
  branch_id,
  project_id,
  sha,
  first_seen_at
)
SELECT
  kb.id AS branch_id,
  m.keep_id AS project_id,
  bcr.sha,
  bcr.first_seen_at
FROM branch_commit_refs bcr
JOIN branches ob ON ob.id = bcr.branch_id
JOIN mapping m ON m.drop_id = ob.project_id
JOIN branches kb ON kb.project_id = m.keep_id AND kb.name = ob.name
ON CONFLICT (branch_id, sha) DO NOTHING;

WITH ranked AS (
  SELECT
    id,
    repo_url,
    MAX(id) OVER (PARTITION BY repo_url) AS keep_id
  FROM projects
  WHERE repo_url IS NOT NULL
),
mapping AS (
  SELECT id AS drop_id, keep_id
  FROM ranked
  WHERE id <> keep_id
)
DELETE FROM projects p
USING mapping m
WHERE p.id = m.drop_id;

CREATE UNIQUE INDEX IF NOT EXISTS ux_projects_repo_url
  ON projects(repo_url)
  WHERE repo_url IS NOT NULL;

