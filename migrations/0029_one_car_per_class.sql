-- A championship where every car is its own class, named after the car.
ALTER TABLE championships ADD COLUMN one_car_per_class INTEGER NOT NULL DEFAULT 0;
