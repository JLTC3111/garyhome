"use client";
import { useEffect, useState } from "react";
import { ContentImage } from "./content-image";
import { useSite } from "./site-context";
import { isEmojiMessage, linkParts } from "@/lib/chat-text";
import type { EnquiryMessage } from "@/lib/guest-enquiries";

const GROUP_GAP = 5 * 60_000, DAY = 24 * 60 * 60_000;
const hanoi = { timeZone: "Asia/Ho_Chi_Minh" } as const;
const dayKey = (time: number) => new Date(time).toLocaleDateString("en-CA", hanoi);

/** One conversation in time order. The reader's own side is on the right. */
export function ChatMessages({ messages, viewer, customerName = "" }: { messages: EnquiryMessage[]; viewer: "customer" | "staff"; customerName?: string }) {
  const { t, language } = useSite();
  const locale = language === "vi" ? "vi-VN" : "en-GB";
  const [now, setNow] = useState(() => Date.now());
  // Only messages that arrive while the conversation is open animate, not its history.
  const [history] = useState(() => new Set(messages.map(message => message.id)));
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(timer); }, []);

  const dayLabel = (date: string) => {
    const key = dayKey(Date.parse(date));
    if (key === dayKey(now)) return t("Today", "Hôm nay");
    if (key === dayKey(now - DAY)) return t("Yesterday", "Hôm qua");
    return new Date(date).toLocaleDateString(locale, { ...hanoi, weekday: "short", day: "numeric", month: "long", year: "numeric" });
  };
  const newDay = (index: number) => index === 0 || dayKey(Date.parse(messages[index].created_at)) !== dayKey(Date.parse(messages[index - 1].created_at));
  const startsGroup = (index: number) => {
    const message = messages[index], previous = messages[index - 1];
    return newDay(index) || (message.sender === "team") !== (previous.sender === "team") || (message.author_name || "") !== (previous.author_name || "")
      || Date.parse(message.created_at) - Date.parse(previous.created_at) >= GROUP_GAP;
  };
  return <ol className="chat-messages" data-viewer={viewer}>{messages.map((message, index) => {
    const team = message.sender === "team", own = team === (viewer === "staff"), first = startsGroup(index), last = index === messages.length - 1 || startsGroup(index + 1);
    const name = team ? (viewer === "staff" && message.author_name) || t("Gary Home team", "Đội ngũ Gary Home") : viewer === "customer" ? t("You", "Bạn") : customerName || t("Customer", "Khách hàng");
    const sent = new Date(message.created_at);
    return <li key={message.id} className="chat-message" data-sender={message.sender} data-own={own || undefined} data-first={first || undefined} data-last={last || undefined} data-new={!history.has(message.id) || undefined}>
      {newDay(index) && <div className="chat-day"><span>{dayLabel(message.created_at)}</span></div>}
      {first && <strong className={viewer === "customer" && own ? "sr-only" : undefined}>{name}</strong>}
      <div className="chat-line">{first && team && viewer === "customer" && <span className="chat-avatar" aria-hidden="true"><ContentImage src="/favicon.svg" alt="" width={20} height={20}/></span>}
        <p className="chat-bubble" data-emoji={isEmojiMessage(message.message) || undefined} title={sent.toLocaleString(locale, { ...hanoi, dateStyle: "medium", timeStyle: "short" })}>{linkParts(message.message).map((part, position) => typeof part === "string" ? part
        : <a key={position} href={part.href} {...(/^https?:/.test(part.href) ? { target: "_blank", rel: "noopener noreferrer nofollow" } : {})}>{part.text}</a>)}</p></div>
      {last && <time dateTime={message.created_at}>{sent.toLocaleTimeString(locale, { ...hanoi, hour: "2-digit", minute: "2-digit" })}</time>}
    </li>;
  })}</ol>;
}
