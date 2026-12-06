-- Several championships, each with classes. A class lists the car models that race in it; a run is in the class whose list has its car.
CREATE TABLE championships (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at INTEGER NOT NULL
);
INSERT INTO championships (id, name, created_at) VALUES ('ch_main', 'Championship', 0);

CREATE TABLE classes (
  id TEXT PRIMARY KEY,
  championship_id TEXT NOT NULL REFERENCES championships(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  -- JSON array of { name, insurance } : the car models of the class and what insuring one costs (free text, empty for none).
  cars TEXT NOT NULL DEFAULT '[]',
  position INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX classes_championship ON classes(championship_id);

-- The championship an event scores in, and the one a hand-entered event belongs to.
ALTER TABLE races ADD COLUMN championship_id TEXT NOT NULL DEFAULT 'ch_main';
ALTER TABLE championship_events ADD COLUMN championship_id TEXT NOT NULL DEFAULT 'ch_main';
