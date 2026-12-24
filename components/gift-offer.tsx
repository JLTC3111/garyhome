"use client";

import dynamic from "next/dynamic";
import { useCallback, useState } from "react";
import { ArrowUpRight, X } from "lucide-react";
import { GiftBox } from "./gift-box";
import Link from "./localized-link";
import { useSite } from "./site-context";

const GiftFoldout = dynamic(() => import("./gift-foldout").catch(() => ({ default: ({ onUnavailable }: { onUnavailable: () => void }) => { queueMicrotask(onUnavailable); return null; } })), { ssr: false });

/** The gift anchored to the bottom-left corner of every public page. */
export function GiftOffer() {
  const { t } = useSite();
  const [round, setRound] = useState(0), [opened, setOpened] = useState(false), [flat, setFlat] = useState(false);
  const close = () => { setOpened(false); setRound(previous => previous + 1); };
  const unavailable = useCallback(() => setFlat(true), []);
  return <GiftBox key={round} autoFocus={round > 0} onOpen={() => setOpened(true)} label={t("Open your gift from Gary Home", "Mở quà tặng từ Gary Home")}>
    <article className="gift-card" role="dialog" aria-labelledby="gift-card-title" onKeyDown={event => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      close();
    }}>
      <button type="button" className="gift-card-close" aria-label={t("Close the card", "Đóng thiệp")} onClick={close}><X size={18} aria-hidden="true"/></button>
      {!flat && <div className="gift-card-stage">{opened && <GiftFoldout onUnavailable={unavailable}/>}</div>}
      <h2 id="gift-card-title"><strong>{t("30% off", "Giảm 30%")}</strong> <span>{t("our service fee", "phí dịch vụ")}</span></h2>
      <p>{t("Contact our team to use this offer and confirm how it applies to you.", "Liên hệ đội ngũ để sử dụng ưu đãi và xác nhận điều kiện áp dụng.")}</p>
      <Link className="button gift-card-contact" href="/contact" onClick={close}>{t("Contact us", "Liên hệ")}<ArrowUpRight size={17} aria-hidden="true"/></Link>
    </article>
  </GiftBox>;
}
