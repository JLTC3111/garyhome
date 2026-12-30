"use client";
import { useCallback,useEffect,useId,useRef,useState } from "react";
import { useSite } from "./site-context";
import { readPublicFeedback,publicFeedbackChangedAt,PUBLIC_FEEDBACK_EVENT,PUBLIC_FEEDBACK_STORAGE,SHARED_FEEDBACK_SECONDS } from "@/lib/published-feedback";
import { request } from "@/lib/requests";
import type { PublicFeedback } from "@/lib/submissions";
const SHARED_COPY_MS=SHARED_FEEDBACK_SECONDS*1000;
/** The page brings the copy all visitors share. The browser reads Supabase only after a change, or once that copy is old. */
export function usePublicFeedback(initial:PublicFeedback[]=[],unavailable=false,limit=50){
 const {publicClient}=useSite(),id=useId();const [reviews,setReviews]=useState(initial),[failed,setFailed]=useState(unavailable);const refreshRef=useRef<()=>void>(()=>{});
 const [ratingsVersion,setRatingsVersion]=useState(0);
 const refresh=useCallback(()=>refreshRef.current(),[]);
 useEffect(()=>{
  if(!publicClient)return;const db=publicClient,abort=new AbortController();let active=true,flight=false,queued=false;
  let channel:ReturnType<typeof db.channel>|null=null,timer:ReturnType<typeof setInterval>|undefined,debounce:ReturnType<typeof setTimeout>|undefined;
  let readAt=unavailable||publicFeedbackChangedAt()?0:Date.now();
  const visible=()=>document.visibilityState!=="hidden"&&navigator.onLine!==false;
  async function read(){if(!active||!visible())return;if(flight){queued=true;return;}flight=true;
   readAt=Date.now();setRatingsVersion(version=>version+1);
   try{const data=await request(signal=>readPublicFeedback(db,limit,AbortSignal.any([signal,abort.signal])),15000);if(active){setReviews(data);setFailed(false);}}
   catch{readAt=0;if(active)setFailed(true);}finally{flight=false;if(active&&queued){queued=false;schedule();}}
  }
  function schedule(){if(!active||!visible())return;clearTimeout(debounce);debounce=setTimeout(()=>void read(),120);}
  function stop(){clearInterval(timer);timer=undefined;clearTimeout(debounce);if(channel){const old=channel;channel=null;void Promise.resolve(db.removeChannel(old)).catch(()=>{});}}
  function recover(){if(!visible()){stop();return;}if(Date.now()-readAt>=SHARED_COPY_MS||publicFeedbackChangedAt()>readAt)schedule();if(!timer)timer=setInterval(schedule,SHARED_COPY_MS);
   if(!channel&&typeof db.channel==="function")channel=db.channel("gary-public-feedback-"+id).on("postgres_changes",{event:"*",schema:"public",table:"feedback_public"},schedule).subscribe();
  }
  const storage=(event:StorageEvent)=>{if(event.key===PUBLIC_FEEDBACK_STORAGE)schedule();};
  refreshRef.current=schedule;recover();window.addEventListener(PUBLIC_FEEDBACK_EVENT,schedule);window.addEventListener("focus",recover);window.addEventListener("online",recover);window.addEventListener("offline",recover);window.addEventListener("storage",storage);document.addEventListener("visibilitychange",recover);
  return()=>{active=false;abort.abort();stop();refreshRef.current=()=>{};window.removeEventListener(PUBLIC_FEEDBACK_EVENT,schedule);window.removeEventListener("focus",recover);window.removeEventListener("online",recover);window.removeEventListener("offline",recover);window.removeEventListener("storage",storage);document.removeEventListener("visibilitychange",recover);};
 },[publicClient,id,limit,unavailable]);
 return {reviews,failed,refresh,ratingsVersion};
}
