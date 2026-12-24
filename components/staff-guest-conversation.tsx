"use client";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowDown, RefreshCw } from "lucide-react";
import { ChatPromptBar } from "./chat-prompt-bar";
import { useSite } from "./site-context";
import { customerError, missingColumn } from "@/lib/customer-data";
import { firstPageCount, readAllRows } from "@/lib/pagination";
import type { EnquiryMessage } from "@/lib/guest-enquiries";
import { enquiryChatTopic } from "@/lib/home-chat";
import { listenHomeChat } from "@/lib/home-chat-realtime";
import { SAVED_REPLIES, type ReplyDrafts } from "@/lib/staff-inbox";

const GROUP_GAP = 5 * 60_000, NEAR_BOTTOM = 80;
const hanoi = { timeZone: "Asia/Ho_Chi_Minh" } as const;

/** Messages in time order: customer on the left, team on the right. */
export function StaffMessages({ messages, customerName }: { messages: EnquiryMessage[]; customerName: string }) {
  const { t, language } = useSite();
  const locale = language === "vi" ? "vi-VN" : "en-GB";
  const day = (date: string) => new Date(date).toLocaleDateString(locale, { ...hanoi, weekday: "short", day: "numeric", month: "long", year: "numeric" });
  return <ol className="staff-messages">{messages.map((message, index) => {
    const previous = messages[index - 1], today = day(message.created_at), newDay = !previous || day(previous.created_at) !== today;
    const team = message.sender === "team";
    const grouped = !newDay && previous.sender === message.sender && (previous.author_name || "") === (message.author_name || "")
      && Date.parse(message.created_at) - Date.parse(previous.created_at) < GROUP_GAP;
    return <li key={message.id} className="staff-message" data-sender={message.sender} data-grouped={grouped || undefined}>
      {newDay && <div className="staff-message-day"><span>{today}</span></div>}
      {!grouped && <strong>{team ? message.author_name || t("Gary Home team", "Đội ngũ Gary Home") : customerName}</strong>}
      <p>{message.message}</p>
      <time dateTime={message.created_at}>{new Date(message.created_at).toLocaleTimeString(locale, { ...hanoi, hour: "2-digit", minute: "2-digit" })}</time>
    </li>;
  })}</ol>;
}

function StaffReply({ enquiryId, drafts, send, disabled, onBusyChange }: {
  enquiryId: string; drafts: ReplyDrafts; send: (message: string, id: string) => Promise<void>; disabled: boolean; onBusyChange?: (busy: boolean) => void;
}) {
  const { t } = useSite();
  const [draft, setDraft] = useState(() => drafts.text(enquiryId)), [busy, setBusy] = useState(false), [error, setError] = useState("");
  function write(value: string) { setDraft(value); drafts.write(enquiryId, value); }
  async function reply() {
    const message = draft.trim();
    if (!message || busy || disabled) return;
    setBusy(true); onBusyChange?.(true); setError("");
    try {
      await send(message, drafts.attempt(enquiryId, message));
      drafts.sent(enquiryId); setDraft("");
    } catch (error) {
      setError(error instanceof Error ? error.message : t("Couldn’t confirm your reply. Try again.", "Chưa thể xác nhận đã gửi phản hồi. Vui lòng thử lại."));
    } finally { setBusy(false); onBusyChange?.(false); }
  }
  return <div className="staff-reply">
    {error && <div className="form-error" role="alert">{error}</div>}
    <ChatPromptBar fieldLabel={t("Your reply", "Phản hồi của bạn")} buttonLabel={busy ? t("Sending…", "Đang gửi…") : t("Send reply", "Gửi phản hồi")}
      value={draft} onValueChange={write} onSend={() => void reply()} busy={busy} disabled={disabled} savedReplies={SAVED_REPLIES}/>
  </div>;
}

