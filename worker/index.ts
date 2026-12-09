import { aiVoiceOn, tokenMode } from "./access-codes";
import { Hono, type Context } from "hono";
import type { Me } from "../shared/types";
import { auth, getMe, hasRole, type AuthEnv } from "./auth";
import { getCookie } from "hono/cookie";
import { SESSION_COOKIE } from "./auth/session";
import { admin } from "./admin";
import { myTeams } from "./my-team";
import { attendance } from "./attendance";
import { registration } from "./registration";
import { segmentLabelOf, tracks } from "./tracks";
import { owners, ownerCarsOf } from "./owners";
import { syncRegistered, teamWithCar } from "./stage";
import { loadConfig, loadStandings } from "./standings";
import { publicResults } from "./session-results";
import { gridView } from "./grid";
import { loadRaces, loadSession } from "./sessions";
import { notifyStewardMessage } from "./discord";
import { timedDb, waitedMs, type DbStats } from "./db-timing";
import { bodyIsClean } from "../shared/moderation";
import { DEFAULT_EMBED, embedTags, raceEmbed, routeOf, sessionEmbed, type Embed } from "../shared/embed";

export { RaceDO } from "./race-do";

interface Env extends AuthEnv {
  RACE: DurableObjectNamespace;
  ASSETS: Fetcher;
}

const app = new Hono<{ Bindings: Env }>();
// Every API call reports how many database calls it made and how long it waited on them (Server-Timing).
// No text with offensive words is saved anywhere: every JSON body is checked before its route sees it.
app.use("/api/*", async (c, next) => {
  if (["POST", "PUT", "PATCH"].includes(c.req.method) && !c.req.path.startsWith("/api/auth/") && (c.req.header("content-type") ?? "").includes("json")) {
    const body = await c.req.raw.clone().json().catch(() => null);
    if (body && !bodyIsClean(body)) return c.json({ error: "inappropriate" }, 400);
  }
  await next();
});
app.use("/api/*", async (c, next) => {
  const stats: DbStats = { calls: 0, spans: [] };
  const t0 = performance.now();
  c.env = { ...c.env, DB: timedDb(c.env.DB, stats, Number((c.env as { DB_DELAY_MS?: string }).DB_DELAY_MS) || 0) };
  await next();
  if (c.res.status === 101) return;
  const res = new Response(c.res.body, c.res);
  res.headers.set("Server-Timing", `db;dur=${waitedMs(stats).toFixed(0)};desc="${stats.calls} calls", app;dur=${(performance.now() - t0).toFixed(0)}`);
  c.res = res;
});
// Live data: never let a browser or the edge reuse an API response.
app.use("/api/*", async (c, next) => {
  await next();
  // Responses from the Durable Object and redirects have immutable headers, so copy them; leave WebSocket upgrades alone.
  if (c.res.status === 101) return;
  const res = new Response(c.res.body, c.res);
  res.headers.set("Cache-Control", "no-store");
  c.res = res;
});

app.route("/api/auth", auth);
app.route("/api/admin", admin);
app.route("/api/my-teams", myTeams);
app.route("/api/registration", registration);
app.route("/api/attendance", attendance);
app.route("/api/tracks", tracks);
app.get("/api/owner-entries/:raceId", async (c) => {
  const cars = await ownerCarsOf(c.env.DB, c.req.param("raceId"));
  return c.json(cars.map((x) => ({ id: x.id, car: x.car, class: x.class, owner: x.ownerName, counts: x.counts, drivers: [...(x.drives ? [x.ownerName] : []), ...x.drivers.map((d) => d.username)] })));
});
app.route("/api/owners", owners);

app.get("/api/config", async (c) => {
  const [token, aiVoice] = await Promise.all([tokenMode(c.env.DB), aiVoiceOn(c.env.DB)]);
  return c.json({ tokenMode: token, aiVoice });
});

app.get("/api/me", async (c) => c.json(await getMe(c.env, getCookie(c, SESSION_COOKIE))));

app.get("/api/health", async (c) => {
  await c.env.DB.prepare("SELECT 1").first();
  return c.json({ ok: true });
});

