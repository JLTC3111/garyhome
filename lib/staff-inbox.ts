import type { Enquiry, Language } from "./types";
import { guestEnquiryReference } from "./guest-enquiries.ts";

const MINUTE = 60_000;
export type InboxFilter = "all" | "unread" | "waiting" | "mine" | "closed";
/** Live chats need an answer in minutes; enquiries are followed up over days. */
export type InboxQueue = "chat" | "enquiry";
export type WaitLevel = "ok" | "slow" | "late";

export function enquiryQueue(enquiry: Enquiry): InboxQueue {
  return enquiry.live_chat ? "chat" : "enquiry";
}

/** Open on the queue that needs attention: live chats first, then unread enquiries. */
export function startingQueue(enquiries: Enquiry[], now: number): InboxQueue {
  const chats = enquiries.filter(row => enquiryQueue(row) === "chat"), others = enquiries.filter(row => enquiryQueue(row) === "enquiry");
  if (chats.some(row => !row.read_at || enquiryWait(row, now))) return "chat";
  return others.length && (!chats.length || others.some(row => !row.read_at)) ? "enquiry" : "chat";
}

const KIND_ORDER: Record<Enquiry["kind"], number> = { viewing: 0, landlord: 1, general: 2 };

export function lastActivity(enquiry: Enquiry) {
  return enquiry.last_message_at || enquiry.created_at;
}

/** How long the customer has been waiting for an answer, or null when none is due. */
export function enquiryWait(enquiry: Enquiry, now: number): { minutes: number; level: WaitLevel } | null {
  // Before anyone has replied there may be no message row yet, only the enquiry itself.
  const since = enquiry.waiting_since
    || (enquiry.status === "new" && !enquiry.last_sender && !enquiry.cancelled_at ? enquiry.created_at : null);
  if (!since) return null;
  const minutes = Math.max(0, Math.floor((now - Date.parse(since)) / MINUTE));
  // A live visitor is on the page now; a form enquiry is answered within the working day.
  const [slow, late] = enquiry.live_chat ? [5, 15] : [4 * 60, 24 * 60];
  return { minutes, level: minutes >= late ? "late" : minutes >= slow ? "slow" : "ok" };
}

