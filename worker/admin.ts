import { Hono, type Context, type MiddlewareHandler } from "hono";
import { getCookie } from "hono/cookie";
import { ENTRY_TYPES, entryDefaults, type EntryType } from "../shared/types";
import type { AdminRace, AdminTeam, AdminUser, Me, Role, SessionSummary, SessionType, TeamKind } from "../shared/types";
import { cleanRoles, parseRoles, type TeamRole } from "../shared/teams";
import { getMe, hasRole, type AuthEnv } from "./auth";
import { SESSION_COOKIE } from "./auth/session";
import { sessionsOf } from "./sessions";
import { resolveUserId } from "./roblox-users";
import { ATTENDANCE_DEFAULT_CLOSES, ATTENDANCE_DEFAULT_OPENS, cleanCloses, cleanMinutes } from "../shared/attendance";
import { rootOf } from "./registration";
import { regSessionsOf, syncRegistered, syncSessions } from "./stage";
import { aiVoiceOn, issueCode, revokeCode, setAiVoice, setTokenMode, tokenMode } from "./access-codes";
import { mountTracksAdmin } from "./tracks";
import { mountStandingsAdmin } from "./standings";
import { mountChampionshipsAdmin } from "./championships";
import { mountOwnersAdmin } from "./owners";
import { mountCarOwnersAdmin } from "./my-car";
import { formatDiscordStewardMessage, getDiscordWebhook, sendDiscordWebhook, setDiscordWebhook } from "./discord";
import { pruneStatements } from "./entries";
import { clearStatements, mountSessionResults } from "./session-results";

export interface AdminEnv extends AuthEnv {
  /** Local development only: point username lookups at a mock server. */
  RACE: DurableObjectNamespace;
  ROBLOX_USERS_BASE?: string;
  ROBLOX_WWW_BASE?: string;
}
type C = Context<{ Bindings: AdminEnv; Variables: { me: Me } }>;

const ROLES: Role[] = ["admin", "users", "races", "steward"];

export const admin = new Hono<{ Bindings: AdminEnv; Variables: { me: Me } }>();

const guard = (...roles: Role[]) => async (c: C, next: () => Promise<void>) => {
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me) return c.json({ error: "unauthorized" }, 401);
  if (!hasRole(me, ...roles)) return c.json({ error: "forbidden" }, 403);
  c.set("me", me);
  await next();
};

/** Resolve a Roblox username to a user we hold by Roblox ID, or the error response to send. */
export async function resolveUser(c: { env: AdminEnv; json: (b: { error: string }, status: 404 | 503) => Response }, username: string): Promise<{ id: string; username: string } | Response> {
  const r = await resolveUserId(c.env, username);
  if ("user" in r) return r.user;
  return c.json({ error: r.error }, r.error === "lookup_failed" ? 503 : 404);
}

const newSessionId = () => `ses_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
const SESSION_TYPES: SessionType[] = ["practice", "timed", "race"];

/** Championship settings of a session from a request body, on top of the current ones. */
function champFields(body: { championship?: unknown; halfPoints?: unknown; scoring?: unknown; windowMs?: unknown }, cur: { championship: boolean; halfPoints: boolean; scoring: string; windowMs: number | null }, type: SessionType) {
  const win = body.windowMs === undefined ? cur.windowMs : body.windowMs === null ? null : Math.round(Number(body.windowMs));
  const ok = type !== "practice";
  return {
    championship: ok && (body.championship !== undefined ? body.championship === true : cur.championship),
    halfPoints: body.halfPoints !== undefined ? body.halfPoints === true : cur.halfPoints,
    scoring: (body.scoring !== undefined ? body.scoring : cur.scoring) === "window" ? "window" : "position",
    windowMs: win != null && Number.isFinite(win) && win >= 1 && win <= 600000 ? win : null,
  };
}

const cleanName = (v: unknown) => (typeof v === "string" ? v.trim().slice(0, 60) : "");
export const cleanUsername = (v: unknown) => (typeof v === "string" && /^[A-Za-z0-9_]{3,20}$/.test(v.trim()) ? v.trim() : "");

mountStandingsAdmin(admin, guard("races") as MiddlewareHandler);
mountChampionshipsAdmin(admin, guard("races") as MiddlewareHandler);
mountOwnersAdmin(admin, guard("races") as MiddlewareHandler);
mountCarOwnersAdmin(admin, guard("users") as MiddlewareHandler);
mountSessionResults(admin, guard("races") as MiddlewareHandler);
mountTracksAdmin(admin, guard("races") as MiddlewareHandler);

// ---- Users ----------------------------------------------------------------

admin.get("/users", guard("users"), async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT u.roblox_id AS id, u.username, u.display_name AS displayName, u.last_login AS lastLogin,
            COALESCE((SELECT group_concat(role) FROM user_roles r WHERE r.roblox_id = u.roblox_id), '') AS roles,
            a.created_at AS codeAt, a.last_used AS codeUsed
     FROM users u LEFT JOIN access_codes a ON a.roblox_id = u.roblox_id ORDER BY lower(u.username)`,
  ).all<Omit<AdminUser, "roles" | "code"> & { roles: string; codeAt: number | null; codeUsed: number | null }>();
  return c.json(
    results.map(({ codeAt, codeUsed, ...u }) => ({
      ...u,
      roles: u.roles ? (u.roles.split(",") as Role[]) : [],
      code: codeAt == null ? null : { at: codeAt, lastUsed: codeUsed },
    })) satisfies AdminUser[],
  );
});

admin.post("/users", guard("users"), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { username?: unknown };
  const username = cleanUsername(body.username);
  if (!username) return c.json({ error: "invalid_username" }, 400);
  const user = await resolveUser(c, username);
  return user instanceof Response ? user : c.json(user);
});

admin.put("/system/token-mode", guard("admin"), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { on?: unknown };
  if (typeof body.on !== "boolean") return c.json({ error: "invalid" }, 400);
  await setTokenMode(c.env.DB, body.on);
  return c.json({ ok: true });
});

admin.put("/system/ai-voice", guard("admin"), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { on?: unknown };
  if (typeof body.on !== "boolean") return c.json({ error: "invalid" }, 400);
  await setAiVoice(c.env.DB, body.on);
  return c.json({ ok: true });
});