export function StaffGuestConversation({ enquiryId, guest = true, customerName, opening, drafts, disabled = false, onBusyChange, onReplied }: {
  enquiryId: string; guest?: boolean; customerName: string; opening: { message: string; created_at: string };
  drafts: ReplyDrafts; disabled?: boolean; onBusyChange?: (busy: boolean) => void; onReplied?: () => void;
}) {
  const { t, editorTask, language, client } = useSite();
  const [messages, setMessages] = useState<EnquiryMessage[]>([]);
  const [loading, setLoading] = useState(true), [failed, setFailed] = useState(false), [connected, setConnected] = useState(false), [below, setBelow] = useState(false);
  const active=useRef(false),running=useRef(false),again=useRef(false),authors=useRef(true);
  const scroller = useRef<HTMLDivElement>(null), pinned = useRef(true), shown = useRef("");
  const load = useCallback(async (foreground = false): Promise<void> => {
    if(running.current){again.current=true;return;}running.current=true;
    if(foreground)setLoading(true);
    const read = () => editorTask((db, signal) => readAllRows<EnquiryMessage>((from, to) => db.from("enquiry_messages")
      .select(authors.current ? "id,sender,message,created_at,author_name" : "id,sender,message,created_at", firstPageCount(from)).eq("enquiry_id", enquiryId).order("created_at").order("id").range(from, to).abortSignal(signal) as unknown as PromiseLike<{ data: EnquiryMessage[] | null; error: unknown; count?: number | null }>));
    try {
      let rows: EnquiryMessage[];
      try { rows = await read(); }
      catch (error) {
        // The site can be released before the migration that records reply authors.
        if (!authors.current || !missingColumn(error)) throw error;
        authors.current = false; rows = await read();
      }
      if(active.current){setMessages(rows);setFailed(false);}
    } catch { if(active.current)setFailed(true); }
    finally { running.current=false;if(active.current){setLoading(false);if(again.current){again.current=false;void load();}} }
  }, [editorTask, enquiryId]);
  useEffect(() => { active.current=true;void load(true);return()=>{active.current=false;}; }, [load]);
  useEffect(()=>listenHomeChat(client,enquiryChatTopic(enquiryId),{event:event=>{if(event==="changed")void load();},connection:online=>{setConnected(online);if(online)void load();}}),[client,enquiryId,load]);
  useEffect(()=>{const visible=()=>{if(!document.hidden)void load();};document.addEventListener("visibilitychange",visible);window.addEventListener("focus",visible);const timer=setInterval(visible,connected?45000:15000);return()=>{document.removeEventListener("visibilitychange",visible);window.removeEventListener("focus",visible);clearInterval(timer);};},[connected,load]);

  const last = messages.at(-1);
  useLayoutEffect(() => {
    const key = last?.id ?? "", node = scroller.current;
    if (key === shown.current && key) return;
    shown.current = key;
    if (!node) return;
    // Follow the conversation unless the reader has scrolled up into its history.
    if (pinned.current || last?.sender === "team") { node.scrollTop = node.scrollHeight; pinned.current = true; setBelow(false); }
    else setBelow(true);
  }, [last?.id, last?.sender]);
  function scrolled() {
    const node = scroller.current;
    if (!node) return;
    pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < NEAR_BOTTOM;
    if (pinned.current) setBelow(false);
  }
  function showLatest() {
    const node = scroller.current;
    if (node) node.scrollTop = node.scrollHeight;
    pinned.current = true; setBelow(false);
  }
  async function send(message: string, id: string) {
    try {
      const { error } = await editorTask((db, signal) => db.rpc("reply_to_guest_enquiry", { target_enquiry: enquiryId, reply_id: id, reply_body: message }).abortSignal(signal));
      if (error) throw error;
    } catch (error) { throw new Error(customerError(error, language)); }
    onReplied?.();
    await load();
  }
  return <section className="staff-guest-conversation" aria-label={t("Live conversation", "Trao đổi trực tiếp")}>
    <div className="staff-conversation-tools"><span className="chat-connection-status" data-connected={connected}>{connected?t("Live updates","Cập nhật trực tiếp"):t("Checking for replies","Đang kiểm tra phản hồi")}</span>
      <button type="button" className="icon-button" disabled={loading} aria-label={t("Refresh replies", "Tải lại phản hồi")} title={t("Refresh replies", "Tải lại phản hồi")} onClick={() => void load(true)}><RefreshCw size={15} className={loading ? "spin" : ""}/></button></div>
    <div className="staff-messages-scroll" ref={scroller} onScroll={scrolled} role="log" aria-label={t("Messages", "Tin nhắn")} tabIndex={0}>
      <StaffMessages customerName={customerName} messages={[{ id: "opening", sender: guest ? "guest" : "customer", ...opening }, ...messages]}/>
      {loading && !messages.length && <p role="status" className="small muted">{t("Loading…", "Đang tải…")}</p>}
    </div>
    {below && <button type="button" className="staff-messages-latest" onClick={showLatest}><ArrowDown size={14} aria-hidden="true"/>{t("New messages", "Tin nhắn mới")}</button>}
    {failed && <div className="form-error" role="alert">{t("Couldn’t load replies. Refresh to try again.", "Không thể tải phản hồi. Hãy tải lại để thử lại.")}</div>}
    <StaffReply enquiryId={enquiryId} drafts={drafts} send={send} disabled={disabled} onBusyChange={onBusyChange}/>
    <p className="staff-reply-note">{guest?t("The guest reads replies through their private link.", "Khách xem phản hồi qua liên kết riêng tư của họ."):t("The customer reads replies in their saved conversations.","Khách hàng xem phản hồi trong cuộc trao đổi đã lưu.")}</p>
  </section>;
}
