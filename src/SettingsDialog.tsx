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
        <circle cx="8" cy="8" r="6.4" fill="none" stroke="currentColor" strokeWidth="2.4" strokeDasharray="1.7 1.7" />
        <path d="M8 3.2a4.8 4.8 0 1 0 0 9.6a4.8 4.8 0 1 0 0-9.6zM8 6a2 2 0 1 1 0 4a2 2 0 1 1 0-4z" fillRule="evenodd" />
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
