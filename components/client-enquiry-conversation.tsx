"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { useSite } from "./site-context";
import { ConversationMessages, ConversationReply, GuestConversationLink } from "./guest-conversation-controls";
import { HomeChatError, useHomeChatApi } from "./home-chat-api";
import { guestEnquiryReference, type EnquiryActivity, type GuestEnquiryConversation } from "@/lib/guest-enquiries";
import { appointmentLabel, enquiryLabel } from "@/lib/customer-data";
import { enquiryChatTopic, type ChatAccess } from "@/lib/home-chat";
import { listenHomeChat } from "@/lib/home-chat-realtime";

export function clientActivityLabel(kind: EnquiryActivity["kind"], t: (en: string, vi: string) => string) {
  if (kind === "received") return t("Enquiry received", "Đã nhận yêu cầu");
  if (kind === "updated") return t("Enquiry updated", "Yêu cầu đã được cập nhật");
  return t("New team reply", "Phản hồi mới từ đội ngũ");
}

export function ClientEnquiryConversation({ access, knownId, compact = false, visible = true, onRead }: {
  access: ChatAccess; knownId?: string; compact?: boolean; visible?: boolean; onRead?: (data: GuestEnquiryConversation) => void;
}) {
  const { t, language, client, publicClient } = useSite();
  const { conversation: requestConversation } = useHomeChatApi();
  const token = "token" in access ? access.token : "";
  const accountId = "enquiryId" in access ? access.enquiryId : "";
  const [conversation, setConversation] = useState<GuestEnquiryConversation | null>(null);
  const [loading, setLoading] = useState(true), [sending, setSending] = useState(false), [failure, setFailure] = useState<number | null>(null);
  const [connected, setConnected] = useState(false);
  const id = conversation?.enquiry.id || knownId || accountId;
  const active = useRef(false), serial = useRef(0), flight = useRef<AbortController | null>(null), writing = useRef(false), reloadAfterWrite = useRef(false);
  const readCallback = useRef(onRead); readCallback.current = onRead;
  const load = useCallback(async (foreground = false): Promise<void> => {
    if(!active.current)return;
    if (writing.current) { reloadAfterWrite.current = true; return; }
    if (flight.current) { if (!foreground) { reloadAfterWrite.current = true; return; } flight.current.abort(); }
    const controller = new AbortController(); flight.current = controller;
    const generation = ++serial.current;
    if (foreground) setLoading(true);
    try {
      const data = await requestConversation(token ? { token } : { enquiryId: accountId }, !document.hidden, undefined, controller.signal);
      if (!active.current || controller.signal.aborted || generation !== serial.current) return;
      setConversation(data); setFailure(null); readCallback.current?.(data);
    } catch (error) {
      if (!active.current || controller.signal.aborted || generation !== serial.current) return;
      const status = error instanceof HomeChatError ? error.status : 503;
      if (status === 404) setConversation(null);
      setFailure(status);
    } finally {
      if (flight.current === controller) flight.current = null;
      if (active.current && generation === serial.current) {
        setLoading(false);
        if (reloadAfterWrite.current && !writing.current) { reloadAfterWrite.current = false; void load(); }
      }
    }
  }, [token, accountId, requestConversation]);

  useEffect(() => {
    active.current = visible; if (visible) void load(true);
    return () => { active.current = false; serial.current++; flight.current?.abort(); flight.current = null; };
  }, [load, visible]);
  useEffect(() => {
    if (!id || !visible) return;
    setConnected(false);
    return listenHomeChat(client || publicClient, enquiryChatTopic(id), {
      event: event => { if (event === "changed" && !document.hidden) void load(); },
      connection: online => { setConnected(online); if (online && !document.hidden) void load(); },
    });
  }, [id, client, publicClient, load, visible]);
  useEffect(() => {
    if(!visible)return;
    const onVisible = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", onVisible); window.addEventListener("focus", onVisible);
    const fallback = setInterval(onVisible, connected ? 45000 : 15000);
    return () => { document.removeEventListener("visibilitychange", onVisible); window.removeEventListener("focus", onVisible); clearInterval(fallback); };
  }, [connected, load, visible]);

  async function send(message: string, replyId: string) {
    writing.current = true; serial.current++; flight.current?.abort(); flight.current = null; setLoading(false);
    try {
      const data = await requestConversation(token ? { token } : { enquiryId: accountId }, !document.hidden, { reply: message, reply_id: replyId });
      if (active.current) { setConversation(data); setFailure(null); readCallback.current?.(data); }
    } catch (error) {
      if (error instanceof HomeChatError && error.status === 429) throw new Error(t("Please wait a moment before sending another reply.", "Vui lòng chờ một chút trước khi gửi thêm phản hồi."));
      throw new Error(t("Couldn’t confirm your reply. You can refresh or retry this message.", "Chưa thể xác nhận đã gửi phản hồi. Bạn có thể tải lại hoặc thử gửi lời nhắn này."));
    } finally {
      writing.current = false;
      if (reloadAfterWrite.current && active.current) { reloadAfterWrite.current = false; void load(); }
    }
  }
  const enquiry = conversation?.enquiry;
  const latest = conversation?.notifications?.[0];
  return <div className="guest-enquiry-card client-chat-conversation">
    <div className="guest-conversation-actions">
      <span className="chat-connection-status" role="status" data-connected={connected}>{connected ? t("Live updates", "Cập nhật trực tiếp") : t("Checking for replies", "Đang kiểm tra phản hồi")}</span>
      <button className="text-link" type="button" disabled={loading || sending} onClick={() => void load(true)}><RefreshCw size={15} className={loading ? "spin" : ""}/>{t("Refresh", "Tải lại")}</button>
      {loading && <span role="status">{t("Loading…", "Đang tải…")}</span>}
    </div>
    {failure && <p className="form-error" role="alert">{failure === 404 ? t("This conversation is unavailable. Check the saved link.", "Cuộc trao đổi này không khả dụng. Hãy kiểm tra liên kết đã lưu.") : t("Couldn’t load the conversation. Please try again.", "Không thể tải cuộc trao đổi. Vui lòng thử lại.")}</p>}
    {enquiry && conversation && <>
      <span className={`status-badge status-${enquiry.status}`}>{enquiryLabel(enquiry, language)}</span>
      {latest && <p className="small muted" role="status">{clientActivityLabel(latest.kind, t)}</p>}
      <div className="guest-conversation-message" data-sender="guest"><div><strong>{compact?t("You", "Bạn"):t("Your enquiry", "Yêu cầu của bạn")}</strong><time dateTime={enquiry.created_at}>{new Date(enquiry.created_at).toLocaleString(language === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh" })}</time></div><p>{enquiry.message}</p></div>
      {enquiry.customer_update && <div className="account-team-update"><strong>{t("From the Gary team", "Từ đội ngũ Gary")}</strong><p>{enquiry.customer_update}</p></div>}
      {enquiry.appointment_at && <p className="form-info">{t("Confirmed appointment", "Lịch hẹn đã xác nhận")} {appointmentLabel(enquiry.appointment_at, language)}</p>}
      <ConversationMessages messages={conversation.messages}/>
      <ConversationReply send={send} disabled={loading} onBusyChange={setSending} compact={compact}/>
      {!!conversation.notifications?.length && <details className="chat-activity-list"><summary>{t("Notifications", "Thông báo")}</summary><ul>{conversation.notifications.map(item => <li key={item.id}><span>{clientActivityLabel(item.kind,t)}</span><time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(language==="vi"?"vi-VN":"en-GB", {timeZone:"Asia/Ho_Chi_Minh"})}</time></li>)}</ul></details>}
      {token && (compact ? <details><summary>{t("Private conversation link", "Liên kết trao đổi riêng tư")}</summary><GuestConversationLink guest={{ token, id: enquiry.id, reference: guestEnquiryReference(enquiry.id) }} open/></details> : <GuestConversationLink guest={{ token, id: enquiry.id, reference: guestEnquiryReference(enquiry.id) }}/>) }
    </>}
  </div>;
}
