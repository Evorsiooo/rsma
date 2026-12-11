import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { eventStatus } from "../../shared/event-status";
import { UNLIMITED_SPOTS, type EventView } from "../../shared/registration";
import { currentSession } from "../../shared/sessions";
import type { Championship } from "../../shared/championships";
import type { AdminRace, EntryType, SessionSummary } from "../../shared/types";
import { admin, registrationApi, type OwnersView } from "../api";
import { NotFound } from "../NotFound";
import { Title, Tone } from "../site/parts";
import { Dialog, toast } from "../ui";
import { say, TYPE_LABEL, zoneFmt } from "./common";
import { EntriesTab } from "./RegistrationsTab";
import { RegistrationSetup } from "./RegistrationSetup";
import { OwnerEntries } from "./OwnersAdmin";
import { ResultsEditor } from "./ResultsEditor";
import { setFormat } from "./regPatch";
import { SessionForm } from "./SessionForm";
import { TrackSettings } from "./TrackSettings";

const dim = { color: "var(--sk-text-dim)" } as const;
const TONE = { green: "var(--sk-green)", yellow: "var(--sk-yellow)", red: "var(--sk-red)" } as const;
const cell = (n: number) => ({ ["--cols" as string]: n });

const isEnded = (r: AdminRace, now: number) => r.status === "archived" || r.expiresAt <= now;
const asSummary = (r: AdminRace, now: number) => ({ ended: isEnded(r, now), sessions: r.sessions });

/** The word and colour of an event's status, the same as on the public Event page. */
function StatusWord({ race, windows, now, title }: { race: AdminRace; windows: { opensAt: number; deadline: number }[]; now: number; title?: boolean }) {
  const st = eventStatus(asSummary(race, now), windows, now);
  return title ? <Tone tone={st.tone}>{st.text}</Tone> : <b style={{ color: st.tone ? TONE[st.tone] : dim.color }}>{st.text}</b>;
}

// ---- Events list ---------------------------------------------------------------

/** What the list says about an event's registration, from its event view. */
function registrationLine(ev: EventView | null | undefined, now: number): string {
  if (!ev) return "";
  const roots = [...new Set(Object.values(ev.sessions).map((s) => s.root))].filter((r) => ev.sessions[r]?.view.settings);
  if (roots.length === 0) return "Not set up";
  const v = ev.sessions[roots[0]].view;
  const s = v.settings!;
  const d = v.counts.driver;
  const unit = s.endurance ? "cars" : "drivers";
  const phase = v.phase === "open" ? `Open · closes ${dayFmt.format(s.deadline)}` : v.phase === "upcoming" ? `Opens ${dayFmt.format(s.opensAt)}` : "Closed";
  return `${phase} · ${d.spots >= UNLIMITED_SPOTS ? `${d.taken} ${unit}` : `${d.taken}/${d.spots} ${unit}`}${d.waiting > 0 ? ` · ${d.waiting} waiting` : ""}`;
}
const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });

