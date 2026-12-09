import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { startSignIn } from "./access";
import { useParams } from "react-router-dom";
import { classify, fmtPenalty, fmtTime, type Flag, type Run } from "../shared/race";
import type { SessionInfo } from "../shared/types";
import { answerAsk, api, driverDnf, driverRadio, ownersApi } from "./api";
import { copyNumber } from "./OwnersBox";
import { enableAudio, setVolume, speak, startBeeps } from "./audio";
import { NotFound } from "./NotFound";
import { AI_VOICES, aiStatus, DEFAULT_AI_VOICE, loadAi, onAiStatus, preloadVoice, speakAi, type AiStatus } from "./tts";
import { useMe } from "./me";
import { Dialog, sessionCountdown, toast, useClock } from "./ui";
import { useRaceLive } from "./useRaceLive";
import { AudioSettingsDialog, audioStore as store, useAiVoiceAllowed } from "./AudioSettings";
import { DriverTrackMap } from "./TrackPanel";

const FLAG: Record<Flag, { label: string; tone: string }> = {
  green: { label: "Green flag", tone: " is-green" },
  yellow: { label: "Yellow flag", tone: "" },
  red: { label: "Red flag", tone: " is-red" },
};


/** A driver can have several runs; pick the one that matters now: on stage, else queued, else the latest. */
function pickRun(runs: Run[], name: string): Run | undefined {
  const mine = runs.filter((r) => r.name.toLowerCase() === name.toLowerCase());
  return mine.find((r) => r.status === "onstage") ?? mine.find((r) => r.status === "queued") ?? mine[mine.length - 1];
}

const hhmm = (t: number) => new Date(t).toLocaleTimeString("en-GB");

