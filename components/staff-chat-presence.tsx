"use client";
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, CircleAlert, CircleCheck, CircleMinus, LoaderCircle, RefreshCw, X } from "lucide-react";
import { useSite } from "./site-context";
import { HOME_CHAT_SUPPORT_TOPIC } from "@/lib/home-chat";
import { listenHomeChat } from "@/lib/home-chat-realtime";
import { availabilityState, availableElsewhere, chooseAvailability, choiceKey, confirmAvailability, dismissReminder, dueReminder, PRESENCE_LEASE, readChoice, readDismissedReminder, restoredAvailability } from "@/lib/staff-availability";
import { durationLabel, enquiryQueue, enquiryWait } from "@/lib/staff-inbox";
import { StaffAvailabilityPanel } from "./staff-availability-panel";

const STATE_ICONS = { off: CircleMinus, connecting: LoaderCircle, on: CircleCheck, problem: CircleAlert } as const;
/** Connecting for longer than this is reported as a problem. */
const CONNECT_LIMIT = 10_000;

/** Lives in the Studio header, so staff stay available while they work in other tabs. */
export function StaffChatPresence({ watching = true }: { /** Poll as a fallback while the inbox is on screen. */ watching?: boolean }) {
  const { t, language, client, user, enquiries, editorTask, refreshEnquiryInbox } = useSite();
  const staffId = user?.id ?? "", statusId = useId(), panelId = useId();
  // A refresh keeps the choice and the same chat session, so no second one is left behind.
  const [restored] = useState(() => restoredAvailability(staffId));
  const [wanted, setWanted] = useState(restored.available), [stalled, setStalled] = useState(false), [connected, setConnected] = useState(false), [online, setOnline] = useState(false), [failed, setFailed] = useState(false), [retry,setRetry]=useState(0);
  const session = useRef<string | null>(restored.session), writes = useRef<Promise<unknown>>(Promise.resolve());
  const [now, setNow] = useState(() => Date.now()), [changed, setChanged] = useState(() => readChoice(staffId)?.changed ?? 0), [dismissed, setDismissed] = useState(() => readDismissedReminder(staffId));
  const [view, setView] = useState<"panel" | "confirm" | null>(null), [away, setAway] = useState<number | null>(null);
  const root = useRef<HTMLDivElement>(null), switchButton = useRef<HTMLButtonElement>(null), confirmedAt = useRef(0), wasHidden = useRef(false);
  useEffect(() => {
    let timer:ReturnType<typeof setTimeout>|undefined,active=true,running=false,again=false;
    const refresh=async()=>{
      if(!active)return;if(running){again=true;return;}running=true;
      try{await refreshEnquiryInbox();}catch{}finally{running=false;if(active&&again){again=false;void refresh();}}
    };
    const schedule=()=>{clearTimeout(timer);timer=setTimeout(()=>void refresh(),150);};
    const stop=listenHomeChat(client, HOME_CHAT_SUPPORT_TOPIC, { event: event=>{if(event==="queue")schedule();}, connection: value=>{setConnected(value);if(value)schedule();} });
    window.addEventListener("focus",schedule);
    return()=>{active=false;clearTimeout(timer);stop();window.removeEventListener("focus",schedule);};
  }, [client,refreshEnquiryInbox,retry]);
  useEffect(()=>{if(!watching)return;const timer=setInterval(()=>{if(!document.hidden)void refreshEnquiryInbox().catch(()=>{});},connected?60000:30000);return()=>clearInterval(timer);},[connected,refreshEnquiryInbox,watching]);
  useEffect(() => {
    if (!wanted || !connected) return;
    if (!session.current) session.current = crypto.randomUUID();
    const sessionId = session.current;
    let active = true, pending = false;
    function advertise(available: boolean) {
      const task = writes.current.catch(() => {}).then(async () => {
        if (available && !active) return;
        const { error } = await editorTask((db, signal) => db.rpc("set_home_chat_presence", { p_session: sessionId, p_available: available }).abortSignal(signal));
        if (error) throw error;
      });
      writes.current = task;
      return task;
    }
    async function heartbeat() {
      if (pending || !active) return;
      pending = true;
      try { await advertise(true); if (active) { setOnline(true); setFailed(false); confirmedAt.current = Date.now(); confirmAvailability(staffId, sessionId); } }
      catch { if (active) { setOnline(false); setFailed(true); } }
      finally { pending = false; }
    }
    void heartbeat(); const timer = setInterval(() => void heartbeat(), 18000);
    return () => { active = false; clearInterval(timer); setOnline(false); void advertise(false).catch(() => {}); };
  }, [wanted, connected, editorTask, staffId, retry]);
  const trying = wanted && !online;
  useEffect(() => {
    if (!trying) return;
    const timer = setTimeout(() => setStalled(true), CONNECT_LIMIT);
    return () => { clearTimeout(timer); setStalled(false); };
  }, [trying, retry]);

  // One switch for every Studio tab: a choice saved in one is picked up by the others.
  useEffect(() => {
    const sync = () => {
      const choice = readChoice(staffId);
      setDismissed(readDismissedReminder(staffId));
      if (!choice) return;
      setChanged(choice.changed);
      if (!choice.available) { confirmedAt.current = 0; setWanted(false); setAway(null); setView(current => current === "confirm" ? null : current); }
      // An old "available" left by a closed tab must not switch this one on.
      else if (availableElsewhere(choice)) setWanted(true);
    };
    const stored = (event: StorageEvent) => { if (event.key === null || event.key.startsWith("gary-home-chat-") && (event.key === choiceKey(staffId) || event.key.endsWith(staffId))) sync(); };
    // A locked phone or a sleeping page stops confirming, and customers stop seeing this person.
    const returned = () => {
      if (document.hidden) { wasHidden.current = true; return; }
      const time = Date.now(), gap = confirmedAt.current ? time - confirmedAt.current : 0, hidden = wasHidden.current;
      wasHidden.current = false;
      setNow(time); sync();
      if (!confirmedAt.current || gap <= PRESENCE_LEASE) return;
      confirmedAt.current = time;
      if (hidden && gap >= 2 * PRESENCE_LEASE) setAway(Math.round(gap / 60_000));
      setFailed(false); setRetry(value => value + 1);
    };
    const clock = setInterval(() => setNow(Date.now()), 30_000);
    window.addEventListener("storage", stored); window.addEventListener("focus", returned); window.addEventListener("pageshow", returned);
    document.addEventListener("visibilitychange", returned);
    return () => {
      clearInterval(clock);
      window.removeEventListener("storage", stored); window.removeEventListener("focus", returned); window.removeEventListener("pageshow", returned);
      document.removeEventListener("visibilitychange", returned);
    };
  }, [staffId]);
  useEffect(() => {
    if (!view) return;
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setView(null); };
    const key = (event: KeyboardEvent) => { if (event.key === "Escape") { setView(null); switchButton.current?.focus(); } };
    document.addEventListener("pointerdown", outside); window.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", outside); window.removeEventListener("keydown", key); };
  }, [view]);

  const waits = (enquiries ?? []).filter(row => enquiryQueue(row) === "chat" && row.status !== "closed").flatMap(row => enquiryWait(row, now) ?? []);
  const waiting = waits.length, longest = waits.reduce((most, wait) => Math.max(most, wait.minutes), 0);
  function choose(next: boolean) {
    const time = Date.now();
    if (next) session.current ??= crypto.randomUUID(); else confirmedAt.current = 0;
    chooseAvailability(staffId, next ? session.current : null, time);
    setNow(time); setChanged(time); setFailed(false); setAway(null); setView(null); setWanted(next);
  }
  function toggle() {
    if (wanted && waiting) setView("confirm"); else choose(!wanted);
  }
  function closeView() { setView(null); switchButton.current?.focus(); }
  function dismiss() {
    const time = Date.now();
    if (away !== null) { setAway(null); return; }
    dismissReminder(staffId, time); setDismissed(time);
  }
  const reminder = dueReminder({ now, wanted, changed, dismissed });
  const waitingText = waiting === 0 ? t("No customers are waiting now.", "Hiện không có khách nào đang chờ.") : waiting === 1 ? t("1 customer is waiting.", "1 khách đang chờ.") : t(`${waiting} customers are waiting.`, `${waiting} khách đang chờ.`);
  const state = availabilityState(wanted, online, failed || stalled), StateIcon = STATE_ICONS[state];
  const status = { off: t("Away", "Vắng mặt"), connecting: t("Connecting…", "Đang kết nối…"), on: t("Available", "Sẵn sàng"), problem: t("Not connected", "Mất kết nối") }[state];
  const noticeText = away !== null
    ? t(`You were away for ${durationLabel(away, language)}.`, `Bạn đã vắng mặt ${durationLabel(away, language)}.`) + " " + (online ? t("Customers can see you again.", "Khách đã thấy bạn sẵn sàng trở lại.") : t("Reconnecting…", "Đang kết nối lại…"))
    : reminder === "start" ? t("It’s working hours and you’re still away.", "Đang trong giờ làm việc nhưng bạn vẫn vắng mặt.")
    : reminder === "end" ? t("Working hours have ended and you’re still available.", "Đã hết giờ làm việc nhưng bạn vẫn đang sẵn sàng.") : "";
  return <div className="staff-availability-root" ref={root}><div className="staff-availability" data-state={state}>
    <button ref={switchButton} type="button" role="switch" className="staff-availability-switch" aria-checked={wanted} aria-label={t("Available to chat", "Sẵn sàng trò chuyện")} aria-describedby={statusId} onClick={toggle}>
      <StateIcon className={state === "connecting" ? "spin" : undefined} size={18} aria-hidden="true"/>
      <span className="staff-availability-text"><strong>{t("Available to chat", "Sẵn sàng trò chuyện")}</strong><small id={statusId}>{status}</small></span>
      <i className="staff-availability-track" aria-hidden="true"/>
    </button>
    {state === "problem" && <button type="button" className="staff-availability-retry" aria-label={t("Retry chat connection", "Thử kết nối lại trò chuyện")} onClick={() => { setFailed(false); setRetry(value => value + 1); }}><RefreshCw size={15} aria-hidden="true"/><span>{t("Retry", "Thử lại")}</span></button>}
    <button type="button" className="staff-availability-more" aria-expanded={view === "panel"} aria-controls={view === "panel" ? panelId : undefined} aria-label={t("Live chat details", "Chi tiết trò chuyện trực tiếp")} onClick={() => setView(view === "panel" ? null : "panel")}><ChevronDown size={16} aria-hidden="true"/></button>
    <span className="sr-only" role="status">{status}</span></div>
    {view === "panel" && <StaffAvailabilityPanel id={panelId} state={state} waiting={waiting} longest={longest}/>}
    {view === "confirm" && <div className="staff-availability-popover" role="alertdialog" aria-labelledby={panelId + "-title"} aria-describedby={panelId + "-text"}>
      <strong id={panelId + "-title"}>{t("Go away anyway?", "Vẫn chuyển sang vắng mặt?")}</strong><p id={panelId + "-text"}>{waitingText}</p>
      <div className="staff-availability-actions"><button type="button" autoFocus className="button" onClick={closeView}>{t("Stay available", "Tiếp tục sẵn sàng")}</button><button type="button" className="button button-outline" onClick={() => { choose(false); switchButton.current?.focus(); }}>{t("Go away", "Vắng mặt")}</button></div>
    </div>}
    {!view && noticeText && <div className="staff-availability-popover staff-availability-notice">
      <p role="status">{noticeText}</p>
      <button type="button" className="staff-availability-dismiss" aria-label={t("Dismiss", "Bỏ qua")} onClick={dismiss}><X size={16} aria-hidden="true"/></button>
      {away === null && <button type="button" className="button" onClick={toggle}>{wanted ? t("Go away", "Vắng mặt") : t("Go available", "Chuyển sang sẵn sàng")}</button>}
    </div>}
  </div>;
}
