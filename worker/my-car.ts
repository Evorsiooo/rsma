import { Hono, type Context } from "hono";
import { getCookie } from "hono/cookie";
import type { Me } from "../shared/types";
import { classOf, type ChampClass } from "../shared/championships";
import { getMe } from "./auth";
import { SESSION_COOKIE } from "./auth/session";
import { cleanUsername, resolveUser, type AdminEnv } from "./admin";
import { parseCars } from "./sessions";
import { syncSessions } from "./stage";
import { classesOf, ownerCarsOf, ownerSettings, priceOf } from "./owners";

type E = { Bindings: AdminEnv; Variables: { me: Me } };
type C = Context<E>;

/** My Car: the cars a person owns and where they are entered. Only people an admin added as car owners can use it. */
export const myCar = new Hono<E>();

const newId = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
const text = (v: unknown, n: number) => (typeof v === "string" ? v.trim().slice(0, n) : "");

myCar.use("*", async (c, next) => {
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me || me.via !== "roblox") return c.json({ error: "unauthorized" }, 401);
  c.set("me", me);
  await next();
});

const isOwner = async (c: C) => !!(await c.env.DB.prepare("SELECT 1 FROM car_owners WHERE roblox_id = ?").bind(c.get("me").id).first());

/** Every car model of every championship, with its class: what can be added to My Car. */
async function allModels(db: D1Database): Promise<{ name: string; class: string; championship: string }[]> {
  const rows = (await db.prepare("SELECT c.name AS class, c.cars, ch.name AS championship FROM classes c JOIN championships ch ON ch.id = c.championship_id ORDER BY ch.created_at, c.position").all<{ class: string; cars: string; championship: string }>()).results;
  return rows.flatMap((r) => parseCars(r.cars).map((x) => ({ name: x.name, class: r.class, championship: r.championship })));
}

async function stageRace(c: C, raceId: string) {
  const ids = (await c.env.DB.prepare("SELECT id FROM sessions WHERE race_id = ? AND ends_at > ?").bind(raceId, Date.now()).all<{ id: string }>()).results.map((r) => r.id);
  await syncSessions(c.env, ids).catch((e) => console.error("syncSessions failed", e));
}

myCar.get("/access", async (c) => c.json({ owner: await isOwner(c) }));

myCar.get("/", async (c) => {
  if (!(await isOwner(c))) return c.json({ error: "forbidden" }, 403);
  const me = c.get("me");
  const db = c.env.DB;
  const now = Date.now();
  const [cars, races, mine, models] = await Promise.all([
    db.prepare("SELECT id, car FROM cars WHERE owner_id = ? ORDER BY created_at").bind(me.id).all<{ id: string; car: string }>(),
    db
      .prepare(
        `SELECT r.id, r.name, (SELECT name FROM championships WHERE id = r.championship_id) AS championship,
           (SELECT MIN(deadline) FROM session_registration g JOIN sessions x ON x.id = g.session_id WHERE x.race_id = r.id AND g.follows IS NULL) AS closes,
           (SELECT MIN(opens_at) FROM session_registration g JOIN sessions x ON x.id = g.session_id WHERE x.race_id = r.id AND g.follows IS NULL) AS opens
         FROM races r WHERE r.entry_type = 'owners' AND r.status = 'active' AND r.expires_at > ? ORDER BY r.expires_at`,
      )
      .bind(now)
      .all<{ id: string; name: string; championship: string | null; closes: number | null; opens: number | null }>(),
    db.prepare("SELECT race_id AS raceId, car FROM owner_cars WHERE owner_id = ?").bind(me.id).all<{ raceId: string; car: string }>(),
    allModels(db),
  ]);
  return c.json({
    cars: cars.results.map((x) => ({ id: x.id, car: x.car })),
    events: races.results.map((r) => ({
      raceId: r.id,
      name: r.name,
      championship: r.championship ?? "",
      opens: r.opens,
      closes: r.closes,
      open: (r.opens === null || r.opens <= now) && (r.closes === null || now <= r.closes),
      entered: mine.results.filter((x) => x.raceId === r.id).map((x) => x.car),
    })),
    models,
  });
});

