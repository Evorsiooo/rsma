import type { SaveHook } from "./OwnersAdmin";
import { useState } from "react";
import { ATTENDANCE_DEFAULT_CLOSES, ATTENDANCE_DEFAULT_OPENS, ATTENDANCE_MAX_MINUTES } from "../../shared/attendance";
import type { EventView, RegSettings } from "../../shared/registration";
import type { AdminRace, SessionSummary } from "../../shared/types";
import { admin } from "../api";
import { Dialog, toast } from "../ui";
import { fromLocalInput, inDays, say, toLocalInput } from "./common";

interface MemberDraft {
  uses: boolean;
  independents: boolean;
  teams: boolean;
  limit: string;
  until: string;
  attend: boolean;
  opens: string;
  closes: string;
  staging: boolean;
}

interface Draft {
  opens: string;
  deadline: string;
  drivers: string;
  employees: string;
  spectators: string;
  reserved: string;
  teamCap: string;
  endurance: boolean;
  carsPerTeam: string;
  seatsPerCar: string;
  lock: string;
  m: Record<string, MemberDraft>;
}

const byStart = (a: SessionSummary, b: SessionSummary) => a.startsAt - b.startsAt;

/** Starting values: an existing registration group as it is stored, or a new one that uses every session except practice. */
function draftOf(race: AdminRace, ev: EventView | null, root: string | null): Draft {
  const rs = root ? ev?.sessions[root]?.view.settings : null;
  const m: Record<string, MemberDraft> = {};
  for (const s of race.sessions) {
    const v = ev?.sessions[s.id];
    const st = v?.view.settings;
    const uses = root ? v?.root === root : s.type !== "practice";
    m[s.id] = {
      uses,
      independents: root && uses ? !!st?.independents : true,
      teams: root && uses ? st?.teams !== false : true,
      limit: root && st?.teamLimit != null ? String(st.teamLimit) : "",
      until: root && st?.pickCutoff != null && !rs?.endurance ? toLocalInput(st.pickCutoff) : "",
      attend: root ? !!st?.attendance && uses : false,
      opens: String(root && st?.attendance ? st.attendanceOpens : ATTENDANCE_DEFAULT_OPENS),
      closes: String(root && st?.attendance ? -st.attendanceCloses : ATTENDANCE_DEFAULT_CLOSES),
      staging: s.staging,
    };
  }
  const first = race.sessions.filter((s) => m[s.id].uses).sort(byStart)[0];
  return {
    opens: rs ? toLocalInput(rs.opensAt) : inDays(0),
    deadline: rs ? toLocalInput(rs.deadline) : toLocalInput(first?.startsAt ?? Date.now() + 86400_000),
    drivers: String(rs?.drivers ?? 20),
    employees: String(rs?.employees ?? 10),
    spectators: String(rs?.spectators ?? 10),
    reserved: String(rs?.factoryReserved ?? 1),
    teamCap: rs?.teamCap == null || rs.endurance ? "" : String(rs.teamCap),
    endurance: !!rs?.endurance,
    carsPerTeam: String(rs?.endurance ? rs.carsPerTeam : 2),
    seatsPerCar: String(rs?.endurance ? rs.seatsPerCar : 3),
    lock: rs?.endurance && rs.pickCutoff != null ? toLocalInput(rs.pickCutoff) : "",
    m,
  };
}

const num = (v: string) => (/^\d{1,3}$/.test(v) ? Number(v) : NaN);

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="r-row" style={{ alignItems: "center" }}>
    <span style={{ width: 260, flex: "none" }}>{label}</span>
    {children}
  </label>
);

