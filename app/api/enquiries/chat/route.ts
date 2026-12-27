import { z } from "zod";
import { publicSupabase, staffAdminClient } from "@/lib/server";
import { guestEnquiryDigest, GUEST_ENQUIRY_TOKEN_PATTERN } from "@/lib/guest-enquiries";
import { BodyReadError, readJsonBody } from "@/lib/request-body";
import { request as boundedRequest } from "@/lib/requests";
import type { ChatSummary } from "@/lib/home-chat";

function respond(body: object, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function GET() {
  const db = staffAdminClient();
  if (!db) return respond({ error: "Chat is temporarily unavailable." }, 503);
  try {
    const { data, error } = await boundedRequest(signal => db.rpc("home_chat_status").abortSignal(signal));
    return error || !data ? respond({ error: "Chat is temporarily unavailable." }, 503) : respond(data, 200);
  } catch { return respond({ error: "Chat is temporarily unavailable." }, 503); }
}

const listSchema = z.object({ tokens: z.array(z.string().regex(GUEST_ENQUIRY_TOKEN_PATTERN)).max(100).default([]) }).strict();

/** Conversations with an unread reply. The newest notice settles most of them, but a status or appointment saved after the reply hides it. */
async function waitingReplies(db: NonNullable<ReturnType<typeof staffAdminClient>>, rows: ChatSummary[]) {
  const waiting = new Set(rows.filter(row => row.unread_count > 0 && row.latest_kind === "reply").map(row => row.id));
  const unclear = rows.filter(row => row.unread_count > 1 && row.latest_kind !== "reply").map(row => row.id);
  if (!unclear.length) return waiting;
  // The list must not fail over this: without an answer the chat button only shows its number.
  const { data } = await boundedRequest(signal => db.from("enquiry_client_activity").select("enquiry_id").eq("kind", "reply").is("read_at", null).in("enquiry_id", unclear).abortSignal(signal), 5000).catch(() => ({ data: null }));
  for (const row of data ?? []) waiting.add(row.enquiry_id);
  return waiting;
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return respond({ error: "Invalid origin." }, 403);
  let input: unknown;
  try { input = await readJsonBody(request, 16000); }
  catch (error) { return respond({ error: "Invalid request." }, error instanceof BodyReadError ? error.status : 503); }
  const parsed = listSchema.safeParse(input);
  if (!parsed.success) return respond({ error: "Invalid conversation request." }, 400);
  const db = staffAdminClient();
  if (!db) return respond({ error: "Chat is temporarily unavailable." }, 503);
  try {
    const authorization = request.headers.get("authorization");
    let userId: string | null = null;
    if (authorization) {
      const token = authorization.match(/^Bearer (\S+)$/i)?.[1];
      const auth = token ? publicSupabase(token) : null;
      if (!auth || !token) return respond({ error: "Please sign in again." }, 401);
      const { data, error } = await auth.auth.getUser(token);
      if (error || !data.user) return respond({ error: "Please sign in again." }, 401);
      if (parsed.data.tokens.length) return respond({ error: "Choose an account or guest conversation." }, 400);
      userId = data.user.id;
    }
    const digests = await Promise.all([...new Set(parsed.data.tokens)].map(guestEnquiryDigest));
    const { data, error } = await boundedRequest(signal => db.rpc("home_enquiry_summaries", { verified_user: userId, link_digests: digests }).abortSignal(signal));
    if (error || !Array.isArray(data)) return respond({ error: "Chat is temporarily unavailable." }, 503);
    const rows = data as ChatSummary[], waiting = await waitingReplies(db, rows);
    return respond({ conversations: rows.map(row => ({ ...row, reply_waiting: waiting.has(row.id) })) }, 200);
  } catch { return respond({ error: "Chat is temporarily unavailable." }, 503); }
}
