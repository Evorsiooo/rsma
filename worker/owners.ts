import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import type { Me } from "../shared/types";
import { classOf, type ChampClass } from "../shared/championships";
import { getMe, hasRole } from "./auth";
import { SESSION_COOKIE } from "./auth/session";
import { cleanUsername, resolveUser, type AdminEnv } from "./admin";
import { parseCars } from "./sessions";
import { syncSessions } from "./stage";
import { groupIn, groupRegs, loadEventData } from "./reg-data";
import { statusText } from "../shared/registration";

/** What the Owners' Cup of one event is set up with, and the cars that can be entered. */
export interface OwnerSettings {
  enabled: boolean;
  partner: string;
  instructions: string;
  numbers: boolean;
  /** Cars outside the championship's classes may enter: timed, but they never score. */
  otherCars: boolean;
  /** Most drivers that share one car. */
  maxDrivers: number;
  /** Insurance price per car name for this event; a car without an entry has none. */
  prices: Record<string, string>;
}
export const priceOf = (prices: Record<string, string>, car: string) => Object.entries(prices).find(([k]) => k.toLowerCase() === car.toLowerCase())?.[1] ?? "";
export interface OwnerCar {
  id: string;
  car: string;
  class: string | null;
  ownerId: string;
  ownerName: string;
  insured: boolean;
  /** The car is in a class and its result scores for the championship. */
  counts: boolean;
  /** The person who entered the car drives it. */
  drives: boolean;
  /** What insuring the car costs, from the class table; empty when none is set. */
  price: string;
  drivers: { id: string; username: string; paid: boolean }[];
}

const NONE: OwnerSettings = { enabled: false, partner: "", instructions: "", numbers: false, otherCars: false, maxDrivers: 3, prices: {} };

export async function ownerSettings(db: D1Database, raceId: string): Promise<OwnerSettings> {
  const r = await db.prepare("SELECT enabled, partner, instructions, numbers, prices, other_cars AS otherCars, max_drivers AS maxDrivers FROM owner_settings WHERE race_id = ?").bind(raceId).first<{ enabled: number; partner: string; instructions: string; numbers: number; prices: string; otherCars: number; maxDrivers: number }>();
  if (!r) return NONE;
  let prices: Record<string, string> = {};
  try { const v = JSON.parse(r.prices); if (v && typeof v === "object") prices = v; } catch { /* keep none */ }
  return { enabled: !!r.enabled, partner: r.partner, instructions: r.instructions, numbers: !!r.numbers, otherCars: !!r.otherCars, maxDrivers: r.maxDrivers, prices };
}

/** The classes of the championship an event scores in. */
export async function classesOf(db: D1Database, raceId: string): Promise<ChampClass[]> {
  const rows = (await db.prepare("SELECT id, name, cars FROM classes WHERE championship_id = (SELECT championship_id FROM races WHERE id = ?) ORDER BY position, lower(name)").bind(raceId).all<{ id: string; name: string; cars: string }>()).results;
  return rows.map((r) => ({ id: r.id, name: r.name, cars: parseCars(r.cars) }));
}

/** Every car entered for an event with its drivers. */
export async function ownerCarsOf(db: D1Database, raceId: string): Promise<OwnerCar[]> {
  const [classes, settings, cars, drivers] = await Promise.all([
    classesOf(db, raceId),
    ownerSettings(db, raceId),
    db.prepare("SELECT c.id, c.car, c.owner_id AS ownerId, COALESCE(u.username, c.owner_id) AS ownerName, c.insured, c.counts, c.drives FROM owner_cars c LEFT JOIN users u ON u.roblox_id = c.owner_id WHERE c.race_id = ? ORDER BY c.created_at").bind(raceId).all<{ id: string; car: string; ownerId: string; ownerName: string; insured: number; counts: number; drives: number }>(),
    db.prepare("SELECT car_id AS carId, roblox_id AS id, username, paid FROM owner_car_drivers WHERE car_id IN (SELECT id FROM owner_cars WHERE race_id = ?) ORDER BY rowid").bind(raceId).all<{ carId: string; id: string; username: string; paid: number }>(),
  ]);
  return cars.results.map((c) => {
    return {
      id: c.id,
      car: c.car,
      class: c.counts ? classOf(classes, c.car) : null,
      counts: !!c.counts,
      drives: !!c.drives,
      ownerId: c.ownerId,
      ownerName: c.ownerName,
      insured: !!c.insured,
      price: c.counts ? priceOf(settings.prices, c.car) : "",
      drivers: drivers.results.filter((d) => d.carId === c.id).map((d) => ({ id: d.id, username: d.username, paid: !!d.paid })),
    };
  });
}