// Public: races that are active and not expired.
// An event without sessions is a draft: staff see it in the admin, the public does not.
app.get("/api/races", async (c) => c.json((await loadRaces(c.env.DB, "WHERE status = 'active' AND expires_at > ?1 ORDER BY expires_at ASC")).filter((r) => r.sessions.length > 0)));

// Public: archived or expired races, newest first. Their results stay readable.
app.get("/api/races/past", async (c) =>
  c.json(await loadRaces(c.env.DB, "WHERE status = 'archived' OR expires_at <= ?1 ORDER BY expires_at DESC LIMIT 50")),
);

// Public: championship points table inputs (settings and every scored event).
app.get("/api/standings", async (c) => c.json(await loadStandings(c.env, c.req.query("championship"))));

app.get("/api/races/:id", async (c) => {
  const [race] = await loadRaces(c.env.DB, "WHERE id = ?2", c.req.param("id"));
  return race ? c.json(race) : c.json({ error: "not_found" }, 404);
});

// Public: the results typed in for a session, with the points when it counts for the championship.
app.get("/api/sessions/:id/results", async (c) => {
  return c.json(await publicResults(c.env.DB, c.req.param("id"), await loadConfig(c.env.DB)));
});

// Public: the starting grid of a race, from its qualifying session and who is racing.
app.get("/api/sessions/:id/grid", async (c) => {
  const grid = await gridView(c.env, c.req.param("id"));
  return grid ? c.json(grid) : c.json({ error: "not_found" }, 404);
});

app.get("/api/sessions/:id", async (c) => {
  const info = await loadSession(c.env.DB, c.req.param("id"));
  return info ? c.json(info) : c.json({ error: "not_found" }, 404);
});

const doOf = (env: Env, sessionId: string) => env.RACE.get(env.RACE.idFromName(sessionId));

/** The car (and the registration group's root) a run belongs to, when it is a run of an endurance car. */
async function entryOfRun(env: Env, sessionId: string, runId: unknown): Promise<{ entry: string; root: string } | null> {
  if (typeof runId !== "string") return null;
  const res = await doOf(env, sessionId).fetch("http://do/state", new Request("http://do/state", { headers: { "x-staff": "1" } }));
  const { state } = (await res.json()) as { state: { runs: { id: string; entry?: string }[] } };
  const entry = state.runs.find((r) => r.id === runId)?.entry;
  if (!entry) return null;
  const row = await env.DB.prepare("SELECT root_session AS root FROM entries WHERE id = ?").bind(entry).first<{ root: string }>();
  return row ? { entry, root: row.root } : null;
}

// Registrations made before a session's queue existed (or before this worker version) are brought in once per isolate.
const synced = new Set<string>();
async function ensureRegistered(env: Env, id: string) {
  if (synced.has(id)) return;
  synced.add(id);
  await syncRegistered(env, id).catch(() => synced.delete(id));
}

app.get("/api/sessions/:id/state", async (c) => {
  const id = c.req.param("id");
  // The session and the signed-in user are independent lookups: asked together.
  const [info, me] = await Promise.all([loadSession(c.env.DB, id), getMe(c.env, getCookie(c, SESSION_COOKIE))]);
  if (!info) return c.json({ error: "not_found" }, 404);
  const headers = new Headers();
  const [, steward] = await Promise.all([ensureRegistered(c.env, id), isRaceSteward(c.env, me, info.race.id)]);
  if (me) {
    if (steward) headers.set("x-staff", "1");
    headers.set("x-user", me.username);
    headers.set("x-teams", me.teams.map((t) => t.id).join(","));
  }
  return doOf(c.env, id).fetch("http://do/state", new Request("http://do/state", { headers }));
});

async function isRaceSteward(env: Env, me: Me | null, raceId: string) {
  if (!me) return false;
  if (hasRole(me, "steward")) return true;
  if (me.via === "token") return false;
  return !!(await env.DB.prepare("SELECT 1 FROM race_stewards WHERE race_id = ? AND roblox_id = ?").bind(raceId, me.id).first());
}

