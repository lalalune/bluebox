ALTER TABLE desk ADD COLUMN calls_open INTEGER NOT NULL DEFAULT 0 CHECK (calls_open IN (0, 1));

DROP TRIGGER a_job_needs_an_open_desk;

CREATE TRIGGER a_job_needs_an_open_desk BEFORE INSERT ON wallet_lines WHEN NEW.kind = 'hold'
BEGIN
  SELECT CASE
    WHEN desk.stopped = 1 THEN RAISE(ABORT, 'desk:STOPPED')
    WHEN NEW.service = 'Speaking' AND desk.speaking_open = 0 THEN RAISE(ABORT, 'desk:NOT_OPEN')
    WHEN NEW.service = 'Listening' AND desk.listening_open = 0 THEN RAISE(ABORT, 'desk:NOT_OPEN')
    WHEN NEW.service = 'Calls' AND desk.calls_open = 0 THEN RAISE(ABORT, 'desk:NOT_OPEN')
    WHEN NEW.day < desk.day THEN RAISE(ABORT, 'desk:HOUSE_LIMIT')
    WHEN (CASE WHEN desk.day = NEW.day THEN desk.day_total ELSE 0 END) + NEW.amount > desk.day_limit
      THEN RAISE(ABORT, 'desk:HOUSE_LIMIT')
  END
  FROM desk WHERE id = 1;
  UPDATE desk SET
    day_total = (CASE WHEN day = NEW.day THEN day_total ELSE 0 END) + NEW.amount,
    day = NEW.day
  WHERE id = 1;
END;

CREATE TABLE call_time (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id),
  free_left INTEGER NOT NULL CHECK (free_left >= 0),
  free_used INTEGER NOT NULL DEFAULT 0 CHECK (free_used >= 0),
  granted_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE calls (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  project_id TEXT NOT NULL,
  number TEXT NOT NULL,
  task TEXT NOT NULL,
  voice TEXT NOT NULL,
  voice_name TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('starting', 'ringing', 'talking', 'done', 'failed')),
  secret TEXT NOT NULL,
  carrier_id TEXT,
  free_held INTEGER NOT NULL DEFAULT 0 CHECK (free_held >= 0),
  paid_held INTEGER NOT NULL DEFAULT 0 CHECK (paid_held >= 0),
  hold_id INTEGER,
  hold_amount INTEGER NOT NULL DEFAULT 0 CHECK (hold_amount >= 0),
  hold_day INTEGER NOT NULL DEFAULT 0,
  seconds INTEGER NOT NULL DEFAULT 0 CHECK (seconds >= 0),
  free_used INTEGER NOT NULL DEFAULT 0 CHECK (free_used >= 0),
  charged INTEGER NOT NULL DEFAULT 0 CHECK (charged >= 0),
  result TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  ended_at INTEGER,
  recording_id TEXT
) WITHOUT ROWID;

CREATE UNIQUE INDEX one_call_at_a_time ON calls (account_id) WHERE status IN ('starting', 'ringing', 'talking');
CREATE INDEX calls_by_account ON calls (account_id, created_at);
CREATE INDEX calls_still_running ON calls (created_at) WHERE status IN ('starting', 'ringing', 'talking');

CREATE TABLE call_turns (
  call_id TEXT NOT NULL REFERENCES calls (id),
  turn INTEGER NOT NULL CHECK (turn >= 0),
  who TEXT NOT NULL CHECK (who IN ('bluebox', 'them')),
  words TEXT NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (call_id, turn)
) WITHOUT ROWID;

CREATE TABLE voice_demos (
  id TEXT PRIMARY KEY,
  provider_id TEXT NOT NULL,
  made_at INTEGER NOT NULL,
  answers INTEGER NOT NULL DEFAULT 0 CHECK (answers >= 0),
  said TEXT NOT NULL DEFAULT ''
) WITHOUT ROWID;

CREATE INDEX voice_demos_by_age ON voice_demos (made_at);
