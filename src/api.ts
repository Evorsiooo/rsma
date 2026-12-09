import type { AttendanceStatus, AttendanceView } from "../shared/attendance";
import type { EventView, GroupStatus, RegKind, RegSettings, RegSummary, RegistrationView } from "../shared/registration";
import type { TeamRole } from "../shared/teams";
import type { AdminRace, AdminTeam, EntryType, AdminUser, Me, MyTeam, RaceSummary, Role, SessionInfo, SessionType, SystemInfo, Team } from "../shared/types";
import type { StandingsData, PointsConfig, ResultRow } from "../shared/standings";
import type { Championship } from "../shared/championships";
import type { Command } from "../shared/commands";
import type { TrackGeometry, TrackInfo, TrackListItem } from "../shared/track";
import type { RaceState } from "../shared/race";

/** Requests index.html already sent; each answer is used once, by the first caller that asks for that path. */
const early = (window as unknown as { __early?: Record<string, Promise<Response> | undefined> }).__early ?? {};

async function get<T>(path: string): Promise<T> {
  const sent = early[path];
  delete early[path];
  const res = await (sent ?? fetch(path, { cache: "no-store" }));
  if (!res.ok) throw new Error(`${path} ${res.status}`);
  return res.json() as Promise<T>;
}

export const api = {
  me: () => get<Me | null>("/api/me"),
  logout: () => fetch("/api/auth/logout", { method: "POST" }),
  health: () => get<{ ok: boolean }>("/api/health"),
  race: (id: string) => get<RaceSummary>(`/api/races/${id}`),
  session: (id: string) => get<SessionInfo>(`/api/sessions/${id}`),
  sessionState: (id: string) => get<{ state: RaceState; now: number }>(`/api/sessions/${id}/state`),
  races: () => get<RaceSummary[]>("/api/races"),
  pastRaces: () => get<RaceSummary[]>("/api/races/past"),
  teams: (sessionId?: string) => get<Team[]>(sessionId ? `/api/teams?session=${sessionId}` : "/api/teams"),
  standings: (championship?: string) => get<StandingsData>(`/api/standings${championship ? `?championship=${encodeURIComponent(championship)}` : ""}`),
  driverNumber: (sessionId: string, n: number) => get<{ username: string }>(`/api/sessions/${sessionId}/number/${n}`),
  track: (id: string) => get<TrackInfo>(`/api/tracks/${id}`),
};

export async function sendCommand(raceId: string, cmd: Command): Promise<string | null> {
  const res = await fetch(`/api/sessions/${raceId}/cmd`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(cmd),
  });
  if (res.ok) return null;
  const body = (await res.json().catch(() => ({}))) as { error?: string };
  return body.error ?? "failed";
}

export async function sendTeamRadio(raceId: string, teamId: string, text: string, to: "team" | "stewards" = "team"): Promise<string | null> {
  const res = await fetch(`/api/sessions/${raceId}/team/${teamId}/radio`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ text, to }),
  });
  if (res.ok) return null;
  return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "failed";
}

export const raceAccess = (id: string) => get<{ steward: boolean }>(`/api/sessions/${id}/access`);

