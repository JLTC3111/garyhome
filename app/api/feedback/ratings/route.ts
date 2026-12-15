import type { SupabaseClient } from "@supabase/supabase-js";
import { publicSupabase } from "@/lib/server";
import { ratingTotals } from "@/lib/feedback-ratings";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

// Only read public stars. The 6/50 review-card limits must not affect the average.
async function publishedRatings(db: SupabaseClient, signal: AbortSignal) {
  let rows = 0, stars = 0, expected: number | null = null;
  do {
    const { data, count, error } = await db.from("feedback_public")
      .select("rating", { count: "exact" }).order("id").range(rows, rows + 999).abortSignal(signal);
    if (error || !data || count === null || (expected !== null && expected !== count)
      || (!data.length && rows < count)) throw new Error("Incomplete ratings");
    expected = count;
    for (const { rating } of data) {
      if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new Error("Invalid rating");
      stars += rating;
    }
    rows += data.length;
  } while (rows < expected);
  if (rows !== expected) throw new Error("Inconsistent ratings");
  return ratingTotals({ count: rows, totalStars: stars });
}

async function housingRatings(signal: AbortSignal) {
  const response = await fetch("https://connect.garyhome.vn/api/ratings/home", {
    signal, cache: "no-store", redirect: "error", credentials: "omit",
  });
  if (!response.ok) throw new Error("Connect ratings unavailable");
  return ratingTotals(await response.json());
}

export async function GET(request: Request) {
  try {
    const db = publicSupabase();
    if (!db) throw new Error("Feedback unavailable");
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
    const [published, housing] = await Promise.all([
      publishedRatings(db, signal),
      housingRatings(signal).catch(() => null),
    ]);
    return Response.json({ published, housing }, { headers });
  } catch {
    return Response.json({ error: "Ratings unavailable" }, { status: 503, headers });
  }
}
