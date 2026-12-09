import { Fragment, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { eventStatus } from "../shared/event-status";
import { UNLIMITED_SPOTS, carName, groupTakesTeams, CUT_LABEL, driverUnit, fullNotice, GROUP_URL, inGroup, lineupLine, moveRank, REG_KIND_LABEL, REG_KIND_PLURAL, REG_KINDS, sessionStatusText, spotsLine, statusText, statusTone, type Car, type EventView, type RegistrationView, type RegTeam } from "../shared/registration";
import { PANEL_ROLES, hasAny } from "../shared/teams";
import type { SessionSummary } from "../shared/types";
import { startSignIn, useTokenMode } from "./access";
import { api, ownersApi, registrationApi, type OwnerEntry } from "./api";
import { CoDriverRows, EntryFields, formChanged, formOfCar, formToEntry, saveEntry, useEntries, type CarForm } from "./EntryFields";
import { useMe } from "./me";
import { NotFound } from "./NotFound";
import { Bd, Box, Title, Tone } from "./site/parts";
import { Dialog, toast } from "./ui";

const ERRORS: Record<string, string> = {
  not_open: "Registration is not open.",
  taken: "Already registered, by another team or as an independent.",
  not_member: "That person is not in this team.",
  wrong_role: "Drivers need the Driver role, team staff a staff role.",
  no_such_roblox_user: "No Roblox user with that name.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  invalid: "Invalid value.",
  picks_closed: "The time to choose drivers for this session has passed.",
  too_many: "That session is full for your team. Untick a driver first.",
  not_registered: "Only registered drivers of the team can be chosen.",
  car_limit: "Your team has entered all the cars it is allowed.",
  number_taken: "Another car has that number.",
  in_other_car: "A driver can only be in one car.",
  lineup_locked: "Lineups are locked. Ask the stewards to change them.",
  not_found: "That car no longer exists.",
  rate_limited: "Too many requests. Try again in a few minutes.",
  invalid_username: "Enter your Roblox username.",
  invalid_discord: "Enter your Discord username.",
  group_required: "Tick the box to confirm you are in the group or have sent a join request.",
  independents_closed: "Independent drivers cannot register for this event.",
  teams_closed: "Teams cannot register for this event.",
  car_required: "Choose your car to register for this event.",
  invalid_car: "Choose a car.",
  other_cars_off: "This event only takes cars from the list.",
  too_many_drivers: "That is more drivers than one car can have.",
  already_driver: "That person already drives a car in this event.",
  is_owner_elsewhere: "That person has entered another car in this event.",
  inappropriate: "That text is not allowed.",
  forbidden: "Not allowed.",
  unauthorized: "You are signed out. Sign in again.",
  network: "Could not reach the server. Check your connection.",
};
const say = (e: string) => toast(ERRORS[e] ?? "Request failed.");

/** Every time on the registration pages carries its time zone. */
const fmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });
const clockFmt = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

type Res = { ok: true; data?: unknown } | { ok: false; error: string };
/**
 * Runs one change. Changes go to the server one after another, in the order they were made, so a quick second click
 * can never overtake the first. With a key, the box shows the wanted state at once until the changes are done.
 */
type Act = (call: () => Promise<Res>, tick?: { key: string; want: boolean } | { car: string; order: string[] }) => Promise<boolean>;

/** Old per-session address: forward to the event's page. */
export function RegisterRedirect() {
  const { id = "" } = useParams();
  const [to, setTo] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    api.session(id).then((i) => setTo(`/event/${i.race.id}`), () => setTo(null));
  }, [id]);
  if (to === null) return <NotFound />;
  return to ? <Navigate to={to} replace /> : null;
}

/** Old event registration address: forward to the event's page. */
export function EventRedirect() {
  const { id = "" } = useParams();
  return <Navigate to={`/event/${id}`} replace />;
}

