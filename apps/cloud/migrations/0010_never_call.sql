CREATE TABLE never_call (
  number_hash TEXT PRIMARY KEY,
  added_at INTEGER NOT NULL,
  by_owner INTEGER NOT NULL DEFAULT 0 CHECK (by_owner IN (0, 1))
) WITHOUT ROWID;
