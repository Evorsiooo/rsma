import { useNavigate } from "react-router-dom";
import type { SessionSummary } from "../shared/types";
import { PFX } from "./side";

/** Switch between the sessions of an event, staying on the same kind of page (`suffix` such as "/steward"). */
export function SessionSelect({ sessions, current, suffix = "", width = 200, bar }: { sessions: SessionSummary[]; current: string; suffix?: string; width?: number; bar?: boolean }) {
  const nav = useNavigate();
  if (sessions.length < 2) return null;
  return (
    <div className={`${PFX}-select${bar ? ` ${PFX}-select--bar` : ""}`} style={{ width, flex: "none" }}>
      <select aria-label="Session" value={current} onChange={(e) => nav(`/session/${e.target.value}${suffix}`)}>
        {sessions.map((s) => (
          <option key={s.id} value={s.id}>{s.name}</option>
        ))}
      </select>
    </div>
  );
}
