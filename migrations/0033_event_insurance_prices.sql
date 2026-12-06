-- Insurance prices belong to the event: a JSON object of car name to price. Existing class prices seed the events of each championship.
ALTER TABLE owner_settings ADD COLUMN prices TEXT NOT NULL DEFAULT '{}';
INSERT OR IGNORE INTO owner_settings (race_id, enabled) SELECT id, 1 FROM races WHERE entry_type = 'owners';
UPDATE owner_settings SET prices = COALESCE((
  SELECT json_group_object(json_extract(j.value, '$.name'), json_extract(j.value, '$.insurance'))
  FROM classes c, json_each(c.cars) j
  WHERE c.championship_id = (SELECT championship_id FROM races WHERE id = owner_settings.race_id)
    AND json_extract(j.value, '$.insurance') IS NOT NULL AND json_extract(j.value, '$.insurance') <> ''
), '{}');
