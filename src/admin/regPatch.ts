import type { EventView, RegSettings } from "../../shared/registration";
import { admin } from "../api";

/** Changes some registration settings of one session, keeping the rest as stored. */
export async function patchRegistration(ev: EventView, sid: string, patch: Partial<RegSettings>) {
  const s = ev.sessions[sid]?.view.settings;
  if (!s) return { ok: true as const };
  return admin.setRegistration(sid, { ...s, ...patch });
}

/** The format of an event (one driver per entry, or endurance cars with several drivers) lives on its registrations: every session of every registration takes it. */
export async function setFormat(ev: EventView, f: { endurance: boolean; carsPerTeam: number; seatsPerCar: number; lock: number | null }) {
  const ids = Object.keys(ev.sessions).filter((id) => ev.sessions[id]?.view.settings);
  const roots = ids.filter((id) => ev.sessions[id].view.settings!.follows === null);
  for (const id of [...roots, ...ids.filter((x) => !roots.includes(x))]) {
    const s = ev.sessions[id].view.settings!;
    const isRoot = s.follows === null;
    const r = await patchRegistration(ev, id, {
      endurance: f.endurance,
      carsPerTeam: f.endurance ? f.carsPerTeam : 0,
      seatsPerCar: f.endurance ? f.seatsPerCar : 0,
      teamCap: f.endurance ? f.carsPerTeam : s.endurance ? null : s.teamCap,
      teamLimit: f.endurance ? null : s.teamLimit,
      pickCutoff: f.endurance ? (isRoot ? f.lock : null) : s.endurance ? null : s.pickCutoff,
    });
    if (!r.ok) return r;
  }
  return { ok: true as const };
}
