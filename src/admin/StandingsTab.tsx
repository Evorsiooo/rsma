import { useCallback, useEffect, useRef, useState } from "react";
import { eventProblem, fmtPoints, fmtSpan, parseGap, parseTime, type ChampEvent, type ScoringMode, type StandingsData } from "../../shared/standings";
import { MAX_CLASSES, type ChampClass } from "../../shared/championships";
import { useNavigate } from "react-router-dom";
import type { AdminRace } from "../../shared/types";
import { admin } from "../api";
import { scoringText } from "../Standings";
import { Dialog, toast } from "../ui";

type Data = StandingsData & { teams: string[] };

const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const toLocalInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
const say = (e: string) => toast(e === "invalid" ? "Check the values and try again." : e === "not_found" ? "Not found." : "Request failed.");

type SaveState = { changed: boolean; problem: string | null; save: () => Promise<void> };
type Bind = (key: string, s: SaveState) => void;

export function StandingsTab() {
  const [data, setData] = useState<Data | null>(null);
  const [failed, setFailed] = useState(false);
  const [form, setForm] = useState<{ event?: ChampEvent } | null>(null);
  const [del, setDel] = useState<ChampEvent | null>(null);
  const [champ, setChamp] = useState<string | undefined>(undefined);
  const [name, setName] = useState<"new" | "rename" | "delete" | null>(null);
  const nav = useNavigate();
  // The Classes and Points panels report their state here so the tab has one Save button at the bottom.
  const saves = useRef<Record<string, SaveState>>({});
  const [, tick] = useState(0);
  const [saving, setSaving] = useState(false);
  const bind: Bind = (key, st) => {
    const prev = saves.current[key];
    saves.current[key] = st;
    if (!prev || prev.changed !== st.changed || prev.problem !== st.problem) queueMicrotask(() => tick((n) => n + 1));
  };
  const [races, setRaces] = useState<AdminRace[]>([]);
  const reload = useCallback(() => {
    admin.standings(champ).then(setData, () => setFailed(true));
    admin.races().then(setRaces, () => setRaces([]));
  }, [champ]);
  useEffect(reload, [reload]);

  const toggleHalf = async (e: ChampEvent, half: boolean) => {
    setData((d) => d && { ...d, events: d.events.map((x) => (x.id === e.id ? { ...x, half } : x)) });
    const r = await admin.setHalf(e.id, half);
    if (!r.ok) say(r.error);
    reload();
  };

  if (failed) return <div className="r-panel"><div className="r-empty">Could not load standings.</div></div>;
  if (!data) return null;
  const events = [...data.events].sort((a, b) => b.heldAt - a.heldAt);
  // Events assigned to this championship that have no results yet: they belong here too.
  const scored = new Set(data.events.flatMap((e) => (e.sessionId ? [e.sessionId] : [])));
  const waiting = races
    .filter((r) => r.championshipId === data.championship && r.status === "active" && !r.sessions.some((x) => scored.has(x.id)))
    .sort((a, b) => (b.sessions[0]?.startsAt ?? b.expiresAt) - (a.sessions[0]?.startsAt ?? a.expiresAt));
  const current = data.championships.find((c) => c.id === data.championship)!;
  return (
    <>
      <div className="r-panel">
        <div className="r-header">Championship</div>
        <div className="r-row" style={{ padding: 4 }}>
          <div className="r-select r-fill">
            <select aria-label="Championship" value={data.championship} onChange={(e) => setChamp(e.target.value)}>
              {data.championships.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <button className="r-btn" style={{ width: 90 }} onClick={() => setName("new")}>New</button>
          <button className="r-btn" style={{ width: 90 }} onClick={() => setName("rename")}>Rename</button>
          <button className="r-btn" style={{ width: 90 }} disabled={data.championships.length < 2} onClick={() => setName("delete")}>Delete</button>
        </div>
      </div>
      <div className="r-panel">
        <div className="r-header">Events</div>
        <div className="r-row" style={{ padding: 4 }}>
          <button className="r-btn pri" style={{ width: 160 }} onClick={() => setForm({})}>Add results</button>
        </div>
        {events.length === 0 && waiting.length === 0 ? (
          <div className="r-empty">No events.</div>
        ) : (
          <table className="r-table">
            <thead>
              <tr>
                <th className="is-left">Name</th>
                <th className="is-left" style={{ width: 110 }}>Date</th>
                <th style={{ width: 70 }}>Drivers</th>
                <th className="is-left">Scoring</th>
                <th style={{ width: 90 }}>Half points</th>
                <th style={{ width: 150 }} />
              </tr>
            </thead>
            <tbody>
              {waiting.map((r) => (
                <tr key={r.id}>
                  <td className="is-left">{r.name}</td>
                  <td className="is-left" style={{ color: "var(--r-text-dim)" }}>{dateFmt.format(r.sessions[0]?.startsAt ?? r.expiresAt)}</td>
                  <td>-</td>
                  <td className="is-left" style={{ color: "var(--r-text-dim)" }}>No results yet</td>
                  <td />
                  <td style={{ padding: 2 }}>
                    <div className="r-grid" style={{ ["--cols" as string]: 1 }}>
                      <button className="r-cell" onClick={() => nav(`/admin/event/${r.id}`)}>Open event</button>
                    </div>
                  </td>
                </tr>
              ))}
              {events.map((e) => (
                <tr key={e.id}>
                  <td className="is-left">{e.name}</td>
                  <td className="is-left" style={{ color: "var(--r-text-dim)" }}>{dateFmt.format(e.heldAt)}</td>
                  <td>{e.results.length}</td>
                  <td className="is-left" style={{ color: "var(--r-text-dim)" }}>{scoringText({ ...e, half: false }, data.config.windowMs)}</td>
                  <td>
                    <label className="r-check" style={{ justifyContent: "center" }}>
                      <input type="checkbox" aria-label={`${e.name} half points`} checked={e.half} disabled={!!e.sessionId} onChange={(ev) => toggleHalf(e, ev.target.checked)} />
                    </label>
                  </td>
                  <td style={{ padding: 2 }}>
                    {e.sessionId ? (
                      <span style={{ color: "var(--r-text-dim)" }}>Session</span>
                    ) : (
                      <div className="r-grid" style={{ ["--cols" as string]: 2 }}>
                        <button className="r-cell" onClick={() => setForm({ event: e })}>Edit</button>
                        <button className="r-cell r-cell--red" onClick={() => setDel(e)}>Delete</button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {name === "delete" ? (
        <Dialog
          title="Delete championship"
          size="s"
          onClose={() => setName(null)}
          foot={
            <>
              <button className="r-btn" onClick={() => setName(null)}>Cancel</button>
              <button className="r-btn" onClick={async () => { const r = await admin.deleteChampionship(current.id); setName(null); if (!r.ok) return say(r.error); setChamp(undefined); reload(); }}>Delete</button>
            </>
          }
        >
          <div>{current.name} and its classes are deleted. Its events and typed-in results move to the first remaining championship.</div>
        </Dialog>
      ) : (
        name && <NameDialog title={name === "new" ? "New championship" : "Rename championship"} initial={name === "new" ? "" : current.name} onClose={() => setName(null)} onSave={async (n) => {
          const r = name === "new" ? await admin.createChampionship(n) : await admin.renameChampionship(current.id, n);
          if (!r.ok) return say(r.error === "name_taken" ? "A championship has that name." : r.error);
          setName(null);
          if (name === "new") setChamp((r.data as { id: string }).id);
          else reload();
        }} />
      )}
      {form && <EventForm championship={data.championship} data={data} event={form.event} onDone={() => { setForm(null); reload(); }} onClose={() => setForm(null)} />}
      {del && (
        <Dialog
          title="Delete event"
          size="s"
          onClose={() => setDel(null)}
          foot={
            <>
              <button className="r-btn" onClick={() => setDel(null)}>Cancel</button>
              <button className="r-btn" onClick={async () => { await admin.deleteEvent(del.id); setDel(null); reload(); }}>Delete</button>
            </>
          }
        >
          <div>{del.name} and its results are removed from the standings.</div>
        </Dialog>
      )}
      <ClassesPanel key={current.id} champ={current} onSaved={reload} bind={bind} />
      <PointsPanel data={data} onSaved={reload} bind={bind} />
      <div className="r-row" style={{ justifyContent: "flex-end", alignItems: "center" }}>
        {(() => {
          const all = Object.values(saves.current);
          const problem = all.find((x) => x.problem && x.changed)?.problem ?? null;
          const dirty = all.some((x) => x.changed);
          return (
            <>
              {problem ? <span className="r-form-field__error" style={{ flex: 1 }}>{problem}</span> : dirty ? <span className="mute" style={{ flex: 1 }}>Unsaved changes</span> : null}
              <button className="r-btn pri" style={{ width: 160 }} disabled={!dirty || !!problem || saving} onClick={async () => { setSaving(true); for (const x of Object.values(saves.current)) if (x.changed) await x.save(); setSaving(false); }}>Save</button>
            </>
          );
        })()}
      </div>
    </>
  );
}

function PointsPanel({ data, onSaved, bind }: { data: Data; onSaved: () => void; bind: Bind }) {
  const [rows, setRows] = useState(data.config.points.map(fmtPoints));
  const [windowS, setWindowS] = useState(String(data.config.windowMs / 1000));
  const list = rows.map((r) => (r.trim() === "" ? NaN : Number(r.replace(",", "."))));
  const w = Math.round(Number(windowS.replace(",", ".")) * 1000);
  const ok = list.length > 0 && list.length <= 50 && list.every((n) => Number.isFinite(n) && n >= 0 && n <= 1000) && Number.isInteger(w) && w >= 1 && w <= 600000;
  const changed = list.join() !== data.config.points.join() || w !== data.config.windowMs;
  const save = async () => {
    const r = await admin.setPoints({ points: list, windowMs: w });
    if (!r.ok) return say(r.error);
    toast("Points saved.", "green");
    onSaved();
  };
  bind("points", { changed, problem: ok ? null : "Check the points and the time window.", save });
  return (
    <div className="r-panel">
      <div className="r-header">Points, all championships</div>
      <table className="r-table">
        <thead>
          <tr>
            <th className="is-left" style={{ width: 120 }}>Place</th>
            <th className="is-left">Points</th>
            <th style={{ width: 90 }} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              <td className="is-left">{i + 1}</td>
              <td style={{ padding: 2 }}><input className="r-field r-fill" inputMode="decimal" aria-label={`Points for place ${i + 1}`} value={r} onChange={(e) => setRows((l) => l.map((x, j) => (j === i ? e.target.value : x)))} /></td>
              <td style={{ padding: 2 }}>
                {i === rows.length - 1 && rows.length > 1 && (
                  <div className="r-grid" style={{ ["--cols" as string]: 1 }}>
                    <button className="r-cell r-cell--red" aria-label={`Remove place ${i + 1}`} onClick={() => setRows((l) => l.slice(0, -1))}>Remove</button>
                  </div>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="r-row" style={{ padding: 4 }}>
        <button className="r-btn" style={{ width: 120 }} disabled={rows.length >= 50} onClick={() => setRows((l) => [...l, "0"])}>Add place</button>
      </div>
      <div className="r-row" style={{ padding: 4, alignItems: "center" }}>
        <span style={{ width: 240, flex: "none" }}>Time window (seconds)</span>
        <input className="r-field r-fill" inputMode="decimal" aria-label="Window in seconds" value={windowS} onChange={(e) => setWindowS(e.target.value)} />
      </div>
    </div>
  );
}

const OTHER = "\u0000other";

/** Team of one result: none, one of the teams we hold, or a name typed in (for a team that no longer exists). */
function TeamPick({ label, value, teams, onChange }: { label: string; value: string; teams: string[]; onChange: (team: string) => void }) {
  const [other, setOther] = useState(() => !!value && !teams.includes(value));
  return (
    <div style={{ flex: "1 1 90px", minWidth: 0, display: "flex", flexDirection: "column", gap: 2 }}>
      <div className="r-select">
        <select
          aria-label={label}
          value={other ? OTHER : value}
          onChange={(e) => {
            const v = e.target.value;
            setOther(v === OTHER);
            onChange(v === OTHER ? (teams.includes(value) ? "" : value) : v);
          }}
        >
          <option value="">No team</option>
          {teams.map((t) => <option key={t} value={t}>{t}</option>)}
          <option value={OTHER}>Other...</option>
        </select>
      </div>
      {other && <input className="r-field" style={{ width: "auto", minWidth: 0 }} aria-label={`${label} name`} placeholder="Team name" maxLength={60} value={value} onChange={(e) => onChange(e.target.value)} />}
    </div>
  );
}

interface FormRow {
  username: string;
  team: string;
  time: string;
  gap: string;
}
const blank = (): FormRow => ({ username: "", team: "", time: "", gap: "" });
const spanText = (ms: number | null) => (ms == null ? "" : fmtSpan(ms));

function EventForm({ data, championship, event, onDone, onClose }: { data: Data; championship: string; event?: ChampEvent; onDone: () => void; onClose: () => void }) {
  const [name, setName] = useState(event?.name ?? "");
  const [when, setWhen] = useState(() => toLocalInput(event?.heldAt ?? Date.now()));
  const [mode, setMode] = useState<ScoringMode>(event?.mode ?? "position");
  const [half, setHalf] = useState(event?.half ?? false);
  const [window_, setWindow] = useState(event?.windowMs != null ? String(event.windowMs / 1000) : "");
  const [rows, setRows] = useState<FormRow[]>(() =>
    event ? [...event.results].sort((a, b) => a.position - b.position).map((r) => ({ username: r.username, team: r.teamName ?? "", time: spanText(r.timeMs), gap: spanText(r.gapMs) })) : [blank(), blank(), blank()],
  );
  const set = (i: number, patch: Partial<FormRow>) => setRows((l) => l.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, d: -1 | 1) =>
    setRows((l) => {
      const n = [...l];
      [n[i], n[i + d]] = [n[i + d], n[i]];
      return n;
    });

  const filled = rows.filter((r) => r.username.trim());
  const bad = filled.find((r) => (r.time.trim() && parseTime(r.time) == null) || (r.gap.trim() && parseGap(r.gap) == null));
  const results = filled.map((r, i) => ({
    position: i + 1,
    username: r.username.trim(),
    teamId: null,
    teamName: r.team.trim() || null,
    timeMs: r.time.trim() ? parseTime(r.time) : null,
    gapMs: r.gap.trim() ? parseGap(r.gap) : null,
  }));
  const windowMs = window_.trim() ? Math.round(Number(window_.replace(",", ".")) * 1000) : null;
  const heldAt = new Date(when).getTime();
  const problem = bad ? `${bad.username}: use a time such as 1:23.456 and an interval such as 0.250.` : eventProblem({ name, heldAt, mode, windowMs, results });
  const save = async () => {
    if (problem) return;
    const body = { championshipId: championship, name: name.trim(), heldAt, half, mode, windowMs: mode === "window" ? windowMs : null, results };
    const r = event ? await admin.saveEvent(event.id, body) : await admin.createEvent(body);
    if (!r.ok) return say(r.error);
    toast("Results saved.", "green");
    onDone();
  };
  // Pasting a list of names (one per line) into a username box fills the rows from there.
  const paste = (i: number, text: string) => {
    const names = text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    if (names.length < 2) return false;
    setRows((l) => [...l.slice(0, i), ...names.map((username) => ({ ...blank(), username })), ...l.slice(i + 1)]);
    return true;
  };

  return (
    <Dialog
      title={event ? "Edit results" : "Add results"}
      size="l"
      onClose={onClose}
      foot={
        <>
          <button className="r-btn" onClick={onClose}>Cancel</button>
          <button className="r-btn pri" disabled={!!problem} onClick={save}>Save</button>
        </>
      }
    >
      <div className="r-row">
        <div className="r-form-field r-fill">
          <span className="r-label">Name</span>
          <input className="r-field" aria-label="Name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className="r-form-field r-fill">
          <span className="r-label">Date</span>
          <input className="r-field" style={{ colorScheme: "dark" }} type="datetime-local" aria-label="Date" value={when} onChange={(e) => setWhen(e.target.value)} />
        </div>
      </div>
      <div className="r-row">
        <div className="r-form-field r-fill">
          <span className="r-label">Points by</span>
          <div className="r-select">
            <select aria-label="Scoring" value={mode} onChange={(e) => setMode(e.target.value as ScoringMode)}>
              <option value="position">Finishing order</option>
              <option value="window">Time windows</option>
            </select>
          </div>
        </div>
        {mode === "window" && (
          <div className="r-form-field" style={{ width: 150 }}>
            <span className="r-label">Window (s)</span>
            <input className="r-field" inputMode="decimal" aria-label="Window in seconds" placeholder={String(data.config.windowMs / 1000)} value={window_} onChange={(e) => setWindow(e.target.value)} />
          </div>
        )}
        <label className="r-check" style={{ alignSelf: "flex-end", minHeight: 24 }}>
          <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} />
          <span>Half points</span>
        </label>
      </div>
      {mode === "window" && <div className="note">The fastest time scores first-place points, and so does everyone within one window of it. Each further window scores the next place. Needs a time for every driver, or an interval for every driver after the winner.</div>}
      <div className="r-stack">
        {rows.map((r, i) => (
          <div className="r-row" key={i}>
            <span style={{ width: 22, textAlign: "center", fontWeight: "bold" }}>{r.username.trim() ? rows.slice(0, i).filter((x) => x.username.trim()).length + 1 : ""}</span>
            <input className="r-field" style={{ flex: "1 1 90px", width: "auto", minWidth: 0 }} aria-label={`Driver ${i + 1}`} placeholder="Driver" maxLength={20} value={r.username} onChange={(e) => set(i, { username: e.target.value })} onPaste={(e) => paste(i, e.clipboardData.getData("text")) && e.preventDefault()} />
            <TeamPick label={`Team ${i + 1}`} value={r.team} teams={data.teams} onChange={(team) => set(i, { team })} />
            <input className="r-field" style={{ flex: "0 1 84px", width: "auto", minWidth: 0 }} aria-label={`Time ${i + 1}`} placeholder="Time" value={r.time} onChange={(e) => set(i, { time: e.target.value })} />
            <input className="r-field" style={{ flex: "0 1 70px", width: "auto", minWidth: 0 }} aria-label={`Interval ${i + 1}`} placeholder="Interval" value={r.gap} onChange={(e) => set(i, { gap: e.target.value })} />
            <div className="r-grid" style={{ flexWrap: "nowrap" }}>
              <button className="r-cell" aria-label={`Move ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>Up</button>
              <button className="r-cell" aria-label={`Move ${i + 1} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>Down</button>
              <button className="r-cell r-cell--red" aria-label={`Remove ${i + 1}`} onClick={() => setRows((l) => l.filter((_, j) => j !== i))}>X</button>
            </div>
          </div>
        ))}
      </div>
      <div className="note">Time and interval are optional. Time is like 1:23.456; interval is to the driver ahead, like 0.250. Paste a list of names into a Driver box to fill the rows.</div>
      <div className="r-row">
        <button className="r-btn" onClick={() => setRows((l) => [...l, blank()])}>Add driver</button>
        {problem && filled.length > 0 && <span className="r-form-field__error">{problem}</span>}
      </div>
    </Dialog>
  );
}

function NameDialog({ title, initial, onSave, onClose }: { title: string; initial: string; onSave: (name: string) => void; onClose: () => void }) {
  const [v, setV] = useState(initial);
  return (
    <Dialog
      title={title}
      size="s"
      onClose={onClose}
      foot={
        <>
          <button className="r-btn" onClick={onClose}>Cancel</button>
          <button className="r-btn pri" disabled={!v.trim()} onClick={() => onSave(v.trim())}>Save</button>
        </>
      }
    >
      <div className="r-form-field">
        <span className="r-label">Name</span>
        <input className="r-field" aria-label="Name" maxLength={60} autoFocus value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === "Enter" && v.trim() && onSave(v.trim())} />
      </div>
    </Dialog>
  );
}

interface CarDraft { name: string; insurance: string }
interface ClassDraft { id?: string; name: string; cars: CarDraft[] }

/** Every car as its own class, named after the car. */
const asOneEach = (rows: ClassDraft[]): ClassDraft[] => rows.flatMap((r) => r.cars.map((c) => ({ id: r.cars.length === 1 && r.name === c.name ? r.id : undefined, name: c.name, cars: [c] })));

/** The classes of one championship: a table of cars for each class, or one table of cars when every car is its own class. */
function ClassesPanel({ champ, onSaved, bind }: { champ: { id: string; oneCarPerClass: boolean; classes: ChampClass[] }; onSaved: () => void; bind: Bind }) {
  const initial: ClassDraft[] = champ.classes.map((c) => ({ id: c.id, name: c.name, cars: c.cars.map((x) => ({ name: x.name, insurance: x.insurance })) }));
  const [rows, setRows] = useState<ClassDraft[]>(initial);
  const [one, setOne] = useState(champ.oneCarPerClass);
  const fixed = (l: ClassDraft[]) => (one ? asOneEach(l) : l);
  const list = fixed(rows);
  const setClass = (i: number, patch: Partial<ClassDraft>) => setRows((l) => l.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const setCar = (i: number, k: number, patch: Partial<CarDraft>) => setRows((l) => l.map((r, j) => (j === i ? { ...r, cars: r.cars.map((c, m) => (m === k ? { ...c, ...patch } : c)) } : r)));
  const toggle = (on: boolean) => {
    setOne(on);
    if (on) setRows(asOneEach(rows));
  };
  const names = list.map((r) => r.name.trim().toLowerCase());
  const cars = list.flatMap((r) => r.cars.map((c) => c.name.trim().toLowerCase()).filter(Boolean));
  const problem = list.some((r) => !r.name.trim()) ? (one ? "Name every car." : "Name every class.") : new Set(names).size < names.length ? "Two classes have the same name." : new Set(cars).size < cars.length ? "A car is in two classes." : list.some((r) => r.cars.some((c) => !c.name.trim())) ? "Name every car." : null;
  const changed = one !== champ.oneCarPerClass || JSON.stringify(list) !== JSON.stringify(initial);
  const save = async () => {
    const r = await admin.saveClasses(champ.id, list.map((x) => ({ id: x.id, name: x.name.trim(), cars: x.cars.map((c) => ({ name: c.name.trim(), insurance: c.insurance.trim() })) })), one);
    if (!r.ok) return say(r.error);
    toast("Classes saved.", "green");
    onSaved();
  };
  bind("classes", { changed, problem, save });
  const carTable = (cs: CarDraft[], onCar: (k: number, p: Partial<CarDraft>) => void, onRemove: (k: number) => void, onAdd: () => void, label: string) => (
    <>
      <table className="r-table">
        <thead>
          <tr>
            <th className="is-left">Car</th>
            <th className="is-left" style={{ width: 160 }}>Insurance price</th>
            <th style={{ width: 90 }} />
          </tr>
        </thead>
        <tbody>
          {cs.map((c, k) => (
            <tr key={k}>
              <td style={{ padding: 2 }}><input className="r-field r-fill" aria-label={`${label} car ${k + 1} name`} maxLength={60} value={c.name} onChange={(e) => onCar(k, { name: e.target.value })} /></td>
              <td style={{ padding: 2 }}><input className="r-field r-fill" aria-label={`${label} car ${k + 1} insurance price`} maxLength={30} placeholder="None" value={c.insurance} onChange={(e) => onCar(k, { insurance: e.target.value })} /></td>
              <td style={{ padding: 2 }}>
                <div className="r-grid" style={{ ["--cols" as string]: 1 }}>
                  <button className="r-cell r-cell--red" aria-label={`Remove ${label} car ${k + 1}`} onClick={() => onRemove(k)}>Remove</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="r-row" style={{ padding: 4 }}>
        <button className="r-btn" style={{ width: 120 }} onClick={onAdd}>Add car</button>
      </div>
    </>
  );
  return (
    <div className="r-panel">
      <div className="r-header">Classes</div>
      <div style={{ padding: 8 }}>
        <label className="r-check">
          <input type="checkbox" checked={one} onChange={(e) => toggle(e.target.checked)} />
          <span>One car per class (each car is its own class, named after the car)</span>
        </label>
      </div>
      {one ? (
        carTable(
          list.map((r) => r.cars[0]),
          (k, p) => setRows(asOneEach(rows).map((r, j) => (j === k ? { ...r, name: p.name ?? r.name, cars: [{ ...r.cars[0], ...p }] } : r))),
          (k) => setRows(asOneEach(rows).filter((_, j) => j !== k)),
          () => setRows([...asOneEach(rows), { name: "", cars: [{ name: "", insurance: "" }] }]),
          "Car list",
        )
      ) : (
        <>
          {rows.length === 0 && <div className="r-empty">No classes. Timing and standings show one list.</div>}
          {rows.map((r, i) => (
            <div key={r.id ?? `n${i}`} style={{ borderTop: "1px solid var(--r-line, #c3cbe0)" }}>
              <div className="r-row" style={{ padding: 4, alignItems: "center" }}>
                <span style={{ width: 80, flex: "none" }}>Class</span>
                <input className="r-field r-fill" aria-label={`Class ${i + 1} name`} maxLength={40} value={r.name} onChange={(e) => setClass(i, { name: e.target.value })} />
                <button className="r-btn r-cell--red" style={{ width: 120 }} aria-label={`Remove class ${i + 1}`} onClick={() => setRows((l) => l.filter((_, j) => j !== i))}>Remove class</button>
              </div>
              {carTable(r.cars, (k, p) => setCar(i, k, p), (k) => setClass(i, { cars: r.cars.filter((_, m) => m !== k) }), () => setClass(i, { cars: [...r.cars, { name: "", insurance: "" }] }), `Class ${i + 1}`)}
            </div>
          ))}
          <div className="r-row" style={{ padding: 4 }}>
            <button className="r-btn" style={{ width: 120 }} disabled={rows.length >= MAX_CLASSES} onClick={() => setRows((l) => [...l, { name: "", cars: [] }])}>Add class</button>
          </div>
        </>
      )}
    </div>
  );
}
