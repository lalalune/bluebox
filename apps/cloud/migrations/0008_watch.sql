CREATE TABLE watch (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  looked_at INTEGER NOT NULL DEFAULT 0 CHECK (looked_at >= 0),
  mailed_at INTEGER NOT NULL DEFAULT 0 CHECK (mailed_at >= 0),
  report_day INTEGER NOT NULL DEFAULT 0 CHECK (report_day >= 0),
  books_day INTEGER NOT NULL DEFAULT 0 CHECK (books_day >= 0),
  backup_day INTEGER NOT NULL DEFAULT 0 CHECK (backup_day >= 0),
  backup_at INTEGER NOT NULL DEFAULT 0 CHECK (backup_at >= 0)
);

INSERT INTO watch (id) VALUES (1);

CREATE TABLE day_totals (
  day INTEGER PRIMARY KEY,
  total INTEGER NOT NULL CHECK (total >= 0)
);

ALTER TABLE attention ADD COLUMN mailed_at INTEGER;

CREATE INDEX wallet_lines_by_time ON wallet_lines (at);
