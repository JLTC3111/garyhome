"use client";
import { useCallback } from "react";
import { useSite } from "./site-context";
import { fetchWithDeadline } from "@/lib/requests";
import type { GuestEnquiryConversation, GuestEnquiryLink } from "@/lib/guest-enquiries";
import type { ChatAccess, ChatAvailability, ChatSummary, SavedGuestConversation } from "@/lib/home-chat";

export class HomeChatError extends Error {
  constructor(readonly status: number) { super("Chat request failed"); }
}

async function chatRequest<T>(url: string, body?: object, token?: string, signal?: AbortSignal): Promise<T> {
  const response = await fetchWithDeadline(url, {
    method: body ? "POST" : "GET", cache: "no-store", signal,
    ...(body ? { headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new HomeChatError(response.status);
  return response.json() as Promise<T>;
}

export function readChatAvailability(signal?: AbortSignal) {
  return chatRequest<ChatAvailability>("/api/enquiries/chat", undefined, undefined, signal);
}

export function useHomeChatApi() {
  const { accountTask, user } = useSite();
  const account = useCallback(<T,>(url: string, body: object, signal?: AbortSignal): Promise<T> => accountTask(async (db, accountSignal) => {
    const { data, error } = await db.auth.getSession();
    if (error || !data.session) throw new HomeChatError(401);
    return chatRequest<T>(url, body, data.session.access_token, signal ? AbortSignal.any([signal, accountSignal]) : accountSignal);
  }), [accountTask]);

  const conversation = useCallback(async (access: ChatAccess, markRead: boolean, reply?: { reply: string; reply_id: string }, signal?: AbortSignal) => {
    const data = "token" in access
      ? await chatRequest<GuestEnquiryConversation>("/api/enquiries/conversation", { token: access.token, mark_read: markRead, ...reply }, undefined, signal)
      : await account<GuestEnquiryConversation>("/api/enquiries/conversation", { enquiry_id: access.enquiryId, mark_read: markRead, ...reply }, signal);
    if (!data?.enquiry?.id || !Array.isArray(data.messages)) throw new HomeChatError(503);
    return data;
  }, [account]);

  const summaries = useCallback(async (links: SavedGuestConversation[], signal?: AbortSignal) => {
    type Result = { conversations: ChatSummary[] };
    if (user?.id) return (await account<Result>("/api/enquiries/chat", {}, signal)).conversations;
    const results: ChatSummary[] = [];
    for (let index = 0; index < links.length; index += 100) {
      const data = await chatRequest<Result>("/api/enquiries/chat", { tokens: links.slice(index, index + 100).map(link => link.token) }, undefined, signal);
      results.push(...data.conversations);
    }
    return results.sort((a, b) => b.last_activity_at.localeCompare(a.last_activity_at));
  }, [account, user?.id]);

  const start = useCallback((details: { email: string; name: string; message: string; consent: boolean }) => {
    const body = { ...details, source: "chat" };
    type Result = { ok: boolean; enquiry_id: string; guest?: GuestEnquiryLink };
    return user?.id ? account<Result>("/api/enquiries", body) : chatRequest<Result>("/api/enquiries", body);
  }, [account, user?.id]);
  return { conversation, summaries, start };
}
