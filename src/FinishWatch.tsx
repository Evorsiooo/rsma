import type { Row } from "../shared/race";

/** Runs within this long of the leader's time are about to cross the line. */
export const FINISH_WARN_MS = 10_000;

/** On-stage runs that are within 10 s of P1's time, with the time left (negative once past it). Long runs have no lap time to beat. */
export function nearFinish(rows: Row[], now: number): { row: Row; left: number }[] {
  const p1 = rows.find((r) => r.rank === 1)?.rawMs;
  if (p1 == null) return [];
  return rows
    .filter((r) => r.status === "onstage" && r.startedAt != null && r.startedAt <= now && r.mode !== "long")
    .map((r) => ({ row: r, left: p1 - (now - r.startedAt!) }))
    .filter((x) => x.left <= FINISH_WARN_MS)
    .sort((a, b) => a.left - b.left);
}

/** Top-row module: lists the cars about to finish so the timer can be stopped on time. */
export function FinishWatch({ rows, now, mine, extra }: { rows: Row[]; now: number; mine?: (r: Row) => boolean; extra?: React.ReactNode }) {
  const list = nearFinish(rows, now).filter((x) => !mine || mine(x.row));
  const shown = list.slice(0, 3);
  return (
    <div className="r-module r-strip__grow" style={{ maxWidth: 360 }}>
      <div className="r-header">Finishes</div>
      <div className="r-module__well">
        <div className="r-blank r-stack" style={{ padding: 2, gap: 2, overflow: "auto" }} aria-live="polite">
          {shown.map(({ row, left }) => (
            <div className="r-row" style={{ alignItems: "center", gap: 4 }} key={row.id}>
              <span className={`r-lamp r-lamp--fixed r-lamp--${left > 0 ? "yellow" : "red"} is-blink`} style={{ width: 25 }}>{left > 0 ? "10s" : "NOW"}</span>
              <span className="r-text r-fill" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.name}</span>
              <span className="r-text" style={{ color: left > 0 ? "var(--r-yellow)" : "var(--r-red)" }}>
                {left > 0 ? (left / 1000).toFixed(1) : `+${(-left / 1000).toFixed(1)}`}
              </span>
            </div>
          ))}
          {list.length > shown.length && <span className="r-text r-text--dim" style={{ paddingLeft: 4 }}>+{list.length - shown.length} more</span>}
          {extra}
        </div>
      </div>
    </div>
  );
}