/** One event for the signed-in owner: each of their cars that can enter it, with its entry, insurance and drivers. */
myCar.get("/events/:raceId", async (c) => {
  if (!(await isOwner(c))) return c.json({ error: "forbidden" }, 403);
  const raceId = c.req.param("raceId") ?? "";
  const me = c.get("me");
  const db = c.env.DB;
  const race = await db.prepare("SELECT id, name, status, expires_at AS expiresAt, entry_type AS entryType, championship_id AS championshipId, (SELECT name FROM championships WHERE id = races.championship_id) AS championship FROM races WHERE id = ?").bind(raceId).first<{ id: string; name: string; status: string; expiresAt: number; entryType: string; championshipId: string; championship: string | null }>();
  if (!race || race.entryType !== "owners") return c.json({ error: "not_found" }, 404);
  const [cars, entries, settings, classes, reg] = await Promise.all([
    db.prepare("SELECT id, car FROM cars WHERE owner_id = ? ORDER BY created_at").bind(me.id).all<{ id: string; car: string }>(),
    ownerCarsOf(db, raceId),
    ownerSettings(db, raceId),
    classesOf(db, raceId),
    db.prepare("SELECT MIN(opens_at) AS opens, MIN(deadline) AS closes FROM session_registration g JOIN sessions x ON x.id = g.session_id WHERE x.race_id = ? AND g.follows IS NULL").bind(raceId).first<{ opens: number | null; closes: number | null }>(),
  ]);
  const now = Date.now();
  const mine = entries.filter((e) => e.ownerId === me.id);
  return c.json({
    race: { id: race.id, name: race.name, championship: race.championship ?? "", ended: race.status === "archived" || race.expiresAt <= now, opens: reg?.opens ?? null, closes: reg?.closes ?? null, open: (reg?.opens == null || reg.opens <= now) && (reg?.closes == null || now <= reg.closes) },
    settings: { partner: settings.partner, instructions: settings.instructions },
    cars: cars.results
      .filter((x) => classOf(classes, x.car))
      .map((x) => {
        const e = mine.find((m) => m.car.toLowerCase() === x.car.toLowerCase());
        const price = priceOf(settings.prices, x.car);
        return { id: x.id, car: x.car, class: classOf(classes, x.car), price, entry: e ? { id: e.id, insured: e.insured, drivers: e.drivers.map((d) => ({ id: d.id, username: d.username, paid: d.paid })) } : null };
      }),
  });
});

async function ownCar(c: C, id: string) {
  const car = await c.env.DB.prepare("SELECT id, car, owner_id AS ownerId FROM cars WHERE id = ?").bind(id).first<{ id: string; car: string; ownerId: string }>();
  if (!car) return c.json({ error: "not_found" }, 404);
  if (car.ownerId !== c.get("me").id) return c.json({ error: "forbidden" }, 403);
  return car;
}

myCar.post("/cars", async (c) => {
  if (!(await isOwner(c))) return c.json({ error: "forbidden" }, 403);
  const b = (await c.req.json().catch(() => ({}))) as { car?: unknown };
  const name = text(b.car, 60);
  const model = (await allModels(c.env.DB)).find((m) => m.name.toLowerCase() === name.toLowerCase());
  if (!model) return c.json({ error: "invalid_car" }, 400);
  const id = newId("car");
  await c.env.DB.prepare("INSERT INTO cars (id, owner_id, car, created_at) VALUES (?, ?, ?, ?)").bind(id, c.get("me").id, model.name, Date.now()).run();
  return c.json({ id });
});

myCar.delete("/cars/:id", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  if (await c.env.DB.prepare("SELECT 1 FROM owner_cars o JOIN races r ON r.id = o.race_id WHERE o.car_id = ? AND r.status = 'active' AND r.expires_at > ?").bind(car.id, Date.now()).first()) return c.json({ error: "entered" }, 409);
  await c.env.DB.prepare("DELETE FROM cars WHERE id = ?").bind(car.id).run();
  return c.json({ ok: true });
});

async function ownEntry(c: C, id: string) {
  const e = await c.env.DB.prepare("SELECT id, race_id AS raceId, owner_id AS ownerId FROM owner_cars WHERE id = ?").bind(id).first<{ id: string; raceId: string; ownerId: string }>();
  if (!e) return c.json({ error: "not_found" }, 404);
  if (e.ownerId !== c.get("me").id) return c.json({ error: "forbidden" }, 403);
  return e;
}

/** Adds a driver to the car for this event only. The owner is not a driver unless added here. */
myCar.post("/entries/:id/drivers", async (c) => {
  const e = await ownEntry(c, c.req.param("id") ?? "");
  if (e instanceof Response) return e;
  const username = cleanUsername(((await c.req.json().catch(() => ({}))) as { username?: unknown }).username);
  if (!username) return c.json({ error: "invalid_username" }, 400);
  const user = await resolveUser(c as never, username);
  if (user instanceof Response) return user;
  const db = c.env.DB;
  if (await db.prepare("SELECT 1 FROM owner_car_drivers d JOIN owner_cars o ON o.id = d.car_id WHERE o.race_id = ? AND d.roblox_id = ?").bind(e.raceId, user.id).first()) return c.json({ error: "already_driver" }, 409);
  if (await db.prepare("SELECT 1 FROM owner_cars WHERE race_id = ? AND owner_id = ? AND id != ?").bind(e.raceId, user.id, e.id).first()) return c.json({ error: "is_owner_elsewhere" }, 409);
  await db.prepare("INSERT INTO owner_car_drivers (car_id, roblox_id, username) VALUES (?, ?, ?)").bind(e.id, user.id, user.username).run();
  c.executionCtx.waitUntil(stageRace(c, e.raceId));
  return c.json({ ok: true });
});

