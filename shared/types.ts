import type { TeamRole } from "./teams";
import type { ChampClass } from "./championships";

export type SessionType = "practice" | "timed" | "race";

export interface SessionSummary {
  id: string;
  raceId: string;
  name: string;
  type: SessionType;
  startsAt: number;
  endsAt: number;
  /** Teams start and stop their own cars; stewards have no Go or Stop. */
  selfTimed: boolean;
  /** Stewards may stage drivers by hand; off unless the session has no registration to stage from. */
  staging: boolean;
  /** Its finished runs score championship points. */
  championship: boolean;
  halfPoints: boolean;
  /** "window": points by the gap to the fastest time instead of the finishing order. */
  scoring: "position" | "window";
  /** Window width in ms; null uses the default of the points settings. */
  windowMs: number | null;
  /** Races: the session whose times set the starting grid. null picks the latest timed event before it, "none" has no grid. */
  qualifyingSession: string | null;
}

export interface RaceSummary {
  id: string;
  name: string;
  expiresAt: number;
  /** In running order. */
  sessions: SessionSummary[];
  /** Archived or past its expiry: results stay visible, nothing can be changed. */
  ended: boolean;
  /** The saved track the event runs on (GET /api/tracks/:id), if one is picked. */
  trackId: string | null;
  /** The championship its events score in, and that championship's classes (filled by the public race routes). */
  championshipId?: string;
  /** Name of that championship. */
  championship?: string;
  /** Who enters: teams and independents, independents only, or owners entering cars. */
  entryType?: EntryType;
  /** The event asks each entrant for a car. */
  carsAsked?: boolean;
  /** The event has registration and no session of it takes teams: no team controls are shown. */
  teamsOff?: boolean;
  classes?: ChampClass[];
}

export type Role = "admin" | "users" | "races" | "steward";

export interface Team {
  id: string;
  name: string;
}

export interface Me {
  id: string;
  username: string;
  displayName: string;
  roles: Role[];
  /** "token": signed in with an access code, which never carries global roles. */
  via: "roblox" | "token";
  /** Teams whose panel this user may open. */
  teams: Team[];
  /** Every team this user belongs to, with their roles. */
  memberships: (Team & { roles: TeamRole[] })[];
}

export type TeamKind = "factory" | "customer";

export interface AdminTeam extends Team {
  kind: TeamKind;
  /** Factory teams: their car. */
  car: string | null;
  /** Customer teams: the factory team whose car they run. */
  factoryId: string | null;
  factoryName: string | null;
  members: { id: string; username: string; roles: TeamRole[] }[];
  /** Championships the team takes part in, and requests from the team to join more. */
  championships: { id: string; name: string }[];
  requests: { id: string; name: string; by: string }[];
}

export interface AdminUser {
  id: string;
  username: string;
  displayName: string;
  lastLogin: number | null;
  roles: Role[];
  /** The access code on file, never the code itself. */
  code: { at: number; lastUsed: number | null } | null;
}

/** One session with the event it belongs to. */
export interface SessionInfo {
  session: SessionSummary;
  race: RaceSummary;
}

export interface AdminRace {
  id: string;
  name: string;
  status: "active" | "archived";
  expiresAt: number;
  trackId: string | null;
  championshipId: string;
  championship: string;
  entryType: EntryType;
  carsAsked: boolean;
  teamsOff: boolean;
  sessions: SessionSummary[];
  stewards: { id: string; username: string }[];
}

export type EntryType = "teams" | "teams_only" | "independents" | "custom";
export const ENTRY_TYPES: EntryType[] = ["teams", "teams_only", "independents", "custom"];
/** What a session of an event takes by default: teams only for "teams" events, independents always. */
/** The flags a session starts with: custom events start as teams and independents, and each session is then set on its own. */
export const entryDefaults = (t: EntryType) => ({ teams: t === "teams" || t === "teams_only" || t === "custom", independents: t !== "teams_only" });

export interface SystemInfo {
  users: number;
  admins: number;
  activeRaces: number;
  expiredRaces: number;
  archivedRaces: number;
  robloxConfigured: boolean;
  /** Everything except the admin panel signs in with access codes. */
  tokenMode: boolean;
  /** Drivers, stewards and teams may pick the AI voice; off leaves only the standard voice. */
  aiVoice: boolean;
  discordWebhook?: string;
}

export interface MyTeam extends Team {
  kind: TeamKind;
  car: string | null;
  factoryName: string | null;
  /** The signed-in user's roles in this team. */
  roles: TeamRole[];
  members: { id: string; username: string; roles: TeamRole[] }[];
  /** Championships the team takes part in, the ones it has asked to join, and the ones it could ask for. */
  championships: { id: string; name: string }[];
  requested: { id: string; name: string }[];
  available: { id: string; name: string }[];
}
