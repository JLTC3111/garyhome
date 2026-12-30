export function hanoiToday(){return new Date(Date.now()+7*60*60*1000).toISOString().slice(0,10);}
export function validHelpDate(value:string){return value>="2000-01-01"&&value<=hanoiToday()&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value;}
export type PublicFeedback={id:string;name:string;rating:number;message:string;property_id:string|null;staff_reply:string;published_at:string};
export type FeedbackKind="review"|"bug"|"idea";
// Bug reports and ideas have no rating and no name, and their email can be empty.
export type FeedbackSubmission={id:string;kind:FeedbackKind;name:string;email:string;rating:number|null;message:string;property_id:string|null;publish_consent:boolean;page:string;device:string;source:"home"|"connect";representative:string;status:"pending"|"approved"|"declined"|"handled";created_at:string};
export const FEEDBACK_KINDS:Record<FeedbackKind,readonly[string,string]>={review:["Review","Đánh giá"],bug:["Bug report","Báo lỗi"],idea:["Idea","Ý tưởng"]};
export type AssistanceReport={id:string;property_id:string|null;property_code?:string;property_address?:string;name:string;email:string;phone:string;helper_name:string;channel:string;helped_where:string;helped_on:string;helped_time:string|null;notes:string;status:"submitted"|"verified"|"needs_details"|"declined";created_at:string};
export type AssistanceReview={report_id:string;credited_staff_id:string|null;confirmed_helper:string;internal_notes:string;reviewed_by:string|null;reviewed_at:string};
export const CHANNELS:Record<string,readonly[string,string]>={in_person:["In person","Trực tiếp"],phone:["Phone","Điện thoại"],zalo:["Zalo","Zalo"],whatsapp:["WhatsApp","WhatsApp"],email:["Email","Email"],website:["Website","Website"],referral:["Referral","Giới thiệu"],other:["Other","Khác"]};
export const SUBMISSION_STATUS:Record<string,readonly[string,string]>={pending:["Awaiting moderation","Chờ duyệt"],approved:["Published","Đã đăng"],declined:["Not approved","Không được duyệt"],received:["Received","Đã nhận"],handled:["Handled","Đã xử lý"],submitted:["Awaiting verification","Chờ xác minh"],verified:["Verified","Đã xác minh"],needs_details:["More details needed","Cần thêm thông tin"]};
/** Rows as the database returns them. One without the newer updates holds only Gary Home's own reviews. */
export function feedbackRows(rows:unknown){return (rows as FeedbackSubmission[]).map(row=>({...row,kind:row.kind??"review",source:row.source??"home",representative:row.representative??""}));}
/** Shown when a comment from Connect has no name. */
export const UNNAMED_CUSTOMER=["Gary customer","Khách hàng của Gary"] as const;
/** Nobody moderates a bug report or an idea, so one that is waiting has simply been received. */
export function feedbackStatus({kind,status}:FeedbackSubmission){return kind!=="review"&&status==="pending"?"received":status;}
