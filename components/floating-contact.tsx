"use client";
import { useCallback, useId, useRef, useState } from "react";
import { MessageCircle, X } from "lucide-react";
import { useSite } from "./site-context";
import { channelUrl } from "@/lib/rentals";
import { ContactWidgetNightArt } from "./contact-widget-night-art";
import { HomeLiveChat } from "./home-live-chat";

// Phones and tablets, including wide tablets in landscape. Keep in step with contact-widget.css.
const TOUCH_LAYOUT="(max-width: 1200px), (hover: none) and (pointer: coarse)";

type ChannelProps={whatsapp:string;zalo:string;whatsappLabel:string;zaloLabel:string;language:"en"|"vi"};

function ChannelLinks({whatsapp,zalo,whatsappLabel,zaloLabel,language}:ChannelProps){
 if(!whatsapp&&!zalo)return null;
 if(!whatsapp||!zalo)return <a className="contact-single-link" href={whatsapp||zalo} target="_blank" rel="noreferrer" aria-label={whatsapp?whatsappLabel:zaloLabel}><img src={whatsapp?"/svg/WhatsApp.svg":"/svg/Zalo.svg"} alt="" width="32" height="32"/><span>{whatsapp?"WhatsApp":"Zalo"}</span></a>;
 return <>
  <picture className="contact-widget-art"><img key={language} src={language==="vi"?"/svg/contact-widget-04-chat-with-us-vi.svg":"/svg/contact-widget-04-chat-with-us.svg"} alt="" width={586} height={115} decoding="async"/></picture>
  <ContactWidgetNightArt label={language==="vi"?"Nhắn tin:":"Chat with us:"}/>
  <a className="contact-widget-action contact-widget-whatsapp" href={whatsapp} target="_blank" rel="noreferrer" aria-label={whatsappLabel} title="WhatsApp"><span className="sr-only">WhatsApp</span></a>
  <a className="contact-widget-action contact-widget-zalo" href={zalo} target="_blank" rel="noreferrer" aria-label={zaloLabel} title="Zalo"><span className="sr-only">Zalo</span></a>
 </>;
}

export function FloatingContact(){
 const {content,t,language,user}=useSite(),settings=content.settings;
 const [open,setOpen]=useState(false),[unread,setUnread]=useState(0);
 const id=useId(),desktop=useRef<HTMLButtonElement>(null),mobile=useRef<HTMLButtonElement>(null);
 const whatsapp=settings.whatsapp_phone?channelUrl("whatsapp",settings.whatsapp_phone):"";
 const zalo=settings.zalo_phone?channelUrl("zalo",settings.zalo_phone):"";
 const whatsappLabel=t("Contact Gary Home on WhatsApp","Liên hệ Gary Home qua WhatsApp");
 const zaloLabel=t("Contact Gary Home on Zalo","Liên hệ Gary Home qua Zalo");
 const channels={whatsapp,zalo,whatsappLabel,zaloLabel,language};
 const combined=!!whatsapp&&!!zalo;
 const show=useCallback(()=>setOpen(true),[]);
 const close=useCallback(()=>{setOpen(false);const small=window.matchMedia?.(TOUCH_LAYOUT)?.matches;(small?mobile:desktop).current?.focus({preventScroll:true});},[]);
 const toggle=()=>open?close():show();
 const label=(open?t("Close live chat","Đóng trao đổi trực tiếp"):t("Open live chat","Mở trao đổi trực tiếp"))+(unread?` (${t(`${unread} unread notifications`,`${unread} thông báo chưa đọc`)})`:"");
 const badge=unread>0?<span className="home-chat-count contact-chat-badge" aria-hidden="true">{unread>99?"99+":unread}</span>:null;
 return <>
  <aside className={`contact-widget contact-widget-desktop ${!combined?"contact-widget-single":""}`} aria-label={t("Message Gary Home","Nhắn tin Gary Home")}>
   <ChannelLinks {...channels}/>
   <button ref={desktop} type="button" className={combined?"contact-widget-action contact-widget-live":"contact-widget-live-fallback"} aria-label={label} title={t("Live chat","Trao đổi trực tiếp")} aria-expanded={open} aria-controls={id} onClick={toggle}>
    {combined?<span className="sr-only">{t("Live chat","Trao đổi trực tiếp")}</span>:<><MessageCircle size={25}/><span>{t("Live chat","Trao đổi trực tiếp")}</span></>}{badge}
   </button>
  </aside>
  <aside className="mobile-contact-dock" aria-label={t("Message Gary Home","Nhắn tin Gary Home")}><button ref={mobile} type="button" className="mobile-contact-toggle" aria-expanded={open} aria-controls={id} aria-label={label} onClick={toggle}>{open?<X size={25} aria-hidden="true"/>:<MessageCircle size={26} aria-hidden="true"/>}{badge}</button></aside>
  <HomeLiveChat key={user?.id||"guest"} open={open} panelId={id} onOpen={show} onClose={close} onUnread={setUnread} whatsapp={whatsapp} zalo={zalo}/>
 </>;
}
