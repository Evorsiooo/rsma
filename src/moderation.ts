import { INAPPROPRIATE, isClean } from "../shared/moderation";
import { toast } from "./ui";

/** Offensive words are refused by the server in every request. Here: say so once, whichever page sent it, and mark the field while typing. */
export function installModeration() {
  const real = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const res = await real(...args);
    if (res.status === 400 && (res.headers.get("content-type") ?? "").includes("json")) {
      const body = (await res.clone().json().catch(() => null)) as { error?: string } | null;
      if (body?.error === "inappropriate") toast(INAPPROPRIATE);
    }
    return res;
  };
  // Fields that hold a Roblox username or a code are not checked: Roblox moderates names itself.
  const exempt = /roblox|username|user name|code|password/i;
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return;
    if (el instanceof HTMLInputElement && !["text", "search", ""].includes(el.type)) return;
    if (exempt.test(`${el.getAttribute("aria-label") ?? ""} ${el.placeholder} ${el.id}`) && !/discord/i.test(`${el.getAttribute("aria-label") ?? ""} ${el.id}`)) return;
    const bad = !isClean(el.value);
    el.setAttribute("aria-invalid", String(bad));
    el.title = bad ? INAPPROPRIATE : "";
  });
}
