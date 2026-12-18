import { z } from "zod";
import { publicSupabase, staffAdminClient } from "@/lib/server";
import { guestEnquiryDigest, GUEST_ENQUIRY_TOKEN_PATTERN } from "@/lib/guest-enquiries";
import { BodyReadError, readJsonBody } from "@/lib/request-body";
import { request as boundedRequest } from "@/lib/requests";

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
    return respond({ conversations: data }, 200);
  } catch { return respond({ error: "Chat is temporarily unavailable." }, 503); }
}
