import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import type { Me } from "../shared/types";
import { classOf, type ChampClass } from "../shared/championships";
import { getMe, hasRole } from "./auth";
import { SESSION_COOKIE } from "./auth/session";
import { cleanUsername, resolveUser, type AdminEnv } from "./admin";
import { parseCars } from "./sessions";
import { syncSessions } from "./stage";

/** What the Owners' Cup of one event is set up with, and the cars that can be entered. */
export interface OwnerSettings {
  enabled: boolean;
  partner: string;
  instructions: string;
  numbers: boolean;
}
export interface OwnerCar {
  id: string;
  car: string;
  class: string | null;
  ownerId: string;
  ownerName: string;
  insured: boolean;
  insurancePaid: boolean;
  /** What insuring the car costs, from the class table; empty when none is set. */
  price: string;
  drivers: { id: string; username: string; paid: boolean }[];
}

const NONE: OwnerSettings = { enabled: false, partner: "", instructions: "", numbers: false };

export async function ownerSettings(db: D1Database, raceId: string): Promise<OwnerSettings> {
  const r = await db.prepare("SELECT enabled, partner, instructions, numbers FROM owner_settings WHERE race_id = ?").bind(raceId).first<{ enabled: number; partner: string; instructions: string; numbers: number }>();
  return r ? { enabled: !!r.enabled, partner: r.partner, instructions: r.instructions, numbers: !!r.numbers } : NONE;
}

/** The classes of the championship an event scores in. */
async function classesOf(db: D1Database, raceId: string): Promise<ChampClass[]> {
  const rows = (await db.prepare("SELECT id, name, cars FROM classes WHERE championship_id = (SELECT championship_id FROM races WHERE id = ?) ORDER BY position, lower(name)").bind(raceId).all<{ id: string; name: string; cars: string }>()).results;
  return rows.map((r) => ({ id: r.id, name: r.name, cars: parseCars(r.cars) }));
}

/** Every car entered for an event with its drivers. */
export async function ownerCarsOf(db: D1Database, raceId: string): Promise<OwnerCar[]> {
  const [classes, cars, drivers] = await Promise.all([
    classesOf(db, raceId),
    db.prepare("SELECT c.id, c.car, c.owner_id AS ownerId, COALESCE(u.username, c.owner_id) AS ownerName, c.insured, c.insurance_paid AS insurancePaid FROM owner_cars c LEFT JOIN users u ON u.roblox_id = c.owner_id WHERE c.race_id = ? ORDER BY c.created_at").bind(raceId).all<{ id: string; car: string; ownerId: string; ownerName: string; insured: number; insurancePaid: number }>(),
    db.prepare("SELECT car_id AS carId, roblox_id AS id, username, paid FROM owner_car_drivers WHERE car_id IN (SELECT id FROM owner_cars WHERE race_id = ?) ORDER BY rowid").bind(raceId).all<{ carId: string; id: string; username: string; paid: number }>(),
  ]);
  return cars.results.map((c) => {
    const cls = classes.find((k) => k.cars.some((x) => x.name.toLowerCase() === c.car.toLowerCase()));
    return {
      id: c.id,
      car: c.car,
      class: classOf(classes, c.car),
      ownerId: c.ownerId,
      ownerName: c.ownerName,
      insured: !!c.insured,
      insurancePaid: !!c.insurancePaid,
      price: cls?.cars.find((x) => x.name.toLowerCase() === c.car.toLowerCase())?.insurance ?? "",
      drivers: drivers.results.filter((d) => d.carId === c.id).map((d) => ({ id: d.id, username: d.username, paid: !!d.paid })),
    };
  });
}