/** /event/:id: the event's key times, the viewer's own registration, and for team managers the team's drivers and cars. */
export function EventPage() {
  const { id = "" } = useParams();
  const [ev, setEv] = useState<EventView | null | undefined>(undefined);
  // What the boxes show while changes are on their way: key -> wanted state.
  const [opt, setOpt] = useState<Record<string, boolean>>({});
  // The lineup order a car shows while a change to it is on its way: car id -> driver ids.
  const [ord, setOrd] = useState<Record<string, string[]>>({});
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const pending = useRef(0);
  const failed = useRef(false);
  const live = useRef(true);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);
  const reload = useCallback(() => registrationApi.event(id).then((e) => live.current && setEv(e), () => live.current && setEv((cur) => cur ?? null)), [id]);
  useEffect(() => {
    reload();
  }, [reload]);
  // Every answer carries the whole event as it is after that change, so there is nothing to reload on success.
  // After a rejected or lost change the page is reloaded once, so what it shows is what the server has.
  const act: Act = (call, tick) => {
    if (tick && "car" in tick) setOrd((o) => ({ ...o, [tick.car]: tick.order }));
    else if (tick) setOpt((o) => ({ ...o, [tick.key]: tick.want }));
    pending.current++;
    const task = chain.current.then(async () => {
      let ok = false;
      try {
        const r = await call();
        if (r.ok) {
          ok = true;
          const e = (r.data as { event?: EventView } | undefined)?.event;
          if (e && live.current) setEv(e);
        } else {
          failed.current = true;
          say(r.error);
        }
      } catch {
        failed.current = true;
        say("network");
      }
      if (--pending.current === 0) {
        if (failed.current) {
          failed.current = false;
          await reload();
        }
        if (live.current) {
          setOpt({});
          setOrd({});
        }
      }
      return ok;
    });
    chain.current = task;
    return task;
  };

  if (ev === null) return <NotFound />;
  if (!ev) return <Box title="Event"><Bd><div className="note">Loading...</div></Bd></Box>;
  const race = ev.race;
  const views: Record<string, RegistrationView> = Object.fromEntries(Object.entries(ev.sessions).map(([sid, v]) => [sid, v.view]));
  const mine = Object.entries(ev.sessions).map(([sessionId, v]) => ({ sessionId, root: v.root }));
  const roots = [...new Set(mine.map((g) => g.root))].filter((r) => views[r]?.settings);
  const byId = (sid: string) => race.sessions.find((s) => s.id === sid) as SessionSummary;
  const now = Date.now();
  const status = eventStatus(race, roots.map((r) => views[r].settings!), now);
  return (
    <>
      <Title end={<>{race.championship && <span className="mute">{race.championship} &middot; </span>}<Tone tone={status.tone}>{status.text}</Tone></>}>{race.name}</Title>
      <KeyTimes race={race} roots={roots} mine={mine} views={views} />
      {roots.map((root) => {
        // A session that is over is not registered for any more.
        const sessions = race.sessions.filter((s) => s.endsAt > now && mine.some((g) => g.sessionId === s.id && g.root === root)).sort((a, b) => a.startsAt - b.startsAt);
        if (sessions.length === 0) return null;
        return <Group key={root} race={race} root={root} sessions={sessions.map((s) => byId(s.id))} views={views} opt={opt} ord={ord} act={act} reload={reload} many={roots.length > 1} />;
      })}
      {!!race.carsAsked && <EnteredCars raceId={race.id} />}
    </>
  );
}

