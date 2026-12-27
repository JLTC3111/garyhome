"use client";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { MessageCircle, X } from "lucide-react";
import { useSite } from "./site-context";
import { channelUrl } from "@/lib/rentals";
import { withinChatHours } from "@/lib/home-chat";
import { ContactWidgetNightArt } from "./contact-widget-night-art";
import { HomeLiveChat } from "./home-live-chat";

// Phones and tablets, including wide tablets in landscape. Keep in step with contact-widget.css.
const TOUCH_LAYOUT="(max-width: 1200px), (hover: none) and (pointer: coarse)";

type ChannelProps={whatsapp:string;zalo:string;whatsappLabel:string;zaloLabel:string};

// Bell swing from React Bits Bell Toggle: wide at first, then settling. See THIRD_PARTY_NOTICES.md.
const SWING=[0,17,-13.6,10.2,-6.8,3.4,0].map(angle=>({transform:`rotate(${angle}deg)`}));

function ChannelLinks({whatsapp,zalo,whatsappLabel,zaloLabel}:ChannelProps){
 if(!whatsapp&&!zalo)return null;
 if(!whatsapp||!zalo)return <a className="contact-single-link" href={whatsapp||zalo} target="_blank" rel="noreferrer" aria-label={whatsapp?whatsappLabel:zaloLabel}><img src={whatsapp?"/svg/WhatsApp.svg":"/svg/Zalo.svg"} alt="" width="32" height="32"/><span>{whatsapp?"WhatsApp":"Zalo"}</span></a>;
 return <>
  {/* Files in /svg are cached for a week: raise v when the artwork changes. */}
  <picture className="contact-widget-art"><img src="/svg/contact-widget-04-chat-with-us.svg?v=2" alt="" width={586} height={115} decoding="async"/></picture>
  <ContactWidgetNightArt/>
  <a className="contact-widget-action contact-widget-whatsapp" href={whatsapp} target="_blank" rel="noreferrer" aria-label={whatsappLabel} title="WhatsApp"><span className="sr-only">WhatsApp</span></a>
  <a className="contact-widget-action contact-widget-zalo" href={zalo} target="_blank" rel="noreferrer" aria-label={zaloLabel} title="Zalo"><span className="sr-only">Zalo</span></a>
 </>;
}

export function FloatingContact(){
 const {content,t,user}=useSite(),settings=content.settings;
 const [open,setOpen]=useState(false),[unread,setUnread]=useState(0),[replyWaiting,setReplyWaiting]=useState(false);
 // Unknown until the browser has the time, so the server and browser draw the same page.
 const [hours,setHours]=useState<boolean|null>(null);
 const desktopGlyph=useRef<HTMLSpanElement>(null),mobileGlyph=useRef<HTMLSpanElement>(null),lastUnread=useRef(0);
 const id=useId(),desktop=useRef<HTMLButtonElement>(null),mobile=useRef<HTMLButtonElement>(null);
 const whatsapp=settings.whatsapp_phone?channelUrl("whatsapp",settings.whatsapp_phone):"";
 const zalo=settings.zalo_phone?channelUrl("zalo",settings.zalo_phone):"";
 const whatsappLabel=t("Contact Gary Home on WhatsApp","Liên hệ Gary Home qua WhatsApp");
 const zaloLabel=t("Contact Gary Home on Zalo","Liên hệ Gary Home qua Zalo");
 const channels={whatsapp,zalo,whatsappLabel,zaloLabel};
 const combined=!!whatsapp&&!!zalo;
 const show=useCallback(()=>setOpen(true),[]);
 const trigger=useCallback(()=>(window.matchMedia?.(TOUCH_LAYOUT)?.matches?mobile:desktop).current,[]);
 const close=useCallback(()=>{setOpen(false);trigger()?.focus({preventScroll:true});},[trigger]);
 useEffect(()=>{
  const check=()=>setHours(withinChatHours());
  check();const timer=setInterval(check,60000);
  return ()=>clearInterval(timer);
 },[]);
 useEffect(()=>{
  const more=unread>lastUnread.current;lastUnread.current=unread;
  if(!more||!replyWaiting||open||window.matchMedia?.("(prefers-reduced-motion: reduce)").matches)return;
  for(const glyph of [desktopGlyph,mobileGlyph])glyph.current?.animate?.(SWING,{duration:820,easing:"ease-in-out"});
 },[unread,replyWaiting,open]);
 const toggle=()=>open?close():show();
 const unreadLabel=unread?` (${t(`${unread} unread notifications`,`${unread} thông báo chưa đọc`)})`:"";
 const label=(open?t("Close live chat","Đóng trao đổi trực tiếp"):t("Open live chat","Mở trao đổi trực tiếp"))+unreadLabel;
 const text=open?t("Close chat","Đóng trao đổi"):t("Chat with us","Nhắn tin");
 // The open window shows the hours itself.
 const hoursText=open||hours===null?"":hours?t("Open now","Đang trong giờ làm việc"):t("Replies from 09:00 Hanoi","Trả lời từ 09:00 (Hà Nội)");
 const waiting=replyWaiting&&!open||undefined;
 const badge=unread>0?<span className="home-chat-count contact-chat-badge" aria-hidden="true">{unread>99?"99+":unread}</span>:null;
 return <>
  <aside className={`contact-widget contact-widget-desktop ${!combined?"contact-widget-single":""}`} aria-label={t("Message Gary Home","Nhắn tin Gary Home")}>
   <ChannelLinks {...channels}/>
   <button ref={desktop} type="button" className={combined?"contact-widget-action contact-widget-live":"contact-widget-live-fallback"} data-waiting={waiting} aria-label={text+(hoursText?`, ${hoursText}`:"")+unreadLabel} aria-expanded={open} aria-controls={id} onClick={toggle}>
    <span ref={desktopGlyph} className="contact-chat-glyph" aria-hidden="true">{open?<X size={25}/>:<MessageCircle size={25}/>}</span>
    <span className="contact-chat-text"><strong key={text}>{text}</strong>{!open&&<small>{hoursText||"\u00a0"}</small>}</span>{badge}
   </button>
  </aside>
  <aside className="mobile-contact-dock" aria-label={t("Message Gary Home","Nhắn tin Gary Home")}><button ref={mobile} type="button" className="mobile-contact-toggle" data-waiting={waiting} aria-expanded={open} aria-controls={id} aria-label={label} onClick={toggle}><span ref={mobileGlyph} className="contact-chat-glyph" aria-hidden="true">{open?<X size={25}/>:<MessageCircle size={26}/>}</span>{badge}</button></aside>
  <HomeLiveChat key={user?.id||"guest"} open={open} panelId={id} onOpen={show} onClose={close} onUnread={(count,reply)=>{setUnread(count);setReplyWaiting(reply);}} trigger={trigger} whatsapp={whatsapp} zalo={zalo}/>
 </>;
}