/** The people who race an owner's car, as the timing page stages them: owner first, then the co-drivers. */
export async function ownerDriversOf(db: D1Database, raceId: string): Promise<{ userId: string; name: string; car: string }[]> {
  const [owners, co] = await Promise.all([
    db.prepare("SELECT c.owner_id AS userId, COALESCE(u.username, c.owner_id) AS name, c.car FROM owner_cars c LEFT JOIN users u ON u.roblox_id = c.owner_id WHERE c.race_id = ? AND c.owner_id IN (SELECT roblox_id FROM users) ORDER BY c.created_at").bind(raceId).all<{ userId: string; name: string; car: string }>(),
    db.prepare("SELECT d.roblox_id AS userId, d.username AS name, c.car FROM owner_car_drivers d JOIN owner_cars c ON c.id = d.car_id WHERE c.race_id = ? ORDER BY d.rowid").bind(raceId).all<{ userId: string; name: string; car: string }>(),
  ]);
  const seen = new Set<string>();
  return [...owners.results, ...co.results].filter((d) => (seen.has(d.userId) ? false : (seen.add(d.userId), true)));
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

/** Everything an owner or driver sees of one event's Owners' Cup. */
owners.get("/:raceId", async (c) => {
  const raceId = c.req.param("raceId");
  const me = c.get("me");
  const [settings, cars] = await Promise.all([ownerSettings(c.env.DB, raceId), ownerCarsOf(c.env.DB, raceId)]);
  const classes = await classesOf(c.env.DB, raceId);
  const mine = cars.filter((x) => x.ownerId === me.id || x.drivers.some((d) => d.id === me.id));
  const number = settings.numbers && me.via === "roblox" ? ((await numbersOf(c.env.DB, raceId)).get(me.id) ?? null) : null;
  return c.json({ settings, classes: classes.map((k) => ({ name: k.name, cars: k.cars })), mine, number });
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

async function openEvent(c: C, raceId: string): Promise<Response | OwnerSettings> {
  const race = await c.env.DB.prepare("SELECT status, expires_at AS expiresAt FROM races WHERE id = ?").bind(raceId).first<{ status: string; expiresAt: number }>();
  if (!race) return c.json({ error: "not_found" }, 404);
  const s = await ownerSettings(c.env.DB, raceId);
  if (!s.enabled) return c.json({ error: "owners_off" }, 409);
  if (race.status === "archived" || race.expiresAt <= Date.now()) return c.json({ error: "race_ended" }, 409);
  return s;
}

/** A car the person owns, or any car for a races admin. */
async function ownCar(c: C, id: string): Promise<{ id: string; raceId: string; ownerId: string } | Response> {
  const car = await c.env.DB.prepare("SELECT id, race_id AS raceId, owner_id AS ownerId FROM owner_cars WHERE id = ?").bind(id).first<{ id: string; raceId: string; ownerId: string }>();
  if (!car) return c.json({ error: "not_found" }, 404);
  const me = c.get("me");
  if (car.ownerId !== me.id && !hasRole(me, "admin", "races")) return c.json({ error: "forbidden" }, 403);
  return car;
}

/** Enter a car: the owner picks a model from the classes of the event's championship. */
owners.post("/:raceId/cars", async (c) => {
  const raceId = c.req.param("raceId");
  const me = c.get("me");
  if (me.via !== "roblox") return c.json({ error: "forbidden" }, 403);
  const s = await openEvent(c, raceId);
  if (s instanceof Response) return s;
  const b = (await c.req.json().catch(() => ({}))) as { car?: unknown; insured?: unknown };
  const car = text(b.car, 60);
  const classes = await classesOf(c.env.DB, raceId);
  if (!car || !classOf(classes, car)) return c.json({ error: "invalid_car" }, 400);
  if (await c.env.DB.prepare("SELECT 1 FROM owner_cars WHERE race_id = ? AND owner_id = ?").bind(raceId, me.id).first()) return c.json({ error: "already_entered" }, 409);
  if (await c.env.DB.prepare("SELECT 1 FROM owner_car_drivers d JOIN owner_cars o ON o.id = d.car_id WHERE o.race_id = ? AND d.roblox_id = ?").bind(raceId, me.id).first()) return c.json({ error: "already_driver" }, 409);
  const id = newId();
  await c.env.DB.prepare("INSERT INTO owner_cars (id, race_id, owner_id, car, insured, created_at) VALUES (?, ?, ?, ?, ?, ?)").bind(id, raceId, me.id, classes.flatMap((k) => k.cars).find((x) => x.name.toLowerCase() === car.toLowerCase())!.name, b.insured === true ? 1 : 0, Date.now()).run();
  c.executionCtx.waitUntil(stageRace(c, raceId));
  return c.json({ id });
});

owners.patch("/cars/:id", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  const b = (await c.req.json().catch(() => ({}))) as { insured?: unknown; insurancePaid?: unknown };
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (typeof b.insured === "boolean") { sets.push("insured = ?"); vals.push(b.insured ? 1 : 0); if (!b.insured) { sets.push("insurance_paid = 0"); } }
  if (typeof b.insurancePaid === "boolean") { sets.push("insurance_paid = ?"); vals.push(b.insurancePaid ? 1 : 0); }
  if (!sets.length) return c.json({ error: "invalid" }, 400);
  await c.env.DB.prepare(`UPDATE owner_cars SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, car.id).run();
  return c.json({ ok: true });
});

owners.delete("/cars/:id", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  await c.env.DB.batch([c.env.DB.prepare("DELETE FROM owner_car_drivers WHERE car_id = ?").bind(car.id), c.env.DB.prepare("DELETE FROM owner_cars WHERE id = ?").bind(car.id)]);
  c.executionCtx.waitUntil(stageRace(c, car.raceId));
  return c.json({ ok: true });
});

owners.post("/cars/:id/drivers", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  const username = cleanUsername(((await c.req.json().catch(() => ({}))) as { username?: unknown }).username);
  if (!username) return c.json({ error: "invalid_username" }, 400);
  const user = await resolveUser(c, username);
  if (user instanceof Response) return user;
  if (user.id === car.ownerId) return c.json({ error: "is_owner" }, 409);
  if (await c.env.DB.prepare("SELECT 1 FROM owner_car_drivers d JOIN owner_cars o ON o.id = d.car_id WHERE o.race_id = ? AND d.roblox_id = ?").bind(car.raceId, user.id).first()) return c.json({ error: "already_driver" }, 409);
  if (await c.env.DB.prepare("SELECT 1 FROM owner_cars WHERE race_id = ? AND owner_id = ?").bind(car.raceId, user.id).first()) return c.json({ error: "is_owner_elsewhere" }, 409);
  await c.env.DB.prepare("INSERT INTO owner_car_drivers (car_id, roblox_id, username) VALUES (?, ?, ?)").bind(car.id, user.id, user.username).run();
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

owners.delete("/cars/:id/drivers/:uid", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  await c.env.DB.prepare("DELETE FROM owner_car_drivers WHERE car_id = ? AND roblox_id = ?").bind(car.id, c.req.param("uid")).run();
  c.executionCtx.waitUntil(stageRace(c, car.raceId));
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
    const s: OwnerSettings = { enabled: b.enabled === true, partner: text(b.partner, 120), instructions: text(b.instructions, 1000), numbers: b.numbers === true };
    await c.env.DB.prepare(
      "INSERT INTO owner_settings (race_id, enabled, partner, instructions, numbers) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT(race_id) DO UPDATE SET enabled = ?2, partner = ?3, instructions = ?4, numbers = ?5",
    ).bind(id, s.enabled ? 1 : 0, s.partner, s.instructions, s.numbers ? 1 : 0).run();
    const ids = (await c.env.DB.prepare("SELECT id FROM sessions WHERE race_id = ? AND ends_at > ?").bind(id, Date.now()).all<{ id: string }>()).results.map((r) => r.id);
    c.executionCtx.waitUntil(syncSessions(c.env, ids).catch((e) => console.error("syncSessions failed", e)));
    return c.json({ ok: true });
  });
}
