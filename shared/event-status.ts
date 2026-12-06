import { regPhase } from "./registration.ts";

export type EventStatus = "Draft" | "Upcoming" | "Registration open" | "Registration closed" | "Live" | "Ended";

/** The one status word for an event, the same on the public Event page and in the admin Events list. */
export function eventStatus(
  race: { ended: boolean; sessions: { startsAt: number; endsAt: number }[] },
  windows: { opensAt: number; deadline: number }[],
  now: number,
): { text: EventStatus; tone: "green" | "yellow" | "red" | undefined } {
  if (race.ended || (race.sessions.length > 0 && race.sessions.every((s) => s.endsAt <= now))) return { text: "Ended", tone: undefined };
  if (race.sessions.length === 0) return { text: "Draft", tone: undefined };
  if (race.sessions.some((s) => s.startsAt <= now && now < s.endsAt)) return { text: "Live", tone: "green" };
  const phases = windows.map((w) => regPhase(w, now));
  if (phases.includes("open")) return { text: "Registration open", tone: "green" };
  if (phases.length > 0 && !phases.includes("upcoming")) return { text: "Registration closed", tone: "yellow" };
  return { text: "Upcoming", tone: undefined };
}