/** The people who race an entered car, as the timing page stages them: its co-drivers, and the person who entered it when they drive it. `ownerId` is who entered the car. */
export async function ownerDriversOf(db: D1Database, raceId: string): Promise<{ userId: string; name: string; car: string; ownerId: string; counts: boolean }[]> {
  const [co, own] = await Promise.all([
    db.prepare("SELECT d.roblox_id AS userId, d.username AS name, c.car, c.owner_id AS ownerId, c.counts FROM owner_car_drivers d JOIN owner_cars c ON c.id = d.car_id WHERE c.race_id = ? ORDER BY d.rowid").bind(raceId).all<{ userId: string; name: string; car: string; ownerId: string; counts: number }>(),
    db.prepare("SELECT c.owner_id AS userId, COALESCE(u.username, c.owner_id) AS name, c.car, c.owner_id AS ownerId, c.counts FROM owner_cars c LEFT JOIN users u ON u.roblox_id = c.owner_id WHERE c.race_id = ? AND c.drives = 1 ORDER BY c.created_at").bind(raceId).all<{ userId: string; name: string; car: string; ownerId: string; counts: number }>(),
  ]);
  const seen = new Set<string>();
  return [...own.results, ...co.results].filter((d) => (seen.has(d.userId) ? false : (seen.add(d.userId), true))).map((d) => ({ ...d, counts: !!d.counts }));
}

/** People who entered a car but do not drive it: they are registered, yet never staged as a driver. */
export async function nonDrivingOwnersOf(db: D1Database, raceId: string): Promise<Set<string>> {
  const rows = (await db.prepare("SELECT DISTINCT owner_id AS id FROM owner_cars WHERE race_id = ?1 AND drives = 0 AND owner_id NOT IN (SELECT owner_id FROM owner_cars WHERE race_id = ?1 AND drives = 1)").bind(raceId).all<{ id: string }>()).results;
  return new Set(rows.map((r) => r.id));
}

/** Lower-cased names of the drivers whose car does not count for the championship in this event. */
export async function guestNamesOf(db: D1Database, raceId: string): Promise<Set<string>> {
  return new Set((await ownerDriversOf(db, raceId)).filter((d) => !d.counts).map((d) => d.name.toLowerCase()));
}

/** Numbers handed out for an event, by driver. */
export async function numbersOf(db: D1Database, raceId: string): Promise<Map<string, number>> {
  const rows = (await db.prepare("SELECT roblox_id AS id, number FROM driver_numbers WHERE race_id = ?").bind(raceId).all<{ id: string; number: number }>()).results;
  return new Map(rows.map((r) => [r.id, r.number]));
}

/** The driver's number for an event: the one they have, or a free one from 10 to 99 (then 100 to 999) picked at random. */
export async function numberFor(db: D1Database, raceId: string, userId: string): Promise<number> {
  const have = await db.prepare("SELECT number FROM driver_numbers WHERE race_id = ? AND roblox_id = ?").bind(raceId, userId).first<{ number: number }>();
  if (have) return have.number;
  const used = new Set((await db.prepare("SELECT number FROM driver_numbers WHERE race_id = ?").bind(raceId).all<{ number: number }>()).results.map((r) => r.number));
  for (const [lo, hi] of [[10, 99], [100, 999]]) {
    const free: number[] = [];
    for (let n = lo; n <= hi; n++) if (!used.has(n)) free.push(n);
    if (!free.length) continue;
    const n = free[crypto.getRandomValues(new Uint32Array(1))[0] % free.length];
    await db.prepare("INSERT OR IGNORE INTO driver_numbers (race_id, roblox_id, number) VALUES (?, ?, ?)").bind(raceId, userId, n).run();
    // Another request may have given this driver or this number out in the meantime.
    return (await db.prepare("SELECT number FROM driver_numbers WHERE race_id = ? AND roblox_id = ?").bind(raceId, userId).first<{ number: number }>())?.number ?? n;
  }
  throw new Error("no free numbers");
}

