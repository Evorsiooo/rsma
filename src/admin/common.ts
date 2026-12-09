import type { SessionType } from "../../shared/types";
import { toast } from "../ui";

export const ERRORS: Record<string, string> = {
  invalid_car: "Choose a car.",
  other_cars_off: "This event only takes cars from the list.",
  too_many_drivers: "That is more drivers than one car can have.",
  already_driver: "That person already drives a car in this event.",
  is_owner_elsewhere: "That person has entered another car in this event.",
  cars_off: "This event does not ask for cars. Turn it on under Event settings.",
  independents_closed: "No session of this event takes independent drivers.",
  inappropriate: "That text is not allowed.",
  invalid: "Invalid value. For teams, set a car (factory) or a factory team (customer).",
  invalid_username: "Enter a Roblox username (3-20 letters, numbers or underscores).",
  no_such_roblox_user: "No Roblox user with that name.",
  lookup_failed: "Could not reach Roblox. Try again in a moment.",
  last_admin: "There must be at least one admin.",
  forbidden: "Not allowed.",
  not_found: "Not found.",
  not_archived: "Archive the race before deleting it.",
  name_taken: "That name is already used.",
  invalid_times: "The end must be after the start.",
  invalid_link: "That session cannot be linked: it must be in this event and not follow this session.",
  has_registrations: "This session has registrations of its own. Remove them before linking it.",
  has_cars: "Cars are entered. Remove them before turning endurance off.",
  has_principal: "This team already has a Team Principal.",
  invalid_roles: "Pick at least one role.",
  has_customers: "Customer teams still run this factory team's car.",
  invalid_url: "Enter a valid URL (starting with http:// or https://).",
  no_webhook: "Enter or save a webhook URL first.",
  delivery_failed: "Discord rejected the test message. Check your webhook URL.",
};
export const say = (e: string) => toast(ERRORS[e] ?? "Request failed.");

/** Value for <input type="datetime-local"> in the browser's time zone. */
export const toLocalInput = (ms: number) => {
  const d = new Date(ms - new Date(ms).getTimezoneOffset() * 60000);
  return d.toISOString().slice(0, 16);
};
export const fromLocalInput = (v: string) => (v ? new Date(v).getTime() : NaN);
export const inDays = (n: number) => toLocalInput(Date.now() + n * 86400_000);

export const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
/** Times shown in the admin name the browser's time zone, like the registration pages do. */
export const zoneFmt = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZoneName: "short" });

export const TYPE_LABEL: Record<SessionType, string> = { practice: "Practice", timed: "Time trial", race: "Race" };
