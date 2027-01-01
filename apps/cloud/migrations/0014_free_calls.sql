CREATE TABLE free_calls (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  mail_mark TEXT NOT NULL,
  mac_mark TEXT NOT NULL,
  day INTEGER NOT NULL,
  ready_at INTEGER NOT NULL CHECK (ready_at > 0),
  line_at INTEGER NOT NULL DEFAULT 0 CHECK (line_at >= 0),
  words_at INTEGER NOT NULL DEFAULT 0 CHECK (words_at >= 0),
  settled_at INTEGER NOT NULL DEFAULT 0 CHECK (settled_at >= 0),
  reached INTEGER NOT NULL DEFAULT 0 CHECK (reached IN (0, 1)),
  spent INTEGER NOT NULL DEFAULT 0 CHECK (spent >= 0),
  held INTEGER NOT NULL DEFAULT 0 CHECK (held >= 0),
  CHECK (spent + held <= 250000),
  CHECK (reached = 0 OR (settled_at > 0 AND words_at > 0)),
  CHECK (words_at = 0 OR line_at > 0)
);

CREATE UNIQUE INDEX one_free_call_for_an_address ON free_calls (mail_mark) WHERE settled_at = 0;
CREATE UNIQUE INDEX one_free_call_for_a_mac ON free_calls (mac_mark) WHERE settled_at = 0;
CREATE INDEX free_calls_by_account ON free_calls (account_id);
CREATE INDEX free_calls_by_address ON free_calls (mail_mark);
CREATE INDEX free_calls_by_mac ON free_calls (mac_mark);
CREATE INDEX free_calls_by_day ON free_calls (day);

CREATE TABLE free_work (
  id INTEGER PRIMARY KEY,
  call_id TEXT NOT NULL REFERENCES free_calls (id),
  at INTEGER NOT NULL,
  meter TEXT NOT NULL CHECK (meter IN ('SpokenLetters', 'HeardSeconds', 'ThoughtTokens')),
  units INTEGER NOT NULL CHECK (units >= 0),
  cost INTEGER NOT NULL CHECK (cost >= 0),
  dropped INTEGER NOT NULL DEFAULT 0 CHECK (dropped IN (0, 1))
);

CREATE INDEX free_work_by_time ON free_work (at);

ALTER TABLE desk ADD COLUMN free_open INTEGER NOT NULL DEFAULT 0 CHECK (free_open IN (0, 1));
ALTER TABLE desk ADD COLUMN free_limit INTEGER NOT NULL DEFAULT 10000000 CHECK (free_limit >= 0);