myCar.delete("/entries/:id/drivers/:uid", async (c) => {
  const e = await ownEntry(c, c.req.param("id") ?? "");
  if (e instanceof Response) return e;
  await c.env.DB.prepare("DELETE FROM owner_car_drivers WHERE car_id = ? AND roblox_id = ?").bind(e.id, c.req.param("uid") ?? "").run();
  c.executionCtx.waitUntil(stageRace(c, e.raceId));
  return c.json({ ok: true });
});

/** Enters the car in an event; its drivers come along. */
myCar.post("/cars/:id/entries", async (c) => {
  const car = await ownCar(c, c.req.param("id") ?? "");
  if (car instanceof Response) return car;
  const b = (await c.req.json().catch(() => ({}))) as { raceId?: unknown; insured?: unknown };
  const raceId = typeof b.raceId === "string" ? b.raceId : "";
  const db = c.env.DB;
  const race = await db.prepare("SELECT status, expires_at AS expiresAt, entry_type AS entryType, championship_id AS championshipId FROM races WHERE id = ?").bind(raceId).first<{ status: string; expiresAt: number; entryType: string; championshipId: string }>();
  if (!race) return c.json({ error: "not_found" }, 404);
  if (race.entryType !== "owners") return c.json({ error: "owners_off" }, 409);
  if (race.status === "archived" || race.expiresAt <= Date.now()) return c.json({ error: "race_ended" }, 409);
  const reg = await db.prepare("SELECT MIN(opens_at) AS opens, MIN(deadline) AS closes FROM session_registration g JOIN sessions x ON x.id = g.session_id WHERE x.race_id = ? AND g.follows IS NULL").bind(raceId).first<{ opens: number | null; closes: number | null }>();
  if (reg?.closes != null && Date.now() > reg.closes) return c.json({ error: "not_open" }, 409);
  const classes = (await db.prepare("SELECT id, name, cars FROM classes WHERE championship_id = ?").bind(race.championshipId).all<{ id: string; name: string; cars: string }>()).results.map((r) => ({ id: r.id, name: r.name, cars: parseCars(r.cars) })) as ChampClass[];
  if (!classOf(classes, car.car)) return c.json({ error: "invalid_car" }, 400);
  const me = c.get("me");
  if (await db.prepare("SELECT 1 FROM owner_cars WHERE race_id = ? AND car_id = ?").bind(raceId, car.id).first()) return c.json({ error: "already_entered" }, 409);
  const id = newId("oc");
  await db.prepare("INSERT INTO owner_cars (id, race_id, owner_id, car, insured, created_at, car_id) VALUES (?, ?, ?, ?, ?, ?, ?)").bind(id, raceId, me.id, car.car, b.insured === true ? 1 : 0, Date.now(), car.id).run();
  c.executionCtx.waitUntil(stageRace(c, raceId));
  return c.json({ id });
});

