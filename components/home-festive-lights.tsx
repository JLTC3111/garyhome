"use client";

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { useMotionPreference } from "./use-motion-preference";
import { useHomeAppearance } from "./public-theme-provider";
import { lightProfile } from "./home-snow";
import { bulbOpacity, bulbPower, cableOpacity, strandTiming, StrandSequence } from "./string-lights/sequence";
import type { StringLightsStatus } from "./string-lights/string-lights";

const colors = ["#ffb35c", "#e85842", "#67b997", "#78b6ff"];
const subscribe = (notify: () => void) => {
  window.addEventListener("resize", notify, { passive: true });
  return () => window.removeEventListener("resize", notify);
};
// Subscribe to density changes only, not every resize pixel.
const readWidth = () => {
  const width = window.innerWidth;
  return [369, 469, 680, 849, 1100].find(max => width <= max) ?? 1440;
};
const serverWidth = () => 1440;

function FallbackLights({ count, sequence }: { count: number; sequence: StrandSequence }) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const stage = host.current;
    if (!stage) return;
    const style = stage.style;
    const bulbs = stage.querySelectorAll("span");
    const timing = strandTiming(count);
    let frame = 0;
    let visible = typeof IntersectionObserver === "undefined";
    function draw(now: number) {
      frame = 0;
      const elapsed = sequence.progress(now) * timing.total;
      style.setProperty("--fallback-cable-opacity", String(cableOpacity(timing, elapsed)));
      bulbs.forEach((bulb, i) => {
        bulb.style.opacity = String(bulbOpacity(timing, elapsed, i));
        bulb.style.setProperty("--fallback-bulb-power", String(bulbPower(timing, elapsed, i)));
      });
      if (sequence.remaining(now) > 0) wake();
    }
    function wake() {
      if (visible && !document.hidden && !frame) frame = requestAnimationFrame(draw);
    }
    function visibility() {
      if (visible && !document.hidden) wake();
      else {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    }
    const observer = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      visibility();
    });
    observer?.observe(stage);
    const unsubscribe = sequence.subscribe(wake);
    document.addEventListener("visibilitychange", visibility);
    wake();
    return () => {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      unsubscribe();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [count, sequence]);
  return <div ref={host} className="hero-string-lights hero-string-lights-fallback" aria-hidden="true">
    {Array.from({ length: count }, (_, i) => {
      const position = (i + 1) / (count + 1);
      const dip = Math.sqrt(1 - (2 * position - 1) ** 2);
      return <span key={i} style={{
        left: `${position * 100}%`,
        top: `calc(6px + var(--fallback-lights-dip) * ${dip})`,
        "--fallback-bulb-color": colors[i % colors.length],
      } as CSSProperties}/>;
    })}
  </div>;
}

export default function HomeFestiveLights({ enabled, retainStrand }: {
  enabled: boolean;
  retainStrand: (retain: boolean) => void;
}) {
  const reduced = useMotionPreference();
  const { resolved } = useHomeAppearance();
  const profile = lightProfile(useSyncExternalStore(subscribe, readWidth, serverWidth));
  const [count, setCount] = useState(profile.count);
  const [sequence] = useState(() => new StrandSequence());
  const [status, setStatus] = useState<StringLightsStatus | "loading">("loading");
  const [Lights, setLights] = useState<typeof import("./string-lights/string-lights").default>();
  const [dock, setDock] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    setDock(document.querySelector<HTMLElement>("header.rental-site-header"));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void import("./string-lights/string-lights").then(
      ({ default: StringLights }) => {
        if (!cancelled) setLights(() => StringLights);
      },
      () => { if (!cancelled) setStatus("unavailable"); },
    );
    return () => { cancelled = true; };
  }, []);

  useLayoutEffect(() => {
    if (enabled) retainStrand(true);
    const now = performance.now();
    sequence.move(enabled && status !== "loading", strandTiming(count).total, now, reduced);

    // Keep existing bulb indices throughout a transition. The stage can
    // resize, but the new density is applied only at an endpoint.
    if (enabled && count === profile.count) return;
    function atRest() {
      if (enabled) setCount(profile.count);
      else if (sequence.target === 0) retainStrand(false);
    }
    const remaining = sequence.remaining(now);
    if (remaining === 0) {
      atRest();
      return;
    }
    const timeout = window.setTimeout(atRest, Math.ceil(remaining));
    return () => window.clearTimeout(timeout);
  }, [enabled, status, count, profile.count, reduced, sequence, retainStrand]);

  if (!dock) return null;
  // The header is sticky, so the canvas stays over the upper fern while the page scrolls.
  return createPortal(<>
    {Lights && status !== "unavailable" && <Lights
      {...profile}
      count={count}
      colors={colors}
      sequence={sequence}
      intro={false}
      theme={resolved}
      className="hero-string-lights"
      animationEnabled={!reduced}
      animationSeconds={0}
      landing
      onStatus={setStatus}
    />}
    {(status === "lost" || status === "unavailable") && <FallbackLights count={count} sequence={sequence}/>}
  </>, dock);
}
