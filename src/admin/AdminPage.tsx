import { useCallback, useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type { AdminRace, AdminTeam, AdminUser, Role, SystemInfo } from "../../shared/types";
import { admin } from "../api";
import { useMe } from "../me";
import { VERSION } from "../Shell";
import { Dialog, toast } from "../ui";
import { NotFound } from "../NotFound";
import { AddMember, MemberTable } from "../TeamMembers";
import { StandingsTab } from "./StandingsTab";
import { EventDetail, EventsTab } from "./EventAdmin";
import { dateFmt, say } from "./common";
import { CodeDialog, useTokenMode } from "../access";

type Tab = "events" | "standings" | "teams" | "owners" | "users" | "system";
const TAB_LABEL: Record<Tab, string> = { events: "Events", standings: "Championships", teams: "Teams", owners: "Car owners", users: "Users", system: "System" };

const ROLE_LABEL: Record<Role, string> = { admin: "Admin", users: "Users", races: "Races", steward: "Steward" };

/** Admin: one row of sections. Inside an event the row is the event's own tabs instead, with a way back to the Events list. */
export function AdminPage() {
  const { me } = useMe();
  const { id: eventId, tab: eventTab } = useParams();
  const nav = useNavigate();
  const canUsers = !!me && (me.roles.includes("admin") || me.roles.includes("users"));
  const canRaces = !!me && (me.roles.includes("admin") || me.roles.includes("races"));
  const isAdmin = !!me?.roles.includes("admin");
  const tabs = ([canRaces && "events", canRaces && "standings", canUsers && "teams", canUsers && "owners", canUsers && "users", isAdmin && "system"].filter(Boolean) as Tab[]);
  const [tab, setTab] = useState<Tab | null>(null);
  const active = tab && tabs.includes(tab) ? tab : tabs[0];

  if (!me || !tabs.length) return <NotFound />;
  if (eventId && canRaces) return <EventDetail raceId={eventId} tab={eventTab ?? "overview"} />;
  return (
    <>
      <div className="sub" role="tablist" style={{ marginBottom: 0 }}>
        {tabs.map((t) => (
          <a
            key={t}
            href="/admin"
            role="tab"
            aria-selected={active === t}
            className={active === t ? "on" : undefined}
            onClick={(e) => {
              e.preventDefault();
              setTab(t);
              if (eventId) nav("/admin");
            }}
          >
            {TAB_LABEL[t]}
          </a>
        ))}
      </div>
      {active === "events" && <EventsTab />}
      {active === "users" && <Users isAdmin={isAdmin} myId={me.id} />}
      {active === "standings" && <StandingsTab />}
      {active === "teams" && <Teams />}
      {active === "owners" && <CarOwners />}
      {active === "system" && <System />}
    </>
  );
}

function useLoad<T>(load: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const reload = useCallback(() => {
    load().then(setData, () => setFailed(true));
  }, [load]);
  useEffect(reload, [reload]);
  return { data, failed, reload, setData };
}

// ---- Users ------------------------------------------------------------------

const dayFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short" });
function Users({ isAdmin, myId }: { isAdmin: boolean; myId: string }) {
  const { data, failed, reload, setData } = useLoad<AdminUser[]>(admin.users);
  const [name, setName] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const tokens = useTokenMode();
  const [codeFor, setCodeFor] = useState<AdminUser | null>(null);

  const add = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    const r = await admin.addUser(name.trim());
    setBusy(false);
    if (!r.ok) return say(r.error);
    setName("");
    toast("User added.", "green");
    reload();
  };
  const toggle = async (u: AdminUser, role: Role, on: boolean) => {
    const roles = on ? [...u.roles, role] : u.roles.filter((r) => r !== role);
    setData((d) => d && d.map((x) => (x.id === u.id ? { ...x, roles } : x)));
    const r = await admin.setRoles(u.id, roles);
    if (!r.ok) say(r.error);
    reload();
  };

  const rows = (data ?? []).filter((u) => !filter || u.username.toLowerCase().includes(filter.toLowerCase()) || u.displayName.toLowerCase().includes(filter.toLowerCase()));
  return (
    <>
      <div className="r-panel">
        <div className="r-header">Add user</div>
        <div className="r-row" style={{ padding: 4 }}>
          <input className="r-field" style={{ width: 280, flex: "none" }} placeholder="Roblox username" aria-label="Roblox username" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <button className="r-btn pri" style={{ width: 120 }} disabled={!name.trim() || busy} onClick={add}>Add</button>
        </div>
      </div>
      <div className="r-panel">
        <div className="r-header">Users</div>
        <div style={{ padding: 4 }}>
          <input className="r-field" style={{ width: "100%" }} placeholder="Filter" aria-label="Filter users" value={filter} onChange={(e) => setFilter(e.target.value)} />
        </div>
        {failed ? (
          <div className="r-empty">Could not load users.</div>
        ) : !data ? null : rows.length === 0 ? (
          <div className="r-empty">No users.</div>
        ) : (
          <table className="r-table">
            <thead>
              <tr>
                <th className="is-left">Username</th>
                <th className="is-left" style={{ width: 170 }}>Last sign-in</th>
                {tokens && isAdmin && <th className="is-left" style={{ width: 130 }}>Access code</th>}
                {tokens && isAdmin && <th style={{ width: 100 }} />}
                {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                  <th key={r} style={{ width: 90 }}>{ROLE_LABEL[r]}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((u) => (
                <tr key={u.id}>
                  <td className="is-left">{u.username}{u.displayName !== u.username ? ` (${u.displayName})` : ""}</td>
                  <td className="is-left" style={{ color: "var(--r-text-dim)" }}>{u.lastLogin ? dateFmt.format(u.lastLogin) : ""}</td>
                  {tokens && isAdmin && (
                    <td className="is-left" style={{ color: "var(--r-text-dim)" }}>
                      {u.code ? (u.code.lastUsed ? `Used ${dayFmt.format(u.code.lastUsed)}` : "Not used yet") : "None"}
                    </td>
                  )}
                  {tokens && isAdmin && (
                    <td style={{ padding: 2 }}>
                      <button className="r-btn" style={{ width: "100%", height: 24, paddingTop: 2 }} onClick={() => setCodeFor(u)}>
                        {u.code ? "Re-roll" : "Code"}
                      </button>
                    </td>
                  )}
                  {(Object.keys(ROLE_LABEL) as Role[]).map((r) => (
                    <td key={r}>
                      <label className="r-check" style={{ justifyContent: "flex-end" }}>
                        <input
                          type="checkbox"
                          aria-label={`${u.username} ${ROLE_LABEL[r]}`}
                          checked={u.roles.includes(r)}
                          disabled={r === "admin" && (!isAdmin || u.id === myId)}
                          onChange={(e) => toggle(u, r, e.target.checked)}
                        />
                      </label>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {codeFor && <CodeDialog name={codeFor.username} issue={() => admin.userCode(codeFor.id)} revoke={codeFor.code ? () => admin.revokeUserCode(codeFor.id) : undefined} onClose={() => { setCodeFor(null); reload(); }} />}
    </>
  );
}

// ---- Teams (temporary) --------------------------------------------------------

interface TeamDraft {
  name: string;
  kind: "factory" | "customer";
  car: string;
  factoryId: string;
}
const emptyDraft: TeamDraft = { name: "", kind: "factory", car: "", factoryId: "" };
const draftOk = (d: TeamDraft) => !!d.name.trim() && (d.kind === "factory" ? !!d.car.trim() : !!d.factoryId);
const draftBody = (d: TeamDraft) => ({ name: d.name.trim(), kind: d.kind, car: d.kind === "factory" ? d.car.trim() : undefined, factoryId: d.kind === "customer" ? d.factoryId : undefined });

/** Factory team (own car) or customer team (a factory team's car). */
function TeamKindFields({ draft, setDraft, factories, inline }: { draft: TeamDraft; setDraft: (d: TeamDraft) => void; factories: AdminTeam[]; inline?: boolean }) {
  const w = inline ? { width: 200, flex: "none" as const } : undefined;
  return (
    <>
      <div className="r-grid" style={{ ["--cols" as string]: 2, ...(inline ? { width: 250, flex: "none" } : {}) }}>
        <button className="r-btn" aria-pressed={draft.kind === "factory"} onClick={() => setDraft({ ...draft, kind: "factory" })}>Factory team</button>
        <button className="r-btn" aria-pressed={draft.kind === "customer"} onClick={() => setDraft({ ...draft, kind: "customer" })}>Customer team</button>
      </div>
      {draft.kind === "factory" ? (
        <input className="r-field" style={w} placeholder="Car name" aria-label="Car name" maxLength={40} value={draft.car} onChange={(e) => setDraft({ ...draft, car: e.target.value })} />
      ) : (
        <div className="r-select" style={w}>
          <select aria-label="Factory team" value={draft.factoryId} onChange={(e) => setDraft({ ...draft, factoryId: e.target.value })}>
            <option value="">Factory team</option>
            {factories.map((f) => (
              <option key={f.id} value={f.id}>{f.name}</option>
            ))}
          </select>
        </div>
      )}
    </>
  );
}

function Teams() {
  const { data, failed, reload } = useLoad<AdminTeam[]>(admin.teams);
  const [draft, setDraft] = useState<TeamDraft>(emptyDraft);
  const [open, setOpen] = useState<string | null>(null);
  const [edit, setEdit] = useState<AdminTeam | null>(null);
  const [del, setDel] = useState<AdminTeam | null>(null);
  const [champs, setChamps] = useState<{ id: string; name: string }[]>([]);
  const [newChamp, setNewChamp] = useState("");
  useEffect(() => {
    admin.championships().then((l) => { setChamps(l); setNewChamp((x) => x || l[0]?.id || ""); }, () => setChamps([]));
  }, []);
  const factories = (data ?? []).filter((t) => t.kind === "factory");
  const create = async () => {
    if (!draftOk(draft)) return;
    const r = await admin.createTeam({ ...draftBody(draft), championshipIds: newChamp ? [newChamp] : undefined });
    if (!r.ok) return say(r.error);
    setDraft(emptyDraft);
    reload();
  };
  const team = data?.find((t) => t.id === open);
  return (
    <>
      <div className="r-panel">
        <div className="r-header">New team</div>
        <div className="r-row" style={{ padding: 4, alignItems: "center" }}>
          <input className="r-field" style={{ width: 200, flex: "none" }} placeholder="Name" aria-label="Team name" maxLength={40} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
          <TeamKindFields draft={draft} setDraft={setDraft} factories={factories} inline />
          <div className="r-select" style={{ width: 200, flex: "none" }}>
            <select aria-label="Championship of the new team" value={newChamp} onChange={(e) => setNewChamp(e.target.value)}>
              {champs.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </div>
          <button className="r-btn pri" style={{ width: 120, flex: "none" }} disabled={!draftOk(draft)} onClick={create}>Create</button>
        </div>
      </div>
      <div className="r-panel">
        <div className="r-header">Teams</div>
        {failed ? (
          <div className="r-empty">Could not load teams.</div>
        ) : !data ? null : data.length === 0 ? (
          <div className="r-empty">No teams.</div>
        ) : (
          <table className="r-table">
            <thead>
              <tr>
                <th className="is-left">Name</th>
                <th className="is-left" style={{ width: 110 }}>Type</th>
                <th className="is-left" style={{ width: 160 }}>Car or factory</th>
                <th style={{ width: 80 }}>Members</th>
                <th className="is-left" style={{ width: 200 }}>Championships</th>
                <th style={{ width: 260 }} />
              </tr>
            </thead>
            <tbody>
              {data.map((t) => (
                <tr key={t.id}>
                  <td className="is-left">{t.name}</td>
                  <td className="is-left" style={{ color: "var(--r-text-dim)" }}>{t.kind === "factory" ? "Factory" : "Customer"}</td>
                  <td className="is-left">{t.kind === "factory" ? t.car ?? "" : t.factoryName ?? ""}</td>
                  <td>{t.members.length || ""}</td>
                  <td className="is-left">{t.championships.map((x) => x.name).join(", ")}{t.requests.length > 0 && <b style={{ color: "#8a6d00" }}> {t.requests.length} request{t.requests.length === 1 ? "" : "s"}</b>}</td>
                  <td style={{ padding: 2 }}>
                    <div className="r-grid" style={{ ["--cols" as string]: 3 }}>
                      <button className="r-cell" onClick={() => setEdit(t)}>Edit</button>
                      <button className="r-cell" onClick={() => setOpen(t.id)}>Members</button>
                      <button className="r-cell r-cell--red" onClick={() => setDel(t)}>Delete</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {edit && (
        <EditTeamDialog
          team={data?.find((t) => t.id === edit.id) ?? edit}
          champs={champs}
          onChange={reload}
          factories={factories.filter((f) => f.id !== edit.id)}
          onDone={() => {
            setEdit(null);
            reload();
          }}
          onClose={() => setEdit(null)}
        />
      )}
      {team && <MembersDialog team={team} onChange={reload} onClose={() => setOpen(null)} />}
      {del && (
        <Dialog
          title="Delete team"
          size="s"
          onClose={() => setDel(null)}
          foot={
            <>
              <button className="r-btn" onClick={() => setDel(null)}>Cancel</button>
              <button
                className="r-btn"
                onClick={async () => {
                  await admin.deleteTeam(del.id);
                  setDel(null);
                  reload();
                }}
              >
                Delete
              </button>
            </>
          }
        >
          <div>{del.name} and its panel access are removed. Drivers already staged keep the team name.</div>
        </Dialog>
      )}
    </>
  );
}

function EditTeamDialog({ team, champs, factories, onChange, onDone, onClose }: { team: AdminTeam; champs: { id: string; name: string }[]; factories: AdminTeam[]; onChange: () => void; onDone: () => void; onClose: () => void }) {
  const [draft, setDraft] = useState<TeamDraft>({ name: team.name, kind: team.kind, car: team.car ?? "", factoryId: team.factoryId ?? "" });
  const [on, setOn] = useState(() => new Set(team.championships.map((x) => x.id)));
  const champsChanged = on.size !== team.championships.length || team.championships.some((x) => !on.has(x.id));
  const save = async () => {
    const r = await admin.patchTeam(team.id, draftBody(draft));
    if (!r.ok) return say(r.error);
    if (champsChanged) {
      const c = await admin.setTeamChampionships(team.id, [...on]);
      if (!c.ok) return say(c.error === "has_entries" ? "The team has entries in a running event of that championship." : c.error);
    }
    onDone();
  };
  const answer = async (cid: string, approve: boolean) => {
    const r = await admin.answerRequest(team.id, cid, approve);
    if (!r.ok) return say(r.error);
    if (approve) setOn((x) => new Set([...x, cid]));
    onChange();
  };
  return (
    <Dialog
      title={`Edit team: ${team.name}`}
      size="l"
      onClose={onClose}
      foot={
        <>
          <button className="r-btn" onClick={onClose}>Cancel</button>
          <button className="r-btn pri" disabled={!draftOk(draft) || on.size === 0} onClick={save}>Save</button>
        </>
      }
    >
      <input className="r-field" aria-label="Team name" maxLength={40} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} />
      <TeamKindFields draft={draft} setDraft={setDraft} factories={factories} />
      <b>Championships</b>
      {champs.map((c) => (
        <label key={c.id} className="r-check">
          <input type="checkbox" checked={on.has(c.id)} onChange={(e) => setOn((x) => { const n = new Set(x); if (e.target.checked) n.add(c.id); else n.delete(c.id); return n; })} />
          <span>{c.name}</span>
        </label>
      ))}
      {team.requests.length > 0 && (
        <table className="r-table">
          <thead><tr><th className="is-left">Request to join</th><th className="is-left">From</th><th style={{ width: 180 }} /></tr></thead>
          <tbody>
            {team.requests.map((r) => (
              <tr key={r.id}>
                <td className="is-left">{r.name}</td>
                <td className="is-left">{r.by}</td>
                <td style={{ padding: 2 }}>
                  <div className="r-grid" style={{ ["--cols" as string]: 2 }}>
                    <button className="r-cell" onClick={() => answer(r.id, true)}>Approve</button>
                    <button className="r-cell r-cell--red" onClick={() => answer(r.id, false)}>Deny</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Dialog>
  );
}

function MembersDialog({ team, onChange, onClose }: { team: AdminTeam; onChange: () => void; onClose: () => void }) {
  const tokens = useTokenMode();
  const [codeFor, setCodeFor] = useState<{ id: string; username: string } | null>(null);
  return (
    <>
      {codeFor && <CodeDialog name={codeFor.username} issue={() => admin.userCode(codeFor.id)} revoke={() => admin.revokeUserCode(codeFor.id)} onClose={() => setCodeFor(null)} />}
      {!codeFor && (
    <Dialog title={`Team members: ${team.name}`} size="l" onClose={onClose} foot={<button className="r-btn" onClick={onClose}>Close</button>}>
      <MemberTable
        members={team.members}
        canEdit
        canSetPrincipal
        compact
        onCode={tokens ? setCodeFor : undefined}
        onRoles={async (m, roles) => {
          const r = await admin.setMemberRoles(team.id, m.id, roles);
          if (!r.ok) say(r.error);
          onChange();
        }}
        onRemove={async (m) => {
          await admin.removeMember(team.id, m.id);
          onChange();
        }}
      />
      <div className="r-row">
      <AddMember
        canSetPrincipal
        onAdd={async (username, roles) => {
          const r = await admin.addMember(team.id, username, roles);
          if (!r.ok) {
            say(r.error);
            return false;
          }
          onChange();
          return true;
        }}
      />
      </div>
    </Dialog>
      )}
    </>
  );
}

// ---- System -----------------------------------------------------------------

function System() {
  const { data, failed, reload } = useLoad<SystemInfo>(admin.system);
  const [webhook, setWebhook] = useState("");
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  useEffect(() => {
    if (data?.discordWebhook !== undefined) {
      setWebhook(data.discordWebhook ?? "");
    }
  }, [data?.discordWebhook]);

  const rows: [string, string][] = data
    ? [
        ["Users", String(data.users)],
        ["Admins", String(data.admins)],
        ["Active events", String(data.activeRaces)],
        ["Expired events", String(data.expiredRaces)],
        ["Archived events", String(data.archivedRaces)],
        ["Roblox sign-in", data.robloxConfigured ? "Configured" : "Missing secrets"],
        ["Version", VERSION],
      ]
    : [];
  return (
    <>
    <div className="r-panel">
      <div className="r-header">System</div>
      {failed ? (
        <div className="r-empty">Could not load system status.</div>
      ) : (
        <table className="r-table">
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <td className="is-left" style={{ width: 200 }}>{k}</td>
                <td className="is-left" style={{ color: v === "Missing secrets" ? "var(--r-red)" : undefined }}>{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {data && (
        <>
          <label className="r-check" style={{ padding: 4, display: "flex" }}>
            <input
              type="checkbox"
              checked={data.tokenMode}
              onChange={async (e) => {
                const r = await admin.setTokenMode(e.target.checked);
                if (!r.ok) say(r.error);
                reload();
              }}
            />
            <span>Access code sign-in (everything except this admin panel)</span>
          </label>
          <label className="r-check" style={{ padding: 4, display: "flex" }}>
            <input
              type="checkbox"
              checked={data.aiVoice}
              onChange={async (e) => {
                const r = await admin.setAiVoice(e.target.checked);
                if (!r.ok) say(r.error);
                reload();
              }}
            />
            <span>AI voice option for drivers, stewards and teams</span>
          </label>
        </>
      )}
    </div>
    {data && (
      <div className="r-panel">
          <div className="r-header">Discord webhook</div>
          <div style={{ padding: 4 }}>
            <div className="r-row" style={{ gap: 6 }}>
              <input
                type="password"
                className="r-field r-fill"
                placeholder="https://discord.com/api/webhooks/..."
                aria-label="Discord webhook URL"
                value={webhook}
                onChange={(e) => setWebhook(e.target.value)}
              />
              <button
                className="r-btn"
                style={{ width: 70 }}
                disabled={saving || webhook.trim() === (data.discordWebhook ?? "")}
                onClick={async () => {
                  setSaving(true);
                  const r = await admin.setDiscordWebhook(webhook.trim());
                  setSaving(false);
                  if (!r.ok) say(r.error);
                  else toast(webhook.trim() ? "Webhook saved." : "Webhook cleared.");
                  reload();
                }}
              >
                {saving ? "..." : "Save"}
              </button>
              <button
                className="r-btn"
                style={{ width: 70 }}
                disabled={testing || (!webhook.trim() && !data.discordWebhook)}
                onClick={async () => {
                  setTesting(true);
                  const r = await admin.testDiscordWebhook(webhook.trim() || undefined);
                  setTesting(false);
                  if (!r.ok) say(r.error);
                  else toast("Test message sent to Discord!");
                }}
              >
                {testing ? "..." : "Test"}
              </button>
            </div>

          </div>
      </div>
    )}
    </>
  );
}

type CsvRow = { username: string; car?: string | null; error?: string; isNew?: boolean };

/** People who own cars: they get a My Car tab. Added one by one or from a CSV file. */
function CarOwners() {
  const { data, failed, reload } = useLoad<{ id: string; username: string; cars: string[] }[]>(admin.carOwners);
  const [name, setName] = useState("");
  const [car, setCar] = useState("");
  const models = useLoad<{ name: string; class: string; championship: string }[]>(admin.carModels).data ?? [];
  const [csv, setCsv] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ rows: CsvRow[]; errors: number } | null>(null);
  const add = async () => {
    if (!name.trim()) return;
    const r = await admin.addCarOwner(name.trim(), car || undefined);
    if (!r.ok) return say(r.error);
    setName("");
    setCar("");
    reload();
  };
  useEffect(() => {
    if (csv === null) return setPreview(null);
    admin.importCarOwners(csv, true).then((r) => r.ok && setPreview(r.data as { rows: CsvRow[]; errors: number }));
  }, [csv]);
  const good = preview ? preview.rows.length - preview.errors : 0;
  return (
    <>
      <div className="r-panel">
        <div className="r-header">Car owners</div>
        <div className="r-row" style={{ padding: 4 }}>
          <input className="r-field" style={{ width: 280, flex: "none" }} placeholder="Roblox username" aria-label="Roblox username" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && add()} />
          <select className="r-field" style={{ width: 200, flex: "none" }} aria-label="Car" value={car} onChange={(e) => setCar(e.target.value)}>
            <option value="">No car</option>
            {models.map((m) => <option key={m.championship + m.class + m.name} value={m.name}>{m.name}</option>)}
          </select>
          <button className="r-btn pri" style={{ width: 120 }} disabled={!name.trim()} onClick={add}>Add owner</button>
          <button className="r-btn" style={{ width: 120 }} onClick={() => setCsv(csv === null ? "" : null)}>Import CSV</button>
        </div>
        {failed ? (
          <div className="r-empty">Could not load car owners.</div>
        ) : !data ? null : data.length === 0 ? (
          <div className="r-empty">No car owners.</div>
        ) : (
          <table className="r-table">
            <thead>
              <tr>
                <th className="is-left">Owner</th>
                <th className="is-left">Cars</th>
                <th style={{ width: 90 }} />
              </tr>
            </thead>
            <tbody>
              {data.map((o) => (
                <tr key={o.id}>
                  <td className="is-left">{o.username}</td>
                  <td className="is-left">{o.cars.join(", ")}</td>
                  <td style={{ padding: 2 }}>
                    <div className="r-grid" style={{ ["--cols" as string]: 1 }}>
                      <button className="r-cell r-cell--red" onClick={async () => { const r = await admin.removeCarOwner(o.id); if (!r.ok) say(r.error === "entered" ? "The owner has a car entered in an event." : r.error); reload(); }}>Remove</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {csv !== null && (
        <div className="r-panel">
          <div className="r-header">Import CSV</div>
          <div style={{ padding: 8, display: "grid", gap: 6 }}>
            <span style={{ color: "var(--r-text-dim)" }}>
              One owner per line, two columns: <b>username</b>, <b>car</b>. The car is optional and must match a name in a championship's car list. A header row is allowed and skipped. Commas, semicolons or tabs separate the columns. An existing owner gets the car added. Up to 300 lines. Example: <code>SoloSam,Chevalier Stratos</code>{" "}
              <a href={"data:text/csv;charset=utf-8," + encodeURIComponent("username,car\nSoloSam,Chevalier Stratos\nPylonJay\n")} download="car-owners-template.csv">Download template</a>
            </span>
            <input type="file" accept=".csv,text/csv,text/plain" aria-label="CSV file" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setCsv(await f.text()); }} />
            <textarea className="r-field" rows={5} aria-label="CSV" value={csv} onChange={(e) => setCsv(e.target.value)} />
            {preview && preview.rows.length > 0 && (
              <table className="r-table">
                <thead><tr><th className="is-left">Username</th><th className="is-left">Car</th><th className="is-left">Check</th></tr></thead>
                <tbody>
                  {preview.rows.map((r, i) => (
                    <tr key={i}>
                      <td className="is-left">{r.username}</td>
                      <td className="is-left">{r.car ?? ""}</td>
                      <td className="is-left" style={r.error ? { color: "#9e0b23" } : { color: "var(--r-text-dim)" }}>{r.error ?? "OK"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <div className="r-row" style={{ justifyContent: "flex-end", alignItems: "center" }}>
              {preview && preview.errors > 0 && <span style={{ flex: 1, color: "#9e0b23" }}>{preview.errors} {preview.errors === 1 ? "line has" : "lines have"} a problem and will be skipped.</span>}
              <button className="r-btn" style={{ width: 120 }} disabled={busy} onClick={() => setCsv(null)}>Cancel</button>
              <button
                className="r-btn pri"
                style={{ width: 180 }}
                disabled={good === 0 || busy}
                onClick={async () => {
                  if (busy) return;
                  setBusy(true);
                  const r = await admin.importCarOwners(csv, false);
                  setBusy(false);
                  if (!r.ok) return say(r.error);
                  setCsv(null);
                  reload();
                }}
              >
                Import {good} {good === 1 ? "owner" : "owners"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
