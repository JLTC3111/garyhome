"use client";

import { useEffect, useRef, useState } from "react";
import { Lightbulb, LightbulbOff } from "lucide-react";
import { useSite } from "./site-context";
import { useMotionPreference } from "./use-motion-preference";
import { useHomeAppearance } from "./public-theme-provider";
import { mountPhoto } from "./home-seasonal-renderer";
import { NeonLogo } from "./neon-logo";

const observable = () => typeof IntersectionObserver !== "undefined" && typeof ResizeObserver !== "undefined";

export function HomePhotoSnow() {
  const reduced = useMotionPreference();
  const dark = useHomeAppearance().resolved === "dark";
  const { t } = useSite();
  const [lit, setLit] = useState(true);
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const label = useRef<HTMLSpanElement>(null);
  const controller = useRef<ReturnType<typeof mountPhoto>>(undefined);

  useEffect(() => {
    if (!observable() || !host.current || !canvas.current || !label.current) return;
    const instance = mountPhoto(host.current, canvas.current, label.current);
    controller.current = instance;
    return () => {
      controller.current = undefined;
      instance.destroy();
    };
  }, []);

  useEffect(() => {
    controller.current?.configure(dark, reduced, lit);
  }, [dark, reduced, lit]);

  const title = lit
    ? t("Off", "Tắt")
    : t("On", "Bật");
  return <div className="hero-photo hero-photo-snow" ref={host} data-neon={lit ? "on" : "off"}>
    <NeonLogo labelRef={label}/>
    <canvas ref={canvas} aria-hidden="true"/>
    <button type="button" className="hero-neon-toggle" aria-pressed={lit} title={title}
      aria-label={t("Merry Xmas neon glow", "Đèn neon Merry Xmas")}
      onClick={() => setLit(!lit)}>
      {lit ? <Lightbulb size={20} aria-hidden="true"/> : <LightbulbOff size={20} aria-hidden="true"/>}
    </button>
  </div>;
}
