import { useCallback, useEffect, useState } from "react";
import { dollars } from "../../shared/championships";
import type { AdminRace } from "../../shared/types";
import { admin, ownersApi, type OwnerCarView, type OwnersView } from "../api";
import { CarSelect } from "../EntryFields";
import { say } from "./common";

type Data = { settings: OwnersView["settings"]; cars: OwnerCarView[]; numbers: Record<string, number> };

function useOwners(raceId: string) {
  const [data, setData] = useState<Data | null>(null);
  const reload = useCallback(() => {
    admin.owners(raceId).then(setData, () => setData(null));
  }, [raceId]);
  useEffect(reload, [reload]);
  return { data, reload };
}

/** Entries: every car entered in the event with its drivers and what is owed. Staff can add an entry for someone and decide whether it counts. */
export function OwnerEntries({ race }: { race: AdminRace }) {
  const { data, reload } = useOwners(race.id);
  const [name, setName] = useState("");
  const [classes, setClasses] = useState<OwnersView["classes"]>([]);
  const [car, setCar] = useState("");
  const [other, setOther] = useState(false);
  const [otherName, setOtherName] = useState("");
  const asked = !!data?.settings.enabled;
  useEffect(() => {
    if (asked) ownersApi.get(race.id).then((o) => setClasses(o.classes), () => {});
  }, [race.id, asked]);
  if (!data || (!data.settings.enabled && data.cars.length === 0)) return null;
  const add = async () => {
    const r = await admin.addOwnerEntry(race.id, name.trim(), { car: other ? otherName.trim() : car, other, insured: false, drives: true, drivers: [] });
    if (!r.ok) return say(r.error);
    setName("");
    setOtherName("");
    reload();
  };
  const view: OwnersView = { settings: data.settings, classes, mine: [], number: null, last: null };
  return (
    <div className="r-panel">
      <div className="r-header">Car entries</div>
      {data.settings.enabled && (
        <div className="r-row" style={{ padding: 4, alignItems: "center" }}>
          <input className="r-field r-fill" placeholder="Roblox username" aria-label="Add an entry for" value={name} onChange={(e) => setName(e.target.value)} />
          <div className="r-select" style={{ width: 260 }}><CarSelect v={view} car={car} other={other} onChange={(c, o) => { setCar(c); setOther(o); }} /></div>
          {other && <input className="r-field" style={{ width: 160 }} aria-label="Car name" maxLength={40} placeholder="Car name" value={otherName} onChange={(e) => setOtherName(e.target.value)} />}
          <button className="r-btn pri" style={{ width: 140 }} disabled={!name.trim() || (other ? !otherName.trim() : !car)} onClick={add}>Add entry</button>
        </div>
      )}
      {data.cars.length === 0 ? (
        <div className="r-empty">No cars entered.</div>
      ) : (
        <table className="r-table">
          <thead>
            <tr>
              <th className="is-left">Entered by</th>
              <th className="is-left">Car</th>
              <th className="is-left">Class</th>
              <th>Counts</th>
              <th className="is-left">Insurance</th>
              <th className="is-left">Drivers</th>
              <th style={{ width: 90 }} />
            </tr>
          </thead>
          <tbody>
            {data.cars.map((c) => (
              <tr key={c.id}>
                <td className="is-left">{c.ownerName}</td>
                <td className="is-left">{c.car}</td>
                <td className="is-left">{c.class ?? "Not in a class"}</td>
                <td><input type="checkbox" aria-label={`${c.car} counts for the championship`} checked={c.counts} onChange={async (e) => { const r = await ownersApi.patch(c.id, { counts: e.target.checked }); if (!r.ok) say(r.error); reload(); }} /></td>
                <td className="is-left">{c.insured ? (c.price ? dollars(c.price) : "Yes") : "No"}</td>
                <td className="is-left">{[...(c.drives ? [c.ownerName] : []), ...c.drivers.map((d) => `${d.username}${d.paid ? "" : " (not paid)"}`)].join(", ")}</td>
                <td style={{ padding: 2 }}>
                  <div className="r-grid" style={{ ["--cols" as string]: 1 }}>
                    <button className="r-cell r-cell--red" onClick={async () => { const r = await ownersApi.withdraw(c.id); if (!r.ok) say(r.error); reload(); }}>Remove</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
