"use client";

import { useEffect, useState, useSyncExternalStore, type CSSProperties } from "react";
import { useHomeAppearance } from "./public-theme-provider";
import { STRING_LIGHTS_DEFAULTS } from "./string-lights/settings";
import type { StringLightsStatus } from "./string-lights/string-lights";
import { useFestiveMotion } from "./use-festive-motion";

const HOME_LIGHTS = {
  colors: ["#ffb35c", "#e85842", "#67b997", "#78b6ff"],
  bulbSize: 26,
  depth: 0.32,
  mobile: { count: 8, bulbSize: 18 },
  animationSeconds: 10,
};

const mobileQuery = "(max-width: 680px)";
function subscribeMobile(listener: () => void) {
  const media = window.matchMedia(mobileQuery);
  media.addEventListener("change", listener);
  return () => media.removeEventListener("change", listener);
}
const readMobile = () => window.matchMedia(mobileQuery).matches;
const serverFalse = () => false;

function StaticLights({ count, lit }: { count: number; lit: boolean }) {
  return <div className="hero-string-lights hero-string-lights-fallback" data-lit={lit} aria-hidden="true">
    {Array.from({ length: count }, (_, i) => {
      const position = (i + 1) / (count + 1);
      const dip = Math.sqrt(1 - (2 * position - 1) ** 2);
      return <span key={i} style={{
        left: `${position * 100}%`,
        top: `calc(6px + var(--fallback-lights-dip) * ${dip})`,
        "--fallback-bulb-color": HOME_LIGHTS.colors[i % HOME_LIGHTS.colors.length],
      } as CSSProperties}/>;
    })}
  </div>;
}

export default function HomeFestiveLights() {
  const { resolved } = useHomeAppearance();
  const mobile = useSyncExternalStore(subscribeMobile, readMobile, serverFalse);
  const { reduced, enabled } = useFestiveMotion();
  const [status, setStatus] = useState<StringLightsStatus | "loading">("loading");
  const [strand, setStrand] = useState<{ Lights: typeof import("./string-lights/string-lights").default; count: number }>();

  useEffect(() => {
    let cancelled = false;
    let cancelIdle: (() => void) | undefined;
    function load() {
      void import("./string-lights/string-lights").then(
        ({ default: Lights }) => {
          if (!cancelled) setStrand({ Lights, count: readMobile() ? HOME_LIGHTS.mobile.count : STRING_LIGHTS_DEFAULTS.count });
        },
        () => { if (!cancelled) setStatus("unavailable"); },
      );
    }
    function schedule() {
      if (typeof window.requestIdleCallback === "function") {
        const handle = window.requestIdleCallback(load, { timeout: 1500 });
        cancelIdle = () => window.cancelIdleCallback(handle);
      } else {
        const handle = window.setTimeout(load, 200);
        cancelIdle = () => window.clearTimeout(handle);
      }
    }
    if (document.readyState === "complete") schedule();
    else window.addEventListener("load", schedule, { once: true });
    return () => {
      cancelled = true;
      window.removeEventListener("load", schedule);
      cancelIdle?.();
    };
  }, []);

  const profile = mobile ? HOME_LIGHTS.mobile : undefined;
  const count = strand?.count ?? profile?.count ?? STRING_LIGHTS_DEFAULTS.count;
  const Lights = strand?.Lights;
  return <>
    {Lights && status !== "unavailable" && <Lights
      colors={HOME_LIGHTS.colors}
      count={count}
      bulbSize={profile?.bulbSize ?? HOME_LIGHTS.bulbSize}
      depth={HOME_LIGHTS.depth}
      intro={reduced ? false : undefined}
      theme={resolved}
      className="hero-string-lights"
      lit={enabled}
      animationEnabled={!reduced}
      animationSeconds={HOME_LIGHTS.animationSeconds}
      landing
      mobile={mobile}
      onStatus={setStatus}
    />}
    {(status === "lost" || status === "unavailable") && <StaticLights count={count} lit={enabled}/>}
  </>;
}
