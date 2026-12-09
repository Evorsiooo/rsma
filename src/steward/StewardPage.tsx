import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { Command } from "../../shared/commands";
import { classify, fmtPenalty, fmtTime, releasable, type Flag, type Run } from "../../shared/race";
import type { SessionInfo, Team } from "../../shared/types";
import { api, raceAccess, sendCommand } from "../api";
import { Lcd } from "../Lcd";
import { TimingTable } from "../TimingTable";
import { useMe } from "../me";
import { NotFound } from "../NotFound";
import { GuardButton } from "../kit/Guard";
import { Topbar } from "../Shell";
import { SessionSelect } from "../SessionSelect";
import { Dialog, fmtLive, sessionCountdown, toast, useClock, useNow } from "../ui";
import { useRaceLive } from "../useRaceLive";
import { AssignDialog, AttributeDialog, ConfirmDelete, ConfirmReset, NotesDialog, PenaltyDialog, RecipientsDialog, EditInfoDialog, SetTimeDialog, TeamsDialog } from "./Dialogs";
import { FinishWatch } from "../FinishWatch";
import { useRadioTTS } from "../AudioSettings";
import { SettingsButton, SettingsDialog } from "../SettingsDialog";
import { startBeeps } from "../audio";
import { CarDrivers, carTitle } from "../car";
import { StewardYellows, useTrack } from "../YellowFlags";

const ERRORS: Record<string, string> = {
  not_queued: "Only queued drivers can be removed.",
  not_running: "That car is not running.",
  not_found: "Not found. The state may have changed.",
  no_queue: "The queue is empty.",
  invalid: "Invalid value.",
  too_soon: "Lap just recorded.",
  has_laps: "Laps are recorded, so this car stays on long run.",
  forbidden: "You are not a steward of this race.",
  unauthorized: "Sign in again.",
  race_ended: "This race has ended.",
  race_timing_off: "Timing is off for races.",
  self_timed: "The teams time this session.",
  staging_off: "Staging is off for this session.",
  not_finished: "Only finished or DNF runs can be deleted.",
  already_queued: "That driver is already in the queue or on stage.",
  car_busy: "Every queued driver's car already has a driver on stage.",
  number_taken: "Another car of this event has that number.",
};

type DialogState =
  | null
  | { kind: "reset" }
  | { kind: "stage" }
  | { kind: "recipients" }
  | { kind: "teams" }
  | { kind: "notes"; runId: string }
  | { kind: "penalty"; runId: string }
  | { kind: "dnf"; runId: string }
  | { kind: "delete"; runId: string }
  | { kind: "attribute"; runId: string }
  | { kind: "setTime"; runId: string }
  | { kind: "editInfo"; runId: string }
  | { kind: "assign"; ts: number };

const PRESETS = [15, 30, 45, 60];

