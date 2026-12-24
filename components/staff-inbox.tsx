"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import { ArrowLeft, Building2, CalendarDays, CircleHelp, Clock, LockKeyhole, Mail, MessageCircle, MessageSquare, Phone, RefreshCw, Save, Search, SlidersHorizontal, Trash2, UserCheck, type LucideIcon } from "lucide-react";
import { SelectField } from "./select-field";
import { useSite } from "./site-context";
import { ChatMessages } from "./chat-messages";
import { StaffGuestConversation } from "./staff-guest-conversation";
import { useStudioText } from "./use-studio-text";
import { hanoiInput } from "@/lib/customer-data";
import { guestEnquiryReference } from "@/lib/guest-enquiries";
import { activityLabel, durationLabel, enquiryQueue, enquiryWait, inboxRows, lastActivity, startingQueue, type InboxFilter, type InboxQueue, type ReplyDrafts } from "@/lib/staff-inbox";
import type { Enquiry } from "@/lib/types";

const FILTERS: readonly (readonly [InboxFilter, string, string])[] = [
  ["all", "All", "Tất cả"], ["unread", "Unread", "Chưa đọc"], ["waiting", "Waiting", "Đang chờ"], ["mine", "Mine", "Của tôi"], ["closed", "Closed", "Đã đóng"],
];

const QUEUES: readonly (readonly [InboxQueue, string, string])[] = [["chat", "Live chat", "Trò chuyện trực tiếp"], ["enquiry", "Enquiries", "Yêu cầu"]];
const QUEUE_ICONS: Record<InboxQueue, LucideIcon> = { chat: MessageCircle, enquiry: Mail };
const KIND_ICONS: Record<Enquiry["kind"], LucideIcon> = { viewing: CalendarDays, landlord: Building2, general: CircleHelp };
const KINDS: Record<Enquiry["kind"], readonly [string, string]> = {
  viewing: ["Viewing requests", "Yêu cầu xem nhà"], landlord: ["Landlord enquiries", "Yêu cầu từ chủ nhà"], general: ["General enquiries", "Yêu cầu chung"],
};

function WaitBadge({ enquiry, now }: { enquiry: Enquiry; now: number }) {
  const { t, language } = useSite(), wait = enquiryWait(enquiry, now);
  if (!wait) return null;
  const time = durationLabel(wait.minutes, language);
  return <span className="staff-wait" data-level={wait.level}><Clock size={12} aria-hidden="true"/>{t(`Waiting ${time}`, `Đã chờ ${time}`)}</span>;
}

