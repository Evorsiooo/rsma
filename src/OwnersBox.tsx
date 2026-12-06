import { useCallback, useEffect, useState } from "react";
import { ownersApi, type OwnersView } from "./api";
import { useMe } from "./me";
import { Bd, Box } from "./site/parts";
import { toast } from "./ui";

const ERRORS: Record<string, string> = {
  invalid_car: "Pick a car from the list.",
  already_entered: "You have already entered a car.",
  already_driver: "That person already drives a car in this event.",
  is_owner: "The owner is already in the car.",
  is_owner_elsewhere: "That person owns another car in this event.",
  no_such_roblox_user: "No Roblox user has that username.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  invalid_username: "Enter a Roblox username.",
  race_ended: "This event has ended.",
  forbidden: "Not allowed.",
};
const say = (e: string) => toast(ERRORS[e] ?? "Request failed.");

/** Copies the driver's number for the chat. */
export function copyNumber(n: number | string) {
  navigator.clipboard?.writeText(String(n)).then(() => toast(`Copied ${n}.`, "green"), () => toast("Could not copy. The number is " + n + "."));
}

/** The driver's number for an event, when the event uses numbers: asked for once, copied for the chat. Nothing when the event has none. */
export function OwnersBox({ raceId }: { raceId: string }) {
  const { me } = useMe();
  const [v, setV] = useState<OwnersView | null>(null);
  const reload = useCallback(() => {
    if (me) ownersApi.get(raceId).then(setV, () => setV(null));
  }, [raceId, me]);
  useEffect(reload, [reload]);
  if (!me || !v || !v.settings.numbers || me.via !== "roblox") return null;
  return (
    <Box title="Driver number">
      <Bd bar>
        {v.number == null ? (
          <button className="btn pri" onClick={async () => { const r = await ownersApi.number(raceId); if (!r.ok) say((r as { error: string }).error); reload(); }}>Get my number</button>
        ) : (
          <>
            <b style={{ fontSize: 18 }}>{v.number}</b>
            <button className="btn" onClick={() => copyNumber(v.number!)}>Copy number</button>
            <span className="mute">Paste it in the chat when stewards ask.</span>
          </>
        )}
      </Bd>
    </Box>
  );
}