/** Registration setup of an event: one block per registration (usually one), or the start of a new one. */
export function RegistrationSetup({ race, ev, reload, also }: { race: AdminRace; ev: EventView | null; reload: () => void; also?: SaveHook }) {
  const roots = ev ? [...new Set(race.sessions.map((s) => ev.sessions[s.id]?.root).filter((r): r is string => !!r))] : [];
  const used = new Set(race.sessions.filter((s) => ev?.sessions[s.id]).map((s) => s.id));
  const [adding, setAdding] = useState(false);
  if (race.sessions.length === 0) return <div className="r-panel"><div className="r-header">Registration</div><div className="r-empty">Add a session first.</div></div>;
  return (
    <>
      {roots.map((root) => (
        <GroupEditor key={`${root}:${ev ? JSON.stringify(ev.sessions[root]?.view.settings) : ""}`} race={race} ev={ev} root={root} used={used} reload={reload} several={roots.length > 1} also={also} />
      ))}
      {roots.length === 0 && <GroupEditor race={race} ev={ev} root={null} used={used} reload={reload} several={false} also={also} />}
      {roots.length > 0 && used.size < race.sessions.length && !adding && (
        <div className="r-row" style={{ padding: "4px 0" }}>
          <button className="r-btn" style={{ width: 240 }} onClick={() => setAdding(true)}>Add a separate registration</button>
        </div>
      )}
      {adding && <GroupEditor race={race} ev={ev} root={null} used={used} reload={() => { setAdding(false); reload(); }} several onCancel={() => setAdding(false)} />}
    </>
  );
}