async function send(method: string, path: string, body?: unknown): Promise<{ ok: true; data: unknown } | { ok: false; error: string }> {
  let res: Response;
  try {
    res = await fetch(path, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    return { ok: false, error: "network" };
  }
  const data = await res.json().catch(() => ({}));
  return res.ok ? { ok: true, data } : { ok: false, error: (data as { error?: string }).error ?? "failed" };
}

export const accessApi = {
  config: () => get<{ tokenMode: boolean; aiVoice: boolean }>("/api/config"),
  signIn: (code: string) => send("POST", "/api/auth/token", { code }),
};

export interface ChampFields {
  championship?: boolean;
  halfPoints?: boolean;
  scoring?: "position" | "window";
  windowMs?: number | null;
}

export const admin = {
  users: () => get<AdminUser[]>("/api/admin/users"),
  addUser: (username: string) => send("POST", "/api/admin/users", { username }),
  setRoles: (id: string, roles: Role[]) => send("PUT", `/api/admin/users/${id}/roles`, { roles }),
  races: () => get<AdminRace[]>("/api/admin/races"),
  deleteRace: (id: string) => send("DELETE", `/api/admin/races/${id}`),
  createRace: (name: string, expiresAt: number, championshipId?: string, entryType?: EntryType) => send("POST", "/api/admin/races", { name, expiresAt, championshipId, entryType }),
  patchRace: (id: string, patch: { name?: string; expiresAt?: number; status?: "active" | "archived"; trackId?: string | null; championshipId?: string; entryType?: EntryType }) =>
    send("PATCH", `/api/admin/races/${id}`, patch),
  addSteward: (raceId: string, username: string) => send("POST", `/api/admin/races/${raceId}/stewards`, { username }),
  removeSteward: (raceId: string, userId: string) => send("DELETE", `/api/admin/races/${raceId}/stewards/${userId}`),
  createSession: (raceId: string, s: { name: string; type: SessionType; startsAt: number; endsAt: number; selfTimed?: boolean } & ChampFields) =>
    send("POST", `/api/admin/races/${raceId}/sessions`, s),
  patchSession: (id: string, patch: { name?: string; type?: SessionType; startsAt?: number; endsAt?: number; selfTimed?: boolean; staging?: boolean; qualifyingSession?: string | null } & ChampFields) =>
    send("PATCH", `/api/admin/sessions/${id}`, patch),
  deleteSession: (id: string) => send("DELETE", `/api/admin/sessions/${id}`),
  teams: () => get<AdminTeam[]>("/api/admin/teams"),
  createTeam: (t: TeamFields & { name: string; championshipIds?: string[] }) => send("POST", "/api/admin/teams", t),
  setTeamChampionships: (id: string, championshipIds: string[]) => send("PUT", `/api/admin/teams/${id}/championships`, { championshipIds }),
  answerRequest: (id: string, championshipId: string, approve: boolean) => send(approve ? "POST" : "DELETE", `/api/admin/teams/${id}/requests/${championshipId}`),
  patchTeam: (id: string, t: TeamFields & { name: string }) => send("PATCH", `/api/admin/teams/${id}`, t),
  deleteTeam: (id: string) => send("DELETE", `/api/admin/teams/${id}`),
  addMember: (teamId: string, username: string, roles: TeamRole[]) => send("POST", `/api/admin/teams/${teamId}/members`, { username, roles }),
  setMemberRoles: (teamId: string, userId: string, roles: TeamRole[]) => send("PUT", `/api/admin/teams/${teamId}/members/${userId}/roles`, { roles }),
  removeMember: (teamId: string, userId: string) => send("DELETE", `/api/admin/teams/${teamId}/members/${userId}`),
  setRegistration: (sessionId: string, s: RegSettings) => send("PUT", `/api/admin/sessions/${sessionId}/registration`, s),
  clearRegistration: (sessionId: string) => send("DELETE", `/api/admin/sessions/${sessionId}/registration`),
  moveRegistrationRoot: (sessionId: string, to: string) => send("POST", `/api/admin/sessions/${sessionId}/registration/root`, { to }),
  standings: (championship?: string) => get<StandingsData & { teams: string[] }>(`/api/admin/standings${championship ? `?championship=${encodeURIComponent(championship)}` : ""}`),
  owners: (raceId: string) => get<{ settings: OwnersView["settings"]; cars: OwnerCarView[]; numbers: Record<string, number> }>(`/api/admin/races/${raceId}/owners`),
  setOwners: (raceId: string, s: OwnersView["settings"]) => send("PUT", `/api/admin/races/${raceId}/owners`, s),
  championships: () => get<Championship[]>("/api/admin/championships"),
  carOwners: () => get<{ id: string; username: string; cars: string[] }[]>("/api/admin/car-owners"),
  addCarOwner: (username: string, car?: string) => send("POST", "/api/admin/car-owners", { username, car }),
  carModels: () => get<{ name: string; class: string; championship: string }[]>("/api/admin/car-owners/models"),
  removeCarOwner: (id: string) => send("DELETE", `/api/admin/car-owners/${id}`),
  importCarOwners: (text: string, dryRun: boolean) => send("POST", "/api/admin/car-owners/import", { text, dryRun }),
  createChampionship: (name: string) => send("POST", "/api/admin/championships", { name }),
  renameChampionship: (id: string, name: string) => send("PATCH", `/api/admin/championships/${id}`, { name }),
  deleteChampionship: (id: string) => send("DELETE", `/api/admin/championships/${id}`),
  saveClasses: (id: string, classes: { id?: string; name: string; cars: { name: string; insurance: string }[] }[], oneCarPerClass: boolean) => send("PUT", `/api/admin/championships/${id}/classes`, { classes, oneCarPerClass }),
  setPoints: (c: PointsConfig) => send("PUT", "/api/admin/standings/config", c),
  createEvent: (e: object) => send("POST", "/api/admin/standings/events", e),
  saveEvent: (id: string, e: object) => send("PUT", `/api/admin/standings/events/${id}`, e),
  setHalf: (id: string, half: boolean) => send("PATCH", `/api/admin/standings/events/${id}`, { half }),
  deleteEvent: (id: string) => send("DELETE", `/api/admin/standings/events/${id}`),
  sessionResults: (sid: string) => get<{ results: ResultRow[] }>(`/api/admin/sessions/${sid}/results`),
  saveSessionResults: (sid: string, results: object[]) => send("PUT", `/api/admin/sessions/${sid}/results`, { results }),
  clearSessionResults: (sid: string) => send("DELETE", `/api/admin/sessions/${sid}/results`),
  tracks: () => get<TrackListItem[]>("/api/admin/tracks"),
  trackFull: (id: string) => get<TrackInfo & { image: string | null }>(`/api/admin/tracks/${id}`),
  createTrack: (t: { name: string; geometry: TrackGeometry; image: string | null }) => send("POST", "/api/admin/tracks", t),
  saveTrack: (id: string, t: { name: string; geometry: TrackGeometry; image: string | null }) => send("PUT", `/api/admin/tracks/${id}`, t),
  deleteTrack: (id: string) => send("DELETE", `/api/admin/tracks/${id}`),
  system: () => get<SystemInfo>("/api/admin/system"),
  setAiVoice: (on: boolean) => send("PUT", "/api/admin/system/ai-voice", { on }),
  setTokenMode: (on: boolean) => send("PUT", "/api/admin/system/token-mode", { on }),
  setDiscordWebhook: (url: string) => send("PUT", "/api/admin/system/discord-webhook", { url }),
  testDiscordWebhook: (url?: string) => send("POST", "/api/admin/system/discord-webhook/test", { url }),
  userCode: (id: string) => send("POST", `/api/admin/users/${id}/code`),
  revokeUserCode: (id: string) => send("DELETE", `/api/admin/users/${id}/code`),
};

async function teamCall(method: string, path: string, body?: unknown): Promise<string | null> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? undefined : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.ok) return null;
  return ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "failed";
}

