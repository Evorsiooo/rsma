import { Fragment, useCallback, useEffect, useState } from "react";
import { dollars } from "../shared/championships";
import { isClean } from "../shared/moderation";
import { ownersApi, type EntryForm, type OwnerCarView, type OwnersView } from "./api";
import { useMe } from "./me";
import { toast } from "./ui";

/** What the person has typed into the car part of the registration form. */
export interface CarForm {
  /** A car from the championship's list, or "" when none is chosen. */
  car: string;
  other: boolean;
  otherName: string;
  insured: boolean;
  drives: boolean;
  drivers: string[];
}
export const EMPTY_FORM: CarForm = { car: "", other: false, otherName: "", insured: false, drives: true, drivers: [] };

const ERRORS: Record<string, string> = {
  invalid_car: "Choose a car.",
  other_cars_off: "This event only takes cars from the list.",
  too_many_drivers: "That is more drivers than one car can have.",
  already_driver: "That person already drives a car in this event.",
  is_owner_elsewhere: "That person has entered another car in this event.",
  no_such_roblox_user: "No Roblox user has that username.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  invalid_username: "Enter a Roblox username.",
  no_insurance: "This car cannot be insured.",
  not_open: "Registration is not open.",
  forbidden: "Not allowed.",
};
export const sayEntry = (e: string) => e !== "inappropriate" && toast(ERRORS[e] ?? "Request failed.");

/** The event's car rules and the viewer's own entries, kept in step with the server. */
export function useEntries(raceId: string, on: boolean) {
  const [v, setV] = useState<OwnersView | null>(null);
  const [form, setForm] = useState<CarForm>(EMPTY_FORM);
  const reload = useCallback(
    () =>
      ownersApi.get(raceId).then((x) => {
        setV(x);
        window.dispatchEvent(new Event("entries-changed"));
        return x;
      }, () => null),
    [raceId],
  );
  useEffect(() => {
    if (!on) return;
    reload().then((x) => {
      // The form starts from the last car this person entered, anywhere.
      if (x?.last && x.mine.length === 0) setForm((f) => (f === EMPTY_FORM ? { ...EMPTY_FORM, car: x.last!.other ? "" : x.last!.car, other: x.last!.other, drivers: x.last!.drivers } : f));
    });
  }, [on, reload]);
  return { v, form, setForm, reload, setV };
}

const classOfCar = (v: OwnersView, name: string) => v.classes.find((k) => k.cars.some((c) => c.name.toLowerCase() === name.toLowerCase()))?.name ?? null;
export const priceFor = (v: OwnersView, name: string) => Object.entries(v.settings.prices).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? "";

/** The car as the form will send it, and whether it can be sent. */
export function formToEntry(v: OwnersView, f: CarForm): { entry: Omit<EntryForm, "discord" | "group">; ok: boolean } {
  const name = f.other ? f.otherName.trim() : f.car;
  const price = !f.other && f.car ? priceFor(v, f.car) : "";
  return { entry: { car: name, other: f.other, insured: f.insured && !!price, drives: f.drives, drivers: f.drivers }, ok: !!name && isClean(name) && (f.drives || f.drivers.length > 0) };
}

/** Car list of the event: the championship's classes, then "Other car" where the event allows it. */
export function CarSelect({ v, car, other, onChange, label = "Car" }: { v: OwnersView; car: string; other: boolean; onChange: (car: string, other: boolean) => void; label?: string }) {
  const value = other ? "other" : car ? `c:${car}` : "";
  return (
    <select aria-label={label} style={{ maxWidth: 320 }} value={value} onChange={(e) => (e.target.value === "other" ? onChange("", true) : onChange(e.target.value.slice(2), false))}>
      <option value="">Choose a car</option>
      {v.classes.map((k) => (
        <optgroup key={k.name} label={k.name}>
          {k.cars.map((c) => <option key={c.name} value={`c:${c.name}`}>{c.name}</option>)}
        </optgroup>
      ))}
      {v.settings.otherCars && <option value="other">Other car (not in a class)</option>}
    </select>
  );
}

function CoDriverInput({ max, count, total, onAdd }: { max: number; count: number; total: number; onAdd: (name: string) => Promise<boolean> | boolean }) {
  const [name, setName] = useState("");
  const add = async () => {
    if (!name.trim()) return;
    if (await onAdd(name.trim())) setName("");
  };
  return (
    <div className="bar">
      <input type="text" style={{ width: 220 }} placeholder="Co-driver Roblox username" aria-label="Co-driver Roblox username" maxLength={20} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} disabled={count >= max} />
      <button className="btn sm" disabled={!name.trim() || count >= max} onClick={add}>Add co-driver</button>
      <span className="mute">Up to {total} drivers share a car. You can change drivers any time after registering.</span>
    </div>
  );
}

