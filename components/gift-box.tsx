"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Gift } from "lucide-react";
import type { GiftScene } from "./gift-scene";

const clamp = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => { const v = clamp(value); return v * v * (3 - 2 * v); };
const rise = (value: number) => {
  const v = clamp(value), base = v * v * v * (v * (v * 6 - 15) + 10);
  return base + (v > 0.62 ? 0.045 * Math.sin(Math.PI * (v - 0.62) / 0.38) : 0);
};
// The box is on every page, so it sways briefly and then rests instead of rendering forever.
const SWAY_SECONDS = 6;

type Engine = { open: () => void; wake: () => void };

/** A 3D gift that opens once to reveal its children. Remount it to wrap the gift again. */
export function GiftBox({ children, label, onOpen, autoFocus = false, boxColor = "#c8102e", ribbonColor = "#f5c518" }:
  { children: ReactNode; label: string; onOpen?: () => void; autoFocus?: boolean; boxColor?: string; ribbonColor?: string }) {
  const host = useRef<HTMLDivElement>(null), content = useRef<HTMLDivElement>(null), button = useRef<HTMLButtonElement>(null);
  const engine = useRef<Engine | null>(null);
  const [phase, setPhase] = useState<"closed" | "opening" | "open">("closed");
  const [flat, setFlat] = useState(false);

  useEffect(() => { if (autoFocus) button.current?.focus({ preventScroll: true }); }, [autoFocus]);
  useEffect(() => {
    const area = host.current, card = content.current, trigger = button.current;
    if (!area || !card || !trigger) return;
    let gift: GiftScene | null = null, canvas: HTMLCanvasElement | null = null;
    let state: "closed" | "opening" | "open" = "closed";
    let frame = 0, last = 0, idleTime = 0, sway = SWAY_SECONDS, openTime = 0, disposed = false;
    let times = { pop: 0, end: 0 };
    const reduced = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

    const release = () => {
      cancelAnimationFrame(frame);
      frame = 0;
      gift?.dispose();
      gift = null;
      canvas?.remove();
      canvas = null;
    };
    const finish = () => {
      state = "open";
      setPhase("open");
      card.style.opacity = "";
      card.style.transform = "";
      release();
      // The opening button is about to unmount, so hand its focus to the card.
      card.inert = false;
      card.focus({ preventScroll: true });
    };
    const loop = (now: number) => {
      frame = 0;
      if (!gift || !canvas) return;
      const elapsed = last ? Math.min(0.034, (now - last) / 1000) : 0;
      last = now;
      if (state === "closed") {
        idleTime += elapsed;
        sway -= elapsed;
        gift.idle(idleTime);
        if (sway <= 0) return;
      } else {
        openTime += elapsed;
        if (openTime >= times.end) { finish(); return; }
        gift.opening(openTime);
        const shown = openTime - times.pop - 0.12;
        card.style.opacity = smooth(shown / 0.255).toFixed(3);
        card.style.transform = `scale(${(0.08 + 0.92 * rise(shown / 0.85)).toFixed(4)})`;
        canvas.style.opacity = (1 - smooth((openTime - times.pop - 0.75) / 0.3)).toFixed(3);
      }
      frame = requestAnimationFrame(loop);
    };
    const start = () => {
      if (frame || !gift) return;
      last = 0;
      frame = requestAnimationFrame(loop);
    };
    const layout = () => {
      if (!gift || !canvas || state !== "closed") return;
      gift.resize(Math.max(1, canvas.clientWidth), Math.max(1, canvas.clientHeight), Math.max(1, trigger.offsetWidth));
      gift.idle(idleTime);
    };
    const load = async () => {
      try {
        const { createGiftScene, GIFT_TIMES } = await import("./gift-scene");
        if (disposed || state !== "closed") return;
        times = GIFT_TIMES;
        canvas = document.createElement("canvas");
        canvas.className = "gift-box-canvas";
        canvas.setAttribute("aria-hidden", "true");
        gift = createGiftScene(canvas, { boxColor, ribbonColor });
        area.appendChild(canvas);
        layout();
        if (!reduced()) start();
      } catch {
        if (!disposed && state === "closed") { release(); setFlat(true); }
      }
    };

    engine.current = {
      open() {
        if (state !== "closed") return;
        if (!gift || reduced()) { finish(); return; }
        state = "opening";
        setPhase("opening");
        start();
      },
      wake() {
        if (state !== "closed" || reduced()) return;
        sway = Math.max(sway, SWAY_SECONDS / 2);
        start();
      },
    };
    const resize = new ResizeObserver(layout);
    resize.observe(trigger);
    void load();
    return () => {
      disposed = true;
      engine.current = null;
      resize.disconnect();
      release();
    };
  }, [boxColor, ribbonColor]);

  return <div ref={host} className="gift-box" data-phase={phase}>
    <div ref={content} className="gift-box-content" tabIndex={-1} inert={phase !== "open"}>{children}</div>
    {phase === "closed" && <button ref={button} type="button" className="gift-box-open" aria-label={label} title={label}
      onPointerEnter={() => engine.current?.wake()} onFocus={() => engine.current?.wake()} onClick={() => { onOpen?.(); engine.current?.open(); }}>
      {flat && <Gift size={44} aria-hidden="true"/>}
    </button>}
  </div>;
}