export function StewardPage() {
  const { id = "" } = useParams();
  const { me, setMe } = useMe();
  const nav = useNavigate();
  const [info, setInfo] = useState<SessionInfo | null | undefined>(undefined);
  const [access, setAccess] = useState<boolean | null>(null);

  useEffect(() => {
    api.session(id).then(setInfo, () => setInfo(null));
  }, [id]);
  useEffect(() => {
    setAccess(null);
    if (me) raceAccess(id).then((a) => setAccess(a.steward), () => setAccess(false));
  }, [id, me]);

  if (info === null) return <NotFound />;
  if (!me) {
    return (
      <div className="r-screen">
        <div className="r-dialog">
          <div className="r-header">Sign in</div>
          <div className="r-dialog__foot">
            <button className="r-btn r-btn--advance r-fill" onClick={() => location.assign("/api/auth/roblox/login")}>
              <span>Sign in with Roblox</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (access === false) {
    return (
      <div className="r-screen">
        <div className="r-dialog">
          <div className="r-header">Access denied</div>
          <div className="r-dialog__body r-dialog__body--center">
            <div className="r-plate is-red" style={{ width: "100%", height: 56, fontSize: 32 }}>403</div>
            <div>You are not a steward of this race.</div>
          </div>
          <div className="r-dialog__foot">
            <button className="r-btn" onClick={() => nav("/")}>Home</button>
            <button
              className="r-btn"
              onClick={async () => {
                await api.logout();
                setMe(null);
              }}
            >
              Sign out
            </button>
          </div>
        </div>
      </div>
    );
  }
  if (!access || !info) return <div className="r-screen" />;
  return <Panel raceId={id} info={info} />;
}

/** Countdown to the end of the session (or its start), on an LCD like the other timers. */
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

const FLAG_WORD: Record<Flag, string> = { green: "GREEN", yellow: "YELLOW", red: "RED" };

function Panel({ raceId, info }: { raceId: string; info: SessionInfo }) {
  const { race, session } = info;
  const nav = useNavigate();
  const { state, live, offset } = useRaceLive(raceId, true);
  const [dialog, setDialog] = useState<DialogState>(null);
  const [selId, setSelId] = useState<string | null>(null);
  const [num, setNum] = useState("");
  const [to, setTo] = useState<string[] | "all">("all");
  const [teamTo, setTeamTo] = useState<string[] | null>(null);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [plate, setPlate] = useState("");
  const [number, setNumber] = useState("");
  const [teams, setTeams] = useState<Team[]>([]);
  const [teamId, setTeamId] = useState("");
  const [sort, setSort] = useState<"fastest" | "last">("fastest");
  const runById = useMemo(() => new Map(state?.runs.map((r) => [r.id, r])), [state?.runs]);
  const audio = useRadioTTS({
    radio: state?.radio,
    formatSay: (m) => {
      const targetDriver = Array.isArray(m.to)
        ? m.to.map((id) => runById.get(id)?.name).filter(Boolean).join(", ")
        : undefined;
      const prefix = targetDriver ? `${targetDriver}: ` : "";
      if (m.say) return `${prefix}${m.say}`;
      if (m.to === "stewards") return `${m.teamName ?? m.from} to stewards: ${m.text}`;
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
        // Only beep when stewards are timing (when not self-timed)
        if (session.selfTimed) continue;
        const goIn = (r.startedAt - offset - Date.now()) / 1000;
        if (goIn > 0) startBeeps(goIn);
      }
    } else {
      for (const r of state.runs) {
        if (r.startedAt != null) s.add(r.id);
      }
    }
  }, [state, audio.audioOn, session.selfTimed, offset]);
  useEffect(() => {
    api.teams(session.id).then(setTeams, () => {});
  }, [session.id]);
  const closeDialog = () => setDialog(null);
  const track = useTrack(race.trackId);
  const now = useNow(offset, !!state && (state.runs.some((r) => r.status === "onstage") || !!state.lastReleaseAt));

  const send = async (cmd: Command) => {
    const err = await sendCommand(raceId, cmd);
    if (err) toast(ERRORS[err] ?? "Command failed.");
    return !err;
  };

  const logRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [state?.log.length]);

  const rows = useMemo(() => {
    if (!state) return [];
    const ranked = classify(state.runs);
    if (sort === "fastest") return ranked;
    // Last run: most recently started first, queued drivers after in entry order.
    const started = ranked.filter((r) => r.startedAt != null).sort((a, b) => b.startedAt! - a.startedAt!);
    return [...started, ...ranked.filter((r) => r.startedAt == null)];
  }, [state, sort]);
  if (!state) return <div className="r-screen" />;

  const queued = state.runs.filter((r) => r.status === "queued");
  const onTrack = state.runs.filter((r) => r.status === "onstage");
  const byId = (id: string) => state.runs.find((r) => r.id === id);
  const next = releasable(state.runs);
  const counting = onTrack.filter((r) => r.startedAt! > now);
  const releaseLeft = state.lastReleaseAt ? Math.max(0, state.lastReleaseAt + state.cadenceSec * 1000 - now) : null;
  const sel = selId ? byId(selId) : undefined;
  const selNotes = sel ? state.notes.filter((n) => n.driver.toLowerCase() === sel.name.toLowerCase()) : [];
  const bestFinal = rows.reduce<number | undefined>((m, r) => (r.finalMs != null && (m == null || r.finalMs < m) ? r.finalMs : m), undefined);
  const selIndex = sel ? queued.indexOf(sel) : -1;
  const hasActiveRun = sel ? state.runs.some((r) => r.name.toLowerCase() === sel.name.toLowerCase() && (r.status === "queued" || r.status === "onstage")) : false;
  const radioTarget = to === "all" ? "all" : to.filter((i) => byId(i));
  const teamTarget = teamTo ? teams.filter((t) => teamTo.includes(t.id)) : null;
  const canTransmit = text.trim() !== "" && (teamTarget ? teamTarget.length > 0 : radioTarget === "all" || radioTarget.length > 0);
  const dialogRun = dialog && "runId" in dialog ? byId(dialog.runId) : undefined;
  const modeText = (r: Run) => (r.mode === "long" ? `Long run${r.laps?.length ? ` (${r.laps.length})` : ""}` : "Quali");
  const fmtMMSS = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, "0")}:${String(Math.floor((ms % 60000) / 1000)).padStart(2, "0")}`;

  const transmit = async () => {
    if (!canTransmit) return;
    const cmd: Command = teamTarget ? { type: "radioTeams", teams: teamTarget, text } : { type: "radio", to: radioTarget, text };
    if (await send(cmd)) setText("");
  };
  const stage = async () => {
    if (!name.trim() || (!plate.trim() && !number.trim())) return;
    const team = teams.find((t) => t.id === teamId);
    if (await send({ type: "add", name, plate, number, team })) {
      setName("");
      setPlate("");
      setNumber("");
    }
  };

  /** A number typed in the Topbar: the car it belongs to is picked out in the table and its driver is the one now driving. */
  const focusNumber = async () => {
    const n = Number(num);
    if (!num || !Number.isInteger(n)) return;
    let run = rows.find((r) => r.number === num);
    if (!run) {
      try {
        const { username } = await api.driverNumber(session.id, n);
        run = rows.find((r) => r.name.toLowerCase() === username.toLowerCase());
        if (!run) return toast(`${username} is not in this session.`);
      } catch {
        return toast(`No driver has number ${num}.`);
      }
    }
    setSelId(run.id);
    setNum("");
  };

  return (
    <div className="page">
      <Topbar end={<SettingsButton onClick={() => audio.setSettingsOpen(true)} />}>
        <span className="r-text r-text--dim r-topbar__title">{race.name}{race.championship ? ` · ${race.championship}` : ""}</span>
        <SessionSelect sessions={race.sessions} current={session.id} suffix="/steward" width={180} />
        {live ? <div className="r-lamp r-lamp--fixed" title="Connected to the race">LIVE</div> : <div className="r-lamp r-lamp--fixed r-lamp--red is-blink" title="Not connected">OFF</div>}
      </Topbar>
      <div className={`r-shell${track ? " r-shell--map" : ""}`}>
          {track && <div className="r-shell__corner"><StewardYellows track={track} state={state} now={now} disabled={race.ended} send={send} /></div>}
          <div className="r-shell__strip">
        <div className="r-strip">
          <div className="r-module" style={{ width: 190 }}>
            <SessionClockLcd session={session} offset={offset} />
          </div>
          {!session.selfTimed && (
            <div className="r-module" style={{ width: 160 }}>
              <div className="r-header">Next release</div>
              <div className="r-module__well">
                <Lcd value={releaseLeft == null ? "--:--" : fmtMMSS(releaseLeft)} h={36} label="Time to next release" />
              </div>
            </div>
          )}
          <div className="r-module" style={{ width: 96 }}>
            <div className="r-header">On track</div>
            <div className="r-module__well"><Lcd value={String(onTrack.length)} h={32} ghost={1} label="Cars on track" /></div>
          </div>
          <div className="r-module" style={{ width: 96 }}>
            <div className="r-header">Queued</div>
            <div className="r-module__well"><Lcd value={String(queued.length)} h={32} ghost={1} label="Cars queued" /></div>
          </div>
          <FinishWatch
            rows={rows}
            now={now}
            extra={state.pending.map((ts) => (
              <div className="r-row" style={{ alignItems: "center", gap: 4 }} key={ts}>
                <span className="r-text r-fill" style={{ paddingLeft: 4 }}>{new Date(ts).toLocaleTimeString("en-GB")}</span>
                <button className="r-cell r-cell--wide" style={{ height: 19 }} onClick={() => setDialog({ kind: "assign", ts })}>Assign</button>
                <button className="r-cell r-cell--wide" style={{ height: 19 }} onClick={() => send({ type: "discard", ts })}>Discard</button>
              </div>
            ))}
          />
        </div>

        <div className="r-row" style={{ height: 42, flex: "none" }}>
          {!session.selfTimed && session.type !== "race" && (
            <button className="r-btn r-btn--advance" style={{ width: 112 }} disabled={!next} onClick={() => send({ type: "go" })}>
              <span>Go</span>
            </button>
          )}
          <div className={`r-plate is-${state.flag}`} style={{ width: 120 }}>{FLAG_WORD[state.flag]}</div>
          <div className="r-grid" style={{ ["--cols" as string]: 3, width: 250, alignSelf: "center" }} role="group" aria-label="Flag">
            {(["green", "yellow", "red"] as Flag[]).map((f) => (
              <button key={f} className="r-btn r-btn--sm" aria-pressed={state.flag === f} onClick={() => state.flag !== f && send({ type: "flag", flag: f })}>
                {f}
              </button>
            ))}
          </div>
          <div className="r-plate r-fill">
            {counting.length > 0 ? Math.ceil((counting[0].startedAt! - now) / 1000) : next ? [next.name, next.number ? `#${next.number}` : "", next.plate].filter(Boolean).join("  ") : ""}
          </div>
          {!session.selfTimed && session.type !== "race" && (
            <button className="r-btn r-btn--advance" style={{ width: 170 }} onClick={() => send({ type: "finish" })}>
              <span>Stop</span>
            </button>
          )}
        </div>
                      <div className="r-popanchor" style={{ flex: "none" }}>
              <div className="r-actionbar">
                <button className="r-cell r-cell--sm" style={{ width: 28 }} aria-label={sort === "fastest" ? "Sorted by fastest time. Sort by last run" : "Sorted by last run. Sort by fastest time"} title={sort === "fastest" ? "Sorted by fastest time. Click to sort by last run" : "Sorted by last run. Click to sort by fastest time"} onClick={() => setSort(sort === "fastest" ? "last" : "fastest")}>
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor" aria-hidden="true" style={{ display: "block", margin: "auto" }}>{sort === "fastest" ? <path d="M5 0h2v9h3L6 12 2 9h3z" /> : <path d="M5 12h2V3h3L6 0 2 3h3z" />}</svg>
                </button>
                <input
                  className="r-field"
                  style={{ width: 130 }}
                  inputMode="numeric"
                  aria-label="Find car by driver number"
                  placeholder="Find car no."
                  value={num}
                  onChange={(e) => setNum(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  onKeyDown={(e) => e.key === "Enter" && focusNumber()}
                />
                <button className="r-cell" onClick={() => setDialog({ kind: "stage" })}>Stage</button>
                {sel ? (
                  <>
                    {sel.status === "queued" && (
                      <>
                        <button className="r-cell" disabled={selIndex === 0} onClick={() => send({ type: "move", runId: sel.id, dir: -1 })}>Up</button>
                        <button className="r-cell" disabled={selIndex === queued.length - 1} onClick={() => send({ type: "move", runId: sel.id, dir: 1 })}>Down</button>
                      </>
                    )}
                    {sel.status === "onstage" && (
                      <>
                        <button className="r-cell" disabled={sel.startedAt! > now} onClick={() => send({ type: "finish", runId: sel.id })}>Finish</button>
                        <button className="r-cell" disabled={sel.startedAt! > now} onClick={() => setDialog({ kind: "attribute", runId: sel.id })}>Attribute time</button>
                        {sel.mode === "long" && <button className="r-cell" disabled={sel.startedAt! > now} onClick={() => send({ type: "lap", runId: sel.id })}>Lap</button>}
                      </>
                    )}
                    {(sel.status === "onstage" || sel.status === "finished") && (
                      <span className="r-popanchor" style={{ display: "inline-flex" }}>
                        <button className="r-cell" aria-pressed={dialog?.kind === "penalty"} onClick={() => setDialog({ kind: "penalty", runId: sel.id })}>Penalty</button>
                        {dialog?.kind === "penalty" && dialogRun && <PenaltyDialog pop run={dialogRun} state={state} onClose={closeDialog} send={send} />}
                      </span>
                    )}
                    {sel.status === "dnf" && sel.startedAt != null && <button className="r-cell" onClick={() => send({ type: "undnf", runId: sel.id })}>Undo DNF</button>}
                    {sel.status === "finished" && sel.startedAt != null && <button className="r-cell" onClick={() => send({ type: "unattribute", runId: sel.id })}>Remove time</button>}
                    {!session.selfTimed && (sel.status === "finished" || sel.status === "dnf") && (
                      <button className="r-cell" disabled={hasActiveRun} onClick={() => send({ type: "queueAgain", runId: sel.id })}>Queue again</button>
                    )}
                    {(sel.status === "queued" || sel.status === "onstage") && (
                      <button className="r-cell" aria-pressed={sel.mode === "long"} disabled={!!sel.laps?.length && sel.mode === "long"} onClick={() => send({ type: "setMode", runId: sel.id, mode: sel.mode === "long" ? "quali" : "long" })}>
                        {sel.mode === "long" ? "Long run" : "Quali"}
                      </button>
                    )}
                    <button className="r-cell" onClick={() => setDialog({ kind: "editInfo", runId: sel.id })}>Edit info</button>
                    <button className="r-cell" onClick={() => setDialog({ kind: "setTime", runId: sel.id })}>Set time</button>
                    <button className="r-cell" onClick={() => setDialog({ kind: "notes", runId: sel.id })}>{selNotes.length ? `Notes (${selNotes.length})` : "Notes"}</button>
                    <div className="r-actionbar__end">
                      {sel.status === "queued" && <button className="r-cell is-danger" onClick={() => send({ type: "remove", runId: sel.id })}>Remove</button>}
                      {sel.status === "onstage" && (
                        <GuardButton className="r-cell is-danger" confirmLabel="Confirm DNF" onConfirm={() => send({ type: "dnf", runId: sel.id })}>DNF</GuardButton>
                      )}
                      {(sel.status === "finished" || sel.status === "dnf") && <button className="r-cell is-danger" onClick={() => setDialog({ kind: "delete", runId: sel.id })}>Delete run</button>}
                    </div>
                  </>
                ) : (
                  <span className="r-actionbar__empty">Select a car</span>
                )}
              </div>
            </div>
          </div>
          <div className="r-shell__side">
            {!session.selfTimed && (
              <>
                <div className="r-section"><span>Release every</span></div>
                <div className="r-row">
                  <div className="r-stepper r-stepper--sm r-fill">
                    <button className="r-cell" aria-label="Less" onClick={() => send({ type: "cadence", sec: Math.max(5, state.cadenceSec - 5) })}>-</button>
                    <div className="r-readout r-fill">{state.cadenceSec}s</div>
                    <button className="r-cell" aria-label="More" onClick={() => send({ type: "cadence", sec: Math.min(600, state.cadenceSec + 5) })}>+</button>
                  </div>
                </div>
                <div className="r-grid" style={{ ["--cols" as string]: 4 }}>
                  {PRESETS.map((p) => (
                    <button key={p} className="r-btn r-btn--sm" aria-pressed={state.cadenceSec === p} onClick={() => send({ type: "cadence", sec: p })}>
                      {p}
                    </button>
                  ))}
                </div>
              </>
            )}
              <div className="r-panel r-shell__fill">
                <div className="r-header">Race log</div>
                <div className="r-log r-log--wrap" ref={logRef} style={{ flex: "1 1 0", minHeight: 0 }}>
                  {state.log.map((l, i) => (
                    <div className={`r-log__line${l.tone ? ` is-${l.tone}` : ""}`} key={i}>
                      {new Date(l.at).toLocaleTimeString("en-GB")} {l.actor}: {l.text}
                    </div>
                  ))}
                </div>
                <div className="r-header">{`Radio message to ${teamTo ? `${teamTarget?.length ?? 0} team${teamTarget?.length === 1 ? "" : "s"}` : to === "all" ? "everyone" : `${radioTarget.length} driver${radioTarget.length === 1 ? "" : "s"}`}`}</div>
                <input className="r-field" style={{ width: "100%" }} aria-label="Radio message" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === "Enter" && transmit()} />
                <div className="r-grid" style={{ ["--cols" as string]: 4 }}>
                  <button className={`r-cell${!teamTo && to === "all" ? " is-on" : ""}`} aria-pressed={!teamTo && to === "all"} onClick={() => { setTo("all"); setTeamTo(null); }}>Global</button>
                  <button className={`r-cell${!teamTo && to !== "all" ? " is-on" : ""}`} aria-pressed={!teamTo && to !== "all"} onClick={() => setDialog({ kind: "recipients" })}>
                    {to === "all" || teamTo ? "Drivers" : `Drivers (${radioTarget.length})`}
                  </button>
                  {!race.teamsOff && <button className={`r-cell${teamTo ? " is-on" : ""}`} aria-pressed={!!teamTo} onClick={() => setDialog({ kind: "teams" })}>
                    {teamTo ? `Teams (${teamTarget?.length ?? 0})` : "Teams"}
                  </button>}
                  <button className="r-cell" disabled={!canTransmit} onClick={transmit}>Transmit</button>
                </div>
              </div>
          </div>
        <div className="r-shell__main">
        {race.ended && <div className="r-banner is-red" style={{ flex: "none" }}>Race ended. Commands are disabled.</div>}
        {session.type === "race" && !race.ended && <div className="r-banner is-teal" style={{ flex: "none" }}>Race timing is not available. Races are run separately.</div>}
        <div className="r-row" style={{ flex: "1 1 0", minHeight: 0 }}>
          <div className="r-stack r-fill">
            <div className="r-panel r-fill r-flexwrap">
              <TimingTable rows={rows} now={now} selId={selId} onSelect={setSelId} bestFinal={bestFinal} modeLabel={rows.some((r) => r.mode === "long") ? modeText : undefined} onRadio={state.onRadio} nextId={releasable(state.runs)?.id} classes={race.classes} noTeams={race.teamsOff} />
            </div>

            <div className="r-row" style={{ height: 120, flex: "none" }}>


              {sel && (sel.entry || sel.laps?.length || selNotes.length) ? (
              <div className="r-panel" style={{ width: 300 }}>
                <div className="r-header">Car details</div>
                <div className="r-log" style={{ flex: "1 1 0", minHeight: 0 }}>
                  <CarDrivers runs={state.runs} sel={sel} />
                  {sel?.laps?.map((l, i) => (
                    <div className={`r-log__line${l === Math.min(...sel.laps!) ? " is-magenta" : ""}`} key={`l${i}`}>Lap {i + 1} {fmtTime(l)}</div>
                  ))}
                  {selNotes.map((n) => (
                    <div className={`r-log__line ${n.team ? "is-teal" : "is-dim"}`} key={n.id}>{n.team ? `${n.teamName ?? "Team"}: ` : ""}{n.text}</div>
                  ))}
                </div>
              </div>
              ) : null}
            </div>
          </div>
        </div>
        </div>
      </div>

      {dialog?.kind === "stage" && (
        <Dialog
          title="Stage"
          size="s"
          onClose={closeDialog}
          foot={
            <>
              <button className="r-btn is-danger" onClick={() => setDialog({ kind: "reset" })}>Reset stage</button>
              <button className="r-btn" onClick={closeDialog}>Close</button>
            </>
          }
        >
          {session.staging ? (
            <div className="r-stack">
                <input className="r-field" placeholder="Driver" aria-label="Driver name" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && stage()} />
                {!race.teamsOff && <div className="r-select">
                  <select aria-label="Team" value={teamId} onChange={(e) => setTeamId(e.target.value)}>
                    <option value="">Independent</option>
                    {teams.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </select>
                </div>}
                <div className="r-row">
                  <input className="r-field r-fill" placeholder="Plate" aria-label="Plate" value={plate} onChange={(e) => setPlate(e.target.value)} onKeyDown={(e) => e.key === "Enter" && stage()} />
                  <input className="r-field" style={{ width: 64 }} placeholder="No" aria-label="Driver number" maxLength={4} value={number} onChange={(e) => setNumber(e.target.value)} onKeyDown={(e) => e.key === "Enter" && stage()} />
                  <button className="r-btn" style={{ width: 90 }} disabled={!name.trim() || (!plate.trim() && !number.trim())} onClick={stage}>Stage</button>
                </div>
            </div>
          ) : (
            <div className="r-text r-text--dim">This session does not take staged cars.</div>
          )}
        </Dialog>
      )}
      {dialog?.kind === "reset" && <ConfirmReset onClose={closeDialog} send={send} />}
      {dialog?.kind === "attribute" && dialogRun && <AttributeDialog run={dialogRun} state={state} onClose={closeDialog} send={send} />}
      {dialog?.kind === "editInfo" && dialogRun && <EditInfoDialog run={dialogRun} onClose={closeDialog} send={send} />}
      {dialog?.kind === "setTime" && dialogRun && <SetTimeDialog run={dialogRun} onClose={closeDialog} send={send} />}
      {dialog?.kind === "delete" && dialogRun && <ConfirmDelete run={dialogRun} onClose={closeDialog} send={send} />}
      {dialog?.kind === "recipients" && (
        <RecipientsDialog
          runs={state.runs}
          selected={to === "all" ? [] : to}
          onClose={closeDialog}
          onConfirm={(ids) => {
            setTo(ids);
            setTeamTo(null);
            closeDialog();
          }}
        />
      )}
      {dialog?.kind === "teams" && (
        <TeamsDialog
          teams={teams}
          selected={teamTo ?? []}
          onClose={closeDialog}
          onConfirm={(ids) => {
            setTeamTo(ids);
            closeDialog();
          }}
        />
      )}
      {dialog?.kind === "notes" && dialogRun && <NotesDialog run={dialogRun} notes={state.notes} onClose={closeDialog} send={send} />}
      {dialog?.kind === "assign" && (
        <AssignDialog ts={dialog.ts} cars={onTrack.filter((r: Run) => r.startedAt! <= dialog.ts)} onClose={closeDialog} send={send} />
      )}
      {audio.settingsOpen && (
        <SettingsDialog
          rules={{ state, send }}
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