/** The car part of the registration form, as rows of the form grid. Nothing is sent until the person registers. */
export function EntryFields({ v, f, set }: { v: OwnersView; f: CarForm; set: (f: CarForm) => void }) {
  const price = !f.other && f.car ? priceFor(v, f.car) : "";
  const room = v.settings.maxDrivers - (f.drives ? 1 : 0);
  const myName = useMe().me?.username ?? "";
  const offered = !!v.settings.partner || Object.keys(v.settings.prices).length > 0;
  return (
    <>
      <label>Car</label>
      <div><CarSelect v={v} car={f.car} other={f.other} onChange={(car, other) => set({ ...f, car, other, insured: false })} /></div>
      {f.other && (
        <>
          <label htmlFor="car-name">Car name</label>
          <input id="car-name" type="text" style={{ maxWidth: 320 }} maxLength={40} value={f.otherName} onChange={(e) => set({ ...f, otherName: e.target.value })} />
          <span />
          <span className="mute">Timed as usual, with results outside the championship.</span>
        </>
      )}
      <label>Drivers</label>
      <div style={{ display: "grid", gap: 4 }}>
        {f.drives && <div className="bar"><span>{myName}</span><button className="btn sm red" onClick={() => set({ ...f, drives: false })}>Remove</button></div>}
        {f.drivers.map((d) => (
          <div key={d} className="bar"><span>{d}</span><button className="btn sm red" onClick={() => set({ ...f, drivers: f.drivers.filter((x) => x !== d) })}>Remove</button></div>
        ))}
        {room > f.drivers.length && <CoDriverInput max={room} count={f.drivers.length} total={v.settings.maxDrivers} onAdd={(n) => (n.toLowerCase() === myName.toLowerCase() ? (set({ ...f, drives: true }), true) : f.drivers.some((x) => x.toLowerCase() === n.toLowerCase()) || (set({ ...f, drivers: [...f.drivers, n] }), true))} />}
      </div>
      {offered && (
        <>
          <label>Insurance</label>
          {price ? (
            <label className="plain"><input type="checkbox" checked={f.insured} onChange={(e) => set({ ...f, insured: e.target.checked })} /> Insure the car ({dollars(price)})</label>
          ) : (
            <span className="mute">{f.other ? "Available for cars in a class" : f.car ? "Not offered for this car" : "Choose a car to see the price"}</span>
          )}
        </>
      )}
    </>
  );
}

