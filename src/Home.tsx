import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { classify, fmtTime, type Row } from "../shared/race";
import { regPhase, statusText, statusTone, type RegSummary, type Registration } from "../shared/registration";
import type { RaceSummary, SessionSummary } from "../shared/types";
import { api, registrationApi } from "./api";
import { useBootData } from "./Layouts";
import { useMe } from "./me";
import { eventPath, ownedTeams } from "./regUi";
import { Bd, Box, Tone } from "./site/parts";
import { useClock } from "./ui";

const AUTH_ERRORS: Record<string, string> = {
  denied: "Sign-in was cancelled.",
  state: "Sign-in expired. Try again.",
  token: "Roblox rejected the sign-in.",
  profile: "Could not read your Roblox profile.",
};

const fmt = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function EventRows({ races, label, primary, until }: { races: RaceSummary[]; label: string; primary?: boolean; until?: boolean }) {
  const now = useClock(0);
  return (
    <table className="t">
      <tbody>
        {races.map((r) => (
          <tr key={r.id}>
            <td><b>{r.name}</b>{r.championship && <span className="mute"> &middot; {r.championship}</span>}</td>
            <td>
              {until && r.sessions.some((x) => x.startsAt <= now && now < x.endsAt) && <b>Live now &middot; </b>}
              {until ? "Until " : ""}{fmt.format(r.expiresAt)}
            </td>
            <td className="n"><Link className={`btn sm${primary ? " pri" : ""}`} to={`/race/${r.id}`}>{label}</Link></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function About() {
  const { me } = useMe();
  const owned = ownedTeams(me);
  return (
    <Box title="About the RSMA">
      <Bd>
        <p style={{ marginBottom: 6 }}>
          The Ro-State Motorsport Association runs rally and time-trial events in Roblox. Teams register their drivers for each event and have reserved spots, and drivers without a team can register too.
        </p>
        <div className="bar">
          {owned.length > 0 ? (
            <Link className="btn pri" to={owned.length === 1 ? `/my-team/${owned[0].id}` : "/my-team"}>{owned.length === 1 ? "Team page" : "My Teams"}</Link>
          ) : (
            <Link className="btn pri" to="/team-registration">Register a team</Link>
          )}
          <Link className="btn" to="/driver-registration">Take part in an event</Link>
        </div>
      </Bd>
    </Box>
  );
}

const dateOnly = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const when = new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/** Sessions running right now, with a Timing button. Shown only while something is live. */
function LiveNow({ races }: { races: RaceSummary[] }) {
  const now = useClock(0);
  const live = races
    .filter((r) => !r.ended)
    .flatMap((race) => race.sessions.filter((s) => s.startsAt <= now && now < s.endsAt).map((session) => ({ race, session })))
    .sort((a, b) => a.session.startsAt - b.session.startsAt);
  if (live.length === 0) return null;
  return (
    <Box title="Live Now">
      {live.map(({ race, session }) => (
        <Bd key={session.id}>
          <div className="bar between">
            <span>
              <b>{race.name} &middot; {session.name}</b>{race.championship && <span className="mute"> &middot; {race.championship}</span>}
              <br />
              <span className="mute">Until {clock.format(session.endsAt)}</span>
            </span>
            <span className="bar">
              <Link className="btn" to={`/session/${session.id}`}>Timing</Link>
            </span>
          </div>
        </Bd>
      ))}
    </Box>
  );
}

const dayTime = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const dayOnly = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

/** Every event that is still on, soonest first: what runs next, whether registration is open, and the buttons for it. */
function UpcomingEvents({ races, regs }: { races: RaceSummary[]; regs: RegSummary[] }) {
  const now = useClock(0);
  const rows = races.map((race) => {
    const live = race.sessions.find((s) => s.startsAt <= now && now < s.endsAt);
    const next = race.sessions.filter((s) => s.startsAt > now).sort((a, b) => a.startsAt - b.startsAt)[0];
    const mine = regs.filter((r) => race.sessions.some((s) => s.id === r.sessionId));
    const phases = mine.map((r) => ({ r, phase: regPhase(r, now) }));
    const open = phases.find((x) => x.phase === "open");
    const soon = phases.find((x) => x.phase === "upcoming");
    const reg = open ? { text: `closes ${dayOnly.format(open.r.deadline)}`, tone: "green" as const, word: "Open" } : soon ? { text: `opens ${dayOnly.format(soon.r.opensAt)}`, tone: undefined, word: "Not open yet" } : mine.length > 0 ? { text: "", tone: undefined, word: "Closed" } : null;
    return { race, live, next, reg, open: !!open && race.entryType !== "owners", has: mine.length > 0, at: live ? 0 : next ? next.startsAt : Infinity };
  }).sort((a, b) => a.at - b.at);
  return (
    <Box title="Upcoming events">
      <Bd flush>
        {rows.length === 0 ? (
          <div className="bd note">No active events.</div>
        ) : (
          <table className="t">
            <thead>
              <tr><th>Event</th><th>Next session</th><th>Registration</th><th /></tr>
            </thead>
            <tbody>
              {rows.map(({ race, live, next, reg, open, has }) => (
                <tr key={race.id}>
                  <td><b>{race.name}</b>{race.championship && <span className="mute"> &middot; {race.championship}</span>}</td>
                  <td>{live ? <><b>Live now</b> <span className="mute">&middot; {live.name}</span></> : next ? `${next.name}, ${dayTime.format(next.startsAt)}` : <span className="mute">No sessions yet</span>}</td>
                  <td>{reg ? <><Tone tone={reg.tone}>{reg.word}</Tone>{reg.text && <span className="mute"> {reg.text}</span>}</> : <span className="mute">No registration</span>}</td>
                  <td className="n">
                    {has && <Link className={`btn sm${open ? " pri" : ""}`} to={eventPath(race.id)}>{open ? "Register" : "Event page"}</Link>}{" "}
                    {(live ?? next ?? race.sessions[0]) && <Link className="btn sm" to={`/session/${(live ?? next ?? race.sessions[0]).id}`}>Timing</Link>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Bd>
    </Box>
  );
}

/** The events the signed-in user is registered for, with where they stand and the next action. Shown only when there is one. */
function YourEntries({ races, regs }: { races: RaceSummary[]; regs: RegSummary[] }) {
  const { me } = useMe();
  const [rows, setRows] = useState<{ race: RaceSummary; self: Registration; attend: string | null }[]>([]);
  const ids = races.filter((r) => !r.ended && r.sessions.some((s) => regs.some((g) => g.sessionId === s.id))).map((r) => r.id).join(",");
  useEffect(() => {
    if (!me || !ids) return setRows([]);
    let live = true;
    Promise.all(ids.split(",").map((id) => registrationApi.event(id).catch(() => null))).then((evs) => {
      if (!live) return;
      const now = Date.now();
      setRows(
        evs.flatMap((ev) =>
          ev
            ? [...new Set(Object.values(ev.sessions).map((v) => v.root))].flatMap((root) => {
                const v = ev.sessions[root]?.view;
                if (!v?.self) return [];
                const open = ev.race.sessions.find((s) => ev.sessions[s.id]?.root === root && ev.sessions[s.id].view.settings?.attendance && s.endsAt > now && now >= s.startsAt - ev.sessions[s.id].view.settings!.attendanceOpens * 60000);
                return [{ race: ev.race, self: v.self, attend: v.self.kind === "driver" && v.self.cut === "in" && open ? open.id : null }];
              })
            : [],
        ),
      );
    });
    return () => {
      live = false;
    };
  }, [me?.id, ids]);
  if (rows.length === 0) return null;
  return (
    <Box title="Your entries">
      <Bd flush>
        <table className="t">
          <tbody>
            {rows.map(({ race, self, attend }) => (
              <tr key={`${race.id}:${self.userId}:${self.kind}`}>
                <td><b>{race.name}</b>{race.championship && <span className="mute"> &middot; {race.championship}</span>}</td>
                <td><Tone tone={statusTone(self.cut)}>{statusText(self)}</Tone></td>
                <td className="n">
                  {attend && <Link className="btn sm pri" to={`/attend/${attend}`}>Confirm attendance</Link>} <Link className="btn sm" to={eventPath(race.id)}>Event page</Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Bd>
    </Box>
  );
}

/** The session that ended most recently, in a running event or a past one. */
function latestEnded(races: RaceSummary[], now: number): { race: RaceSummary; session: SessionSummary } | undefined {
  return races
    .flatMap((race) => race.sessions.filter((s) => s.endsAt <= now).map((session) => ({ race, session })))
    .sort((a, b) => b.session.endsAt - a.session.endsAt)[0];
}

/** Top three of the latest finished session. */
function LatestResults({ race, session }: { race: RaceSummary; session: SessionSummary }) {
  const [rows, setRows] = useState<Row[] | null>(null);
  useEffect(() => {
    if (!session) return setRows([]);
    api.sessionState(session.id).then(
      (f) => setRows(classify(f.state.runs).filter((r) => r.status === "finished").slice(0, 3)),
      () => setRows([]),
    );
  }, [session?.id]);
  return (
    <Box title="Latest Results">
      {session && (
        <Bd>
          <b>{race.name} &middot; {session.name}</b>{race.championship && <span className="mute"> &middot; {race.championship}</span>}
          <br />
          <span className="mute">{dateOnly.format(session.startsAt)}</span>
        </Bd>
      )}
      <Bd flush>
        {rows && rows.length > 0 ? (
          <table className="t">
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="pos">{r.rank}</td>
                  <td><b>{r.name}</b>{r.teamName && <span className="mute"> &middot; {r.teamName}</span>}</td>
                  <td className="n fin">{r.finalMs != null ? fmtTime(r.finalMs) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="bd note">{rows ? "No results recorded." : "Loading..."}</div>
        )}
      </Bd>
      <Bd top><Link className="btn" to={`/race/${race.id}`}>Full results</Link></Bd>
    </Box>
  );
}

export function Home() {
  const races = useBootData()?.races ?? [];
  const [past, setPast] = useState<RaceSummary[]>([]);
  const [regs, setRegs] = useState<RegSummary[]>([]);
  useEffect(() => {
    api.pastRaces().then((p) => setPast([...p].sort((a, b) => b.expiresAt - a.expiresAt)), () => {});
    registrationApi.list().then(setRegs, () => {});
  }, []);
  const [authError] = useState(() => {
    const params = new URLSearchParams(location.search);
    const code = params.get("auth_error");
    const detail = params.get("detail");
    if (code) history.replaceState(null, "", "/");
    if (!code) return null;
    const base = AUTH_ERRORS[code] ?? "Sign-in failed.";
    return detail ? `${base} (${detail})` : base;
  });
  const latest = latestEnded([...races, ...past], Date.now());
  return (
    <>
      {authError && <div className="err">{authError}</div>}
      <About />
      <LiveNow races={races} />
      <YourEntries races={races} regs={regs} />
      <UpcomingEvents races={races} regs={regs} />
      {(past.length > 0 || latest) && (
        <div className="g2">
          {past.length > 0 ? (
            <Box title="Past Events">
              <Bd flush><EventRows races={past} label="Results" /></Bd>
            </Box>
          ) : (
            <div />
          )}
          {latest && <LatestResults race={latest.race} session={latest.session} />}
        </div>
      )}
    </>
  );
}
