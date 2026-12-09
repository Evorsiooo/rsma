import { useEffect, useRef, useState, type ButtonHTMLAttributes } from "react";

/** A button for something hard to reverse. The first press arms it (label changes, red edge); a second press within `ms` does it. Otherwise it disarms. */
export function GuardButton({ onConfirm, confirmLabel, ms = 3000, className = "", children, ...rest }: {
  onConfirm: () => void;
  /** Label while armed, e.g. "Confirm DNF". */
  confirmLabel: string;
  ms?: number;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "onClick">) {
  const [armed, setArmed] = useState(false);
  const timer = useRef<number>(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const press = () => {
    window.clearTimeout(timer.current);
    if (armed) {
      setArmed(false);
      onConfirm();
      return;
    }
    setArmed(true);
    timer.current = window.setTimeout(() => setArmed(false), ms);
  };
  return (
    <button {...rest} className={`${className}${armed ? " is-armed" : ""}`} onClick={press} onBlur={() => setArmed(false)}>
      {armed ? confirmLabel : children}
    </button>
  );
}
