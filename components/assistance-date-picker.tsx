"use client";

import { useId, useRef, useState, type RefObject } from "react";
import { CalendarDays, LoaderCircle } from "lucide-react";
import { hanoiToday } from "@/lib/submissions";
import { useSite } from "./site-context";
import type { AssistanceCalendar } from "./assistance-calendar";

export function AssistanceDatePicker({ triggerRef, invalid, onSelect }: { triggerRef: RefObject<HTMLButtonElement | null>; invalid: boolean; onSelect: ()=>void }) {
  const { language, t } = useSite();
  const labelId = useId(), calendarId = useId();
  const [value, setValue] = useState("");
  const [open, setOpen] = useState(false), [failed, setFailed] = useState(false);
  const [Calendar, setCalendar] = useState<typeof AssistanceCalendar>();
  const requested = useRef(false);
  const label = t("When did they help?", "Bạn được hỗ trợ ngày nào?");
  const dateLabel = value
    ? new Intl.DateTimeFormat(language==="vi"?"vi-VN":"en-US", { dateStyle:"medium", timeZone:"Asia/Ho_Chi_Minh" }).format(new Date(value+"T12:00:00+07:00"))
    : t("Choose a date", "Chọn ngày");
  // Every listing page has this form and few visitors fill it in, so the calendar
  // downloads when someone reaches for the date.
  function prepare() {
    if (requested.current) return;
    requested.current = true;
    void import("./assistance-calendar").then(loaded=>setCalendar(()=>loaded.AssistanceCalendar), ()=>setFailed(true));
  }
  function choose(next: string) { setValue(next); onSelect(); }

  if (failed) return <label className="assistance-date-field">{label}
    <input type="date" name="helped_on" min="2000-01-01" max={hanoiToday()} value={value} onChange={event=>choose(event.target.value)}/>
  </label>;
  return <div className="assistance-date-field">
    <span id={labelId}>{label}</span>
    <input type="hidden" name="helped_on" value={value}/>
    <button ref={triggerRef} type="button" className="assistance-date-trigger"
      aria-haspopup="dialog" aria-expanded={open} aria-controls={open&&Calendar?calendarId:undefined} aria-busy={open&&!Calendar||undefined}
      aria-invalid={invalid||undefined} aria-label={`${label} ${dateLabel}`}
      onPointerEnter={prepare} onFocus={prepare} onClick={()=>{prepare();setOpen(!open);}}>
      {open&&!Calendar?<LoaderCircle size={18} className="spin" aria-hidden="true"/>:<CalendarDays size={18} aria-hidden="true"/>}{dateLabel}
    </button>
    {Calendar&&<Calendar id={calendarId} labelId={labelId} trigger={triggerRef} open={open} onOpenChange={setOpen} value={value} onChoose={choose}/>}
  </div>;
}
