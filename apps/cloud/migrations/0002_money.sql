ALTER TABLE payments ADD COLUMN subscription_id TEXT;

CREATE TABLE stripe_state (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  last_read INTEGER NOT NULL DEFAULT 0 CHECK (last_read >= 0),
  compared_day INTEGER NOT NULL DEFAULT 0 CHECK (compared_day >= 0),
  portal_id TEXT
);

INSERT INTO stripe_state (id) VALUES (1);

CREATE TABLE unsettled (
  kind TEXT NOT NULL CHECK (kind IN ('payment', 'plan')),
  id TEXT NOT NULL,
  PRIMARY KEY (kind, id)
) WITHOUT ROWID;

CREATE INDEX wallets_with_open_jobs ON wallets (account_id) WHERE json_array_length(state, '$.holds') > 0;
CREATE INDEX orders_by_account ON orders (account_id, created_at);
CREATE INDEX attention_waiting ON attention (at) WHERE seen_at IS NULL;
