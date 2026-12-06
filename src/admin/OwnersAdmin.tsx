import { useCallback, useEffect, useState } from "react";
import { dollars } from "../../shared/championships";
import type { AdminRace } from "../../shared/types";
import { admin, ownersApi, type OwnerCarView, type OwnersView } from "../api";
import { toast } from "../ui";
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

/** Registration setup: the Owners' Cup of this event (owners enter a car from the classes of its championship) and driver numbers. */
/** Entries: every car entered by an owner with its drivers and what is owed. */
export function OwnerEntries({ race }: { race: AdminRace }) {
  const { data, reload } = useOwners(race.id);
  if (!data || (!data.settings.enabled && data.cars.length === 0 && Object.keys(data.numbers).length === 0)) return null;
  const nums = Object.entries(data.numbers);
  return (
    <>
      {(data.settings.enabled || data.cars.length > 0) && (
        <div className="r-panel">
          <div className="r-header">Owner entries</div>
          {data.cars.length === 0 ? (
            <div className="r-empty">No cars entered.</div>
          ) : (
            <table className="r-table">
              <thead>
                <tr>
                  <th className="is-left">Owner</th>
                  <th className="is-left">Car</th>
                  <th className="is-left">Class</th>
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
                    <td className="is-left">{c.class ?? ""}</td>
                    <td className="is-left">{c.insured ? (c.price ? dollars(c.price) : "Yes") : "No"}</td>
                    <td className="is-left">{c.drivers.map((d) => `${d.username}${d.paid ? "" : " (not paid)"}`).join(", ")}</td>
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
      )}
      {nums.length > 0 && (
        <div className="r-panel">
          <div className="r-header">Driver numbers</div>
          <table className="r-table">
            <thead>
              <tr>
                <th className="is-left" style={{ width: 80 }}>Number</th>
                <th className="is-left">Driver</th>
              </tr>
            </thead>
            <tbody>
              {nums.sort((a, b) => a[1] - b[1]).map(([id, n]) => (
                <tr key={id}>
                  <td className="is-left">{n}</td>
                  <td className="is-left">{data.cars.flatMap((c) => [{ id: c.ownerId, username: c.ownerName }, ...c.drivers]).find((d) => d.id === id)?.username ?? id}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
