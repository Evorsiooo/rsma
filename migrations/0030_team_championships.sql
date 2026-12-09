-- Which championships a team takes part in. Existing teams join the default championship and every championship that already has a team event.
CREATE TABLE team_championships (
  team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  championship_id TEXT NOT NULL REFERENCES championships (id) ON DELETE CASCADE,
  PRIMARY KEY (team_id, championship_id)
);
INSERT INTO team_championships (team_id, championship_id)
  SELECT t.id, c.id FROM teams t, championships c
  WHERE c.id = 'ch_main' OR c.id IN (SELECT championship_id FROM races WHERE entry_type = 'teams');

-- A team owner asks for the team to join another championship; an admin approves or denies.
CREATE TABLE team_join_requests (
  team_id TEXT NOT NULL REFERENCES teams (id) ON DELETE CASCADE,
  championship_id TEXT NOT NULL REFERENCES championships (id) ON DELETE CASCADE,
  requested_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (team_id, championship_id)
);
