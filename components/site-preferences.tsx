"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { Clock, Coins, Globe2, Monitor, Moon, SlidersHorizontal, Sun, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { isHomeTheme, isHomeThemePath } from "@/lib/public-theme";
import { useHomeAppearance } from "./public-theme-provider";
import { useSite } from "./site-context";
import { CurrencySwitcher } from "./currency-switcher";
import RubberSegment from "./react-bits/rubber-segment";
import type { StudioNotificationControls } from "./studio-notifications";

export function SitePreferences({ onOpen, studio = false, triggerText, notifications }: {
  onOpen?: () => void; studio?: boolean; triggerText?: string; notifications?: StudioNotificationControls;
}) {
  const { language, setLanguage, currency, t } = useSite();
  const { preference, setTheme } = useHomeAppearance();
  const pathname = usePathname();
  const showTheme = studio || isHomeThemePath(pathname);
  const [visibility, setVisibility] = useState<"closed" | "open" | "return-focus">("closed");
  const open = visibility === "open";
  const id = useId();
  const root = useRef<HTMLDivElement>(null), trigger = useRef<HTMLButtonElement>(null), panel = useRef<HTMLDivElement>(null);
  const appearance = t("Appearance", "Giao diện");
  const label = notifications ? t("Language, appearance and notifications", "Ngôn ngữ, giao diện và thông báo")
    : studio ? t("Language and appearance", "Ngôn ngữ và giao diện") : showTheme ? t("Language, currency and appearance", "Ngôn ngữ, tiền tệ và giao diện") : t("Language and currency", "Ngôn ngữ và tiền tệ");
  const heading = studio ? t("Preferences", "Tùy chọn") : t("Website preferences", "Tùy chọn website");
  const appearanceOptions = [
    {value:"light",label:t("Light","Sáng"),icon:<Sun size={16} aria-hidden="true"/>},
    {value:"dark",label:t("Dark","Tối"),icon:<Moon size={16} aria-hidden="true"/>},
    {value:"system",label:t("System","Hệ thống"),icon:<Monitor size={16} aria-hidden="true"/>},
    {value:"automatic",label:t("Automatic","Tự động"),icon:<Clock size={16} aria-hidden="true"/>},
  ];
  const changeTheme = (value: string) => { if (isHomeTheme(value)) setTheme(value); };
  const themeHint = preference === "automatic"
    ? t("Uses light appearance from 6 AM to 6 PM local time.", "Dùng giao diện sáng từ 6:00 đến 18:00 theo giờ địa phương.")
    : preference === "system" ? t("Follows your device appearance settings.", "Theo cài đặt giao diện của thiết bị.")
    : preference === "light" ? t("Always uses light appearance.", "Luôn dùng giao diện sáng.") : t("Always uses dark appearance.", "Luôn dùng giao diện tối.");
  const unread = notifications?.unread ?? 0;
  const unreadLabel = unread ? ` · ${t(`${unread} unread notifications`, `${unread} thông báo chưa đọc`)}` : "";
  const summary = `${label}: ${language === "vi" ? "Tiếng Việt" : "English"}${studio ? "" : `, ${currency}`}${unreadLabel}`;
  const dismissNotifications = notifications?.dismiss;
  const dismiss = useCallback((restoreFocus = false) => {
    setVisibility(restoreFocus ? "return-focus" : "closed");
    dismissNotifications?.();
  }, [dismissNotifications]);
  const close = () => dismiss(true);

  useLayoutEffect(() => {
    if (visibility === "return-focus") trigger.current?.focus({ preventScroll: true });
  }, [visibility]);

  useLayoutEffect(() => {
    if (!open || studio) return;
    const header = root.current?.closest(".rental-site-header"), popover = panel.current;
    if (!header || !popover) return;
    const viewport = window.visualViewport;
    const fit = () => {
      const bottom = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
      popover.style.setProperty("--preferences-room", `${bottom - header.getBoundingClientRect().bottom}px`);
    };
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(fit) : undefined;
    observer?.observe(header);
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    window.addEventListener("resize", fit);
    fit();
    return () => {
      observer?.disconnect();
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      window.removeEventListener("resize", fit);
    };
  }, [open, studio]);

  useEffect(() => {
    if (!open) return;
    panel.current?.querySelector<HTMLButtonElement>('button[aria-checked="true"]')?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) dismiss(); };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [dismiss, open]);

  return <div className={studio ? "site-preferences studio-preferences" : "site-preferences"} ref={root} onBlur={event => {
    if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) dismiss();
  }} onKeyDown={event => {
    if (!open || event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    close();
  }}>
    <button ref={trigger} type="button" className="site-preferences-trigger" title={summary} aria-haspopup="dialog" aria-expanded={open} aria-controls={open ? id : undefined} aria-label={summary} onClick={() => {
      if (open) dismiss();
      else { onOpen?.(); setVisibility("open"); }
    }}>
      {studio ? <Globe2 size={21} aria-hidden="true"/> : <SlidersHorizontal size={21} aria-hidden="true"/>}{triggerText && <span className="listing-tool-label">{triggerText}</span>}
      {unread > 0 && <span className="site-preferences-unread" aria-hidden="true"/>}
    </button>
    <div id={id} ref={panel} hidden={!open} inert={!open} className="site-preferences-panel" role={open ? "dialog" : undefined} aria-modal={open ? false : undefined} aria-label={label}>
      <div className="site-preferences-heading"><strong>{heading}</strong><button type="button" className="icon-button" aria-label={t("Close preferences", "Đóng tùy chọn")} onClick={close}><X size={17}/></button></div>
      <fieldset className="site-preferences-choice"><legend>{t("Language", "Ngôn ngữ")}</legend><div className="site-preferences-row">
        <span className="site-preferences-mobile-label" aria-hidden="true"><Globe2 size={16}/>{t("Language", "Ngôn ngữ")}</span>
        <RubberSegment className="site-preferences-options" items={[
          {value:"en",label:<><span className="preferences-full-language">English</span><span className="preferences-short-language">EN</span></>,lang:"en"},
          {value:"vi",label:<><span className="preferences-full-language">Tiếng Việt</span><span className="preferences-short-language">VI</span></>,lang:"vi"},
        ]} value={language} onChange={value => setLanguage(value === "vi" ? "vi" : "en")} aria-label={t("Language", "Ngôn ngữ")}/>
      </div></fieldset>
      {!studio && <fieldset className="site-preferences-choice"><legend>{t("Price currency", "Loại Tiền")}</legend><div className="site-preferences-row">
        <span className="site-preferences-mobile-label" aria-hidden="true"><Coins size={16}/>{t("Currency", "Tiền tệ")}</span><CurrencySwitcher/>
      </div></fieldset>}
      {showTheme && <fieldset className="home-theme-preferences"><legend>{appearance}</legend>
        <RubberSegment className="site-preferences-options home-theme-options" items={appearanceOptions} value={preference} onChange={changeTheme} aria-label={t("Color theme","Chế độ giao diện")}/>
        {!studio && <><div className="site-preferences-appearance-grid" role="group" aria-label={appearance}>
          {appearanceOptions.map(option => <button type="button" key={option.value} aria-pressed={preference === option.value} onClick={() => changeTheme(option.value)}>{option.icon}{option.label}</button>)}
        </div><p className="home-theme-hint">{themeHint}</p></>}
      </fieldset>}
      {notifications?.render(close)}
    </div>
  </div>;
}
