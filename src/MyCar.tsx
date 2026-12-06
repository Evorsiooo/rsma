import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import type { RaceSummary } from "../shared/types";
import { api, myCarApi, ownersApi, type MyCarView } from "./api";
import { NotFound } from "./NotFound";
import { useBootData } from "./Layouts";
import { useMe } from "./me";
import { copyNumber } from "./OwnersBox";
import { fmtWhen } from "./regUi";
import { Bd, Box } from "./site/parts";
import { Dialog, toast } from "./ui";

const ERRORS: Record<string, string> = {
  invalid_car: "Pick a car from the list.",
  already_entered: "You have already entered a car in this event.",
  already_driver: "That person already drives a car in this event.",
  is_owner: "The owner is already in the car.",
  is_owner_elsewhere: "That person owns another car in this event.",
  driver_busy: "A driver of this car is already in another car of this event.",
  no_such_roblox_user: "No Roblox user has that username.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  invalid_username: "Enter a Roblox username.",
  race_ended: "This event has ended.",
  not_open: "Registration for this event is closed.",
  entered: "The car is entered in an event. Withdraw it first.",
  forbidden: "Not allowed.",
};
const say = (e: string) => toast(ERRORS[e] ?? "Request failed.");

/** My Car: the cars a person owns, who drives them and which events they are entered in. Only for car owners an admin added. */
export function MyCarPage() {
  const { me } = useMe();
  const [v, setV] = useState<MyCarView | null>(null);
  const [denied, setDenied] = useState(false);
  const [races, setRaces] = useState<RaceSummary[]>(useBootData()?.races ?? []);
  const [enter, setEnter] = useState<{ raceId: string; name: string } | null>(null);
  const [add, setAdd] = useState("");
  const reload = useCallback(() => myCarApi.get().then(setV, () => setDenied(true)), []);
  useEffect(() => {
    reload();
    api.races().then(setRaces, () => {});
  }, [reload]);
  const act = async (p: Promise<{ ok: true; data: unknown } | { ok: false; error: string }>) => {
    const r = await p;
    if (!r.ok) say(r.error);
    await reload();
    return r.ok;
  };
  if (!me || denied) return <NotFound />;
  if (!v) return <Box title="My Car"><Bd><div className="note">Loading...</div></Bd></Box>;
  const now = Date.now();
  const entryOf = (raceId: string) => v.entries.find((e) => e.raceId === raceId);
  const sessions = v.entries
    .flatMap((e) => (races.find((r) => r.id === e.raceId)?.sessions ?? []).filter((s) => s.endsAt > now).map((s) => ({ e, s })))
    .sort((a, b) => a.s.startsAt - b.s.startsAt);
  const free = v.cars.filter((c) => !v.entries.some((e) => e.carId === c.id));
  return (
    <>
      {v.events.length > 0 && (
        <Box title="Registration">
          <Bd flush>
            <table className="t">
              <tbody>
                {v.events.map((ev) => {
                  const e = entryOf(ev.raceId);
                  return (
                    <tr key={ev.raceId}>
                      <td>{ev.name}{ev.championship && <span className="mute"> &middot; {ev.championship}</span>}</td>
                      <td className="mute">
                        {e ? (
                          <span className="bar">
                            <span>{v.cars.find((c) => c.id === e.carId)?.car ?? "Car"} entered</span>
                            <label className="plain">
                              <input type="checkbox" checked={e.insured} onChange={(x) => act(ownersApi.patch(e.id, { insured: x.target.checked }))} /> Insured{e.price ? ` (${e.price})` : ""}
                            </label>
                            {e.insured && (
                              <label className="plain">
                                <input type="checkbox" checked={e.insurancePaid} onChange={(x) => act(ownersApi.patch(e.id, { insurancePaid: x.target.checked }))} /> Insurer paid
                              </label>
                            )}
                          </span>
                        ) : ev.closes != null ? (
                          ev.open ? `Registration closes ${fmtWhen(ev.closes)}` : ev.opens != null && ev.opens > now ? `Registration opens ${fmtWhen(ev.opens)}` : "Registration closed"
                        ) : "Open"}
                      </td>
                      <td className="n">
                        {e ? (
                          <button className="btn sm red" onClick={() => act(ownersApi.withdraw(e.id))}>Withdraw car</button>
                        ) : ev.open ? (
                          <button className="btn sm pri" disabled={free.length === 0} title={free.length === 0 ? "Add a car first" : undefined} onClick={() => setEnter({ raceId: ev.raceId, name: ev.name })}>Enter a car</button>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Bd>
        </Box>
      )}
      {sessions.length > 0 && (
        <Box title="Upcoming Sessions">
          <Bd flush>
            <table className="t">
              <tbody>
                {sessions.map(({ e, s }) => (
                  <tr key={s.id}>
                    <td>{e.raceName} · {s.name}{e.championship && <span className="mute"> &middot; {e.championship}</span>}</td>
                    <td>{fmtWhen(s.startsAt)}</td>
                    <td className="n"><Link className="btn sm" to={`/session/${s.id}`}>Timing</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Bd>
        </Box>
      )}
      {v.cars.map((car) => {
        const entries = v.entries.filter((e) => e.carId === car.id);
        const num = (id: string) => entries.map((e) => (id === me.id ? e.number : e.drivers.find((d) => d.id === id)?.number)).find((n) => n != null) ?? null;
        return (
          <Box key={car.id} title={`${car.car}${car.class ? ` · ${car.class}` : ""}`}>
            <Bd flush>
              <table className="t">
                <thead>
                  <tr>
                    <th>Username</th>
                    {entries.some((e) => e.numbersOn) && <th>Number</th>}
                    {entries.map((e) => <th key={e.id}>{e.raceName}: paid you</th>)}
                    <th style={{ width: 90 }} />
                  </tr>
                </thead>
                <tbody>
                  <tr style={{ background: "#fff0a6" }}>
                    <td><b>{me.username}</b> <span className="mute">owner</span></td>
                    {entries.some((e) => e.numbersOn) && <td>{num(me.id) != null ? <>{num(me.id)} <button className="btn sm" onClick={() => copyNumber(num(me.id)!)}>Copy</button></> : <span className="mute">Not requested</span>}</td>}
                    {entries.map((e) => <td key={e.id} className="mute">{e.insured ? `Insurance${e.price ? `, ${e.price}` : ""}` : "Not insured"}</td>)}
                    <td />
                  </tr>
                  {car.roster.map((d) => (
                    <tr key={d.id}>
                      <td>{d.username}</td>
                      {entries.some((e) => e.numbersOn) && <td>{num(d.id) != null ? num(d.id) : <span className="mute">Not requested</span>}</td>}
                      {entries.map((e) => {
                        const ed = e.drivers.find((x) => x.id === d.id);
                        return <td key={e.id}>{ed && <input type="checkbox" aria-label={`${d.username} paid for ${e.raceName}`} checked={ed.paid} onChange={(x) => act(ownersApi.paid(e.id, d.id, x.target.checked))} />}</td>;
                      })}
                      <td className="n"><button className="btn sm red" onClick={() => act(myCarApi.removeDriver(car.id, d.id))}>Remove</button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Bd>
            <Bd top bar>
              <AddDriver onAdd={(u) => act(myCarApi.addDriver(car.id, u))} />
              <button className="btn red" disabled={entries.length > 0} title={entries.length > 0 ? "Withdraw the car from its events first" : undefined} onClick={() => act(myCarApi.removeCar(car.id))}>Remove car</button>
            </Bd>
            {entries.filter((e) => e.insured && (e.partner || e.instructions)).map((e) => (
              <Bd top key={e.id}>
                <span className="mute">
                  {e.raceName}: {e.partner && <>pay the insurer ({e.partner}). </>}{e.instructions} Drivers pay you; you pay the insurer. Nothing is paid on this site.
                </span>
              </Bd>
            ))}
          </Box>
        );
      })}
      <Box title="Add a car">
        <Bd bar>
          <div className="select" style={{ minWidth: 260 }}>
            <select aria-label="Car" value={add} onChange={(e) => setAdd(e.target.value)}>
              <option value="">Choose a car from the list</option>
              {v.models.map((m) => <option key={`${m.championship}:${m.name}`} value={m.name}>{m.name} ({m.class})</option>)}
            </select>
          </div>
          <button className="btn pri" disabled={!add} onClick={async () => { if (await act(myCarApi.addCar(add))) setAdd(""); }}>Add car</button>
        </Bd>
      </Box>
      {enter && <EnterDialog name={enter.name} cars={free} onClose={() => setEnter(null)} onEnter={async (carId, insured) => { if (await act(myCarApi.enter(carId, enter.raceId, insured))) setEnter(null); }} />}
    </>
  );
}

function AddDriver({ onAdd }: { onAdd: (username: string) => Promise<boolean> }) {
  const [name, setName] = useState("");
  const go = async () => { if (name.trim() && (await onAdd(name.trim()))) setName(""); };
  return (
    <>
      <input type="text" style={{ flex: 1, minWidth: 180 }} placeholder="Roblox username" aria-label="Co-driver username" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && go()} />
      <button className="btn pri" disabled={!name.trim()} onClick={go}>Add driver</button>
    </>
  );
}

function EnterDialog({ name, cars, onEnter, onClose }: { name: string; cars: { id: string; car: string }[]; onEnter: (carId: string, insured: boolean) => void; onClose: () => void }) {
  const [car, setCar] = useState(cars[0]?.id ?? "");
  const [insured, setInsured] = useState(false);
  return (
    <Dialog title={`Enter a car: ${name}`} size="s" onClose={onClose} foot={<><button className="r-btn" onClick={onClose}>Cancel</button><button className="r-btn pri" disabled={!car} onClick={() => onEnter(car, insured)}>Enter</button></>}>
      <div className="r-form-field">
        <span className="r-label">Car</span>
        <div className="r-select"><select aria-label="Car" value={car} onChange={(e) => setCar(e.target.value)}>{cars.map((c) => <option key={c.id} value={c.id}>{c.car}</option>)}</select></div>
      </div>
      <label className="r-check"><input type="checkbox" checked={insured} onChange={(e) => setInsured(e.target.checked)} /><span>Insure the car</span></label>
    </Dialog>
  );
}