type E = { Bindings: AdminEnv; Variables: { me: Me } };
type C = Context<E>;
export const owners = new Hono<E>();

owners.use("*", async (c, next) => {
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me) return c.json({ error: "unauthorized" }, 401);
  c.set("me", me);
  await next();
});

const newId = () => `oc_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
const text = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

/** What one person sees of an event's car entries: the rules, the car list, their own entries and what to pre-fill from their last one. */
owners.get("/:raceId", async (c) => {
  const raceId = c.req.param("raceId");
  const me = c.get("me");
  const [settings, cars] = await Promise.all([ownerSettings(c.env.DB, raceId), ownerCarsOf(c.env.DB, raceId)]);
  const classes = await classesOf(c.env.DB, raceId);
  const mine = cars.filter((x) => x.ownerId === me.id || x.drivers.some((d) => d.id === me.id));
  const number = settings.numbers && me.via === "roblox" ? ((await numbersOf(c.env.DB, raceId)).get(me.id) ?? null) : null;
  // The last car this person entered anywhere, with the co-drivers it had: the form starts from it.
  const last = mine.length === 0 ? await c.env.DB.prepare("SELECT id, car, counts FROM owner_cars WHERE owner_id = ? ORDER BY created_at DESC LIMIT 1").bind(me.id).first<{ id: string; car: string; counts: number }>() : null;
  const lastDrivers = last ? (await c.env.DB.prepare("SELECT username FROM owner_car_drivers WHERE car_id = ?").bind(last.id).all<{ username: string }>()).results.map((d) => d.username) : [];
  // A co-driver goes where the car goes: say where the person who entered it stands.
  const rides = mine.filter((x) => x.ownerId !== me.id);
  const standing = new Map<string, string>();
  if (rides.length > 0) {
    const d = await loadEventData(c.env, c, { raceId });
    const roots = (d.race?.sessions ?? []).map((s) => s.id).filter((id) => d.settings.get(id) && !d.settings.get(id)!.follows);
    const reg = roots.flatMap((root) => groupRegs(d, groupIn(d, root)).regs);
    for (const x of rides) {
      const r = reg.find((y) => y.userId === x.ownerId && y.kind === "driver" && !y.teamId);
      if (r) standing.set(x.id, r.cut === "waitlist" ? statusText(r) : r.cut === "denied" ? "Denied" : "Accepted");
    }
  }
  return c.json({ settings, classes: classes.map((k) => ({ name: k.name, cars: k.cars })), mine: mine.map((x) => ({ ...x, standing: standing.get(x.id) ?? null })), number, last: last ? { car: last.car, other: !last.counts, drivers: lastDrivers } : null });
});

/** The driver's number for the event, handed out on first request. */
owners.post("/:raceId/number", async (c) => {
  const raceId = c.req.param("raceId");
  const me = c.get("me");
  if (me.via !== "roblox") return c.json({ error: "forbidden" }, 403);
  if (!(await ownerSettings(c.env.DB, raceId)).numbers) return c.json({ error: "numbers_off" }, 409);
  const number = await numberFor(c.env.DB, raceId, me.id);
  c.executionCtx.waitUntil(stageRace(c, raceId));
  return c.json({ number });
});

/** Staged runs follow the cars and numbers: run every session of the event through registration again. */
async function stageRace(c: C, raceId: string) {
  const ids = (await c.env.DB.prepare("SELECT id FROM sessions WHERE race_id = ? AND ends_at > ?").bind(raceId, Date.now()).all<{ id: string }>()).results.map((r) => r.id);
  await syncSessions(c.env, ids).catch((e) => console.error("syncSessions failed", e));
}

const DISCORD = /^[A-Za-z0-9_.]{2,32}$/;

/** The registration an entry belongs to: the first one of the event that takes independent drivers, with its window. */
async function entryRoot(db: D1Database, raceId: string) {
  return db.prepare(
    `SELECT g.session_id AS sid, g.opens_at AS opens, g.deadline AS closes FROM session_registration g JOIN sessions x ON x.id = g.session_id
     WHERE x.race_id = ? AND g.follows IS NULL AND g.independents = 1 ORDER BY x.starts_at LIMIT 1`,
  ).bind(raceId).first<{ sid: string; opens: number; closes: number }>();
}

async function openEvent(c: C, raceId: string): Promise<Response | OwnerSettings> {
  const race = await c.env.DB.prepare("SELECT status, expires_at AS expiresAt FROM races WHERE id = ?").bind(raceId).first<{ status: string; expiresAt: number }>();
  if (!race) return c.json({ error: "not_found" }, 404);
  const s = await ownerSettings(c.env.DB, raceId);
  if (!s.enabled) return c.json({ error: "cars_off" }, 409);
  if (race.status === "archived" || race.expiresAt <= Date.now()) return c.json({ error: "race_ended" }, 409);
  return s;
}

/** The car as entered: from the championship's list it counts; any other car only where the event allows it, and never counts. */
async function carChoice(c: C, raceId: string, s: OwnerSettings, b: { car?: unknown; other?: unknown }): Promise<Response | { car: string; counts: boolean }> {
  const name = text(b.car, 60);
  if (!name) return c.json({ error: "invalid_car" }, 400);
  const model = b.other === true ? null : parseClassCar(await classesOf(c.env.DB, raceId), name);
  if (model) return { car: model, counts: true };
  if (b.other !== true) return c.json({ error: "invalid_car" }, 400);
  if (!s.otherCars) return c.json({ error: "other_cars_off" }, 409);
  return { car: name, counts: false };
}
const parseClassCar = (classes: ChampClass[], name: string) => classes.flatMap((k) => k.cars).find((x) => x.name.toLowerCase() === name.toLowerCase())?.name ?? null;

/** Checks that nobody is in two entries of the event, and returns the co-drivers resolved to Roblox users. */
async function coDrivers(c: C, raceId: string, entryId: string | null, ownerId: string, names: unknown, max: number): Promise<Response | { id: string; username: string }[]> {
  const list = (Array.isArray(names) ? names : []).map((n) => cleanUsername(n)).filter(Boolean).slice(0, 8);
  const out: { id: string; username: string }[] = [];
  for (const n of list) {
    const u = await resolveUser(c as never, n);
    if (u instanceof Response) return u;
    if (u.id === ownerId || out.some((x) => x.id === u.id)) continue;
    if (await c.env.DB.prepare("SELECT 1 FROM owner_car_drivers d JOIN owner_cars o ON o.id = d.car_id WHERE o.race_id = ? AND d.roblox_id = ? AND o.id != ?").bind(raceId, u.id, entryId ?? "").first()) return c.json({ error: "already_driver" }, 409);
    if (await c.env.DB.prepare("SELECT 1 FROM owner_cars WHERE race_id = ? AND owner_id = ? AND drives = 1 AND id != ?").bind(raceId, u.id, entryId ?? "").first()) return c.json({ error: "is_owner_elsewhere" }, 409);
    out.push(u);
  }
  if (out.length + 1 > Math.max(1, max)) return c.json({ error: "too_many_drivers" }, 409);
  return out;
}

/** Registers `entrant` for the event with a car: the registration (Discord, Roblox group, spots and waiting list like everyone) and the car with its drivers. */
async function createEntry(c: C, raceId: string, entrant: { id: string; username: string }, b: Record<string, unknown>, staff: boolean): Promise<Response> {
  const s = await openEvent(c, raceId);
  if (s instanceof Response) return s;
  const root = await entryRoot(c.env.DB, raceId);
  if (!root) return c.json({ error: "independents_closed" }, 403);
  const now = Date.now();
  if (!staff && (now < root.opens || now > root.closes)) return c.json({ error: "not_open" }, 409);
  const choice = await carChoice(c, raceId, s, b);
  if (choice instanceof Response) return choice;
  const discord = typeof b.discord === "string" && DISCORD.test(b.discord.trim()) ? b.discord.trim() : null;
  const group = b.group === "joined" || b.group === "pending" ? b.group : null;
  const existing = await c.env.DB.prepare("SELECT t.name AS team, r.team_id AS teamId FROM registrations r LEFT JOIN teams t ON t.id = r.team_id WHERE r.session_id = ? AND r.roblox_id = ?").bind(root.sid, entrant.id).first<{ team: string | null; teamId: string | null }>();
  if (existing?.teamId) return c.json({ error: "taken", by: existing.team ?? "a team" }, 409);
  if (!existing && !staff) {
    if (!discord) return c.json({ error: "invalid_discord" }, 400);
    if (!group) return c.json({ error: "group_required" }, 400);
  }
  const drives = b.drives !== false;
  if (drives && (await c.env.DB.prepare("SELECT 1 FROM owner_cars WHERE race_id = ? AND owner_id = ? AND drives = 1").bind(raceId, entrant.id).first())) return c.json({ error: "already_driver" }, 409);
  if (drives && (await c.env.DB.prepare("SELECT 1 FROM owner_car_drivers d JOIN owner_cars o ON o.id = d.car_id WHERE o.race_id = ? AND d.roblox_id = ?").bind(raceId, entrant.id).first())) return c.json({ error: "already_driver" }, 409);
  const co = await coDrivers(c, raceId, null, entrant.id, b.drivers, s.maxDrivers - (drives ? 1 : 0) + 1);
  if (co instanceof Response) return co;
  const id = newId();
  const price = choice.counts ? priceOf(s.prices, choice.car) : "";
  const stmts = [
    c.env.DB.prepare("INSERT INTO owner_cars (id, race_id, owner_id, car, insured, counts, drives, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").bind(id, raceId, entrant.id, choice.car, b.insured === true && price ? 1 : 0, choice.counts ? 1 : 0, drives ? 1 : 0, now),
    ...co.map((u) => c.env.DB.prepare("INSERT INTO owner_car_drivers (car_id, roblox_id, username) VALUES (?, ?, ?)").bind(id, u.id, u.username)),
  ];
  if (!existing) stmts.unshift(c.env.DB.prepare("INSERT INTO registrations (session_id, roblox_id, kind, team_id, discord, grp, created_at) VALUES (?, ?, 'driver', NULL, ?, ?, ?)").bind(root.sid, entrant.id, discord, group ?? "unverified", now));
  await c.env.DB.batch(stmts);
  c.executionCtx.waitUntil(stageRace(c, raceId));
  return c.json({ ok: true, id });
}

/** Registers the signed-in person with a car. */
owners.post("/:raceId/entry", async (c) => {
  const me = c.get("me");
  return createEntry(c, c.req.param("raceId") ?? "", { id: me.id, username: me.username }, (await c.req.json().catch(() => ({}))) as Record<string, unknown>, false);
});

/** A car the person entered, or any car for a races admin. */
const isStaff = (me: Me) => hasRole(me, "admin", "races");

owners.post("/cars/:id/drivers", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  const s = await ownerSettings(c.env.DB, car.raceId);
  const have = (await c.env.DB.prepare("SELECT COUNT(*) AS n FROM owner_car_drivers WHERE car_id = ?").bind(car.id).first<{ n: number }>())?.n ?? 0;
  const drives = (await c.env.DB.prepare("SELECT drives FROM owner_cars WHERE id = ?").bind(car.id).first<{ drives: number }>())?.drives ?? 1;
  const username = ((await c.req.json().catch(() => ({}))) as { username?: unknown }).username;
  const co = await coDrivers(c, car.raceId, car.id, car.ownerId, [username], s.maxDrivers - have - (drives ? 1 : 0) + 1);
  if (co instanceof Response) return co;
  if (co.length === 0) return c.json({ error: "invalid_username" }, 400);
  await c.env.DB.prepare("INSERT OR IGNORE INTO owner_car_drivers (car_id, roblox_id, username) VALUES (?, ?, ?)").bind(car.id, co[0].id, co[0].username).run();
  c.executionCtx.waitUntil(stageRace(c, car.raceId));
  return c.json({ ok: true });
});

owners.delete("/cars/:id/drivers/:uid", async (c) => {
  // A co-driver can always leave a car they were added to.
  const leaving = c.get("me").id === c.req.param("uid");
  const car = leaving
    ? await c.env.DB.prepare("SELECT id, race_id AS raceId, owner_id AS ownerId FROM owner_cars WHERE id = ?").bind(c.req.param("id") ?? "").first<{ id: string; raceId: string; ownerId: string }>()
    : await ownCar(c, c.req.param("id") ?? "");
  if (!car) return c.json({ error: "not_found" }, 404);
  if (car instanceof Response) return car;
  await c.env.DB.prepare("DELETE FROM owner_car_drivers WHERE car_id = ? AND roblox_id = ?").bind(car.id, c.req.param("uid") ?? "").run();
  c.executionCtx.waitUntil(stageRace(c, car.raceId));
  return c.json({ ok: true });
});

/** A car the person entered, or any car for a races admin. */
async function ownCar(c: C, id: string): Promise<{ id: string; raceId: string; ownerId: string } | Response> {
  const car = await c.env.DB.prepare("SELECT id, race_id AS raceId, owner_id AS ownerId FROM owner_cars WHERE id = ?").bind(id).first<{ id: string; raceId: string; ownerId: string }>();
  if (!car) return c.json({ error: "not_found" }, 404);
  const me = c.get("me");
  if (car.ownerId !== me.id && !isStaff(me)) return c.json({ error: "forbidden" }, 403);
  return car;
}

/** Changes to an entry apply at once: the car, whether the entrant drives it, insurance; staff also decide whether it counts. */
owners.patch("/cars/:id", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  const b = (await c.req.json().catch(() => ({}))) as { insured?: unknown; car?: unknown; other?: unknown; drives?: unknown; counts?: unknown };
  const s = await ownerSettings(c.env.DB, car.raceId);
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (b.car !== undefined) {
    const choice = await carChoice(c, car.raceId, s, b);
    if (choice instanceof Response) return choice;
    sets.push("car = ?", "counts = ?");
    vals.push(choice.car, choice.counts ? 1 : 0);
    // A car with no price cannot be insured.
    if (!choice.counts || !priceOf(s.prices, choice.car)) sets.push("insured = 0");
  }
  if (typeof b.insured === "boolean") {
    const row = await c.env.DB.prepare("SELECT car, counts FROM owner_cars WHERE id = ?").bind(car.id).first<{ car: string; counts: number }>();
    const car2 = b.car !== undefined ? text(b.car, 60) : row?.car ?? "";
    if (b.insured && !(row?.counts || b.car !== undefined) ) return c.json({ error: "no_insurance" }, 409);
    if (b.insured && !priceOf(s.prices, car2)) return c.json({ error: "no_insurance" }, 409);
    sets.push("insured = ?"); vals.push(b.insured ? 1 : 0);
  }
  if (typeof b.drives === "boolean") {
    if (b.drives && (await c.env.DB.prepare("SELECT 1 FROM owner_cars WHERE race_id = ? AND owner_id = ? AND drives = 1 AND id != ?").bind(car.raceId, car.ownerId, car.id).first())) return c.json({ error: "already_driver" }, 409);
    sets.push("drives = ?"); vals.push(b.drives ? 1 : 0);
  }
  if (typeof b.counts === "boolean") {
    if (!isStaff(c.get("me"))) return c.json({ error: "forbidden" }, 403);
    sets.push("counts = ?"); vals.push(b.counts ? 1 : 0);
  }
  if (!sets.length) return c.json({ error: "invalid" }, 400);
  await c.env.DB.prepare(`UPDATE owner_cars SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, car.id).run();
  c.executionCtx.waitUntil(stageRace(c, car.raceId));
  return c.json({ ok: true });
});