export function StaffInbox({ enquiries, selected, changed, drafts, busy, error, demo, userId, canDelete, refreshing, onRefresh, onSelect, onClose, onChange, onSave, onDiscard, onDelete, onSeen, onReplied, onClaim }: {
  enquiries: Enquiry[]; /** The open enquiry, including unsaved edits. */ selected: Enquiry | null; changed: boolean; drafts: ReplyDrafts;
  busy: boolean; error: string; demo: boolean; userId?: string; canDelete: boolean; refreshing: boolean;
  onRefresh: () => void; onSelect: (enquiry: Enquiry) => void; onClose: () => void; onChange: (enquiry: Enquiry) => void; onSave: () => void;
  onDiscard: () => void; onDelete: () => void; onSeen: (enquiryId: string) => void; onReplied: () => void; onClaim: (enquiryId: string, claim: boolean) => Promise<void>;
}) {
  const { t, language, content } = useSite(), text = useStudioText();
  const [filter, setFilter] = useState<InboxFilter>("all"), [query, setQuery] = useState(""), [now, setNow] = useState(() => Date.now());
  const [details, setDetails] = useState(false), [claiming, setClaiming] = useState(false);
  const list = useRef<HTMLDivElement>(null), heading = useRef<HTMLHeadingElement>(null), recordHeading = useRef<HTMLHeadingElement>(null), previous = useRef<string | undefined>(undefined);
  const id = selected?.id, live = enquiries.find(row => row.id === id) ?? selected;
  const [shownId, setShownId] = useState(id);
  const [queue, setQueue] = useState<InboxQueue>(() => selected ? enquiryQueue(selected) : startingQueue(enquiries, Date.now()));
  // Every conversation opens on its messages, not on the previous one's details.
  // A notification can open either type, so the list follows the open conversation.
  if (shownId !== id) { setShownId(id); setDetails(false); if (selected) setQueue(enquiryQueue(selected)); }

  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(timer); }, []);
  const unread = !!live && !live.read_at;
  useEffect(() => {
    if (!id || !unread) return;
    const seen = () => { if (!document.hidden) onSeen(id); };
    seen();
    document.addEventListener("visibilitychange", seen);
    return () => document.removeEventListener("visibilitychange", seen);
  // onSeen changes with every parent render; a failed write must not retry in a loop.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, unread]);
  useEffect(() => {
    const before = previous.current;
    previous.current = id;
    if (id === before) return;
    // On narrow screens the pressed control is now hidden, so move focus with the view.
    if (id && !list.current?.getClientRects().length) heading.current?.focus({ preventScroll: true });
    if (!id && before) list.current?.querySelector<HTMLElement>(`[data-enquiry="${CSS.escape(before)}"]`)?.focus();
  }, [id]);
  function showDetails(open: boolean) {
    setDetails(open);
    requestAnimationFrame(() => (open ? recordHeading : heading).current?.focus({ preventScroll: true }));
  }

  // Ownership appears once the staff inbox migration is available.
  const ownership = !demo && enquiries.some(row => row.assigned_name !== undefined);
  const queued = enquiries.filter(row => enquiryQueue(row) === queue);
  const rows = inboxRows(enquiries, { queue, filter, query, userId, now, keep: id });
  const counts: Partial<Record<InboxFilter, number>> = { unread: queued.filter(row => !row.read_at).length, waiting: queued.filter(row => enquiryWait(row, now)).length };
  const statusLabel = (row: Enquiry) => text(row.status === "new" ? "Awaiting response" : row.status);
  const channel = (row: Enquiry) => row.live_chat ? t("Live chat", "Trao đổi trực tiếp") : row.guest_thread ? t("Private enquiry", "Yêu cầu riêng tư") : text(row.kind);
  const property = selected?.property_id ? content.properties.find(row => row.id === selected.property_id) : undefined;
  const canReply = !!selected && !demo && !!(selected.guest_thread || selected.user_id);
  const unreadIn = (value: InboxQueue) => enquiries.filter(row => enquiryQueue(row) === value && !row.read_at).length;
  function changeQueue(value: InboxQueue) {
    if (value === queue) return;
    setQueue(value); setFilter("all"); setQuery("");
    // Closing keeps unsaved replies and record edits as drafts.
    if (selected) onClose();
  }
  // The customer wrote again after this was closed. Saving it as closed settles the wait.
  const settling = live?.status === "closed" && selected?.status === "closed" && !!live.waiting_since;
  const QueueIcon = QUEUE_ICONS[queue];
  async function claim(enquiryId: string, take: boolean) {
    setClaiming(true);
    try { await onClaim(enquiryId, take); } finally { setClaiming(false); }
  }

  return <section className="admin-panel staff-inbox" data-view={!selected ? "list" : details ? "details" : "chat"} data-queue={queue}>
    <div className="staff-inbox-panes">
      <div className="staff-inbox-list" ref={list}>
        <div className="staff-inbox-heading"><h2>{text("{count} conversations", { count: queued.length })}</h2>
          {!demo && <button type="button" className="icon-button" onClick={onRefresh} disabled={refreshing} aria-busy={refreshing} aria-label={text("Refresh")} title={text("Refresh")}><RefreshCw size={16} className={refreshing ? "spin" : ""}/></button>}</div>
        <div className="staff-inbox-queues" role="group" aria-label={t("Conversation type", "Loại trao đổi")}>
          {QUEUES.map(([value, en, vi]) => { const count = unreadIn(value), Icon = QUEUE_ICONS[value]; return <button key={value} type="button" data-queue={value} aria-pressed={queue === value} onClick={() => changeQueue(value)}><Icon size={17} aria-hidden="true"/>{t(en, vi)}{count > 0 && <b className="enquiry-unread"><span aria-hidden="true">{count > 99 ? "99+" : count}</span><span className="sr-only">{t(`${count} unread`, `${count} chưa đọc`)}</span></b>}</button>; })}
        </div>
        <label className="staff-inbox-search"><Search size={15} aria-hidden="true"/><input type="search" value={query} onChange={event => setQuery(event.target.value)} aria-label={t("Search conversations", "Tìm cuộc trao đổi")} placeholder={t("Name, email, phone or message", "Tên, email, số điện thoại, nội dung")}/></label>
        <div className="staff-inbox-filters" role="group" aria-label={t("Filter conversations", "Lọc cuộc trao đổi")}>
          {FILTERS.filter(([value]) => value !== "mine" || ownership).map(([value, en, vi]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>{t(en, vi)}{!!counts[value] && <span>{counts[value]}</span>}</button>)}
        </div>
        <div className="staff-inbox-rows">
          {rows.map((row, index) => {
            const latest = row.last_message || row.message, draft = row.id !== id && !!drafts.text(row.id);
            const count = row.read_at ? 0 : row.unread_count || 1;
            const home = queue === "enquiry" && row.property_id ? content.properties.find(item => item.id === row.property_id) : undefined;
            const homeName = (language === "vi" ? home?.title_vi : home?.title_en) || home?.title_en || (queue === "enquiry" ? row.property_code : "");
            const KindIcon = KIND_ICONS[row.kind] ?? CircleHelp, status = <span className={`status-badge status-${row.status}`}>{statusLabel(row)}</span>, wait = <WaitBadge enquiry={row} now={now}/>;
            return <Fragment key={row.id}>{queue === "enquiry" && row.kind !== rows[index - 1]?.kind && <h3 className="staff-inbox-group">{t(...KINDS[row.kind])}</h3>}<button type="button" className="enquiry-row" data-enquiry={row.id} data-unread={!row.read_at} aria-current={row.id === id || undefined} onClick={() => onSelect(row)}>
              {queue === "chat" ? <span className="avatar" aria-hidden="true">{row.name[0]}</span> : <span className="enquiry-kind" aria-hidden="true"><KindIcon size={18}/></span>}
              <span className="enquiry-row-main">
                <span className="enquiry-row-top"><strong>{row.name}</strong><time dateTime={lastActivity(row)}>{activityLabel(lastActivity(row), now, language)}</time></span>
                {homeName && <span className="enquiry-row-home">{homeName}</span>}
                <span className="enquiry-row-preview"><small>{draft ? <em>{t("Draft: ", "Bản nháp: ")}</em> : row.last_sender === "team" ? t("Team: ", "Đội ngũ: ") : ""}{(draft ? drafts.text(row.id) : latest).slice(0, 120)}</small>
                  {count > 0 && <b className="enquiry-unread"><span aria-hidden="true">{count > 99 ? "99+" : count}</span><span className="sr-only">{t(`${count} unread`, `${count} chưa đọc`)}</span></b>}</span>
                {queue === "enquiry" && row.preferred_date && <span className="enquiry-row-request"><CalendarDays size={13} aria-hidden="true"/><span>{t("Requested: ", "Ngày mong muốn: ")}{new Date(row.preferred_date + "T12:00:00").toLocaleDateString(language === "vi" ? "vi-VN" : "en-GB")}</span></span>}
                <span className="enquiry-row-meta">{queue === "chat" ? <>{wait}{status}</> : <>{status}{wait}{row.guest_thread && <span>{channel(row)}</span>}</>}{row.assigned_to && row.assigned_name && <span className="enquiry-owner"><UserCheck size={12} aria-hidden="true"/>{row.assigned_to === userId ? t("You", "Bạn") : row.assigned_name}</span>}</span>
              </span>
            </button></Fragment>;
          })}
          {!queued.length ? <div className="admin-empty"><MessageSquare size={31}/><h3>{text("Your next conversation will appear here.")}</h3><p>{demo ? text("Try sending a request from the website’s contact form.") : text("You’ll find contact and viewing requests here.")}</p></div>
            : !rows.length && <div className="admin-empty" role="status"><p>{t("No conversations match.", "Không có cuộc trao đổi phù hợp.")}</p><button type="button" className="text-link" onClick={() => { setFilter("all"); setQuery(""); }}>{t("Show all", "Hiện tất cả")}</button></div>}
        </div>
      </div>

      {!selected || !live ? <div className="staff-inbox-placeholder"><MessageSquare size={30} aria-hidden="true"/><p>{t("Choose a conversation to read and reply.", "Chọn một cuộc trao đổi để xem và phản hồi.")}</p></div> : <>
        <div className="staff-inbox-chat">
          <header>
            <button type="button" className="icon-button staff-inbox-back" aria-label={t("Back to conversations", "Quay lại danh sách")} onClick={onClose}><ArrowLeft size={18}/></button>
            <span className="staff-inbox-type" role="img" aria-label={queue === "chat" ? t("Live chat", "Trò chuyện trực tiếp") : t("Enquiry", "Yêu cầu")}><QueueIcon size={17} aria-hidden="true"/></span>
            <div className="staff-inbox-person"><h2 ref={heading} tabIndex={-1}>{selected.name}</h2><div><span className={`status-badge status-${live.status}`}>{statusLabel(live)}</span>{live.cancelled_at && <span className="staff-wait" data-level="late">{t("Cancelled by customer", "Khách đã hủy")}</span>}<WaitBadge enquiry={live} now={now}/></div></div>
            <button type="button" className="button button-outline staff-inbox-details-toggle" onClick={() => showDetails(true)}><SlidersHorizontal size={15} aria-hidden="true"/>{t("Details", "Chi tiết")}{changed && <i aria-label={t("Unsaved changes", "Có thay đổi chưa lưu")} role="img"/>}</button>
          </header>
          {ownership && <div className="staff-inbox-owner"><UserCheck size={14} aria-hidden="true"/><span>{!live.assigned_to ? t("No one is handling this yet", "Chưa có người phụ trách") : live.assigned_to === userId ? t("You are handling this", "Bạn đang phụ trách") : t(`${live.assigned_name || "A colleague"} is handling this`, `${live.assigned_name || "Đồng nghiệp"} đang phụ trách`)}</span>
            <button type="button" className="text-link" disabled={claiming} onClick={() => void claim(live.id, live.assigned_to !== userId)}>{live.assigned_to === userId ? t("Release", "Bỏ phụ trách") : live.assigned_to ? t("Take over", "Nhận thay") : t("Assign to me", "Tôi phụ trách")}</button></div>}
          {settling && !changed && <div className="staff-inbox-owner"><span>{t("The customer wrote after this was closed", "Khách nhắn thêm sau khi đã đóng")}</span>
            <button type="button" className="text-link" disabled={busy} onClick={onSave}>{t("No reply needed", "Không cần phản hồi")}</button></div>}
          {canReply ? <StaffGuestConversation key={selected.id} enquiryId={selected.id} guest={!!selected.guest_thread} customerName={selected.name} opening={{ message: selected.message, created_at: selected.created_at }} drafts={drafts} onReplied={onReplied}/>
            : <div className="staff-messages-scroll"><ChatMessages key={selected.id} viewer="staff" customerName={selected.name} messages={[{ id: "opening", sender: "guest", message: selected.message, created_at: selected.created_at }]}/>
              <p className="staff-reply-note">{demo ? t("Replies are not available in the preview.", "Không thể phản hồi trong bản xem trước.") : t("This enquiry has no online conversation. Reply using the contact details.", "Yêu cầu này không có trao đổi trực tuyến. Hãy phản hồi qua thông tin liên hệ.")}</p></div>}
        </div>

        <div className="staff-inbox-details">
          <header><button type="button" className="icon-button staff-inbox-details-back" aria-label={t("Back to chat", "Quay lại trò chuyện")} onClick={() => showDetails(false)}><ArrowLeft size={18}/></button><h2 ref={recordHeading} tabIndex={-1}>{t("Details", "Chi tiết")}</h2></header>
          <form className="editor-form staff-record" onSubmit={event => { event.preventDefault(); onSave(); }}>
            <div className="lead-contact">{selected.guest_thread && <strong>{t("Guest reference", "Mã khách")} {guestEnquiryReference(selected.id)}</strong>}
              {selected.email && <a href={`mailto:${selected.email}`}><Mail size={16}/>{selected.email}</a>}{selected.phone && <a href={`tel:${selected.phone}`}><Phone size={16}/>{selected.phone}</a>}
              {!selected.email && !selected.phone && <span className="small muted">{t("No contact details provided", "Khách chưa cung cấp thông tin liên hệ")}</span>}</div>
            {selected.property_id ? <p><strong>{text("Property:")} </strong>{(language === "vi" ? property?.title_vi : property?.title_en) || property?.title_en || text("Property no longer listed")}</p>
              : selected.property_code && <p><strong>{text("Property:")} </strong>{selected.property_code} · {selected.property_address}</p>}
            {selected.preferred_date && <p><strong>{text("Requested date:")} </strong>{new Date(selected.preferred_date + "T12:00:00").toLocaleDateString(language === "vi" ? "vi-VN" : "en-US")} <span className="muted">{text("(not yet confirmed)")}</span></p>}
            <p className="lead-read-state">{text(live.read_at ? "Read" : "Unread")}{live.read_at ? " · " + new Date(live.read_at).toLocaleString(language === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh" }) : ""}</p>
            <label>{text("Conversation status")}<SelectField value={selected.status} onValueChange={value => onChange({ ...selected, status: value as Enquiry["status"] })}><option value="new">{text("New")}</option><option value="contacted">{text("Contacted")}</option><option value="scheduled" disabled={selected.kind !== "viewing"}>{text("Viewing scheduled")}</option><option value="closed">{text("Closed")}</option></SelectField></label>
            {live.cancelled_at && <div className="form-info">{text("The customer cancelled this viewing request.")}</div>}
            {(selected.kind === "viewing" || selected.status === "scheduled") && <label>{text("Confirmed viewing time · Hanoi (GMT+7)")}<input type="datetime-local" value={hanoiInput(selected.appointment_at)} onChange={event => onChange({ ...selected, appointment_at: event.target.value ? new Date(event.target.value + "+07:00").toISOString() : null })}/></label>}
            {!selected.guest_thread && <label>{text("Update for the customer")}<textarea rows={3} value={selected.customer_update || ""} onChange={event => onChange({ ...selected, customer_update: event.target.value })} maxLength={2000}/><small>{selected.user_id ? text("Visible in the customer’s account. Keep internal details in the notes below.") : t("This update is saved with the enquiry. Contact this guest directly using their details.", "Cập nhật được lưu cùng yêu cầu. Hãy liên hệ trực tiếp với khách qua thông tin họ cung cấp.")}</small></label>}
            <div className="staff-notes"><label>{text("Internal notes")}<textarea rows={5} value={selected.notes} onChange={event => onChange({ ...selected, notes: event.target.value })} maxLength={8000} placeholder={text("Next steps, viewing details, a note for the team…")}/></label>
              <small><LockKeyhole size={12} aria-hidden="true"/>{t("Staff only. Customers never see these notes.", "Chỉ nhân viên xem được. Khách hàng không thấy ghi chú này.")}</small></div>
            <p className="small muted">{selected.guest_thread ? t("Agree on a time with the guest before scheduling. Confirmed times and replies are available through their private link.", "Hãy thống nhất thời gian với khách trước khi đặt lịch. Khách có thể xem lịch xác nhận và phản hồi qua liên kết riêng tư.") : text("Agree on a time with the customer before scheduling. Confirmed times and customer updates appear in their account. No email is sent; contact guests directly.")}</p>
            {error && <div className="form-error" role="alert">{text(error)}</div>}
            <footer className="staff-record-actions">
              <button data-button-variant="save" className="button" disabled={busy || !(changed || settling)}><Save size={17}/>{busy ? text("Saving…") : text("Save conversation")}</button>
              {changed && <button data-button-variant="cancel" type="button" className="button button-outline" disabled={busy} onClick={onDiscard}>{t("Discard changes", "Bỏ thay đổi")}</button>}
              {canDelete && <button data-button-variant="danger" type="button" className="button button-outline button-danger-outline" disabled={busy} onClick={onDelete}><Trash2 size={16}/>{text("Delete enquiry")}</button>}
            </footer>
          </form>
        </div>
      </>}
    </div>
  </section>;
}
