CREATE TABLE voice_sentences (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  sentence TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE voices (
  id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts (id),
  name TEXT NOT NULL,
  language TEXT NOT NULL DEFAULT 'en',
  provider_voice_id TEXT NOT NULL UNIQUE,
  sentence_id TEXT NOT NULL UNIQUE,
  consent_sentence TEXT NOT NULL,
  consent_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  removed_at INTEGER,
  provider_gone_at INTEGER,
  CHECK (provider_gone_at IS NULL OR removed_at IS NOT NULL)
);

CREATE TABLE voice_copies (
  id TEXT PRIMARY KEY,
  provider_voice_id TEXT NOT NULL,
  asked_at INTEGER NOT NULL
);

CREATE INDEX voice_copies_by_time ON voice_copies (asked_at);
CREATE INDEX voice_sentences_by_account ON voice_sentences (account_id);
CREATE INDEX voice_sentences_by_end ON voice_sentences (expires_at);
CREATE INDEX voices_by_account ON voices (account_id, created_at) WHERE removed_at IS NULL;
CREATE INDEX voices_by_age ON voices (created_at) WHERE removed_at IS NULL;
CREATE INDEX voices_to_delete ON voices (removed_at) WHERE removed_at IS NOT NULL AND provider_gone_at IS NULL;
