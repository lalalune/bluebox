CREATE TABLE key_codes (
  code_hash TEXT PRIMARY KEY,
  project_id TEXT NOT NULL UNIQUE REFERENCES projects (id),
  name TEXT NOT NULL,
  proof_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