export function durationLabel(minutes: number, language: Language) {
  const vi = language === "vi";
  if (minutes < 1) return vi ? "dưới 1 phút" : "under 1 min";
  if (minutes < 60) return `${minutes} ${vi ? "phút" : "min"}`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} ${vi ? "giờ" : "hr"}`;
  const days = Math.floor(minutes / (24 * 60));
  return `${days} ${vi ? "ngày" : days === 1 ? "day" : "days"}`;
}

export function activityLabel(date: string, now: number, language: Language) {
  const minutes = Math.floor((now - Date.parse(date)) / MINUTE);
  if (minutes < 1) return language === "vi" ? "Vừa xong" : "Now";
  if (minutes < 7 * 24 * 60) return durationLabel(minutes, language);
  return new Date(date).toLocaleDateString(language === "vi" ? "vi-VN" : "en-GB", { timeZone: "Asia/Ho_Chi_Minh", day: "numeric", month: "short", year: "numeric" });
}

// Lets staff find "Nguyễn" by typing "nguyen".
function searchable(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
}

function matchesFilter(enquiry: Enquiry, filter: InboxFilter, userId: string | undefined, now: number) {
  if (filter === "unread") return !enquiry.read_at;
  if (filter === "waiting") return !!enquiryWait(enquiry, now);
  if (filter === "mine") return !!userId && enquiry.assigned_to === userId;
  if (filter === "closed") return enquiry.status === "closed";
  return true;
}

export function inboxRows(enquiries: Enquiry[], options: { queue?: InboxQueue; filter: InboxFilter; query: string; userId?: string; now: number; keep?: string }) {
  const words = searchable(options.query).split(/\s+/).filter(Boolean);
  const waited = (enquiry: Enquiry) => enquiryWait(enquiry, options.now)?.minutes ?? -1;
  return enquiries.filter(enquiry => {
    if (options.queue && enquiryQueue(enquiry) !== options.queue) return false;
    // Opening an unread conversation must not make it vanish from the Unread list.
    if (!matchesFilter(enquiry, options.filter, options.userId, options.now) && !(enquiry.id === options.keep && !words.length)) return false;
    if (!words.length) return true;
    const text = searchable([enquiry.name, enquiry.email, enquiry.phone, enquiry.message, enquiry.last_message, enquiry.property_code,
      enquiry.property_address, guestEnquiryReference(enquiry.id)].filter(Boolean).join(" "));
    return words.every(word => text.includes(word));
  }).sort((a, b) => (options.queue === "chat" ? waited(b) - waited(a) : options.queue === "enquiry" ? KIND_ORDER[a.kind] - KIND_ORDER[b.kind] : 0)
    || Date.parse(lastActivity(b)) - Date.parse(lastActivity(a)));
}

/** The parts of an enquiry that staff edit and save together. */
export type EnquiryFields = Pick<Enquiry, "status" | "notes" | "appointment_at" | "customer_update">;
const FIELDS = ["status", "notes", "appointment_at", "customer_update"] as const;
export function enquiryFields(enquiry: EnquiryFields): EnquiryFields {
  return { status: enquiry.status, notes: enquiry.notes, appointment_at: enquiry.appointment_at, customer_update: enquiry.customer_update };
}
export function enquiryFieldsDiffer(a: EnquiryFields, b: EnquiryFields) {
  return FIELDS.some(field => (a[field] || "") !== (b[field] || ""));
}
/** Take new server values for fields the staff member has not touched. */
export function mergeEnquiryDraft(draft: Enquiry, source: EnquiryFields, live: Enquiry): Enquiry {
  const edited = Object.fromEntries(FIELDS.filter(field => (draft[field] || "") !== (source[field] || "")).map(field => [field, draft[field]]));
  return { ...draft, ...enquiryFields(live), ...edited };
}

/** Unsent replies, kept while staff move between conversations and Studio tabs. */
export class ReplyDrafts {
  private entries = new Map<string, { text: string; attempt?: { message: string; id: string } }>();
  text(enquiryId: string) { return this.entries.get(enquiryId)?.text ?? ""; }
  write(enquiryId: string, text: string) {
    const entry = this.entries.get(enquiryId);
    if (!text && !entry?.attempt) this.entries.delete(enquiryId);
    else this.entries.set(enquiryId, { ...entry, text });
  }
  /** Retrying the same text reuses its ID, so an unconfirmed reply is never sent twice. */
  attempt(enquiryId: string, message: string) {
    const entry = this.entries.get(enquiryId);
    if (entry?.attempt?.message === message) return entry.attempt.id;
    const id = crypto.randomUUID();
    this.entries.set(enquiryId, { text: entry?.text ?? message, attempt: { message, id } });
    return id;
  }
  sent(enquiryId: string) { this.entries.delete(enquiryId); }
  clear() { this.entries.clear(); }
}

export type SavedReply = { label: readonly [string, string]; en: string; vi: string };
export const SAVED_REPLIES: readonly SavedReply[] = [
  { label: ["Greeting", "Chào hỏi"],
    en: "Hello! Thank you for contacting Gary Home. How can we help you today?",
    vi: "Xin chào! Cảm ơn bạn đã liên hệ Gary Home. Chúng tôi có thể hỗ trợ gì cho bạn?" },
  { label: ["Checking availability", "Kiểm tra tình trạng nhà"],
    en: "Let me check whether this home is still available. I’ll reply to you here as soon as I know.",
    vi: "Để tôi kiểm tra xem căn nhà này còn trống không. Tôi sẽ phản hồi bạn tại đây ngay khi có thông tin." },
  { label: ["Viewing times", "Lịch xem nhà"],
    en: "Which days and times suit you for a viewing? Once you send a few options, we’ll confirm the appointment here.",
    vi: "Bạn muốn xem nhà vào ngày và giờ nào? Hãy gửi vài lựa chọn, chúng tôi sẽ xác nhận lịch hẹn tại đây." },
  { label: ["Documents", "Giấy tờ"],
    en: "For the lease, please have your passport or ID card ready. We’ll confirm the full list of documents with you before signing.",
    vi: "Để làm hợp đồng thuê, bạn vui lòng chuẩn bị hộ chiếu hoặc căn cước công dân. Chúng tôi sẽ xác nhận danh sách giấy tờ đầy đủ trước khi ký." },
];