admin.put("/system/discord-webhook", guard("admin"), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { url?: unknown };
  if (typeof body.url !== "string") return c.json({ error: "invalid" }, 400);
  const url = body.url.trim();
  if (url) {
    try {
      const u = new URL(url);
      if (u.protocol !== "https:" && u.protocol !== "http:") return c.json({ error: "invalid_url" }, 400);
    } catch {
      return c.json({ error: "invalid_url" }, 400);
    }
  }
  await setDiscordWebhook(c.env.DB, url);
  return c.json({ ok: true });
});

admin.post("/system/discord-webhook/test", guard("admin"), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { url?: unknown };
  let url = typeof body.url === "string" ? body.url.trim() : "";
  if (!url) {
    url = (await getDiscordWebhook(c.env.DB)) ?? "";
  }
  if (!url) return c.json({ error: "no_webhook" }, 400);
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" && u.protocol !== "http:") return c.json({ error: "invalid_url" }, 400);
  } catch {
    return c.json({ error: "invalid_url" }, 400);
  }
  const ok = await sendDiscordWebhook(url, formatDiscordStewardMessage("Test message"));
  if (!ok) return c.json({ error: "delivery_failed" }, 400);
  return c.json({ ok: true });
});

/** A new access code for anyone we hold, including people who never signed in. The old code stops working. */
admin.post("/users/:id/code", guard("admin"), async (c) => {
  const id = c.req.param("id") ?? "";
  if (!(await c.env.DB.prepare("SELECT 1 FROM users WHERE roblox_id = ?").bind(id).first())) return c.json({ error: "not_found" }, 404);
  return c.json(await issueCode(c.env, id, c.get("me").id));
});

admin.delete("/users/:id/code", guard("admin"), async (c) => {
  await revokeCode(c.env.DB, c.req.param("id") ?? "");
  return c.json({ ok: true });
});

admin.put("/users/:id/roles", guard("users"), async (c) => {
  const me = c.get("me");
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { roles?: unknown };
  if (!Array.isArray(body.roles) || !body.roles.every((r) => ROLES.includes(r as Role))) return c.json({ error: "invalid" }, 400);
  const roles = [...new Set(body.roles as Role[])];
  const current = (
    await c.env.DB.prepare("SELECT role FROM user_roles WHERE roblox_id = ?").bind(id).all<{ role: Role }>()
  ).results.map((r) => r.role);
  if (!(await c.env.DB.prepare("SELECT 1 FROM users WHERE roblox_id = ?").bind(id).first())) return c.json({ error: "not_found" }, 404);
  // Only admins may grant or revoke admin.
  const adminChanged = roles.includes("admin") !== current.includes("admin");
  if (adminChanged && !me.roles.includes("admin")) return c.json({ error: "forbidden" }, 403);
  // Never leave the site without an admin.
  if (current.includes("admin") && !roles.includes("admin")) {
    const n = await c.env.DB.prepare("SELECT COUNT(*) AS n FROM user_roles WHERE role = 'admin'").first<{ n: number }>();
    if ((n?.n ?? 0) <= 1) return c.json({ error: "last_admin" }, 409);
  }
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM user_roles WHERE roblox_id = ?").bind(id),
    ...roles.map((r) => c.env.DB.prepare("INSERT INTO user_roles (roblox_id, role) VALUES (?, ?)").bind(id, r)),
  ]);
  return c.json({ ok: true });
});

// ---- Races ----------------------------------------------------------------

async function loadRaces(env: AdminEnv): Promise<AdminRace[]> {
  const { results } = await env.DB.prepare(
    "SELECT id, name, status, expires_at AS expiresAt, track_id AS trackId, championship_id AS championshipId, entry_type AS entryType, (SELECT name FROM championships WHERE id = races.championship_id) AS championship, (EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id) AND NOT EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id AND r.teams = 1)) AS teamsOff FROM races ORDER BY status ASC, expires_at DESC",
  ).all<Omit<AdminRace, "stewards" | "sessions">>();
  const sessions = await sessionsOf(env.DB, results.map((r) => r.id));
  const stew = (
    await env.DB.prepare(
      "SELECT s.race_id AS raceId, u.roblox_id AS id, u.username FROM race_stewards s JOIN users u ON u.roblox_id = s.roblox_id ORDER BY lower(u.username)",
    ).all<{ raceId: string; id: string; username: string }>()
  ).results;
  return results.map((r) => ({ ...r, teamsOff: !!r.teamsOff, sessions: sessions.get(r.id) ?? [], stewards: stew.filter((s) => s.raceId === r.id).map(({ id, username }) => ({ id, username })) }));
}

admin.get("/races", guard("races"), async (c) => c.json(await loadRaces(c.env)));