export function EventsTab() {
  const nav = useNavigate();
  const [races, setRaces] = useState<AdminRace[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [evs, setEvs] = useState<Record<string, EventView | null>>({});
  const [name, setName] = useState("");
  const reload = useCallback(() => admin.races().then(setRaces, () => setFailed(true)), []);
  const [champs, setChamps] = useState<{ id: string; name: string }[]>([]);
  const [champ, setChamp] = useState("");
  const [newType, setNewType] = useState<EntryType>("teams");
  useEffect(() => {
    // Newest championship first: it is the one a new event usually belongs to.
    admin.championships().then((l) => setChamps([...l].reverse()), () => setChamps([]));
  }, []);
  useEffect(() => {
    reload();
  }, [reload]);
  useEffect(() => {
    if (!races) return;
    for (const r of races) registrationApi.event(r.id).then((e) => setEvs((x) => ({ ...x, [r.id]: e })), () => setEvs((x) => ({ ...x, [r.id]: null })));
  }, [races?.map((r) => r.id).join()]);
  const create = async () => {
    if (!name.trim()) return;
    // The event stays up for a few days after its last session; adding sessions extends this.
    const r = await admin.createRace(name.trim(), Date.now() + 30 * 86400_000, champ || champs[0]?.id, newType);
    if (!r.ok) return say(r.error);
    nav(`/admin/event/${(r.data as { id: string }).id}/sessions`);
  };
  const now = Date.now();
  return (
    <div className="s-panel">
      <div className="s-header">Events</div>
      <div style={{ padding: 8, display: "grid", gap: 6, borderBottom: "1px solid var(--sk-line, #c3cbe0)" }}>
        <label className="s-row" style={{ alignItems: "center" }}>
          <span style={{ width: 240, flex: "none" }}>New event name</span>
          <input className="s-field s-fill" aria-label="New event name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && create()} />
        </label>
        <label className="s-row" style={{ alignItems: "center" }}>
          <span style={{ width: 240, flex: "none" }}>Championship</span>
          <div className="s-select s-fill">
            <select aria-label="Championship for the new event" value={champ || champs[0]?.id || ""} onChange={(e) => setChamp(e.target.value)}>
              {champs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
        </label>
        {WHO.map(([id, label, text]) => (
          <label key={id} className="s-check" style={{ alignItems: "flex-start" }}>
            <input type="radio" name="new-entry-type" checked={newType === id} onChange={() => setNewType(id)} />
            <span><b>{label}</b> <span className="mute">{text}</span></span>
          </label>
        ))}
        <div className="s-row" style={{ justifyContent: "flex-end" }}>
          <button className="s-btn pri" style={{ width: 160 }} disabled={!name.trim()} onClick={create}>Create event</button>
        </div>
      </div>
      {failed ? (
        <div className="s-empty">Could not load events.</div>
      ) : !races ? null : races.length === 0 ? (
        <div className="s-empty">No events.</div>
      ) : (
        <table className="s-table">
          <thead>
            <tr>
              <th className="is-left">Event</th>
              <th className="is-left" style={{ width: 130 }}>Championship</th>
              <th className="is-left" style={{ width: 150 }}>Status</th>
              <th className="is-left" style={{ width: 280 }}>Registration</th>
              <th className="is-left" style={{ width: 190 }}>Next session</th>
              <th style={{ width: 90 }} />
            </tr>
          </thead>
          <tbody>
            {races.map((r) => {
              const ev = evs[r.id];
              const windows = ev ? [...new Set(Object.values(ev.sessions).map((s) => s.root))].map((x) => ev.sessions[x]?.view.settings).filter((s): s is NonNullable<typeof s> => !!s) : [];
              const ended = isEnded(r, now) || r.status === "archived";
              const faded = ended || r.sessions.length === 0;
              const next = r.sessions.filter((s) => s.endsAt > now).sort((a, b) => a.startsAt - b.startsAt)[0];
              return (
                <tr key={r.id}>
                  <td className="is-left" style={faded ? dim : undefined}>{faded ? r.name : <b>{r.name}</b>}</td>
                  <td className="is-left" style={faded ? dim : undefined}>{r.championship}</td>
                  <td className="is-left"><StatusWord race={r} windows={windows} now={now} /></td>
                  <td className="is-left" style={faded ? dim : undefined}>{ended ? (ev ? registrationLine(ev, now).replace(/^Open|^Opens.*?·/, "Closed") : "") : registrationLine(ev, now)}</td>
                  <td className="is-left" style={faded ? dim : undefined}>{next ? `${next.name}, ${zoneFmt.format(next.startsAt)}` : r.sessions.length === 0 ? "No sessions" : "All sessions ended"}</td>
                  <td style={{ padding: 2 }}>
                    <div className="s-grid" style={cell(1)}>
                      <button className="s-cell" onClick={() => nav(`/admin/event/${r.id}`)}>Open</button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

// ---- One event ------------------------------------------------------------------

const TABS = [
  ["overview", "Overview"],
  ["sessions", "Sessions"],
  ["registration", "Registration"],
  ["entries", "Entries"],
  ["results", "Results"],
  ["settings", "Settings"],
] as const;
type TabId = (typeof TABS)[number][0];

/** An event: its title strip, its own tab row in place of the admin sections, and the tab. */
export function EventDetail({ raceId, tab }: { raceId: string; tab: string }) {
  const nav = useNavigate();
  const [races, setRaces] = useState<AdminRace[] | null>(null);
  const [ev, setEv] = useState<EventView | null>(null);
  const reload = useCallback(() => {
    admin.races().then(setRaces, () => setRaces([]));
    registrationApi.event(raceId).then(setEv, () => setEv(null));
  }, [raceId]);
  useEffect(() => {
    reload();
  }, [reload]);
  const race = races?.find((r) => r.id === raceId);
  if (races && !race) return <NotFound />;
  if (!race) return null;
  const active: TabId = TABS.some((t) => t[0] === tab) ? (tab as TabId) : "overview";
  const now = Date.now();
  const windows = ev ? [...new Set(Object.values(ev.sessions).map((s) => s.root))].map((x) => ev.sessions[x]?.view.settings).filter((s): s is NonNullable<typeof s> => !!s) : [];
  return (
    <>
      <Title
        end={
          <>
            <span className="mute">{race.championship} &middot; </span>
            <StatusWord race={race} windows={windows} now={now} title />
            <button className="btn sm" onClick={() => nav("/admin")}>All events</button>
          </>
        }
      >
        {race.name}
      </Title>
      <div className="sub" role="tablist" style={{ marginBottom: 0 }}>
        {TABS.map(([id, label]) => (
          <a
            key={id}
            href={`/admin/event/${race.id}/${id}`}
            role="tab"
            aria-selected={active === id}
            className={active === id ? "on" : undefined}
            onClick={(e) => {
              e.preventDefault();
              nav(`/admin/event/${race.id}/${id}`);
            }}
          >
            {label}
          </a>
        ))}
      </div>
      {active === "overview" && <Overview race={race} ev={ev} go={(t) => nav(`/admin/event/${race.id}/${t}`)} reload={reload} />}
      {active === "sessions" && <SessionsTab race={race} reload={reload} />}
      {active === "registration" && (
        <>
          <RegistrationSetup race={race} ev={ev} reload={reload} />
        </>
      )}
      {active === "entries" && (
        <>
          <EntriesTab race={race} />
          <OwnerEntries race={race} />
        </>
      )}
      {active === "results" && <ResultsTab race={race} />}
      {active === "settings" && <SettingsTab race={race} ev={ev} reload={reload} />}
    </>
  );
}

/** What each session needs for registration, in words. */
function sessionRegistration(ev: EventView | null, s: SessionSummary, race: AdminRace): string {
  const v = ev?.sessions[s.id];
  if (!v) return "None";
  const own = v.root === s.id ? "Event registration" : `Event registration`;
  const st = v.view.settings;
  return [own, st?.teams !== false && st?.teamLimit != null ? `${st.teamLimit} per team` : "", v.view.group.find((g) => g.id === s.id)?.teamsOnly ? "Teams only" : ""].filter(Boolean).join(" · ");
}

const pointsText = (s: SessionSummary) => (s.type === "practice" || !s.championship ? "No points" : `${s.scoring === "window" ? "Time windows" : "Finishing order"}${s.halfPoints ? ", half points" : ""}`);

function Overview({ race, ev, go, reload }: { race: AdminRace; ev: EventView | null; go: (t: TabId) => void; reload: () => void }) {
  const nav = useNavigate();
  const [form, setForm] = useState<{ session?: SessionSummary } | null>(null);
  const now = Date.now();
  const roots = ev ? [...new Set(Object.values(ev.sessions).map((s) => s.root))].filter((r) => ev.sessions[r]?.view.settings) : [];
  const copy = (sid: string) => {
    navigator.clipboard?.writeText(`${location.origin}/attend/${sid}`).then(() => toast("Link copied.", "green"), () => toast("Could not copy the link."));
  };
  const sessions = [...race.sessions].sort((a, b) => a.startsAt - b.startsAt);
  const attend = sessions.filter((s) => ev?.sessions[s.id]?.view.settings?.attendance);
  return (
    <>
      <div className="s-panel">
        <div className="s-header">Status</div>
        <table className="s-table">
          <tbody>
            {roots.length === 0 && (
              <tr>
                <td className="is-left" style={{ width: 230 }}>Registration</td>
                <td className="is-left" style={dim}>Not set up</td>
                <td style={{ width: 120, padding: 2 }}><div className="s-grid" style={cell(1)}><button className="s-cell" onClick={() => go("registration")}>Setup</button></div></td>
              </tr>
            )}
            {roots.map((root) => {
              const v = ev!.sessions[root].view;
              const s = v.settings!;
              const d = v.counts.driver;
              const covers = roots.length > 1 ? race.sessions.filter((x) => ev!.sessions[x.id]?.root === root).sort((a, b) => a.startsAt - b.startsAt).map((x) => x.name).join(", ") : "";
              return [
                <tr key={`${root}:reg`}>
                  <td className="is-left" style={{ width: 230 }}>Registration{covers && <span style={dim}> · {covers}</span>}</td>
                  <td className="is-left">
                    <b style={{ color: v.phase === "open" ? "var(--sk-green)" : v.phase === "upcoming" ? "var(--sk-yellow)" : dim.color }}>{v.phase === "open" ? "Open" : v.phase === "upcoming" ? "Not open yet" : "Closed"}</b>{" "}
                    {v.phase === "upcoming" ? `opens ${zoneFmt.format(s.opensAt)}` : v.phase === "open" ? `closes ${zoneFmt.format(s.deadline)}` : `closed ${zoneFmt.format(s.deadline)}`}
                  </td>
                  <td style={{ width: 120, padding: 2 }}><div className="s-grid" style={cell(1)}><button className="s-cell" onClick={() => go("registration")}>Setup</button></div></td>
                </tr>,
                <tr key={`${root}:drivers`}>
                  <td className="is-left">{s.endurance ? "Cars" : "Drivers"}{covers && <span style={dim}> · {covers}</span>}</td>
                  <td className="is-left">{d.taken} accepted{d.spots >= UNLIMITED_SPOTS ? "" : ` of ${d.spots} spots`}{d.waiting > 0 ? ` · ${d.waiting} waiting` : ""}</td>
                  <td style={{ padding: 2 }}><div className="s-grid" style={cell(1)}><button className="s-cell" onClick={() => go("entries")}>Entries</button></div></td>
                </tr>,
              ];
            })}
            {attend.map((s) => {
              const st = ev!.sessions[s.id].view.settings!;
              const opens = s.startsAt - st.attendanceOpens * 60000;
              return (
                <tr key={`att:${s.id}`}>
                  <td className="is-left">Attendance link, {s.name}</td>
                  <td className="is-left">{now >= opens ? (now < s.endsAt ? "Open" : "Closed") : `Opens ${zoneFmt.format(opens)}`}</td>
                  <td style={{ padding: 2 }}><div className="s-grid" style={cell(1)}><button className="s-cell" onClick={() => copy(s.id)}>Copy link</button></div></td>
                </tr>
              );
            })}
            <tr>
              <td className="is-left">Stewards</td>
              <td className="is-left">{race.stewards.length === 0 ? <span style={dim}>None assigned</span> : `${race.stewards.length} assigned`}</td>
              <td style={{ padding: 2 }}><div className="s-grid" style={cell(1)}><button className="s-cell" onClick={() => go("settings")}>Settings</button></div></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="s-panel">
        <div className="s-header">Sessions</div>
        {sessions.length === 0 ? (
          <div className="s-empty">No sessions.</div>
        ) : (
          <table className="s-table">
            <thead>
              <tr>
                <th className="is-left">Session</th>
                <th className="is-left" style={{ width: 190 }}>Starts</th>
                <th className="is-left" style={{ width: 210 }}>Registration</th>
                <th className="is-left" style={{ width: 150 }}>Points</th>
                <th style={{ width: 170 }} />
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="is-left">{s.name}</td>
                  <td className="is-left">{zoneFmt.format(s.startsAt)}</td>
                  <td className="is-left" style={ev?.sessions[s.id] ? undefined : dim}>{sessionRegistration(ev, s, race)}</td>
                  <td className="is-left" style={pointsText(s) === "No points" ? dim : undefined}>{pointsText(s)}</td>
                  <td style={{ padding: 2 }}>
                    <div className="s-grid" style={cell(2)}>
                      <button className="s-cell" onClick={() => setForm({ session: s })}>Edit</button>
                      <button className="s-cell" onClick={() => location.assign(`/session/${s.id}/steward`)}>Steward panel</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div style={{ padding: 4 }}><button className="s-btn" style={{ width: 160 }} onClick={() => setForm({})}>Add session</button></div>
      </div>
      {form && <SessionForm race={race} session={form.session} onDone={() => { setForm(null); reload(); }} onClose={() => setForm(null)} />}
    </>
  );
}

function SessionsTab({ race, reload }: { race: AdminRace; reload: () => void }) {
  const [form, setForm] = useState<{ session?: SessionSummary } | null>(null);
  const [del, setDel] = useState<SessionSummary | null>(null);
  const sessions = [...race.sessions].sort((a, b) => a.startsAt - b.startsAt);
  return (
    <>
      <div className="s-panel">
        <div className="s-header">Sessions</div>
        {sessions.length === 0 ? (
          <div className="s-empty">No sessions.</div>
        ) : (
          <table className="s-table">
            <thead>
              <tr>
                <th className="is-left">Session</th>
                <th className="is-left" style={{ width: 110 }}>Type</th>
                <th className="is-left" style={{ width: 190 }}>Starts</th>
                <th className="is-left" style={{ width: 190 }}>Ends</th>
                <th className="is-left" style={{ width: 150 }}>Points</th>
                <th style={{ width: 150 }} />
              </tr>
            </thead>
            <tbody>
              {sessions.map((s) => (
                <tr key={s.id}>
                  <td className="is-left">{s.name}</td>
                  <td className="is-left">{TYPE_LABEL[s.type]}{s.selfTimed && <span style={dim}> · self-timed</span>}</td>
                  <td className="is-left">{zoneFmt.format(s.startsAt)}</td>
                  <td className="is-left">{zoneFmt.format(s.endsAt)}</td>
                  <td className="is-left" style={pointsText(s) === "No points" ? dim : undefined}>{pointsText(s)}</td>
                  <td style={{ padding: 2 }}>
                    <div className="s-grid" style={cell(2)}>
                      <button className="s-cell" onClick={() => setForm({ session: s })}>Edit</button>
                      <button className="s-cell s-cell--red" onClick={() => setDel(s)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div style={{ padding: 4 }}><button className="s-btn" style={{ width: 160 }} onClick={() => setForm({})}>Add session</button></div>
      </div>
      {form && <SessionForm race={race} session={form.session} onDone={() => { setForm(null); reload(); }} onClose={() => setForm(null)} />}
      {del && (
        <Dialog
          title="Delete session"
          size="s"
          onClose={() => setDel(null)}
          foot={
            <>
              <button className="s-btn" onClick={() => setDel(null)}>Cancel</button>
              <button className="s-btn" onClick={async () => { const r = await admin.deleteSession(del.id); if (!r.ok) say(r.error); setDel(null); reload(); }}>Delete</button>
            </>
          }
        >
          <div>{del.name} is deleted with its registration settings and results. This cannot be undone.</div>
        </Dialog>
      )}
    </>
  );
}

function ResultsTab({ race }: { race: AdminRace }) {
  const sessions = [...race.sessions].sort((a, b) => a.startsAt - b.startsAt);
  const [pick, setPick] = useState("");
  const [n, setN] = useState(0);
  const s = sessions.find((x) => x.id === pick) ?? currentSession(sessions, Date.now());
  if (!s) return <div className="s-panel"><div className="s-header">Results</div><div className="s-empty">No sessions.</div></div>;
  return (
    <>
      <div className="s-select">
        <select aria-label="Session" value={s.id} onChange={(e) => setPick(e.target.value)}>
          {sessions.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
        </select>
      </div>
      <ResultsEditor key={`${s.id}:${n}`} session={s} onClose={() => setN((v) => v + 1)} />
    </>
  );
}

type OwnSettings = OwnersView["settings"];
const WHO: [EntryType, string, string][] = [
  ["teams", "Teams and independent drivers", "Teams register their drivers; drivers without a team register themselves."],
  ["teams_only", "Teams only", "Teams register their drivers. No independent drivers."],
  ["independents", "Independent drivers only", "Everyone registers themselves."],
  ["custom", "Custom", "Choose who enters for each session, on the Registration tab."],
];

/** Defined at module level: a component declared inside another's render remounts on every keystroke and drops focus. */
const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <label className="s-row" style={{ alignItems: "center" }}>
    <span style={{ width: 240, flex: "none" }}>{label}</span>
    {children}
  </label>
);

function SettingsTab({ race, ev, reload }: { race: AdminRace; ev: EventView | null; reload: () => void }) {
  const nav = useNavigate();
  const [name, setName] = useState(race.name);
  const [steward, setSteward] = useState("");
  const [expires, setExpires] = useState(() => toInput(race.expiresAt));
  const [del, setDel] = useState(false);
  const [champs, setChamps] = useState<Championship[]>([]);
  const [champId, setChampId] = useState(race.championshipId);
  const [trackId, setTrackId] = useState<string | null>(race.trackId);
  const [type, setType] = useState<EntryType>(race.entryType);
  const [own, setOwn] = useState<OwnSettings | null>(null);
  const [ownSaved, setOwnSaved] = useState<OwnSettings | null>(null);
  const regs = ev ? Object.values(ev.sessions).map((v) => v.view.settings).filter((x): x is NonNullable<typeof x> => !!x) : [];
  const fmtOf = regs.find((x) => x.follows === null) ?? regs[0];
  const [endurance, setEndurance] = useState(!!fmtOf?.endurance);
  const [cars, setCars] = useState(String(fmtOf?.endurance ? fmtOf.carsPerTeam : 2));
  const [seats, setSeats] = useState(String(fmtOf?.endurance ? fmtOf.seatsPerCar : 3));
  const [lock, setLock] = useState(fmtOf?.endurance && fmtOf.pickCutoff != null ? toInput(fmtOf.pickCutoff) : "");
  const fmtSaved = { endurance: !!fmtOf?.endurance, cars: String(fmtOf?.endurance ? fmtOf.carsPerTeam : 2), seats: String(fmtOf?.endurance ? fmtOf.seatsPerCar : 3), lock: fmtOf?.endurance && fmtOf.pickCutoff != null ? toInput(fmtOf.pickCutoff) : "" };
  useEffect(() => {
    admin.championships().then(setChamps, () => setChamps([]));
    admin.owners(race.id).then((o) => { setOwn(o.settings); setOwnSaved(o.settings); }, () => {});
  }, [race.id]);
  const patch = async (p: Parameters<typeof admin.patchRace>[1]) => {
    const r = await admin.patchRace(race.id, p);
    if (!r.ok) return say(r.error);
    toast("Saved.", "green");
    reload();
  };
  const addSteward = async () => {
    if (!steward.trim()) return;
    const r = await admin.addSteward(race.id, steward.trim());
    if (!r.ok) return say(r.error);
    setSteward("");
    reload();
  };
  const at = expires ? new Date(expires).getTime() : NaN;
  const num = (v: string) => (/^\d{1,3}$/.test(v) ? Number(v) : NaN);
  const lockAt = lock ? new Date(lock).getTime() : null;
  const fmtDirty = endurance !== fmtSaved.endurance || (endurance && (cars !== fmtSaved.cars || seats !== fmtSaved.seats || lock !== fmtSaved.lock));
  const ownDirty = !!own && !!ownSaved && JSON.stringify(own) !== JSON.stringify(ownSaved);
  const dirty = name.trim() !== race.name || expires !== toInput(race.expiresAt) || champId !== race.championshipId || trackId !== race.trackId || type !== race.entryType || fmtDirty || ownDirty;
  const valid = !!name.trim() && Number.isFinite(at) && (!endurance || (num(cars) >= 1 && num(seats) >= 1));
  const saveEvent = async () => {
    const p: Parameters<typeof admin.patchRace>[1] = {};
    if (name.trim() !== race.name) p.name = name.trim();
    if (expires !== toInput(race.expiresAt)) p.expiresAt = at;
    if (champId !== race.championshipId) p.championshipId = champId;
    if (trackId !== race.trackId) p.trackId = trackId;
    if (type !== race.entryType) p.entryType = type;
    if (Object.keys(p).length) {
      const r = await admin.patchRace(race.id, p);
      if (!r.ok) return say(r.error);
    }
    if (own && ownDirty) {
      const r = await admin.setOwners(race.id, own);
      if (!r.ok) return say(r.error);
    }
    if (ev && fmtDirty) {
      const r = await setFormat(ev, { endurance, carsPerTeam: num(cars), seatsPerCar: num(seats), lock: lockAt });
      if (!r.ok) return say(r.error);
    }
    toast("Saved.", "green");
    reload();
  };
  return (
    <>
      <div className="s-panel">
        <div className="s-header">Event</div>
        <div style={{ padding: 8, display: "grid", gap: 6 }}>
          <Row label="Name">
            <input className="s-field s-fill" aria-label="Event name" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} />
          </Row>
          <Row label="Visible until">
            <input className="s-field s-fill" style={{ colorScheme: "dark" }} type="datetime-local" aria-label="Visible until" value={expires} onChange={(e) => setExpires(e.target.value)} />
          </Row>
          <Row label="Championship">
            <div className="s-select s-fill">
              <select aria-label="Championship" value={champId} onChange={(e) => setChampId(e.target.value)}>
                {champs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          </Row>
        </div>
      </div>
      <TrackSettings trackId={trackId} onPick={setTrackId} onChange={reload} />
      <div className="s-panel">
        <div className="s-header">Who enters</div>
        <div style={{ padding: 8, display: "grid", gap: 6 }}>
          {WHO.map(([id, label, text]) => (
            <label key={id} className="s-check" style={{ alignItems: "flex-start" }}>
              <input type="radio" name="entry-type" checked={type === id} onChange={() => setType(id)} />
              <span><b>{label}</b> <span className="mute">{text}</span></span>
            </label>
          ))}
        </div>
      </div>
      {own && (
        <div className="s-panel">
          <div className="s-header">Cars</div>
          <div style={{ padding: 8, display: "grid", gap: 6 }}>
            <label className="s-check" style={{ alignItems: "flex-start" }}>
              <input type="radio" name="cars" checked={!own.enabled} onChange={() => setOwn({ ...own, enabled: false })} />
              <span><b>Cars are not asked</b> <span className="mute">Teams race their own car.</span></span>
            </label>
            <label className="s-check" style={{ alignItems: "flex-start" }}>
              <input type="radio" name="cars" checked={own.enabled} onChange={() => setOwn({ ...own, enabled: true })} />
              <span><b>Entrants choose their car</b> <span className="mute">From the championship's car list. Cars are set under Championships.</span></span>
            </label>
            {own.enabled && (
              <>
                <label className="s-check" style={{ alignItems: "flex-start" }}>
                  <input type="checkbox" aria-label="Allow cars that are not in a class" checked={own.otherCars} onChange={(e) => setOwn({ ...own, otherCars: e.target.checked })} />
                  <span><b>Allow cars that aren't in a class</b> <span className="mute">Entrants can type any car. They are timed, and score no championship points.</span></span>
                </label>
                {!endurance && <Row label="Most drivers per car"><input className="s-field s-fill" inputMode="numeric" aria-label="Most drivers per car" value={String(own.maxDrivers)} onChange={(e) => setOwn({ ...own, maxDrivers: Math.min(10, Math.max(1, Number(e.target.value.replace(/\D/g, "")) || 1)) })} /></Row>}
              </>
            )}
          </div>
        </div>
      )}
      {own?.enabled && (
        <div className="s-panel">
          <div className="s-header">Insurance</div>
          <div style={{ padding: 8, display: "grid", gap: 6 }}>
            <Row label="Insurance partner"><input className="s-field s-fill" aria-label="Insurance partner" maxLength={120} value={own.partner} onChange={(e) => setOwn({ ...own, partner: e.target.value })} /></Row>
            <Row label="How to pay the insurer"><textarea className="s-field s-fill" rows={2} maxLength={1000} aria-label="Payment instructions" value={own.instructions} onChange={(e) => setOwn({ ...own, instructions: e.target.value })} /></Row>
            <table className="s-table">
              <thead><tr><th className="is-left">Car</th><th className="is-left">Class</th><th className="is-left" style={{ width: 200 }}>Insurance price</th></tr></thead>
              <tbody>
                {(champs.find((c) => c.id === champId)?.classes ?? []).flatMap((k) => k.cars.map((c) => ({ ...c, class: k.name }))).map((c) => (
                  <tr key={c.name}>
                    <td className="is-left">{c.name}</td>
                    <td className="is-left">{c.class}</td>
                    <td style={{ padding: 2 }}><input className="s-field s-fill" aria-label={`Insurance price for ${c.name}`} maxLength={30} placeholder="None" value={own.prices[c.name] ?? ""} onChange={(e) => setOwn({ ...own, prices: { ...own.prices, [c.name]: e.target.value } })} /></td>
                  </tr>
                ))}
                {own.otherCars && (
                  <tr>
                    <td className="is-left">Other cars</td>
                    <td className="is-left">Not in a class</td>
                    <td style={{ padding: 2 }}><input className="s-field s-fill" aria-label="Insurance price for cars not in a class" maxLength={30} placeholder="None" value={own.prices["*"] ?? ""} onChange={(e) => setOwn({ ...own, prices: { ...own.prices, "*": e.target.value } })} /></td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
      <div className="s-panel">
        <div className="s-header">Format</div>
        <div style={{ padding: 8, display: "grid", gap: 6 }}>
          {!ev || regs.length === 0 ? (
            <span className="mute">Turn on registration to set the format.</span>
          ) : (
            <>
              <label className="s-check"><input type="radio" name="format" checked={!endurance} onChange={() => setEndurance(false)} /><span><b>Standard</b> <span className="mute">One driver per entry.</span></span></label>
              <label className="s-check"><input type="radio" name="format" checked={endurance} onChange={() => setEndurance(true)} /><span><b>Endurance</b> <span className="mute">A car has several drivers who share a stint rota.</span></span></label>
              {endurance && (
                <>
                  <Row label="Most cars per team"><input className="s-field s-fill" inputMode="numeric" aria-label="Most cars per team" value={cars} onChange={(e) => setCars(e.target.value)} /></Row>
                  <Row label="Most drivers per car"><input className="s-field s-fill" inputMode="numeric" aria-label="Most drivers per car" value={seats} onChange={(e) => setSeats(e.target.value)} /></Row>
                  <Row label="Lineups lock (blank: first session start)"><input className="s-field s-fill" type="datetime-local" aria-label="Lineups lock" value={lock} onChange={(e) => setLock(e.target.value)} /></Row>
                </>
              )}
            </>
          )}
          {own && (
            <label className="s-check"><input type="checkbox" checked={own.numbers} onChange={(e) => setOwn({ ...own, numbers: e.target.checked })} /><span>Drivers paste their number in chat (for events with cars that have no driver number)</span></label>
          )}
        </div>
      </div>
      <div className="s-panel">
        <div className="s-header">Stewards</div>
        {race.stewards.length === 0 ? (
          <div className="s-empty">No stewards assigned.</div>
        ) : (
          <table className="s-table">
            <tbody>
              {race.stewards.map((s) => (
                <tr key={s.id}>
                  <td className="is-left">{s.username}</td>
                  <td style={{ width: 120, padding: 2 }}>
                    <div className="s-grid" style={cell(1)}>
                      <button className="s-cell s-cell--red" onClick={async () => { await admin.removeSteward(race.id, s.id); reload(); }}>Remove</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div className="s-row" style={{ padding: 4 }}>
          <input className="s-field s-fill" placeholder="Roblox username" aria-label="Steward username" value={steward} onChange={(e) => setSteward(e.target.value)} onKeyDown={(e) => e.key === "Enter" && addSteward()} />
          <button className="s-btn pri" style={{ width: 120 }} disabled={!steward.trim()} onClick={addSteward}>Add steward</button>
        </div>
      </div>
      <div className="s-panel">
        <div className="s-header">Archive</div>
        <div className="s-row" style={{ padding: 4 }}>
          <button className="s-btn" style={{ width: 160 }} onClick={() => patch({ status: race.status === "archived" ? "active" : "archived" })}>{race.status === "archived" ? "Restore event" : "Archive event"}</button>
          {race.status === "archived" && <button className="s-btn s-cell--red" style={{ width: 160 }} onClick={() => setDel(true)}>Delete event</button>}
        </div>
      </div>
      <div className="s-row" style={{ justifyContent: "flex-end", alignItems: "center" }}>
        {dirty && <span className="mute" style={{ flex: 1 }}>Unsaved changes</span>}
        <button className="s-btn pri" style={{ width: 160 }} disabled={!dirty || !valid} onClick={saveEvent}>Save</button>
      </div>
      {del && (
        <Dialog
          title="Delete event"
          size="s"
          onClose={() => setDel(false)}
          foot={
            <>
              <button className="s-btn" onClick={() => setDel(false)}>Cancel</button>
              <button
                className="s-btn"
                onClick={async () => {
                  const r = await admin.deleteRace(race.id);
                  if (!r.ok) return say(r.error);
                  toast("Event deleted.", "green");
                  nav("/admin");
                }}
              >
                Delete
              </button>
            </>
          }
        >
          <div>{race.name} is deleted for good, with its sessions, registrations and results. This cannot be undone.</div>
        </Dialog>
      )}
    </>
  );
}

const toInput = (ms: number) => new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