/** Driver radio pop-out: flag, own status, spoken steward messages, start beeps and result announcements. */
export function DriverPage() {
  const { id = "" } = useParams();
  const [info, setInfo] = useState<SessionInfo | null | undefined>(undefined);
  const { me: user } = useMe();
  // Events that use driver numbers: the button copies the driver's number to paste in the chat.
  const [numbers, setNumbers] = useState(false);
  const [myNumber, setMyNumber] = useState<number | null>(null);
  const raceId = info?.race.id;
  useEffect(() => {
    if (user && raceId) ownersApi.get(raceId).then((v) => { setNumbers(v.settings.numbers); setMyNumber(v.number ?? null); }, () => setNumbers(false));
  }, [user, raceId]);
  const giveNumber = async () => {
    if (!raceId) return;
    const v = await ownersApi.get(raceId);
    let n = v.number;
    if (n == null) {
      const r = await ownersApi.number(raceId);
      if (!r.ok) return toast("Could not get a number.");
      n = (r.data as { number: number }).number;
    }
    setMyNumber(n);
    copyNumber(n);
  };
  const [audioOn, setAudioOn] = useState(false);
  const { state, live, offset } = useRaceLive(id, user && audioOn ? "radio" : user ? "auth" : "public");
  const clock = useClock(offset);
  const name = user?.username ?? "";
  const [vol, setVol] = useState(() => Number(store.get("vol") ?? 100));
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceURI, setVoiceURI] = useState(() => store.get("voice") ?? "");
  const [savedEngine, setEngine] = useState<"standard" | "ai">(() => (store.get("engine") === "ai" ? "ai" : "standard"));
  const aiAllowed = useAiVoiceAllowed();
  const engine = aiAllowed ? savedEngine : "standard";
  const [aiVoice, setAiVoice] = useState(() => store.get("aivoice") ?? DEFAULT_AI_VOICE);
  const [ai, setAi] = useState<AiStatus>(aiStatus());
  const [rx, setRx] = useState(false);
  const [confirmDnf, setConfirmDnf] = useState(false);
  const [settings, setSettings] = useState(false);
  const [chat, setChat] = useState("");

  useEffect(() => {
    api.session(id).then(setInfo, () => setInfo(null));
  }, [id]);
  useEffect(() => {
    const load = () => setVoices(speechSynthesis.getVoices());
    load();
    speechSynthesis.addEventListener("voiceschanged", load);
    return () => speechSynthesis.removeEventListener("voiceschanged", load);
  }, []);
  useEffect(() => setVolume(vol / 100), [vol]);
  useEffect(() => onAiStatus(setAi), []);
  useEffect(() => {
    if (engine === "ai") loadAi();
  }, [engine]);

  const me: Run | undefined = state ? pickRun(state.runs, name) : undefined;
  const say = useCallback(
    (text: string) => {
      const standard = () => {
        setRx(true);
        speak(text, voiceURI, () => setRx(false));
      };
      if (
        engine === "ai" &&
        speakAi(
          text,
          aiVoice,
          () => setRx(false),
          standard,
          () => setRx(true),
        )
      ) {
        return;
      }
      standard();
    },
    [voiceURI, engine, aiVoice],
  );

  // React to new state: start beeps, radio messages, results. The first state only seeds what was already seen.
  const seen = useRef<{ radio: Set<string>; beeped: Set<string> } | null>(null);
  useEffect(() => {
    if (!state) return;
    if (!seen.current) {
      seen.current = {
        radio: new Set(state.radio.map((m) => m.id)),
        beeped: new Set(state.runs.filter((r) => r.startedAt != null).map((r) => r.id)),
      };
      return;
    }
    const s = seen.current;
    if (audioOn) {
      for (const r of user ? state.runs : []) {
        if (r.startedAt == null || s.beeped.has(r.id)) continue;
        s.beeped.add(r.id);
        if (!me || r.id !== me.id) continue; // only their own start is beeped
        const goIn = (r.startedAt - offset - Date.now()) / 1000;
        if (goIn > 0) startBeeps(goIn);
      }
      for (const m of state.radio) {
        if (s.radio.has(m.id)) continue;
        s.radio.add(m.id);
        if (Array.isArray(m.to) && (!me || !m.to.includes(me.id))) continue;
        say(m.say ?? m.text);
      }
    } else {
      for (const r of state.runs) {
        if (r.startedAt != null) s.beeped.add(r.id);
      }
    }
    for (const m of state.radio) s.radio.add(m.id);
  }, [state, audioOn, me, offset, say]);

  const messages = useMemo(() => (state?.radio ?? []).slice(-50), [state]);
  const transcript = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (transcript.current) transcript.current.scrollTop = transcript.current.scrollHeight;
  }, [messages.length]);

  if (info === null) return <NotFound />;
  const hasRun = !!state?.runs.some((r) => r.name.toLowerCase() === name.toLowerCase());
  const hasTeam = !!state?.runs.some((r) => r.team && r.name.toLowerCase() === name.toLowerCase());
    // The same question asked twice shows once; answering it answers every copy.
    const open = messages.filter((m) => m.ask && !m.ask.answered);
    const sameAs = (a: (typeof open)[number], b: (typeof open)[number]) => a.teamName === b.teamName && a.text === b.text && a.ask!.options.join("|") === b.ask!.options.join("|");
    const questions = open.filter((m, i) => !open.slice(i + 1).some((n) => sameAs(m, n)));
  const sendChat = async () => {
    const t = chat.trim();
    if (!t) return;
    const err = await driverRadio(id, t);
    if (err) toast(err === "no_run" ? "You are not entered in this session." : "Message not sent.");
    else setChat("");
  };
  const queuePos = me?.status === "queued" ? state!.runs.filter((r) => r.status === "queued").indexOf(me) + 1 : 0;
  const myRank = me?.status === "finished" ? classify(state!.runs).find((r) => r.id === me.id)?.rank : undefined;
  const status = me ? { queued: `Queued, #${queuePos}`, onstage: "On stage", finished: `Finished, P${myRank}`, dnf: "DNF" }[me.status] : "";

  const settingsModal = settings && (
    <AudioSettingsDialog
      aiAllowed={aiAllowed}
      onClose={() => setSettings(false)}
      audioOn={audioOn}
      onEnable={async () => {
        const ok = await enableAudio();
        if (ok) setAudioOn(true);
        return ok;
      }}
      onDisable={() => setAudioOn(false)}
      vol={vol}
      setVol={(v) => {
        setVol(v);
        store.set("vol", String(v));
      }}
      engine={engine}
      setEngine={(e) => {
        setEngine(e);
        store.set("engine", e);
      }}
      voices={voices}
      voiceURI={voiceURI}
      setVoiceURI={(v) => {
        setVoiceURI(v);
        store.set("voice", v);
      }}
      aiVoice={aiVoice}
      setAiVoice={(v) => {
        setAiVoice(v);
        store.set("aivoice", v);
        preloadVoice(v);
      }}
      ai={ai}
      say={say}
      showBeeps={true}
      onTestBeeps={() => startBeeps(3)}
    />
  );

  if (!audioOn) {
    return (
      <div className="r-window r-stack" style={{ minHeight: "100%", padding: 4, gap: 4, boxSizing: "border-box" }}>
        <div className="r-row" style={{ alignItems: "center" }}>
          <div className="r-banner r-fill">Radio Offline</div>
          <button className="r-btn r-btn--icon" aria-label="Settings" title="Settings" style={{ width: 30, padding: 0 }} onClick={() => setSettings(true)}>
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" style={{ display: "block", margin: "auto" }}>
              <path d="M6 0h4v2h2v1h1v2h2v4h-2v1h-1v2h-2v1h-2v2H6v-2H4v-1H3v-2H1V5h2V4h1V2h2zM8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" fillRule="evenodd" />
            </svg>
          </button>
        </div>

        <div className="r-panel" style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          <div className="r-header" style={{ width: "100%" }}>{user ? user.username : "Driver Radio"}</div>
          <div className="r-stack" style={{ padding: 24, gap: 14, alignItems: "center", width: "100%", maxWidth: 280, boxSizing: "border-box" }}>
            <div className="r-text" style={{ textAlign: "center", lineHeight: "1.4" }}>
              Click Enable to activate radio audio and connect to race control.
            </div>
            <button
              className="r-btn r-btn--advance"
              style={{ width: "100%" }}
              onClick={async () => {
                if (await enableAudio()) setAudioOn(true);
              }}
            >
              <span>Enable Radio</span>
            </button>
            {!user && (
              <button className="r-btn r-btn--touch" style={{ width: "100%" }} onClick={() => startSignIn()}>
                Sign in as a driver
              </button>
            )}
          </div>
        </div>

        {settingsModal}
      </div>
    );
  }

  return (
    <div className="r-window r-stack" style={{ minHeight: "100%", padding: 4, gap: 4, boxSizing: "border-box" }}>
      <div className="r-row" style={{ alignItems: "center" }}>
        <div className={`r-banner r-fill${state ? FLAG[state.flag].tone : ""}`} style={{ visibility: state ? "visible" : "hidden" }}>
          {state ? FLAG[state.flag].label : " "}
        </div>
        {live ? <div className="r-lamp r-lamp--fixed">LIVE</div> : <div className="r-lamp r-lamp--fixed r-lamp--red is-blink">OFF</div>}
        <div className={`r-lamp r-lamp--fixed${rx ? "" : " is-off"}`}>RX</div>
        <button className="r-btn r-btn--icon" aria-label="Settings" title="Settings" style={{ width: 30, padding: 0 }} onClick={() => setSettings(true)}>
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" style={{ display: "block", margin: "auto" }}>
            <path d="M6 0h4v2h2v1h1v2h2v4h-2v1h-1v2h-2v1h-2v2H6v-2H4v-1H3v-2H1V5h2V4h1V2h2zM8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" fillRule="evenodd" />
          </svg>
        </button>
      </div>

      {info && !info.race.ended && (
        <div className="r-banner">
          {(() => {
            const cd = sessionCountdown(info.session, clock);
            return `${info.race.championship ? `${info.race.championship} · ` : ""}${info.session.name}: ${cd.phase === "ended" ? "ended" : `${cd.label.toLowerCase()} ${cd.value}`}`;
          })()}
        </div>
      )}


      <div className="r-panel">
        <div className="r-header">{user ? user.username : "Public"}</div>
        {!user ? (
          <div className="r-row" style={{ padding: 4 }}>
            <button className="r-btn r-btn--touch r-fill" onClick={() => startSignIn()}>Sign in as a driver</button>
          </div>
        ) : me ? (
          <>
          <table className="r-table">
            <tbody>
              <tr><td className="is-left">Status</td><td>{status}</td></tr>
              <tr><td className="is-left">Plate</td><td>{me.plate}</td></tr>
              {me.status === "finished" && me.rawMs != null && (
                <>
                  <tr><td className="is-left">Time</td><td style={{ color: "var(--r-yellow)" }}>{fmtTime(me.rawMs)}</td></tr>
                  {me.penaltyMs > 0 && <tr><td className="is-left">Penalties</td><td className="is-red">{fmtPenalty(me.penaltyMs)}</td></tr>}
                  <tr><td className="is-left">Final</td><td className="is-green">{fmtTime(me.rawMs + me.penaltyMs)}</td></tr>
                </>
              )}
            </tbody>
          </table>
          {numbers && info && !info.race.ended && (
            <div className="r-row" style={{ padding: 4, background: "var(--r-chrome)" }}>
              <button className="r-btn r-btn--touch r-fill" onClick={giveNumber}>{myNumber != null ? `Copy number ${myNumber}` : "Get my number"}</button>
            </div>
          )}
          {me.status === "onstage" && info?.session.type !== "race" && (
            <div className="r-row" style={{ padding: 4, background: "var(--r-chrome)" }}>
              <button className="r-btn r-btn--touch is-danger r-fill" onClick={() => setConfirmDnf(true)}>DNF</button>
            </div>
          )}
          </>
        ) : (
          <div className="r-empty">No run staged for {user.username}.</div>
        )}
      </div>

      {info && !info.race.ended && <DriverTrackMap trackId={info.race.trackId} />}

      {questions.map((m) => (
        <div className="r-panel" key={m.id}>
          <div className="r-header">Question</div>
          <div className="r-stack" style={{ padding: 4, background: "var(--r-chrome)" }}>
            <div className="r-text">{m.text}</div>
            <div className="r-grid" style={{ ["--cols" as string]: m.ask!.yesNo ? 2 : 1 }}>
              {m.ask!.options.map((o, i) => (
                <button
                  key={i}
                  className={`r-btn r-btn--answer${m.ask!.yesNo ? (i === 0 ? " is-yes" : " is-no") : ""}`}
                  onClick={async () => {
                    let err = "";
                    for (const c of open.filter((n) => sameAs(n, m))) err = (await answerAsk(id, c.id, i)) || err;
                    if (err) toast(err === "answered" ? "Already answered." : "Answer not sent.");
                  }}
                >
                  {o}
                </button>
              ))}
            </div>
          </div>
        </div>
      ))}

      <div className="r-panel r-fill" style={{ display: "flex", flexDirection: "column", minHeight: 120 }}>
        <div className="r-header">Radio</div>
        <div className="r-log r-log--wrap r-fill" ref={transcript}>
          {messages.map((m) => (
            <div className={`r-log__line${m.tone ? ` is-${m.tone}` : ""}`} key={m.id}>{hhmm(m.at)} {m.text}</div>
          ))}
        </div>
        {user && (
          <div className="r-row" style={{ padding: 4 }}>
            <input className="r-field r-fill" aria-label={hasTeam ? "Message to team" : "Message to stewards"} disabled={!hasRun} placeholder={hasRun ? undefined : "You are not entered in this session"} maxLength={200} value={chat} onChange={(e) => setChat(e.target.value)} onKeyDown={(e) => e.key === "Enter" && sendChat()} />
            <button className="r-btn r-btn--touch" style={{ width: 90 }} disabled={!hasRun || !chat.trim()} onClick={sendChat}>Send</button>
          </div>
        )}
      </div>

      {confirmDnf && (
        <Dialog
          title="DNF"
          size="s"
          onClose={() => setConfirmDnf(false)}
          foot={
            <>
              <button className="r-btn" onClick={() => setConfirmDnf(false)}>Cancel</button>
              <button
                className="r-btn"
                onClick={async () => {
                  const err = await driverDnf(id);
                  if (err) toast(err === "not_running" ? "You are not on stage." : "DNF not sent.");
                  setConfirmDnf(false);
                }}
              >
                DNF
              </button>
            </>
          }
        >
          <div>Mark yourself as did not finish? A steward can withdraw it.</div>
        </Dialog>
      )}

      {settingsModal}
    </div>
  );
}
