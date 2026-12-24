"use client";

// Adapted Fold Send button. See THIRD_PARTY_NOTICES.md.
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { m } from "motion/react";
import { useMotionPreference } from "../use-motion-preference";

const FOLD_MS = 480, UNFOLD_MS = 280, FLIGHT_MS = 570;
// Each shape is a page, a half fold and a finished plane with matching path commands.
const outlines = [
  "M4 12 Q2 11 4 10.4 L26 3.8 Q29 3 28 6 L21 28 Q20.4 30 19.3 28 L14 18 Q13.8 17.5 13.2 17.2 Z",
  "M4 11 Q2 10 4 10 L28 9 Q30 9 28 11 L9 23 Q7 24 8 22 L12 16 Q12.5 15 11 14.5 Z",
  "M4 9 Q2 7 5 7.4 L29 11 Q31 11.4 29 13 L9 27 Q7 28 8 26 L11 16 Q11.2 15.4 10.5 15 Z",
];
const creases = ["M14 18 L27.5 4.5", "M12 15 L28 10", "M11 15.5 L29 12"];
const wings = ["M14 18 L14 18 L14 18", "M12 15 L9 22 L15 18", "M11 15.5 L16 22 L17 14.5"];

type Phase = "idle" | "sending" | "flying";

/** Presentation only: the form still owns validation, the request and its result. */
export function useFoldSend() {
  const reduced = useMotionPreference();
  const [phase, setPhase] = useState<Phase>("idle"), [delay, setDelay] = useState(0);
  const started = useRef<number | null>(null), timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return {
    phase,
    delay,
    start() {
      if (reduced) return;
      started.current = performance.now();
      setPhase("sending");
    },
    cancel() {
      started.current = null;
      setPhase("idle");
    },
    /** Call only after the server confirms. Without motion, `landed` runs immediately. */
    fly(landed: () => void) {
      if (started.current === null) { landed(); return; }
      const wait = Math.max(0, FOLD_MS - (performance.now() - started.current));
      started.current = null;
      setDelay(wait);
      setPhase("flying");
      clearTimeout(timer.current);
      timer.current = setTimeout(() => { setPhase("idle"); landed(); }, wait + FLIGHT_MS);
    },
  };
}

export function FoldSendButton({ label, pendingLabel, busy, disabled, phase, delay }: {
  label: string; pendingLabel: string; busy: boolean; disabled: boolean; phase: Phase; delay: number;
}) {
  const reduced = useMotionPreference();
  // Hovering or tabbing to the button folds the page into a plane; leaving unfolds it.
  const [aimed, setAimed] = useState(false);
  const active = phase !== "idle", pending = busy || active, folded = active || aimed && !disabled && !reduced;
  // A disabled button may never report the pointer leaving, so start fresh after each request.
  if (pending && aimed) setAimed(false);
  const fold = (shapes: string[]) => ({
    initial: false as const,
    // null continues from the current shape, so quick hovers and a click mid-fold never jump.
    animate: { d: folded ? [null, shapes[1], shapes[2]] : shapes[0] },
    transition: { duration: reduced ? 0 : (folded ? FOLD_MS : UNFOLD_MS) / 1000, ease: "easeInOut" as const },
  });
  return <button type="submit" className="button fold-send" data-phase={phase} data-folded={folded || undefined} disabled={disabled || pending}
    onPointerEnter={event => { if (event.pointerType === "mouse") setAimed(true); }} onPointerLeave={() => setAimed(false)}
    onFocus={event => { if (event.currentTarget.matches(":focus-visible")) setAimed(true); }} onBlur={() => setAimed(false)}
    aria-busy={pending || undefined} aria-label={active ? pendingLabel : undefined}
    style={{ "--fold-send-delay": `${delay}ms` } as CSSProperties}>
    <span className="fold-send-tile" aria-hidden="true">
      {phase === "flying" && <svg className="fold-send-trail" viewBox="0 0 32 32" fill="none">
        <path pathLength={1} d="M2 23 Q45 22 86 -42"/><path pathLength={1} d="M-6 17 Q45 14 92 -90"/>
      </svg>}
      <svg className="fold-send-plane" viewBox="0 0 32 32" fill="none">
        <m.path {...fold(outlines)}/>
        <m.path {...fold(creases)}/>
        <m.path className="fold-send-wing" {...fold(wings)}/>
      </svg>
    </span>
    <span className="fold-send-label">{pending && !active ? pendingLabel : label}</span>
  </button>;
}