export const addPitWindow = (sessionId: string, teamId: string, fromMs: number, toMs: number, entry?: string) =>
  teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/pit`, { fromMs, toMs, entry });
export const addPlanDriver = (sessionId: string, teamId: string, entry: string, driver: string, fromMs: number) =>
  teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/plan`, { entry, driver, fromMs });
export const removePlanDriver = (sessionId: string, teamId: string, planId: string) =>
  teamCall("DELETE", `/api/sessions/${sessionId}/team/${teamId}/plan/${planId}`);
export const teamDriver = (sessionId: string, teamId: string, action: "next" | "swap", runId: string) =>
  teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/driver`, { action, runId });
export const removePitWindow = (sessionId: string, teamId: string, windowId: string) =>
  teamCall("DELETE", `/api/sessions/${sessionId}/team/${teamId}/pit/${windowId}`);
export const moveOwnCar = (sessionId: string, teamId: string, runId: string, dir: -1 | 1) =>
  teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/move`, { runId, dir });
export const teamTiming = (sessionId: string, teamId: string, action: "go" | "finish", runId?: string) =>
  teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/timing`, { action, runId });
export const askDriver = (sessionId: string, teamId: string, driver: string, text: string, options?: string[]) =>
  teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/ask`, { driver, text, options });
export const answerAsk = (sessionId: string, msgId: string, index: number) =>
  teamCall("POST", `/api/sessions/${sessionId}/driver/answer`, { msgId, index });