/** The car rows of the registered table: every control applies at once, until registration closes. */
export function EntryRows({ v, setV, reload, meId, locked, championship }: { v: OwnersView; setV: (v: OwnersView) => void; reload: () => Promise<unknown>; meId: string; locked: boolean; championship: string }) {
  const mine = v.mine.filter((c) => c.ownerId === meId);
  const edit = (id: string, change: (c: OwnerCarView) => OwnerCarView) => setV({ ...v, mine: v.mine.map((c) => (c.id === id ? change(c) : c)) });
  // The box flips at once; a refusal puts the page back as the server has it.
  const run = async (p: ReturnType<typeof ownersApi.patch>) => {
    const r = await p;
    if (!r.ok) {
      sayEntry(r.error);
      await reload();
    } else window.dispatchEvent(new Event("entries-changed"));
    return r.ok;
  };
  const [name, setName] = useState<Record<string, string>>({});
  if (mine.length === 0) return null;
  return (
    <>
      {mine.map((c) => {
        const price = priceFor(v, c.car);
        return (
          <Fragment key={c.id}>
            <tr>
              <td>Car</td>
              <td>
                <CarSelect v={v} car={c.counts ? c.car : ""} other={!c.counts} onChange={(car, other) => { if (other) { setName((n) => ({ ...n, [c.id]: c.counts ? "" : c.car })); edit(c.id, (x) => ({ ...x, counts: false })); } else { edit(c.id, (x) => ({ ...x, car, counts: true, class: classOfCar(v, car) })); run(ownersApi.patch(c.id, { car, other: false })); } }} />
                {!c.counts && (
                  <>
                    {" "}
                    <input type="text" style={{ width: 160 }} aria-label="Car name" maxLength={40} value={name[c.id] ?? c.car} onChange={(e) => setName((n) => ({ ...n, [c.id]: e.target.value }))} />
                    <button className="btn sm" disabled={locked || !(name[c.id] ?? c.car).trim() || !isClean(name[c.id] ?? c.car)} onClick={async () => { if (await run(ownersApi.patch(c.id, { car: (name[c.id] ?? c.car).trim(), other: true }))) reload(); }}>Save name</button>
                  </>
                )}
              </td>
            </tr>
            <tr>
              <td>Championship</td>
              <td>{c.counts ? <span>{championship}{c.class && <> · class <b>{c.class}</b></>}</span> : <span><b>Does not count</b> <span className="mute">· timed as usual, no championship points</span></span>}</td>
            </tr>
            {(price || c.insured) && (
              <tr>
                <td>Insurance</td>
                <td>
                  <label className="plain"><input type="checkbox" checked={c.insured} disabled={locked || !price} onChange={(e) => { edit(c.id, (x) => ({ ...x, insured: e.target.checked })); run(ownersApi.patch(c.id, { insured: e.target.checked })); }} /> Insured{price ? ` (${dollars(price)})` : ""}</label>
                  {v.settings.partner && <span className="mute"> · pay {v.settings.partner}{v.settings.instructions ? `: ${v.settings.instructions}` : ""}</span>}
                </td>
              </tr>
            )}
            <tr>
              <td>Drivers</td>
              <td>
                <table className="t" style={{ maxWidth: 520 }}>
                  <thead><tr><th>Driver</th><th style={{ width: 110 }}>Paid you</th><th style={{ width: 90 }} /></tr></thead>
                  <tbody>
                    {c.drives && (
                      <tr>
                        <td>{c.ownerName}</td>
                        <td />
                        <td className="n"><button className="btn sm red" disabled={locked || c.drivers.length === 0} onClick={() => { edit(c.id, (x) => ({ ...x, drives: false })); run(ownersApi.patch(c.id, { drives: false })); }}>Remove</button></td>
                      </tr>
                    )}
                    {c.drivers.map((d) => (
                      <tr key={d.id}>
                        <td>{d.username}</td>
                        <td><input type="checkbox" aria-label={`${d.username} paid`} checked={d.paid} disabled={locked} onChange={(e) => { edit(c.id, (x) => ({ ...x, drivers: x.drivers.map((y) => (y.id === d.id ? { ...y, paid: e.target.checked } : y)) })); run(ownersApi.paid(c.id, d.id, e.target.checked)); }} /></td>
                        <td className="n"><button className="btn sm red" disabled={locked || (!c.drives && c.drivers.length === 1)} onClick={async () => { edit(c.id, (x) => ({ ...x, drivers: x.drivers.filter((y) => y.id !== d.id) })); await run(ownersApi.removeDriver(c.id, d.id)); }}>Remove</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!locked && (c.drivers.length + (c.drives ? 1 : 0)) < v.settings.maxDrivers && (
                  <div style={{ marginTop: 4 }}>
                    <CoDriverInput max={v.settings.maxDrivers - (c.drives ? 1 : 0)} count={c.drivers.length} total={v.settings.maxDrivers} onAdd={async (n) => { if (n.toLowerCase() === c.ownerName.toLowerCase()) { edit(c.id, (x) => ({ ...x, drives: true })); return run(ownersApi.patch(c.id, { drives: true })); } const ok = await run(ownersApi.addDriver(c.id, n)); if (ok) await reload(); return ok; }} />
                  </div>
                )}
              </td>
            </tr>
          </Fragment>
        );
      })}
    </>
  );
}

/** A person who was added as a co-driver rather than registering: where they stand, and a way out. */
export function CoDriverRows({ v, reload, meId, locked }: { v: OwnersView; reload: () => Promise<unknown>; meId: string; locked: boolean }) {
  const mine = v.mine.filter((c) => c.ownerId !== meId);
  if (mine.length === 0) return null;
  return (
    <>
      {mine.map((c) => (
        <tbody key={c.id}>
          <tr><td style={{ width: 170 }}>Registered as</td><td><b>Co-driver</b> · entered by {c.ownerName}</td></tr>
          <tr><td>Car</td><td>{c.car}{c.class && <span className="mute"> · {c.class}</span>}</td></tr>
          <tr><td>Championship</td><td>{c.counts ? "Counts" : <span><b>Does not count</b> <span className="mute">· timed as usual</span></span>}</td></tr>
          {!locked && (
            <tr><td /><td><button className="btn sm red" onClick={async () => { const r = await ownersApi.removeDriver(c.id, meId); if (!r.ok) sayEntry(r.error); await reload(); }}>Leave this car</button></td></tr>
          )}
        </tbody>
      ))}
    </>
  );
}