// Public live feed, or the staff feed (full state with audit log) for stewards.
app.get("/api/sessions/:id/ws", async (c) => {
  const id = c.req.param("id");
  const info = await loadSession(c.env.DB, id);
  if (!info) return c.json({ error: "not_found" }, 404);
  await ensureRegistered(c.env, id);
  const headers = new Headers(c.req.raw.headers);
  for (const h of ["x-staff", "x-user", "x-teams", "x-radio"]) headers.delete(h);
  if (c.req.query("staff") === "1" || c.req.query("auth") === "1" || c.req.query("radio") === "1") {
    const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
    if (!me) return c.json({ error: "unauthorized" }, 401);
    if (c.req.query("staff") === "1") {
      if (!(await isRaceSteward(c.env, me, info.race.id))) return c.json({ error: "forbidden" }, 403);
      headers.set("x-staff", "1");
    } else {
      // Signed-in feed: own radio, plus the channels of the teams this user may open.
      headers.set("x-user", me.username);
      headers.set("x-teams", me.teams.map((t) => t.id).join(","));
      if (c.req.query("radio") === "1") {
        headers.set("x-radio", me.username);
      }
    }
  }
  return doOf(c.env, id).fetch("http://do/ws", new Request(c.req.raw, { headers }));
});

// Steward commands. The role check happens here; the Durable Object validates and applies.
const RACE_TIMING_CMDS = ["go", "finish", "assign", "discard", "lap", "setTime", "unattribute", "reattribute", "dnf", "undnf", "setMode", "penalty", "teamGo", "teamFinish", "teamMove", "queueAgain", "nextDriver", "swapDriver"];

app.post("/api/sessions/:id/cmd", async (c) => {
  const id = c.req.param("id");
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me) return c.json({ error: "unauthorized" }, 401);
  const info = await loadSession(c.env.DB, id);
  if (!info) return c.json({ error: "not_found" }, 404);
  if (!(await isRaceSteward(c.env, me, info.race.id))) return c.json({ error: "forbidden" }, 403);
  if (info.race.ended) return c.json({ error: "race_ended" }, 409);
  const cmd = await c.req.json().catch(() => null);
  if (!cmd || typeof cmd.type !== "string") return c.json({ error: "invalid" }, 400);
  // Team commands only come through the team routes; self-timed sessions have no steward Go or Stop.
  if (["teamGo", "teamFinish", "teamMove", "teamNote", "teamNoteDel", "syncReg", "ask", "answer", "driverRadio", "driverDnf", "planAdd", "planDel", "zoneReport", "zoneWithdraw"].includes(cmd.type)) return c.json({ error: "invalid" }, 400);
  if (info.session.selfTimed && (cmd.type === "go" || cmd.type === "finish" || cmd.type === "queueAgain")) return c.json({ error: "self_timed" }, 409);
  // Races are run differently for now: no live timing.
  if (info.session.type === "race" && RACE_TIMING_CMDS.includes(cmd.type)) return c.json({ error: "race_timing_off" }, 409);
  if (cmd.type === "add" && !info.session.staging) return c.json({ error: "staging_off" }, 409);
  if (cmd.type === "add" && cmd.team != null) {
    // Take the team name from the database, never from the client.
    const team = typeof cmd.team.id === "string" ? await teamWithCar(c.env.DB, cmd.team.id) : null;
    if (!team) return c.json({ error: "invalid" }, 400);
    cmd.team = team;
  }
  if (cmd.type === "radioTeams") {
    const ids: unknown[] = Array.isArray(cmd.teams) ? cmd.teams.map((t: { id?: unknown }) => t?.id) : [];
    const known = (await c.env.DB.prepare("SELECT id, name FROM teams ORDER BY lower(name)").all<{ id: string; name: string }>()).results;
    cmd.teams = known.filter((t) => ids.includes(t.id));
  }
  if (cmd.type === "zoneConfirm" || cmd.type === "zoneClear" || cmd.type === "zoneDismiss") {
    const label = await segmentLabelOf(c.env.DB, info.race.trackId, cmd.seg);
    if (!label) return c.json({ error: "invalid" }, 400);
    cmd.label = label;
  }
  // In an endurance event the number and plate belong to the car record: a clash is refused before anything changes.
  let carOfEdit: { entry: string; root: string } | null = null;
  if (cmd.type === "editInfo") {
    carOfEdit = await entryOfRun(c.env, id, cmd.runId);
    const number = typeof cmd.number === "string" ? cmd.number.trim().slice(0, 4) : "";
    if (carOfEdit && number && (await c.env.DB.prepare("SELECT 1 FROM entries WHERE root_session = ? AND number = ? AND id != ?").bind(carOfEdit.root, number, carOfEdit.entry).first())) return c.json({ error: "number_taken" }, 409);
  }
  const doRes = await doOf(c.env, id).fetch("http://do/cmd", {
    method: "POST",
    body: JSON.stringify({ cmd, actor: me.username }),
  });
  if (doRes.ok && carOfEdit) {
    const number = typeof cmd.number === "string" ? cmd.number.trim().slice(0, 4) : "";
    const plate = typeof cmd.plate === "string" ? cmd.plate.trim().slice(0, 12).toUpperCase() : "";
    await c.env.DB.prepare("UPDATE entries SET number = ?, plate = ? WHERE id = ?").bind(number || null, plate || null, carOfEdit.entry).run();
    c.executionCtx.waitUntil(syncRegistered(c.env, id).catch((e) => console.error("syncRegistered failed", e)));
  }
  // Discord gets only the messages to everyone; messages to teams or to chosen drivers stay on the radio.
  if (doRes.ok && cmd.type === "radio" && cmd.to === "all" && typeof cmd.text === "string" && cmd.text.trim()) {
    const p = notifyStewardMessage(c.env.DB, cmd.text.trim());
    if (c.executionCtx?.waitUntil) {
      c.executionCtx.waitUntil(p);
    } else {
      await p;
    }
  }
  return doRes;
});

