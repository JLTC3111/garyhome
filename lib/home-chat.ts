import { GUEST_ENQUIRY_TOKEN_PATTERN, type EnquiryActivity, type GuestEnquiryLink } from "./guest-enquiries";
import type { Enquiry } from "./types";

export const HOME_CHAT_SUPPORT_TOPIC = "gary-home:support";
export const HOME_CHAT_CHANGED = "gary-home-enquiries-changed";
export const HOME_CHAT_LINKS_KEY = "gary-home-private-conversations-v1";
export const OPEN_HOME_CHAT = "gary-home-open-chat";
export function openHomeChat(enquiryId?: string) {
  window.dispatchEvent(new CustomEvent(OPEN_HOME_CHAT, { detail: { enquiryId } }));
}
export function enquiryChatTopic(id: string) { return `gary-home:enquiry:${id}`; }

export type ChatAccess = { token: string } | { enquiryId: string };
export type SavedGuestConversation = GuestEnquiryLink & { id: string };
/** Working hours are 09:00–17:00 every day in Hanoi, which has no daylight saving time. Worked out without a request. */
export function withinChatHours(now = new Date()) { const hour = (now.getUTCHours() + 7) % 24; return hour >= 9 && hour < 17; }
export type ChatAvailability = { server_time: string; available_until: string | null; available_count: number; within_hours: boolean };
export type ChatSummary = Pick<Enquiry, "id" | "kind" | "status" | "created_at" | "live_chat"> & {
  subject: string; last_activity_at: string; unread_count: number; latest_kind: EnquiryActivity["kind"] | null;
  /** A reply from the team is among the unread notices. */ reply_waiting?: boolean;
};

let memoryLinks: SavedGuestConversation[] = [];
let storageUnavailable = false;

function isSavedLink(value: unknown): value is SavedGuestConversation {
  const link = value as SavedGuestConversation | null;
  return !!link && typeof link.id === "string" && /^[0-9a-f-]{36}$/i.test(link.id)
    && typeof link.reference === "string" && GUEST_ENQUIRY_TOKEN_PATTERN.test(link.token);
}

export function savedGuestConversations(): SavedGuestConversation[] {
  if (typeof window === "undefined") return [];
  if (storageUnavailable) return memoryLinks;
  try {
    const value = JSON.parse(window.localStorage.getItem(HOME_CHAT_LINKS_KEY) || "[]") as unknown;
    if (Array.isArray(value)) memoryLinks = value.filter(isSavedLink);
    return Array.isArray(value) ? [...memoryLinks] : [];
  } catch { storageUnavailable = true; return memoryLinks; }
}

export function notifyHomeEnquiryChanged() {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(HOME_CHAT_CHANGED));
}

function storeLinks(links: SavedGuestConversation[]) {
  memoryLinks = links;
  try { window.localStorage.setItem(HOME_CHAT_LINKS_KEY, JSON.stringify(links)); storageUnavailable = false; }
  catch { storageUnavailable = true; }
  notifyHomeEnquiryChanged();
}

export function rememberGuestConversation(link: GuestEnquiryLink) {
  if (typeof window === "undefined" || !isSavedLink(link)) return;
  storeLinks([link, ...savedGuestConversations().filter(previous => previous.id !== link.id)]);
}

export function forgetGuestConversation(id: string) {
  if (typeof window === "undefined") return;
  storeLinks(savedGuestConversations().filter(link => link.id !== id));
}
