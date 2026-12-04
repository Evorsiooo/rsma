import type { Command } from "../shared/commands";
import type { RaceState } from "../shared/race";
import { AudioSettingsBody, type AudioSettingsDialogProps } from "./AudioSettings";
import { RulesEditor } from "./steward/Dialogs";
import { Dialog } from "./ui";

type Send = (cmd: Command) => Promise<boolean>;

/** Gear button for the top bar; the same icon as the driver pop-out. */
export function SettingsButton({ onClick }: { onClick: () => void }) {
  return (
    <button className="r-btn r-btn--icon" aria-label="Settings" title="Settings" style={{ width: 30, padding: 0 }} onClick={onClick}>
      <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor" style={{ display: "block", margin: "auto" }}>
        <path d="M6 0h4v2h2v1h1v2h2v4h-2v1h-1v2h-2v1h-2v2H6v-2H4v-1H3v-2H1V5h2V4h1V2h2zM8 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6z" fillRule="evenodd" />
      </svg>
    </button>
  );
}

/** Settings opened from the gear in the top bar: audio for everyone, penalty rules for stewards. */
export function SettingsDialog({ rules, ...audio }: AudioSettingsDialogProps & { rules?: { state: RaceState; send: Send } }) {
  return (
    <Dialog title="Settings" size="l" onClose={audio.onClose} foot={<button className="r-btn" onClick={audio.onClose}>Close</button>}>
      <div className="r-section"><span>Audio</span></div>
      <AudioSettingsBody {...audio} />
      {rules && (
        <>
          <div className="r-section"><span>Penalty rules</span></div>
          <RulesEditor state={rules.state} send={rules.send} />
        </>
      )}
    </Dialog>
  );
}
