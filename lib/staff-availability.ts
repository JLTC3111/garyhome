const MINUTE = 60_000;
/** How long a refresh or a short absence may restore availability without asking again. */
export const AVAILABILITY_MEMORY = 30 * MINUTE;
/** Another tab confirmed this recently, so it is still open. Hidden tabs may confirm only once a minute. */
const LIVE_TAB = 90_000;
/** Customers stop seeing a staff member this long after the last confirmation. */
export const PRESENCE_LEASE = 45_000;

/** The last choice made in any Studio tab. `changed` is when staff made it, `seen` when a tab last confirmed it. */
export type AvailabilityChoice = { available: boolean; changed: number; seen: number };
const tabKey = (staffId: string) => "gary-home-chat-available:" + staffId;
export const choiceKey = (staffId: string) => "gary-home-chat-choice:" + staffId;
const reminderKey = (staffId: string) => "gary-home-chat-reminder:" + staffId;

function read(store: () => Storage, key: string): unknown {
  try { return JSON.parse(store().getItem(key) || "null"); } catch { return null; }
}
function write(store: () => Storage, key: string, value: unknown) {
  try { store().setItem(key, JSON.stringify(value)); } catch {}
}
const tab = () => window.sessionStorage, shared = () => window.localStorage;

export function readChoice(staffId: string): AvailabilityChoice | null {
  const saved = read(shared, choiceKey(staffId)) as AvailabilityChoice | null;
  return typeof saved?.available === "boolean" && typeof saved.changed === "number" && typeof saved.seen === "number" ? saved : null;
}
/** Staff switched availability. Saving it tells every other Studio tab. */
export function chooseAvailability(staffId: string, session: string | null, now = Date.now()) {
  write(shared, choiceKey(staffId), { available: session !== null, changed: now, seen: now });
  if (session !== null) write(tab, tabKey(staffId), { session, at: now });
  else try { tab().removeItem(tabKey(staffId)); } catch {}
}
/** The server confirmed this tab. Never turns a choice back on that another tab has just turned off. */
export function confirmAvailability(staffId: string, session: string, now = Date.now()) {
  const choice = readChoice(staffId);
  if (choice && !choice.available) return;
  if (choice) write(shared, choiceKey(staffId), { ...choice, seen: now });
  write(tab, tabKey(staffId), { session, at: now });
}
/** Signing out ends availability in every tab, and is not a decision to be away today. */
export function forgetAvailability(staffId: string) {
  write(shared, choiceKey(staffId), { available: false, changed: 0, seen: 0 });
  try { tab().removeItem(tabKey(staffId)); } catch {}
}
export function availableElsewhere(choice: AvailabilityChoice | null, now = Date.now()) {
  return !!choice?.available && now >= choice.seen && now - choice.seen < LIVE_TAB;
}
/** Whether a newly opened or refreshed tab starts available, and the chat session it had. */
export function restoredAvailability(staffId: string, now = Date.now()): { available: boolean; session: string | null } {
  const choice = readChoice(staffId);
  if (choice && !choice.available) return { available: false, session: null };
  const saved = read(tab, tabKey(staffId)) as { session?: unknown; at?: unknown } | null;
  if (typeof saved?.session === "string" && typeof saved.at === "number" && now >= saved.at && now - saved.at < AVAILABILITY_MEMORY) return { available: true, session: saved.session };
  return { available: availableElsewhere(choice, now), session: null };
}

export type AvailabilityState = "off" | "connecting" | "on" | "problem";
export function availabilityState(wanted: boolean, confirmed: boolean, trouble: boolean): AvailabilityState {
  return !wanted ? "off" : confirmed ? "on" : trouble ? "problem" : "connecting";
}

const HOUR = 60 * MINUTE, DAY = 24 * HOUR, HANOI = 7 * HOUR, OPENS = 9 * HOUR, CLOSES = 17 * HOUR;
/** The latest opening or closing time, in Hanoi. The same daily hours as home_chat_status in the database. */
export function lastBoundary(now: number): { at: number; open: boolean } {
  const midnight = Math.floor((now + HANOI) / DAY) * DAY - HANOI, time = now - midnight;
  if (time >= CLOSES) return { at: midnight + CLOSES, open: false };
  if (time >= OPENS) return { at: midnight + OPENS, open: true };
  return { at: midnight - DAY + CLOSES, open: false };
}
export type Reminder = "start" | "end";
/** Due only when staff have not switched since the hours began or ended, so lunch or a late shift is left alone. */
export function dueReminder(options: { now: number; wanted: boolean; changed: number; dismissed: number }): Reminder | null {
  const { at, open } = lastBoundary(options.now);
  if (options.changed >= at || options.dismissed >= at || open === options.wanted) return null;
  return open ? "start" : "end";
}
export function readDismissedReminder(staffId: string) {
  const saved = read(shared, reminderKey(staffId));
  return typeof saved === "number" ? saved : 0;
}
export function dismissReminder(staffId: string, now = Date.now()) { write(shared, reminderKey(staffId), now); }