/** Registration windows, choice deadlines and the sessions with what each needs from the viewer, all in one table. */
function KeyTimes({ race, roots, mine, views }: { race: EventView["race"]; roots: string[]; mine: { sessionId: string; root: string }[]; views: Record<string, RegistrationView> }) {
  const nameOf = (sid: string) => race.sessions.find((s) => s.id === sid)?.name ?? "";
  // Where cars outside the classes are taken, cars in a class are seated first.
  const [otherCars, setOtherCars] = useState(false);
  useEffect(() => {
    if (race.carsAsked) ownersApi.get(race.id).then((x) => setOtherCars(x.settings.otherCars), () => {});
  }, [race.id, race.carsAsked]);
  const rows: { key: string; item: ReactNode; what: ReactNode; at: string }[] = [];
  for (const root of roots) {
    const rv = views[root];
    const s = rv.settings!;
    const names = race.sessions.filter((x) => mine.some((g) => g.sessionId === x.id && g.root === root)).map((x) => x.name).join(", ");
    rows.push({
      key: `reg:${root}`,
      item: <b>Registration</b>,
      what: roots.length > 1 ? names : !groupTeams(rv) ? "Independent drivers register themselves" : s.endurance ? "Teams enter cars, staff and guests" : "Teams register drivers, staff and guests",
      at: rv.phase === "upcoming" ? `Opens ${fmt.format(s.opensAt)}` : rv.phase === "open" ? `Closes ${fmt.format(s.deadline)}` : `Closed ${fmt.format(s.deadline)}`,
    });
    if (rv.lineupLock !== null) rows.push({ key: `lock:${root}`, item: <b>Lineups lock</b>, what: "Teams change car lineups until", at: fmt.format(rv.lineupLock) });
    for (const m of mine.filter((g) => g.root === root)) {
      const v = views[m.sessionId];
      if (v?.settings?.teams !== false && v?.settings?.teamLimit != null && v.pickUntil != null) {
        rows.push({ key: `pick:${m.sessionId}`, item: <b>Choose racers</b>, what: `${nameOf(m.sessionId)}: each team fields ${v.settings.teamLimit} of its registered drivers`, at: `Until ${fmt.format(v.pickUntil)}` });
      }
    }
  }
  const sessions = [...race.sessions].sort((a, b) => a.startsAt - b.startsAt);
  return (
    <Box title="Key times">
      <Bd flush>
        <table className="t">
          <thead>
            <tr>
              <th>Item</th>
              <th>Details</th>
              <th>Time</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key}>
                <td>{r.item}</td>
                <td>{r.what}</td>
                <td style={{ whiteSpace: "nowrap" }}>{r.at}</td>
                <td />
              </tr>
            ))}
            {sessions.map((x) => {
              const link = mine.find((g) => g.sessionId === x.id);
              const v = views[x.id];
              const bits = [
                !link ? "No registration needed" : link.root !== x.id ? `Same entries as ${nameOf(link.root)}` : "Registration required",
                link && v?.group.find((g) => g.id === x.id)?.teamsOnly ? "Teams only" : "",
                v?.settings?.teams !== false && v?.settings?.teamLimit != null ? `${v.settings.teamLimit} drivers per team` : "",
                v?.settings?.attendance ? `Confirm attendance from ${clockFmt.format(x.startsAt - v.settings.attendanceOpens * 60000)}` : "",
              ].filter(Boolean);
              return (
                <tr key={x.id}>
                  <td>{x.name}</td>
                  <td className="mute">{bits.join(" · ")}</td>
                  <td style={{ whiteSpace: "nowrap" }}>{fmt.format(x.startsAt)}</td>
                  <td className="n"><Link className="btn sm" to={`/session/${x.id}`}>Timing</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </Bd>
      {roots.map((root) => {
        const rv = views[root];
        const s = rv.settings!;
        if (rv.phase === "upcoming") return null;
        const full = rv.phase === "open" ? fullNotice(rv.counts.driver, s.endurance ? "car" : "driver", { ownReserved: rv.teams.some((t) => t.factory), team: rv.teams.length > 0, classFirst: otherCars }) : null;
        const lines = REG_KINDS.filter((k) => rv.counts[k].spots > 0 && rv.counts[k].spots < UNLIMITED_SPOTS && (k === "driver" || groupTeams(rv)));
        if (lines.length === 0 && !full && !(s.factoryReserved > 0 && groupTeams(rv))) return null;
        return (
          <Bd top key={root}>
            {roots.length > 1 && <div className="mute">{race.sessions.filter((x) => mine.some((g) => g.sessionId === x.id && g.root === root)).map((x) => x.name).join(", ")}</div>}
            {REG_KINDS.filter((k) => rv.counts[k].spots > 0 && rv.counts[k].spots < UNLIMITED_SPOTS && (k === "driver" || groupTeams(rv))).map((k) => (
              <div key={k}>
                <b>{k === "driver" && s.endurance ? "Cars" : REG_KIND_PLURAL[k]}:</b> {spotsLine(rv.counts[k])}
              </div>
            ))}
            {s.factoryReserved > 0 && groupTeams(rv) && <div className="mute">Each factory team has {s.factoryReserved} reserved {s.endurance ? "car" : "driver"} {s.factoryReserved === 1 ? "spot" : "spots"}.</div>}
            {full && <div style={{ marginTop: 4 }}><b>{full}</b></div>}
          </Bd>
        );
      })}
    </Box>
  );
}

/** The cars entered in an event, with their drivers. Cars outside the classes are listed too, marked as not scoring. */
function EnteredCars({ raceId }: { raceId: string }) {
  const [cars, setCars] = useState<OwnerEntry[] | null>(null);
  const [all, setAll] = useState(false);
  useEffect(() => {
    const load = () => ownersApi.entries(raceId).then(setCars, () => setCars([]));
    load();
    // The registration box below changes entries; this list follows.
    window.addEventListener("entries-changed", load);
    return () => window.removeEventListener("entries-changed", load);
  }, [raceId]);
  if (!cars || cars.length === 0) return null;
  const shown = all ? cars : cars.slice(0, 10);
  return (
    <Box title="Entered cars">
      <Bd flush>
        <table className="t">
          <thead>
            <tr><th>Car</th><th>Class</th><th>Drivers</th></tr>
          </thead>
          <tbody>
            {shown.map((c) => (
              <tr key={c.id}>
                <td>{c.car}</td>
                <td className="mute">{c.class ?? "Not in a class"}</td>
                <td className="mute">{c.drivers.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {cars.length > 10 && <div className="bd"><button className="btn sm" onClick={() => setAll(!all)}>{all ? "Show fewer" : `Show all ${cars.length}`}</button></div>}
      </Bd>
    </Box>
  );
}

function Group({ race, root, sessions, views, opt, ord, act, reload, many }: { root: string; sessions: SessionSummary[]; views: Record<string, RegistrationView>; opt: Record<string, boolean>; ord: Record<string, string[]>; race: EventView["race"]; act: Act; reload: () => Promise<unknown>; many: boolean }) {
  const rv = views[root];
  return (
    <>
      <MyRegistration race={race} root={root} sessions={sessions} views={views} act={act} reload={reload} title={many ? `My registration · ${sessions.map((x) => x.name).join(", ")}` : "My registration"} />
      {rv.phase !== "upcoming" && groupTeams(rv) && rv.teams.map((t) => <TeamBox key={t.id} team={t} root={root} sessions={sessions} views={views} opt={opt} ord={ord} act={act} />)}
    </>
  );
}

/** Teams can register for this group: for a single session its own setting, for linked sessions any of them. */
const groupTeams = (rv: RegistrationView) => groupTakesTeams(rv.group);

const groupCheckText = <>I have joined the <a href={GROUP_URL} target="_blank" rel="noreferrer">RSMA Roblox group</a> or my request is pending</>;

/** The viewer's own registration for one registration group: independents register here, everyone else sees where they stand. */
function MyRegistration({ race, root, sessions, views, act, reload, title }: { race: EventView["race"]; root: string; sessions: SessionSummary[]; views: Record<string, RegistrationView>; act: Act; reload: () => Promise<unknown>; title: string }) {
  const { me } = useMe();
  // An event that asks for a car adds the car, its drivers and insurance to this same form.
  const carsOn = !!race.carsAsked;
  const ent = useEntries(race.id, carsOn && !!me);
  const tokens = useTokenMode();
  const rv = views[root];
  const s = rv.settings!;
  const self = rv.self;
  const open = rv.phase === "open";
  const linked = rv.group.length > 1;
  const indep = linked ? rv.group.some((m) => !m.teamsOnly) : s.independents;
  const teamsOn = groupTeams(rv);
  // Teams outside the event's championship do not register here.
  const teams = (me?.memberships ?? []).filter((t) => !rv.outsideTeams.includes(t.name));
  const outside = rv.outsideTeams.length > 0 && teams.length === 0;
  const names = teams.map((t) => t.name).join(", ");
  const [discord, setDiscord] = useState("");
  const [joined, setJoined] = useState(false);
  const [username, setUsername] = useState("");
  const [sent, setSent] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [solo, setSolo] = useState(false);
  const now = Date.now();
  const run = async (call: () => Promise<Res>) => {
    const ok = await act(call);
    if (ok) await reload();
    return ok;
  };
  const groupCheck = (
    <label className="plain">
      <input type="checkbox" checked={joined} onChange={(e) => setJoined(e.target.checked)} /> {groupCheckText}
    </label>
  );
  const entryOk = !carsOn || (!!ent.v && formToEntry(ent.v, ent.form).ok);
  const submit = (): Promise<boolean> => {
    if (!carsOn) return run(() => registrationApi.independent(root, discord.trim()));
    return run(async () => {
      const r = await ownersApi.enter(race.id, { ...formToEntry(ent.v!, ent.form).entry, discord: discord.trim(), group: "pending" });
      if (r.ok) await ent.reload();
      return r;
    });
  };
  // Registered with a car: the same form, filled in, and changed in place.
  const myCar = carsOn && me && ent.v ? ent.v.mine.find((c) => c.ownerId === me.id) : undefined;
  const myForm = myCar ? formOfCar(myCar) : null;
  const myKey = JSON.stringify(myForm);
  const [eform, setEform] = useState<CarForm | null>(null);
  const [egroup, setEgroup] = useState<boolean | null>(null);
  useEffect(() => {
    setEform(myForm);
    setEgroup(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myKey]);
  const groupNow = egroup ?? (self ? inGroup(self.group) : false);
  const changed = !!(myCar && ent.v && eform && (formChanged(ent.v, myCar, eform) || (self && groupNow !== inGroup(self.group))));
  const update = () =>
    run(async () => {
      if (!myCar || !ent.v || !eform) return { ok: false, error: "invalid" } as Res;
      if (formChanged(ent.v, myCar, eform) && !(await saveEntry(ent.v, myCar, eform))) {
        await ent.reload();
        return { ok: true } as Res;
      }
      if (self && groupNow !== inGroup(self.group)) return registrationApi.selfGroup(root, groupNow ? "pending" : "unverified");
      await ent.reload();
      return { ok: true } as Res;
    });
  const car = self?.carId ? rv.cars.find((c) => c.id === self.carId) : null;
  const carText = self && s.endurance ? (car ? `${carName(car)} · ${self.rank! <= car.seats ? `Race ${self.rank}` : `Reserve ${self.rank! - car.seats}`}` : self.cut === "denied" ? "Denied" : "No car") : null;
  return (
    <>
      <Box title={title}>
        {self ? (
          <>
            <Bd>
              <div className="frm">
                <label>Registered as</label>
                <span><b>{REG_KIND_LABEL[self.kind]}</b> · {self.teamName ?? "Independent"}</span>
                <label>Entry status</label>
                <span>
                  <Tone tone={statusTone(self.cut)}>{statusText(self)}</Tone>
                  {self.cut === "waitlist" && <span className="mute"> {self.low ? "Cars in a class have priority for the seats. You move up when a seat is free." : "You move up when someone ahead withdraws or is denied."}</span>}
                </span>
                {carText && (
                  <>
                    <label>Car</label>
                    <span>{carText}</span>
                  </>
                )}
                {self.kind === "driver" && !s.endurance && !carsOn && sessions.map((x) => (
                  <Fragment key={x.id}>
                    <label>{x.name}</label>
                    <span>{sessionStatusText(views[x.id]?.self ?? null)}</span>
                  </Fragment>
                ))}
                {carsOn && ent.v && eform && <EntryFields v={ent.v} f={eform} set={(x) => setEform(x)} />}
                {sessions.filter((x) => views[x.id]?.settings?.attendance && self.kind === "driver" && self.cut !== "denied").map((x) => {
                  const sv = views[x.id].settings!;
                  const opens = x.startsAt - sv.attendanceOpens * 60000;
                  return (
                    <Fragment key={`att:${x.id}`}>
                      <label>Attendance, {x.name}</label>
                      <span>{now >= opens ? <Link className="btn sm pri" to={`/attend/${x.id}`}>Confirm attendance</Link> : <span className="mute">Opens {clockFmt.format(opens)}</span>}</span>
                    </Fragment>
                  );
                })}
                {self.kind === "driver" && (
                  <>
                    <span />
                    <label className="plain">
                      <input type="checkbox" checked={groupNow} disabled={!open} onChange={(e) => (myCar ? setEgroup(e.target.checked) : run(() => registrationApi.selfGroup(root, e.target.checked ? "pending" : "unverified")))} /> {groupCheckText}
                    </label>
                  </>
                )}
                {myCar && open && (
                  <>
                    <span />
                    <button className="btn pri" style={{ justifySelf: "start" }} disabled={!changed || !(ent.v && eform && formToEntry(ent.v, eform).ok)} onClick={update}>Update</button>
                  </>
                )}
              </div>
            </Bd>
            {open && !self.teamId && (
              <Bd top bar>
                <button className="btn red" onClick={() => run(() => registrationApi.withdraw(root))}>
                  {sessions.length > 1 ? `Withdraw from ${sessions.map((x) => x.name).join(" and ")}` : `Withdraw from ${sessions[0]?.name ?? "the event"}`}
                </button>
              </Bd>
            )}
          </>
        ) : carsOn && me && ent.v && ent.v.mine.some((c) => c.ownerId !== me.id) ? (
          <Bd>
            <div className="frm">
              <CoDriverRows v={ent.v} reload={ent.reload} meId={me.id} locked={!open} />
            </div>
          </Bd>
        ) : !me ? (
          open && indep && tokens && !carsOn ? (
            sent ? (
              <Bd>Registered. Staff will contact you on Discord with an access code to sign in.</Bd>
            ) : (
              <Bd>
                <div className="frm">
                  <label htmlFor="rn">Roblox username</label>
                  <input id="rn" type="text" style={{ maxWidth: 260 }} maxLength={20} value={username} onChange={(e) => setUsername(e.target.value)} />
                  <label htmlFor="dn">Discord username</label>
                  <input id="dn" type="text" style={{ maxWidth: 260 }} maxLength={32} value={discord} onChange={(e) => setDiscord(e.target.value)} />
                  <span />
                  {groupCheck}
                  <span />
                  <div className="bar">
                    <button className="btn pri" disabled={!username.trim() || !discord.trim() || !joined} onClick={async () => { if (await run(() => registrationApi.independentRequest(root, username.trim(), discord.trim()))) setSent(true); }}>
                      Register
                    </button>
                    <button className="btn" onClick={() => startSignIn(location.pathname)}>I have an access code</button>
                  </div>
                </div>
              </Bd>
            )
          ) : (
            <Bd bar>
              <button className="btn pri" onClick={() => startSignIn(location.pathname)}>Sign in</button>
            </Bd>
          )
        ) : open && indep && teams.length > 0 && teamsOn && !solo ? (
          <Bd bar>
            <span>Not registered. {teams.length === 1 ? names : "Your teams"} register{teams.length === 1 ? "s" : ""} drivers for each event.</span>
            <button className="btn" onClick={() => setSolo(true)}>Register as independent</button>
          </Bd>
        ) : open && indep ? (
          <Bd>
            <div className="frm">
              <label>Status</label>
              <span>Not registered</span>
              {carsOn && ent.v && <EntryFields v={ent.v} f={ent.form} set={ent.setForm} />}
              <label htmlFor="dn">Discord username</label>
              <input id="dn" type="text" style={{ maxWidth: 260 }} maxLength={32} value={discord} onChange={(e) => setDiscord(e.target.value)} />
              <span />
              {groupCheck}
              <span />
              <button className="btn pri" style={{ justifySelf: "start" }} disabled={!discord.trim() || !joined || !entryOk} onClick={() => (teams.length > 0 && teamsOn ? setConfirm(true) : submit())}>
                {carsOn ? "Register" : "Register as independent"}
              </button>
            </div>
          </Bd>
        ) : (
          <Bd>
            Not registered.{" "}
            {!indep && !teamsOn
              ? "This event takes no team or independent registrations."
              : !indep
                ? teams.length > 0
                  ? `This event is for teams only. ${teams.length === 1 ? names : "Your teams"} register${teams.length === 1 ? "s" : ""} drivers for each event.`
                  : "This event is for teams only. Teams register their drivers."
                : teams.length > 0 && teamsOn
                  ? `${teams.length === 1 ? names : "Your teams"} register${teams.length === 1 ? "s" : ""} drivers for each event.`
                  : ""}
          </Bd>
        )}
      </Box>
      {confirm && (
        <Dialog
          title="Register as an independent?"
          onClose={() => setConfirm(false)}
          foot={
            <>
              <button className="btn" onClick={() => setConfirm(false)}>Cancel</button>
              <button
                className="btn pri"
                onClick={async () => {
                  setConfirm(false);
                  await submit();
                }}
              >
                Register as independent
              </button>
            </>
          }
        >
          <p>
            You are in {names}. Registering as an independent means racing without {teams.length > 1 ? "a team" : "your team"} in this event. {teams.length > 1 ? "Teams register" : `${teams[0].name} registers`} drivers from this page.
          </p>
        </Dialog>
      )}
    </>
  );
}

function TeamBox({ team, root, sessions, views, opt, ord, act }: { team: RegTeam; root: string; sessions: SessionSummary[]; views: Record<string, RegistrationView>; opt: Record<string, boolean>; ord: Record<string, string[]>; act: Act }) {
  const rv = views[root];
  const open = rv.phase === "open";
  const regs = rv.registrations.filter((r) => r.teamId === team.id);
  const drivers = team.members.filter((m) => m.roles.includes("driver"));
  const staff = team.members.filter((m) => hasAny(m.roles, PANEL_ROLES));
  const registered = (uid: string, kind: string) => regs.some((r) => r.userId === uid && r.kind === kind);
  // A tick shows at once; the server's answer replaces it, and a rejected tick springs back with a message.
  const shownOn = (key: string, real: boolean) => opt[key] ?? real;
  // What a click does follows what the box shows, so a second click always undoes the first.
  const toggle = (m: { id: string; username: string }, kind: "driver" | "employee") => {
    const key = `${kind}:${m.id}`;
    const want = !shownOn(key, registered(m.id, kind));
    return act(() => (want ? registrationApi.teamAdd(root, team.id, m.username, kind) : registrationApi.teamRemove(root, team.id, m.id, kind === "employee" ? "employee" : undefined)), { key, want });
  };
  const guests = regs.filter((r) => r.kind === "spectator");
  const [name, setName] = useState("");
  const [find, setFind] = useState("");
  const shown = drivers.filter((m) => m.username.toLowerCase().includes(find.trim().toLowerCase()));
  const now = Date.now();
  const cutIn = (sid: string, uid: string) => views[sid]?.registrations.find((r) => r.teamId === team.id && r.userId === uid && r.kind === "driver")?.cut;
  const pickable = (sid: string) => {
    const v = views[sid];
    return v?.settings?.teamLimit != null && v.pickUntil != null && now <= v.pickUntil;
  };
  const sel = (sid: string) => new Set(drivers.filter((m) => shownOn(`pick:${sid}:${m.id}`, cutIn(sid, m.id) === "in")).map((m) => m.id));
  // Applies at once, like Registered; the server enforces the limit and the cutoff.
  const flip = (sid: string, uid: string) => {
    const n = sel(sid);
    n.has(uid) ? n.delete(uid) : n.add(uid);
    return act(() => registrationApi.setPicks(sid, team.id, [...n]), { key: `pick:${sid}:${uid}`, want: n.has(uid) });
  };
  const limited = sessions.filter((x) => pickable(x.id));
  // Only sessions that limit drivers per team get their own column; everyone else has one result for the whole group.
  const limitedCols = sessions.filter((x) => views[x.id]?.settings?.teamLimit != null);
  const own = (uid: string) => regs.find((r) => r.userId === uid && r.kind === "driver");
  const endurance = !!rv.settings?.endurance;
  const cars = new Map(rv.cars.map((c) => [c.id, c]));
  // In an endurance event a driver's place is the car and the seat in it.
  const carStatus = (r: { carId: string | null; rank: number | null; cut: string; waitPos: number | null }) => {
    const c = r.carId ? cars.get(r.carId) : null;
    if (!c) return r.cut === "denied" ? "Denied" : "No car";
    return `${carName(c)} · ${r.rank! <= c.seats ? `Race ${r.rank}` : `Reserve ${r.rank! - c.seats}`}`;
  };
  const ds = regs.filter((r) => r.kind === "driver");
  const nIn = ds.filter((r) => r.cut === "in" || r.cut === "out").length;
  const nWait = ds.filter((r) => r.cut === "waitlist").length;
  const nDenied = ds.filter((r) => r.cut === "denied").length;
  const summary = [nIn > 0 ? `${nIn} accepted` : "", nWait > 0 ? `${nWait} waiting` : "", nDenied > 0 ? `${nDenied} denied` : ""].filter(Boolean).join(" · ");
  return (
    <>
      {!endurance && <Box title={team.name} right={summary ? <Tone tone={nIn > 0 ? "green" : "yellow"}>{summary}</Tone> : undefined}>
        {drivers.length === 0 ? (
          <Bd><div className="note">No member has the Driver role.</div></Bd>
        ) : (
          <>
          <Bd bar>
            <input type="search" style={{ flex: 1, minWidth: 180 }} placeholder="Search drivers" aria-label="Search drivers" value={find} onChange={(e) => setFind(e.target.value)} />
            {find.trim() && <span className="mute">{shown.length} of {drivers.length}</span>}
            <span className="mute">Drivers must <a href={GROUP_URL} target="_blank" rel="noreferrer">join the RSMA Roblox group</a> before registration closes.</span>
          </Bd>
          <Bd flush>
            <table className="t">
              <thead>
                <tr>
                  <th>Driver</th>
                  <th>Register</th>
                  <th>Entry status</th>
                  {limitedCols.map((x) => (
                    <th key={x.id}>{x.name} (most {views[x.id].settings!.teamLimit})</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.length === 0 && (
                  <tr>
                    <td colSpan={3 + limitedCols.length} className="mute">No driver matches.</td>
                  </tr>
                )}
                {shown.map((m) => {
                  const on = shownOn(`driver:${m.id}`, registered(m.id, "driver"));
                  const row = on ? own(m.id) : undefined;
                  return (
                    <tr key={m.id}>
                      <td>{m.username}</td>
                      <td>
                        <input type="checkbox" aria-label={`Register ${m.username}`} checked={on} disabled={!open} onChange={() => toggle(m, "driver")} />
                      </td>
                      <td>{row ? <Tone tone={statusTone(row.cut)}>{statusText(row)}</Tone> : <span className="mute">Not registered</span>}</td>
                      {limitedCols.map((x) => {
                        const cut = cutIn(x.id, m.id);
                        if (!on || !cut || cut === "waitlist" || cut === "denied") return <td key={x.id} className="mute">{""}</td>;
                        if (pickable(x.id) && (cut === "in" || cut === "out")) {
                          const limit = views[x.id].settings!.teamLimit!;
                          const set = sel(x.id);
                          return (
                            <td key={x.id}>
                              <label className="plain">
                                <input type="checkbox" checked={set.has(m.id)} disabled={!set.has(m.id) && set.size >= limit} onChange={() => flip(x.id, m.id)} /> Racing
                              </label>
                            </td>
                          );
                        }
                        return <td key={x.id}>{sessionStatusText({ cut, waitPos: null })}</td>;
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </Bd>
          </>
        )}
        {limited.map((x) => (
          <Bd key={x.id} top>
            <span className="mute">{x.name}: {sel(x.id).size} of {views[x.id].settings!.teamLimit} drivers racing · choose until {fmt.format(views[x.id].pickUntil!)}</span>
          </Bd>
        ))}
      </Box>}
      {endurance && <CarsBox team={team} root={root} rv={rv} ord={ord} act={act} open={open} regIds={new Set(regs.filter((r) => r.kind === "driver").map((r) => r.userId))} />}
      {(staff.length > 0 || guests.length > 0 || open) && (
        <Box title={`${team.name} · Staff and guests`}>
          <Bd flush>
            <table className="t">
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Type</th>
                  <th>Register</th>
                </tr>
              </thead>
              <tbody>
                {staff.map((m) => (
                  <tr key={m.id}>
                    <td>{m.username}</td>
                    <td className="mute">{REG_KIND_LABEL.employee}</td>
                    <td>
                      <input type="checkbox" aria-label={`Register ${m.username} as team staff`} checked={shownOn(`employee:${m.id}`, registered(m.id, "employee"))} disabled={!open} onChange={() => toggle(m, "employee")} />
                    </td>
                  </tr>
                ))}
                {guests.map((r) => (
                  <tr key={r.userId}>
                    <td>{r.username}</td>
                    <td className="mute">{REG_KIND_LABEL.spectator}</td>
                    <td className="n">{open && <button className="btn sm red" onClick={() => act(() => registrationApi.teamRemove(root, team.id, r.userId))}>Remove</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Bd>
          {open && (
            <Bd top bar>
              <input type="text" style={{ flex: 1, minWidth: 180 }} placeholder="Guest Roblox username" aria-label="Guest username" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn pri" disabled={!name.trim()} onClick={async () => { if (await act(() => registrationApi.teamAdd(root, team.id, name.trim(), "spectator"))) setName(""); }}>
                Add guest
              </button>
            </Bd>
          )}
        </Box>
      )}
    </>
  );
}

/**
 * Endurance events: the team's cars, each with its drivers in rank order. The top seats race, the rest are reserve.
 * A car is just a car (the number and plate are filled in on Flagman), and putting a driver in a car registers them.
 */
function CarsBox({ team, root, rv, ord, act, open, regIds }: { team: RegTeam; root: string; rv: RegistrationView; ord: Record<string, string[]>; act: Act; open: boolean; regIds: Set<string> }) {
  const s = rv.settings!;
  const locked = rv.lineupLock !== null && Date.now() > rv.lineupLock;
  const cars = rv.cars.filter((c) => c.teamId === team.id).sort((a, b) => a.at - b.at);
  const name = new Map(team.members.map((m) => [m.id, m.username]));
  const inCar = new Set(cars.flatMap((c) => c.drivers.map((d) => d.userId)));
  // The team's drivers who are in no car yet.
  // Once registration closes no new driver can be added: only drivers already registered can be put in a car or moved between cars.
  const free = team.members.filter((m) => m.roles.includes("driver") && !inCar.has(m.id) && (open || regIds.has(m.id)));
  const full = cars.length >= s.carsPerTeam;
  const order = (c: Car) => ord[c.id] ?? c.drivers.map((d) => d.userId);
  const setOrder = (c: Car, ids: string[]) => act(() => registrationApi.teamCarEdit(root, team.id, c.id, { drivers: ids }), { car: c.id, order: ids });
  // The number of racing drivers a car shows while the change to it is on its way. Read the chosen value now: the call runs later.
  const [want, setWant] = useState<Record<string, number>>({});
  const setSeats = (c: Car, seats: number) => {
    setWant((w) => ({ ...w, [c.id]: seats }));
    void act(() => registrationApi.teamCarEdit(root, team.id, c.id, { seats })).then(() => setWant((w) => Object.fromEntries(Object.entries(w).filter(([k]) => k !== c.id))));
  };
  const sorry = locked ? "Lineups are locked. Only the stewards can change them now." : !open ? "Registration is closed: you can reorder drivers and move registered drivers between cars, but not add new drivers." : "";
  return (
    <Box title={`${team.name} · Cars`}>
      <Bd>
        <div><b>{cars.length} of {s.carsPerTeam} cars entered.</b> Choose for each car how many drivers race (up to {s.seatsPerCar}). They are the first ones in its list, and any others are reserves.</div>
        <div className="mute">
          {rv.lineupLock !== null && !locked ? `Change lineups until ${fmt.format(rv.lineupLock)}. ` : ""}
          Putting a driver in a car registers them. Drivers must <a href={GROUP_URL} target="_blank" rel="noreferrer">join the RSMA Roblox group</a> (a pending request counts) before the deadline, or they cannot race.
        </div>
        {sorry && <div style={{ marginTop: 4 }}><b>{sorry}</b></div>}
      </Bd>
      {cars.map((c, n) => {
        const ids = order(c);
        const status = ids.length === 0 ? "Waiting, no drivers" : c.cut === "in" ? "Accepted" : c.waitPos ? `Waiting #${c.waitPos}` : "Waiting";
        return (
          <div key={c.id}>
            <Bd top bar>
              <span style={{ flex: 1 }}>
                <b>Car {n + 1}</b> <span className="mute">· {lineupLine(ids.length, want[c.id] ?? c.seats)} · {status}</span>
              </span>
              <label className="bar">
                <span>Drivers racing</span>
                <select aria-label={`Drivers racing in car ${n + 1}`} value={want[c.id] ?? c.seats} disabled={locked} onChange={(e) => setSeats(c, Number(e.target.value))}>
                  {Array.from({ length: Math.max(s.seatsPerCar, c.seats) }, (_, k) => k + 1).map((k) => (
                    <option key={k} value={k}>{k}</option>
                  ))}
                </select>
              </label>
              <button className="btn sm red" disabled={locked} onClick={() => act(() => registrationApi.teamCarRemove(root, team.id, c.id))}>Remove car</button>
            </Bd>
            {ids.length > 0 && (
              <Bd flush>
                <table className="t" style={{ tableLayout: "fixed" }}>
                  <thead>
                    <tr>
                      <th style={{ width: 120 }}>Seat</th>
                      <th>Driver</th>
                      <th style={{ width: 200 }} />
                    </tr>
                  </thead>
                  <tbody>
                    {ids.map((u, i) => (
                      <tr key={u}>
                        <td style={{ whiteSpace: "nowrap" }}>{i < (want[c.id] ?? c.seats) ? `Driver ${i + 1}` : `Reserve ${i + 1 - (want[c.id] ?? c.seats)}`}</td>
                        <td>{name.get(u) ?? c.drivers.find((d) => d.userId === u)?.username ?? u}</td>
                        <td className="n" style={{ whiteSpace: "nowrap" }}>
                          <button className="btn sm" disabled={locked || i === 0} onClick={() => setOrder(c, moveRank(ids, i, -1))}>Up</button>{" "}
                          <button className="btn sm" disabled={locked || i === ids.length - 1} onClick={() => setOrder(c, moveRank(ids, i, 1))}>Down</button>{" "}
                          <button className="btn sm red" disabled={locked} onClick={() => setOrder(c, ids.filter((x) => x !== u))}>Remove</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Bd>
            )}
            <Bd top bar>
              <select aria-label={`Add a driver to car ${n + 1}`} style={{ flex: 1, minWidth: 180 }} value="" disabled={locked || free.length === 0} onChange={(e) => e.target.value && setOrder(c, [...ids, e.target.value])}>
                <option value="">{free.length ? (open ? "Add a driver…" : "Put a registered driver here…") : open ? "Every driver of your team is in a car" : "No registered driver is waiting for a car"}</option>
                {free.map((m) => (
                  <option key={m.id} value={m.id}>{m.username}</option>
                ))}
              </select>
            </Bd>
          </div>
        );
      })}
      <Bd top bar>
        <button className="btn pri" disabled={locked || full} onClick={() => act(() => registrationApi.teamCarAdd(root, team.id, {}))}>Add car</button>
        {full && <span className="mute">Your team has entered all {s.carsPerTeam} cars it is allowed.</span>}
      </Bd>
    </Box>
  );
}