// Team names for the staging dropdown.
app.get("/api/teams", async (c) => {
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me) return c.json({ error: "unauthorized" }, 401);
  // With ?session=: only the teams of that event's championship.
  const sid = c.req.query("session");
  const { results } = sid
    ? await c.env.DB.prepare("SELECT id, name FROM teams WHERE id IN (SELECT team_id FROM team_championships WHERE championship_id = (SELECT championship_id FROM races WHERE id = (SELECT race_id FROM sessions WHERE id = ?))) ORDER BY lower(name)").bind(sid).all<{ id: string; name: string }>()
    : await c.env.DB.prepare("SELECT id, name FROM teams ORDER BY lower(name)").all<{ id: string; name: string }>();
  return c.json(results);
});

// Team radio: members of the team send to their own channel. Stewards see it in the staff feed.
app.post("/api/sessions/:id/team/:teamId/radio", async (c) => {
  const id = c.req.param("id");
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me) return c.json({ error: "unauthorized" }, 401);
  const team = me.teams.find((t) => t.id === c.req.param("teamId"));
  if (!team) return c.json({ error: "forbidden" }, 403);
  const info = await loadSession(c.env.DB, id);
  if (!info) return c.json({ error: "not_found" }, 404);
  if (info.race.ended) return c.json({ error: "race_ended" }, 409);
  const body = (await c.req.json().catch(() => ({}))) as { text?: unknown; to?: unknown };
  if (typeof body.text !== "string") return c.json({ error: "invalid" }, 400);
  const to = body.to === "stewards" ? "stewards" : "team";
  return doOf(c.env, id).fetch("http://do/cmd", {
    method: "POST",
    body: JSON.stringify({ cmd: { type: "teamRadio", team: team.id, teamName: team.name, text: body.text, to }, actor: me.username }),
  });
});