export const driverRadio = (sessionId: string, text: string) => teamCall("POST", `/api/sessions/${sessionId}/driver/radio`, { text });
export const driverDnf = (sessionId: string) => teamCall("POST", `/api/sessions/${sessionId}/driver/dnf`);

export interface TeamFields {
  kind: "factory" | "customer";
  car?: string;
  factoryId?: string;
}
export const teamRunCmd = (sessionId: string, teamId: string, cmd: object) => teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/run`, cmd);

export const teamNoteCmd = (sessionId: string, teamId: string, cmd: object) => teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/note`, cmd);

export const myTeam = {
  get: (teamId: string) => get<MyTeam>(`/api/my-teams/${teamId}`),
  add: (teamId: string, username: string, roles: TeamRole[]) => send("POST", `/api/my-teams/${teamId}/members`, { username, roles }),
  setRoles: (teamId: string, userId: string, roles: TeamRole[]) => send("PUT", `/api/my-teams/${teamId}/members/${userId}/roles`, { roles }),
  remove: (teamId: string, userId: string) => send("DELETE", `/api/my-teams/${teamId}/members/${userId}`),
  code: (teamId: string, userId: string) => send("POST", `/api/my-teams/${teamId}/members/${userId}/code`),
  revokeCode: (teamId: string, userId: string) => send("DELETE", `/api/my-teams/${teamId}/members/${userId}/code`),
  leave: (teamId: string) => send("POST", `/api/my-teams/${teamId}/leave`),
  requestChampionship: (teamId: string, championshipId: string) => send("POST", `/api/my-teams/${teamId}/championships`, { championshipId }),
  cancelRequest: (teamId: string, championshipId: string) => send("DELETE", `/api/my-teams/${teamId}/championships/${championshipId}`),
};

const reg = (sid: string, path = "") => `/api/registration/${sid}${path}`;
export const attendanceApi = {
  get: (sid: string) => get<AttendanceView>(`/api/attendance/${sid}`),
  answer: (sid: string, status: AttendanceStatus) => send("PUT", `/api/attendance/${sid}`, { status }),
  staffSet: (sid: string, userId: string, status: AttendanceStatus | null) => send("PUT", `/api/attendance/${sid}/${userId}`, { status }),
};

export interface OwnersView {
  settings: { enabled: boolean; partner: string; instructions: string; numbers: boolean; prices: Record<string, string> };
  classes: { name: string; cars: { name: string; insurance: string }[] }[];
  mine: OwnerCarView[];
  number: number | null;
}
export interface OwnerCarView {
  id: string;
  car: string;
  class: string | null;
  ownerId: string;
  ownerName: string;
  insured: boolean;
  price: string;
  drivers: { id: string; username: string; paid: boolean }[];
}
export interface OwnerEntry { id: string; car: string; class: string | null; owner: string; drivers: string[] }
export const ownersApi = {
  entries: (raceId: string) => get<OwnerEntry[]>(`/api/owner-entries/${raceId}`),
  get: (raceId: string) => get<OwnersView>(`/api/owners/${raceId}`),
  patch: (carId: string, p: { insured?: boolean }) => send("PATCH", `/api/owners/cars/${carId}`, p),
  withdraw: (carId: string) => send("DELETE", `/api/owners/cars/${carId}`),
  paid: (carId: string, userId: string, paid: boolean) => send("PATCH", `/api/owners/cars/${carId}/drivers/${userId}`, { paid }),
  number: (raceId: string) => send("POST", `/api/owners/${raceId}/number`),
};

