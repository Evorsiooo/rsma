import { useCallback, useEffect, useState } from "react";
import { ownersApi, type OwnersView } from "./api";
import { useMe } from "./me";
import { Bd, Box } from "./site/parts";
import { toast } from "./ui";

const ERRORS: Record<string, string> = {
  invalid_car: "Pick a car from the list.",
  already_entered: "You have already entered a car.",
  already_driver: "That person already drives a car in this event.",
  is_owner: "The owner is already in the car.",
  is_owner_elsewhere: "That person owns another car in this event.",
  no_such_roblox_user: "No Roblox user has that username.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  invalid_username: "Enter a Roblox username.",
  race_ended: "This event has ended.",
  forbidden: "Not allowed.",
};
const say = (e: string) => toast(ERRORS[e] ?? "Request failed.");

/** Copies the driver's number for the chat. */
export function copyNumber(n: number | string) {
  navigator.clipboard?.writeText(String(n)).then(() => toast(`Copied ${n}.`, "green"), () => toast("Could not copy. The number is " + n + "."));
}

/** Owners' Cup of one event: the owner enters a car and its co-drivers; everyone with a number sees it here. Nothing when the event has neither. */
export function OwnersBox({ raceId }: { raceId: string }) {
  const { me } = useMe();
  const [v, setV] = useState<OwnersView | null>(null);
  const reload = useCallback(() => {
    if (me) ownersApi.get(raceId).then(setV, () => setV(null));
  }, [raceId, me]);
  useEffect(reload, [reload]);
  const run = async (p: Promise<{ ok: boolean; error?: string }>) => {
    const r = await p;
    if (!r.ok) say((r as { error: string }).error);
    reload();
    return r.ok;
  };
  const [car, setCar] = useState("");
  const [insured, setInsured] = useState(false);
  const [name, setName] = useState("");
  if (!me || !v || (!v.settings.enabled && !v.settings.numbers)) return null;
  const s = v.settings;
  const own = v.mine.find((c) => c.ownerId === me.id);
  const drives = v.mine.find((c) => c.ownerId !== me.id);
  const priceOf = (n: string) => v.classes.flatMap((k) => k.cars).find((c) => c.name === n)?.insurance ?? "";
  return (
    <>
      {s.enabled && (
        <Box title="Owner entries">
          {!own && !drives && (
            <Bd bar>
                <select aria-label="Car" value={car} onChange={(e) => setCar(e.target.value)}>
                  <option value="">Choose your car</option>
                  {v.classes.map((k) => (
                    <optgroup key={k.name} label={k.name}>
                      {k.cars.map((c) => <option key={c.name} value={c.name}>{c.name}</option>)}
                    </optgroup>
                  ))}
                </select>
              <label className="plain">
                <input type="checkbox" checked={insured} onChange={(e) => setInsured(e.target.checked)} /> Insure the car{car && priceOf(car) ? ` (${priceOf(car)})` : ""}
              </label>
              <button className="btn pri" disabled={!car} onClick={async () => { if (await run(ownersApi.enter(raceId, car, insured))) setCar(""); }}>Enter car</button>
            </Bd>
          )}
          {drives && (
            <Bd>
              <div>
                You drive the {drives.car} of <b>{drives.ownerName}</b>{drives.class ? ` (${drives.class})` : ""}. Pay {drives.ownerName} your share of the costs.
              </div>
            </Bd>
          )}
          {own && (
            <>
              <Bd flush>
                <table className="t">
                  <thead>
                    <tr>
                      <th>Car</th>
                      <th>Class</th>
                      <th>Insurance</th>
                      <th className="n" />
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td><b>{own.car}</b></td>
                      <td>{own.class ?? <span className="mute">–</span>}</td>
                      <td>
                        <label className="plain">
                          <input type="checkbox" checked={own.insured} onChange={(e) => run(ownersApi.patch(own.id, { insured: e.target.checked }))} /> Insured{own.price ? ` (${own.price})` : ""}
                        </label>
                        {own.insured && (
                          <label className="plain" style={{ marginLeft: 12 }}>
                            <input type="checkbox" checked={own.insurancePaid} onChange={(e) => run(ownersApi.patch(own.id, { insurancePaid: e.target.checked }))} /> Paid to the insurer
                          </label>
                        )}
                      </td>
                      <td className="n"><button className="btn sm red" onClick={() => run(ownersApi.withdraw(own.id))}>Withdraw car</button></td>
                    </tr>
                  </tbody>
                </table>
              </Bd>
              <Bd flush>
                <table className="t">
                  <thead>
                    <tr>
                      <th>Driver</th>
                      <th>Paid you</th>
                      <th className="n" />
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>{own.ownerName}</td>
                      <td className="mute">Owner</td>
                      <td />
                    </tr>
                    {own.drivers.map((d) => (
                      <tr key={d.id}>
                        <td>{d.username}</td>
                        <td>
                          <label className="plain">
                            <input type="checkbox" aria-label={`${d.username} has paid`} checked={d.paid} onChange={(e) => run(ownersApi.paid(own.id, d.id, e.target.checked))} />
                          </label>
                        </td>
                        <td className="n"><button className="btn sm red" onClick={() => run(ownersApi.removeDriver(own.id, d.id))}>Remove</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Bd>
              <Bd top bar>
                <input type="text" style={{ flex: 1, minWidth: 180 }} placeholder="Roblox username" aria-label="Co-driver username" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && name.trim() && run(ownersApi.addDriver(own.id, name.trim())).then((ok) => ok && setName(""))} />
                <button className="btn pri" disabled={!name.trim()} onClick={async () => { if (await run(ownersApi.addDriver(own.id, name.trim()))) setName(""); }}>Add driver</button>
              </Bd>
            </>
          )}
        </Box>
      )}
      {s.enabled && (own?.insured || drives?.insured) && (s.partner || s.instructions) && (
        <Box title="Insurance payment">
          <Bd>
            {s.partner && <div><b>Insurer:</b> {s.partner}</div>}
            {s.instructions && <div style={{ whiteSpace: "pre-wrap" }}>{s.instructions}</div>}
            <div className="note">Drivers pay the owner. The owner pays the insurer. Nothing is paid on this site.</div>
          </Bd>
        </Box>
      )}
      {s.numbers && me.via === "roblox" && (
        <Box title="Driver number">
          <Bd bar>
            {v.number == null ? (
              <button className="btn pri" onClick={async () => { await run(ownersApi.number(raceId)); }}>Get my number</button>
            ) : (
              <>
                <b style={{ fontSize: 18 }}>{v.number}</b>
                <button className="btn" onClick={() => copyNumber(v.number!)}>Copy number</button>
                <span className="mute">Paste it in the chat when stewards ask.</span>
              </>
            )}
          </Bd>
        </Box>
      )}
    </>
  );
}
