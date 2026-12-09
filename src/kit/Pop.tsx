import { useEffect, useRef, type ReactNode } from "react";

/** A small window tied to its place (see r-pop in flagman.css). Closes on Escape or a press outside it. Render it inside an element with class r-popanchor. */
export function Pop({ title, onClose, width, down, children, foot }: { title: string; onClose: () => void; width?: number; down?: boolean; children: ReactNode; foot?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    const down = (e: PointerEvent) => ref.current && !ref.current.contains(e.target as Node) && onClose();
    window.addEventListener("keydown", key);
    window.addEventListener("pointerdown", down, true);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("pointerdown", down, true);
    };
  }, [onClose]);
  return (
    <div className={`r-dialog r-pop${down ? " r-pop--down" : ""}`} role="dialog" aria-label={title} ref={ref} style={width ? ({ ["--w" as string]: `${width}px` } as React.CSSProperties) : undefined}>
      <div className="r-header">{title}</div>
      <div className="r-dialog__body">{children}</div>
      {foot && <div className="r-dialog__foot">{foot}</div>}
    </div>
  );
}