admin.post("/races", guard("races"), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; expiresAt?: unknown; championshipId?: unknown; entryType?: unknown };
  const name = cleanName(body.name);
  const expiresAt = Number(body.expiresAt);
  const now = Date.now();
  if (!name || !Number.isFinite(expiresAt) || expiresAt <= now) return c.json({ error: "invalid" }, 400);
  let champ: string | null = null;
  if (body.championshipId !== undefined) {
    if (typeof body.championshipId !== "string" || !(await c.env.DB.prepare("SELECT 1 FROM championships WHERE id = ?").bind(body.championshipId).first())) return c.json({ error: "invalid" }, 400);
    champ = body.championshipId;
  }
  const entryType = body.entryType === undefined ? "teams" : body.entryType;
  if (typeof entryType !== "string" || !ENTRY_TYPES.includes(entryType as EntryType)) return c.json({ error: "invalid" }, 400);
  const id = `race_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  // A new event has no sessions: add them from the event's Sessions tab.
  await c.env.DB.prepare("INSERT INTO races (id, name, status, expires_at, created_at, championship_id, entry_type) VALUES (?, ?, 'active', ?, ?, COALESCE(?, (SELECT id FROM championships ORDER BY created_at DESC LIMIT 1)), ?)").bind(id, name, expiresAt, now, champ, entryType).run();
  if (entryType === "owners") await c.env.DB.prepare("INSERT INTO owner_settings (race_id, enabled) VALUES (?, 1) ON CONFLICT(race_id) DO UPDATE SET enabled = 1").bind(id).run();
  return c.json({ id });
});

admin.patch("/races/:id", guard("races"), async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; expiresAt?: unknown; status?: unknown; trackId?: unknown; championshipId?: unknown; entryType?: unknown };
  const sets: string[] = [];
  const vals: unknown[] = [];
  if (body.name !== undefined) {
    const name = cleanName(body.name);
    if (!name) return c.json({ error: "invalid" }, 400);
    sets.push("name = ?");
    vals.push(name);
  }
  if (body.expiresAt !== undefined) {
    const t = Number(body.expiresAt);
    if (!Number.isFinite(t) || t <= 0) return c.json({ error: "invalid" }, 400);
    sets.push("expires_at = ?");
    vals.push(t);
  }
  if (body.status !== undefined) {
    if (body.status !== "active" && body.status !== "archived") return c.json({ error: "invalid" }, 400);
    sets.push("status = ?");
    vals.push(body.status);
  }
  if (body.trackId !== undefined) {
    if (body.trackId !== null && (typeof body.trackId !== "string" || !(await c.env.DB.prepare("SELECT 1 FROM tracks WHERE id = ?").bind(body.trackId).first()))) return c.json({ error: "invalid" }, 400);
    sets.push("track_id = ?");
    vals.push(body.trackId);
  }
  if (body.championshipId !== undefined) {
    if (typeof body.championshipId !== "string" || !(await c.env.DB.prepare("SELECT 1 FROM championships WHERE id = ?").bind(body.championshipId).first())) return c.json({ error: "invalid" }, 400);
    sets.push("championship_id = ?");
    vals.push(body.championshipId);
  }
  let newType: EntryType | null = null;
  if (body.entryType !== undefined) {
    if (typeof body.entryType !== "string" || !ENTRY_TYPES.includes(body.entryType as EntryType)) return c.json({ error: "invalid" }, 400);
    newType = body.entryType as EntryType;
    sets.push("entry_type = ?");
    vals.push(newType);
  }
  if (!sets.length) return c.json({ error: "invalid" }, 400);
  const before = newType ? await c.env.DB.prepare("SELECT entry_type AS t FROM races WHERE id = ?").bind(id).first<{ t: EntryType }>() : null;
  const res = await c.env.DB.prepare(`UPDATE races SET ${sets.join(", ")} WHERE id = ?`).bind(...vals, id).run();
  if (!res.meta.changes) return c.json({ error: "not_found" }, 404);
  if (newType && before && before.t !== newType) {
    const o = entryDefaults(before.t);
    const n = entryDefaults(newType);
    // Sessions that took the event's old default take the new one; a session with its own setting keeps it.
    const stmts = [
      // Leaving custom resets every session; otherwise only sessions that took the old default change.
      before.t === "custom"
        ? c.env.DB.prepare("UPDATE session_registration SET teams = ?1, independents = ?2 WHERE session_id IN (SELECT id FROM sessions WHERE race_id = ?3)").bind(n.teams ? 1 : 0, n.independents ? 1 : 0, id)
        : c.env.DB.prepare("UPDATE session_registration SET teams = ?1, independents = ?2 WHERE teams = ?3 AND independents = ?4 AND session_id IN (SELECT id FROM sessions WHERE race_id = ?5)").bind(n.teams ? 1 : 0, n.independents ? 1 : 0, o.teams ? 1 : 0, o.independents ? 1 : 0, id),
      c.env.DB.prepare("INSERT INTO owner_settings (race_id, enabled) VALUES (?1, ?2) ON CONFLICT(race_id) DO UPDATE SET enabled = ?2").bind(id, newType === "owners" ? 1 : 0),
    ];
    if (!n.teams && newType !== "custom") stmts.push(c.env.DB.prepare("UPDATE sessions SET self_timed = 0 WHERE race_id = ?1 AND NOT EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = ?1 AND r.teams = 1)").bind(id));
    await c.env.DB.batch(stmts);
  }
  return c.json({ ok: true });
});

/** Deletes an archived race with everything under it: sessions, registrations, picks, stewards and the live results of each session. */
admin.delete("/races/:id", guard("races"), async (c) => {
  const id = c.req.param("id") ?? "";
  const race = await c.env.DB.prepare("SELECT status FROM races WHERE id = ?").bind(id).first<{ status: string }>();
  if (!race) return c.json({ error: "not_found" }, 404);
  if (race.status !== "archived") return c.json({ error: "not_archived" }, 409);
  const ids = (await c.env.DB.prepare("SELECT id FROM sessions WHERE race_id = ?").bind(id).all<{ id: string }>()).results.map((r) => r.id);
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM session_picks WHERE session_id IN (SELECT id FROM sessions WHERE race_id = ?1)").bind(id),
    c.env.DB.prepare("DELETE FROM attendance WHERE session_id IN (SELECT id FROM sessions WHERE race_id = ?1)").bind(id),
    c.env.DB.prepare("DELETE FROM registrations WHERE session_id IN (SELECT id FROM sessions WHERE race_id = ?1)").bind(id),
    c.env.DB.prepare("DELETE FROM session_registration WHERE session_id IN (SELECT id FROM sessions WHERE race_id = ?1)").bind(id),
    c.env.DB.prepare("DELETE FROM session_results WHERE session_id IN (SELECT id FROM sessions WHERE race_id = ?1)").bind(id),
    c.env.DB.prepare("DELETE FROM session_result_drivers WHERE session_id IN (SELECT id FROM sessions WHERE race_id = ?1)").bind(id),
    c.env.DB.prepare("DELETE FROM race_stewards WHERE race_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM sessions WHERE race_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM races WHERE id = ?").bind(id),
  ]);
  // The live results are stored per session; clear them too.
  await Promise.all(ids.map((sid) => c.env.RACE.get(c.env.RACE.idFromName(sid)).fetch("http://do/wipe", { method: "POST" }).catch(() => null)));
  return c.json({ ok: true });
});

admin.post("/races/:id/stewards", guard("races"), async (c) => {
  const id = c.req.param("id");
  const body = (await c.req.json().catch(() => ({}))) as { username?: unknown };
  const username = cleanUsername(body.username);
  if (!username) return c.json({ error: "invalid_username" }, 400);
  if (!(await c.env.DB.prepare("SELECT 1 FROM races WHERE id = ?").bind(id).first())) return c.json({ error: "not_found" }, 404);
  const user = await resolveUser(c, username);
  if (user instanceof Response) return user;
  await c.env.DB.prepare("INSERT OR IGNORE INTO race_stewards (race_id, roblox_id) VALUES (?, ?)").bind(id, user.id).run();
  return c.json(user);
});

admin.delete("/races/:id/stewards/:uid", guard("races"), async (c) => {
  await c.env.DB.prepare("DELETE FROM race_stewards WHERE race_id = ? AND roblox_id = ?")
    .bind(c.req.param("id"), c.req.param("uid"))
    .run();
  return c.json({ ok: true });
});

// ---- Sessions -------------------------------------------------------------

/** Next default name: "Practice 3", or "Time trial" for the first of that type. */
async function defaultName(env: AdminEnv, raceId: string, type: SessionType) {
  const label = type === "practice" ? "Practice" : type === "timed" ? "Time trial" : "Race";
  const n = (await env.DB.prepare("SELECT COUNT(*) AS n FROM sessions WHERE race_id = ? AND type = ?").bind(raceId, type).first<{ n: number }>())?.n ?? 0;
  return type === "practice" || n > 0 ? `${label} ${n + 1}` : label;
}

admin.post("/races/:id/sessions", guard("races"), async (c) => {
  const raceId = c.req.param("id") ?? "";
  const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; type?: unknown; startsAt?: unknown; endsAt?: unknown; selfTimed?: unknown; championship?: unknown; halfPoints?: unknown; scoring?: unknown; windowMs?: unknown };
  if (!SESSION_TYPES.includes(body.type as SessionType)) return c.json({ error: "invalid" }, 400);
  const type = body.type as SessionType;
  const startsAt = Number(body.startsAt);
  const endsAt = Number(body.endsAt);
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) return c.json({ error: "invalid_times" }, 400);
  if (!(await c.env.DB.prepare("SELECT 1 FROM races WHERE id = ?").bind(raceId).first())) return c.json({ error: "not_found" }, 404);
  const name = cleanName(body.name) || (await defaultName(c.env, raceId, type));
  const pos = ((await c.env.DB.prepare("SELECT MAX(position) AS m FROM sessions WHERE race_id = ?").bind(raceId).first<{ m: number | null }>())?.m ?? -1) + 1;
  const id = newSessionId();
  const ch = champFields(body, { championship: false, halfPoints: false, scoring: "position", windowMs: null }, type);
  await c.env.DB.prepare("INSERT INTO sessions (id, race_id, name, type, position, starts_at, ends_at, created_at, self_timed, championship, half_points, scoring, window_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(id, raceId, name, type, pos, startsAt, endsAt, Date.now(), type === "practice" && body.selfTimed === true ? 1 : 0, ch.championship ? 1 : 0, ch.halfPoints ? 1 : 0, ch.scoring, ch.windowMs)
    .run();
  await extendExpiry(c.env, raceId, endsAt);
  return c.json({ id });
});

/** An event stays up for a few days after its last session ends, so staff are not asked for an expiry. */
const EXPIRY_GRACE_MS = 3 * 86400_000;
async function extendExpiry(env: AdminEnv, raceId: string, endsAt: number) {
  await env.DB.prepare("UPDATE races SET expires_at = MAX(expires_at, ?) WHERE id = ?").bind(endsAt + EXPIRY_GRACE_MS, raceId).run();
}

admin.patch("/sessions/:id", guard("races"), async (c) => {
  const id = c.req.param("id");
  const cur = await c.env.DB.prepare("SELECT name, type, starts_at AS startsAt, ends_at AS endsAt, self_timed AS selfTimed, staging, championship, half_points AS halfPoints, scoring, window_ms AS windowMs, qualifying_session AS qualifyingSession FROM sessions WHERE id = ?").bind(id).first<Pick<SessionSummary, "name" | "type" | "startsAt" | "endsAt" | "scoring" | "windowMs" | "qualifyingSession"> & { selfTimed: number; staging: number; championship: number; halfPoints: number }>();
  if (!cur) return c.json({ error: "not_found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; type?: unknown; startsAt?: unknown; endsAt?: unknown; selfTimed?: unknown; staging?: unknown; championship?: unknown; halfPoints?: unknown; scoring?: unknown; windowMs?: unknown; qualifyingSession?: unknown };
  const name = body.name !== undefined ? cleanName(body.name) : cur.name;
  const type = body.type !== undefined ? (body.type as SessionType) : cur.type;
  const startsAt = body.startsAt !== undefined ? Number(body.startsAt) : cur.startsAt;
  const endsAt = body.endsAt !== undefined ? Number(body.endsAt) : cur.endsAt;
  if (!name || !SESSION_TYPES.includes(type)) return c.json({ error: "invalid" }, 400);
  if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) return c.json({ error: "invalid_times" }, 400);
  const staging = body.staging !== undefined ? body.staging === true : !!cur.staging;
  const selfTimed = type === "practice" && (body.selfTimed !== undefined ? body.selfTimed === true : !!cur.selfTimed);
  const ch = champFields(body, { championship: !!cur.championship, halfPoints: !!cur.halfPoints, scoring: cur.scoring, windowMs: cur.windowMs }, type);
  // The grid comes from another session of the same race, or automatically, or not at all.
  let qualifying = cur.qualifyingSession;
  if (body.qualifyingSession !== undefined) {
    const q = body.qualifyingSession;
    if (q === null || q === "none") qualifying = q;
    else if (typeof q === "string" && q !== id && (await c.env.DB.prepare("SELECT 1 FROM sessions WHERE id = ? AND race_id = (SELECT race_id FROM sessions WHERE id = ?)").bind(q, id).first())) qualifying = q;
    else return c.json({ error: "invalid" }, 400);
  }
  await c.env.DB.prepare("UPDATE sessions SET name = ?, type = ?, starts_at = ?, ends_at = ?, self_timed = ?, staging = ?, championship = ?, half_points = ?, scoring = ?, window_ms = ?, qualifying_session = ? WHERE id = ?")
    .bind(name, type, startsAt, endsAt, selfTimed ? 1 : 0, staging ? 1 : 0, ch.championship ? 1 : 0, ch.halfPoints ? 1 : 0, ch.scoring, ch.windowMs, qualifying, id)
    .run();
  const raceOf = await c.env.DB.prepare("SELECT race_id AS id FROM sessions WHERE id = ?").bind(id).first<{ id: string }>();
  if (raceOf) await extendExpiry(c.env, raceOf.id, endsAt);
  return c.json({ ok: true });
});

admin.delete("/sessions/:id", guard("races"), async (c) => {
  const sid = c.req.param("id") ?? "";
  const followers = await followersOf(c.env, sid);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE session_registration SET follows = NULL WHERE follows = ?").bind(sid),
    c.env.DB.prepare("DELETE FROM session_picks WHERE session_id = ?").bind(sid),
    c.env.DB.prepare("DELETE FROM attendance WHERE session_id = ?").bind(sid),
    c.env.DB.prepare("DELETE FROM registrations WHERE session_id = ?").bind(sid),
    c.env.DB.prepare("DELETE FROM session_registration WHERE session_id = ?").bind(sid),
    c.env.DB.prepare("UPDATE sessions SET qualifying_session = NULL WHERE qualifying_session = ?").bind(sid),
    c.env.DB.prepare("DELETE FROM sessions WHERE id = ?").bind(sid),
    ...clearStatements(c.env.DB, sid),
    ...pruneStatements(c.env.DB),
  ]);
  await syncSessions(c.env, followers);
  return c.json({ ok: true });
});

/** Sessions linked directly to this one's registration. */
async function followersOf(env: AdminEnv, sid: string): Promise<string[]> {
  return (await env.DB.prepare("SELECT session_id AS id FROM session_registration WHERE follows = ?").bind(sid).all<{ id: string }>()).results.map((r) => r.id);
}

/** Registration settings for a session: window, spots per kind, factory reserve, independents, and the session it shares registration with. */
admin.put("/sessions/:id/registration", guard("races"), async (c) => {
  const id = c.req.param("id") ?? "";
  if (!(await c.env.DB.prepare("SELECT 1 FROM sessions WHERE id = ?").bind(id).first())) return c.json({ error: "not_found" }, 404);
  const b = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
  const num = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 999 ? (v as number) : null);
  const follows = typeof b.follows === "string" && b.follows ? b.follows : null;
  let opensAt = Number(b.opensAt);
  let deadline = Number(b.deadline);
  let [drivers, employees, spectators, reserved] = [num(b.drivers), num(b.employees), num(b.spectators), num(b.factoryReserved)];
  let capIn: unknown = b.teamCap;
  let endurance = b.endurance === true;
  let carsPerTeam = num(b.carsPerTeam ?? 0);
  let seatsPerCar = num(b.seatsPerCar ?? 0);
  if (follows) {
    // Linked: the first session of the group sets the window and the numbers, and the group must be in the same race with no loop.
    const same = await c.env.DB.prepare("SELECT 1 FROM sessions a JOIN sessions b ON a.race_id = b.race_id WHERE a.id = ? AND b.id = ?").bind(id, follows).first();
    const head = await rootOf(c.env, follows);
    let loop = follows === id;
    for (let cur: string | null | undefined = follows, i = 0; cur && !loop && i < 20; i++) {
      cur = (await c.env.DB.prepare("SELECT follows FROM session_registration WHERE session_id = ?").bind(cur).first<{ follows: string | null }>())?.follows;
      loop = cur === id;
    }
    const w = await c.env.DB.prepare(
      "SELECT opens_at AS opensAt, deadline, drivers, employees, spectators, factory_reserved AS factoryReserved, team_cap AS teamCap, endurance, cars_per_team AS carsPerTeam, seats_per_car AS seatsPerCar FROM session_registration WHERE session_id = ?",
    )
      .bind(head)
      .first<{ opensAt: number; deadline: number; drivers: number; employees: number; spectators: number; factoryReserved: number; teamCap: number | null; endurance: number; carsPerTeam: number; seatsPerCar: number }>();
    if (!same || !w || loop) return c.json({ error: "invalid_link" }, 400);
    if (await c.env.DB.prepare("SELECT 1 FROM registrations WHERE session_id = ?").bind(id).first()) return c.json({ error: "has_registrations" }, 409);
    ({ opensAt, deadline, drivers, employees, spectators } = w);
    reserved = w.factoryReserved;
    capIn = w.teamCap;
    ({ carsPerTeam, seatsPerCar } = w);
    endurance = !!w.endurance;
  }
  if (!Number.isFinite(opensAt) || !Number.isFinite(deadline) || deadline <= opensAt) return c.json({ error: "invalid_times" }, 400);
  if (carsPerTeam === null || seatsPerCar === null || (endurance && (carsPerTeam < 1 || seatsPerCar < 1))) return c.json({ error: "invalid" }, 400);
  // Cars cannot be switched off while any exist: staff remove them first.
  if (!endurance && !follows && (await c.env.DB.prepare("SELECT 1 FROM entries WHERE root_session = ?").bind(id).first())) return c.json({ error: "has_cars" }, 409);
  let teamLimit = b.teamLimit === null || b.teamLimit === undefined ? null : num(b.teamLimit);
  let pickCutoff = b.pickCutoff === null || b.pickCutoff === undefined ? null : Number(b.pickCutoff);
  if ((b.teamLimit != null && teamLimit === null) || (pickCutoff !== null && !Number.isFinite(pickCutoff))) return c.json({ error: "invalid" }, 400);
  if (endurance) {
    // The lineups replace the per-team driver limit. Its stored value is kept, so switching endurance off brings it back.
    // The cutoff is when team managers' lineups lock (blank for the session start).
    const old = await c.env.DB.prepare("SELECT team_limit AS teamLimit FROM session_registration WHERE session_id = ?").bind(id).first<{ teamLimit: number | null }>();
    teamLimit = old?.teamLimit ?? null;
  }
  const teamCap = capIn === null || capIn === undefined ? null : num(capIn);
  if (drivers === null || employees === null || spectators === null || reserved === null || (capIn != null && teamCap === null)) return c.json({ error: "invalid" }, 400);
  const attendOpens = b.attendanceOpens === undefined ? ATTENDANCE_DEFAULT_OPENS : cleanMinutes(b.attendanceOpens);
  const attendCloses = attendOpens === null ? null : b.attendanceCloses === undefined ? ATTENDANCE_DEFAULT_CLOSES : cleanCloses(b.attendanceCloses, attendOpens);
  if (attendOpens === null || attendCloses === null) return c.json({ error: "invalid" }, 400);
  await c.env.DB.prepare(
    `INSERT INTO session_registration (session_id, opens_at, deadline, drivers, employees, spectators, factory_reserved, independents, follows, team_cap, team_limit, pick_cutoff, endurance, cars_per_team, seats_per_car, attendance, attendance_opens, attendance_closes, teams)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19)
     ON CONFLICT(session_id) DO UPDATE SET opens_at = ?2, deadline = ?3, drivers = ?4, employees = ?5, spectators = ?6, factory_reserved = ?7, independents = ?8, follows = ?9, team_cap = ?10, team_limit = ?11, pick_cutoff = ?12, endurance = ?13, cars_per_team = ?14, seats_per_car = ?15, attendance = ?16, attendance_opens = ?17, attendance_closes = ?18, teams = ?19`,
  )
    .bind(id, opensAt, deadline, drivers, employees, spectators, reserved, b.independents === true ? 1 : 0, follows, teamCap, teamLimit, pickCutoff, endurance ? 1 : 0, carsPerTeam, seatsPerCar, b.attendance === true ? 1 : 0, attendOpens, attendCloses, b.teams === false ? 0 : 1)
    .run();
  // Teams time themselves only where teams take part: when no session of the event takes teams, self-timing is switched off.
  await c.env.DB.prepare(
    `UPDATE sessions SET self_timed = 0 WHERE self_timed = 1 AND race_id = (SELECT race_id FROM sessions WHERE id = ?1)
     AND EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = sessions.race_id)
     AND NOT EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = sessions.race_id AND r.teams = 1)`,
  ).bind(id).run();
  await syncRegistered(c.env, id);
  return c.json({ ok: true });
});

/**
 * Moves a registration's home to another session that shares it: the entries, cars and shared settings go to `to`,
 * and the old first session now follows it. Staff do this when they take the first session out of a registration.
 */
admin.post("/sessions/:id/registration/root", guard("races"), async (c) => {
  const from = c.req.param("id") ?? "";
  const to = ((await c.req.json().catch(() => ({}))) as { to?: unknown }).to;
  if (typeof to !== "string" || to === from || (await rootOf(c.env, to)) !== from || (await rootOf(c.env, from)) !== from) return c.json({ error: "invalid_link" }, 400);
  const w = await c.env.DB.prepare(
    "SELECT opens_at AS opensAt, deadline, drivers, employees, spectators, factory_reserved AS factoryReserved, team_cap AS teamCap, endurance, cars_per_team AS carsPerTeam, seats_per_car AS seatsPerCar, pick_cutoff AS pickCutoff FROM session_registration WHERE session_id = ?",
  )
    .bind(from)
    .first<{ opensAt: number; deadline: number; drivers: number; employees: number; spectators: number; factoryReserved: number; teamCap: number | null; endurance: number; carsPerTeam: number; seatsPerCar: number; pickCutoff: number | null }>();
  if (!w) return c.json({ error: "not_found" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE registrations SET session_id = ?1 WHERE session_id = ?2").bind(to, from),
    c.env.DB.prepare("UPDATE entries SET root_session = ?1 WHERE root_session = ?2").bind(to, from),
    c.env.DB.prepare("UPDATE entry_drivers SET root_session = ?1 WHERE root_session = ?2").bind(to, from),
    c.env.DB.prepare("UPDATE session_registration SET follows = ?1 WHERE follows = ?2 AND session_id != ?1").bind(to, from),
    c.env.DB.prepare(
      "UPDATE session_registration SET opens_at = ?2, deadline = ?3, drivers = ?4, employees = ?5, spectators = ?6, factory_reserved = ?7, team_cap = ?8, endurance = ?9, cars_per_team = ?10, seats_per_car = ?11, pick_cutoff = CASE WHEN ?9 = 1 THEN ?12 ELSE pick_cutoff END, follows = NULL WHERE session_id = ?1",
    ).bind(to, w.opensAt, w.deadline, w.drivers, w.employees, w.spectators, w.factoryReserved, w.teamCap, w.endurance, w.carsPerTeam, w.seatsPerCar, w.pickCutoff),
    c.env.DB.prepare("UPDATE session_registration SET follows = ?1 WHERE session_id = ?2").bind(to, from),
  ]);
  await syncSessions(c.env, [from, to]);
  return c.json({ ok: true });
});

/** Turn registration off for a session and clear what was entered. Sessions that followed it keep their own settings, unlinked. */
admin.delete("/sessions/:id/registration", guard("races"), async (c) => {
  const id = c.req.param("id") ?? "";
  const followers = await followersOf(c.env, id);
  await c.env.DB.batch([
    c.env.DB.prepare("UPDATE session_registration SET follows = NULL WHERE follows = ?").bind(id),
    c.env.DB.prepare("DELETE FROM session_picks WHERE session_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM attendance WHERE session_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM registrations WHERE session_id = ?").bind(id),
    c.env.DB.prepare("DELETE FROM session_registration WHERE session_id = ?").bind(id),
    ...pruneStatements(c.env.DB),
  ]);
  await syncSessions(c.env, followers);
  return c.json({ ok: true });
});

// ---- Teams (temporary until team registration) -------------------------------

admin.get("/teams", guard("users"), async (c) => {
  const { results: rows } = await c.env.DB.prepare("SELECT id, name, kind, car, factory_id AS factoryId FROM teams ORDER BY lower(name)").all<{ id: string; name: string; kind: TeamKind; car: string | null; factoryId: string | null }>();
  const results = rows.map((t) => ({ ...t, factoryName: rows.find((f) => f.id === t.factoryId)?.name ?? null }));
  const members = (
    await c.env.DB.prepare(
      "SELECT m.team_id AS teamId, u.roblox_id AS id, u.username, m.roles FROM team_members m JOIN users u ON u.roblox_id = m.roblox_id ORDER BY lower(u.username)",
    ).all<{ teamId: string; id: string; username: string; roles: string }>()
  ).results;
  const inC = (await c.env.DB.prepare("SELECT x.team_id AS teamId, c.id, c.name FROM team_championships x JOIN championships c ON c.id = x.championship_id ORDER BY c.created_at").all<{ teamId: string; id: string; name: string }>()).results;
  const reqs = (await c.env.DB.prepare("SELECT x.team_id AS teamId, c.id, c.name, COALESCE(u.username, '') AS by FROM team_join_requests x JOIN championships c ON c.id = x.championship_id LEFT JOIN users u ON u.roblox_id = x.requested_by ORDER BY x.created_at").all<{ teamId: string; id: string; name: string; by: string }>()).results;
  return c.json(
    results.map((t) => ({
      ...t,
      members: members.filter((m) => m.teamId === t.id).map(({ id, username, roles }) => ({ id, username, roles: parseRoles(roles) })),
      championships: inC.filter((x) => x.teamId === t.id).map(({ id, name }) => ({ id, name })),
      requests: reqs.filter((x) => x.teamId === t.id).map(({ id, name, by }) => ({ id, name, by })),
    })) satisfies AdminTeam[],
  );
});

/** Sets the championships of a team. Taking one away is refused while the team has entries in a running event of it. */
admin.put("/teams/:id/championships", guard("users"), async (c) => {
  const id = c.req.param("id") ?? "";
  const body = (await c.req.json().catch(() => ({}))) as { championshipIds?: unknown };
  if (!(await c.env.DB.prepare("SELECT 1 FROM teams WHERE id = ?").bind(id).first())) return c.json({ error: "not_found" }, 404);
  if (!Array.isArray(body.championshipIds) || body.championshipIds.length === 0 || body.championshipIds.some((x) => typeof x !== "string")) return c.json({ error: "invalid" }, 400);
  const want = [...new Set(body.championshipIds as string[])];
  const known = (await c.env.DB.prepare("SELECT id FROM championships").all<{ id: string }>()).results.map((x) => x.id);
  if (want.some((x) => !known.includes(x))) return c.json({ error: "invalid" }, 400);
  const have = (await c.env.DB.prepare("SELECT championship_id AS id FROM team_championships WHERE team_id = ?").bind(id).all<{ id: string }>()).results.map((x) => x.id);
  for (const gone of have.filter((x) => !want.includes(x))) {
    const busy = await c.env.DB.prepare("SELECT 1 FROM registrations r JOIN sessions s ON s.id = r.session_id JOIN races ra ON ra.id = s.race_id WHERE r.team_id = ? AND ra.championship_id = ? AND ra.status = 'active' AND ra.expires_at > ? LIMIT 1").bind(id, gone, Date.now()).first();
    if (busy) return c.json({ error: "has_entries" }, 409);
  }
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM team_championships WHERE team_id = ?").bind(id),
    ...want.map((x) => c.env.DB.prepare("INSERT INTO team_championships (team_id, championship_id) VALUES (?, ?)").bind(id, x)),
    ...want.map((x) => c.env.DB.prepare("DELETE FROM team_join_requests WHERE team_id = ? AND championship_id = ?").bind(id, x)),
  ]);
  return c.json({ ok: true });
});

/** Approves (POST) or denies (DELETE) a team's request to join a championship. */
admin.post("/teams/:id/requests/:cid", guard("users"), async (c) => {
  const id = c.req.param("id") ?? "";
  const cid = c.req.param("cid") ?? "";
  if (!(await c.env.DB.prepare("SELECT 1 FROM team_join_requests WHERE team_id = ? AND championship_id = ?").bind(id, cid).first())) return c.json({ error: "not_found" }, 404);
  await c.env.DB.batch([
    c.env.DB.prepare("INSERT OR IGNORE INTO team_championships (team_id, championship_id) VALUES (?, ?)").bind(id, cid),
    c.env.DB.prepare("DELETE FROM team_join_requests WHERE team_id = ? AND championship_id = ?").bind(id, cid),
  ]);
  return c.json({ ok: true });
});
admin.delete("/teams/:id/requests/:cid", guard("users"), async (c) => {
  await c.env.DB.prepare("DELETE FROM team_join_requests WHERE team_id = ? AND championship_id = ?").bind(c.req.param("id"), c.req.param("cid")).run();
  return c.json({ ok: true });
});

/** Factory teams need a car; customer teams need the factory team whose car they run. */
async function teamKindFields(env: AdminEnv, body: { kind?: unknown; car?: unknown; factoryId?: unknown }, selfId?: string) {
  if (body.kind === "customer") {
    const factoryId = typeof body.factoryId === "string" ? body.factoryId : "";
    const f = factoryId && factoryId !== selfId ? await env.DB.prepare("SELECT 1 FROM teams WHERE id = ? AND kind = 'factory'").bind(factoryId).first() : null;
    return f ? { kind: "customer" as const, car: null, factoryId } : null;
  }
  const car = cleanName(body.car).slice(0, 40);
  return body.kind === "factory" && car ? { kind: "factory" as const, car, factoryId: null } : null;
}

admin.post("/teams", guard("users"), async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; kind?: unknown; car?: unknown; factoryId?: unknown; championshipIds?: unknown };
  const name = cleanName(body.name).slice(0, 40);
  const k = await teamKindFields(c.env, body);
  if (!name || !k) return c.json({ error: "invalid" }, 400);
  const id = `team_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
  // A new team takes part in the championships picked, or else the first one.
  const known = (await c.env.DB.prepare("SELECT id FROM championships ORDER BY created_at").all<{ id: string }>()).results.map((x) => x.id);
  const picked = Array.isArray(body.championshipIds) ? (body.championshipIds as unknown[]).filter((x): x is string => typeof x === "string" && known.includes(x)) : [];
  const champs = picked.length ? [...new Set(picked)] : known.slice(0, 1);
  try {
    await c.env.DB.batch([
      c.env.DB.prepare("INSERT INTO teams (id, name, created_at, kind, car, factory_id) VALUES (?, ?, ?, ?, ?, ?)").bind(id, name, Date.now(), k.kind, k.car, k.factoryId),
      ...champs.map((x) => c.env.DB.prepare("INSERT INTO team_championships (team_id, championship_id) VALUES (?, ?)").bind(id, x)),
    ]);
  } catch {
    return c.json({ error: "name_taken" }, 409);
  }
  return c.json({ id });
});