/** Withdrawing the last car of a person also withdraws their registration. */
owners.delete("/cars/:id", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  const root = await entryRoot(c.env.DB, car.raceId);
  const stmts = [c.env.DB.prepare("DELETE FROM owner_car_drivers WHERE car_id = ?").bind(car.id), c.env.DB.prepare("DELETE FROM owner_cars WHERE id = ?").bind(car.id)];
  const others = await c.env.DB.prepare("SELECT 1 FROM owner_cars WHERE race_id = ? AND owner_id = ? AND id != ?").bind(car.raceId, car.ownerId, car.id).first();
  if (root && !others) stmts.push(c.env.DB.prepare("DELETE FROM registrations WHERE session_id = ? AND roblox_id = ? AND team_id IS NULL").bind(root.sid, car.ownerId));
  await c.env.DB.batch(stmts);
  c.executionCtx.waitUntil(stageRace(c, car.raceId));
  return c.json({ ok: true });
});

owners.patch("/cars/:id/drivers/:uid", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  const paid = ((await c.req.json().catch(() => ({}))) as { paid?: unknown }).paid;
  if (typeof paid !== "boolean") return c.json({ error: "invalid" }, 400);
  await c.env.DB.prepare("UPDATE owner_car_drivers SET paid = ? WHERE car_id = ? AND roblox_id = ?").bind(paid ? 1 : 0, car.id, c.req.param("uid")).run();
  return c.json({ ok: true });
});

