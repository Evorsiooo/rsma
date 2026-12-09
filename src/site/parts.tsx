import { useState, type ReactNode } from "react";
import { classOf, type ChampClass } from "../../shared/championships";
import { Link } from "react-router-dom";
import type { Flag, Row } from "../../shared/race";
import { carText, fmtPenalty, fmtTime, foldCars } from "../../shared/race";
import { fmtPoints } from "../../shared/standings";
import { useBootSteps, type BootData } from "../Boot";

/** Module box: slanted blue title on a pale rule. `right` is small text or buttons at the end of the title bar. */
export function Box({ title, right, children, className }: { title: ReactNode; right?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={`box${className ? ` ${className}` : ""}`}>
      <div className="bh">
        <h3>{title}</h3>
        {right != null && <span className="r">{right}</span>}
      </div>
      {children}
    </div>
  );
}

/** The page title strip: the event's name, with its status and actions at the right end. One per page. */
export function Title({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return (
    <div className="title">
      <h1>{children}</h1>
      {end != null && <span className="end">{end}</span>}
    </div>
  );
}

/** A status word in bold, green (good), yellow (waiting) or red (refused). */
export function Tone({ tone, children }: { tone?: "green" | "yellow" | "red"; children: ReactNode }) {
  return <b className={tone ? `tone-${tone}` : undefined}>{children}</b>;
}

/** Box body. `flush` for tables (scrolls sideways on narrow screens), `top` adds a dotted rule above. */
export function Bd({ flush, top, bar, style, children }: { flush?: boolean; top?: boolean; bar?: boolean; style?: React.CSSProperties; children: ReactNode }) {
  return (
    <div className={`bd${flush ? " flush" : ""}${top ? " top" : ""}${bar ? " bar" : ""}`} style={style}>
      {children}
    </div>
  );
}

/** Lines of the loading box. */
const STEP_TEXT = { wait: "...", ok: "OK", fail: "Failed" } as const;

/** The website's loading box, shown while the first data loads. */
export function SiteBoot({ onReady }: { onReady: (d: BootData) => void }) {
  const { server, session, events, failed, done, retry } = useBootSteps(onReady);
  const line = (s: "wait" | "ok" | "fail" | null, text: string) =>
    s && (
      <div className={s === "fail" ? "fail" : undefined}>
        {STEP_TEXT[s]} {text}
      </div>
    );
  return (
    <div className="boot">
      <Box title="Loading">
        <div className="bd">
          <div className="bootlines">
            {line(server, "Connecting to server")}
            {line(session, "Checking session")}
            {line(events, "Loading events")}
          </div>
          {failed ? (
            <div className="bar">
              <span className="err" style={{ flex: 1 }}>Could not reach the server.</span>
              <button className="btn pri" onClick={retry}>Retry</button>
            </div>
          ) : (
            <div className="prog"><i style={{ ["--v" as string]: `${Math.max(8, (done / 3) * 100)}%` }} /></div>
          )}
        </div>
      </Box>
    </div>
  );
}

/** Not-found box for website pages. */
export function SiteNotFound() {
  return (
    <Box title="Not Found">
      <Bd>
        <div className="note">
          There is nothing at this address. <Link to="/">Return home</Link>.
        </div>
      </Bd>
    </Box>
  );
}

const FLAG_CLASS: Record<Flag, string> = { green: "", yellow: " y", red: " r" };
export const FLAG_LABEL: Record<Flag, string> = { green: "Green flag", yellow: "Yellow flag", red: "Red flag" };

/** Track-condition bar of the live timing page. */
export function FlagBar({ flag, ended, live, compact }: { flag?: Flag; ended?: boolean; live: boolean; compact?: boolean }) {
  if (ended)
    return (
      <div className={`flag end${compact ? " compact" : ""}`}>
        <span className="k">Track condition</span>
        <span className="v">Race ended</span>
      </div>
    );
  return (
    <div className={`flag${flag ? FLAG_CLASS[flag] : ""}${compact ? " compact" : ""}`} style={flag ? undefined : { visibility: "hidden" }}>
      <span className="k">Track condition</span>
      <span className="v">{flag ? FLAG_LABEL[flag] : " "}</span>
      <span className="l">{live ? "● LIVE" : "○ OFFLINE"}</span>
    </div>
  );
}

const STATUS: Record<Row["status"], { text: string; cls: string }> = {
  queued: { text: "Queued", cls: "que" },
  onstage: { text: "On stage", cls: "run" },
  finished: { text: "Finished", cls: "fin" },
  dnf: { text: "DNF", cls: "dnf" },
};

/** Classification table of the live timing page: finished runs ranked, then on stage, queued, DNF. */
export function ResultsTable({ rows: all, mine, points, classes, guests }: { rows: Row[]; mine?: (r: Row) => boolean; points?: Map<string, number>; classes?: ChampClass[]; guests?: ReadonlySet<string> }) {
  // Endurance: other drivers' times of a car are folded under the car's row until it is opened.
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const { rows, hidden } = foldCars(all, open);
  const toggle = (id: string) => setOpen((o) => { const n = new Set(o); if (!n.delete(id)) n.add(id); return n; });
  const teams = rows.some((r) => r.teamName);
  const cars = rows.some((r) => r.car);
  // Endurance: the car first, then the person driving it.
  const endurance = rows.some((r) => r.entry);
  const best = Math.min(...rows.filter((r) => r.status === "finished" && r.rawMs != null).map((r) => r.rawMs!));
  return (
    <table className={points ? "t rank" : "t"}>
      <thead>
        <tr>
          <th className="pos">Pos</th>
          {endurance ? (
            <>
              <th>Car</th>
              <th>Driving</th>
              <th>Plate</th>
            </>
          ) : (
            <>
              <th>Driver</th>
              <th>Plate</th>
              {teams && <th>Team</th>}
              {cars && <th>Car</th>}
              {classes?.length ? <th>Class</th> : null}
            </>
          )}
          <th>Status</th>
          <th className="n">Raw time</th>
          <th className="n">Penalties</th>
          <th className="n">Final time</th>
          {points && <th className="n">Points</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id} className={[mine?.(r) ? "mine" : "", r.entry && r.rank == null && r.status === "finished" ? "subrow" : ""].filter(Boolean).join(" ") || undefined}>
            <td className="pos">{r.rank ?? "–"}</td>
            {endurance ? (
              <>
                <td>
                  {r.number && <span className="num">{r.number}</span>}
                  {carText(r)}
                  {r.entry && hidden.has(r.entry) && r.rank != null && (
                    <button className="fold" aria-expanded={open.has(r.entry)} onClick={() => toggle(r.entry!)} title="Show the times of the car's other drivers">
                      {open.has(r.entry) ? "Hide" : "+"} {hidden.get(r.entry)} {hidden.get(r.entry) === 1 ? "driver" : "drivers"}
                    </button>
                  )}
                </td>
                <td>
                  {r.name}
                  {r.status === "finished" && r.rawMs === best && <span className="fr" title="Fastest raw time">FR</span>}
                </td>
                <td>{r.plate}</td>
              </>
            ) : (
              <>
                <td>
                  {r.number && <span className="num">{r.number}</span>}
                  {r.name}
                  {r.status === "finished" && r.rawMs === best && <span className="fr" title="Fastest raw time">FR</span>}
                </td>
                <td>{r.plate}</td>
                {teams && <td>{r.teamName ?? ""}</td>}
                {cars && <td>{r.car ?? ""}</td>}
                {classes?.length ? (guests?.has(r.name.toLowerCase()) ? <td className="mute">Not in a class</td> : <td>{classOf(classes, r.car) ?? ""}</td>) : null}
              </>
            )}
            <td><span className={`st ${STATUS[r.status].cls}`}>{STATUS[r.status].text}</span></td>
            <td className="n">{r.rawMs != null ? fmtTime(r.rawMs) : "–"}</td>
            <td className="n">{r.penaltyMs > 0 ? <span className="pen">{fmtPenalty(r.penaltyMs)}</span> : "–"}</td>
            <td className="n fin">{r.finalMs != null ? fmtTime(r.finalMs) : "–"}</td>
            {points && <td className="n fin">{points.has(r.name.toLowerCase()) ? fmtPoints(points.get(r.name.toLowerCase())!) : "–"}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