/** Admin routes under /api/admin/car-owners, behind the users role. */
export function mountCarOwnersAdmin(app: Hono<E>, g: import("hono").MiddlewareHandler) {
  const list = async (db: D1Database) => {
    const owners = (await db.prepare("SELECT o.roblox_id AS id, COALESCE(u.username, o.roblox_id) AS username FROM car_owners o LEFT JOIN users u ON u.roblox_id = o.roblox_id ORDER BY lower(COALESCE(u.username, o.roblox_id))").all<{ id: string; username: string }>()).results;
    const cars = (await db.prepare("SELECT owner_id AS ownerId, car FROM cars ORDER BY created_at").all<{ ownerId: string; car: string }>()).results;
    return owners.map((o) => ({ ...o, cars: cars.filter((x) => x.ownerId === o.id).map((x) => x.car) }));
  };
  app.get("/car-owners", g, async (c) => c.json(await list(c.env.DB)));

  /** Car names an owner can be given: the models of every championship. */
  app.get("/car-owners/models", g, async (c) => c.json((await allModels(c.env.DB)).map((m) => ({ name: m.name, class: m.class, championship: m.championship }))));

  app.post("/car-owners", g, async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { username?: unknown; car?: unknown };
    const username = cleanUsername(b.username);
    if (!username) return c.json({ error: "invalid_username" }, 400);
    const car = typeof b.car === "string" ? b.car.trim() : "";
    const model = car ? (await allModels(c.env.DB)).find((m) => m.name.toLowerCase() === car.toLowerCase()) : null;
    if (car && !model) return c.json({ error: "unknown_car" }, 400);
    const user = await resolveUser(c as never, username);
    if (user instanceof Response) return user;
    const stmts = [c.env.DB.prepare("INSERT OR IGNORE INTO car_owners (roblox_id, added_at) VALUES (?, ?)").bind(user.id, Date.now())];
    if (model && !(await c.env.DB.prepare("SELECT 1 FROM cars WHERE owner_id = ? AND lower(car) = lower(?)").bind(user.id, model.name).first())) stmts.push(c.env.DB.prepare("INSERT INTO cars (id, owner_id, car, created_at) VALUES (?, ?, ?, ?)").bind(newId("car"), user.id, model.name, Date.now()));
    await c.env.DB.batch(stmts);
    return c.json({ ok: true });
  });

  app.delete("/car-owners/:id", g, async (c) => {
    const id = c.req.param("id") ?? "";
    if (await c.env.DB.prepare("SELECT 1 FROM owner_cars o JOIN races r ON r.id = o.race_id WHERE o.owner_id = ? AND r.status = 'active' AND r.expires_at > ?").bind(id, Date.now()).first()) return c.json({ error: "entered" }, 409);
    await c.env.DB.prepare("DELETE FROM car_owners WHERE roblox_id = ?").bind(id).run();
    return c.json({ ok: true });
  });

  /** CSV: one owner per line, a Roblox username and optionally a car from a championship's list. With dryRun nothing is saved. */
  app.post("/car-owners/import", g, async (c) => {
    const b = (await c.req.json().catch(() => ({}))) as { text?: unknown; dryRun?: unknown };
    const lines = String(b.text ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (/^"?(roblox )?(user ?name|user)"?\s*([,;\t]|$)/i.test(lines[0] ?? "")) lines.shift();
    lines.splice(300);
    const models = await allModels(c.env.DB);
    const existing = new Set((await c.env.DB.prepare("SELECT roblox_id FROM car_owners").all<{ roblox_id: string }>()).results.map((r) => r.roblox_id));
    const rows: { username: string; car: string | null; error?: string; isNew?: boolean }[] = [];
    for (const line of lines) {
      const [u, ...rest] = line.split(/[,;\t]/).map((x) => x.replace(/^"|"$/g, ""));
      const username = cleanUsername(u);
      const car = rest.join(",").trim();
      if (!username) { rows.push({ username: u.trim(), car: car || null, error: "Not a Roblox username." }); continue; }
      const model = car ? models.find((m) => m.name.toLowerCase() === car.toLowerCase()) : null;
      if (car && !model) { rows.push({ username, car, error: "Car not in any championship's car list." }); continue; }
      rows.push({ username, car: model?.name ?? null });
    }
    if (b.dryRun === true) {
      // Existing owners are looked up by name only when saving; the preview reports the shape of the file.
      return c.json({ rows, errors: rows.filter((r) => r.error).length });
    }
    const out: { username: string; error?: string; isNew?: boolean }[] = [];
    // Look the names up together: one Roblox call per name in a row made large files take minutes.
    const names = [...new Set(rows.filter((r) => !r.error).map((r) => r.username.toLowerCase()))];
    const found = new Map<string, Awaited<ReturnType<typeof resolveUser>>>();
    for (let i = 0; i < names.length; i += 10) await Promise.all(names.slice(i, i + 10).map(async (n) => { found.set(n, await resolveUser(c as never, n)); }));
    for (const r of rows) {
      if (r.error) { out.push({ username: r.username, error: r.error }); continue; }
      const user = found.get(r.username.toLowerCase())!;
      if (user instanceof Response) { out.push({ username: r.username, error: "No Roblox user with that name." }); continue; }
      const isNew = !existing.has(user.id);
      existing.add(user.id);
      const stmts = [c.env.DB.prepare("INSERT OR IGNORE INTO car_owners (roblox_id, added_at) VALUES (?, ?)").bind(user.id, Date.now())];
      if (r.car && !(await c.env.DB.prepare("SELECT 1 FROM cars WHERE owner_id = ? AND lower(car) = lower(?)").bind(user.id, r.car).first())) stmts.push(c.env.DB.prepare("INSERT INTO cars (id, owner_id, car, created_at) VALUES (?, ?, ?, ?)").bind(newId("car"), user.id, r.car, Date.now()));
      await c.env.DB.batch(stmts);
      out.push({ username: user.username, isNew });
    }
    return c.json({ rows: out, errors: out.filter((r) => r.error).length, added: out.filter((r) => !r.error && r.isNew).length, updated: out.filter((r) => !r.error && !r.isNew).length });
  });
}
