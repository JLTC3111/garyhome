"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useSite } from "./site-context";
import { ConversationMessages, ConversationReply } from "./guest-conversation-controls";
import { customerError } from "@/lib/customer-data";
import { firstPageCount, readAllRows } from "@/lib/pagination";
import type { EnquiryMessage } from "@/lib/guest-enquiries";
import { enquiryChatTopic } from "@/lib/home-chat";
import { listenHomeChat } from "@/lib/home-chat-realtime";

export function StaffGuestConversation({ enquiryId, guest = true, disabled, onBusyChange }: {
  enquiryId: string; guest?: boolean; disabled: boolean; onBusyChange: (busy: boolean) => void;
}) {
  const { t, editorTask, language, client } = useSite();
  const [messages, setMessages] = useState<EnquiryMessage[]>([]);
  const [loading, setLoading] = useState(true), [failed, setFailed] = useState(false), [connected, setConnected] = useState(false);
  const active=useRef(false),running=useRef(false),again=useRef(false);
  const load = useCallback(async (foreground = false): Promise<void> => {
    if(running.current){again.current=true;return;}running.current=true;
    if(foreground)setLoading(true);
    try {
      const rows = await editorTask((db, signal) => readAllRows<EnquiryMessage>((from, to) => db.from("enquiry_messages")
        .select("id,sender,message,created_at", firstPageCount(from)).eq("enquiry_id", enquiryId).order("created_at").order("id").range(from, to).abortSignal(signal)));
      if(active.current){setMessages(rows);setFailed(false);}
    } catch { if(active.current)setFailed(true); }
    finally { running.current=false;if(active.current){setLoading(false);if(again.current){again.current=false;void load();}} }
  }, [editorTask, enquiryId]);
  useEffect(() => { active.current=true;void load(true);return()=>{active.current=false;}; }, [load]);
  useEffect(()=>listenHomeChat(client,enquiryChatTopic(enquiryId),{event:event=>{if(event==="changed")void load();},connection:online=>{setConnected(online);if(online)void load();}}),[client,enquiryId,load]);
  useEffect(()=>{const visible=()=>{if(!document.hidden)void load();};document.addEventListener("visibilitychange",visible);window.addEventListener("focus",visible);const timer=setInterval(visible,connected?45000:15000);return()=>{document.removeEventListener("visibilitychange",visible);window.removeEventListener("focus",visible);clearInterval(timer);};},[connected,load]);
  async function send(message: string, id: string) {
    try {
      const { error } = await editorTask((db, signal) => db.rpc("reply_to_guest_enquiry", { target_enquiry: enquiryId, reply_id: id, reply_body: message }).abortSignal(signal));
      if (error) throw error;
    } catch (error) { throw new Error(customerError(error, language)); }
    await load(true);
  }
  return <section className="staff-guest-conversation">
    <div className="guest-conversation-actions"><strong>{t("Live conversation", "Trao đổi trực tiếp")}</strong><span className="chat-connection-status" data-connected={connected}>{connected?t("Live updates","Cập nhật trực tiếp"):t("Checking for replies","Đang kiểm tra phản hồi")}</span>
      <button type="button" className="text-link" disabled={loading || disabled} onClick={() => void load(true)}><RefreshCw size={15} className={loading ? "spin" : ""}/>{t("Refresh replies", "Tải lại phản hồi")}</button></div>
    <p className="small muted">{guest?t("Replies are available through the guest’s private link.", "Khách có thể xem phản hồi qua liên kết riêng tư của họ."):t("Replies appear in the customer’s saved conversations.","Khách hàng có thể xem phản hồi trong cuộc trao đổi đã lưu.")}</p>
    {failed && <div className="form-error" role="alert">{t("Couldn’t load replies. Refresh to try again.", "Không thể tải phản hồi. Hãy tải lại để thử lại.")}</div>}
    {loading && <p role="status" className="small muted">{t("Loading…", "Đang tải…")}</p>}
    {(!loading || messages.length > 0) && <ConversationMessages messages={messages} staff/>}
    <ConversationReply send={send} disabled={disabled || loading} onBusyChange={onBusyChange}/>
  </section>;
}
