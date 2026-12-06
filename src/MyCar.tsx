import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { dollars } from "../shared/championships";
import { myCarApi, ownersApi, type MyCarEvent, type MyCarView } from "./api";
import { NotFound } from "./NotFound";
import { useMe } from "./me";
import { fmtWhen } from "./regUi";
import { Bd, Box } from "./site/parts";
import { Dialog, toast } from "./ui";

const ERRORS: Record<string, string> = {
  invalid_car: "Pick a car from the list.",
  already_entered: "This car is already entered in this event.",
  already_driver: "That person already drives a car in this event.",
  is_owner_elsewhere: "That person owns another car in this event.",
  no_such_roblox_user: "No Roblox user has that username.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  invalid_username: "Enter a Roblox username.",
  race_ended: "This event has ended.",
  not_open: "Registration for this event is closed.",
  entered: "The car is entered in an event. Withdraw it there first.",
  forbidden: "Not allowed.",
};
const say = (e: string) => toast(ERRORS[e] ?? "Request failed.");
type Res = { ok: true; data: unknown } | { ok: false; error: string };

/** My Car: tick the cars you own. Each event has its own page for entering them. Only for car owners an admin added. */
export function MyCarPage() {
  const { me } = useMe();
  const [v, setV] = useState<MyCarView | null>(null);
  const [denied, setDenied] = useState(false);
  const reload = useCallback(() => myCarApi.get().then(setV, () => setDenied(true)), []);
  useEffect(() => {
    reload();
  }, [reload]);
  if (!me || denied) return <NotFound />;
  if (!v) return <Box title="My Car"><Bd><div className="note">Loading...</div></Bd></Box>;
  const idOf = (name: string) => v.cars.find((c) => c.car.toLowerCase() === name.toLowerCase())?.id;
  // The box flips at once; the answer settles it, and a refusal puts it back.
  const toggle = async (name: string, on: boolean) => {
    setV((x) => x && { ...x, cars: on ? [...x.cars, { id: `tmp:${name}`, car: name }] : x.cars.filter((c) => c.car.toLowerCase() !== name.toLowerCase()) });
    const id = idOf(name);
    const r: Res = on ? await myCarApi.addCar(name) : await myCarApi.removeCar(id!);
    if (!r.ok) say(r.error);
    if (on && r.ok) setV((x) => x && { ...x, cars: x.cars.map((c) => (c.id === `tmp:${name}` ? { ...c, id: (r.data as { id: string }).id } : c)) });
    else if (!r.ok) reload();
  };
  const groups = [...new Set(v.models.map((m) => m.championship))];
  return (
    <>
      <Box title="My cars">
        <Bd flush>
          <table className="t">
            <thead>
              <tr><th style={{ width: 40 }} /><th>Car</th><th>Class</th><th>Championship</th></tr>
            </thead>
            <tbody>
              {groups.flatMap((g) => v.models.filter((m) => m.championship === g).map((m) => (
                <tr key={`${g}:${m.name}`}>
                  <td><input type="checkbox" aria-label={`I own the ${m.name}`} checked={!!idOf(m.name)} onChange={(e) => toggle(m.name, e.target.checked)} /></td>
                  <td>{m.name}</td>
                  <td className="mute">{m.class}</td>
                  <td className="mute">{g}</td>
                </tr>
              )))}
            </tbody>
          </table>
        </Bd>
      </Box>
      {v.events.length > 0 && (
        <Box title="Events">
          <Bd flush>
            <table className="t">
              <tbody>
                {v.events.map((ev) => (
                  <tr key={ev.raceId}>
                    <td><b>{ev.name}</b>{ev.championship && <span className="mute"> &middot; {ev.championship}</span>}</td>
                    <td className="mute">{ev.entered.length > 0 ? `Entered: ${ev.entered.join(", ")}` : ev.open ? "Not entered" : ev.opens && ev.opens > Date.now() ? `Opens ${fmtWhen(ev.opens)}` : "Closed"}</td>
                    <td className="n"><Link className="btn sm" to={`/my-car/event/${ev.raceId}`}>Manage</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Bd>
        </Box>
      )}
    </>
  );
}

/** One event for a car owner: which cars are entered, insurance, and the drivers of this event. */
export function MyCarEventPage() {
  const { raceId = "" } = useParams();
  const { me } = useMe();
  const [v, setV] = useState<MyCarEvent | null>(null);
  const [denied, setDenied] = useState(false);
  const [name, setName] = useState<Record<string, string>>({});
  const [leave, setLeave] = useState<MyCarEvent["cars"][number] | null>(null);
  const reload = useCallback(() => myCarApi.event(raceId).then(setV, () => setDenied(true)), [raceId]);
  useEffect(() => {
    reload();
  }, [reload]);
  if (!me || denied) return <NotFound />;
  if (!v) return <Box title="My Car"><Bd><div className="note">Loading...</div></Bd></Box>;
  const locked = v.race.ended;
  const patchCar = (id: string, f: (c: MyCarEvent["cars"][number]) => MyCarEvent["cars"][number]) => setV((x) => x && { ...x, cars: x.cars.map((c) => (c.id === id ? f(c) : c)) });
  // Each box flips at once and the server's answer settles it; a refusal reloads the page.
  const run = async (p: Promise<Res>, after?: (r: Res) => void) => {
    const r = await p;
    if (!r.ok) {
      say(r.error);
      reload();
    } else after?.(r);
    return r.ok;
  };
  const enter = (c: MyCarEvent["cars"][number], on: boolean) => {
    if (on) {
      patchCar(c.id, (x) => ({ ...x, entry: { id: "tmp", insured: false, drivers: [] } }));
      run(myCarApi.enter(c.id, raceId, false), (r) => patchCar(c.id, (x) => ({ ...x, entry: x.entry && { ...x.entry, id: ((r as { data: unknown }).data as { id: string }).id } })));
    } else {
      patchCar(c.id, (x) => ({ ...x, entry: null }));
      run(ownersApi.withdraw(c.entry!.id));
    }
  };
  const insure = (c: MyCarEvent["cars"][number], on: boolean) => {
    patchCar(c.id, (x) => ({ ...x, entry: x.entry && { ...x.entry, insured: on } }));
    run(ownersApi.patch(c.entry!.id, { insured: on }));
  };
  const paid = (c: MyCarEvent["cars"][number], uid: string, on: boolean) => {
    patchCar(c.id, (x) => ({ ...x, entry: x.entry && { ...x.entry, drivers: x.entry.drivers.map((d) => (d.id === uid ? { ...d, paid: on } : d)) } }));
    run(ownersApi.paid(c.entry!.id, uid, on));
  };
  const addDriver = async (c: MyCarEvent["cars"][number]) => {
    const u = (name[c.id] ?? "").trim();
    if (!u) return;
    if (await run(myCarApi.addDriver(c.entry!.id, u))) {
      setName((n) => ({ ...n, [c.id]: "" }));
      reload();
    }
  };
  const removeDriver = (c: MyCarEvent["cars"][number], uid: string) => {
    patchCar(c.id, (x) => ({ ...x, entry: x.entry && { ...x.entry, drivers: x.entry.drivers.filter((d) => d.id !== uid) } }));
    run(myCarApi.removeDriver(c.entry!.id, uid));
  };
  return (
    <>
      {leave && (
        <Dialog title="Withdraw car" size="s" onClose={() => setLeave(null)} foot={<><button className="r-btn" onClick={() => setLeave(null)}>Cancel</button><button className="r-btn" onClick={() => { enter(leave, false); setLeave(null); }}>Withdraw</button></>}>
          <div>{leave.car} leaves {v.race.name}. Its drivers and insurance choice for this event are removed.</div>
        </Dialog>
      )}
      <Box title={v.race.name}>
        <Bd>
          <Link className="btn sm" to="/my-car">&larr; Back to My Car</Link>
          <span className="mute"> &middot; {v.race.championship}{v.race.closes ? ` · registration ${v.race.open ? "closes" : "closed"} ${fmtWhen(v.race.closes)}` : ""}</span>
          {(v.settings.partner || v.settings.instructions) && <div className="mute">{v.settings.partner && <>Insurance partner: {v.settings.partner}. </>}{v.settings.instructions}</div>}
        </Bd>
      </Box>
      {v.cars.length === 0 && <Box title="Cars"><Bd><div className="note">None of the cars you own can enter this event. Tick the cars you own on <Link to="/my-car">My Car</Link>.</div></Bd></Box>}
      {v.cars.map((c) => (
        <Box key={c.id} title={`${c.car}${c.class ? ` · ${c.class}` : ""}`}>
          <Bd bar>
            <label className="plain"><input type="checkbox" checked={!!c.entry} disabled={locked || (!v.race.open && !c.entry)} onChange={(e) => enter(c, e.target.checked)} /> Entered in this event</label>
            {c.entry && <label className="plain"><input type="checkbox" checked={c.entry.insured} disabled={locked} onChange={(e) => insure(c, e.target.checked)} /> Insure the car{c.price ? ` (${dollars(c.price)})` : ""}</label>}
            {c.entry && <button className="btn sm red" disabled={locked} onClick={() => setLeave(c)}>Withdraw car</button>}
          </Bd>
          {c.entry && (
            <>
              <Bd flush>
                <table className="t">
                  <thead>
                    <tr><th>Driver</th><th style={{ width: 120 }}>Paid you</th><th style={{ width: 90 }} /></tr>
                  </thead>
                  <tbody>
                    {c.entry.drivers.length === 0 && <tr><td colSpan={3} className="mute">No drivers yet.</td></tr>}
                    {c.entry.drivers.map((d) => (
                      <tr key={d.id}>
                        <td>{d.username}</td>
                        <td><input type="checkbox" aria-label={`${d.username} paid`} checked={d.paid} onChange={(e) => paid(c, d.id, e.target.checked)} /></td>
                        <td className="n"><button className="btn sm red" disabled={locked} onClick={() => removeDriver(c, d.id)}>Remove</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Bd>
              <Bd bar>
                <input type="text" style={{ width: 220 }} placeholder="Roblox username" aria-label={`Driver for ${c.car}`} value={name[c.id] ?? ""} onChange={(e) => setName((n) => ({ ...n, [c.id]: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && addDriver(c)} />
                <button className="btn pri" disabled={locked || !(name[c.id] ?? "").trim()} onClick={() => addDriver(c)}>Add driver</button>
              </Bd>
            </>
          )}
        </Box>
      ))}
    </>
  );
}