// Pit windows: a team plans them for its own cars, in time from the session start.
async function teamSession(c: Context<{ Bindings: Env }>) {
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me) return { error: c.json({ error: "unauthorized" }, 401) };
  const team = me.teams.find((t) => t.id === c.req.param("teamId"));
  if (!team) return { error: c.json({ error: "forbidden" }, 403) };
  const id = c.req.param("id") ?? "";
  const info = await loadSession(c.env.DB, id);
  if (!info) return { error: c.json({ error: "not_found" }, 404) };
  if (info.race.ended) return { error: c.json({ error: "race_ended" }, 409) };
  return { me, team, id, info };
}

app.post("/api/sessions/:id/team/:teamId/pit", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  const body = (await c.req.json().catch(() => ({}))) as { fromMs?: unknown; toMs?: unknown; entry?: unknown };
  const cmd = { type: "pitAdd", team: r.team.id, teamName: r.team.name, entry: typeof body.entry === "string" ? body.entry : undefined, fromMs: Number(body.fromMs), toMs: Number(body.toMs), lengthMs: r.info.session.endsAt - r.info.session.startsAt };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// Stewards: who holds a driver number at this event.
app.get("/api/sessions/:id/number/:n", async (c) => {
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me) return c.json({ error: "unauthorized" }, 401);
  const info = await loadSession(c.env.DB, c.req.param("id"));
  if (!info) return c.json({ error: "not_found" }, 404);
  if (!(await isRaceSteward(c.env, me, info.race.id))) return c.json({ error: "forbidden" }, 403);
  const n = Number(c.req.param("n"));
  const row = Number.isInteger(n) ? await c.env.DB.prepare("SELECT u.username FROM driver_numbers d JOIN users u ON u.roblox_id = d.roblox_id WHERE d.race_id = ? AND d.number = ?").bind(info.race.id, n).first<{ username: string }>() : null;
  return row ? c.json({ username: row.username }) : c.json({ error: "not_found" }, 404);
});