function GroupEditor({ race, ev, root, used, reload, several, onCancel, also }: { also?: SaveHook; race: AdminRace; ev: EventView | null; root: string | null; used: Set<string>; reload: () => void; several: boolean; onCancel?: () => void }) {
  const [d, setD] = useState(() => draftOf(race, ev, root));
  const [confirm, setConfirm] = useState<null | "off" | "replace">(null);
  const [busy, setBusy] = useState(false);
  const members = new Set(root ? race.sessions.filter((s) => ev?.sessions[s.id]?.root === root).map((s) => s.id) : []);
  const taken = (sid: string) => used.has(sid) && !members.has(sid);
  const sessions = [...race.sessions].sort(byStart);
  const chosen = sessions.filter((s) => d.m[s.id]?.uses);
  // Spots, staff and car formats are for teams: nothing to set when no chosen session takes teams.
  const anyTeams = chosen.length === 0 || chosen.some((s) => d.m[s.id].teams);
  const set = (patch: Partial<Draft>) => setD((x) => ({ ...x, ...patch }));
  const setM = (sid: string, patch: Partial<MemberDraft>) => setD((x) => ({ ...x, m: { ...x.m, [sid]: { ...x.m[sid], ...patch } } }));
  const entries = root ? ev?.sessions[root]?.view.registrations.length ?? 0 : 0;

  const shared = () => ({
    opensAt: fromLocalInput(d.opens),
    deadline: fromLocalInput(d.deadline),
    drivers: num(d.drivers),
    employees: num(d.employees),
    spectators: num(d.spectators),
    factoryReserved: num(d.reserved),
    carsPerTeam: d.endurance ? num(d.carsPerTeam) : 0,
    seatsPerCar: d.endurance ? num(d.seatsPerCar) : 0,
  });
  const sh = shared();
  const settingsFor = (sid: string, follows: string | null): RegSettings => {
    const m = d.m[sid];
    const limit = m.limit.trim() === "" ? null : num(m.limit);
    return {
      ...sh,
      independents: m.independents,
      teams: m.teams,
      teamCap: d.endurance ? num(d.carsPerTeam) : d.teamCap.trim() === "" ? null : num(d.teamCap),
      teamLimit: d.endurance ? null : limit,
      pickCutoff: follows === null && d.endurance ? (d.lock === "" ? null : fromLocalInput(d.lock)) : !d.endurance && limit !== null && m.until !== "" ? fromLocalInput(m.until) : null,
      follows,
      endurance: d.endurance,
      attendance: m.attend,
      attendanceOpens: num(m.opens),
      attendanceCloses: -num(m.closes),
    };
  };
  const attendOk = (m: MemberDraft) => !m.attend || ([num(m.opens), num(m.closes)].every((x) => Number.isFinite(x) && x <= ATTENDANCE_MAX_MINUTES) && num(m.closes) < num(m.opens));
  const valid =
    chosen.length > 0 &&
    [sh.opensAt, sh.deadline, sh.drivers, sh.employees, sh.spectators, sh.factoryReserved].every(Number.isFinite) &&
    sh.deadline > sh.opensAt &&
    (d.teamCap.trim() === "" || Number.isFinite(num(d.teamCap))) &&
    (!d.endurance || (sh.carsPerTeam >= 1 && sh.seatsPerCar >= 1)) &&
    chosen.every((s) => attendOk(d.m[s.id]) && (d.m[s.id].limit.trim() === "" || Number.isFinite(num(d.m[s.id].limit))));

  const save = async (confirmed = false) => {
    if (!valid || busy) return;
    const was = new Set(members);
    const keep = root && !chosen.some((s) => s.id === root) ? chosen.find((s) => was.has(s.id)) : undefined;
    // Every session that used the registration was taken out: its entries go with it.
    if (root && !chosen.some((s) => was.has(s.id)) && entries > 0 && !confirmed) return setConfirm("replace");
    setBusy(true);
    try {
      let head = root && chosen.some((s) => s.id === root) ? root : null;
      if (root && !head && keep) {
        const r = await admin.moveRegistrationRoot(root, keep.id);
        if (!r.ok) return say(r.error);
        head = keep.id;
      }
      // The new first session takes over after the old one is cleared when nothing could take the entries.
      if (root && !head) {
        for (const sid of [...was].filter((x) => x !== root)) await admin.clearRegistration(sid);
        const r = await admin.clearRegistration(root);
        if (!r.ok) return say(r.error);
        was.clear();
      }
      head = head ?? chosen[0].id;
      const r = await admin.setRegistration(head, settingsFor(head, null));
      if (!r.ok) return say(r.error);
      for (const s of chosen) {
        if (s.id === head) continue;
        const f = await admin.setRegistration(s.id, settingsFor(s.id, head));
        if (!f.ok) return say(f.error);
      }
      for (const sid of was) {
        if (chosen.some((s) => s.id === sid)) continue;
        const c = await admin.clearRegistration(sid);
        if (!c.ok) return say(c.error);
      }
      for (const s of race.sessions) {
        const want = chosen.some((c) => c.id === s.id) ? d.m[s.id].staging : s.staging;
        if (want !== s.staging) {
          const p = await admin.patchSession(s.id, { staging: want });
          if (!p.ok) return say(p.error);
        }
      }
      if (also?.current && (await also.current()) === false) return;
      toast("Registration saved.", "green");
      reload();
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };
  const off = async () => {
    setBusy(true);
    try {
      for (const sid of [...members].filter((x) => x !== root)) await admin.clearRegistration(sid);
      const r = await admin.clearRegistration(root!);
      if (!r.ok) return say(r.error);
      toast("Registration turned off.", "green");
      reload();
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  };
  const title = (t: string) => (several && root ? `${t} · ${[...members].map((id) => race.sessions.find((s) => s.id === id)?.name).join(", ")}` : t);
  const tdim = { color: "var(--r-text-dim)" } as const;

  return (
    <>
      {!root && ev && ev.sessions && Object.keys(ev.sessions).length === 0 && several === false && (
        <div className="r-panel">
          <div className="r-header">Registration</div>
          <div className="r-empty">Registration is off for this event. Choose the sessions it covers below and save to turn it on.</div>
        </div>
      )}
      <div className="r-panel">
        <div className="r-header">{title("Registration window (applies to every session that shares this registration)")}</div>
        <div style={{ padding: 8, display: "grid", gap: 6 }}>
          <Row label="Registration opens"><input className="r-field r-fill" type="datetime-local" aria-label="Registration opens" value={d.opens} onChange={(e) => set({ opens: e.target.value })} /></Row>
          <Row label="Registration closes"><input className="r-field r-fill" type="datetime-local" aria-label="Registration closes" value={d.deadline} onChange={(e) => set({ deadline: e.target.value })} /></Row>
        </div>
      </div>
      <div className="r-panel">
        <div className="r-header">Spots</div>
        <div style={{ padding: 8, display: "grid", gap: 6 }}>
          <Row label={d.endurance ? "Car spots (all teams together)" : "Driver spots"}><input className="r-field r-fill" inputMode="numeric" aria-label={d.endurance ? "Car spots" : "Driver spots"} value={d.drivers} onChange={(e) => set({ drivers: e.target.value })} /></Row>
          {anyTeams && <Row label="Reserved per factory team"><input className="r-field r-fill" inputMode="numeric" aria-label="Reserved per factory team" value={d.reserved} onChange={(e) => set({ reserved: e.target.value })} /></Row>}
          {anyTeams && !d.endurance && <Row label="Most drivers all teams together (blank: none)"><input className="r-field r-fill" inputMode="numeric" aria-label="Most drivers all teams together" value={d.teamCap} onChange={(e) => set({ teamCap: e.target.value })} /></Row>}
          {anyTeams && <Row label="Team staff spots"><input className="r-field r-fill" inputMode="numeric" aria-label="Team staff spots" value={d.employees} onChange={(e) => set({ employees: e.target.value })} /></Row>}
          {anyTeams && <Row label="Guest spots"><input className="r-field r-fill" inputMode="numeric" aria-label="Guest spots" value={d.spectators} onChange={(e) => set({ spectators: e.target.value })} /></Row>}
        </div>
      </div>
      <div className="r-panel">
        <div className="r-header">Sessions that use this registration</div>
        <table className="r-table">
          <thead>
            <tr>
              <th className="is-left">Session</th>
              <th style={{ width: 54 }}>Uses it</th>
              <th style={{ width: 70 }}>Teams</th>
              <th style={{ width: 90 }}>Independents</th>
              <th style={{ width: 80 }}>Most per team</th>
              <th style={{ width: 196 }}>Teams choose until</th>
              <th style={{ width: 82 }}>Attendance</th>
              <th style={{ width: 70, whiteSpace: "normal" }}>Opens, min before</th>
              <th style={{ width: 70, whiteSpace: "normal" }}>Closes, min before</th>
              <th style={{ width: 80, whiteSpace: "normal" }}>Stage unregistered</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => {
              const m = d.m[s.id];
              const other = taken(s.id);
              return (
                <tr key={s.id}>
                  <td className="is-left">{s.name}{other && <span style={tdim}> · uses another registration</span>}</td>
                  <td><input type="checkbox" aria-label={`${s.name} uses this registration`} checked={m.uses} disabled={other} onChange={(e) => setM(s.id, { uses: e.target.checked })} /></td>
                  {m.uses && !other ? (
                    <>
                      <td><input type="checkbox" aria-label={`${s.name} teams`} checked={m.teams} onChange={(e) => setM(s.id, { teams: e.target.checked })} /></td>
                      <td><input type="checkbox" aria-label={`${s.name} independents`} checked={m.independents} onChange={(e) => setM(s.id, { independents: e.target.checked })} /></td>
                      <td>{d.endurance ? <span style={tdim}>-</span> : <input className="r-field" disabled={!m.teams} aria-label={`${s.name} most drivers per team`} placeholder="No limit" value={m.limit} onChange={(e) => setM(s.id, { limit: e.target.value })} />}</td>
                      <td>{!d.endurance && m.limit.trim() !== "" ? <input className="r-field" type="datetime-local" aria-label={`${s.name} teams choose until`} value={m.until} onChange={(e) => setM(s.id, { until: e.target.value })} /> : <span style={tdim}>-</span>}</td>
                      <td><input type="checkbox" aria-label={`${s.name} attendance`} checked={m.attend} onChange={(e) => setM(s.id, { attend: e.target.checked })} /></td>
                      <td>{m.attend ? <input className="r-field" aria-label={`${s.name} attendance opens`} value={m.opens} onChange={(e) => setM(s.id, { opens: e.target.value })} /> : <span style={tdim}>-</span>}</td>
                      <td>{m.attend ? <input className="r-field" aria-label={`${s.name} attendance closes`} value={m.closes} onChange={(e) => setM(s.id, { closes: e.target.value })} /> : <span style={tdim}>-</span>}</td>
                      <td><input type="checkbox" aria-label={`${s.name} stage unregistered`} checked={m.staging} onChange={(e) => setM(s.id, { staging: e.target.checked })} /></td>
                    </>
                  ) : (
                    <>
                      <td style={tdim}>-</td><td style={tdim}>-</td><td style={tdim}>-</td><td style={tdim}>-</td><td style={tdim}>-</td><td style={tdim}>-</td><td style={tdim}>-</td><td style={tdim}>-</td>
                    </>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {anyTeams && (
        <div className="r-panel">
        <div className="r-header">Format</div>
        <div style={{ padding: 8, display: "grid", gap: 6 }}>
          <label className="r-check"><input type="checkbox" checked={d.endurance} onChange={(e) => set({ endurance: e.target.checked })} /><span>Endurance: teams enter cars with several drivers</span></label>
          {d.endurance && (
            <>
              <Row label="Most cars per team"><input className="r-field r-fill" inputMode="numeric" aria-label="Most cars per team" value={d.carsPerTeam} onChange={(e) => set({ carsPerTeam: e.target.value })} /></Row>
              <Row label="Most drivers per car"><input className="r-field r-fill" inputMode="numeric" aria-label="Most drivers per car" value={d.seatsPerCar} onChange={(e) => set({ seatsPerCar: e.target.value })} /></Row>
              <Row label="Lineups lock (blank: first session start)"><input className="r-field r-fill" type="datetime-local" aria-label="Lineups lock" value={d.lock} onChange={(e) => set({ lock: e.target.value })} /></Row>
            </>
          )}
        </div>
      </div>
      )}
      <div className="r-row" style={{ justifyContent: "flex-end", alignItems: "center" }}>
        {chosen.length === 0 && <span style={tdim}>Choose at least one session.</span>}
        {root && <button className="r-btn r-cell--red" style={{ width: 200 }} disabled={busy} onClick={() => setConfirm("off")}>Turn registration off</button>}
        {onCancel && <button className="r-btn" style={{ width: 120 }} onClick={onCancel}>Cancel</button>}
        <button className="r-btn pri" style={{ width: 160 }} disabled={!valid || busy} onClick={() => save()}>Save registration</button>
      </div>
      {confirm === "off" && (
        <Dialog title="Turn registration off" size="s" onClose={() => setConfirm(null)} foot={<><button className="r-btn" onClick={() => setConfirm(null)}>Cancel</button><button className="r-btn" disabled={busy} onClick={off}>Turn off</button></>}>
          <div>{entries === 0 ? "Nobody is registered." : `${entries} ${entries === 1 ? "entry is" : "entries are"} deleted with it.`} This cannot be undone.</div>
        </Dialog>
      )}
      {confirm === "replace" && (
        <Dialog title="Change the sessions" size="s" onClose={() => setConfirm(null)} foot={<><button className="r-btn" onClick={() => setConfirm(null)}>Cancel</button><button className="r-btn" disabled={busy} onClick={() => save(true)}>Delete entries and save</button></>}>
          <div>{entries} {entries === 1 ? "entry is" : "entries are"} deleted: none of the sessions that held them uses this registration any more. This cannot be undone.</div>
        </Dialog>
      )}
    </>
  );
}
