CREATE TABLE voice_samples (
  provider_voice_id TEXT NOT NULL,
  words TEXT NOT NULL,
  sound BLOB NOT NULL,
  made_at INTEGER NOT NULL,
  PRIMARY KEY (provider_voice_id, words)
);