export interface MyCarView {
  cars: { id: string; car: string }[];
  events: { raceId: string; name: string; championship: string; opens: number | null; closes: number | null; open: boolean; entered: string[] }[];
  models: { name: string; class: string; championship: string }[];
}
export interface MyCarEvent {
  race: { id: string; name: string; championship: string; ended: boolean; opens: number | null; closes: number | null; open: boolean };
  settings: { partner: string; instructions: string };
  cars: { id: string; car: string; class: string | null; price: string; entry: { id: string; insured: boolean; drivers: { id: string; username: string; paid: boolean }[] } | null }[];
}
export const myCarApi = {
  access: () => get<{ owner: boolean }>("/api/my-car/access"),
  get: () => get<MyCarView>("/api/my-car"),
  addCar: (car: string) => send("POST", "/api/my-car/cars", { car }),
  removeCar: (id: string) => send("DELETE", `/api/my-car/cars/${id}`),
  event: (raceId: string) => get<MyCarEvent>(`/api/my-car/events/${raceId}`),
  enter: (id: string, raceId: string, insured: boolean) => send("POST", `/api/my-car/cars/${id}/entries`, { raceId, insured }),
  addDriver: (entryId: string, username: string) => send("POST", `/api/my-car/entries/${entryId}/drivers`, { username }),
  removeDriver: (entryId: string, userId: string) => send("DELETE", `/api/my-car/entries/${entryId}/drivers/${userId}`),
};

export const registrationApi = {
  list: () => get<RegSummary[]>("/api/registration"),
  get: (sid: string) => get<RegistrationView>(reg(sid)),
  event: (raceId: string) => get<EventView>(`/api/registration/event/${raceId}`),
  teamAdd: (sid: string, teamId: string, username: string, kind: RegKind) => send("POST", reg(sid, `/team/${teamId}`), { username, kind }),
  teamRemove: (sid: string, teamId: string, userId: string, kind?: RegKind) => send("DELETE", reg(sid, `/team/${teamId}/${userId}${kind ? `?kind=${kind}` : ""}`)),
  setPicks: (sid: string, teamId: string, userIds: string[]) => send("PUT", reg(sid, `/team/${teamId}/picks`), { userIds }),
  independent: (sid: string, discord: string) => send("POST", reg(sid, "/independent"), { discord, group: "pending" }),
  independentRequest: (sid: string, username: string, discord: string) => send("POST", reg(sid, "/independent-request"), { username, discord, group: "pending" }),
  withdraw: (sid: string) => send("DELETE", reg(sid, "/independent")),
  selfGroup: (sid: string, group: GroupStatus) => send("PUT", reg(sid, "/self/group"), { group }),
  staffAdd: (sid: string, b: { username: string; kind: RegKind; teamId: string | null; discord?: string; group?: GroupStatus }) => send("POST", reg(sid, "/staff"), b),
  staffEdit: (sid: string, userId: string, b: { denied?: boolean; teamId?: string | null; group?: GroupStatus; kind?: RegKind; discord?: string }) => send("PUT", reg(sid, `/staff/${userId}`), b),
  staffCode: (sid: string, userId: string) => send("POST", reg(sid, `/staff/${userId}/code`)),
  staffRemove: (sid: string, userId: string, kind?: RegKind) => send("DELETE", reg(sid, `/staff/${userId}${kind ? `?kind=${kind}` : ""}`)),
  teamCarAdd: (sid: string, teamId: string, b: CarFields) => send("POST", reg(sid, `/team/${teamId}/cars`), b),
  teamCarEdit: (sid: string, teamId: string, carId: string, b: CarFields) => send("PUT", reg(sid, `/team/${teamId}/cars/${carId}`), b),
  teamCarRemove: (sid: string, teamId: string, carId: string) => send("DELETE", reg(sid, `/team/${teamId}/cars/${carId}`)),
  carAdd: (sid: string, b: CarFields & { teamId: string }) => send("POST", reg(sid, "/cars"), b),
  carEdit: (sid: string, carId: string, b: CarFields) => send("PUT", reg(sid, `/cars/${carId}`), b),
  carRemove: (sid: string, carId: string) => send("DELETE", reg(sid, `/cars/${carId}`)),
};

/** What staff set on a car; `drivers` is the whole ranked lineup (user ids). */
export interface CarFields {
  label?: string;
  number?: string;
  plate?: string;
  seats?: number;
  drivers?: string[];
}

export const reportYellow = (sessionId: string, teamId: string, seg: string, car?: string, clear?: boolean) =>
  teamCall("POST", `/api/sessions/${sessionId}/team/${teamId}/zone`, { seg, car, clear });
export const withdrawYellow = (sessionId: string, teamId: string, reportId: string) =>
  teamCall("DELETE", `/api/sessions/${sessionId}/team/${teamId}/zone/${reportId}`);
