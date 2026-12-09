import { useBootData } from "./Layouts";
import { useCallback, useEffect, useState } from "react";
import { Link, Navigate, useNavigate, useParams } from "react-router-dom";
import type { RegSummary } from "../shared/registration";
import type { MyTeam as MyTeamData, RaceSummary } from "../shared/types";
import { hasAny, MANAGER_ROLES, TEAM_ROLE_LABEL } from "../shared/teams";
import { api, myTeam, registrationApi } from "./api";
import { fmtWhen, regStatus, registrationEvents, upcomingSessions } from "./regUi";
import { useMe } from "./me";
import { CodeDialog, useTokenMode } from "./access";
import { Bd, Box } from "./site/parts";
import { AddMember, MemberTable } from "./TeamMembers";
import { Dialog, toast } from "./ui";
import { NotFound } from "./NotFound";

const ERRORS: Record<string, string> = {
  invalid_username: "Enter a Roblox username (3-20 letters, numbers or underscores).",
  no_such_roblox_user: "No Roblox user with that name.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  already_member: "Already in this team.",
  principal_fixed: "The Team Principal cannot be changed or removed.",
  invalid_roles: "Pick at least one role.",
  forbidden: "Not allowed.",
};
const say = (e: string) => toast(ERRORS[e] ?? "Request failed.");

