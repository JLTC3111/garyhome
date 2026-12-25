"use client";

import { useRef, type RefObject } from "react";
import { TZDate } from "react-day-picker";
import { enUS, vi } from "react-day-picker/locale";
import { Calendar } from "./ui/calendar";
import { Popover, PopoverAnchor, PopoverContent } from "./ui/popover";
import { hanoiToday, validHelpDate } from "@/lib/submissions";
import { useSite } from "./site-context";

const zone = "Asia/Ho_Chi_Minh";
const minimum = "2000-01-01";
function calendarDate(value: string) {
  const [year, month, day] = value.split("-").map(Number);
  return new TZDate(year, month - 1, day, 12, zone);
}
function dateValue(date: Date) {
  const zoned = new TZDate(date, zone);
  return [zoned.getFullYear(), zoned.getMonth()+1, zoned.getDate()].map(value=>String(value).padStart(2,"0")).join("-");
}

/** The calendar behind AssistanceDatePicker's button, which stays in the form and is never remounted. */
export function AssistanceCalendar({ id, labelId, trigger, open, onOpenChange, value, onChoose }: {
  id: string; labelId: string; trigger: RefObject<HTMLButtonElement | null>; open: boolean;
  onOpenChange: (open: boolean)=>void; value: string; onChoose: (value: string)=>void;
}) {
  const { language, t } = useSite();
  const leftForPage = useRef(false);
  const today = calendarDate(hanoiToday()), start = calendarDate(minimum);
  const selected = value ? calendarDate(value) : undefined;
  const dateFormat = new Intl.DateTimeFormat(language==="vi"?"vi-VN":"en-US", { dateStyle:"medium", timeZone:zone });

  return <Popover open={open} onOpenChange={onOpenChange}>
    <PopoverAnchor virtualRef={trigger as RefObject<HTMLButtonElement>}/>
    <PopoverContent id={id} className="assistance-date-popover" aria-labelledby={labelId} align="start"
      collisionPadding={12} onOpenAutoFocus={event=>{event.preventDefault();leftForPage.current=false;}}
      onCloseAutoFocus={event=>{
        // The button is not a Radix trigger, so return the focus to it here.
        event.preventDefault();
        if(!leftForPage.current)trigger.current?.focus();
      }}
      onInteractOutside={event=>{
        const target=event.target;
        if(target instanceof Element&&(trigger.current?.contains(target)||target.closest(".language-toggle, .site-preferences")))event.preventDefault();
        else leftForPage.current=true;
      }}>
      <Calendar mode="single" required autoFocus locale={language==="vi"?vi:enUS} timeZone={zone} weekStartsOn={1}
        selected={selected} defaultMonth={selected||today} today={today} startMonth={start} endMonth={today}
        captionLayout="dropdown" showOutsideDays={false} disabled={[{before:start},{after:today}]}
        formatters={{formatMonthDropdown:date=>new Intl.DateTimeFormat(language==="vi"?"vi-VN":"en-US",{month:"long",timeZone:zone}).format(date)}}
        labels={{
          labelNav:()=>t("Calendar navigation","Điều hướng lịch"),
          labelPrevious:()=>t("Previous month","Tháng trước"),
          labelNext:()=>t("Next month","Tháng sau"),
          labelMonthDropdown:()=>t("Choose month","Chọn tháng"),
          labelYearDropdown:()=>t("Choose year","Chọn năm"),
          labelDayButton:(date, modifiers)=>[
            dateFormat.format(date),
            modifiers.today&&t("Today","Hôm nay"),
            modifiers.selected&&t("Selected","Đã chọn"),
          ].filter(Boolean).join(", "),
        }}
        onSelect={date=>{
          const next=dateValue(date);
          if(validHelpDate(next)){onChoose(next);onOpenChange(false);}
        }}/>
    </PopoverContent>
  </Popover>;
}
