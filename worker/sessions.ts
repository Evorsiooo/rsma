import type { ChampClass } from "../shared/championships";
import type { RaceSummary, SessionInfo, SessionSummary } from "../shared/types";

const SESSION_COLS = "id, race_id AS raceId, name, type, starts_at AS startsAt, ends_at AS endsAt, self_timed AS selfTimed, staging, championship, half_points AS halfPoints, scoring, window_ms AS windowMs, qualifying_session AS qualifyingSession";

type SessionRow = Omit<SessionSummary, "selfTimed" | "staging" | "championship" | "halfPoints"> & { selfTimed: number; staging: number; championship: number; halfPoints: number };
const toSession = (r: SessionRow): SessionSummary => ({ ...r, selfTimed: !!r.selfTimed, staging: !!r.staging, championship: !!r.championship, halfPoints: !!r.halfPoints });
const RACE_COLS = "id, name, expires_at AS expiresAt, track_id AS trackId, championship_id AS championshipId, entry_type AS entryType, COALESCE((SELECT enabled FROM owner_settings WHERE race_id = races.id), 0) AS carsAsked, (SELECT name FROM championships WHERE id = races.championship_id) AS championship, (EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id) AND NOT EXISTS (SELECT 1 FROM session_registration r JOIN sessions x ON x.id = r.session_id WHERE x.race_id = races.id AND r.teams = 1)) AS teamsOff, (status = 'archived' OR expires_at <= ?1) AS ended";

export function parseCars(json: string): ChampClass["cars"] {
  try {
    const v = JSON.parse(json);
    return Array.isArray(v) ? v.filter((x) => x && typeof x.name === "string").map((x) => ({ name: x.name, insurance: typeof x.insurance === "string" ? x.insurance : "" })) : [];
  } catch {
    return [];
  }
}

type RaceRow = Omit<RaceSummary, "ended" | "sessions" | "teamsOff"> & { ended: number; teamsOff: number };

export async function sessionsOf(db: D1Database, raceIds: string[]): Promise<Map<string, SessionSummary[]>> {
  const map = new Map<string, SessionSummary[]>(raceIds.map((id) => [id, []]));
  if (!raceIds.length) return map;
  const { results } = await db
    .prepare(`SELECT ${SESSION_COLS} FROM sessions WHERE race_id IN (${raceIds.map(() => "?").join(",")}) ORDER BY starts_at, position`)
    .bind(...raceIds)
    .all<SessionRow>();
  for (const r of results) map.get(r.raceId)?.push(toSession(r));
  return map;
}

/** Races matching a WHERE/ORDER clause that uses ?1 for "now", each with its ordered sessions. One round trip to the database. */
export async function loadRaces(db: D1Database, clause: string, ...extra: unknown[]): Promise<RaceSummary[]> {
  const args = [Date.now(), ...extra];
  const [races, sessions, classes] = await db.batch([
    db.prepare(`SELECT ${RACE_COLS} FROM races ${clause}`).bind(...args),
    db.prepare(`SELECT ${SESSION_COLS} FROM sessions WHERE race_id IN (SELECT id FROM races ${clause}) ORDER BY starts_at, position`).bind(...args),
    db.prepare(`SELECT championship_id AS championshipId, id, name, cars FROM classes WHERE championship_id IN (SELECT championship_id FROM races ${clause}) ORDER BY position, name`).bind(...args),
  ]);
  const byChamp = new Map<string, ChampClass[]>();
  for (const c of classes.results as { championshipId: string; id: string; name: string; cars: string }[]) byChamp.set(c.championshipId, [...(byChamp.get(c.championshipId) ?? []), { id: c.id, name: c.name, cars: parseCars(c.cars) }]);
  const by = new Map<string, SessionSummary[]>();
  for (const r of sessions.results as SessionRow[]) by.set(r.raceId, [...(by.get(r.raceId) ?? []), toSession(r)]);
  return (races.results as RaceRow[]).map((r) => ({ ...r, ended: !!r.ended, teamsOff: !!r.teamsOff, sessions: by.get(r.id) ?? [], classes: byChamp.get(r.championshipId!) ?? [] }));
}

export async function loadSession(db: D1Database, id: string): Promise<SessionInfo | null> {
  const [race] = await loadRaces(db, "WHERE id = (SELECT race_id FROM sessions WHERE id = ?2)", id);
  const session = race?.sessions.find((x) => x.id === id);
  return race && session ? { session, race } : null;
}
