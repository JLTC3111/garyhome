"use client";
import Link from "./localized-link";
import { MessageSquare,RefreshCw,Reply,Star } from "lucide-react";
import { useSite } from "./site-context";
import { FeedbackRatingSummary } from "./feedback-ratings";
import { usePublicFeedback } from "./use-public-feedback";
import { isPublicRental,listingCode } from "@/lib/rentals";
import { UNNAMED_CUSTOMER,type PublicFeedback } from "@/lib/submissions";
export function PublishedFeedback({initialReviews=[],unavailable=false,compact=false,testimonials=false}:{initialReviews?:PublicFeedback[];unavailable?:boolean;compact?:boolean;testimonials?:boolean}){
 const {t,language,content}=useSite(),{reviews,failed,refresh,ratingsVersion}=usePublicFeedback(initialReviews,unavailable,compact?6:50),Heading=compact?"h3":"h2";
 const checked=<p className="muted">{t("Our team reads written reviews before publishing them.","Đội ngũ của chúng tôi đọc các nhận xét trước khi đăng.")}</p>;
 // The testimonials section names the tab and shows the average itself, so there the cards come first.
 return <section className={`feedback-reviews ${testimonials?"testimonial-reviews":""}`} aria-label={t("Published customer feedback","Phản hồi khách hàng đã đăng")}><Heading className={testimonials?"sr-only":undefined}>{t("From our customers","Phản hồi khách hàng")}</Heading>
  {!testimonials&&<><FeedbackRatingSummary refreshKey={ratingsVersion}/>{checked}</>}
  {failed&&<div className="form-info" role="status"><p>{t("Reviews could not be refreshed. Please try again.","Chưa thể cập nhật đánh giá. Vui lòng thử lại.")}</p><button className="text-link" type="button" onClick={refresh}><RefreshCw size={15}/>{t("Refresh reviews","Tải lại đánh giá")}</button></div>}
  {!reviews.length&&!failed&&<div className="feedback-empty"><MessageSquare size={28}/><Heading>{t("Your voice belongs here.","Chúng tôi mong nghe ý kiến của bạn.")}</Heading><p>{t("Approved customer reviews will appear here.","Đánh giá đã được duyệt sẽ xuất hiện tại đây.")}</p></div>}
  <div className="published-feedback-list">{reviews.map(review=>{
    const property=(content.feedbackProperties??content.properties).find(item=>item.id===review.property_id&&isPublicRental(item));
    return <article className="feedback-review" key={review.id}>
      <header className="feedback-review-heading">
        <div className="feedback-review-byline"><strong>{review.name||t(...UNNAMED_CUSTOMER)}</strong>{review.representative&&<span>{t(`Helped by ${review.representative}`,`Người hỗ trợ: ${review.representative}`)}</span>}<time dateTime={review.published_at}>{new Date(review.published_at).toLocaleDateString(language==="vi"?"vi-VN":"en-GB",{timeZone:"Asia/Ho_Chi_Minh"})}</time></div>
        <div className="review-stars" role="img" aria-label={t(`${review.rating} out of 5 stars`,`${review.rating} trên 5 sao`)}>{[1,2,3,4,5].map(star=><Star key={star} size={16} fill={star<=review.rating?"currentColor":"none"} aria-hidden="true"/>)}</div>
      </header>
      <p>{review.message}</p>
      {property&&<Link className="text-link" href={`/homes/${property.slug}`}>{listingCode(property)}</Link>}
      {review.staff_reply&&<div className="feedback-staff-reply"><strong><Reply size={15} aria-hidden="true"/>Gary Home</strong><p>{review.staff_reply}</p></div>}
    </article>;
  })}</div>
  {testimonials&&checked}
  {compact&&<Link className="text-link" href="/feedback">{t("Read or share feedback","Đọc hoặc gửi phản hồi")}</Link>}
 </section>;
}
