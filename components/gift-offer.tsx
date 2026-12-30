"use client";

import dynamic from "next/dynamic";
import { useCallback, useEffect, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { GiftBox } from "./gift-box";
import Link from "./localized-link";
import { useSite } from "./site-context";
import { useFestiveMotion } from "./use-festive-motion";

const GiftFoldout = dynamic(() => import("./gift-foldout").catch(() => ({ default: ({ onUnavailable }: { onUnavailable: () => void }) => { queueMicrotask(onUnavailable); return null; } })), { ssr: false });

// The last day of the discount, in Hanoi. The card shows this date, and from the day after it says the offer has ended. Change it to run the offer again.
const OFFER_LAST_DAY = "2027-01-30";
const OFFER_ENDS = Date.parse(`${OFFER_LAST_DAY}T23:59:59.999+07:00`);

/** Turns true once the page has loaded and the browser has a quiet moment, or after 8 seconds at the latest. */
function useQuietPage() {
  const [quiet, setQuiet] = useState(false);
  useEffect(() => {
    const done = () => setQuiet(true);
    // Some browsers have no idle callback, so they get a short pause instead.
    const wait = () => { if (typeof requestIdleCallback === "function") requestIdleCallback(done, { timeout: 2000 }); else setTimeout(done, 300); };
    const limit = setTimeout(done, 8000);
    if (document.readyState === "complete") wait();
    else window.addEventListener("load", wait, { once: true });
    return () => { clearTimeout(limit); window.removeEventListener("load", wait); };
  }, []);
  return quiet;
}

/** The gift anchored to the bottom-left corner of every public page. It is one of the Xmas effects: it stays as long as they do, and their switch removes it. Its 3D library is large, so it lets the page finish first. */
export function GiftOffer() {
  const { enabled } = useFestiveMotion(), quiet = useQuietPage();
  return enabled && quiet ? <SeasonalGift/> : null;
}

function SeasonalGift() {
  const { t, language } = useSite();
  const lastDay = new Date(OFFER_ENDS).toLocaleDateString(language === "vi" ? "vi-VN" : "en-GB",
    { timeZone: "Asia/Ho_Chi_Minh", day: "numeric", month: language === "vi" ? "numeric" : "long", year: "numeric" });
  const [round, setRound] = useState(0), [opened, setOpened] = useState(false), [ended, setEnded] = useState(false), [flat, setFlat] = useState(false);
  const close = () => { setOpened(false); setRound(previous => previous + 1); };
  const unavailable = useCallback(() => setFlat(true), []);
  return <GiftBox key={round} autoFocus={round > 0} onOpen={() => { setEnded(Date.now() > OFFER_ENDS); setOpened(true); }} label={t("Open your gift from Gary Home", "Mở quà tặng từ Gary Home")}>
    <article className="gift-card" role="dialog" aria-labelledby="gift-card-title" onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
    }}>
      <button type="button" className="gift-card-close" aria-label={t("Close the card", "Đóng thiệp")} onClick={close}><X size={18} aria-hidden="true"/></button>
      {!flat && <div className="gift-card-stage">{opened && <GiftFoldout onUnavailable={unavailable}/>}</div>}
      <h2 id="gift-card-title"><strong>{t("30% off", "Giảm 30%")}</strong> <span>{t("our service fee", "phí dịch vụ")}</span></h2>
      <p><strong>{ended ? t("Offer ended", "Ưu đãi đã kết thúc ngày") : t("Offer ends", "Ưu đãi đến hết ngày")} <time dateTime={OFFER_LAST_DAY}>{lastDay}</time></strong></p>
      {!ended && <p>{t("Contact our team to use this offer and confirm how it applies to you.", "Liên hệ đội ngũ để sử dụng ưu đãi và xác nhận điều kiện áp dụng.")}</p>}
      <Link className="button gift-card-contact" href="/contact" onClick={close}>{t("Contact us", "Liên hệ")}<ArrowUpRight size={17} aria-hidden="true"/></Link>
    </article>
  </GiftBox>;
}
