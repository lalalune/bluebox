CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  closed_at INTEGER
);

CREATE TABLE sign_in_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  tries INTEGER NOT NULL DEFAULT 0 CHECK (tries BETWEEN 0 AND 5),
  used_at INTEGER,
  expires_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL,
  public_key TEXT NOT NULL,
  sign_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  removed_at INTEGER
);

CREATE TABLE passkey_challenges (
  hash TEXT PRIMARY KEY,
  account_id TEXT REFERENCES accounts (id),
  expires_at INTEGER NOT NULL
);

CREATE TABLE projects (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE api_keys (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  name TEXT NOT NULL,
  hash TEXT NOT NULL UNIQUE,
  last_four TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  used_at INTEGER,
  removed_at INTEGER
);

CREATE TABLE links (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects (id),
  name TEXT NOT NULL,
  code_hash TEXT UNIQUE,
  code_expires_at INTEGER,
  key_hash TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  removed_at INTEGER
);

CREATE TABLE tries (
  what TEXT NOT NULL,
  window INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 1 CHECK (count > 0),
  PRIMARY KEY (what, window)
) WITHOUT ROWID;

CREATE TABLE desk (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  stopped INTEGER NOT NULL DEFAULT 0 CHECK (stopped IN (0, 1)),
  signups_open INTEGER NOT NULL DEFAULT 0 CHECK (signups_open IN (0, 1)),
  links_open INTEGER NOT NULL DEFAULT 0 CHECK (links_open IN (0, 1)),
  speaking_open INTEGER NOT NULL DEFAULT 0 CHECK (speaking_open IN (0, 1)),
  listening_open INTEGER NOT NULL DEFAULT 0 CHECK (listening_open IN (0, 1)),
  day INTEGER NOT NULL DEFAULT 0 CHECK (day >= 0),
  day_total INTEGER NOT NULL DEFAULT 0 CHECK (day_total >= 0),
  day_limit INTEGER NOT NULL DEFAULT 200000000 CHECK (day_limit >= 0)
);

INSERT INTO desk (id) VALUES (1);

CREATE TABLE wallets (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id),
  state TEXT NOT NULL,
  seq INTEGER NOT NULL CHECK (seq > 0)
);

CREATE TABLE wallet_lines (
  account_id TEXT NOT NULL REFERENCES accounts (id),
  seq INTEGER NOT NULL CHECK (seq > 0),
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'hold', 'finish', 'release', 'setting')),
  at INTEGER NOT NULL,
  day INTEGER NOT NULL,
  amount INTEGER NOT NULL DEFAULT 0,
  hold_id INTEGER,
  unspent INTEGER NOT NULL DEFAULT 0 CHECK (unspent >= 0),
  service TEXT CHECK (service IN ('Speaking', 'Listening', 'Calls')),
  meter TEXT CHECK (meter IN ('SpokenLetters', 'HeardSeconds', 'ThoughtTokens', 'CallSeconds')),
  units INTEGER NOT NULL DEFAULT 0 CHECK (units >= 0),
  project_id TEXT,
  payment_id TEXT,
  PRIMARY KEY (account_id, seq),
  CHECK (kind <> 'hold' OR (hold_id IS NOT NULL AND service IS NOT NULL AND amount > 0)),
  CHECK (kind NOT IN ('finish', 'release') OR hold_id IS NOT NULL),
  CHECK (kind <> 'finish' OR amount >= 0)
) WITHOUT ROWID;

CREATE UNIQUE INDEX a_job_starts_once ON wallet_lines (account_id, hold_id) WHERE kind = 'hold';
CREATE UNIQUE INDEX a_job_ends_once ON wallet_lines (account_id, hold_id) WHERE kind IN ('finish', 'release');

CREATE TRIGGER a_job_needs_an_open_desk BEFORE INSERT ON wallet_lines WHEN NEW.kind = 'hold'
BEGIN
  SELECT CASE
    WHEN desk.stopped = 1 THEN RAISE(ABORT, 'desk:STOPPED')
    WHEN NEW.service = 'Speaking' AND desk.speaking_open = 0 THEN RAISE(ABORT, 'desk:NOT_OPEN')
    WHEN NEW.service = 'Listening' AND desk.listening_open = 0 THEN RAISE(ABORT, 'desk:NOT_OPEN')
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

CREATE TRIGGER an_ended_job_gives_the_rest_back AFTER INSERT ON wallet_lines
WHEN NEW.kind IN ('finish', 'release') AND NEW.unspent > 0
BEGIN
  UPDATE desk SET day_total = MAX(0, day_total - NEW.unspent)
  WHERE id = 1 AND day = NEW.day;
END;

CREATE TABLE customers (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id),
  stripe_id TEXT NOT NULL UNIQUE
);

CREATE TABLE orders (
  session_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  item TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  item TEXT NOT NULL,
  charged INTEGER NOT NULL CHECK (charged > 0),
  currency TEXT NOT NULL,
  returned INTEGER NOT NULL DEFAULT 0 CHECK (returned >= 0),
  disputed INTEGER NOT NULL DEFAULT 0 CHECK (disputed IN (0, 1)),
  paid_until INTEGER,
  as_of INTEGER NOT NULL
);

CREATE TABLE plans (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id),
  item TEXT NOT NULL CHECK (item IN ('Link', 'Starter', 'Creator', 'Studio')),
  subscription_id TEXT NOT NULL UNIQUE,
  paid_until INTEGER NOT NULL DEFAULT 0,
  ending INTEGER NOT NULL DEFAULT 0 CHECK (ending IN (0, 1)),
  as_of INTEGER NOT NULL
);

CREATE TABLE stripe_events (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  received_at INTEGER NOT NULL,
  done_at INTEGER
);

CREATE TABLE attention (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  what TEXT NOT NULL,
  seen_at INTEGER
);

CREATE INDEX sessions_by_account ON sessions (account_id);
CREATE INDEX projects_by_account ON projects (account_id);
CREATE INDEX keys_by_project ON api_keys (project_id);
CREATE INDEX links_by_project ON links (project_id);
CREATE INDEX payments_by_account ON payments (account_id);
