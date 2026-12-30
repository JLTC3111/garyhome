"use client";
import { useCallback,useEffect,useId,useRef,useState,type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SwipeToast } from "./swipe-toast";
import { Bell,CheckCheck,ChevronDown,LoaderCircle,RefreshCw,X } from "lucide-react";
import { useSite } from "./site-context";
import { StaffAvatarImage } from "./staff-avatar-image";
import { request } from "@/lib/requests";
import { notificationActions,type StudioNotification,type StudioCategory } from "@/lib/studio-notifications";

export type StudioNotificationControls={unread:number;render:(afterSelect?:()=>void)=>ReactNode;dismiss:()=>void};

type NotificationTarget=Pick<StudioNotification,"id"|"category"|"action"|"details"|"created_at">;
const intakeActions=new Set(["enquiry.received","enquiry.chat_started","enquiry.reply_received","help.received"]);
const intakeToastDuration=30000;

export function StudioNotifications({navigate,embedded,openEnquiry,children}:{
 /** The conversation on screen; its new messages need no pop-up. */ openEnquiry?:string;
 navigate:(category:StudioCategory,recordId?:string)=>void;embedded:boolean;children:(controls:StudioNotificationControls)=>ReactNode;
}){
 const {client,user,editorTask,t,language}=useSite();
 const userId=user?.id;
 const viewing=useRef(openEnquiry);
 useEffect(()=>{viewing.current=openEnquiry;},[openEnquiry]);
 const [intakeAlerts,setIntakeAlerts]=useState<NotificationTarget[]>([]);
 const delivered=useRef(new Set<string>()), pending=useRef(new Set<string>());
 const [disclosure,setDisclosure]=useState({embedded,open:false});
 const [items,setItems]=useState<StudioNotification[]>([]),[unread,setUnread]=useState(0),[loading,setLoading]=useState(true),[marking,setMarking]=useState(false),[failed,setFailed]=useState(false),[more,setMore]=useState(false);
 if(disclosure.embedded!==embedded)setDisclosure({embedded,open:false});
 const open=disclosure.embedded===embedded&&disclosure.open;
 const dismiss=useCallback(()=>setDisclosure(current=>current.open?{...current,open:false}:current),[]);
 const root=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null),active=useRef(true),sequence=useRef(0),id=useId();
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 const read=useCallback((older?:StudioNotification)=>{
  const generation=++sequence.current;
  if(!client)return Promise.resolve();
  return request(signal=>client.rpc("get_studio_notifications",{before_time:older?.created_at||null,before_id:older?.id||null,page_size:30}).abortSignal(signal)).then(({data,error})=>{
   if(error||!Array.isArray(data?.items))throw new Error();if(!active.current||generation!==sequence.current)return;
   setItems(previous=>older?[...new Map([...previous,...data.items].map((row:StudioNotification)=>[row.id,row])).values()]:data.items);setUnread(Number(data.unread_count)||0);setMore(data.items.length===30);setFailed(false);
  }).catch(()=>{if(active.current&&generation===sequence.current)setFailed(true);}).finally(()=>{if(active.current&&generation===sequence.current)setLoading(false);});
 },[client]);
 const load=useCallback((older?:StudioNotification)=>{setLoading(true);return read(older);},[read]);
 useEffect(()=>{
  if(!client||!userId)return;
  void read();
  const refresh=()=>void load();
  const refreshTeam=()=>window.dispatchEvent(new Event("gary-staff-directory-changed"));
  const focus=()=>{if(!document.hidden)refresh();};
  const restore=(event:PageTransitionEvent)=>{if(event.persisted){refresh();refreshTeam();}};
  // The Realtime transport reconnects on restore. Read activity missed while cached.
  window.addEventListener("pageshow",restore);
  document.addEventListener("visibilitychange",focus);
  window.addEventListener("gary-team-access-changed",refresh);
  let subscribed=false;
  const channel=typeof client.channel==="function"?client.channel("gary-studio-notifications-"+userId)
    .on("postgres_changes",{event:"INSERT",schema:"public",table:"studio_notifications"},({new:row})=>{
      if(!active.current)return;
      if(intakeActions.has(row.action)&&typeof row.id==="string"
       &&typeof row.details?.record_id==="string"&&!delivered.current.has(row.id)){
       delivered.current.add(row.id);
       if(delivered.current.size>100)delivered.current.delete(delivered.current.values().next().value!);
       const conversation=row.details.record_id,reply=row.action==="enquiry.reply_received";
       // Several quick messages from one customer share a single pop-up.
       if(!reply||conversation!==viewing.current||document.hidden)setIntakeAlerts(previous=>[...previous.filter(alert=>!reply||alert.action!==row.action||alert.details.record_id!==conversation).slice(-2),{id:row.id,category:row.category,action:row.action,details:row.details,created_at:row.created_at}]);
      }
      refresh();
      // Accepting an invitation inserts the authorized membership in the same transaction.
      if(row.category==="team"&&(row.action==="team.created"||typeof row.action==="string"&&row.action.startsWith("team.invitation_")))refreshTeam();
    }).subscribe(status=>{
      if(status!=="SUBSCRIBED")return;
      if(subscribed){refresh();refreshTeam();}
      subscribed=true;
    }):null;
  return()=>{
   window.removeEventListener("pageshow",restore);
   document.removeEventListener("visibilitychange",focus);
   window.removeEventListener("gary-team-access-changed",refresh);
   if(channel)void client.removeChannel(channel);
  };
 },[client,userId,read,load]);
 useEffect(()=>{if(!open)return;panel.current?.querySelector<HTMLElement>('button')?.focus();
  const key=(event:KeyboardEvent)=>{if(event.key==="Escape"){event.stopPropagation();dismiss();trigger.current?.focus();}};
  const outside=(event:PointerEvent)=>{if(!root.current?.contains(event.target as Node))dismiss();};
  if(!embedded)window.addEventListener("keydown",key);
  document.addEventListener("pointerdown",outside);
  return()=>{if(!embedded)window.removeEventListener("keydown",key);document.removeEventListener("pointerdown",outside);};
 },[dismiss,embedded,open]);
 async function markRead(){
  if(marking)return;setMarking(true);
  try{const {data,error}=await editorTask((db,signal)=>db.rpc("mark_studio_notifications_read").abortSignal(signal));if(error)throw error;if(!active.current)return;
   // Invalidate reads started before the write, then reconcile with the server.
   // A late read must not restore a stale unread badge after marking it read.
   sequence.current++;
   const cutoff=typeof data==="string"?Date.parse(data):Infinity;
   setIntakeAlerts(previous=>previous.filter(alert=>Date.parse(alert.created_at)>cutoff));
   setUnread(0);setItems(rows=>rows.map(row=>({...row,unread:false})));setFailed(false);void read();}
  catch{if(active.current)setFailed(true);}
  finally{if(active.current)setMarking(false);}
 }
 async function markOne(notificationId:string){
  if(pending.current.has(notificationId))return;
  pending.current.add(notificationId);
  try{
   const {data,error}=await editorTask((db,signal)=>db.rpc("mark_studio_notification_read",{target_notification:notificationId}).abortSignal(signal));
   if(error||data!==true)throw error||new Error("Notification unavailable");
   if(!active.current)return;
   sequence.current++;
   setItems(rows=>rows.map(row=>row.id===notificationId?{...row,unread:false}:row));
   void read();
  }catch{if(active.current)setFailed(true);}
  finally{pending.current.delete(notificationId);}
 }
 function dismissAlert(notificationId:string){
  setIntakeAlerts(previous=>previous.filter(alert=>alert.id!==notificationId));
 }
 function select(item:NotificationTarget,mark:boolean,afterSelect?:()=>void){
  if(mark)void markOne(item.id);
  dismissAlert(item.id);
  dismiss();
  if(afterSelect)afterSelect();else if(trigger.current?.getClientRects?.().length)trigger.current.focus();
  navigate(item.category,["enquiry","help"].includes(item.category)&&typeof item.details.record_id==="string"?item.details.record_id:undefined);
 }
 const render=(afterSelect?:()=>void)=><div className={embedded?"studio-notifications studio-notifications--embedded":"studio-notifications"} ref={root} onKeyDown={event=>{
  if(!embedded||!open||event.key!=="Escape")return;
  event.preventDefault();event.stopPropagation();dismiss();trigger.current?.focus();
 }}>
 <button className="icon-button studio-notification-trigger" type="button" ref={trigger}
  aria-label={t("Notifications and activity log","Thông báo và nhật ký hoạt động")+(unread?` · ${unread}`:"")}
  aria-haspopup={embedded?undefined:"dialog"} aria-expanded={open} aria-controls={id} onClick={()=>{
   if(open){dismiss();return;}
   setDisclosure({embedded,open:true});void load();
  }}>
  <Bell size={19} aria-hidden="true"/>
  {embedded&&<span className="notification-trigger-label">{t("Notifications","Thông báo")}</span>}
  {unread>0&&<span className="notification-count">{unread>99?"99+":unread}</span>}
 </button>
 <div hidden={!open} inert={!open} className="studio-notification-panel" ref={panel} role={open?(embedded?"region":"dialog"):undefined} aria-modal={open&&!embedded?false:undefined} aria-labelledby={id+"-title"} id={id}><header><div><h2 id={id+"-title"}>{t("Activity & notifications","Hoạt động & thông báo")}</h2><small>{t("Team access, enquiries and feedback","Quyền nhân viên, yêu cầu và phản hồi")}</small></div><button className="icon-button" type="button" aria-label={t("Close notifications","Đóng thông báo")} onClick={()=>{dismiss();trigger.current?.focus();}}><X size={18}/></button></header>
 <div className="notification-toolbar"><button className="text-link" type="button" disabled={loading||marking} onClick={()=>void load()}><RefreshCw size={14}/>{t("Refresh","Tải lại")}</button><button className="text-link" type="button" disabled={!unread||loading||marking} onClick={()=>void markRead()}><CheckCheck size={15}/>{t("Mark all read","Đánh dấu đã đọc")}</button></div>
 {failed&&<p className="form-error" role="alert">{t("Couldn’t refresh activity. Reconnect and try again.","Chưa thể tải hoạt động. Kết nối lại rồi thử lại.")}</p>}
 {!items.length&&!loading&&!failed&&<p className="notification-empty">{t("New activity will appear here. Earlier actions are not recreated.","Hoạt động mới sẽ xuất hiện tại đây. Không tạo lại nhật ký cho các thao tác trước đây.")}</p>}
 <ul>{items.map(item=>{const roleName=(value:string)=>t(value==="owner"?"Owner":value==="admin"?"Administrator":value==="manager"?"Manager":value==="editor"?"Staff":value,value==="owner"?"Chủ sở hữu":value==="admin"?"Quản trị viên":value==="manager"?"Quản lý":value==="editor"?"Nhân viên":value);return <li key={item.id}><button type="button" data-unread={item.unread} onClick={()=>select(item,item.unread,afterSelect)}><span className="notification-avatar"><StaffAvatarImage path={item.actor_avatar_path} bucket={item.actor_avatar_bucket} fallback={<Bell size={15}/>}/></span><span><strong>{t(...(notificationActions[item.action]||["Studio activity","Hoạt động Studio"]))}</strong>{(item.target_name||item.actor_name)&&<span>{item.actor_name||(item.actor_user_id?t("Team member","Thành viên"):t("System","Hệ thống"))}{item.target_name?" · "+item.target_name:""}</span>}{typeof item.details.from==="string"&&typeof item.details.to==="string"&&<small>{roleName(item.details.from)} → {roleName(item.details.to)}</small>}<time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(language==="vi"?"vi-VN":"en-GB",{timeZone:"Asia/Ho_Chi_Minh"})}</time></span>{item.unread&&<i className="notification-unread-dot" aria-label={t("Unread","Chưa đọc")}/>}</button></li>;})}</ul>
 {loading&&<p className="notification-loading" role="status"><LoaderCircle size={16} className="spin"/>{t("Loading…","Đang tải…")}</p>}{more&&items.length>0&&<button className="text-link notification-load-more" type="button" disabled={loading} onClick={()=>void load(items[items.length-1])}>{t("Load older activity","Tải hoạt động trước")}<ChevronDown size={14}/></button>}
 </div>
 </div>;
 const toastHost=intakeAlerts.length?document.querySelector("[data-action-toast-host]"):null;
 return <>{children({unread,render,dismiss})}
 {toastHost&&createPortal(intakeAlerts.map(alert=><SwipeToast key={alert.id} tone="info" language={language}
  duration={intakeToastDuration} dismiss={()=>dismissAlert(alert.id)}
  action={{label:t("Open","Mở"),run:()=>select(alert,true)}}>
  {t(...notificationActions[alert.action])}
 </SwipeToast>),toastHost)}
 </>;
}
