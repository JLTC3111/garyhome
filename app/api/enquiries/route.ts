import { z } from "zod";
import { publicSupabase } from "@/lib/server";
import { readJsonBody, BodyReadError } from "@/lib/request-body";
import { savePublicIntake } from "@/lib/public-intake";
import { createGuestEnquiryToken, guestEnquiryDigest, guestEnquiryReference } from "@/lib/guest-enquiries";

const enquiry = z.object({
  name: z.string().trim().max(120).refine(value => !value || value.length >= 2).default(""),
  email: z.string().trim().email().max(254),
  phone: z.string().trim().max(40).default(""), message: z.string().trim().min(1).max(4000),
  property_id: z.string().uuid().nullable().default(null),
  preferred_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
  kind: z.enum(["viewing", "general", "landlord"]).default("general"), consent: z.literal(true),
  website: z.string().max(0).optional(),
  source: z.enum(["contact", "chat"]).default("contact"),
});
// Best-effort abuse protection per server instance, in addition to database validation.
const requests = new Map<string, number[]>();
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  if (origin && origin !== new URL(request.url).origin) return Response.json({ error: "Invalid origin." }, { status: 403 });
  if (Number(request.headers.get("content-length") || 0) > 16000) return Response.json({ error: "Request too large." }, { status: 413 });
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer (\S+)$/i)?.[1];
  if (authorization && !token) return Response.json({ error: "Please sign in again before sending this request." }, { status: 401 });
  const db = publicSupabase(token);
  if (!db) return Response.json({ error: "Online requests are not connected yet. Please call or email the team." }, { status: 503 });
  let userId: string | null = null;
  if (token) {
    try {
      const { data, error } = await db.auth.getUser(token);
      if (error || !data.user) return Response.json({ error: "Please sign in again before sending this request." }, { status: 401 });
      userId = data.user.id;
    } catch { return Response.json({ error: "Couldn’t verify your account. Reconnect before sending this request." }, { status: 503 }); }
  }
  let input: unknown;
  try { input = await readJsonBody(request, 16000); }
  catch (error) { return Response.json({ error: error instanceof BodyReadError && error.status === 413 ? "Request too large." : "Invalid request." }, { status: error instanceof BodyReadError ? error.status : 503 }); }
  if(input&&typeof input==="object"&&"property_ids" in input)return Response.json({error:"Choose one property to request a viewing."},{status:400});
  const parsed = enquiry.safeParse(input);
  if (!parsed.success) return Response.json({ error: "Please check your name, email, message, and consent." }, { status: 400 });
  const liveChat = parsed.data.source === "chat";
  if (liveChat ? parsed.data.message.length > 2000 || parsed.data.kind !== "general" || parsed.data.property_id !== null || parsed.data.preferred_date !== null
    : parsed.data.message.length < 10 || (userId && !parsed.data.name)) return Response.json({ error: "Please check your name, email, message, and consent." }, { status: 400 });
  const date = parsed.data.preferred_date;
  if (date && (date < new Date().toISOString().slice(0, 10) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date)) return Response.json({ error: "Choose a valid future viewing date." }, { status: 400 });
  // Use the hosting platform's trusted header. On Vercel, a client-supplied
  // Cloudflare header must not choose the rate-limit bucket.
  const ip = (process.env.VERCEL === "1"
    ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    : request.headers.get("cf-connecting-ip")) || "local";
  const now = Date.now();
  for (const [key, times] of requests) if (times.every(t => now - t > 600000)) requests.delete(key);
  const recent = (requests.get(ip) || []).filter(t => now - t < 600000);
  if (recent.length >= 5) return Response.json({ error: "Please wait a few minutes before sending another request." }, { status: 429 });
  requests.set(ip, [...recent, now]);
  const { website: _website, source: _source, ...record } = parsed.data;
  try {
    const guestToken = userId ? undefined : createGuestEnquiryToken();
    const guestDigest = guestToken ? await guestEnquiryDigest(guestToken) : undefined;
    const { data, error } = await savePublicIntake(request, "enquiry", record, userId, guestDigest, liveChat);
    if (error) return Response.json({ error: "We couldn’t save your request. Please try again or contact the team directly." }, { status: 503 });
    if (!data) return Response.json({ error: "Please wait a few minutes before sending another request." }, { status: 429 });
    return Response.json({ ok: true, enquiry_id: String(data), ...(guestToken ? { guest: { token: guestToken, id: String(data), reference: guestEnquiryReference(String(data)) } } : {}) }, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch { return Response.json({ error: "We couldn’t confirm your request. Check with the team before trying again." }, { status: 503 }); }
}
