-- Who enters: 'teams_only' (no independent drivers) and 'custom' (each session sets its own).
UPDATE races SET entry_type = 'teams_only'
 WHERE entry_type = 'teams'
   AND EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id)
   AND NOT EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id AND NOT (r.teams = 1 AND r.independents = 0));
UPDATE races SET entry_type = 'custom'
 WHERE entry_type = 'teams'
   AND EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id AND NOT (r.teams = 1 AND r.independents = 1));
