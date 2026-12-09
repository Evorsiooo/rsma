import { useEffect, useMemo, useRef, useState } from "react";
import { startSignIn } from "./access";
import { useNavigate, useParams } from "react-router-dom";
import { carText, classify, fmtPenalty, fmtTime, releasable, type Flag, type RadioMsg, type Run } from "../shared/race";
import { fmtClock } from "../shared/sessions";
import type { SessionInfo } from "../shared/types";
import { addPitWindow, addPlanDriver, api, reportYellow, withdrawYellow, askDriver, moveOwnCar, removePitWindow, removePlanDriver, sendTeamRadio, teamDriver, teamNoteCmd, teamRunCmd, teamTiming } from "./api";
import { CarDrivers, carTitle } from "./car";
import { Lcd } from "./Lcd";
import { useMe } from "./me";
import { NotFound } from "./NotFound";
import { SessionSelect } from "./SessionSelect";
import { Topbar } from "./Shell";
import { TimingTable } from "./TimingTable";
import { GuardButton } from "./kit/Guard";
import { Dialog, sessionCountdown, toast, useClock, useNow } from "./ui";
import { useRaceLive } from "./useRaceLive";
import { TeamYellows, useTrack } from "./YellowFlags";
import { AttributeDialog, EditInfoDialog, NotesDialog, SetTimeDialog } from "./steward/Dialogs";
import { FinishWatch } from "./FinishWatch";
import { useRadioTTS } from "./AudioSettings";
import { SettingsButton, SettingsDialog } from "./SettingsDialog";
import { startBeeps } from "./audio";
import type { Command } from "../shared/commands";

const FLAG_WORD: Record<Flag, string> = { green: "GREEN", yellow: "YELLOW", red: "RED" };
const ERRORS: Record<string, string> = {
  race_ended: "This race has ended.",
  invalid: "Invalid value.",
  already_yellow: "That segment is already yellow.",
  too_many: "Too many windows.",
  not_found: "Not found.",
  no_queue: "No queued car in your team.",
  not_running: "No car of your team is running.",
  not_self_timed: "This session is timed by the stewards.",
  forbidden: "You are not in this team.",
  not_started: "The session has not started.",
  session_ended: "The session has ended.",
  race_timing_off: "Timing is off for races.",
  too_soon: "Lap just recorded.",
  has_laps: "Laps are recorded, so this car stays on long run.",
  unauthorized: "Sign in again.",
  already_queued: "That driver is already in the queue or on stage.",
  car_busy: "The car of every queued driver already has a driver on stage.",
  not_queued: "That driver is not queued.",
  swap_long_run: "Swap needs a long run. Stop a quali run at the line instead.",
};
const TONES = ["green", "yellow", "teal", "magenta"] as const;
const mmss = (ms: number) => {
  const t = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(t / 60)).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
};
const hhmm = (t: number) => new Date(t).toLocaleTimeString("en-GB");

function SessionClockLcd({ session, offset }: { session: SessionInfo["session"]; offset: number }) {
  const now = useClock(offset);
  const cd = sessionCountdown(session, now);
  return (
    <>
      <div className="r-header">{cd.header}</div>
      <div className="r-module__well">
        <Lcd value={cd.lcd} h={cd.lcd.length > 5 ? 28 : 36} label="Time to session end" />
      </div>
    </>
  );
}

/** Team panel: the steward panel's layout for one team, with all cars' timing, the team radio and pit windows. */
export function TeamPage() {
  const { id = "", teamId = "" } = useParams();
  const { me } = useMe();
  const team = me?.teams.find((t) => t.id === teamId);
  const [info, setInfo] = useState<SessionInfo | null | undefined>(undefined);

  useEffect(() => {
    api.session(id).then(setInfo, () => setInfo(null));
  }, [id]);

  if (info === null) return <NotFound />;
  if (!me)
    return (
      <div className="r-screen">
        <div className="r-dialog">
          <div className="r-header">Sign in</div>
          <div className="r-dialog__foot">
            <button className="r-btn r-btn--advance r-fill" onClick={() => startSignIn()}>
              <span>Sign in</span>
            </button>
          </div>
        </div>
      </div>
    );
  if (!team) return <NotFound />;
  if (!info) return <div className="r-screen" />;
  return <Panel sessionId={id} info={info} team={team} />;
}

