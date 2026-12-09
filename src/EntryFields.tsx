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
  /** Registered entries only: which co-drivers have paid the owner (by lower-case username). */
  paid?: Record<string, boolean>;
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
          <div key={d} className="bar">
            <span>{d}</span>
            {f.paid && <label className="plain"><input type="checkbox" checked={!!f.paid[d.toLowerCase()]} onChange={(e) => set({ ...f, paid: { ...f.paid, [d.toLowerCase()]: e.target.checked } })} /> Paid</label>}
            <button className="btn sm red" onClick={() => set({ ...f, drivers: f.drivers.filter((x) => x !== d) })}>Remove</button>
          </div>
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

/** The registration form filled in from an entry that is already registered. */
export function formOfCar(c: OwnerCarView): CarForm {
  return {
    car: c.counts ? c.car : "",
    other: !c.counts,
    otherName: c.counts ? "" : c.car,
    insured: c.insured,
    drives: c.drives,
    drivers: c.drivers.map((d) => d.username),
    paid: Object.fromEntries(c.drivers.map((d) => [d.username.toLowerCase(), d.paid])),
  };
}

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** Whether the form differs from the entry as registered. */
export function formChanged(v: OwnersView, c: OwnerCarView, f: CarForm): boolean {
  const e = formToEntry(v, f).entry;
  return (
    e.car !== c.car || e.other === c.counts || e.insured !== c.insured || e.drives !== c.drives ||
    f.drivers.length !== c.drivers.length || f.drivers.some((d) => !c.drivers.some((x) => same(x.username, d))) ||
    c.drivers.some((d) => !!f.paid?.[d.username.toLowerCase()] !== d.paid)
  );
}

/** Saves the form over a registered entry: drivers leave and join, then the car, insurance and whether the entrant drives. Stops at the first refusal. */
export async function saveEntry(v: OwnersView, c: OwnerCarView, f: CarForm): Promise<boolean> {
  const e = formToEntry(v, f).entry;
  const fail = (error: string) => (sayEntry(error), false);
  for (const d of c.drivers.filter((x) => !f.drivers.some((n) => same(n, x.username)))) {
    const r = await ownersApi.removeDriver(c.id, d.id);
    if (!r.ok) return fail(r.error);
  }
  for (const n of f.drivers.filter((n) => !c.drivers.some((x) => same(x.username, n)))) {
    const r = await ownersApi.addDriver(c.id, n);
    if (!r.ok) return fail(r.error);
  }
  const p: { car?: string; other?: boolean; insured?: boolean; drives?: boolean } = {};
  if (e.car !== c.car || e.other === c.counts) { p.car = e.car; p.other = e.other; }
  if (e.insured !== c.insured) p.insured = e.insured;
  if (e.drives !== c.drives) p.drives = e.drives;
  if (Object.keys(p).length > 0) {
    const r = await ownersApi.patch(c.id, p);
    if (!r.ok) return fail(r.error);
  }
  for (const d of c.drivers) {
    const now = f.drivers.some((n) => same(n, d.username)) ? !!f.paid?.[d.username.toLowerCase()] : d.paid;
    if (now !== d.paid) {
      const r = await ownersApi.paid(c.id, d.id, now);
      if (!r.ok) return fail(r.error);
    }
  }
  window.dispatchEvent(new Event("entries-changed"));
  return true;
}

/** A person who was added as a co-driver rather than registering: the car they are in, and a way out. */
export function CoDriverRows({ v, reload, meId, locked }: { v: OwnersView; reload: () => Promise<unknown>; meId: string; locked: boolean }) {
  const mine = v.mine.filter((c) => c.ownerId !== meId);
  if (mine.length === 0) return null;
  return (
    <>
      {mine.map((c) => (
        <Fragment key={c.id}>
          <label>Registered as</label>
          <span><b>Co-driver</b> · entered by {c.ownerName}</span>
          {c.standing && (
            <>
              <label>Entry status</label>
              <span>{c.standing}</span>
            </>
          )}
          <label>Car</label>
          <span>{c.car}{c.class && <span className="mute"> · {c.class}</span>}</span>
          <label>Championship</label>
          <span>{c.counts ? "Counts" : "Timed as usual, outside the championship"}</span>
          {!locked && (
            <>
              <span />
              <button className="btn red" style={{ justifySelf: "start" }} onClick={async () => { const r = await ownersApi.removeDriver(c.id, meId); if (!r.ok) sayEntry(r.error); await reload(); }}>Leave this car</button>
            </>
          )}
        </Fragment>
      ))}
    </>
  );
}
