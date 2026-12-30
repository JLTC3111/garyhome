"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { SlidersHorizontal, X, Sun, Moon, Clock } from "lucide-react";
import { usePathname } from "next/navigation";
import { isHomeTheme, isHomeThemePath } from "@/lib/public-theme";
import { HOME_FESTIVE_LIGHTS_ENABLED } from "@/lib/home-festive-lights";
import { unlocalizedPath } from "@/lib/localized-routes";
import { closeOnEscape, followMouse, openAfterRest } from "@/lib/studio-hover";
import { useHomeAppearance } from "./public-theme-provider";
import { useSite } from "./site-context";
import { CurrencySwitcher } from "./currency-switcher";
import RubberSegment from "./react-bits/rubber-segment";
import SquishSwitch from "./react-bits/squish-switch";
import { useFestiveMotion } from "./use-festive-motion";
import type { StudioNotificationControls } from "./studio-notifications";

function FestiveAnimations({ label }: { label: string }) {
  const { enabled, setEnabled } = useFestiveMotion();
  return <div className="site-preferences-festive">
    <span>{label}</span>
    <SquishSwitch label={label} checked={enabled} onChange={setEnabled} offLabel="" onLabel=""
      width={42} height={24} hoverScale={1}/>
  </div>;
}

const compactHeaderQuery = "(max-width: 1200px)";