/** Admin routes under /api/admin/races/:id/owners, behind the races role. */
export function mountOwnersAdmin(app: Hono<{ Bindings: AdminEnv; Variables: { me: Me } }>, g: import("hono").MiddlewareHandler) {
  app.get("/races/:id/owners", g, async (c) => {
    const id = c.req.param("id") ?? "";
    const [settings, cars] = await Promise.all([ownerSettings(c.env.DB, id), ownerCarsOf(c.env.DB, id)]);
    const numbers = await numbersOf(c.env.DB, id);
    return c.json({ settings, cars, numbers: Object.fromEntries(numbers) });
  });

  app.put("/races/:id/owners", g, async (c) => {
    const id = c.req.param("id") ?? "";
    if (!(await c.env.DB.prepare("SELECT 1 FROM races WHERE id = ?").bind(id).first())) return c.json({ error: "not_found" }, 404);
    const b = (await c.req.json().catch(() => ({}))) as Partial<Record<keyof OwnerSettings, unknown>>;
    const prices: Record<string, string> = {};
    if (b.prices && typeof b.prices === "object") for (const [k, v] of Object.entries(b.prices as Record<string, unknown>).slice(0, 200)) if (text(k, 60) && text(v, 30)) prices[text(k, 60)] = text(v, 30);
    const maxDrivers = typeof b.maxDrivers === "number" && Number.isInteger(b.maxDrivers) ? Math.min(Math.max(b.maxDrivers, 1), 10) : 3;
    const s: OwnerSettings = { enabled: b.enabled === true, partner: text(b.partner, 120), instructions: text(b.instructions, 1000), numbers: b.numbers === true, otherCars: b.otherCars === true, maxDrivers, prices };
    await c.env.DB.prepare(
      "INSERT INTO owner_settings (race_id, enabled, partner, instructions, numbers, prices, other_cars, max_drivers) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8) ON CONFLICT(race_id) DO UPDATE SET enabled = ?2, partner = ?3, instructions = ?4, numbers = ?5, prices = ?6, other_cars = ?7, max_drivers = ?8",
    ).bind(id, s.enabled ? 1 : 0, s.partner, s.instructions, s.numbers ? 1 : 0, JSON.stringify(s.prices), s.otherCars ? 1 : 0, s.maxDrivers).run();
    const ids = (await c.env.DB.prepare("SELECT id FROM sessions WHERE race_id = ? AND ends_at > ?").bind(id, Date.now()).all<{ id: string }>()).results.map((r) => r.id);
    c.executionCtx.waitUntil(syncSessions(c.env, ids).catch((e) => console.error("syncSessions failed", e)));
    return c.json({ ok: true });
  });

  /** Staff register someone with a car, with no registration window and no Discord or group check. */
  app.post("/races/:id/owners/entry", g, async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    const username = cleanUsername(b.username);
    if (!username) return c.json({ error: "invalid_username" }, 400);
    const user = await resolveUser(c as never, username);
    if (user instanceof Response) return user;
    return createEntry(c as never, c.req.param("id") ?? "", user, b, true);
  });
}
