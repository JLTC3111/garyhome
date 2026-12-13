"use client";

import { ArrowRight, Check, LoaderCircle } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { useStudioText } from "./use-studio-text";

type Drag = { pointerId: number; startX: number; travel: number };
type Phase = "idle" | "sending" | "sent";
const sparks = [[21, -5], [30, -17], [39, -8], [37, 5], [27, 16], [16, 11]];

export function SlideToSend({ label, instruction, sentLabel, contextId, className = "", disabled, onSend }: {
  label: string;
  instruction: string;
  sentLabel?: string;
  contextId?: string;
  className?: string;
  disabled?: boolean;
  onSend: () => Promise<boolean>;
}) {
  const text = useStudioText();
  const hintId = useId();
  const [phase, setPhase] = useState<Phase>("idle");
  const button = useRef<HTMLButtonElement>(null);
  const travelArea = useRef<HTMLSpanElement>(null);
  const handle = useRef<HTMLSpanElement>(null);
  const drag = useRef<Drag | null>(null);
  const locked = useRef(false);
  const mounted = useRef(false);
  const unavailable = disabled || phase !== "idle";
  const status = phase === "sending" ? text("Sending email…") : phase === "sent" ? sentLabel ?? text("Email dispatch confirmed.") : "";

  const cancelDrag = useCallback(() => {
    const current = drag.current;
    const target = button.current;
    if (!current || !target) return;
    drag.current = null;
    delete target.dataset.dragging;
    target.style.removeProperty("--slide-send-offset");
    if (target.hasPointerCapture(current.pointerId)) target.releasePointerCapture(current.pointerId);
  }, []);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cancelDrag(); };
  }, [cancelDrag]);
  useEffect(() => { if (unavailable) cancelDrag(); }, [unavailable, cancelDrag]);
  useEffect(() => {
    if (phase !== "sent") return;
    const timer = window.setTimeout(() => { locked.current = false; setPhase("idle"); }, 1100);
    return () => window.clearTimeout(timer);
  }, [phase]);

  async function send() {
    if (unavailable || locked.current || button.current?.closest("[inert]")) return;
    locked.current = true;
    setPhase("sending");
    let sent = false;
    try { sent = await onSend(); }
    catch { /* The caller owns request error feedback. */ }
    if (!mounted.current) return;
    locked.current = sent;
    setPhase(sent ? "sent" : "idle");
  }

  function start(event: PointerEvent<HTMLButtonElement>) {
    if (unavailable || locked.current || drag.current || !event.isPrimary || event.button !== 0 ||
        !handle.current?.contains(event.target as Node) || !travelArea.current) return;
    const travel = travelArea.current.offsetWidth - handle.current.offsetWidth;
    if (travel <= 0) return;
    try { event.currentTarget.setPointerCapture(event.pointerId); }
    catch { return; }
    drag.current = { pointerId: event.pointerId, startX: event.clientX, travel };
    event.currentTarget.dataset.dragging = "";
  }

  function move(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    const offset = Math.min(current.travel, Math.max(0, event.clientX - current.startX));
    event.currentTarget.style.setProperty("--slide-send-offset", `${offset}px`);
  }

  function finish(event: PointerEvent<HTMLButtonElement>) {
    const current = drag.current;
    if (current?.pointerId !== event.pointerId) return;
    const { top, bottom } = event.currentTarget.getBoundingClientRect();
    const complete = event.clientX - current.startX >= current.travel * .92 && event.clientY >= top && event.clientY <= bottom;
    if (complete) void send();
    cancelDrag();
  }

  return <div className="slide-to-send-control">
    <button ref={button} type="button" className={`slide-to-send ${className}`.trim()} data-phase={phase}
      aria-label={status || label} aria-describedby={contextId ? `${hintId} ${contextId}` : hintId}
      aria-busy={phase === "sending" || undefined} aria-disabled={unavailable || undefined} disabled={disabled && phase === "idle"}
      onPointerDown={start} onPointerMove={move} onPointerUp={finish} onPointerCancel={cancelDrag}
      onLostPointerCapture={cancelDrag} onBlur={cancelDrag}
      onClick={event => { if (event.detail === 0 && !drag.current) void send(); }}
      onKeyDown={event => {
        if (event.key === "Escape" && drag.current) { event.preventDefault(); cancelDrag(); }
        if (event.repeat && (event.key === "Enter" || event.key === " ")) event.preventDefault();
      }}>
      <span className="slide-to-send-label" key={status || instruction} aria-hidden="true">{status || instruction}</span>
      <span className="slide-to-send-travel" ref={travelArea} aria-hidden="true">
        <span className="slide-to-send__handle" ref={handle}>
          {phase === "sending" ? <LoaderCircle className="spin" size={18}/> : phase === "sent" ? <Check size={19}/> : <ArrowRight size={20} strokeWidth={1.4}/>}
          {phase === "sent" && sparks.map(([x, y], index) => <i key={index} className="slide-to-send-spark"
            style={{ "--spark-x": `${x}px`, "--spark-y": `${y}px` } as CSSProperties}/>)}
        </span>
      </span>
    </button>
    <span className="sr-only" id={hintId}>{text("Slide right or press Enter or Space.")}</span>
    <span className="sr-only" role="status">{status}</span>
  </div>;
}