export function SitePreferences({ onOpen, onOpenChange, hover = false, suspended = false, studio = false, triggerText, notifications }: {
  onOpen?: () => void; onOpenChange?: (open: boolean) => void; hover?: boolean; suspended?: boolean; studio?: boolean; triggerText?: string; notifications?: StudioNotificationControls;
}) {
  const { language, setLanguage, currency, t } = useSite();
  const { preference, setTheme } = useHomeAppearance();
  const pathname = usePathname();
  const showTheme = studio || isHomeThemePath(pathname);
  const showFestive = HOME_FESTIVE_LIGHTS_ENABLED && !studio && unlocalizedPath(pathname).replace(/\/+$/, "") === "";
  const [visibility, setVisibility] = useState<"closed" | "open" | "return-focus">("closed");
  const open = visibility === "open";
  const id = useId();
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const fromHover = useRef(false), hoverTimer = useRef<number | undefined>(undefined);
  const appearance = t("Appearance", "Giao diện");
  const label = notifications ? t("Language, appearance and notifications", "Ngôn ngữ, giao diện và thông báo")
    : studio ? t("Language and appearance", "Ngôn ngữ và giao diện") : showTheme ? t("Language, currency and appearance", "Ngôn ngữ, tiền tệ và giao diện") : t("Language and currency", "Ngôn ngữ và tiền tệ");
  const heading = studio ? t("Preferences", "Tùy chọn") : showTheme ? t("Website preferences", "Tùy chọn website") : t("Language & currency", "Ngôn ngữ & tiền tệ");
  const unread = notifications?.unread ?? 0;
  const unreadLabel = unread ? ` · ${t(`${unread} unread notifications`, `${unread} thông báo chưa đọc`)}` : "";
  const summary = `${label}: ${language === "vi" ? "Tiếng Việt" : "English"}${studio ? "" : `, ${currency}`}${unreadLabel}`;
  const dismissNotifications = notifications?.dismiss;
  const dismiss = useCallback((restoreFocus = false) => {
    setVisibility(restoreFocus ? "return-focus" : "closed");
    dismissNotifications?.();
  }, [dismissNotifications]);
  const close = () => dismiss(true);
  // Only the public site has a compact header. The staff portal keeps the same one at every width.
  const mouseHover = (event: ReactPointerEvent<HTMLDivElement>) => hover && event.pointerType === "mouse" && (studio || !window.matchMedia(compactHeaderQuery).matches);
  function openFromHover() {
    if (!open) fromHover.current = true;
    onOpen?.();
    setVisibility("open");
  }
  function enter(event: ReactPointerEvent<HTMLDivElement>) {
    if (!mouseHover(event)) return;
    window.clearTimeout(hoverTimer.current);
    if (!studio) openFromHover();
    else if (!open) openAfterRest(event, hoverTimer, root, openFromHover);
  }
  function leave(event: ReactPointerEvent<HTMLDivElement>) {
    if (!mouseHover(event)) return;
    const next = event.relatedTarget, { clientX: x, clientY: y } = event;
    if (next instanceof Node && root.current?.contains(next)) return;
    window.clearTimeout(hoverTimer.current);
    // While the page fades to another theme, the browser reports that the mouse left even if it is still here.
    const here = [trigger.current, panel.current].some(part => {
      const box = part?.getBoundingClientRect();
      return !!box && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
    });
    // In the staff portal, a choice made in the menu does not lose the keyboard focus when the menu closes.
    hoverTimer.current = window.setTimeout(() => dismiss(studio && !!panel.current?.contains(document.activeElement)), here ? 600 : 120);
  }

  useLayoutEffect(() => {
    if (visibility === "return-focus") trigger.current?.focus({ preventScroll: true });
  }, [visibility]);
  useLayoutEffect(() => { onOpenChange?.(open); }, [open, onOpenChange]);
  useLayoutEffect(() => {
    if (!suspended) return;
    window.clearTimeout(hoverTimer.current);
    if (open) dismiss();
  }, [dismiss, open, suspended]);
  useEffect(() => () => window.clearTimeout(hoverTimer.current), []);
  useEffect(() => studio && hover ? followMouse() : undefined, [hover, studio]);
  useEffect(() => studio && open ? closeOnEscape(root, dismiss) : undefined, [dismiss, open, studio]);

  useEffect(() => {
    if (!open) { fromHover.current = false; return; }
    if (!fromHover.current) panel.current?.querySelector<HTMLButtonElement>('button[aria-checked="true"]')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) dismiss(); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [dismiss, open]);

  return <div className={`${studio ? "site-preferences studio-preferences" : "site-preferences"}${hover && !studio ? " is-hoverable" : ""}`} ref={root} onPointerEnter={enter} onPointerLeave={leave} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismiss();
  }} onKeyDown={event => {
    if (!open || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }}>
    <button ref={trigger} type="button" className="site-preferences-trigger" title={studio && hover ? undefined : summary} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={summary} onClick={() => {
      if (studio) {
        window.clearTimeout(hoverTimer.current);
        // Hovering has already opened it. The click must not close it again.
        if (open && fromHover.current) { fromHover.current = false; return; }
      }
      if (open) dismiss();
      else { onOpen?.(); setVisibility("open"); }
    }}>
      <SlidersHorizontal size={21} aria-hidden="true"/>{triggerText && <span className="listing-tool-label">{triggerText}</span>}
      {unread > 0 && <span className="site-preferences-unread" aria-hidden="true"/>}
    </button>
    <div id={id} ref={panel} hidden={!open} inert={!open} className="site-preferences-panel" role={open ? "dialog" : undefined} aria-modal={open ? false : undefined} aria-label={label}>
      <div className="site-preferences-heading"><strong>{heading}</strong><button type="button" className="icon-button" aria-label={t("Close preferences", "Đóng tùy chọn")} onClick={close}><X size={17}/></button></div>
      <fieldset><legend>{t("Language", "Ngôn ngữ")}</legend><RubberSegment className="site-preferences-options" items={[{value:"en",label:"English",lang:"en"},{value:"vi",label:"Tiếng Việt",lang:"vi"}]} value={language} onChange={value => setLanguage(value === "vi" ? "vi" : "en")} aria-label={t("Language", "Ngôn ngữ")}/></fieldset>
      {!studio && <fieldset><legend>{t("Price currency", "Loại Tiền")}</legend><CurrencySwitcher/></fieldset>}
      {showTheme && <fieldset className="home-theme-preferences"><legend>{appearance}</legend><RubberSegment className="site-preferences-options home-theme-options" items={[
        {value:"light",label:t("Light","Sáng"),icon:<Sun size={15} aria-hidden="true"/>},
        {value:"dark",label:t("Dark","Tối"),icon:<Moon size={15} aria-hidden="true"/>},
        {value:"automatic",label:t("Auto","Tự động"),icon:<Clock size={15} aria-hidden="true"/>}
      ]} value={preference} onChange={value => {
        if (!isHomeTheme(value)) return;
        setTheme(value);
      }} aria-label={t("Color theme","Chế độ giao diện")}/>
        {open && showFestive && <FestiveAnimations label={t("Xmas effects", "Giáng Sinh")}/>}
        {!studio && <p className="home-theme-hint">{t("Dark: Hanoi after dark. Auto uses light from 6 AM to 6 PM local time.","Tối: Hà Nội về đêm. Tự động dùng giao diện sáng từ 6:00 đến 18:00 theo giờ địa phương.")}</p>}
      </fieldset>}
      {notifications?.render(close)}
    </div>
  </div>;
}
