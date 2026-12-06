import { toast } from "./ui";

/** Copies the driver's number for the chat. */
export function copyNumber(n: number | string) {
  navigator.clipboard?.writeText(String(n)).then(() => toast(`Copied ${n}.`, "green"), () => toast("Could not copy. The number is " + n + "."));
}
