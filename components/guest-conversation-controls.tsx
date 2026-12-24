"use client";
import { useRef, useState } from "react";
import { ArrowUpRight, Copy, MessageSquare } from "lucide-react";
import { ChatPromptBar } from "./chat-prompt-bar";
import { useSite } from "./site-context";
import { GUEST_ENQUIRY_PATH, type EnquiryMessage, type GuestEnquiryLink } from "@/lib/guest-enquiries";
import { rememberGuestConversation } from "@/lib/home-chat";

export function GuestConversationLink({ guest, open = false }: { guest: GuestEnquiryLink; open?: boolean }) {
  const { t } = useSite();
  const field = useRef<HTMLInputElement>(null);
  const [copyStatus, setCopyStatus] = useState<"copied" | "selected" | null>(null);
  const [saved, setSaved] = useState(false);
  const href = `${GUEST_ENQUIRY_PATH}#${guest.token}`;
  const url = typeof window === "undefined" ? href : window.location.origin + href;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopyStatus("copied");
    } catch {
      field.current?.focus();
      field.current?.select();
      setCopyStatus("selected");
    }
  }
  return <div className="guest-conversation-link">
    <strong>{t("Enquiry reference", "Mã yêu cầu")} {guest.reference}</strong>
    <label>{t("Private conversation link", "Liên kết trao đổi riêng tư")}
      <input ref={field} value={url} readOnly onFocus={event => event.currentTarget.select()}/>
    </label>
    <p className="small muted">{t("Save this link to check for replies and send follow-up messages. Anyone with the link can open your conversation.", "Hãy lưu liên kết để xem phản hồi và gửi thêm lời nhắn. Bất kỳ ai có liên kết đều có thể mở cuộc trao đổi của bạn.")}</p>
    <div className="guest-conversation-actions">
      <button type="button" className="button button-outline" onClick={() => void copy()}><Copy size={15}/>{t("Copy link", "Sao chép liên kết")}</button>
      {open && <a className="button" href={href}>{t("Open conversation", "Mở cuộc trao đổi")}<ArrowUpRight size={16}/></a>}
      {guest.id && <button type="button" className="text-link" onClick={() => { rememberGuestConversation(guest); setSaved(true); }}>{saved?t("Saved on this device","Đã lưu trên thiết bị"):t("Save on this device","Lưu trên thiết bị")}</button>}
      {copyStatus && <span role="status">{copyStatus === "copied" ? t("Copied", "Đã sao chép") : t("Link selected. Copy it to save.", "Đã chọn liên kết. Hãy sao chép để lưu.")}</span>}
    </div>
  </div>;
}

export function ConversationMessages({ messages, staff = false }: { messages: EnquiryMessage[]; staff?: boolean }) {
  const { t, language } = useSite();
  if (!messages.length) return <p className="small muted">{t("No replies yet.", "Chưa có phản hồi.")}</p>;
  return <ol className="guest-conversation-messages">
    {messages.map(message => <li key={message.id} className="guest-conversation-message" data-sender={message.sender}>
      <div><strong>{message.sender === "team" ? t("Gary Home team", "Đội ngũ Gary Home") : staff ? message.sender === "customer" ? t("Customer", "Khách hàng") : t("Guest", "Khách") : t("You", "Bạn")}</strong>
        <time dateTime={message.created_at}>{new Date(message.created_at).toLocaleString(language === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh" })}</time></div>
      <p>{message.message}</p>
    </li>)}
  </ol>;
}

export function ConversationReply({ send, disabled = false, onBusyChange, compact = false }: {
  send: (message: string, id: string) => Promise<void>;
  disabled?: boolean;
  onBusyChange?: (busy: boolean) => void;
  compact?: boolean;
}) {
  const { t } = useSite();
  const [draft, setDraft] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [sentCount, setSentCount] = useState(0);
  const pending = useRef<{ message: string; id: string } | null>(null);
  async function reply() {
    const message = draft.trim();
    if (!message || busy || disabled) return;
    if (pending.current?.message !== message) pending.current = { message, id: crypto.randomUUID() };
    setBusy(true); onBusyChange?.(true); setError("");
    try {
      await send(message, pending.current.id);
      setDraft(""); pending.current = null; setSentCount(count => count + 1);
    } catch (error) {
      setError(error instanceof Error ? error.message : t("Couldn’t confirm your reply. Try again.", "Chưa thể xác nhận đã gửi phản hồi. Vui lòng thử lại."));
    } finally { setBusy(false); onBusyChange?.(false); }
  }
  const replyLabel = t("Your reply", "Phản hồi của bạn");
  const sendLabel = busy ? t("Sending…", "Đang gửi…") : t("Send reply", "Gửi phản hồi");
  const problem = error && <div className="form-error" role="alert">{error}</div>;
  if (compact) return <div className="guest-conversation-reply home-chat-composer">
    {problem}
    <ChatPromptBar fieldLabel={replyLabel} buttonLabel={sendLabel} value={draft} onValueChange={setDraft} onSend={() => void reply()} busy={busy} disabled={disabled} sentCount={sentCount}/>
  </div>;
  return <div className="guest-conversation-reply enquiry-form">
    <label>{replyLabel}<textarea rows={4} maxLength={2000} value={draft} disabled={busy || disabled} onChange={event => setDraft(event.target.value)}/></label>
    {problem}
    <button className="button" type="button" disabled={busy || disabled || !draft.trim()} onClick={() => void reply()}><MessageSquare size={16}/>{sendLabel}</button>
  </div>;
}
