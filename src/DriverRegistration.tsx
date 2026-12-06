import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { GROUP_URL, type RegSummary } from "../shared/registration";
import type { RaceSummary } from "../shared/types";
import { api, registrationApi } from "./api";
import { useBootData } from "./Layouts";
import { useMe } from "./me";
import { eventPath, ownedTeams, regStatus, registrationEvents, upcomingSessions } from "./regUi";
import { DISCORD_URL } from "./Shell";
import { Bd, Box } from "./site/parts";

/** Become a Driver: the two ways in, and the events that take registrations. Registering itself happens on the event's page. */
export function DriverRegistration() {
  const { me } = useMe();
  const [races, setRaces] = useState<RaceSummary[]>(useBootData()?.races ?? []);
  const [regs, setRegs] = useState<RegSummary[] | null>(null);
  useEffect(() => {
    api.races().then(setRaces, () => {});
    registrationApi.list().then(setRegs, () => setRegs([]));
  }, []);
  const now = Date.now();
  const owned = ownedTeams(me);
  const teams = me?.memberships ?? [];
  const names = (l: { name: string }[]) => l.map((t) => t.name).join(", ");
  const events = registrationEvents(upcomingSessions(races, regs ?? [], now), regs ?? [], now);
  return (
    <>
      <Box title="Race for a Team">
        {teams.length === 0 ? (
          <>
            <Bd>Teams that are hiring post in #team-updates on the RSMA Discord. Your team registers you for events, and team drivers have reserved spots.</Bd>
            <Bd top bar>
              <a className="btn pri" href={DISCORD_URL} target="_blank" rel="noreferrer">Find a Team on Discord</a>
            </Bd>
          </>
        ) : (
          <>
            <Bd>{owned.length > 0 ? `You own ${names(owned)}. Register your drivers on the event page.` : `You are in ${names(teams)}. Your team registers you for events; see where you stand on the event page.`}</Bd>
            <Bd top bar>
              <Link className="btn pri" to={teams.length === 1 ? `/my-team/${teams[0].id}` : "/my-team"}>{teams.length === 1 ? "Team page" : "My Teams"}</Link>
            </Bd>
          </>
        )}
      </Box>
      <Box title="Race Without a Team">
        <Bd>
          {teams.length > 0 && <b>Only for drivers without a team. </b>}You register yourself for each event and must be in the{" "}
          <a href={GROUP_URL} target="_blank" rel="noreferrer">RSMA Roblox group</a> (a join request counts) before registration closes. Staff use your Discord username to contact you.
        </Bd>
        <Bd top flush>
          {regs && events.length === 0 ? (
            <div className="bd note">No event has registration yet.</div>
          ) : (
            <table className="t">
              <tbody>
                {events.map(({ race, reg }) => {
                  const st = regStatus(reg, now);
                  return (
                    <tr key={race.id}>
                      <td><b>{race.name}</b></td>
                      <td className="mute">{st.text}</td>
                      <td className="n">
                        <Link className={`btn sm${st.phase === "open" ? " pri" : ""}`} to={eventPath(race.id)}>{st.phase === "open" ? "Register" : "Event page"}</Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </Bd>
      </Box>
    </>
  );
}
