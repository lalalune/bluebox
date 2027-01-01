CREATE TABLE waste (
  account_id TEXT PRIMARY KEY REFERENCES accounts (id),
  day INTEGER NOT NULL,
  today INTEGER NOT NULL DEFAULT 0 CHECK (today >= 0),
  since_pause INTEGER NOT NULL DEFAULT 0 CHECK (since_pause >= 0),
  pauses INTEGER NOT NULL DEFAULT 0 CHECK (pauses >= 0),
  paused_until INTEGER NOT NULL DEFAULT 0 CHECK (paused_until >= 0)
);

ALTER TABLE wallet_lines ADD COLUMN dropped INTEGER NOT NULL DEFAULT 0 CHECK (dropped IN (0, 1));

DROP TRIGGER a_finished_job_gives_the_rest_back;

CREATE TRIGGER an_ended_job_leaves_only_its_cost AFTER INSERT ON wallet_lines
WHEN NEW.kind IN ('finish', 'release') AND NEW.unspent > 0
BEGIN
  UPDATE desk SET day_total = MAX(0, day_total - NEW.unspent)
  WHERE id = 1 AND day = NEW.day;
END;