/** /my-team: straight to the team when there is one, a choice when there are several. */
export function MyTeamPicker() {
  const { me } = useMe();
  const nav = useNavigate();
  if (!me) return <NotFound />;
  if (me.memberships.length === 0) return <NotFound />;
  if (me.memberships.length === 1) return <Navigate to={`/my-team/${me.memberships[0].id}`} replace />;
  return (
    <Box title="My Team">
      <Bd flush>
        <table className="t">
          <tbody>
            {me.memberships.map((t) => (
              <tr key={t.id}>
                <td><b>{t.name}</b></td>
                <td className="mute">{t.roles.map((r) => TEAM_ROLE_LABEL[r]).join(", ")}</td>
                <td className="n"><Link className="btn pri sm" to={`/my-team/${t.id}`}>Open</Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </Bd>
    </Box>
  );
}

export function MyTeamPage() {
  const { teamId = "" } = useParams();
  const { me, setMe } = useMe();
  const nav = useNavigate();
  const [team, setTeam] = useState<MyTeamData | null>(null);
  const [missing, setMissing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const tokens = useTokenMode();
  const [codeFor, setCodeFor] = useState<{ id: string; username: string } | null>(null);
  const [races, setRaces] = useState<RaceSummary[]>(useBootData()?.races ?? []);
  const [regs, setRegs] = useState<RegSummary[]>([]);
  useEffect(() => {
    api.races().then(setRaces, () => {});
    registrationApi.list().then(setRegs, () => {});
  }, []);
  const load = useCallback(() => myTeam.get(teamId).then(setTeam, () => setMissing(true)), [teamId]);
  useEffect(() => {
    load();
  }, [load]);

  if (!me || missing) return <NotFound />;
  if (!team) return <Box title="My Team"><Bd><div className="note">Loading...</div></Bd></Box>;
  const canEdit = hasAny(team.roles, MANAGER_ROLES);
  const sub = team.kind === "factory" ? team.car : team.factoryName ? `Runs the ${team.factoryName} car` : null;
  const act = async (p: Promise<{ ok: true } | { ok: false; error: string }>) => {
    const r = await p;
    if (!r.ok) say(r.error);
    await load();
    return r.ok;
  };
  const now = Date.now();
  // Only the events of championships the team takes part in.
  const inChamp = (r: RaceSummary) => team.championships.some((c) => c.id === r.championshipId);
  const sessions = upcomingSessions(races.filter(inChamp), regs, now);
  // One line per event: its open registration window, else the first.
  const events = registrationEvents(sessions, regs, now);
  const panel = me.teams.some((t) => t.id === team.id);
  return (
    <>
      {canEdit && events.length > 0 && (
        <Box title="Registration">
          <Bd flush>
            <table className="t">
              <tbody>
                {events.map(({ race, reg }) => {
                  const st = regStatus(reg, now);
                  return (
                    <tr key={race.id}>
                      <td>{race.name}{race.championship && <span className="mute"> &middot; {race.championship}</span>}</td>
                      <td className="mute">{reg.teams ? st.text : "Teams not allowed"}</td>
                      <td className="n">
                        {st.phase === "upcoming" || !reg.teams ? null : <Link className={`btn sm${st.phase === "open" ? " pri" : ""}`} to={`/event/${race.id}`}>{st.phase === "open" ? "Register drivers" : "View"}</Link>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Bd>
        </Box>
      )}
      {panel && sessions.length > 0 && (
        <Box title="Upcoming Sessions">
          <Bd flush>
            <table className="t">
              <tbody>
                {sessions.map(({ race, session }) => (
                  <tr key={session.id}>
                    <td>{race.name} · {session.name}{race.championship && <span className="mute"> &middot; {race.championship}</span>}</td>
                    <td>{fmtWhen(session.startsAt)}</td>
                    <td className="n"><Link className="btn sm" to={`/session/${session.id}/team/${team.id}`}>Team panel</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Bd>
        </Box>
      )}
      <Box title="Championships">
        <Bd flush>
          <table className="t">
            <thead>
              <tr><th>Championship</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {team.championships.map((c) => (
                <tr key={c.id}><td>{c.name}</td><td className="mute">Taking part</td><td className="n" /></tr>
              ))}
              {team.requested.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td className="mute">Waiting for approval</td>
                  <td className="n">{canEdit && <button className="btn sm" onClick={() => act(myTeam.cancelRequest(team.id, c.id))}>Cancel request</button>}</td>
                </tr>
              ))}
              {canEdit && team.available.map((c) => (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td className="mute">Not taking part</td>
                  <td className="n"><button className="btn sm pri" onClick={() => act(myTeam.requestChampionship(team.id, c.id))}>Ask to join</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Bd>
      </Box>
      <Box title={`${team.name}${sub ? ` · ${sub}` : ""}`}>
        <Bd flush>
          <MemberTable
            members={team.members}
            meId={me.id}
            canEdit={canEdit}
            onCode={tokens ? setCodeFor : undefined}
            onRoles={(m, roles) => act(myTeam.setRoles(team.id, m.id, roles))}
            onRemove={(m) => act(myTeam.remove(team.id, m.id))}
          />
        </Bd>
        {canEdit && (
          <Bd top bar>
            <AddMember onAdd={(username, roles) => act(myTeam.add(team.id, username, roles))} />
          </Bd>
        )}
      </Box>
      {!team.roles.includes("principal") && (
        <div>
          <button className="btn red" onClick={() => setLeaving(true)}>
            Leave team
          </button>
        </div>
      )}
      {codeFor && <CodeDialog name={codeFor.username} issue={() => myTeam.code(team.id, codeFor.id)} revoke={() => myTeam.revokeCode(team.id, codeFor.id)} onClose={() => setCodeFor(null)} />}
      {leaving && (
        <Dialog
          title="Leave team"
          size="s"
          onClose={() => setLeaving(false)}
          foot={
            <>
              <button className="r-btn" onClick={() => setLeaving(false)}>Cancel</button>
              <button
                className="r-btn"
                onClick={async () => {
                  const r = await myTeam.leave(team.id);
                  if (!r.ok) return say(r.error);
                  setMe({ ...me, teams: me.teams.filter((t) => t.id !== team.id), memberships: me.memberships.filter((t) => t.id !== team.id) });
                  nav("/");
                }}
              >
                Leave
              </button>
            </>
          }
        >
          <div>You leave {team.name} and lose its panel access.</div>
        </Dialog>
      )}
    </>
  );
}
