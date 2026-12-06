import { useEffect, useState } from "react";
import type { AdminRace, SessionSummary, SessionType } from "../../shared/types";
import { admin, registrationApi } from "../api";
import { Dialog } from "../ui";
import type { EventView } from "../../shared/registration";
import { fromLocalInput, say, toLocalInput } from "./common";
import { setSessionEntry } from "./regPatch";

/** Add or edit one session: the only dialog the Sessions tab opens. */
export function SessionForm({ race, session, onDone, onClose }: { race: AdminRace; session?: SessionSummary; onDone: () => void; onClose: () => void }) {
  const last = race.sessions[race.sessions.length - 1];
  const [type, setType] = useState<SessionType>(session?.type ?? "practice");
  const [name, setName] = useState(session?.name ?? "");
  const [start, setStart] = useState(() => toLocalInput(session?.startsAt ?? Math.max(Date.now(), last?.endsAt ?? 0)));
  const [selfTimed, setSelfTimed] = useState(session?.selfTimed ?? false);
  // Teams time themselves only where teams can take part: hidden once registration says no session of the event takes teams.
  const [teamsAllowed, setTeamsAllowed] = useState<boolean | null>(null);
  const [evv, setEvv] = useState<EventView | null>(null);
  const [who, setWho] = useState<"event" | "teams" | "independents">("event");
  useEffect(() => {
    registrationApi.event(race.id).then(
      (e) => {
        setEvv(e);
        const st = session ? e.sessions[session.id]?.view.settings : null;
        if (st) setWho(st.teams === false ? "independents" : st.independents ? "event" : "teams");
        const all = Object.values(e.sessions).map((v) => v.view.settings).filter((s) => !!s);
        setTeamsAllowed(all.length === 0 || all.some((s) => s!.teams !== false));
      },
      () => setTeamsAllowed(true),
    );
  }, [race.id]);
  const [end, setEnd] = useState(() => toLocalInput(session?.endsAt ?? Math.max(Date.now(), last?.endsAt ?? 0) + 3600_000));
  const [champ, setChamp] = useState(session?.championship ?? false);
  const [half, setHalf] = useState(session?.halfPoints ?? false);
  const [scoring, setScoring] = useState<"position" | "window">(session?.scoring ?? "position");
  const [grid, setGrid] = useState<string>(session?.qualifyingSession ?? "auto");
  const [win, setWin] = useState(session?.windowMs != null ? String(session.windowMs / 1000) : "");
  const winMs = win.trim() ? Math.round(Number(win.replace(",", ".")) * 1000) : null;
  const winOk = winMs == null || (Number.isFinite(winMs) && winMs >= 1 && winMs <= 600000);
  const startsAt = fromLocalInput(start);
  const endsAt = fromLocalInput(end);
  const ok = Number.isFinite(startsAt) && Number.isFinite(endsAt) && endsAt > startsAt && winOk;
  const save = async () => {
    if (!ok) return;
    const ch = { championship: type !== "practice" && champ, halfPoints: half, scoring, windowMs: scoring === "window" ? winMs : null };
    const r = session
      ? await admin.patchSession(session.id, { name: name.trim() || session.name, type, startsAt, endsAt, selfTimed: type === "practice" && selfTimed && teamsAllowed !== false, qualifyingSession: grid === "auto" ? null : grid, ...ch })
      : await admin.createSession(race.id, { name: name.trim(), type, startsAt, endsAt, selfTimed: type === "practice" && selfTimed && teamsAllowed !== false, ...ch });
    if (!r.ok) return say(r.error);
    if (session && evv && race.entryType === "teams" && evv.sessions[session.id]?.view.settings) {
      const e = await setSessionEntry(evv, session.id, who, true);
      if (!e.ok) return say(e.error);
    }
    onDone();
  };
  return (
    <Dialog
      title={session ? "Edit session" : "Add session"}
      size="l"
      onClose={onClose}
      foot={
        <>
          <button className="r-btn" onClick={onClose}>Cancel</button>
          <button className="r-btn pri" disabled={!ok} onClick={save}>Save</button>
        </>
      }
    >
      <div className="r-form-field">
        <span className="r-label">Type</span>
        <div className="r-select">
          <select aria-label="Type" value={type} onChange={(e) => setType(e.target.value as SessionType)}>
            <option value="practice">Practice</option>
            <option value="timed">Time trial</option>
            <option value="race">Race</option>
          </select>
        </div>
      </div>
      {session && evv?.sessions[session.id]?.view.settings && race.entryType === "teams" && (
        <div className="r-form-field">
          <span className="r-label">Who can enter</span>
          <div className="r-select">
            <select aria-label="Who can enter" value={who} onChange={(e) => setWho(e.target.value as "event" | "teams" | "independents")}>
              <option value="event">Same as event (teams and independent drivers)</option>
              <option value="teams">Teams only</option>
              <option value="independents">Independent drivers only</option>
            </select>
          </div>
        </div>
      )}
      {type === "practice" && teamsAllowed === true && (
        <label className="r-check">
          <input type="checkbox" checked={selfTimed} onChange={(e) => setSelfTimed(e.target.checked)} />
          <span>Self-timed by teams</span>
        </label>
      )}
      <div className="r-form-field">
        <span className="r-label">Name</span>
        <input className="r-field" aria-label="Name" maxLength={60} placeholder={session ? session.name : "Automatic"} value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="r-row">
        <div className="r-form-field r-fill">
          <span className="r-label">Start</span>
          <input className="r-field" style={{ colorScheme: "dark" }} type="datetime-local" aria-label="Start" value={start} onChange={(e) => setStart(e.target.value)} />
        </div>
        <div className="r-form-field r-fill">
          <span className="r-label">End</span>
          <input className="r-field" style={{ colorScheme: "dark" }} type="datetime-local" aria-label="End" value={end} onChange={(e) => setEnd(e.target.value)} />
        </div>
      </div>
      {type === "race" && session && (
        <div className="r-form-field">
          <span className="r-label">Starting grid from</span>
          <div className="r-select">
            <select aria-label="Starting grid from" value={grid} onChange={(e) => setGrid(e.target.value)}>
              <option value="auto">Automatic (latest time trial before this race)</option>
              <option value="none">No starting grid</option>
              {race.sessions.filter((o) => o.id !== session.id).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          </div>
        </div>
      )}
      {type !== "practice" && (
        <>
          <label className="r-check">
            <input type="checkbox" checked={champ} onChange={(e) => setChamp(e.target.checked)} />
            <span>Championship event</span>
          </label>
          {champ && (
            <div className="r-row">
              <div className="r-form-field r-fill">
                <span className="r-label">Points by</span>
                <div className="r-select">
                  <select aria-label="Points by" value={scoring} onChange={(e) => setScoring(e.target.value as "position" | "window")}>
                    <option value="position">Finishing order</option>
                    <option value="window">Time windows</option>
                  </select>
                </div>
              </div>
              {scoring === "window" && (
                <div className="r-form-field" style={{ width: 130 }}>
                  <span className="r-label">Window (s)</span>
                  <input className="r-field" inputMode="decimal" aria-label="Window in seconds" placeholder="Default" value={win} onChange={(e) => setWin(e.target.value)} />
                </div>
              )}
              <label className="r-check" style={{ alignSelf: "flex-end", minHeight: 24 }}>
                <input type="checkbox" checked={half} onChange={(e) => setHalf(e.target.checked)} />
                <span>Half points</span>
              </label>
            </div>
          )}
        </>
      )}
    </Dialog>
  );
}
