"use client";
import { ContentImage } from "./content-image";
import {useEffect,useRef,useState} from "react";
import {ArrowDown,ArrowUp,GripVertical,Save,Settings2,X} from "lucide-react";
import {useSite} from "./site-context";
import {canReorderProperties} from "@/lib/staff";
import {applyPropertyOrder,fullOrder} from "@/lib/property-order";
import {readListingIndex} from "@/lib/public-content";
import {isConflictResponse} from "@/lib/conflict-response";
import {listingCode,propertyTitle} from "@/lib/rentals";
import type {Property,PropertyOrderScope} from "@/lib/types";

export function PropertyOrderControls(props:{scope:PropertyOrderScope;properties:Property[]}){
 const {user,staffRole}=useSite();
 return user&&canReorderProperties(staffRole)?<OrderEditor key={user.id+props.scope} {...props}/>:null;
}
function OrderEditor({scope,properties}:{scope:PropertyOrderScope;properties:Property[]}){
 const {content,setPropertyOrder,t,language,editorTask}=useSite();
 const current=content.propertyOrders?.[scope]||[],remembered="gary-card-order-"+scope;
 const [draft,setDraft]=useState<{ids:string[];expected:string[]}|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState<""|"open"|"conflict"|"save">(""),[saved,setSaved]=useState(false);
 const [dragging,setDragging]=useState<string|null>(null),[moved,setMoved]=useState(""),opened=useRef(false);
 const items=applyPropertyOrder(properties,draft?draft.ids:current);
 // This page can come from a copy the site made minutes or hours ago. Only the database knows which order is saved now.
 async function readSaved():Promise<string[]>{
  const {data,error}=await editorTask((db,signal)=>db.from("property_display_orders").select("property_ids").eq("scope",scope).abortSignal(signal).maybeSingle());
  if(error)throw error;
  return data?.property_ids||[];
 }
 function show(ids:string[]){setPropertyOrder(scope,ids);try{localStorage.setItem(remembered,ids.join());}catch{/* Optional storage. */}}
 useEffect(()=>{
  // After a refresh, the site's copy can still have the order from before the last save in this browser.
  let last:string|null=null;try{last=localStorage.getItem(remembered);}catch{/* Optional storage. */}
  if(last!==null&&last!==current.join())readSaved().then(ids=>{if(!opened.current)show(ids);}).catch(()=>{});
  // Check once for each page. Arranging reads the saved order again.
  // eslint-disable-next-line react-hooks/exhaustive-deps
 },[]);
 async function open(){
  if(busy)return;opened.current=true;setBusy(true);setError("");setSaved(false);
  try{const ids=await readSaved();show(ids);setDraft({ids,expected:ids});}catch{setError("open");}finally{setBusy(false);}
 }
 function move(id:string,to:number){
  const from=items.findIndex(p=>p.id===id),target=items[to];if(busy||!draft||from<0||!target||from===to)return;
  // The list can hold homes this page does not show, so go by the neighbour and not by the row number.
  const ids=fullOrder(properties,draft.ids).filter(other=>other!==id);ids.splice(ids.indexOf(target.id)+(to>from?1:0),0,id);
  setDraft({...draft,ids});setMoved(`${listingCode(items[from])} · ${to+1}`);
 }
 async function save(reset=false){
  if(!draft)return;setBusy(true);setError("");
  // The database keeps at most 500 places. Homes after those follow newest first.
  let ids=reset?[]:fullOrder(properties,draft.ids).slice(0,500);
  const send=()=>editorTask((db,signal)=>db.rpc("save_property_order",{order_scope:scope,ordered_property_ids:ids,expected_property_ids:draft.expected}).abortSignal(signal));
  try{
   let {error}=await send();
   if(error?.code==="23514"){
    // Someone hid or deleted a home after this page was made. Save the order without it.
    const listed=new Set((await editorTask(db=>readListingIndex(db))).map(p=>p.id));
    ids=ids.filter(id=>listed.has(id));({error}=await send());
   }
   if(error){
    if(!isConflictResponse(error))throw error;
    const latest=await readSaved();
    // If they match, an earlier try was saved and only its answer got lost.
    if(latest.join()!==ids.join()){show(latest);setDraft({...draft,expected:latest});setError("conflict");return;}
   }
   show(ids);setDraft(null);setSaved(true);
  }catch{setError("save");}finally{setBusy(false);}
 }
 return <section className="property-order-tools" aria-label={t("Card order","Thứ tự tin đăng")}>
  <div className="property-order-toolbar"><span>{current.length?t("Custom card order","Thứ tự đã sắp xếp"):t("Newest posts first","Tin mới nhất trước")}</span><button className="text-link" type="button" onClick={()=>draft?setDraft(null):void open()} disabled={busy&&!!draft} aria-busy={busy&&!draft}>{draft?<X size={16}/>:<Settings2 size={16}/>} {draft?t("Close ordering","Đóng sắp xếp"):busy?t("Loading…","Đang tải…"):t("Arrange cards","Sắp xếp tin")}</button></div>
  {saved&&!draft&&<p role="status">{t("Card order saved. Visitors may see the old order for another 10 minutes or so.","Đã lưu thứ tự tin đăng. Khách có thể vẫn thấy thứ tự cũ trong khoảng 10 phút nữa.")}</p>}
  {error==="open"&&<div className="property-order-editor"><p className="form-error" role="alert">{t("Couldn’t load the saved order. Check your connection and try again.","Chưa tải được thứ tự đã lưu. Kiểm tra kết nối rồi thử lại.")}</p></div>}
  {draft&&<div className="property-order-editor"><p>{scope==="home"?t("Drag cards or use the arrows. The first six appear on the home page.","Kéo thẻ hoặc dùng mũi tên. Sáu tin đầu tiên xuất hiện trên trang chủ."):t("Drag cards or use the arrows to set the default listing order.","Kéo thẻ hoặc dùng mũi tên để đặt thứ tự mặc định trên trang danh sách.")}</p>
   <ol>{items.map((p,i)=><li key={p.id} draggable={!busy} className={dragging===p.id?"is-dragging":""} onDragStart={event=>{event.dataTransfer.setData("text/plain",p.id);event.dataTransfer.effectAllowed="move";setDragging(p.id);}} onDragEnd={()=>setDragging(null)} onDragOver={event=>{if(dragging)event.preventDefault();}} onDrop={event=>{event.preventDefault();if(dragging)move(dragging,i);setDragging(null);}}><GripVertical size={18} aria-hidden="true"/>{p.images[0]&&<ContentImage src={p.images[0]} alt="" width={64} height={48} loading="lazy"/>}<span><strong>{listingCode(p)}</strong><small>{propertyTitle(p,language,content.neighbourhoods.find(n=>n.slug===p.district_slug)?.name,false)}</small></span><div><button className="icon-button" type="button" disabled={busy||i===0} onClick={()=>move(p.id,i-1)} aria-label={t(`Move ${listingCode(p)} up`,`Đưa ${listingCode(p)} lên`)}><ArrowUp size={17}/></button><button className="icon-button" type="button" disabled={busy||i===items.length-1} onClick={()=>move(p.id,i+1)} aria-label={t(`Move ${listingCode(p)} down`,`Đưa ${listingCode(p)} xuống`)}><ArrowDown size={17}/></button></div></li>)}</ol>
   <span className="sr-only" aria-live="polite">{moved}</span>{error&&<p className="form-error" role="alert">{error==="conflict"?t("The saved order changed while you were arranging. Save again to use yours, or load the saved order.","Thứ tự đã lưu vừa thay đổi trong lúc bạn sắp xếp. Lưu lần nữa để dùng thứ tự của bạn, hoặc tải thứ tự đã lưu."):t("Couldn’t confirm the save. Check your connection and try again.","Chưa thể xác nhận việc lưu. Kiểm tra kết nối rồi thử lại.")}</p>}
   <div className="property-order-actions"><button className="button button-small" type="button" disabled={busy} onClick={()=>void save()}><Save size={16}/>{busy?t("Saving…","Đang lưu…"):t("Save order","Lưu thứ tự")}</button><button className="button button-outline button-small" type="button" disabled={busy} onClick={()=>void save(true)}>{t("Reset to newest first","Đặt lại: tin mới nhất trước")}</button>{error==="conflict"&&<button className="button button-outline button-small" type="button" disabled={busy} onClick={()=>{setDraft({ids:draft.expected,expected:draft.expected});setError("");}}>{t("Load the saved order","Tải thứ tự đã lưu")}</button>}</div>
  </div>}
 </section>;
}
