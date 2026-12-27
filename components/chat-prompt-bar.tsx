"use client";

import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { ArrowUp, MessageSquareText, RefreshCw, SmilePlus } from "lucide-react";
import { useSite } from "./site-context";
import { SlingBurst } from "./react-bits/sling-burst";
import { useSlingPull } from "./react-bits/use-sling-pull";
import type { SavedReply } from "@/lib/staff-inbox";

const MESSAGE_LIMIT = 2000, EMOJI_COLUMNS = 8;
const EMOJIS: readonly (readonly [string, string, string])[] = [
  ["😊", "Smile", "Mỉm cười"], ["😀", "Grin", "Cười tươi"], ["😂", "Tears of joy", "Cười ra nước mắt"], ["😍", "Heart eyes", "Mắt trái tim"],
  ["😉", "Wink", "Nháy mắt"], ["🤔", "Thinking", "Suy nghĩ"], ["😅", "Relieved laugh", "Cười ngượng"], ["😢", "Sad", "Buồn"],
  ["👋", "Wave", "Vẫy tay"], ["🙏", "Thank you", "Cảm ơn"], ["👍", "Thumbs up", "Đồng ý"], ["👎", "Thumbs down", "Không đồng ý"],
  ["👌", "OK", "Ổn"], ["👏", "Applause", "Vỗ tay"], ["❤️", "Heart", "Trái tim"], ["🎉", "Celebrate", "Chúc mừng"],
  ["🏠", "Home", "Nhà"], ["🔑", "Key", "Chìa khóa"], ["🛏️", "Bed", "Giường"], ["🛵", "Motorbike", "Xe máy"],
  ["🐶", "Dog", "Chó"], ["🐱", "Cat", "Mèo"], ["📅", "Calendar", "Lịch"], ["📍", "Location", "Vị trí"],
];

/** Chat composer. Without onSend it submits the form around it. Staff also get saved replies.
 * sentCount turns on the customer sling: pull back and release, or tap; raise it after a confirmed send to play the launch. */
