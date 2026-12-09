import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { RegSummary } from "../shared/registration";
import type { RaceSummary } from "../shared/types";
import { api, registrationApi } from "./api";
import { useBootData } from "./Layouts";
import { useMe } from "./me";
import { eventPath, regStatus, registrationEvents, upcomingSessions } from "./regUi";
import { Bd, Box, Tone } from "./site/parts";

type Mine = Awaited<ReturnType<typeof registrationApi.mine>>;

/** Register for an Event: every event that takes registrations, where the person stands in each, and the way in. Registering itself happens on the event's page. */
export function DriverRegistration() {
  const { me } = useMe();
  const [races, setRaces] = useState<RaceSummary[]>(useBootData()?.races ?? []);
  const [regs, setRegs] = useState<RegSummary[] | null>(null);
  const [mine, setMine] = useState<Mine>([]);
  useEffect(() => {
    api.races().then(setRaces, () => {});
    registrationApi.list().then(setRegs, () => setRegs([]));
  }, []);
  useEffect(() => {
    if (me) registrationApi.mine().then(setMine, () => setMine([]));
    else setMine([]);
  }, [me?.id]);
  const now = Date.now();
  const events = registrationEvents(upcomingSessions(races, regs ?? [], now), regs ?? [], now);
  return (
    <Box title="Register for an Event">
      <Bd flush>
        {regs && events.length === 0 ? (
          <div className="bd note">No event has registration yet.</div>
        ) : (
          <table className="t">
            <thead>
              <tr><th>Event</th><th>Championship</th><th>Registration</th><th>My registration</th><th /></tr>
            </thead>
            <tbody>
              {events.map(({ race, reg }) => {
                const st = regStatus(reg, now);
                const m = mine.find((x) => x.raceId === race.id);
                return (
                  <tr key={race.id}>
                    <td><b>{race.name}</b></td>
                    <td className="mute">{race.championship ?? ""}</td>
                    <td className="mute">{st.text.replace("Registration ", "")[0].toUpperCase() + st.text.replace("Registration ", "").slice(1)}</td>
                    <td>
                      {m ? <><Tone tone={m.tone}>{m.status}</Tone>{(m.car || m.via) && <span className="mute"> · {m.car ?? `via ${m.via}`}</span>}</> : <span className="mute">Not registered</span>}
                    </td>
                    <td className="n">
                      <Link className={`btn sm${st.phase === "open" && !m ? " pri" : ""}`} to={eventPath(race.id)}>{m ? "Manage" : st.phase === "open" ? "Register" : "Event page"}</Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </Bd>
    </Box>
  );
}
