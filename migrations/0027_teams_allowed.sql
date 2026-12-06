-- Whether teams can register drivers for a session. Off for events that are for independent drivers and car owners only. Existing sessions keep taking teams.
ALTER TABLE session_registration ADD COLUMN teams INTEGER NOT NULL DEFAULT 1;