admin.patch("/teams/:id", guard("users"), async (c) => {
  const id = c.req.param("id") ?? "";
  const body = (await c.req.json().catch(() => ({}))) as { name?: unknown; kind?: unknown; car?: unknown; factoryId?: unknown };
  const cur = await c.env.DB.prepare("SELECT name, kind FROM teams WHERE id = ?").bind(id).first<{ name: string; kind: string }>();
  if (!cur) return c.json({ error: "not_found" }, 404);
  const name = body.name !== undefined ? cleanName(body.name).slice(0, 40) : cur.name;
  const k = await teamKindFields(c.env, body, id);
  if (!name || !k) return c.json({ error: "invalid" }, 400);
  if (k.kind === "customer" && (await c.env.DB.prepare("SELECT 1 FROM teams WHERE factory_id = ?").bind(id).first())) return c.json({ error: "has_customers" }, 409);
  try {
    await c.env.DB.prepare("UPDATE teams SET name = ?, kind = ?, car = ?, factory_id = ? WHERE id = ?").bind(name, k.kind, k.car, k.factoryId, id).run();
  } catch {
    return c.json({ error: "name_taken" }, 409);
  }
  return c.json({ ok: true });
});

admin.delete("/teams/:id", guard("users"), async (c) => {
  if (await c.env.DB.prepare("SELECT 1 FROM teams WHERE factory_id = ?").bind(c.req.param("id")).first()) return c.json({ error: "has_customers" }, 409);
  const sessions = await regSessionsOf(c.env, c.req.param("id") ?? "");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM registrations WHERE team_id = ?").bind(c.req.param("id")),
    c.env.DB.prepare("DELETE FROM teams WHERE id = ?").bind(c.req.param("id")),
    ...pruneStatements(c.env.DB),
  ]);
  await syncSessions(c.env, sessions);
  return c.json({ ok: true });
});

