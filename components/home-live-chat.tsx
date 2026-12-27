"use client";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowUpRight, MessageCircle, Plus, RefreshCw, X } from "lucide-react";
import Link from "./localized-link";
import { ChatPromptBar } from "./chat-prompt-bar";
import { useSite } from "./site-context";
import { ClientEnquiryConversation, clientActivityLabel } from "./client-enquiry-conversation";
import { HomeChatError, readChatAvailability, useHomeChatApi } from "./home-chat-api";
import { GUEST_ENQUIRY_TOKEN_PATTERN, guestEnquiryReference, type GuestEnquiryConversation } from "@/lib/guest-enquiries";
import { HOME_CHAT_CHANGED, HOME_CHAT_LINKS_KEY, HOME_CHAT_SUPPORT_TOPIC, OPEN_HOME_CHAT, enquiryChatTopic, forgetGuestConversation, rememberGuestConversation, savedGuestConversations, type ChatAvailability, type ChatSummary, type SavedGuestConversation } from "@/lib/home-chat";
import { listenHomeChat } from "@/lib/home-chat-realtime";
import { useChatMorph } from "./use-chat-morph";

function ChatStartForm({ start, disabled }: { start: (details: { name: string; email: string; message: string; consent: boolean }) => Promise<void>; disabled: boolean }) {
  const { t, user } = useSite();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  const [draft, setDraft] = useState(""), [detailsRequested, setDetailsRequested] = useState(false);
  const emailField = useRef<HTMLInputElement>(null);
  useEffect(() => { if (detailsRequested) emailField.current?.focus(); }, [detailsRequested]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const message = draft.trim();
    if (busy || disabled || !message) return;
    if (!detailsRequested) {
      setDetailsRequested(true);
      return;
    }
    const fields = new FormData(event.currentTarget);
    const details = { name: String(fields.get("name") || "").trim(), email: String(fields.get("email") || "").trim(), message, consent: fields.get("consent") === "on" };
    if (!details.email || !details.consent) { setError(t("Enter your email and agree to the privacy policy.", "Nhập email và đồng ý với chính sách bảo mật.")); return; }
    setBusy(true); setError("");
    try { await start(details); }
    catch (problem) {
      setError(problem instanceof HomeChatError && problem.status === 429 ? t("Please wait a few minutes before starting another conversation.", "Vui lòng chờ vài phút trước khi bắt đầu cuộc trao đổi mới.") : t("Couldn’t confirm your message. Please check your details or try again.", "Chưa thể xác nhận lời nhắn. Vui lòng kiểm tra thông tin hoặc thử lại."));
    } finally { setBusy(false); }
  }
  const sendLabel = busy ? t("Sending…", "Đang gửi…") : t("Send message", "Gửi lời nhắn");
  return <form className="home-chat-start" onSubmit={submit}>
    <div className="home-chat-welcome"><p>{t("Hi! How can we help you today?", "Xin chào! Chúng tôi có thể giúp gì cho bạn?")}</p></div>
    {detailsRequested && <fieldset className="home-chat-identity" disabled={busy}>
      <legend>{t("Before sending your first message", "Trước khi gửi lời nhắn đầu tiên")}</legend>
      <p className="small muted">{t("Enter your email so our team can follow up, then send your message.", "Nhập email để đội ngũ có thể liên hệ lại, sau đó gửi lời nhắn của bạn.")}</p>
      <label>{t("Email address", "Địa chỉ email")}<input ref={emailField} type="email" name="email" required maxLength={254} autoComplete="email" defaultValue={user?.email || ""}/></label>
      <label>{t("Your name (optional)", "Họ và tên (không bắt buộc)")}<input name="name" minLength={2} maxLength={120} autoComplete="name" defaultValue={typeof user?.user_metadata?.full_name === "string" ? user.user_metadata.full_name : ""}/></label>
      <label className="consent-label"><input type="checkbox" name="consent" required/><span>{t("I agree to Gary Home using my details to respond. See our", "Tôi đồng ý để Gary Home sử dụng thông tin để phản hồi. Xem")} <Link href="/privacy" target="_blank">{t("privacy policy", "chính sách bảo mật")}</Link>.</span></label>
      {!user && <p className="small muted">{t("Your private conversation link will be saved on this device. You can remove it from your saved conversations.", "Liên kết trao đổi riêng tư sẽ được lưu trên thiết bị này. Bạn có thể xóa liên kết khỏi danh sách đã lưu.")}</p>}
    </fieldset>}
    {error && <div className="form-error" role="alert">{error}</div>}
    <div className="home-chat-composer">
      <ChatPromptBar fieldName="message" fieldLabel={t("Your message", "Lời nhắn của bạn")} buttonLabel={sendLabel} value={draft} onValueChange={setDraft} busy={busy} sendDisabled={disabled} sentCount={0}/>
    </div>
  </form>;
}

