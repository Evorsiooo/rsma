-- Who enters an event: 'teams' (teams register drivers, independents register themselves), 'independents' (no teams), 'owners' (owners enter a car).
ALTER TABLE races ADD COLUMN entry_type TEXT NOT NULL DEFAULT 'teams';
UPDATE races SET entry_type = 'owners' WHERE id IN (SELECT race_id FROM owner_settings WHERE enabled = 1);
UPDATE races SET entry_type = 'independents'
 WHERE entry_type = 'teams'
   AND EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id)
   AND NOT EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id AND r.teams = 1);
