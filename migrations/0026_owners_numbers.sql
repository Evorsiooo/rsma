-- Owners' Cup: owners register their own car for an event and add co-drivers. Drivers pay the owner, the owner pays the insurer; nothing is paid through the site.
CREATE TABLE owner_settings (
  race_id TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  -- Who insures the cars for this event, and how to pay (free text shown to owners and their drivers).
  partner TEXT NOT NULL DEFAULT '',
  instructions TEXT NOT NULL DEFAULT '',
  -- Driver numbers are used at this event: drivers copy theirs to the chat, stewards type it in.
  numbers INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE owner_cars (
  id TEXT PRIMARY KEY,
  race_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  car TEXT NOT NULL,
  insured INTEGER NOT NULL DEFAULT 0,
  -- The owner has paid the insurer.
  insurance_paid INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX owner_cars_race ON owner_cars(race_id);

CREATE TABLE owner_car_drivers (
  car_id TEXT NOT NULL,
  roblox_id TEXT NOT NULL,
  username TEXT NOT NULL,
  -- The owner has received this driver's share.
  paid INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (car_id, roblox_id)
);

-- A number per driver for an event, handed out the first time the driver asks for it.
CREATE TABLE driver_numbers (
  race_id TEXT NOT NULL,
  roblox_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  PRIMARY KEY (race_id, roblox_id),
  UNIQUE (race_id, number)
);
