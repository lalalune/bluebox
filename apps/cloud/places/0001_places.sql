CREATE TABLE list (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  release TEXT NOT NULL,
  loaded_at INTEGER NOT NULL
);

CREATE TABLE states (
  code TEXT PRIMARY KEY CHECK (length(code) = 2),
  name TEXT NOT NULL
) WITHOUT ROWID;

INSERT INTO states (code, name) VALUES
  ('AL', 'Alabama'), ('AK', 'Alaska'), ('AZ', 'Arizona'), ('AR', 'Arkansas'), ('CA', 'California'), ('CO', 'Colorado'),
  ('CT', 'Connecticut'), ('DE', 'Delaware'), ('DC', 'District of Columbia'), ('FL', 'Florida'), ('GA', 'Georgia'),
  ('HI', 'Hawaii'), ('ID', 'Idaho'), ('IL', 'Illinois'), ('IN', 'Indiana'), ('IA', 'Iowa'), ('KS', 'Kansas'),
  ('KY', 'Kentucky'), ('LA', 'Louisiana'), ('ME', 'Maine'), ('MD', 'Maryland'), ('MA', 'Massachusetts'), ('MI', 'Michigan'),
  ('MN', 'Minnesota'), ('MS', 'Mississippi'), ('MO', 'Missouri'), ('MT', 'Montana'), ('NE', 'Nebraska'), ('NV', 'Nevada'),
  ('NH', 'New Hampshire'), ('NJ', 'New Jersey'), ('NM', 'New Mexico'), ('NY', 'New York'), ('NC', 'North Carolina'),
  ('ND', 'North Dakota'), ('OH', 'Ohio'), ('OK', 'Oklahoma'), ('OR', 'Oregon'), ('PA', 'Pennsylvania'), ('RI', 'Rhode Island'),
  ('SC', 'South Carolina'), ('SD', 'South Dakota'), ('TN', 'Tennessee'), ('TX', 'Texas'), ('UT', 'Utah'), ('VT', 'Vermont'),
  ('VA', 'Virginia'), ('WA', 'Washington'), ('WV', 'West Virginia'), ('WI', 'Wisconsin'), ('WY', 'Wyoming');

CREATE TABLE areas (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  said TEXT NOT NULL,
  town TEXT NOT NULL,
  state TEXT NOT NULL REFERENCES states (code),
  is_town INTEGER NOT NULL CHECK (is_town IN (0, 1)),
  size INTEGER NOT NULL CHECK (size >= 0),
  lat REAL NOT NULL,
  lon REAL NOT NULL
);

CREATE TABLE area_keys (
  key TEXT NOT NULL,
  area INTEGER NOT NULL REFERENCES areas (id),
  PRIMARY KEY (key, area)
) WITHOUT ROWID;

CREATE TABLE area_slips (
  slip TEXT NOT NULL,
  key TEXT NOT NULL,
  PRIMARY KEY (slip, key)
) WITHOUT ROWID;

CREATE TABLE letters (at INTEGER PRIMARY KEY);

INSERT INTO letters (at) VALUES
  (1), (2), (3), (4), (5), (6), (7), (8), (9), (10), (11), (12), (13), (14), (15), (16), (17), (18),
  (19), (20), (21), (22), (23), (24), (25), (26), (27), (28), (29), (30), (31), (32), (33), (34), (35), (36),
  (37), (38), (39), (40), (41), (42), (43), (44), (45), (46), (47), (48), (49), (50), (51), (52), (53), (54),
  (55), (56), (57), (58), (59), (60), (61), (62), (63), (64), (65), (66), (67), (68), (69), (70), (71), (72),
  (73), (74), (75), (76), (77), (78), (79), (80), (81);

CREATE TRIGGER areas_are_known AFTER INSERT ON areas BEGIN
  INSERT INTO area_keys (key, area) VALUES (replace(new.said, ' ', ''), new.id);
END;

CREATE TRIGGER towns_are_known_with_a_slip AFTER INSERT ON areas WHEN new.is_town = 1 AND new.said GLOB '*[a-z]*' AND length(new.said) BETWEEN 4 AND 30 BEGIN
  INSERT OR IGNORE INTO area_slips (slip, key) VALUES (replace(new.said, ' ', ''), replace(new.said, ' ', ''));
  INSERT OR IGNORE INTO area_slips (slip, key)
  SELECT substr(key, 1, at - 1) || substr(key, at + 1), key
  FROM (SELECT replace(new.said, ' ', '') AS key) JOIN letters ON at <= length(key);
  INSERT OR IGNORE INTO area_slips (slip, key)
  SELECT replace(substr(new.said, 1, at - 1), ' ', ''), replace(new.said, ' ', '')
  FROM letters WHERE at > 5 AND substr(new.said, at, 1) = ' ';
END;

CREATE TABLE places (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  said TEXT NOT NULL,
  kind TEXT NOT NULL,
  street TEXT NOT NULL,
  town TEXT NOT NULL,
  state TEXT NOT NULL REFERENCES states (code),
  phone TEXT NOT NULL CHECK (length(phone) = 12 AND phone GLOB '+1[2-9]*'),
  sure INTEGER NOT NULL CHECK (sure BETWEEN 50 AND 100),
  lat REAL NOT NULL,
  lon REAL NOT NULL
);

CREATE VIRTUAL TABLE place_words USING fts5 (said, tight, kind, street, cell, content = '', tokenize = 'porter unicode61 remove_diacritics 2');

CREATE TRIGGER places_are_searchable AFTER INSERT ON places BEGIN
  INSERT INTO place_words (rowid, said, tight, kind, street, cell)
  SELECT new.id, new.said, group_concat(replace(substr(new.said, 1, at - 1), ' ', ''), ' '), new.kind, new.street,
    'c' || CAST((new.lat + 90) * 10 AS INTEGER) || 'x' || CAST((new.lon + 180) * 10 AS INTEGER)
  FROM letters WHERE at <= length(new.said) + 1 AND substr(new.said || ' ', at, 1) = ' ';
END;

CREATE TABLE words (
  word TEXT PRIMARY KEY,
  uses INTEGER NOT NULL,
  is_kind INTEGER NOT NULL CHECK (is_kind IN (0, 1))
) WITHOUT ROWID;

CREATE TABLE word_slips (
  slip TEXT NOT NULL,
  word TEXT NOT NULL,
  PRIMARY KEY (slip, word)
) WITHOUT ROWID;

CREATE TRIGGER words_are_known_with_a_slip AFTER INSERT ON words WHEN new.word GLOB '*[a-z]*' AND length(new.word) BETWEEN 4 AND 30 BEGIN
  INSERT OR IGNORE INTO word_slips (slip, word) VALUES (new.word, new.word);
  INSERT OR IGNORE INTO word_slips (slip, word)
  SELECT substr(new.word, 1, at - 1) || substr(new.word, at + 1), new.word FROM letters WHERE at <= length(new.word);
END;
