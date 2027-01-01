"use client";
import { useEffect, useRef, useState } from "react";
import { RefreshCw, Star } from "lucide-react";
import { ratingTotals, summarizeRatings, type FeedbackRatings } from "@/lib/feedback-ratings";
import { fetchWithDeadline } from "@/lib/requests";
import { useSite } from "./site-context";

/** The shared totals, read once `refreshKey` is a number and again when it changes. */
function useRatings(refreshKey: number | null) {
  const [ratings, setRatings] = useState<FeedbackRatings | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (refreshKey === null) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const response = await fetchWithDeadline("/api/feedback/ratings", { signal, credentials: "omit" }, 10000);
      if (!response.ok) throw new Error("Ratings unavailable");
      const data = await response.json() as { published?: unknown; housing?: unknown };
      const published = ratingTotals(data.published);
      const housing = data.housing === null ? null : ratingTotals(data.housing);
      if (!signal.aborted) {
        setRatings({ published, housing });
        setFailed(false);
      }
    }
    void load().catch(() => { if (!signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [refreshKey, retry]);
  return { ratings, failed, reload: () => setRetry(value => value + 1) };
}

/** The average beside a heading. It loads when the section comes near, and stays away when there are no ratings to show. */
export function FeedbackRatingCard() {
  const { language, t } = useSite();
  const card = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const { ratings, failed } = useRatings(near ? 0 : null);
  useEffect(() => {
    if (!card.current) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      setNear(true);
      observer.disconnect();
    }, { rootMargin: "600px 0px" });
    observer.observe(card.current);
    return () => observer.disconnect();
  }, []);

  const { count, average } = ratings ? summarizeRatings(ratings) : { count: null, average: null };
  if (failed || count === 0) return null;
  const locale = language === "vi" ? "vi-VN" : "en-GB";
  const stars = [1, 2, 3, 4, 5].map(star => <Star key={star} size={18} fill="currentColor"/>);
  // Until the numbers arrive, an empty card keeps the space.
  return <div className="activity-rating" ref={card} data-loading={average === null ? "" : undefined}>
    {average !== null && <>
      <strong>{average.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 2 })}<span className="sr-only"> / 5</span></strong>
      <span>
        <span className="activity-rating-stars" aria-hidden="true"><span>{stars}</span><span style={{ width: `${average * 20}%` }}>{stars}</span></span>
        {t("Average from", "Trung bình từ")} {count.toLocaleString(locale)} {t(count === 1 ? "rating" : "ratings", "lượt đánh giá")}
      </span>
    </>}
  </div>;
}

export function FeedbackRatingSummary({ refreshKey }: { refreshKey: number | null }) {
  const { language, t } = useSite();
  const { ratings, failed, reload } = useRatings(refreshKey);
  const locale = language === "vi" ? "vi-VN" : "en-GB";
  const summary = ratings && summarizeRatings(ratings);
  const partial = ratings?.housing === null;
  const showNumbers = summary && (summary.count > 0 || !partial);
  return <div className="feedback-ratings" aria-live="polite" aria-atomic="true">
    {showNumbers && <div className="feedback-ratings-score">
      {summary.average !== null && <strong>
        <Star size={20} fill="currentColor" aria-hidden="true"/>
        <span>{t("Average rating", "Điểm trung bình")}</span>
        {summary.average.toLocaleString(locale, { minimumFractionDigits: 1, maximumFractionDigits: 2 })} / 5
      </strong>}
      <span>{summary.count.toLocaleString(locale)} {t(summary.count === 1 ? "rating" : "ratings", "lượt đánh giá")}</span>
    </div>}
    {ratings?.housing && <p>
      {t("Published Gary Home reviews", "Nhận xét đã đăng trên Gary Home")} ({ratings.published.count.toLocaleString(locale)})
      {" · "}{t("Connect housing ratings", "Đánh giá nhà ở từ Connect")} ({ratings.housing.count.toLocaleString(locale)})
    </p>}
    {!ratings && !failed && <p>{t("Loading ratings…", "Đang tải điểm đánh giá…")}</p>}
    {partial && <p>{t("Connect ratings are unavailable. Only published Gary Home reviews are counted.", "Chưa thể tải điểm từ Connect. Chỉ tính các nhận xét đã đăng trên Gary Home.")}</p>}
    {failed && <p>{t("Ratings could not be refreshed.", "Chưa thể cập nhật điểm đánh giá.")}</p>}
    {(failed || partial) && <button className="text-link" type="button" onClick={reload}>
      <RefreshCw size={15} aria-hidden="true"/>{t("Refresh ratings", "Tải lại điểm đánh giá")}
    </button>}
  </div>;
}
