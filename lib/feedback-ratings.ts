export type RatingTotals = { count: number; totalStars: number };
export type FeedbackRatings = { published: RatingTotals; housing: RatingTotals | null };

export function ratingTotals(value: unknown): RatingTotals {
  const { count, totalStars } = (value ?? {}) as RatingTotals;
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(totalStars)
    || totalStars < count || totalStars > 5 * count) throw new Error("Invalid rating totals");
  return { count, totalStars };
}

export function summarizeRatings({ published, housing }: FeedbackRatings) {
  const count = published.count + (housing?.count ?? 0);
  const stars = published.totalStars + (housing?.totalStars ?? 0);
  return { count, average: count ? stars / count : null };
}
