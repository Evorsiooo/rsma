-- Cars are things an owner has, entered into events from My Car. Only people on car_owners (added by admins) have a My Car tab.
CREATE TABLE car_owners (
  roblox_id TEXT PRIMARY KEY,
  added_at INTEGER NOT NULL
);
CREATE TABLE cars (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  car TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX cars_owner ON cars(owner_id);
-- The co-drivers a car usually has; entering the car in an event copies them to that entry.
CREATE TABLE car_roster (
  car_id TEXT NOT NULL,
  roblox_id TEXT NOT NULL,
  username TEXT NOT NULL,
  PRIMARY KEY (car_id, roblox_id)
);
-- An entry (owner_cars) belongs to a car.
ALTER TABLE owner_cars ADD COLUMN car_id TEXT;

INSERT OR IGNORE INTO car_owners (roblox_id, added_at) SELECT DISTINCT owner_id, MIN(created_at) FROM owner_cars GROUP BY owner_id;
INSERT INTO cars (id, owner_id, car, created_at) SELECT 'car_' || MIN(id), owner_id, car, MIN(created_at) FROM owner_cars GROUP BY owner_id, lower(car);
UPDATE owner_cars SET car_id = (SELECT c.id FROM cars c WHERE c.owner_id = owner_cars.owner_id AND lower(c.car) = lower(owner_cars.car));
INSERT OR IGNORE INTO car_roster (car_id, roblox_id, username) SELECT o.car_id, d.roblox_id, d.username FROM owner_car_drivers d JOIN owner_cars o ON o.id = d.car_id;
