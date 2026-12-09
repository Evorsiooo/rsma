import type { ReactNode } from "react";
import { startSignIn } from "./access";
import { Link } from "react-router-dom";
import { api } from "./api";
import { useMe } from "./me";

export const VERSION = "v0.1.0";
export const DISCORD_URL = "https://discord.gg/29TEDUnRR7";

/** Top bar: brand link, optional left items, then the signed-in user or the sign-in button. */
export function Topbar({ children, end }: { children?: ReactNode; end?: ReactNode }) {
  const { me, setMe } = useMe();
  return (
    <div className="r-topbar">
      <span className="r-text">FLAGMAN</span>
      <Link to="/" className="r-text r-text--dim" style={{ textDecoration: "underline" }}>
        RSMA site
      </Link>
      {children}
      <div className="r-topbar__end">
        {me ? (
          <>
            <span className="r-user">
              <span className="r-avatar">{me.username[0].toUpperCase()}</span>
              {me.username}
            </span>
            <button
              className="r-btn"
              onClick={async () => {
                await api.logout();
                setMe(null);
              }}
            >
              Sign out
            </button>
          </>
        ) : (
          <button className="r-btn" onClick={() => startSignIn("/")}>
            Sign in
          </button>
        )}
        {end}
      </div>
    </div>
  );
}
