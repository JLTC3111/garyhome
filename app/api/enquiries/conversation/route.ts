import { z } from "zod";
import { publicSupabase, staffAdminClient } from "@/lib/server";
import { guestEnquiryDigest, GUEST_ENQUIRY_TOKEN_PATTERN } from "@/lib/guest-enquiries";
import { BodyReadError, readJsonBody } from "@/lib/request-body";
import { request as boundedRequest } from "@/lib/requests";

const replyFields = {
  reply: z.string().trim().min(1).max(2000).optional(),
  reply_id: z.string().uuid().optional(),
  mark_read: z.boolean().default(false),
};
const inputSchema = z.union([
  z.object({ token: z.string().regex(GUEST_ENQUIRY_TOKEN_PATTERN), ...replyFields }).strict(),
  z.object({ enquiry_id: z.string().uuid(), ...replyFields }).strict(),
]).refine(value => (value.reply === undefined) === (value.reply_id === undefined));

function respond(body: object, status: number) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return respond({ error: "Invalid origin." }, 403);
  let input: unknown;
  try { input = await readJsonBody(request, 12000); }
  catch (error) {
    const status = error instanceof BodyReadError ? error.status : 503;
    return respond({ error: status === 413 ? "Request too large." : "Invalid request." }, status);
  }
  const parsed = inputSchema.safeParse(input);
  if (!parsed.success) return respond({ error: "Invalid conversation request." }, 400);
  const db = staffAdminClient();
  if (!db) return respond({ error: "The conversation is temporarily unavailable." }, 503);
  try {
    const value = parsed.data;
    const reply = { reply_id: value.reply_id ?? null, reply_body: value.reply ?? null, mark_read: value.mark_read };
    let result;
    if ("token" in value) {
      const linkDigest = await guestEnquiryDigest(value.token);
      result = await boundedRequest(signal => db.rpc("home_guest_conversation", { link_digest: linkDigest, ...reply }).abortSignal(signal));
    } else {
      const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
      const auth = token ? publicSupabase(token) : null;
      if (!token || !auth) return respond({ error: "Please sign in again." }, 401);
      const { data: session, error: authError } = await auth.auth.getUser(token);
      if (authError || !session.user) return respond({ error: "Please sign in again." }, 401);
      const replyKey = await guestEnquiryDigest(`GaryHome/account-reply/${session.user.id}/${value.enquiry_id}`);
      result = await boundedRequest(signal => db.rpc("home_account_conversation", {
        verified_user: session.user.id, target_enquiry: value.enquiry_id, reply_key: replyKey, ...reply,
      }).abortSignal(signal));
    }
    const { data, error } = result;
    if (error?.code === "GH429") return respond({ error: "Please wait a moment before sending another reply." }, 429);
    if (error) return respond({ error: "The conversation is temporarily unavailable." }, 503);
    if (!data) return respond({ error: "This conversation link is unavailable." }, 404);
    return respond(data, 200);
  } catch {
    return respond({ error: "The conversation is temporarily unavailable." }, 503);
  }
}
