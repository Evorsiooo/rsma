import { useEffect, useRef, useState, type ReactNode } from "react";
import { fmtClock, fmtClockLcd, isLongClock, sessionPhase } from "../shared/sessions";
import type { SessionSummary } from "../shared/types";
import { FLAGMAN, PFX } from "./side";

/** Server-synchronised clock in ms, refreshed every 100 ms while `active`. */
export function useNow(offset: number, active = true) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setNow(Date.now() + offset), 100);
    setNow(Date.now() + offset);
    return () => clearInterval(t);
  }, [offset, active]);
  return now;
}

/** Server-synchronised clock that ticks twice a second; enough for a countdown. */
export function useClock(offset: number) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now() + offset), 500);
    setNow(Date.now() + offset);
    return () => clearInterval(t);
  }, [offset]);
  return now;
}

/** Countdown for a session: time to its end, to its start, or ended. Also the label for it. */
export function sessionCountdown(s: Pick<SessionSummary, "startsAt" | "endsAt">, now: number) {
  const p = sessionPhase(s, now);
  return {
    phase: p.phase,
    label: p.phase === "upcoming" ? "Starts in" : p.phase === "running" ? "Ends in" : "Session",
    value: p.phase === "ended" ? "Ended" : fmtClock(p.ms),
    lcd: p.phase === "ended" ? "--:--" : fmtClockLcd(p.ms),
    /** Header for the display: names the units when the display shows days:hours:minutes. */
    header: p.phase === "ended" ? "Session ended" : isLongClock(p.ms) ? `${p.phase === "upcoming" ? "Starts" : "Ends"} D:HH:MM` : p.phase === "upcoming" ? "Session starts" : "Session ends",
    ms: p.ms,
  };
}

/** mm:ss.t for running clocks. */
export function fmtLive(ms: number) {
  const t = Math.max(0, ms);
  const m = Math.floor(t / 60000);
  const s = Math.floor((t % 60000) / 1000);
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.${Math.floor((t % 1000) / 100)}`;
}

export function toast(text: string, tone: "red" | "green" | "teal" = "red") {
  if (FLAGMAN) {
    (window as unknown as { RSMA: { toast: (o: { text: string; tone: string }) => void } }).RSMA.toast({ text, tone });
    return;
  }
  // The website's own toast: same markup as the kit's, with the website's class names.
  let box = document.querySelector(".s-toasts");
  if (!box) {
    box = document.createElement("div");
    box.className = "s-toasts";
    box.setAttribute("role", "status");
    box.setAttribute("aria-live", "polite");
    document.body.appendChild(box);
  }
  const t = document.createElement("div");
  t.className = `s-banner is-${tone}`;
  t.textContent = text;
  box.appendChild(t);
  setTimeout(() => t.remove(), 4000);
}

interface DialogProps {
  title: string;
  onClose: () => void;
  size?: "s" | "l";
  /** Width in px, for a dialog wider than the large size (the kit sets it with --w). */
  width?: number;
  children: ReactNode;
  foot: ReactNode;
}

/** Modal dialog: Esc closes, focus moves in and returns, Tab stays inside. */
export function Dialog({ title, onClose, size, width, children, foot }: DialogProps) {
  const box = useRef<HTMLDivElement>(null);
  // Parents pass a new onClose every render; keep it in a ref so the focus effect runs once, on open.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    const focusable = () =>
      Array.from(box.current!.querySelectorAll<HTMLElement>("button:not(:disabled),input:not(:disabled),select,textarea"));
    focusable()[0]?.focus();
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return close.current();
      if (e.key !== "Tab") return;
      const l = focusable();
      if (!l.length) return;
      const first = l[0];
      const last = l[l.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      prev?.focus?.();
    };
  }, []);
  return (
    <div className={`${PFX}-backdrop`}>
      <div className={`${PFX}-dialog${size ? ` ${PFX}-dialog--${size}` : ""}`} style={width ? ({ "--w": `${width}px` } as React.CSSProperties) : undefined} role="dialog" aria-modal="true" aria-label={title} ref={box}>
        <div className={`${PFX}-header`}>{title}</div>
        <div className={`${PFX}-dialog__body`}>{children}</div>
        <div className={`${PFX}-dialog__foot`}>{foot}</div>
      </div>
    </div>
  );
}
