import assert from "node:assert/strict";
import { test } from "node:test";
import { carsFromText, carsToText, classOf } from "../shared/championships.ts";
import { computeStandings, DEFAULT_CONFIG, forClass, type ChampEvent } from "../shared/standings.ts";

const classes = [
  { id: "a", name: "Sport", cars: [{ name: "Stratos", insurance: "5,000" }] },
  { id: "b", name: "Touring", cars: [{ name: "Aster", insurance: "" }] },
];

test("a car is in the class that lists it, whatever the case", () => {
  assert.equal(classOf(classes, " stratos "), "Sport");
  assert.equal(classOf(classes, "Unknown"), null);
  assert.equal(classOf([], "Aster"), null);
});

test("car lines round trip with insurance prices and drop repeats", () => {
  const cars = carsFromText("Stratos | 5,000\nVega\nstratos\n\n");
  assert.deepEqual(cars, [{ name: "Stratos", insurance: "5,000" }, { name: "Vega", insurance: "" }]);
  assert.equal(carsToText(cars), "Stratos | 5,000\nVega");
});

test("each class is placed again from first", () => {
  const row = (position: number, username: string, cls: string) => ({ position, username, class: cls, teamId: null, teamName: null, timeMs: null, gapMs: null });
  const ev: ChampEvent = { id: "e", name: "E", heldAt: 1, half: false, mode: "position", windowMs: null, results: [row(1, "Sporty", "Sport"), row(2, "Tourer", "Touring"), row(3, "Slow", "Sport")] };
  const s = computeStandings(forClass([ev], "Touring"), DEFAULT_CONFIG);
  assert.equal(s.drivers[0].name, "Tourer");
  assert.equal(s.drivers[0].points, 25);
  const sport = computeStandings(forClass([ev], "Sport"), DEFAULT_CONFIG);
  assert.deepEqual(sport.drivers.map((d) => [d.name, d.points]), [["Sporty", 25], ["Slow", 18]]);
});