// Yellow flags: a team reports a segment (only stewards see it, and the team its own report) or withdraws its report.
app.post("/api/sessions/:id/team/:teamId/zone", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  const body = (await c.req.json().catch(() => ({}))) as { seg?: unknown; car?: unknown; clear?: unknown };
  const label = await segmentLabelOf(c.env.DB, r.info.race.trackId, body.seg);
  if (!label) return c.json({ error: "invalid" }, 400);
  const cmd = { type: "zoneReport", team: r.team.id, teamName: r.team.name, seg: body.seg, label, clear: body.clear === true, car: typeof body.car === "string" ? body.car : undefined };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

app.delete("/api/sessions/:id/team/:teamId/zone/:zid", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  const cmd = { type: "zoneWithdraw", team: r.team.id, id: c.req.param("zid") };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// A team asks one of its drivers a question: Yes/No, or up to four options.
app.post("/api/sessions/:id/team/:teamId/ask", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  const body = (await c.req.json().catch(() => ({}))) as { driver?: unknown; text?: unknown; options?: unknown };
  const cmd = {
    type: "ask",
    team: r.team.id,
    teamName: r.team.name,
    driver: typeof body.driver === "string" ? body.driver : "",
    text: typeof body.text === "string" ? body.text : "",
    options: Array.isArray(body.options) ? body.options : undefined,
  };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// Driver side: answer a question, or write to the team. Any signed-in user; the reducer matches them to their run.
async function driverSession(c: Context<{ Bindings: Env }>) {
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  if (!me) return { error: c.json({ error: "unauthorized" }, 401) };
  const id = c.req.param("id") ?? "";
  const info = await loadSession(c.env.DB, id);
  if (!info) return { error: c.json({ error: "not_found" }, 404) };
  if (info.race.ended) return { error: c.json({ error: "race_ended" }, 409) };
  return { me, id, info };
}

app.post("/api/sessions/:id/driver/answer", async (c) => {
  const r = await driverSession(c);
  if ("error" in r) return r.error;
  const body = (await c.req.json().catch(() => ({}))) as { msgId?: unknown; index?: unknown };
  const cmd = { type: "answer", msgId: typeof body.msgId === "string" ? body.msgId : "", index: Number(body.index) };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

app.post("/api/sessions/:id/driver/radio", async (c) => {
  const r = await driverSession(c);
  if ("error" in r) return r.error;
  const body = (await c.req.json().catch(() => ({}))) as { text?: unknown };
  const cmd = { type: "driverRadio", text: typeof body.text === "string" ? body.text : "" };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

app.post("/api/sessions/:id/driver/dnf", async (c) => {
  const r = await driverSession(c);
  if ("error" in r) return r.error;
  if (r.info.session.type === "race") return c.json({ error: "race_timing_off" }, 409);
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd: { type: "driverDnf" }, actor: r.me.username }) });
});

// Self-timed practice: a team fixes the times of its own cars (DNF, attribute or remove a time, enter a time) and sets their numbers.
const TEAM_RUN_CMDS = ["cadence", "dnf", "undnf", "assign", "unattribute", "reattribute", "setTime", "editInfo", "setMode", "lap", "queueAgain"];
app.post("/api/sessions/:id/team/:teamId/run", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  if (r.info.session.type === "race") return c.json({ error: "race_timing_off" }, 409);
  if (!r.info.session.selfTimed) return c.json({ error: "not_self_timed" }, 409);
  const body = (await c.req.json().catch(() => null)) as { type?: unknown } | null;
  if (!body || typeof body.type !== "string" || !TEAM_RUN_CMDS.includes(body.type)) return c.json({ error: "invalid" }, 400);
  const cmd = { ...body, team: r.team.id };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// A team's notes about its own drivers, in any session.
app.post("/api/sessions/:id/team/:teamId/note", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  const body = (await c.req.json().catch(() => null)) as { type?: unknown; runId?: unknown; text?: unknown; id?: unknown } | null;
  const cmd =
    body?.type === "teamNote"
      ? { type: "teamNote", team: r.team.id, runId: typeof body.runId === "string" ? body.runId : "", text: typeof body.text === "string" ? body.text : "" }
      : body?.type === "teamNoteDel"
        ? { type: "teamNoteDel", team: r.team.id, id: typeof body.id === "string" ? body.id : "" }
        : null;
  if (!cmd) return c.json({ error: "invalid" }, 400);
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// Self-timed practice: a team puts its own queued cars in the order it wants.
app.post("/api/sessions/:id/team/:teamId/move", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  if (r.info.session.type === "race") return c.json({ error: "race_timing_off" }, 409);
  if (!r.info.session.selfTimed) return c.json({ error: "not_self_timed" }, 409);
  const body = (await c.req.json().catch(() => ({}))) as { runId?: unknown; dir?: unknown };
  const cmd = { type: "teamMove", team: r.team.id, runId: typeof body.runId === "string" ? body.runId : "", dir: body.dir === -1 ? -1 : body.dir === 1 ? 1 : 0 };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// Self-timed practice: the team starts and stops its own cars.
app.post("/api/sessions/:id/team/:teamId/timing", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  if (r.info.session.type === "race") return c.json({ error: "race_timing_off" }, 409);
  if (!r.info.session.selfTimed) return c.json({ error: "not_self_timed" }, 409);
  const body = (await c.req.json().catch(() => ({}))) as { action?: unknown; runId?: unknown };
  // Server time decides: Go only while the session runs, Stop only once it has started.
  const now = Date.now();
  if (now < r.info.session.startsAt) return c.json({ error: "not_started" }, 409);
  if (body.action === "go" && now >= r.info.session.endsAt) return c.json({ error: "session_ended" }, 409);
  const cmd =
    body.action === "go"
      ? { type: "teamGo", team: r.team.id }
      : body.action === "finish"
        ? { type: "teamFinish", team: r.team.id, runId: typeof body.runId === "string" ? body.runId : undefined }
        : null;
  if (!cmd) return c.json({ error: "invalid" }, 400);
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// Endurance: who drives a car and when (the plan under the pit windows).
app.post("/api/sessions/:id/team/:teamId/plan", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  const body = (await c.req.json().catch(() => ({}))) as { entry?: unknown; driver?: unknown; fromMs?: unknown };
  const cmd = {
    type: "planAdd",
    team: r.team.id,
    teamName: r.team.name,
    entry: typeof body.entry === "string" ? body.entry : "",
    driver: typeof body.driver === "string" ? body.driver : "",
    fromMs: Number(body.fromMs),
    lengthMs: r.info.session.endsAt - r.info.session.startsAt,
  };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

app.delete("/api/sessions/:id/team/:teamId/plan/:pid", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  const cmd = { type: "planDel", team: r.team.id, id: c.req.param("pid") };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// Endurance: the team picks a car's next driver (any timed session), or swaps the driver on track for the next one (self-timed).
app.post("/api/sessions/:id/team/:teamId/driver", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  if (r.info.session.type === "race") return c.json({ error: "race_timing_off" }, 409);
  const body = (await c.req.json().catch(() => ({}))) as { action?: unknown; runId?: unknown };
  if (body.action !== "next" && body.action !== "swap") return c.json({ error: "invalid" }, 400);
  if (body.action === "swap") {
    if (!r.info.session.selfTimed) return c.json({ error: "not_self_timed" }, 409);
    const now = Date.now();
    if (now < r.info.session.startsAt) return c.json({ error: "not_started" }, 409);
    if (now >= r.info.session.endsAt) return c.json({ error: "session_ended" }, 409);
  }
  const cmd = { type: body.action === "swap" ? "swapDriver" : "nextDriver", team: r.team.id, runId: typeof body.runId === "string" ? body.runId : "" };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

app.delete("/api/sessions/:id/team/:teamId/pit/:wid", async (c) => {
  const r = await teamSession(c);
  if ("error" in r) return r.error;
  const cmd = { type: "pitDel", team: r.team.id, id: c.req.param("wid") };
  return doOf(c.env, r.id).fetch("http://do/cmd", { method: "POST", body: JSON.stringify({ cmd, actor: r.me.username }) });
});

// Whether the signed-in user may steward this race (drives the UI gate; the API checks again).
app.get("/api/sessions/:id/access", async (c) => {
  const me = await getMe(c.env, getCookie(c, SESSION_COOKIE));
  const info = await loadSession(c.env.DB, c.req.param("id"));
  return c.json({ steward: !!info && (await isRaceSteward(c.env, me, info.race.id)) });
});

app.all("/api/*", (c) => c.json({ error: "not_found" }, 404));

// Page routes: the single-page app's index.html with the link preview tags for this page in its head.
// Discord and Twitter/X read these tags and do not run the app. Pages behind sign-in, and unknown races, get the site-wide card.
app.get("*", async (c) => {
  const url = new URL(c.req.url);
  // Files (anything with an extension) are not pages.
  if (/\.[a-z0-9]+$/i.test(url.pathname)) return c.env.ASSETS.fetch(c.req.raw);
  const page = await c.env.ASSETS.fetch(new Request(new URL("/", url), { headers: c.req.raw.headers }));
  if (!page.ok || !(page.headers.get("content-type") ?? "").includes("text/html")) return page;
  const route = routeOf(url.pathname);
  let embed: Embed | null = null;
  // Browsers never read the preview tags, so they skip the database lookups (two round trips) that would delay the page.
  // Link-preview crawlers do not send Sec-Fetch-Dest.
  const browser = c.req.header("sec-fetch-dest") === "document";
  if (route.kind === "static") {
    embed = route.embed;
  } else if (!browser) {
    try {
      if (route.kind === "session") {
        const info = await loadSession(c.env.DB, route.id);
        if (info) embed = sessionEmbed(info);
      } else {
        const [race] = await loadRaces(c.env.DB, "WHERE id = ?2", route.id);
        if (race) embed = raceEmbed(race);
      }
    } catch {
      // The preview is optional: serve the page without it.
    }
    embed ??= DEFAULT_EMBED;
  }
  const tags = embedTags(embed ?? DEFAULT_EMBED, url.origin, url.pathname);
  const res = new HTMLRewriter().on("head", { element: (el) => void el.append(`\n    ${tags}\n  `, { html: true }) }).transform(page);
  const out = new Response(res.body, page);
  out.headers.set("Cache-Control", "no-cache");
  return out;
});

export default app;