/** Only one Team Principal per team. */
async function principalTaken(env: AdminEnv, teamId: string, exceptUser: string) {
  const { results } = await env.DB.prepare("SELECT roblox_id AS id, roles FROM team_members WHERE team_id = ?").bind(teamId).all<{ id: string; roles: string }>();
  return results.some((m) => m.id !== exceptUser && parseRoles(m.roles).includes("principal"));
}

admin.post("/teams/:id/members", guard("users"), async (c) => {
  const id = c.req.param("id") ?? "";
  const body = (await c.req.json().catch(() => ({}))) as { username?: unknown; roles?: unknown };
  const username = cleanUsername(body.username);
  if (!username) return c.json({ error: "invalid_username" }, 400);
  const roles = body.roles === undefined ? (["driver"] as TeamRole[]) : cleanRoles(body.roles);
  if (!roles) return c.json({ error: "invalid_roles" }, 400);
  if (!(await c.env.DB.prepare("SELECT 1 FROM teams WHERE id = ?").bind(id).first())) return c.json({ error: "not_found" }, 404);
  const user = await resolveUser(c, username);
  if (user instanceof Response) return user;
  if (roles.includes("principal") && (await principalTaken(c.env, id, user.id))) return c.json({ error: "has_principal" }, 409);
  await c.env.DB.prepare("INSERT OR IGNORE INTO team_members (team_id, roblox_id, roles) VALUES (?, ?, ?)").bind(id, user.id, roles.join(",")).run();
  return c.json(user);
});

