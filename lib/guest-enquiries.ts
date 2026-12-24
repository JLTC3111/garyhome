import type { Enquiry } from "./types";

export const GUEST_ENQUIRY_PATH = "/enquiry";
export const GUEST_ENQUIRY_TOKEN_PATTERN = /^[0-9a-f]{64}$/;

function hex(bytes: Uint8Array) {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export function createGuestEnquiryToken() {
  return hex(crypto.getRandomValues(new Uint8Array(32)));
}

export async function guestEnquiryDigest(token: string) {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token))));
}

export function guestEnquiryReference(id: string) {
  return "GH-" + id.replace(/-/g, "").slice(0, 12).toUpperCase();
}

export type GuestEnquiryLink = { token: string; reference: string; id?: string };
export type EnquiryMessage = { id: string; sender: "guest" | "customer" | "team"; message: string; created_at: string; author_name?: string };
export type EnquiryActivity = { id: string; kind: "received" | "updated" | "reply"; created_at: string; read_at: string | null };
export type GuestEnquiryConversation = {
  enquiry: Pick<Enquiry, "id" | "message" | "kind" | "status" | "created_at" | "appointment_at" | "cancelled_at" | "customer_update">;
  messages: EnquiryMessage[];
  notifications?: EnquiryActivity[];
  unread_count?: number;
};
