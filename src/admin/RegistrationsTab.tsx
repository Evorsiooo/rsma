import { useCallback, useEffect, useState } from "react";
import { UNLIMITED_SPOTS, carName, groupTakesTeams, inGroup, lineupLine, sessionStatusText, statusText, CUT_LABEL, REG_KIND_LABEL, REG_KIND_PLURAL, REG_KINDS, type Car, type GroupStatus, type RegKind, type Registration, type RegistrationView } from "../../shared/registration";
import type { AdminRace } from "../../shared/types";
import { api, attendanceApi, registrationApi } from "../api";
import { ATTENDANCE_LABEL, type AttendanceStatus, type AttendanceView } from "../../shared/attendance";
import { CodeDialog, useTokenMode } from "../access";
import { Dialog, toast } from "../ui";

const ERRORS: Record<string, string> = {
  taken: "Already registered, by another team or as an independent.",
  no_such_roblox_user: "No Roblox user with that name.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  invalid: "Invalid value.",
  forbidden: "Not allowed.",
  car_limit: "That team has entered all the cars it is allowed.",
  number_taken: "Another car has that number.",
  not_registered: "Only drivers the team has registered can be in a car.",
  in_other_car: "A driver can only be in one car.",
  too_many: "Too many drivers in one car.",
  not_endurance: "This event is not an endurance event.",
};
const clip = { overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" } as const;
const say = (e: string) => toast(ERRORS[e] ?? "Request failed.");

const dim = { color: "var(--sk-text-dim)" } as const;

type Res = { ok: true } | { ok: false; error: string };

/** Entries of one event: counts, cars, every entry with its status, attendance and who is racing, and staff changes. */
export function EntriesTab({ race }: { race: AdminRace }) {
  const [roots, setRoots] = useState<string[] | null>(null);
  const [sid, setSid] = useState("");
  const [view, setView] = useState<RegistrationView | null>(null);
  useEffect(() => {
    registrationApi.event(race.id).then((e) => setRoots([...new Set(race.sessions.map((s) => e.sessions[s.id]?.root).filter((r): r is string => !!r))]), () => setRoots([]));
  }, [race.id, race.sessions.length]);
  const options = (roots ?? []).map((id) => ({ id, label: race.sessions.filter((s) => s.id === id)[0]?.name ?? id }));
  const current = options.find((o) => o.id === sid)?.id ?? options[0]?.id ?? "";
  const load = useCallback(() => (current ? registrationApi.get(current).then(setView, () => setView(null)) : Promise.resolve()), [current]);
  useEffect(() => {
    setView(null);
    load();
  }, [load]);
  const act = async (p: Promise<Res>) => {
    const r = await p;
    if (!r.ok) say(r.error);
    await load();
    return r.ok;
  };
  if (!roots) return null;
  if (options.length === 0) return <div className="s-panel"><div className="s-header">Entries</div><div className="s-empty">Registration is off. Set it up in Registration setup.</div></div>;
  return (
    <>
      {options.length > 1 && (
        <div className="s-select">
          <select aria-label="Registration" value={current} onChange={(e) => setSid(e.target.value)}>
            {options.map((o) => <option key={o.id} value={o.id}>Registration of {view?.group.length && o.id === current ? view.group.map((g) => g.name).join(", ") : o.label}</option>)}
          </select>
        </div>
      )}
      {view && (
        <div className="s-panel">
          <div className="s-header">Counts</div>
          <table className="s-table">
            <tbody>
              {REG_KINDS.filter((k) => k === "driver" || groupTakesTeams(view.group)).map((k) => (
                <tr key={k}>
                  <td className="is-left" style={{ width: 160 }}>{k === "driver" && view.settings?.endurance ? "Cars" : REG_KIND_PLURAL[k]}</td>
                  <td className="is-left">{countLine(view.counts[k])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {view?.settings?.endurance && groupTakesTeams(view.group) && <CarsSection view={view} sid={current} act={act} />}
      {view && <StaffSection view={view} sid={current} act={act} />}
      {view && <AttendancePanel group={view.group} root={current} />}
    </>
  );
}

/** "10 accepted of 16 spots · 2 waiting · 4 spots still reserved for factory teams". */
const countLine = (c: { spots: number; taken: number; waiting: number; held: number }) =>
  `${c.taken} accepted${c.spots >= UNLIMITED_SPOTS ? "" : ` of ${c.spots} spots`}${c.waiting > 0 ? ` · ${c.waiting} waiting` : ""}${c.held > 0 ? ` · ${c.held} of the spots still reserved for factory teams` : ""}`;

/** Attendance of one session of the group: who confirmed, and staff overrides. Hidden while no session of the group takes attendance. */
function AttendancePanel({ group, root }: { group: RegistrationView["group"]; root: string }) {
  const teamsOn = groupTakesTeams(group);
  const [sid, setSid] = useState(root);
  const [v, setV] = useState<AttendanceView | null>(null);
  const [any, setAny] = useState<boolean | null>(null);
  useEffect(() => setSid(root), [root]);
  const load = useCallback(() => attendanceApi.get(sid).then(setV, () => setV(null)), [sid]);
  useEffect(() => {
    load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, [load]);
  useEffect(() => {
    Promise.all(group.map((m) => attendanceApi.get(m.id).then((a) => a.enabled, () => false))).then((l) => setAny(l.some(Boolean)));
  }, [group.map((m) => m.id).join()]);
  const set = async (uid: string, status: AttendanceStatus | null) => {
    const r = await attendanceApi.staffSet(sid, uid, status);
    if (!r.ok) say(r.error);
    load();
  };
  if (!any) return null;
  return (
    <div className="s-panel">
      <div className="s-header">Attendance</div>
      {group.length > 1 && (
        <div className="s-select" style={{ margin: 4 }}>
          <select aria-label="Attendance session" value={sid} onChange={(e) => setSid(e.target.value)}>
            {group.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
      )}
      {v && !v.enabled && <div className="s-empty">This session does not take attendance.</div>}
      {v?.enabled && v.rows.length === 0 && <div className="s-empty">No driver is accepted for this session.</div>}
      {v?.enabled && v.rows.length > 0 && (
        <table className="s-table">
          <thead>
            <tr>
              <th className="is-left">Driver</th>
              {teamsOn && <th className="is-left" style={{ width: 140 }}>Team</th>}
              <th style={{ width: 150 }}>Answer</th>
              <th className="is-left" style={{ width: 110 }}>Set by</th>
              <th style={{ width: 240 }} />
            </tr>
          </thead>
          <tbody>
            {v.rows.map((r) => (
              <tr key={r.userId}>
                <td className="is-left" style={clip}>{r.username}</td>
                <td className="is-left" style={clip}>{r.teamName ?? "Independent"}</td>
                <td style={{ color: r.status === "present" ? "var(--sk-green)" : r.status === "absent" ? "var(--sk-red)" : undefined }}>{ATTENDANCE_LABEL[r.status ?? "none"]}</td>
                <td className="is-left" style={{ ...dim, ...clip }}>{r.by ?? ""}</td>
                <td style={{ padding: 2 }}>
                  <div className="s-grid" style={{ ["--cols" as string]: 3 }}>
                    <button className="s-cell" disabled={r.status === "present"} onClick={() => set(r.userId, "present")}>Present</button>
                    <button className="s-cell" disabled={r.status === "absent"} onClick={() => set(r.userId, "absent")}>Absent</button>
                    <button className="s-cell" disabled={r.status === null} onClick={() => set(r.userId, null)}>Clear</button>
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

type EntryFilter = "all" | "waiting" | "denied" | "group";

export function StaffSection({ view, sid, act }: { view: RegistrationView; sid: string; act: (p: Promise<Res>) => Promise<boolean> }) {
  const teamsOn = groupTakesTeams(view.group);
  const [edit, setEdit] = useState<Registration | null>(null);
  const [adding, setAdding] = useState(false);
  const tokens = useTokenMode();
  const [codeFor, setCodeFor] = useState<Registration | null>(null);
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  const [show, setShow] = useState<EntryFilter>("all");
  const [q, setQ] = useState("");
  // The session whose attendance and racing status the table shows.
  const [pick, setPick] = useState("");
  const sess = view.group.find((m) => m.id === pick)?.id ?? view.group[view.group.length - 1]?.id ?? sid;
  const [att, setAtt] = useState<Map<string, AttendanceStatus | null>>(new Map());
  const [attOn, setAttOn] = useState(false);
  const [sv, setSv] = useState<RegistrationView | null>(null);
  useEffect(() => {
    api.teams(sid).then(setTeams, () => {});
  }, [sid]);
  useEffect(() => {
    let live = true;
    const load = () => {
      attendanceApi.get(sess).then((a) => live && (setAttOn(a.enabled), setAtt(new Map(a.rows.map((r) => [r.userId, r.status])))), () => live && setAttOn(false));
      registrationApi.get(sess).then((v) => live && setSv(v), () => live && setSv(null));
    };
    load();
    const t = setInterval(load, 5000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [sess, view]);
  const order = { in: 0, out: 1, waitlist: 2, denied: 3 } as const;
  const endurance = !!view.settings?.endurance;
  const cars = new Map(view.cars.map((c) => [c.id, c]));
  const carOf = (r: Registration) => {
    if (r.kind !== "driver") return "";
    if (!r.teamId) return endurance ? "Own car" : "";
    const c = r.carId ? cars.get(r.carId) : null;
    return c ? `${carName(c)} · ${r.rank! <= c.seats ? `Driver ${r.rank}` : `Reserve ${r.rank! - c.seats}`}` : "No car";
  };
  const racing = new Map((sv?.registrations ?? []).filter((r) => r.kind === "driver").map((r) => [r.userId, r]));
  const all = [...view.registrations].sort((a, b) => REG_KINDS.indexOf(a.kind) - REG_KINDS.indexOf(b.kind) || order[a.cut] - order[b.cut] || a.at - b.at);
  const needle = q.trim().toLowerCase();
  const rows = all.filter(
    (r) =>
      (show === "all" || (show === "waiting" && r.cut === "waitlist") || (show === "denied" && r.cut === "denied") || (show === "group" && r.kind === "driver" && !inGroup(r.group))) &&
      (!needle || r.username.toLowerCase().includes(needle) || (r.teamName ?? "").toLowerCase().includes(needle)),
  );
  const sessionName = view.group.find((m) => m.id === sess)?.name ?? "";
  const tone = (c: Registration["cut"]) => (c === "in" || c === "out" ? "var(--sk-green)" : c === "waitlist" ? "var(--sk-yellow)" : "var(--sk-red)");
  return (
    <>
      <div className="s-row" style={{ padding: "4px 0" }}>
        <div className="s-select">
          <select aria-label="Show" value={show} onChange={(e) => setShow(e.target.value as EntryFilter)}>
            <option value="all">All entries</option>
            <option value="waiting">Waiting list</option>
            <option value="denied">Denied</option>
            <option value="group">Not in the Roblox group</option>
          </select>
        </div>
        {view.group.length > 1 && (
          <div className="s-select">
            <select aria-label="Session shown in Attendance and Racing" value={sess} onChange={(e) => setPick(e.target.value)}>
              {view.group.map((m) => <option key={m.id} value={m.id}>Session: {m.name}</option>)}
            </select>
          </div>
        )}
        <input className="s-field s-fill" placeholder={teamsOn ? "Search name or team" : "Search name"} aria-label="Search" value={q} onChange={(e) => setQ(e.target.value)} />
        <button className="s-btn" style={{ width: 160 }} onClick={() => setAdding(true)}>Register someone</button>
      </div>
      <div className="s-panel">
        <div className="s-header">Entries</div>
        {rows.length === 0 ? (
          <div className="s-empty">{all.length === 0 ? "Nobody is registered." : "No entry matches."}</div>
        ) : (
          <table className="s-table">
            <thead>
              <tr>
                <th className="is-left">Name</th>
                <th className="is-left" style={{ width: 90 }}>Type</th>
                {teamsOn && <th className="is-left" style={{ width: 130 }}>Team</th>}
                {endurance && <th className="is-left" style={{ width: 140 }}>Car</th>}
                <th style={{ width: 96 }}>Roblox group</th>
                <th style={{ width: 100 }}>Entry status</th>
                {attOn && <th style={{ width: 90 }}>Attendance</th>}
                {!endurance && <th style={{ width: 84 }}>{sessionName || "Session"}</th>}
                <th style={{ width: tokens ? 280 : 210 }} />
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const a = att.get(r.userId);
                const rs = racing.get(r.userId) ?? null;
                return (
                  <tr key={`${r.userId}:${r.kind}`}>
                    <td className="is-left" style={clip}>{r.username}{r.discord && <span style={dim}> · {r.discord}</span>}</td>
                    <td className="is-left" style={clip}>{REG_KIND_LABEL[r.kind]}</td>
                    {teamsOn && <td className="is-left" style={clip}>{r.teamName ?? "Independent"}</td>}
                    {endurance && <td className="is-left" style={{ ...dim, ...clip }}>{carOf(r)}</td>}
                    <td>{r.kind === "driver" ? (inGroup(r.group) ? "In group" : "Not in group") : ""}</td>
                    <td style={{ color: tone(r.cut), fontWeight: "bold" }}>{statusText(r)}{r.low && r.cut === "waitlist" && <span style={{ ...dim, fontWeight: "normal" }}> · other car, class cars first</span>}</td>
                    {attOn && <td style={{ color: a === "present" ? "var(--sk-green)" : a === "absent" ? "var(--sk-red)" : undefined }}>{r.kind === "driver" && r.cut === "in" ? ATTENDANCE_LABEL[a ?? "none"] : ""}</td>}
                    {!endurance && <td>{r.kind === "driver" && !r.staffRow ? sessionStatusText(rs) : ""}</td>}
                    <td style={{ padding: 2 }}>
                      <div className="s-grid" style={{ ["--cols" as string]: tokens ? 4 : 3 }}>
                        <button className="s-cell" disabled={r.staffRow} onClick={() => act(registrationApi.staffEdit(sid, r.userId, { denied: !r.denied }))}>{r.denied ? "Restore" : "Deny"}</button>
                        <button className="s-cell" disabled={r.staffRow} onClick={() => setEdit(r)}>Edit</button>
                        {tokens && <button className="s-cell" disabled={!!r.teamId} onClick={() => setCodeFor(r)}>Code</button>}
                        <button className="s-cell s-cell--red" onClick={() => act(registrationApi.staffRemove(sid, r.userId, r.staffRow ? "employee" : undefined))}>Remove</button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
      {codeFor && <CodeDialog name={codeFor.username} issue={() => registrationApi.staffCode(sid, codeFor.userId)} onClose={() => setCodeFor(null)} />}
      {adding && <PersonDialog title="Register someone" teamsOn={teamsOn} teams={teams} onClose={() => setAdding(false)} onSave={async (v) => act(registrationApi.staffAdd(sid, { username: v.username!, kind: v.kind, teamId: v.teamId, discord: v.discord || undefined, group: v.group }))} />}
      {edit && (
        <PersonDialog
          title={`Edit ${edit.username}`}
          teamsOn={teamsOn}
          teams={teams}
          initial={edit}
          onClose={() => setEdit(null)}
          onSave={async (v) => act(registrationApi.staffEdit(sid, edit.userId, { kind: v.kind, teamId: v.teamId, group: v.group, discord: v.discord || undefined }))}
        />
      )}
    </>
  );
}

interface PersonValues {
  username?: string;
  kind: RegKind;
  teamId: string | null;
  group: GroupStatus;
  discord: string;
}

function PersonDialog({ title, teamsOn, teams, initial, onSave, onClose }: { title: string; teamsOn: boolean; teams: { id: string; name: string }[]; initial?: Registration; onSave: (v: PersonValues) => Promise<boolean>; onClose: () => void }) {
  const [v, setV] = useState<PersonValues>({ username: "", kind: initial?.kind ?? "driver", teamId: initial ? initial.teamId : null, group: initial?.group ?? "unverified", discord: initial?.discord ?? "" });
  const ok = initial ? true : !!v.username?.trim();
  return (
    <Dialog
      title={title}
      size="l"
      onClose={onClose}
      foot={
        <>
          <button className="s-btn" onClick={onClose}>Cancel</button>
          <button className="s-btn" disabled={!ok} onClick={async () => { if (await onSave({ ...v, username: v.username?.trim() })) onClose(); }}>Save</button>
        </>
      }
    >
      {!initial && <input className="s-field" placeholder="Roblox username" aria-label="Roblox username" value={v.username} onChange={(e) => setV({ ...v, username: e.target.value })} />}
      <div className="s-select">
        <select aria-label="Type" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value as RegKind })}>
          {REG_KINDS.filter((k) => teamsOn || k === "driver").map((k) => <option key={k} value={k}>{REG_KIND_LABEL[k]}</option>)}
        </select>
      </div>
      {teamsOn && <div className="s-select">
        <select aria-label="Team" value={v.teamId ?? ""} onChange={(e) => setV({ ...v, teamId: e.target.value || null })}>
          <option value="">Independent</option>
          {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      </div>}
      <label className="s-check">
        <input type="checkbox" checked={inGroup(v.group)} onChange={(e) => setV({ ...v, group: e.target.checked ? "pending" : "unverified" })} />
        <span>Joined the RSMA Roblox group or request pending</span>
      </label>
      <input className="s-field" placeholder="Discord username" aria-label="Discord username" value={v.discord} onChange={(e) => setV({ ...v, discord: e.target.value })} />
    </Dialog>
  );
}

type Res2 = { ok: true } | { ok: false; error: string };

/** Endurance events: the cars teams have entered, with their ranked drivers. Staff add, change and remove them. */
function CarsSection({ view, sid, act }: { view: RegistrationView; sid: string; act: (p: Promise<Res2>) => Promise<boolean> }) {
  const [edit, setEdit] = useState<Car | "new" | null>(null);
  const s = view.settings!;
  const indep = view.registrations.filter((r) => r.kind === "driver" && !r.teamId).sort((a, b) => a.at - b.at);
  const rows = [...view.cars].sort((a, b) => a.teamName.localeCompare(b.teamName) || a.at - b.at);
  return (
    <div className="s-panel">
      <div className="s-header">Cars</div>
      {rows.length + indep.length === 0 ? (
        <div className="s-empty">No car entered yet. Up to {s.carsPerTeam} per team, {s.seatsPerCar} drivers racing in each.</div>
      ) : (
        <table className="s-table">
          <thead>
            <tr>
              <th className="is-left" style={{ width: 140 }}>Team</th>
              <th className="is-left" style={{ width: 170 }}>Car</th>
              <th className="is-left">Drivers, in rank order</th>
              <th style={{ width: 150 }}>Status</th>
              <th style={{ width: 160 }} />
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="is-left" style={clip}>{c.teamName}</td>
                <td className="is-left" style={clip}>{carName(c)}</td>
                <td className="is-left" style={clip}>{c.drivers.length ? `${c.drivers.map((d) => (d.race ? d.username : `${d.username} (reserve)`)).join(", ")}` : <span style={dim}>No drivers</span>}</td>
                <td>{c.drivers.length === 0 ? CUT_LABEL.waitlist : c.cut === "waitlist" && c.waitPos ? `Waiting #${c.waitPos}` : c.cut === "in" ? "Accepted" : "Waiting"}</td>
                <td style={{ padding: 2 }}>
                  <div className="s-grid" style={{ ["--cols" as string]: 2 }}>
                    <button className="s-cell" onClick={() => setEdit(c)}>Edit</button>
                    <button className="s-cell s-cell--red" onClick={() => act(registrationApi.carRemove(sid, c.id))}>Remove</button>
                  </div>
                </td>
              </tr>
            ))}
            {indep.map((r) => (
              <tr key={r.userId}>
                <td className="is-left" style={clip}>Independent</td>
                <td className="is-left" style={clip}>Own car</td>
                <td className="is-left" style={clip}>{r.username}</td>
                <td>{statusText(r)}</td>
                <td style={{ padding: 2 }}>
                  <div className="s-grid" style={{ ["--cols" as string]: 1 }}>
                    <button className="s-cell s-cell--red" onClick={() => act(registrationApi.staffRemove(sid, r.userId))}>Remove</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ padding: 4 }}>
        <button className="s-btn" style={{ width: 160 }} onClick={() => setEdit("new")}>Add a car</button>
      </div>
      {edit && <CarDialog sid={sid} view={view} car={edit === "new" ? null : edit} onClose={() => setEdit(null)} onSave={(b, teamId) => act(edit === "new" ? registrationApi.carAdd(sid, { ...b, teamId: teamId! }) : registrationApi.carEdit(sid, edit.id, b))} />}
    </div>
  );
}

function CarDialog({ sid, view, car, onSave, onClose }: { sid: string; view: RegistrationView; car: Car | null; onSave: (b: { label: string; number: string; plate: string; seats: number; drivers: string[] }, teamId: string | null) => Promise<boolean>; onClose: () => void }) {
  const s = view.settings!;
  const [teams, setTeams] = useState<{ id: string; name: string }[]>([]);
  useEffect(() => {
    api.teams(sid).then(setTeams, () => {});
  }, [sid]);
  const [teamId, setTeamId] = useState<string>(car?.teamId ?? "");
  const [v, setV] = useState({ label: car?.label ?? "", number: car?.number ?? "", plate: car?.plate ?? "", seats: String(car?.seats ?? s.seatsPerCar) });
  const [drivers, setDrivers] = useState<string[]>(car?.drivers.map((d) => d.userId) ?? []);
  const [add, setAdd] = useState("");
  const team = car?.teamId ?? teamId;
  // The team's registered drivers who are not in another car.
  const name = new Map(view.registrations.map((r) => [r.userId, r.username]));
  const free = view.registrations.filter((r) => r.kind === "driver" && r.teamId === team && !r.denied && !drivers.includes(r.userId) && (!r.carId || r.carId === car?.id));
  const seats = /^\d+$/.test(v.seats) ? Number(v.seats) : NaN;
  const move = (i: number, by: number) => setDrivers((l) => {
    const next = [...l];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    return next;
  });
  const ok = !!team && seats >= 1 && seats <= Math.max(s.seatsPerCar, car?.seats ?? 0);
  return (
    <Dialog
      title={car ? `Edit ${carName(car)}` : "Add a car"}
      size="l"
      onClose={onClose}
      foot={
        <>
          <button className="s-btn" onClick={onClose}>Cancel</button>
          <button className="s-btn pri" disabled={!ok} onClick={async () => { if (await onSave({ label: v.label, number: v.number, plate: v.plate, seats, drivers }, car ? null : teamId)) onClose(); }}>Save</button>
        </>
      }
    >
      {!car && (
        <div className="s-select">
          <select aria-label="Team" value={teamId} onChange={(e) => { setTeamId(e.target.value); setDrivers([]); setAdd(""); }}>
            <option value="">Choose a team</option>
            {teams.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </div>
      )}
      <input className="s-field" placeholder="Car name" aria-label="Car name" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />
      <div className="s-row">
        <input className="s-field s-fill" placeholder="Number" aria-label="Car number" value={v.number} onChange={(e) => setV({ ...v, number: e.target.value })} />
        <input className="s-field s-fill" placeholder="Plate" aria-label="Plate" value={v.plate} onChange={(e) => setV({ ...v, plate: e.target.value })} />
      </div>
      <label className="s-row" style={{ alignItems: "center" }}>
        <span style={{ width: 240, flex: "none" }}>Drivers racing (at most {s.seatsPerCar})</span>
        <input className="s-field s-fill" inputMode="numeric" aria-label="Drivers racing" value={v.seats} onChange={(e) => setV({ ...v, seats: e.target.value })} />
      </label>
      <div style={dim}>Drivers, in rank order</div>
      {drivers.length === 0 ? (
        <div className="s-empty">No drivers yet.</div>
      ) : (
        <table className="s-table">
          <tbody>
            {drivers.map((u, i) => (
              <tr key={u}>
                <td style={{ width: 90 }} className="is-left">{i < (seats || 0) ? "Driver" : "Reserve"}</td>
                <td className="is-left" style={clip}>{name.get(u) ?? u}</td>
                <td style={{ width: 210, padding: 2 }}>
                  <div className="s-grid" style={{ ["--cols" as string]: 3 }}>
                    <button className="s-cell" disabled={i === 0} onClick={() => move(i, -1)}>Up</button>
                    <button className="s-cell" disabled={i === drivers.length - 1} onClick={() => move(i, 1)}>Down</button>
                    <button className="s-cell s-cell--red" onClick={() => setDrivers((l) => l.filter((x) => x !== u))}>Remove</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <div style={{ color: "var(--sk-text-dim)" }}>{lineupLine(drivers.length, seats || 0)}</div>
      <div className="s-row">
        <div className="s-select s-fill">
          <select aria-label="Add a driver" value={add} onChange={(e) => setAdd(e.target.value)} disabled={!team}>
            <option value="">{team ? (free.length ? "Choose a driver" : "No driver left to add") : "Choose a team first"}</option>
            {free.map((r) => <option key={r.userId} value={r.userId}>{r.username}</option>)}
          </select>
        </div>
        <button className="s-btn" style={{ width: 160 }} disabled={!add} onClick={() => { setDrivers((l) => [...l, add]); setAdd(""); }}>Add driver</button>
      </div>
    </Dialog>
  );
}