admin.put("/teams/:id/members/:uid/roles", guard("users"), async (c) => {
  const id = c.req.param("id") ?? "";
  const uid = c.req.param("uid") ?? "";
  const body = (await c.req.json().catch(() => ({}))) as { roles?: unknown };
  const roles = cleanRoles(body.roles);
  if (!roles) return c.json({ error: "invalid_roles" }, 400);
  if (!(await c.env.DB.prepare("SELECT 1 FROM team_members WHERE team_id = ? AND roblox_id = ?").bind(id, uid).first())) return c.json({ error: "not_found" }, 404);
  if (roles.includes("principal") && (await principalTaken(c.env, id, uid))) return c.json({ error: "has_principal" }, 409);
  await c.env.DB.prepare("UPDATE team_members SET roles = ? WHERE team_id = ? AND roblox_id = ?").bind(roles.join(","), id, uid).run();
  return c.json({ ok: true });
});

admin.delete("/teams/:id/members/:uid", guard("users"), async (c) => {
  const sessions = await regSessionsOf(c.env, c.req.param("id") ?? "", c.req.param("uid") ?? "");
  await c.env.DB.batch([
    c.env.DB.prepare("DELETE FROM team_members WHERE team_id = ? AND roblox_id = ?").bind(c.req.param("id"), c.req.param("uid")),
    c.env.DB.prepare("DELETE FROM registrations WHERE team_id = ? AND roblox_id = ? AND kind != 'spectator'").bind(c.req.param("id"), c.req.param("uid")),
    ...pruneStatements(c.env.DB),
  ]);
  await syncSessions(c.env, sessions);
  return c.json({ ok: true });
});

// ---- System ---------------------------------------------------------------

admin.get("/system", guard("admin"), async (c) => {
  const n = async (sql: string, ...b: unknown[]) => (await c.env.DB.prepare(sql).bind(...b).first<{ n: number }>())?.n ?? 0;
  const now = Date.now();
  return c.json({
    users: await n("SELECT COUNT(*) AS n FROM users"),
    admins: await n("SELECT COUNT(*) AS n FROM user_roles WHERE role = 'admin'"),
    activeRaces: await n("SELECT COUNT(*) AS n FROM races WHERE status = 'active' AND expires_at > ?", now),
    expiredRaces: await n("SELECT COUNT(*) AS n FROM races WHERE status = 'active' AND expires_at <= ?", now),
    archivedRaces: await n("SELECT COUNT(*) AS n FROM races WHERE status = 'archived'"),
    tokenMode: await tokenMode(c.env.DB),
    aiVoice: await aiVoiceOn(c.env.DB),
    discordWebhook: (await getDiscordWebhook(c.env.DB)) ?? "",
    robloxConfigured: !!(c.env.ROBLOX_CLIENT_ID && c.env.ROBLOX_CLIENT_SECRET && c.env.SESSION_SECRET),
  });
});
