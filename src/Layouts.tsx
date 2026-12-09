import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Boot, type BootData } from "./Boot";
import { SiteBoot } from "./site/parts";
import { SiteShell } from "./site/SiteShell";

/** Data fetched at start-up, shared by the website pages. */
const DataContext = createContext<BootData | null>(null);
export const useBootData = () => useContext(DataContext);

/** The RSMA website: shell around every page, a loading box until the first data arrives. */
export function SiteLayout({ data, onData }: { data: BootData | null; onData: (d: BootData) => void }) {
  const { pathname } = useLocation();
  const legal = pathname === "/terms" || pathname === "/privacy";
  const body = !data && !legal ? <SiteBoot onReady={onData} /> : <Outlet />;
  return (
    <DataContext.Provider value={data}>
      <SiteShell>{body}</SiteShell>
    </DataContext.Provider>
  );
}

/** Flagman: the standalone software (steward, team and driver pages). It shows its own loading screen each time it is opened. */
export function FlagmanLayout({ onData }: { onData: (d: BootData) => void }) {
  const [ready, setReady] = useState(false);
  const done = useCallback(
    (d: BootData) => {
      onData(d);
      setReady(true);
    },
    [onData],
  );
  if (!ready) return <Boot onReady={done} minMs={900} />;
  return <Outlet />;
}
