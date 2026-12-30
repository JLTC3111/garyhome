import { PUBLISHED_FEEDBACK_TAG } from "./page-cache";
import { cachedPublicRead, publicSupabase } from "./server";
import { SHARED_FEEDBACK_SECONDS, readPublicFeedback } from "./published-feedback";
import type { PublicFeedback } from "./submissions";
export async function loadPublicFeedback(limit=50):Promise<{reviews:PublicFeedback[];unavailable:boolean}>{
 const db=publicSupabase();if(!db)return {reviews:[],unavailable:false};
 let fresh:Promise<{readAt:number;reviews:PublicFeedback[]}>|undefined;
 const read=()=>fresh??=readPublicFeedback(db,limit).then(reviews=>({readAt:Date.now(),reviews}));
 try{
  const copy=await cachedPublicRead(["feedback-copy",String(limit)],read,SHARED_FEEDBACK_SECONDS,PUBLISHED_FEEDBACK_TAG);
  // After a quiet spell the cache still answers with its old copy, which can be hours old. It then
  // starts a read for the next visitor, and this visitor waits for that same read.
  const {reviews}=Date.now()-copy.readAt>SHARED_FEEDBACK_SECONDS*1000?await read():copy;
  return {reviews,unavailable:false};
 }catch{return {reviews:[],unavailable:true};}
}
