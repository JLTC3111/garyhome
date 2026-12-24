"use client";
import { useEffect, useState } from "react";
import { useSite } from "./site-context";
import type { ChatAvailability } from "@/lib/home-chat";
import { readChatAvailability } from "./home-chat-api";
import type { AvailabilityState } from "@/lib/staff-availability";
import { durationLabel } from "@/lib/staff-inbox";

/** What customers see right now, who is waiting, and the working hours. */
export function StaffAvailabilityPanel({ id, state, waiting, longest }: { id: string; state: AvailabilityState; waiting: number; longest: number }) {
  const { t, language } = useSite();
  const [seen, setSeen] = useState<ChatAvailability | "failed" | null>(null);
  // Read again when this person's own state changes, as that can change what customers see.
  useEffect(() => {
    const controller = new AbortController();
    const load = () => readChatAvailability(controller.signal).then(setSeen, () => { if (!controller.signal.aborted) setSeen("failed"); });
    void load(); const timer = setInterval(() => void load(), 20_000);
    return () => { controller.abort(); clearInterval(timer); };
  }, [state]);
  const count = seen && seen !== "failed" ? Number(seen.available_count) : 0;
  const customers = !seen ? t("Checking…", "Đang kiểm tra…") : seen === "failed" ? t("Couldn’t check just now.", "Hiện chưa kiểm tra được.")
    : count > 0 ? t("“Staff available now”", "“Nhân viên đang trực tuyến”") + " · " + t(`${count} available`, `${count} người sẵn sàng`)
    : seen.within_hours ? t("“Staff currently away”", "“Nhân viên hiện đang bận”") : t("“Outside working hours”", "“Ngoài giờ làm việc”");
  return <div id={id} className="staff-availability-popover" role="group" aria-label={t("Live chat details", "Chi tiết trò chuyện trực tiếp")}><dl>
    <div><dt>{t("Customers see", "Khách đang thấy")}</dt><dd>{customers}</dd></div>
    <div><dt>{t("Waiting in live chat", "Đang chờ trò chuyện")}</dt><dd>{waiting ? `${waiting} · ${t("longest", "lâu nhất")} ${durationLabel(longest, language)}` : t("Nobody", "Không có ai")}</dd></div>
    <div><dt>{t("Working hours", "Giờ làm việc")}</dt><dd>{t("09:00–17:00 every day, Hanoi time", "09:00–17:00 hằng ngày, giờ Hà Nội")}</dd></div>
  </dl></div>;
}
