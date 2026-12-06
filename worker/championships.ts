import type { Hono, MiddlewareHandler } from "hono";
import { classOf, MAX_CLASSES, MAX_CLASS_CARS, type Championship, type ChampClass } from "../shared/championships";
import type { Me } from "../shared/types";
import type { AdminEnv } from "./admin";
import { parseCars } from "./sessions";

export const DEFAULT_CHAMPIONSHIP = "ch_main";

/** Every championship with its classes. */
export async function loadChampionships(db: D1Database): Promise<Championship[]> {
  const [champs, classes] = await db.batch([
    db.prepare("SELECT id, name, one_car_per_class AS one FROM championships ORDER BY created_at, lower(name)"),
    db.prepare("SELECT championship_id AS championshipId, id, name, cars FROM classes ORDER BY position, lower(name)"),
  ]);
  const by = new Map<string, ChampClass[]>();
  for (const c of classes.results as { championshipId: string; id: string; name: string; cars: string }[]) by.set(c.championshipId, [...(by.get(c.championshipId) ?? []), { id: c.id, name: c.name, cars: parseCars(c.cars) }]);
  return (champs.results as { id: string; name: string; one: number }[]).map((c) => ({ id: c.id, name: c.name, oneCarPerClass: !!c.one, classes: by.get(c.id) ?? [] }));
}

export { classOf };

const newId = (p: string) => `${p}_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
const clean = (v: unknown, n = 60) => (typeof v === "string" ? v.trim().replace(/\s+/g, " ").slice(0, n) : "");

/** Admin routes under /api/admin/championships, behind the races role. */
export function mountChampionshipsAdmin(app: Hono<{ Bindings: AdminEnv; Variables: { me: Me } }>, g: MiddlewareHandler) {
  app.get("/championships", g, async (c) => c.json(await loadChampionships(c.env.DB)));

  app.post("/championships", g, async (c) => {
    const name = clean(((await c.req.json().catch(() => ({}))) as { name?: unknown }).name);
    if (!name) return c.json({ error: "invalid" }, 400);
    if (await c.env.DB.prepare("SELECT 1 FROM championships WHERE name = ?").bind(name).first()) return c.json({ error: "name_taken" }, 409);
    const id = newId("ch");
    await c.env.DB.prepare("INSERT INTO championships (id, name, created_at) VALUES (?, ?, ?)").bind(id, name, Date.now()).run();
    return c.json({ id });
  });

  app.patch("/championships/:id", g, async (c) => {
    const name = clean(((await c.req.json().catch(() => ({}))) as { name?: unknown }).name);
    const id = c.req.param("id") ?? "";
    if (!name) return c.json({ error: "invalid" }, 400);
    if (await c.env.DB.prepare("SELECT 1 FROM championships WHERE name = ? AND id != ?").bind(name, id).first()) return c.json({ error: "name_taken" }, 409);
    const r = await c.env.DB.prepare("UPDATE championships SET name = ? WHERE id = ?").bind(name, id).run();
    return r.meta.changes ? c.json({ ok: true }) : c.json({ error: "not_found" }, 404);
  });

  /** Deleting moves its events and hand-entered results to the first championship that remains; the last one stays. */
  app.delete("/championships/:id", g, async (c) => {
    const id = c.req.param("id") ?? "";
    const other = await c.env.DB.prepare("SELECT id FROM championships WHERE id != ? ORDER BY created_at LIMIT 1").bind(id).first<{ id: string }>();
    if (!other) return c.json({ error: "last_one" }, 409);
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE races SET championship_id = ? WHERE championship_id = ?").bind(other.id, id),
      c.env.DB.prepare("UPDATE championship_events SET championship_id = ? WHERE championship_id = ?").bind(other.id, id),
      c.env.DB.prepare("DELETE FROM classes WHERE championship_id = ?").bind(id),
      c.env.DB.prepare("DELETE FROM championships WHERE id = ?").bind(id),
    ]);
    return c.json({ ok: true });
  });

  /** Replaces all classes of a championship. */
  app.put("/championships/:id/classes", g, async (c) => {
    const id = c.req.param("id") ?? "";
    const b = (await c.req.json().catch(() => ({}))) as { classes?: { id?: unknown; name?: unknown; cars?: unknown }[]; oneCarPerClass?: unknown };
    if (!(await c.env.DB.prepare("SELECT 1 FROM championships WHERE id = ?").bind(id).first())) return c.json({ error: "not_found" }, 404);
    if (!Array.isArray(b.classes) || b.classes.length > MAX_CLASSES) return c.json({ error: "invalid" }, 400);
    const seenNames = new Set<string>();
    const seenCars = new Set<string>();
    const rows: { id: string; name: string; cars: { name: string; insurance: string }[] }[] = [];
    for (const raw of b.classes) {
      const name = clean(raw.name, 40);
      if (!name || seenNames.has(name.toLowerCase())) return c.json({ error: "invalid" }, 400);
      seenNames.add(name.toLowerCase());
      const cars = (Array.isArray(raw.cars) ? raw.cars : []).slice(0, MAX_CLASS_CARS).map((x: { name?: unknown; insurance?: unknown }) => ({ name: clean(x.name), insurance: clean(x.insurance, 30) })).filter((x) => x.name);
      for (const car of cars) {
        if (seenCars.has(car.name.toLowerCase())) return c.json({ error: "car_twice" }, 400);
        seenCars.add(car.name.toLowerCase());
      }
      rows.push({ id: typeof raw.id === "string" && raw.id ? raw.id : newId("cl"), name, cars });
    }
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE championships SET one_car_per_class = ? WHERE id = ?").bind(b.oneCarPerClass === true ? 1 : 0, id),
      c.env.DB.prepare("DELETE FROM classes WHERE championship_id = ?").bind(id),
      ...rows.map((r, i) => c.env.DB.prepare("INSERT INTO classes (id, championship_id, name, cars, position) VALUES (?, ?, ?, ?, ?)").bind(r.id, id, r.name, JSON.stringify(r.cars), i)),
    ]);
    return c.json({ ok: true });
  });
}