export function ChatPromptBar({ value, onValueChange, onSend, fieldName, fieldLabel, buttonLabel, busy = false, disabled = false, sendDisabled = false, savedReplies, sentCount }: {
  value: string; onValueChange: (value: string) => void; onSend?: () => void;
  fieldName?: string; fieldLabel: string; buttonLabel: string;
  busy?: boolean; disabled?: boolean; sendDisabled?: boolean; savedReplies?: readonly SavedReply[]; sentCount?: number;
}) {
  const { t } = useSite();
  const menuId = useId();
  const [menu, setMenu] = useState<"emoji" | "saved" | null>(null);
  const root = useRef<HTMLDivElement>(null), field = useRef<HTMLTextAreaElement>(null), toggle = useRef<HTMLButtonElement>(null);
  const savedToggle = useRef<HTMLButtonElement>(null), sendButton = useRef<HTMLButtonElement>(null), caret = useRef<number | null>(null);
  const locked = busy || disabled, menuOpen = !!menu && !locked, emojiOpen = menuOpen && menu === "emoji", savedOpen = menuOpen && menu === "saved";

  useLayoutEffect(() => {
    const input = field.current;
    if (!input) return;
    input.style.height = "auto";
    // A hidden chat panel measures zero; CSS keeps one row until it is shown.
    if (input.scrollHeight) input.style.height = `${input.scrollHeight}px`;
    if (caret.current === null) return;
    input.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);
  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setMenu(null); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [menuOpen]);

  function insert(emoji: string) {
    const start = field.current?.selectionStart ?? value.length, end = field.current?.selectionEnd ?? start;
    const next = value.slice(0, start) + emoji + value.slice(end);
    if (next.length > MESSAGE_LIMIT) return;
    caret.current = start + emoji.length;
    onValueChange(next);
  }
  function insertSaved(text: string) {
    const next = value.trim() ? `${value.trimEnd()}\n${text}` : text;
    if (next.length > MESSAGE_LIMIT) return;
    caret.current = next.length;
    onValueChange(next);
    setMenu(null);
    field.current?.focus();
  }
  function send() {
    setMenu(null);
    // The button is disabled while sending, so keep keyboard focus on the message.
    if (onSend && sendButton.current && sendButton.current.ownerDocument.activeElement === sendButton.current) field.current?.focus();
    onSend?.();
  }
  function fieldKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Vietnamese input methods use Enter to commit a word. Touch keyboards keep Enter for new lines.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing || window.matchMedia("(pointer: coarse)").matches) return;
    event.preventDefault();
    setMenu(null);
    sendButton.current?.click();
  }
  function menuKey(event: KeyboardEvent<HTMLDivElement>) {
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: EMOJI_COLUMNS, ArrowUp: -EMOJI_COLUMNS }[event.key];
    if (!step) return;
    event.preventDefault();
    const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>("button"));
    buttons[buttons.indexOf(event.target as HTMLButtonElement) + step]?.focus();
  }
  function closeOnEscape(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "Escape" || !menuOpen) return;
    // Close only this menu; the chat window also listens for Escape.
    event.preventDefault();
    event.stopPropagation();
    setMenu(null);
    if (event.target !== field.current) (savedOpen ? savedToggle : toggle).current?.focus();
  }

  const sendOff = locked || sendDisabled || !value.trim(), sling = useSlingPull(sentCount !== undefined && !sendOff);
  const sendControl = <button ref={sendButton} type={onSend ? "button" : "submit"} className="button home-chat-send" disabled={sendOff} {...sling.handlers}
        aria-label={buttonLabel} title={buttonLabel} onMouseDown={onSend ? event => event.preventDefault() : undefined} onClick={event => { if (!sling.swallow(event)) send(); }}>{busy ? <RefreshCw size={18} className="spin" aria-hidden="true"/> : <ArrowUp size={20} aria-hidden="true"/>}</button>;

  return <div ref={root} className="chat-prompt" onKeyDown={closeOnEscape}>
    {savedOpen && savedReplies && <div id={menuId} className="chat-prompt-saved" role="group" aria-label={t("Saved replies", "Câu trả lời mẫu")}>
      {savedReplies.map(reply => <div key={reply.en}><strong>{t(...reply.label)}</strong>
        {(["en", "vi"] as const).map(language => <button key={language} type="button" lang={language} disabled={value.trimEnd().length + reply[language].length + 1 > MESSAGE_LIMIT}
          onMouseDown={event => event.preventDefault()} onClick={() => insertSaved(reply[language])}><span>{language === "en" ? "English" : "Tiếng Việt"}</span>{reply[language]}</button>)}
      </div>)}
    </div>}
    {emojiOpen && <div id={menuId} className="chat-prompt-emojis" role="group" aria-label={t("Emojis", "Biểu tượng cảm xúc")} onKeyDown={menuKey}>
      {EMOJIS.map(([emoji, en, vi]) => <button key={emoji} type="button" aria-label={t(en, vi)} title={t(en, vi)} onMouseDown={event => event.preventDefault()} onClick={() => insert(emoji)}>{emoji}</button>)}
    </div>}
    <textarea ref={field} name={fieldName} rows={1} required={!onSend} maxLength={MESSAGE_LIMIT} aria-label={fieldLabel} placeholder={t("Type a message…", "Nhập lời nhắn…")}
      value={value} disabled={disabled} readOnly={busy} onChange={event => onValueChange(event.target.value)} onKeyDown={fieldKey}/>
    <div className="chat-prompt-bar">
      <div className="chat-prompt-tools"><button ref={toggle} type="button" className="chat-prompt-tool" disabled={locked} aria-label={t("Insert emoji", "Chèn biểu tượng cảm xúc")} title={t("Insert emoji", "Chèn biểu tượng cảm xúc")}
        aria-expanded={emojiOpen} aria-controls={emojiOpen ? menuId : undefined} onMouseDown={event => event.preventDefault()} onClick={() => setMenu(emojiOpen ? null : "emoji")}><SmilePlus size={20} aria-hidden="true"/></button>
        {savedReplies && <button ref={savedToggle} type="button" className="chat-prompt-tool" disabled={locked} aria-label={t("Saved replies", "Câu trả lời mẫu")} title={t("Saved replies", "Câu trả lời mẫu")}
          aria-expanded={savedOpen} aria-controls={savedOpen ? menuId : undefined} onMouseDown={event => event.preventDefault()} onClick={() => setMenu(savedOpen ? null : "saved")}><MessageSquareText size={20} aria-hidden="true"/></button>}</div>
      {sentCount === undefined ? sendControl : <span className="chat-send-sling">{sendControl}<SlingBurst count={sentCount}/></span>}
    </div>
  </div>;
}
