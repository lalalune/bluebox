CREATE TABLE line (
  email TEXT PRIMARY KEY,
  joined_at INTEGER NOT NULL,
  let_in_at INTEGER,
  mailed_at INTEGER,
  leave_hash TEXT UNIQUE,
  CHECK (mailed_at IS NULL OR let_in_at IS NOT NULL)
);

CREATE INDEX line_waiting ON line (joined_at) WHERE let_in_at IS NULL;
CREATE INDEX line_to_mail ON line (let_in_at) WHERE let_in_at IS NOT NULL AND mailed_at IS NULL;

ALTER TABLE accounts ADD COLUMN agreed_version INTEGER NOT NULL DEFAULT 0 CHECK (agreed_version >= 0);
ALTER TABLE accounts ADD COLUMN agreed_at INTEGER;
