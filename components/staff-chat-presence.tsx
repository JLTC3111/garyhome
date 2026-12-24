"use client";
import { useEffect, useRef, useState } from "react";
import { MessageCircle, RefreshCw } from "lucide-react";
import { useSite } from "./site-context";
import { HOME_CHAT_SUPPORT_TOPIC } from "@/lib/home-chat";
import { listenHomeChat } from "@/lib/home-chat-realtime";

/** Lives in the Studio header, so staff stay available while they work in other tabs. */
export function StaffChatPresence({ watching = true }: { /** Poll as a fallback while the inbox is on screen. */ watching?: boolean }) {
  const { t, client, editorTask, refreshEnquiryInbox } = useSite();
  const [wanted, setWanted] = useState(false), [connected, setConnected] = useState(false), [online, setOnline] = useState(false), [failed, setFailed] = useState(false), [retry,setRetry]=useState(0);
  const session = useRef<string | null>(null), writes = useRef<Promise<unknown>>(Promise.resolve());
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
    if (!wanted || !connected) { setOnline(false); return; }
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
      try { await advertise(true); if (active) { setOnline(true); setFailed(false); } }
      catch { if (active) { setOnline(false); setFailed(true); } }
      finally { pending = false; }
    }
    void heartbeat(); const timer = setInterval(() => void heartbeat(), 18000);
    return () => { active = false; clearInterval(timer); void advertise(false).catch(() => {}); };
  }, [wanted, connected, editorTask]);
  return <div className="staff-chat-presence">
    <span className="home-chat-availability" data-online={online} role="status"><i aria-hidden="true"/>{online ? t("Available for live chat", "Đang trực tuyến") : wanted ? failed ? t("Availability not confirmed", "Chưa xác nhận trạng thái") : connected ? t("Going online…", "Đang kết nối…") : t("Waiting for live connection", "Đang chờ kết nối trực tiếp") : t("Chat availability off", "Đang ngoại tuyến")}</span>
    <button type="button" className="button button-outline" aria-pressed={wanted} data-online={online} aria-label={wanted?t("Go offline for live chat","Chuyển trò chuyện sang ngoại tuyến"):t("Go online for live chat","Chuyển trò chuyện sang trực tuyến")} title={wanted?t("Go offline","Chuyển ngoại tuyến"):t("Go online","Chuyển trực tuyến")} onClick={()=>{setFailed(false);setWanted(value=>!value);}}><MessageCircle size={16} aria-hidden="true"/><span>{wanted?t("Go offline","Chuyển ngoại tuyến"):t("Go online","Chuyển trực tuyến")}</span></button>
    {wanted&&!connected&&<button type="button" className="icon-button" aria-label={t("Retry connection","Kết nối lại")} title={t("Retry connection","Kết nối lại")} onClick={()=>setRetry(value=>value+1)}><RefreshCw size={16}/></button>}
  </div>;
}
