-- One registration for everyone. Owners' entries become ordinary registrations that carry a car.
-- Whether the event asks for a car is owner_settings.enabled (as before); the rest of the car rules are new.
ALTER TABLE owner_settings ADD COLUMN other_cars INTEGER NOT NULL DEFAULT 1;
ALTER TABLE owner_settings ADD COLUMN max_drivers INTEGER NOT NULL DEFAULT 3;
-- An entry whose car is not in a class is timed but never scores for the championship.
ALTER TABLE owner_cars ADD COLUMN counts INTEGER NOT NULL DEFAULT 1;
-- Whether the person who entered the car drives it themselves.
ALTER TABLE owner_cars ADD COLUMN drives INTEGER NOT NULL DEFAULT 1;

-- Owner entries carried over: the owner drove only if they were added as a driver of the car.
UPDATE owner_cars SET drives = CASE WHEN EXISTS (SELECT 1 FROM owner_car_drivers d WHERE d.car_id = owner_cars.id AND d.roblox_id = owner_cars.owner_id) THEN 1 ELSE 0 END;
-- The owner's own driver row is now implied by drives.
DELETE FROM owner_car_drivers WHERE roblox_id = (SELECT owner_id FROM owner_cars WHERE id = owner_car_drivers.car_id);

-- Owner-car events take independent registrations, which carry the car. Their sessions keep their windows.
UPDATE session_registration SET independents = 1, teams = 0
 WHERE session_id IN (SELECT s.id FROM sessions s JOIN races r ON r.id = s.race_id WHERE r.entry_type = 'owners');
-- Owner events had no cap of their own; a cap of 0 would now leave every carried-over owner waiting.
UPDATE session_registration SET drivers = 999
 WHERE drivers = 0 AND session_id IN (SELECT s.id FROM sessions s JOIN races r ON r.id = s.race_id WHERE r.entry_type = 'owners');
UPDATE races SET entry_type = 'independents' WHERE entry_type = 'owners';

-- Every owner who entered a car is registered as an independent driver in the event's registration (the first one that takes independents).
INSERT OR IGNORE INTO registrations (session_id, roblox_id, kind, team_id, discord, grp, created_at)
  SELECT (SELECT g.session_id FROM session_registration g JOIN sessions x ON x.id = g.session_id
          WHERE x.race_id = o.race_id AND g.follows IS NULL AND g.independents = 1 ORDER BY x.starts_at LIMIT 1),
         o.owner_id, 'driver', NULL, NULL, 'unverified', MIN(o.created_at)
  FROM owner_cars o
  WHERE (SELECT g.session_id FROM session_registration g JOIN sessions x ON x.id = g.session_id
         WHERE x.race_id = o.race_id AND g.follows IS NULL AND g.independents = 1 LIMIT 1) IS NOT NULL
  GROUP BY o.race_id, o.owner_id;