function Panel({ sessionId, info, team }: { sessionId: string; info: SessionInfo; team: { id: string; name: string } }) {
  const { race, session } = info;
  const nav = useNavigate();
  const { state, live, offset } = useRaceLive(sessionId, "auth");
  const now = useNow(offset, true);
  const track = useTrack(race.trackId);
  const [selId, setSelId] = useState<string | null>(null);
  const [sort, setSort] = useState<"fastest" | "last">("fastest");
  const runById = useMemo(() => new Map(state?.runs.map((r) => [r.id, r])), [state?.runs]);
  const teamRuns = useMemo(() => new Set(state?.runs.filter((r) => r.team === team.id).map((r) => r.id)), [state?.runs, team.id]);
  const teamRadio = useMemo(() => {
    if (!state) return [];
    return state.radio.filter((m) => {
      if (m.to === "all") return true;
      if (m.to === "team" && m.team === team.id) return true;
      if (m.to === "stewards" && m.team === team.id) return true;
      if (Array.isArray(m.to)) return m.team === team.id || m.to.some((id) => teamRuns.has(id));
      return false;
    });
  }, [state?.radio, team.id, teamRuns]);

  const audio = useRadioTTS({
    radio: teamRadio,
    formatSay: (m) => {
      const targetDriver = Array.isArray(m.to)
        ? m.to.map((id) => runById.get(id)?.name).filter(Boolean).join(", ")
        : undefined;
      const prefix = targetDriver ? `${targetDriver}: ` : "";
      if (m.say) return `${prefix}${m.say}`;
      if (m.to === "stewards") return `${m.from} to stewards: ${m.text}`;
      return `${prefix}${m.text}`;
    },
  });

  const beeped = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (!state) return;
    if (!beeped.current) {
      beeped.current = new Set(state.runs.filter((r) => r.startedAt != null).map((r) => r.id));
      return;
    }
    const s = beeped.current;
    if (audio.audioOn) {
      for (const r of state.runs) {
        if (r.startedAt == null || s.has(r.id)) continue;
        s.add(r.id);
        if (r.team !== team.id) continue;
        const goIn = (r.startedAt - offset - Date.now()) / 1000;
        if (goIn > 0) startBeeps(goIn);
      }
    } else {
      for (const r of state.runs) {
        if (r.startedAt != null) s.add(r.id);
      }
    }
  }, [state, audio.audioOn, team.id, offset]);

  const [text, setText] = useState("");
  const [toStewards, setToStewards] = useState(false);
  const [asking, setAsking] = useState(false);
  const [dialog, setDialog] = useState<null | { kind: "dnf" | "attribute" | "setTime" | "notes" | "editInfo"; runId: string }>(null);
  const logRef = useRef<HTMLDivElement>(null);

  const lengthMs = session.endsAt - session.startsAt;
  const step = lengthMs > 2 * 3600_000 ? 5 : 1; // minutes
  const stepMs = step * 60_000;
  const [lane, setLane] = useState<"pit" | "drivers">("pit");
  const [carPick, setCarPick] = useState<string | null>(null);
  const [planFrom, setPlanFrom] = useState(0);
  const [planDriver, setPlanDriver] = useState("");
  const [from, setFrom] = useState(stepMs * 5);
  const [to, setTo] = useState(stepMs * 10);
  const fromMs = Math.min(from, Math.max(0, lengthMs - stepMs));
  const toMs = Math.min(Math.max(to, fromMs + stepMs), lengthMs);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [teamRadio.length]);

  const rows = useMemo(() => {
    if (!state) return [];
    const ranked = classify(state.runs);
    if (sort === "fastest") return ranked;
    const started = ranked.filter((r) => r.startedAt != null).sort((a, b) => b.startedAt! - a.startedAt!);
    return [...started, ...ranked.filter((r) => r.startedAt == null)];
  }, [state, sort]);
  if (!state) return <div className="r-screen" />;

  const queued = state.runs.filter((r) => r.status === "queued");
  const onTrack = state.runs.filter((r) => r.status === "onstage");
  const sel = selId ? state.runs.find((r) => r.id === selId) : undefined;
  const bestFinal = rows.reduce<number | undefined>((m, r) => (r.finalMs != null && (m == null || r.finalMs < m) ? r.finalMs : m), undefined);
  const counting = onTrack.filter((r) => r.startedAt! > now);
  const nextMine = queued.findIndex((r) => r.team === team.id);
  const nextCar = releasable(state.runs, team.id);
  // Steward-timed: the team waits behind every car queued ahead of its own, one release per cadence. Self-timed: the team releases its own cars, so only one cadence counts.
  const releaseAt = nextMine < 0 || !state.lastReleaseAt ? null : state.lastReleaseAt + (session.selfTimed ? 1 : nextMine + 1) * state.cadenceSec * 1000;
  const mineOnTrack = onTrack.filter((r) => r.team === team.id).length;
  const mineQueued = queued.filter((r) => r.team === team.id).length;
  const drivers = [...new Set(state.runs.filter((r) => r.team === team.id).map((r) => r.name))];
  const selNotes = sel ? state.notes.filter((n) => n.team === team.id && n.driver.toLowerCase() === sel.name.toLowerCase()) : [];
  const dialogRun = dialog ? state.runs.find((r) => r.id === dialog.runId) : undefined;
  const modeText = (r: Run) => (r.team !== team.id ? "" : r.mode === "long" ? `Long run${r.laps?.length ? ` (${r.laps.length})` : ""}` : "Quali");
  const ownQueue = queued.filter((r) => r.team === team.id);
  const selOwnIdx = sel && sel.status === "queued" && sel.team === team.id ? ownQueue.indexOf(sel) : -1;
  const hasActiveRun = sel ? state.runs.some((r) => r.name.toLowerCase() === sel.name.toLowerCase() && (r.status === "queued" || r.status === "onstage")) : false;
  // Endurance: the team's cars, each with the drivers staged for it. The lane and its controls work on one car at a time.
  const cars = new Map<string, { id: string; label: string; drivers: string[] }>();
  for (const r of state.runs) {
    if (r.team !== team.id || !r.entry) continue;
    const c = cars.get(r.entry) ?? { id: r.entry, label: [r.number ? `#${r.number}` : "", carText(r)].filter(Boolean).join(" "), drivers: [] };
    if (!c.drivers.includes(r.name)) c.drivers.push(r.name);
    cars.set(r.entry, c);
  }
  const endurance = cars.size > 0;
  const curCar = (sel?.entry && cars.get(sel.entry)) || (carPick && cars.get(carPick)) || [...cars.values()][0];
  const windows = state.pitWindows.filter((w) => w.team === team.id && (!endurance || !w.entry || w.entry === curCar?.id));
  const plan = endurance ? state.plan.filter((p) => p.team === team.id && p.entry === curCar?.id) : [];
  const tone = (name: string) => TONES[Math.max(0, curCar?.drivers.indexOf(name) ?? 0) % TONES.length];
  const planAt = Math.min(planFrom, Math.max(0, lengthMs - stepMs));
  const planWho = curCar?.drivers.includes(planDriver) ? planDriver : (curCar?.drivers[0] ?? "");
  const carQueue = sel?.entry ? state.runs.filter((r) => r.entry === sel.entry && r.status === "queued") : [];
  const carOnTrack = sel?.entry ? state.runs.find((r) => r.entry === sel.entry && r.status === "onstage" && r.startedAt != null && r.startedAt <= now) : undefined;
  const elapsed = now - session.startsAt;
  // Graduation under the timeline: about five labelled marks, on round minutes.
  const tickStep = [5, 10, 15, 30, 60, 120, 180, 360, 720, 1440, 2880, 10080, 43200, 525600].find((m) => lengthMs / (m * 60_000) <= 5) ?? 525600;
  const tickLabel = (ms: number) => (tickStep >= 1440 ? `${ms / 86_400_000}d` : tickStep >= 360 ? `${ms / 3_600_000}h` : `${ms / 60_000}`);
  const ticks = Array.from({ length: Math.floor(lengthMs / (tickStep * 60_000)) + 1 }, (_, k) => k * tickStep * 60_000);
  const pct = (ms: number) => `${(Math.min(Math.max(ms, 0), lengthMs) / lengthMs) * 100}%`;

  const line = (m: RadioMsg) => {
    const tone = m.tone ?? (m.to === "stewards" ? "teal" : undefined);
    const targetDriver = Array.isArray(m.to)
      ? m.to.map((id) => runById.get(id)?.name).filter(Boolean).join(", ")
      : undefined;
    const who =
      m.to === "stewards"
        ? `${m.from} to stewards`
        : m.to === "team"
          ? `${m.from} to team`
          : targetDriver
            ? `${m.from} to ${targetDriver}`
            : m.from;
    return (
      <div className={`r-log__line${tone ? ` is-${tone}` : ""}`} key={m.id}>
        {hhmm(m.at)} {who}: {m.text}
      </div>
    );
  };
  const transmit = async () => {
    const t = text.trim();
    if (!t) return;
    const err = await sendTeamRadio(sessionId, team.id, t, toStewards ? "stewards" : "team");
    if (err) toast(ERRORS[err] ?? "Message not sent.");
    else setText("");
  };
  const addWindow = async () => {
    const err = await addPitWindow(sessionId, team.id, fromMs, toMs, endurance ? curCar?.id : undefined);
    if (err) toast(ERRORS[err] ?? "Window not added.");
  };
  const timing = async (action: "go" | "finish", runId?: string) => {
    const err = await teamTiming(sessionId, team.id, action, runId);
    if (err) toast(ERRORS[err] ?? "Command failed.");
  };
  const send = async (cmd: Command) => {
    const err = await teamRunCmd(sessionId, team.id, cmd);
    if (err) toast(ERRORS[err] ?? "Command failed.");
    return !err;
  };
  const sendNote = async (cmd: Command) => {
    const err = await teamNoteCmd(sessionId, team.id, cmd);
    if (err) toast(ERRORS[err] ?? "Note not saved.");
    return !err;
  };
  const moveCar = async (runId: string, dir: -1 | 1) => {
    const err = await moveOwnCar(sessionId, team.id, runId, dir);
    if (err) toast(ERRORS[err] ?? "Not moved.");
  };
  const addDriver = async () => {
    if (!curCar || !planWho) return;
    const err = await addPlanDriver(sessionId, team.id, curCar.id, planWho, planAt);
    if (err) toast(ERRORS[err] ?? "Driver not added.");
  };
  const delDriver = async (pid: string) => {
    const err = await removePlanDriver(sessionId, team.id, pid);
    if (err) toast(ERRORS[err] ?? "Driver not removed.");
  };
  const driverCmd = async (action: "next" | "swap", runId: string) => {
    const err = await teamDriver(sessionId, team.id, action, runId);
    if (err) toast(ERRORS[err] ?? "Command failed.");
  };
  const delWindow = async (wid: string) => {
    const err = await removePitWindow(sessionId, team.id, wid);
    if (err) toast(ERRORS[err] ?? "Window not removed.");
  };

  return (
    <div className="page">
      <Topbar end={<SettingsButton onClick={() => audio.setSettingsOpen(true)} />}>
        <span className="r-text">{team.name}</span>
        <span className="r-text r-text--dim r-topbar__title">{race.name}{race.championship ? ` · ${race.championship}` : ""}</span>
        <SessionSelect sessions={race.sessions} current={session.id} suffix={`/team/${team.id}`} width={180} />
        {live ? <div className="r-lamp r-lamp--fixed" title="Connected to the race">LIVE</div> : <div className="r-lamp r-lamp--fixed r-lamp--red is-blink" title="Not connected">OFF</div>}
      </Topbar>
      <div className={`r-shell${track ? " r-shell--map" : ""}`}>
          {track && <div className="r-shell__corner">
              <TeamYellows part="map"
                track={track}
                state={state}
                team={team.id}
                disabled={race.ended}
                report={async (seg, clear) => {
                  const err = await reportYellow(sessionId, team.id, seg, sel ? (sel.number ? `#${sel.number}` : sel.name) : undefined, clear);
                  if (err) toast(ERRORS[err] ?? "Report not sent.");
                }}
                withdraw={async (rid) => {
                  const err = await withdrawYellow(sessionId, team.id, rid);
                  if (err) toast(ERRORS[err] ?? "Report not withdrawn.");
                }}
              />
          </div>}
          <div className="r-shell__strip">
        <div className="r-strip">
          <div className="r-module" style={{ width: 190 }}>
            <SessionClockLcd session={session} offset={offset} />
          </div>
          <div className="r-module" style={{ width: 160 }}>
            <div className="r-header">Next release</div>
            <div className="r-module__well">
              <Lcd value={releaseAt == null ? "--:--" : mmss(Math.max(0, releaseAt - now))} h={36} label="Time to team's next release" />
            </div>
          </div>
          <div className="r-module" style={{ width: 96 }}>
            <div className="r-header">On track</div>
            <div className="r-module__well"><Lcd value={String(mineOnTrack)} h={32} ghost={1} label="Team cars on track" /></div>
          </div>
          <div className="r-module" style={{ width: 96 }}>
            <div className="r-header">Queued</div>
            <div className="r-module__well"><Lcd value={String(mineQueued)} h={32} ghost={1} label="Team cars queued" /></div>
          </div>
          <FinishWatch rows={rows} now={now} mine={(r) => r.team === team.id} />
        </div>

        <div className="r-row" style={{ height: 42, flex: "none" }}>
          {session.selfTimed && (
            <button className="r-btn r-btn--advance" style={{ width: 112 }} disabled={!nextCar || race.ended || now < session.startsAt || now >= session.endsAt} onClick={() => timing("go")}>
              <span>Go</span>
            </button>
          )}
          <div className={`r-plate is-${state.flag}`} style={{ width: 120 }}>{FLAG_WORD[state.flag]}</div>
          <div className="r-plate r-fill">
            {counting.length > 0 ? Math.ceil((counting[0].startedAt! - now) / 1000) : session.selfTimed && nextCar ? [nextCar.name, nextCar.number ? `#${nextCar.number}` : "", nextCar.plate].filter(Boolean).join("  ") : ""}
          </div>
          {session.selfTimed && (
            <button className="r-btn r-btn--advance" style={{ width: 150 }} disabled={race.ended || now < session.startsAt} onClick={() => timing("finish")}>
              <span>Stop</span>
            </button>
          )}
        </div>
                      <div className="r-popanchor" style={{ flex: "none" }}>
              <div className="r-actionbar">
                {sel && sel.team === team.id && !race.ended ? (
                  <>
                    {sel.entry && session.selfTimed && (
                      <button className="r-cell" disabled={!carOnTrack || carQueue.length === 0} onClick={() => driverCmd("swap", carQueue[0].id)}>Swap driver</button>
                    )}
                    {session.selfTimed && sel.status === "queued" && (
                      <>
                        <button className="r-cell" disabled={selOwnIdx === 0} onClick={() => moveCar(sel.id, -1)}>Up</button>
                        <button className="r-cell" disabled={selOwnIdx === ownQueue.length - 1} onClick={() => moveCar(sel.id, 1)}>Down</button>
                      </>
                    )}
                    {session.selfTimed && sel.status === "onstage" && (
                      <>
                        {sel.mode === "long" && <button className="r-cell" disabled={sel.startedAt! > now} onClick={() => timing("finish", sel.id)}>Finish</button>}
                        <button className="r-cell" disabled={sel.startedAt! > now} onClick={() => setDialog({ kind: "attribute", runId: sel.id })}>Attribute time</button>
                        {sel.mode === "long" && <button className="r-cell" disabled={sel.startedAt! > now} onClick={() => send({ type: "lap", runId: sel.id })}>Lap</button>}
                      </>
                    )}
                    {session.selfTimed && sel.status === "dnf" && sel.startedAt != null && <button className="r-cell" onClick={() => send({ type: "undnf", runId: sel.id })}>Undo DNF</button>}
                    {session.selfTimed && sel.status === "finished" && sel.startedAt != null && <button className="r-cell" onClick={() => send({ type: "unattribute", runId: sel.id })}>Remove time</button>}
                    {session.selfTimed && (sel.status === "finished" || sel.status === "dnf") && (
                      <button className="r-cell" disabled={hasActiveRun} onClick={() => send({ type: "queueAgain", runId: sel.id })}>Queue again</button>
                    )}
                    {session.selfTimed && (sel.status === "queued" || sel.status === "onstage") && (
                      <button className="r-cell" aria-pressed={sel.mode === "long"} disabled={!!sel.laps?.length && sel.mode === "long"} onClick={() => send({ type: "setMode", runId: sel.id, mode: sel.mode === "long" ? "quali" : "long" })}>
                        {sel.mode === "long" ? "Long run" : "Quali"}
                      </button>
                    )}
                    {session.selfTimed && !sel.entry && <button className="r-cell" onClick={() => setDialog({ kind: "editInfo", runId: sel.id })}>Edit info</button>}
                    {session.selfTimed && <button className="r-cell" onClick={() => setDialog({ kind: "setTime", runId: sel.id })}>Set time</button>}
                    <button className="r-cell" onClick={() => setDialog({ kind: "notes", runId: sel.id })}>{selNotes.length ? `Notes (${selNotes.length})` : "Notes"}</button>
                    <div className="r-actionbar__end">
                      {session.selfTimed && sel.status === "onstage" && (
                        <GuardButton className="r-cell is-danger" confirmLabel="Confirm DNF" onConfirm={() => send({ type: "dnf", runId: sel.id })}>DNF</GuardButton>
                      )}
                    </div>
                  </>
                ) : (
                  <span className="r-actionbar__empty">Select one of your cars</span>
                )}
              </div>
            </div>
          </div>
          <div className="r-shell__side">
            {track && (
              <TeamYellows part="list"
                track={track}
                state={state}
                team={team.id}
                disabled={race.ended}
                report={async (seg, clear) => {
                  const err = await reportYellow(sessionId, team.id, seg, sel ? (sel.number ? `#${sel.number}` : sel.name) : undefined, clear);
                  if (err) toast(ERRORS[err] ?? "Report not sent.");
                }}
                withdraw={async (rid) => {
                  const err = await withdrawYellow(sessionId, team.id, rid);
                  if (err) toast(ERRORS[err] ?? "Report not withdrawn.");
                }}
              />
            )}
            {session.selfTimed && (
              <>
                <div className="r-section"><span>Release every</span></div>
                <div className="r-stepper r-stepper--sm">
                  <button className="r-cell" aria-label="Less" disabled={race.ended} onClick={() => send({ type: "cadence", sec: Math.max(5, state.cadenceSec - 5) })}>-</button>
                  <div className="r-readout r-fill">{state.cadenceSec}s</div>
                  <button className="r-cell" aria-label="More" disabled={race.ended} onClick={() => send({ type: "cadence", sec: Math.min(600, state.cadenceSec + 5) })}>+</button>
                </div>
                <div className="r-grid" style={{ ["--cols" as string]: 4 }}>
                  {[15, 30, 45, 60].map((p) => (
                    <button key={p} className="r-btn r-btn--sm" aria-pressed={state.cadenceSec === p} disabled={race.ended} onClick={() => send({ type: "cadence", sec: p })}>
                      {p}
                    </button>
                  ))}
                </div>
              </>
            )}
            <div className="r-section"><span>{endurance ? "Pit windows and drivers, min" : "Pit window, min"}</span></div>
            {endurance && cars.size > 1 && (
              <div className="r-row" style={{ alignItems: "center" }}>
                <span className="r-text" style={{ width: 90 }}>Car</span>
                <div className="r-select r-fill">
                  <select aria-label="Car" value={curCar?.id} onChange={(e) => setCarPick(e.target.value)}>
                    {[...cars.values()].map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                </div>
              </div>
            )}
            <div className={`r-timeline${endurance ? " r-timeline--drivers" : ""}`} aria-label="Pit windows">
              {plan.map((p, i) => (
                <div className={`r-timeline__driver is-${tone(p.driver)}`} key={p.id} style={{ ["--from" as string]: pct(p.fromMs), ["--len" as string]: pct((plan[i + 1]?.fromMs ?? lengthMs) - p.fromMs) }}>
                  {p.driver}
                </div>
              ))}
              {windows.map((w) => (
                <div className="r-timeline__window" key={w.id} style={{ ["--from" as string]: pct(w.fromMs), ["--len" as string]: pct(w.toMs - w.fromMs) }} />
              ))}
              {elapsed >= 0 && elapsed <= lengthMs && <div className="r-timeline__now" style={{ ["--at" as string]: pct(elapsed) }} />}
            </div>
            <div className="r-scale" aria-hidden="true">
              {ticks.map((t) => (
                <span key={t} className="r-scale__tick" style={{ left: pct(t) }}>
                  {tickLabel(t)}
                </span>
              ))}
            </div>
            {endurance && (
              <div className="r-grid" style={{ ["--cols" as string]: 2 }}>
                <button className="r-btn r-btn--sm" aria-pressed={lane === "pit"} onClick={() => setLane("pit")}>Pit window</button>
                <button className="r-btn r-btn--sm" aria-pressed={lane === "drivers"} onClick={() => setLane("drivers")}>Who drives</button>
              </div>
            )}
            {endurance && lane === "drivers" ? (
              <>
                <div className="r-row" style={{ alignItems: "center" }}>
                  <span className="r-text" style={{ width: 90 }}>Driver</span>
                  <div className="r-select r-fill">
                    <select aria-label="Driver" value={planWho} onChange={(e) => setPlanDriver(e.target.value)}>
                      {curCar?.drivers.map((d) => (
                        <option key={d} value={d}>{d}</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="r-row" style={{ alignItems: "center" }}>
                  <span className="r-text" style={{ width: 90 }}>From</span>
                  <div className="r-stepper r-stepper--sm r-fill">
                    <button className="r-cell" aria-label="Starts earlier" disabled={planAt <= 0} onClick={() => setPlanFrom(Math.max(0, planAt - stepMs))}>-</button>
                    <div className="r-readout r-fill">{fmtClock(planAt)}</div>
                    <button className="r-cell" aria-label="Starts later" disabled={planAt + stepMs >= lengthMs} onClick={() => setPlanFrom(planAt + stepMs)}>+</button>
                  </div>
                </div>
                <button className="r-btn r-btn--sm" disabled={race.ended || !planWho} onClick={addDriver}>Add driver</button>
                {plan.length > 0 && (
                  <div className="r-stack" style={{ gap: 2 }}>
                    {plan.map((p) => (
                      <div className="r-row" style={{ alignItems: "center", gap: 4 }} key={p.id}>
                        <span className="r-text r-fill" style={{ color: `var(--r-${tone(p.driver)})` }}>{fmtClock(p.fromMs)} {p.driver}</span>
                        <button className="r-cell r-cell--wide r-cell--red" style={{ height: 19 }} disabled={race.ended} onClick={() => delDriver(p.id)}>Remove</button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            ) : (
              <>
            <div className="r-row" style={{ alignItems: "center" }}>
              <span className="r-text" style={{ width: 90 }}>Opens at</span>
              <div className="r-stepper r-stepper--sm r-fill">
                <button className="r-cell" aria-label="Opens earlier" disabled={fromMs <= 0} onClick={() => setFrom(Math.max(0, fromMs - stepMs))}>-</button>
                <div className="r-readout r-fill">{fmtClock(fromMs)}</div>
                <button className="r-cell" aria-label="Opens later" disabled={fromMs + stepMs >= lengthMs} onClick={() => { setFrom(fromMs + stepMs); if (toMs <= fromMs + stepMs) setTo(fromMs + 2 * stepMs); }}>+</button>
              </div>
            </div>
            <div className="r-row" style={{ alignItems: "center" }}>
              <span className="r-text" style={{ width: 90 }}>Closes at</span>
              <div className="r-stepper r-stepper--sm r-fill">
                <button className="r-cell" aria-label="Closes earlier" disabled={toMs - stepMs <= fromMs} onClick={() => setTo(toMs - stepMs)}>-</button>
                <div className="r-readout r-fill">{fmtClock(toMs)}</div>
                <button className="r-cell" aria-label="Closes later" disabled={toMs + stepMs > lengthMs} onClick={() => setTo(toMs + stepMs)}>+</button>
              </div>
            </div>
            <button className="r-btn r-btn--sm" disabled={race.ended || toMs <= fromMs} onClick={addWindow}>Add window</button>
            {windows.length > 0 && (
              <div className="r-stack" style={{ gap: 2 }}>
                {windows.map((w) => (
                  <div className="r-row" style={{ alignItems: "center", gap: 4 }} key={w.id}>
                    <span className="r-text r-fill" style={{ color: "var(--r-yellow)" }}>{fmtClock(w.fromMs)} to {fmtClock(w.toMs)}</span>
                    <button className="r-cell r-cell--wide r-cell--red" style={{ height: 19 }} disabled={race.ended} onClick={() => delWindow(w.id)}>Remove</button>
                  </div>
                ))}
              </div>
            )}
              </>
            )}
            <div className="r-section"><span>Sort</span></div>
            <div className="r-grid" style={{ ["--cols" as string]: 2 }}>
              <button className="r-btn r-btn--sm" aria-pressed={sort === "fastest"} onClick={() => setSort("fastest")}>Fastest</button>
              <button className="r-btn r-btn--sm" aria-pressed={sort === "last"} onClick={() => setSort("last")}>Last run</button>
            </div>
          </div>
        <div className="r-shell__main">
        {race.ended && <div className="r-banner is-red" style={{ flex: "none" }}>Race ended.</div>}
        {session.type === "race" && !race.ended && <div className="r-banner is-teal" style={{ flex: "none" }}>Race timing is not available. Races are run separately.</div>}
        <div className="r-row" style={{ flex: "1 1 0", minHeight: 0 }}>
          <div className="r-stack r-fill">
            <div className="r-panel r-fill r-flexwrap">
              <TimingTable
                rows={rows}
                now={now}
                selId={selId}
                onSelect={setSelId}
                bestFinal={bestFinal}
                classes={race.classes}
                mine={(r) => r.team === team.id}
                modeLabel={session.selfTimed ? modeText : undefined}
                onRadio={state?.onRadio}
                nextId={state ? releasable(state.runs, team.id)?.id : undefined}
              />
            </div>

            <div className="r-row" style={{ height: endurance ? "clamp(190px, 30vh, 340px)" : "clamp(200px, 36vh, 300px)", flex: "none" }}>
              <div className="r-panel r-fill">
                <div className="r-header">Race log</div>
                <div className="r-log r-log--wrap" ref={logRef} style={{ flex: "1 1 0", minHeight: 0 }}>
                  {teamRadio.map(line)}
                </div>
                <div className="r-header">Team message</div>
                <input className="r-field" style={{ width: "100%" }} aria-label="Team message" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && transmit()} />
                <div className="r-grid" style={{ ["--cols" as string]: 4 }}>
                  <button className={`r-cell${!toStewards ? " is-on" : ""}`} aria-pressed={!toStewards} onClick={() => setToStewards(false)}>Team</button>
                  <button className={`r-cell${toStewards ? " is-on" : ""}`} aria-pressed={toStewards} onClick={() => setToStewards(true)}>Stewards</button>
                  <button className="r-cell" disabled={race.ended || drivers.length === 0} onClick={() => setAsking(true)}>Driver</button>
                  <button className="r-cell" disabled={!text.trim() || race.ended} onClick={transmit}>Transmit</button>
                </div>
              </div>

              {sel && (sel.entry || sel.laps?.length || selNotes.length) ? (
              <div className="r-panel" style={{ width: 300 }}>
                <div className="r-header">Car details</div>
                <div className="r-log" style={{ flex: "1 1 0", minHeight: 0 }}>
                  {sel && <CarDrivers runs={state.runs} sel={sel} />}
                  {sel?.laps?.map((l, i) => (
                    <div className={`r-log__line${l === Math.min(...sel.laps!) ? " is-magenta" : ""}`} key={`l${i}`}>Lap {i + 1} {fmtTime(l)}</div>
                  ))}
                  {selNotes.map((n) => (
                    <div className="r-log__line is-dim" key={n.id}>{n.text}</div>
                  ))}
                </div>
                {sel?.entry && sel.team === team.id && !race.ended && carQueue.length > 0 && (
                  <>
                    <div className="r-section"><span>Next driver</span></div>
                    <div className="r-grid" style={{ ["--cols" as string]: Math.min(carQueue.length, 3) }}>
                      {/* The buttons keep a fixed order (by name); the next driver is the pressed one. */}
                      {[...carQueue].sort((x, y) => x.name.localeCompare(y.name)).map((r) => (
                        <button key={r.id} className={`r-cell${r.id === carQueue[0].id ? " is-on" : ""}`} aria-pressed={r.id === carQueue[0].id} onClick={() => driverCmd("next", r.id)}>{r.name}</button>
                      ))}
                    </div>
                  </>
                )}
              </div>
              ) : null}
            </div>
          </div>
        </div>
        </div>
      </div>
      {dialog?.kind === "notes" && dialogRun && <NotesDialog run={dialogRun} notes={state.notes} team={team.id} onClose={() => setDialog(null)} send={sendNote} />}
      {dialog?.kind === "attribute" && dialogRun && <AttributeDialog run={dialogRun} state={state} team={team.id} onClose={() => setDialog(null)} send={send} />}
      {dialog?.kind === "editInfo" && dialogRun && <EditInfoDialog run={dialogRun} team={team.id} onClose={() => setDialog(null)} send={send} />}
      {dialog?.kind === "setTime" && dialogRun && <SetTimeDialog run={dialogRun} team={team.id} onClose={() => setDialog(null)} send={send} />}
      {asking && <AskDialog sessionId={sessionId} teamId={team.id} drivers={drivers} onClose={() => setAsking(false)} />}
      {audio.settingsOpen && (
        <SettingsDialog
          aiAllowed={audio.aiAllowed}
          onClose={() => audio.setSettingsOpen(false)}
          audioOn={audio.audioOn}
          onEnable={audio.enable}
          onDisable={audio.disable}
          vol={audio.vol}
          setVol={audio.setVol}
          engine={audio.engine}
          setEngine={audio.setEngine}
          voices={audio.voices}
          voiceURI={audio.voiceURI}
          setVoiceURI={audio.setVoiceURI}
          aiVoice={audio.aiVoice}
          setAiVoice={audio.setAiVoice}
          ai={audio.ai}
          say={audio.say}
          showBeeps={true}
          onTestBeeps={() => startBeeps(3)}
        />
      )}
    </div>
  );
}

/** Ask a driver a question: Yes/No, or up to four options. The driver answers with one tap. */
function AskDialog({ sessionId, teamId, drivers, onClose }: { sessionId: string; teamId: string; drivers: string[]; onClose: () => void }) {
  const [driver, setDriver] = useState(drivers[0] ?? "");
  const [text, setText] = useState("");
  const [custom, setCustom] = useState(false);
  const [opts, setOpts] = useState(["", "", "", ""]);
  const filled = opts.map((o) => o.trim()).filter(Boolean);
  const ok = !!driver && !!text.trim() && (!custom || filled.length >= 2);
  const send = async () => {
    const err = await askDriver(sessionId, teamId, driver, text.trim(), custom ? filled : undefined);
    if (err) return toast(ERRORS[err] ?? "Question not sent.");
    onClose();
  };
  return (
    <Dialog
      title="Driver"
      size="l"
      onClose={onClose}
      foot={
        <>
          <button className="r-btn" onClick={onClose}>Cancel</button>
          <button className="r-btn" disabled={!ok} onClick={send}>Send</button>
        </>
      }
    >
      <div className="r-form-field">
        <span className="r-label">Driver</span>
        <div className="r-select">
          <select aria-label="Driver" value={driver} onChange={(e) => setDriver(e.target.value)}>
            {drivers.map((d) => (
              <option key={d} value={d}>{d}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="r-form-field">
        <span className="r-label">Question</span>
        <input className="r-field" aria-label="Question" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} />
      </div>
      <div className="r-grid" style={{ ["--cols" as string]: 2 }}>
        <button className="r-btn" aria-pressed={!custom} onClick={() => setCustom(false)}>Yes / No</button>
        <button className="r-btn" aria-pressed={custom} onClick={() => setCustom(true)}>Options</button>
      </div>
      {custom &&
        opts.map((o, i) => (
          <input
            key={i}
            className="r-field"
            aria-label={`Option ${i + 1}`}
            placeholder={`Option ${i + 1}`}
            maxLength={40}
            value={o}
            onChange={(e) => setOpts(opts.map((x, k) => (k === i ? e.target.value : x)))}
          />
        ))}
    </Dialog>
  );
}