export function HomeLiveChat({ open, panelId, onOpen, onClose, onUnread, trigger, whatsapp, zalo }: {
  open: boolean; panelId: string; onOpen: () => void; onClose: () => void; onUnread: (count: number, replyWaiting: boolean) => void;
  /** The button on screen that the window grows out of. */ trigger: () => HTMLElement | null;
  whatsapp: string; zalo: string;
}) {
  const { t, language, user, client, publicClient, configured, sessionResolved, notice } = useSite();
  const { summaries: readSummaries, start } = useHomeChatApi();
  const panel = useRef<HTMLElement>(null);
  useChatMorph(panel, open, trigger);
  const [links, setLinks] = useState<SavedGuestConversation[]>([]);
  const [summaries, setSummaries] = useState<ChatSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null), [newChat, setNewChat] = useState(false);
  const [loading, setLoading] = useState(false), [failed, setFailed] = useState(false);
  const [availability, setAvailability] = useState<ChatAvailability | null>(null), [availabilityFailed,setAvailabilityFailed]=useState(false);
  const closeButton = useRef<HTMLButtonElement>(null), listFlight = useRef<AbortController | null>(null), version = useRef(0), previousUnread = useRef<number | null>(null);
  const callbacks = useRef({ onOpen, onClose, onUnread, notice }); callbacks.current = { onOpen, onClose, onUnread, notice };
  const listRefresh = useCallback(async () => {
    if (!configured || sessionResolved === false) return;
    if (listFlight.current) listFlight.current.abort();
    const controller = new AbortController(); listFlight.current = controller; const current = ++version.current;
    if (!user?.id && !links.length) { setSummaries([]); setLoading(false); setFailed(false); listFlight.current = null; return; }
    setLoading(true);
    try {
      const rows = await readSummaries(links, controller.signal);
      if (!controller.signal.aborted && current === version.current) { setSummaries(rows); setFailed(false); }
    } catch { if (!controller.signal.aborted && current === version.current) setFailed(true); }
    finally { if (current === version.current) { listFlight.current = null; setLoading(false); } }
  }, [configured, sessionResolved, user?.id, links, readSummaries]);
  const listRefreshRef=useRef(listRefresh);listRefreshRef.current=listRefresh;
  const guestTopicKey=user?.id?"":links.map(link=>link.id).sort().join(",");

  useEffect(() => {
    const changed = () => setLinks(savedGuestConversations());
    const storage = (event: StorageEvent) => { if (!event.key || event.key === HOME_CHAT_LINKS_KEY) changed(); };
    changed(); window.addEventListener(HOME_CHAT_CHANGED, changed); window.addEventListener("storage", storage);
    return () => { window.removeEventListener(HOME_CHAT_CHANGED, changed); window.removeEventListener("storage", storage); };
  }, []);
  useEffect(() => {
    const requested = (event: Event) => {
      const id = (event as CustomEvent<{ enquiryId?: string }>).detail?.enquiryId;
      if (id) { setSelectedId(id); setNewChat(false); }
      callbacks.current.onOpen();
    };
    window.addEventListener(OPEN_HOME_CHAT, requested);
    return () => window.removeEventListener(OPEN_HOME_CHAT, requested);
  }, []);
  useEffect(() => {
    void listRefresh();
    return () => { version.current++; listFlight.current?.abort(); listFlight.current = null; };
  }, [listRefresh]);
  useEffect(() => {
    if (!configured || sessionResolved === false || (!user?.id && !links.length)) return;
    let timer: ReturnType<typeof setTimeout> | undefined,lastRefresh=Date.now();
    const schedule = () => { clearTimeout(timer); timer = setTimeout(() => { if (!document.hidden) {lastRefresh=Date.now();void listRefreshRef.current();} }, 120); };
    const connections = new Map<string, boolean>();
    const subscriptions = user?.id && client && typeof client.channel === "function" ? [(() => {
      const userId = user.id;
      connections.set(userId, false);
      const channel = client.channel(`home-client-notifications:${userId}`).on("postgres_changes", { event: "INSERT", schema: "public", table: "enquiry_client_activity", filter: `user_id=eq.${userId}` }, schedule).on("postgres_changes", { event: "UPDATE", schema: "public", table: "enquiry_client_activity", filter: `user_id=eq.${userId}` }, schedule).subscribe(status => {
        connections.set(userId, status === "SUBSCRIBED"); if (status === "SUBSCRIBED") schedule();
      });
      return () => { void client.removeChannel(channel); };
    })()] : (user?.id ? [] : links).map(link => {
      connections.set(link.id, false);
      return listenHomeChat(publicClient || client, enquiryChatTopic(link.id), { event: event => { if (event === "changed") schedule(); }, connection: connected => { connections.set(link.id, connected); if (connected) schedule(); } });
    });
    const fallback = setInterval(() => { if (!connections.size || [...connections.values()].some(connected => !connected) || Date.now()-lastRefresh>=60000) schedule(); }, 30000);
    window.addEventListener("focus", schedule); document.addEventListener("visibilitychange", schedule);
    return () => { clearTimeout(timer); clearInterval(fallback); subscriptions.forEach(close => close()); window.removeEventListener("focus", schedule); document.removeEventListener("visibilitychange", schedule); };
  }, [configured, sessionResolved, user?.id, client, publicClient, guestTopicKey]);

  const unread = summaries.reduce((total, item) => total + Number(item.unread_count || 0), 0), replyWaiting = summaries.some(item => item.reply_waiting && item.unread_count > 0);
  useEffect(() => {
    callbacks.current.onUnread(unread, replyWaiting);
    if (previousUnread.current !== null && unread > previousUnread.current && !open) callbacks.current.notice?.(t("You have a new enquiry notification.", "Bạn có thông báo yêu cầu mới."), "info", { label: t("View", "Xem"), run: () => callbacks.current.onOpen() });
    previousUnread.current = unread;
  }, [unread, replyWaiting, open, t]);
  useEffect(() => {
    if (!open) return;
    closeButton.current?.focus({ preventScroll: true });
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { event.preventDefault(); callbacks.current.onClose(); } };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [open]);
  useEffect(() => {
    if (!open || !configured) return;
    setAvailability(null);setAvailabilityFailed(false);
    let active = true, expiry: ReturnType<typeof setTimeout> | undefined, controller: AbortController | null = null;
    const refresh = async () => {
      if (!active || controller) return;
      controller = new AbortController();
      try {
        const status = await readChatAvailability(controller.signal);
        if (!active) return;
        setAvailability(status);setAvailabilityFailed(false);clearTimeout(expiry);
        const delay = status.available_until ? Math.max(1000, new Date(status.available_until).getTime() - new Date(status.server_time).getTime() + 500) : 60000;
        expiry = setTimeout(() => void refresh(), Math.min(delay,60000));
      } catch { if (active) { setAvailability(null);setAvailabilityFailed(true);clearTimeout(expiry); expiry = setTimeout(() => void refresh(), 30000); } }
      finally { controller = null; }
    };
    const stop = listenHomeChat(publicClient || client, HOME_CHAT_SUPPORT_TOPIC, { event: event => { if (event === "availability") void refresh(); }, connection: connected => { if (connected) void refresh(); } });
    const visible = () => { if (!document.hidden) void refresh(); };
    window.addEventListener("focus", visible); void refresh();
    return () => { active = false; controller?.abort(); clearTimeout(expiry); stop(); window.removeEventListener("focus", visible); };
  }, [open, configured, client, publicClient]);

  async function startConversation(details: { name: string; email: string; message: string; consent: boolean }) {
    const result = await start(details);
    if (!result.ok || !result.enquiry_id) throw new HomeChatError(503);
    if (!user) {
      if (!result.guest?.id || !GUEST_ENQUIRY_TOKEN_PATTERN.test(result.guest.token)) throw new HomeChatError(503);
      rememberGuestConversation(result.guest); setLinks(savedGuestConversations());
    }
    setSelectedId(result.enquiry_id); setNewChat(false);
    void listRefresh();
  }
  function readConversation(data: GuestEnquiryConversation) {
    setSummaries(previous => previous.map(summary => summary.id === data.enquiry.id ? { ...summary, status: data.enquiry.status, unread_count: data.unread_count ?? 0 } : summary));
    void listRefresh();
  }
  const link = links.find(item => item.id === selectedId);
  const access = selectedId ? user ? { enquiryId: selectedId } : link ? { token: link.token } : null : null;
  const online = Number(availability?.available_count || 0) > 0;
  const availabilityText = online ? t("Staff available now", "Nhân viên đang trực tuyến") : availability ? availability.within_hours ? t("Staff currently away", "Nhân viên hiện đang bận") : t("Outside working hours", "Ngoài giờ làm việc") : availabilityFailed||!configured?t("Staff availability unavailable","Chưa thể kiểm tra trạng thái nhân viên"):t("Checking staff availability", "Đang kiểm tra trạng thái nhân viên");
  return <aside ref={panel} className="home-live-chat" id={panelId} role="dialog" aria-modal="false" hidden={!open} inert={!open} aria-hidden={!open} aria-label={t("Gary Home live chat", "Trao đổi trực tiếp với Gary Home")}>
    <header className="home-chat-header"><div><strong>{t("Chat with Gary Home", "Trao đổi với Gary Home")}</strong><span data-online={online} className="home-chat-availability"><i aria-hidden="true"/>{availabilityText}</span><small>{t("Working hours 09:00–17:00 · Hanoi (GMT+7)", "Giờ làm việc 09:00–17:00 · Hà Nội (GMT+7)")}</small></div><button ref={closeButton} type="button" className="icon-button" aria-label={t("Close chat", "Đóng trao đổi")} onClick={onClose}><X size={21}/></button></header>
    {(!configured || sessionResolved === false) && <p className="form-info">{configured?t("Connecting…", "Đang kết nối…"):t("Live chat is temporarily unavailable. Use another contact option.", "Trao đổi trực tiếp tạm thời không khả dụng. Hãy chọn cách liên hệ khác.")}</p>}
    {access ? <><button type="button" className="text-link home-chat-back" onClick={()=>setSelectedId(null)}><ArrowLeft size={15}/>{t("Saved conversations", "Cuộc trao đổi đã lưu")}</button><ClientEnquiryConversation key={selectedId} access={access} knownId={selectedId!} compact visible={open} onRead={readConversation}/></> : newChat || !summaries.length && (user || !links.length) && !loading ? <>
      {summaries.length>0 && <button className="text-link" type="button" onClick={()=>setNewChat(false)}><ArrowLeft size={15}/>{t("Saved conversations", "Cuộc trao đổi đã lưu")}</button>}
      <ChatStartForm start={startConversation} disabled={!configured || sessionResolved === false}/>
    </> : <div className="home-chat-list">
      <div className="guest-conversation-actions"><strong>{t("Saved conversations", "Cuộc trao đổi đã lưu")}</strong><button className="text-link" type="button" disabled={loading} onClick={()=>void listRefresh()}><RefreshCw size={15}/>{t("Refresh", "Tải lại")}</button></div>
      {failed && <p className="form-error" role="alert">{t("Couldn’t refresh saved conversations. Try again.", "Không thể tải cuộc trao đổi đã lưu. Vui lòng thử lại.")}</p>}
      {loading && !summaries.length && <p role="status">{t("Loading…", "Đang tải…")}</p>}
      {summaries.map(summary => <div key={summary.id} className="home-chat-list-row"><button type="button" onClick={()=>{setSelectedId(summary.id);setNewChat(false);}}><MessageCircle size={18}/><span><strong>{guestEnquiryReference(summary.id)}</strong><small>{summary.subject}</small><small>{summary.latest_kind?clientActivityLabel(summary.latest_kind,t):enquiryDate(summary.last_activity_at,language)}</small></span>{summary.unread_count>0&&<span className="home-chat-count" aria-label={t(`${summary.unread_count} unread notifications`,`${summary.unread_count} thông báo chưa đọc`)}>{summary.unread_count}</span>}<ArrowUpRight size={15}/></button>
        {!user&&<button type="button" className="text-link" onClick={()=>forgetGuestConversation(summary.id)}>{t("Forget on this device", "Xóa khỏi thiết bị")}</button>}</div>)}
      {!user&&links.filter(item=>!summaries.some(summary=>summary.id===item.id)).map(item=><div key={item.id} className="home-chat-list-row"><button type="button" onClick={()=>setSelectedId(item.id)}><MessageCircle size={18}/><span>{item.reference}</span><ArrowUpRight size={15}/></button><button className="text-link" type="button" onClick={()=>forgetGuestConversation(item.id)}>{t("Forget on this device", "Xóa khỏi thiết bị")}</button></div>)}
      <button type="button" className="button" onClick={()=>setNewChat(true)}><Plus size={16}/>{t("New conversation", "Cuộc trao đổi mới")}</button>
    </div>}
    {/* CSS shows these on phones and tablets only; desktop has them in the corner bar. */}
    {(whatsapp||zalo)&&<footer className="home-chat-channels"><span className="small muted">{t("Other contact options", "Cách liên hệ khác")}</span>{whatsapp&&<a href={whatsapp} target="_blank" rel="noreferrer" aria-label={t("Contact Gary Home on WhatsApp","Liên hệ Gary Home qua WhatsApp")}><img src="/svg/WhatsApp.svg" width="25" height="25" alt=""/>WhatsApp</a>}{zalo&&<a href={zalo} target="_blank" rel="noreferrer" aria-label={t("Contact Gary Home on Zalo","Liên hệ Gary Home qua Zalo")}><img src="/svg/Zalo.svg" width="25" height="25" alt=""/>Zalo</a>}</footer>}
  </aside>;
}

function enquiryDate(value: string, language: string) { return new Date(value).toLocaleString(language === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh" }); }
