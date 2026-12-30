import type { SupabaseClient } from "@supabase/supabase-js";
import type { PublicFeedback } from "./submissions";
export const PUBLIC_FEEDBACK_FIELDS="id,name,rating,message,property_id,staff_reply,published_at,representative";
export const PUBLIC_FEEDBACK_EVENT="gary-public-feedback-changed";
export const PUBLIC_FEEDBACK_STORAGE="gary-public-feedback-version";
/** How long visitors share one copy of the published reviews. Every read uses up the monthly Supabase traffic. */
export const SHARED_FEEDBACK_SECONDS=600;
export async function readPublicFeedback(db:SupabaseClient,limit=50,signal?:AbortSignal,fields:string=PUBLIC_FEEDBACK_FIELDS):Promise<PublicFeedback[]>{
 const query=db.from("feedback_public").select(fields as typeof PUBLIC_FEEDBACK_FIELDS).order("published_at",{ascending:false}).order("id",{ascending:false}).limit(Math.max(1,Math.min(limit,50)));
 const {data,error}=await (signal?query.abortSignal(signal):query);
 // 42703: a database without the helpers' names update has no such column. Its reviews still show, without the name.
 if(error?.code==="42703"&&fields===PUBLIC_FEEDBACK_FIELDS)return readPublicFeedback(db,limit,signal,fields.replace(",representative",""));
 if(error)throw error;return data||[];
}
/** When someone last published or removed a review in this browser, if that was within the last hour. They expect to see it at once. */
export function publicFeedbackChangedAt(){try{return Number(/(?:^|;\s*)gary-feedback-changed=(\d+)/.exec(document.cookie)?.[1]??0);}catch{return 0;}}
export function notifyPublicFeedbackChanged(){
 if(typeof window==="undefined")return;const now=String(Date.now());window.dispatchEvent(new Event(PUBLIC_FEEDBACK_EVENT));
 // Studio has its own address, staff.garyhome.vn. The public pages can share its cookies, but not its localStorage.
 try{const {protocol,hostname}=window.location,secure=protocol==="https:";document.cookie=`gary-feedback-changed=${now}; Path=/; Max-Age=3600; SameSite=Lax${secure?"; Secure":""}${secure&&/(^|\.)garyhome\.vn$/.test(hostname)?"; Domain=garyhome.vn":""}`;}catch{/* Optional: the shared copy runs out by itself. */}
 try{localStorage.setItem(PUBLIC_FEEDBACK_STORAGE,now);}catch{/* Optional cross-tab notification. */}
}
