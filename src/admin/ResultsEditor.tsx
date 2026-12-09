import { useEffect, useRef, useState } from "react";
import { carName, type Car } from "../../shared/registration";
import { eventProblem, fmtSpan, parseTime, type ResultRow } from "../../shared/standings";
import type { SessionSummary } from "../../shared/types";
import { admin, api, registrationApi } from "../api";
import { toast } from "../ui";

interface FormRow {
  id: number;
  car: string;
  team: string;
  time: string;
  /** Races: the finishing place typed by staff; the rows are shown in this order. */
  pos: string;
  /** Who drove: one name, or for a car of an endurance race every driver of it. */
  drivers: string[];
}
const say = (e: string) => toast(e === "invalid" ? "Check the values and try again." : e === "not_found" ? "Not found." : "Request failed.");
const spanText = (ms: number | null) => (ms == null ? "" : fmtSpan(ms));

/**
 * Typed-in results of one session. A time trial or practice takes each driver's best time and works out the order and the
 * gaps. A race takes the finishing place of each driver, with an optional race time. An endurance race lists the drivers
 * who drove each car, and the car's points are split equally between them.
 */
export function ResultsEditor({ session, onClose }: { session: SessionSummary; onClose: () => void }) {
  const [rows, setRows] = useState<FormRow[] | null>(null);
  const [cars, setCars] = useState<Car[]>([]);
  const [teams, setTeams] = useState<string[]>([]);
  const [had, setHad] = useState(false);
  // Where no session of the registration takes teams there is no team to name.
  const [teamsOn, setTeamsOn] = useState(true);
  const next = useRef(1);
  const blank = (): FormRow => ({ id: next.current++, car: "", team: "", time: "", pos: "", drivers: [""] });
  const race = session.type === "race";

  useEffect(() => {
    Promise.all([admin.sessionResults(session.id), registrationApi.get(session.id).catch(() => null), api.teams(session.id).catch(() => [])]).then(([r, reg, t]) => {
      setTeamsOn(!reg?.settings || (reg.group.length > 1 ? reg.group.some((m) => m.teams) : reg.settings.teams !== false));
      setCars(reg?.settings?.endurance ? (reg?.cars ?? []) : []);
      setTeams(t.map((x) => x.name).sort((a, b) => a.localeCompare(b)));
      const list = [...r.results].sort((a, b) => a.position - b.position);
      setHad(list.length > 0);
      setRows(
        list.length > 0
          ? list.map((x) => ({ id: next.current++, car: x.car ?? "", team: x.teamName ?? "", time: spanText(x.timeMs), pos: String(x.position), drivers: x.drivers?.length ? x.drivers.map((d) => d.username) : [x.username] }))
          : [blank(), blank(), blank()],
      );
    }, () => setRows([]));
  }, [session.id]);

  if (!rows) return null;
  const endurance = cars.length > 0;
  const set = (id: number, patch: Partial<FormRow>) => setRows((l) => l && l.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const named = (r: FormRow) => r.drivers.some((d) => d.trim());
  const timeMs = (r: FormRow) => (r.time.trim() ? parseTime(r.time) : null);

  // The order is never typed row by row: a time trial is ranked by time, a race by the finishing place.
  const filled = rows.filter(named);
  const ordered = [...filled].sort((a, b) => {
    if (race || endurance) {
      const pa = a.pos.trim() ? Number(a.pos) : Infinity;
      const pb = b.pos.trim() ? Number(b.pos) : Infinity;
      return pa - pb || filled.indexOf(a) - filled.indexOf(b);
    }
    const ta = timeMs(a);
    const tb = timeMs(b);
    return (ta ?? Infinity) - (tb ?? Infinity) || filled.indexOf(a) - filled.indexOf(b);
  });
  const best = Math.min(...ordered.map((r) => timeMs(r) ?? Infinity));
  const bad = ordered.find((r) => r.time.trim() && timeMs(r) == null);
  const results: ResultRow[] = ordered.map((r, i) => {
    const names = r.drivers.map((d) => d.trim()).filter(Boolean);
    return {
      position: i + 1,
      username: names[0],
      car: r.car || null,
      drivers: names.length > 1 || r.car ? names.map((username) => ({ username })) : undefined,
      teamId: null,
      teamName: r.team.trim() || null,
      timeMs: timeMs(r),
      gapMs: null,
    };
  });
  const badPos = (race || endurance) && ordered.find((r) => r.pos.trim() && !(Number.isInteger(Number(r.pos)) && Number(r.pos) >= 1));
  const problem = bad
    ? `${bad.drivers[0]}: use a time such as 1:23.456.`
    : badPos
      ? `${badPos.drivers[0]}: the place is a whole number from 1.`
      : results.length === 0
        ? "Add at least one driver."
        : eventProblem({ name: session.name, heldAt: session.startsAt, mode: session.scoring, windowMs: session.windowMs, results });
  const save = async () => {
    if (problem) return;
    const body = ordered.map((r, i) => ({ car: r.car || null, teamName: r.team.trim() || null, timeMs: results[i].timeMs, gapMs: null, drivers: r.drivers.map((d) => d.trim()).filter(Boolean) }));
    const r = await admin.saveSessionResults(session.id, body);
    if (!r.ok) return say(r.error);
    toast("Results saved.", "green");
    onClose();
  };
  const clear = async () => {
    const r = await admin.clearSessionResults(session.id);
    if (!r.ok) return say(r.error);
    toast("Results removed.", "green");
    onClose();
  };
  const pickCar = (id: number, name: string) => {
    const c = cars.find((x) => carName(x) === name);
    if (!c) return set(id, { car: "" });
    const racing = c.drivers.filter((d) => d.race).map((d) => d.username);
    set(id, { car: name, team: c.teamName, drivers: racing.length > 0 ? racing : [""] });
  };
  // Pasting "Name 1:23.456" lines into a driver box fills one row per line.
  const paste = (id: number, text: string) => {
    const lines = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (lines.length < 2) return false;
    const parsed = lines.map((l) => {
      const [name, ...rest] = l.split(/[\s,;\t]+/);
      return { ...blank(), drivers: [name], time: rest.join("") };
    });
    setRows((l) => l && l.flatMap((r) => (r.id === id ? parsed : [r])));
    return true;
  };
  const field = (w: string) => ({ flex: `0 1 ${w}`, width: "auto", minWidth: 0 }) as const;
  const showRank = !race && !endurance;
  const shown = [...rows.filter((r) => !named(r) || !ordered.includes(r)), ...[]];
  const view = [...ordered, ...rows.filter((r) => !ordered.includes(r))];
  void shown;

  return (
    <div className="s-panel">
      <div className="s-header">{`Results: ${session.name}`}</div>
      <div className="s-stack" style={{ padding: 8 }}>
        <div className="note">
          {session.championship
            ? `Points: ${session.scoring === "window" ? "by time window" : "by finishing order"}${session.halfPoints ? ", half points" : ""}.${endurance ? " A car's points are split equally between its drivers." : ""}`
            : "This session does not count for the championship, so no points are awarded. Turn it on in the session settings."}
        </div>
        <table className="s-table">
          <thead>
            <tr>
              <th style={{ width: 44 }}>{showRank ? "Pos" : "Place"}</th>
              {endurance && <th className="is-left">Car</th>}
              <th className="is-left">{endurance ? "Drivers who drove" : "Driver"}</th>
              {teamsOn && <th className="is-left" style={{ width: 170 }}>Team</th>}
              <th style={{ width: 110 }}>{showRank ? "Best time" : "Race time (optional)"}</th>
              {ordered.some((r) => timeMs(r) != null) && <th style={{ width: 80 }}>Gap</th>}
              <th style={{ width: 80 }} />
            </tr>
          </thead>
          <tbody>
            {view.map((r) => {
              const i = ordered.indexOf(r);
              const t = timeMs(r);
              return (
                <tr key={r.id}>
                  <td>
                    {showRank ? (
                      i >= 0 ? i + 1 : ""
                    ) : (
                      <input className="s-field" style={{ width: 40, textAlign: "center" }} inputMode="numeric" aria-label={`Place of ${r.drivers[0] || "driver"}`} placeholder={i >= 0 ? String(i + 1) : ""} value={r.pos} onChange={(e) => set(r.id, { pos: e.target.value.replace(/\D/g, "") })} />
                    )}
                  </td>
                  {endurance && (
                    <td className="is-left">
                      <div className="s-select">
                        <select aria-label="Car" value={r.car} onChange={(e) => pickCar(r.id, e.target.value)}>
                          <option value="">No car</option>
                          {r.car && !cars.some((c) => carName(c) === r.car) && <option value={r.car}>{r.car}</option>}
                          {cars.map((c) => <option key={c.id} value={carName(c)}>{carName(c)} · {c.teamName}</option>)}
                        </select>
                      </div>
                    </td>
                  )}
                  <td className="is-left">
                    <div className="s-row" style={{ flexWrap: "wrap", gap: 2 }}>
                      {r.drivers.map((d, k) => (
                        <input key={k} className="s-field" style={field("130px")} aria-label={`Driver ${k + 1}${endurance ? ` of ${r.car || "car"}` : ""}`} placeholder="Roblox username" maxLength={20} value={d} onChange={(e) => set(r.id, { drivers: r.drivers.map((x, j) => (j === k ? e.target.value : x)) })} onPaste={(e) => k === 0 && !endurance && paste(r.id, e.clipboardData.getData("text")) && e.preventDefault()} />
                      ))}
                      {endurance && <button className="s-cell" onClick={() => set(r.id, { drivers: [...r.drivers, ""] })}>Add driver</button>}
                    </div>
                  </td>
                  {teamsOn && <td className="is-left">
                    <div className="s-select">
                      <select aria-label={`Team of ${r.drivers[0] || "driver"}`} value={r.team} onChange={(e) => set(r.id, { team: e.target.value })}>
                        <option value="">No team</option>
                        {r.team && !teams.includes(r.team) && <option value={r.team}>{r.team}</option>}
                        {teams.map((tm) => <option key={tm} value={tm}>{tm}</option>)}
                      </select>
                    </div>
                  </td>}
                  <td><input className="s-field" aria-label={`Time of ${r.drivers[0] || "driver"}`} placeholder="1:23.456" value={r.time} onChange={(e) => set(r.id, { time: e.target.value })} /></td>
                  {ordered.some((x) => timeMs(x) != null) && <td style={{ color: "var(--sk-text-dim)" }}>{t != null && i > 0 && Number.isFinite(best) ? `+${fmtSpan(t - best)}` : ""}</td>}
                  <td style={{ padding: 2 }}>
                    <div className="s-grid" style={{ ["--cols" as string]: 1 }}>
                      <button className="s-cell s-cell--red" aria-label={`Remove ${r.drivers[0] || "row"}`} onClick={() => setRows((l) => l && l.filter((x) => x.id !== r.id))}>Remove</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="note">
          {showRank
            ? "Type each driver's best time. The order and the gaps to the fastest are worked out. Paste lines like \"Name 1:23.456\" into a driver box to fill several rows. A driver without a time is listed last."
            : endurance
              ? "Type the place of each car. A car's drivers are listed in the order they drove. Race time is optional."
              : "Type the finishing place of each driver. Rows are sorted by place. Race time is optional; gaps are worked out when every driver has one."}
        </div>
        <div className="s-row">
          <button className="s-btn" style={{ width: 140 }} onClick={() => setRows((l) => l && [...l, blank()])}>{endurance ? "Add car" : "Add driver"}</button>
          {problem && filled.length > 0 && <span className="s-form-field__error">{problem}</span>}
        </div>
      </div>
      <div className="s-row" style={{ justifyContent: "flex-end", padding: 4 }}>
        {had && <button className="s-btn" style={{ width: 140 }} onClick={clear}>Remove results</button>}
        <button className="s-btn pri" style={{ width: 160 }} disabled={!!problem} onClick={save}>Save results</button>
      </div>
    </div>
  );
}
