import type { SupabaseClient } from "@supabase/supabase-js";
import { cachedPublicRead, publicSupabase } from "@/lib/server";
import { ratingTotals, type RatingTotals } from "@/lib/feedback-ratings";
import { PUBLISHED_FEEDBACK_TAG } from "@/lib/page-cache";

const headers = { "Cache-Control": "no-store" };

// Only read public stars. The 6/50 review-card limits must not affect the average.
// Connect counts all its own stars, so its published reviews are left out here.
async function publishedRatings(db: SupabaseClient, signal: AbortSignal, knowsSource = true): Promise<RatingTotals> {
  let rows = 0, stars = 0, expected: number | null = null;
  do {
    const stored = db.from("feedback_public").select("rating", { count: "exact" });
    const { data, count, error } = await (knowsSource ? stored.eq("source", "home") : stored)
      .order("id").range(rows, rows + 999).abortSignal(signal);
    // 42703: a database without the Connect reviews update has no such column, and no such reviews.
    if (knowsSource && error?.code === "42703") return publishedRatings(db, signal, false);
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

export async function GET() {
  try {
    const db = publicSupabase();
    if (!db) throw new Error("Feedback unavailable");
    // Cached public aggregate reads use their own deadline so a disconnected
    // visitor cannot cancel a refresh shared by other visitors.
    const [published, housing] = await Promise.all([
      cachedPublicRead(["feedback-ratings"], () => publishedRatings(db, AbortSignal.timeout(8000)), 60, PUBLISHED_FEEDBACK_TAG),
      cachedPublicRead(["housing-ratings"], () => housingRatings(AbortSignal.timeout(8000)), 300).catch(() => null),
    ]);
    return Response.json({ published, housing }, { headers: {
      "Cache-Control": housing ? "public, max-age=60, s-maxage=300, stale-while-revalidate=60" : "public, max-age=15, s-maxage=30",
      "Netlify-Cache-Tag": PUBLISHED_FEEDBACK_TAG,
    } });
  } catch {
    return Response.json({ error: "Ratings unavailable" }, { status: 503, headers });
  }
}
