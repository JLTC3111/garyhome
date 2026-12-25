"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowUpRight, Bug, Lightbulb, MessageSquareText, Star, X } from "lucide-react";
import Link from "./localized-link";
import { CustomerSubmissionForm } from "./customer-submission-form";
import { useSite } from "./site-context";
import RubberSegment from "./react-bits/rubber-segment";

// The drawer docks left: live chat and the WhatsApp/Zalo links own the right edge.
const FLAP = 40, TIP = 16, FILLET = 18, RADIUS = 20, GAP = 12, MARGIN = 12, WIDTH = 400;
// Hovering must last a moment, so a pointer crossing the tab does not open the drawer.
const HOVER_DELAY = 120, SETTLE = 600;
const STIFFNESS = 290, DAMPING = 27, KAPPA = 0.5523;

type Box = { width: number; height: number; limit: number; flap: number; top: number };
type Drag = { id: number; start: number; origin: number; moved: boolean; last: number; time: number; velocity: number };

const rubber = (distance: number) => (distance * 26) / (distance + 26);
const band = (value: number, max: number) => value < 0 ? -rubber(-value) : value > max ? max + rubber(value - max) : value;

/** One outline for the panel and the tab on its right edge. */
function outline(box: Box) {
  const total = FLAP + box.width;
  const top = Math.round((box.height - box.flap) / 2), bottom = top + box.flap;
  const fillet = Math.max(0, Math.min(FILLET, top, box.height - bottom));
  const inner = Math.max(0, Math.min(RADIUS, top - fillet));
  const outer = Math.min(RADIUS, box.height / 2);
  const tip = Math.max(0, Math.min(TIP, box.flap / 2, FLAP - fillet));
  const point = (x: number, y: number) => `${(total - x).toFixed(2)} ${y.toFixed(2)}`;
  const turn = (ax: number, ay: number, cx: number, cy: number, bx: number, by: number) =>
    `L ${point(ax, ay)} C ${point(ax + (cx - ax) * KAPPA, ay + (cy - ay) * KAPPA)} ${point(bx + (cx - bx) * KAPPA, by + (cy - by) * KAPPA)} ${point(bx, by)}`;
  return [
    `M ${point(FLAP + inner, 0)}`,
    turn(total - outer, 0, total, 0, total, outer),
    turn(total, box.height - outer, total, box.height, total - outer, box.height),
    turn(FLAP + inner, box.height, FLAP, box.height, FLAP, box.height - inner),
    turn(FLAP, bottom + fillet, FLAP, bottom, FLAP - fillet, bottom),
    turn(tip, bottom, 0, bottom, 0, bottom - tip),
    turn(0, top + tip, 0, top, tip, top),
    turn(FLAP - fillet, top, FLAP, top, FLAP, top - fillet),
    turn(FLAP, inner, FLAP, 0, FLAP + inner, 0),
    "Z",
  ].join(" ");
}

export function FeedbackWidget() {
  const { t } = useSite();
  const id = useId();
  const [open, setOpen] = useState(false);
  // Mount the form on first use, then keep it so closing never loses a draft.
  const [mounted, setMounted] = useState(false);
  const [topic, setTopic] = useState("review");
  // Bugs and Ideas share one form, so a message moves between them. 0 until a visitor opens one of the two.
  const [notes, setNotes] = useState(0);
  // The drawer keeps its height between tabs, so the tabs stay under the pointer.
  const [held, setHeld] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const root = useRef<HTMLDivElement>(null), slider = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null), flap = useRef<HTMLButtonElement>(null);
  const motion = useRef({ x: 0, v: 0, target: 0, travel: 0, frame: 0, last: 0, placed: false });
  const drag = useRef<Drag | null>(null);
  const skipClick = useRef(false), touch = useRef(false);
  const noteSent = useRef(false);
  const hovered = useRef(false), hoverTimer = useRef(0), changedAt = useRef(-SETTLE);

  const paint = useCallback(() => {
    const element = slider.current, state = motion.current;
    if (!element) return;
    // No transform at rest: fixed-position select popups inside the form need the viewport.
    element.style.transform = state.x === 0 ? "none" : `translate3d(${(-state.x).toFixed(2)}px,0,0)`;
    const reveal = state.travel > 0 ? Math.min(1, Math.max(0, 1 - state.x / state.travel)) : 0;
    element.style.setProperty("--feedback-reveal", reveal.toFixed(3));
  }, []);

  const run = useCallback(() => {
    const state = motion.current;
    if (state.frame) return;
    state.last = performance.now();
    const step = (now: number) => {
      const elapsed = Math.min(0.04, Math.max(0, (now - state.last) / 1000));
      state.last = now;
      const count = Math.max(1, Math.ceil(elapsed / 0.004)), slice = elapsed / count;
      for (let index = 0; index < count; index++) {
        state.v += (-STIFFNESS * (state.x - state.target) - DAMPING * state.v) * slice;
        state.x += state.v * slice;
      }
      const settled = Math.abs(state.x - state.target) < 0.08 && Math.abs(state.v) < 2;
      if (settled) { state.x = state.target; state.v = 0; }
      state.frame = settled ? 0 : requestAnimationFrame(step);
      paint();
    };
    state.frame = requestAnimationFrame(step);
  }, [paint]);

  useLayoutEffect(() => {
    const area = root.current, content = panel.current, tab = flap.current;
    if (!area || !content || !tab) return;
    const measure = () => {
      const height = content.offsetHeight;
      const next: Box = {
        width: Math.round(Math.max(200, Math.min(WIDTH, area.clientWidth - FLAP - GAP - MARGIN))),
        height,
        limit: Math.max(200, area.clientHeight - MARGIN * 2),
        flap: tab.offsetHeight,
        top: Math.max(MARGIN, Math.round((area.clientHeight - height) / 2)),
      };
      setBox(previous => previous && (Object.keys(next) as (keyof Box)[]).every(key => previous[key] === next[key]) ? previous : next);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [area, content, tab]) observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const width = box?.width;
  useLayoutEffect(() => {
    if (width === undefined) return;
    const state = motion.current, travel = width + GAP;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!state.placed) {
      state.placed = true;
      state.x = travel + (reduced ? 0 : FLAP + 24);
    } else if (state.travel !== travel) {
      state.x = state.x / state.travel * travel;
    }
    state.travel = travel;
    state.target = open ? 0 : travel;
    if (reduced) { state.x = state.target; state.v = 0; }
    paint();
    if (!reduced && !drag.current?.moved) run();
  }, [width, open, paint, run]);

  useEffect(() => {
    const state = motion.current;
    return () => { cancelAnimationFrame(state.frame); state.frame = 0; window.clearTimeout(hoverTimer.current); };
  }, []);

  useEffect(() => {
    if (!open) return;
    // Hovering must not take the cursor away from whatever the visitor is typing in.
    const timer = touch.current || hovered.current ? 0 : window.setTimeout(() =>
      panel.current?.querySelector<HTMLElement>('.feedback-widget-form:not([hidden]) :is(input[data-field="name"],textarea)')?.focus({ preventScroll: true }), 240);
    // Capture runs before the select closes itself, so its Escape does not also close the drawer.
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || panel.current?.querySelector('[aria-expanded="true"]')) return;
      changedAt.current = performance.now();
      setOpen(false);
      flap.current?.focus({ preventScroll: true });
    };
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !slider.current?.contains(event.target)) { changedAt.current = performance.now(); setOpen(false); }
    };
    window.addEventListener("keydown", key, true);
    document.addEventListener("pointerdown", outside);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("pointerdown", outside);
    };
  }, [open]);

  const prepare = () => setMounted(true);
  const enter = (event: ReactPointerEvent<HTMLButtonElement>) => {
    prepare();
    // The tab can also slide under a resting pointer while the drawer closes; that is not a hover.
    if (open || event.pointerType !== "mouse" || event.buttons || performance.now() - changedAt.current < SETTLE) return;
    window.clearTimeout(hoverTimer.current);
    hoverTimer.current = window.setTimeout(() => {
      hovered.current = true;
      changedAt.current = performance.now();
      setOpen(true);
    }, HOVER_DELAY);
  };
  const leave = () => window.clearTimeout(hoverTimer.current);
  const down = (event: ReactPointerEvent<HTMLButtonElement>) => {
    prepare();
    leave();
    touch.current = event.pointerType === "touch";
    skipClick.current = false;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    drag.current = { id: event.pointerId, start: event.clientX, origin: motion.current.x, moved: false, last: event.clientX, time: event.timeStamp, velocity: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const active = drag.current, state = motion.current;
    if (!active || active.id !== event.pointerId) return;
    if (!active.moved) {
      if (Math.abs(event.clientX - active.start) < 4) return;
      cancelAnimationFrame(state.frame);
      state.frame = 0;
      Object.assign(active, { moved: true, origin: state.x, start: event.clientX, last: event.clientX, time: event.timeStamp });
      return;
    }
    const elapsed = Math.max(1, event.timeStamp - active.time);
    active.velocity = 0.7 * (active.last - event.clientX) / elapsed * 1000 + 0.3 * active.velocity;
    active.last = event.clientX;
    active.time = event.timeStamp;
    state.x = band(active.origin + active.start - event.clientX, state.travel);
    state.v = 0;
    paint();
  };
  const up = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const active = drag.current, state = motion.current;
    if (!active || active.id !== event.pointerId) return;
    drag.current = null;
    if (!active.moved) return;
    // A cancelled pointer has no click to swallow.
    skipClick.current = event.type === "pointerup";
    const velocity = event.timeStamp - active.time > 90 ? 0 : Math.max(-4200, Math.min(4200, active.velocity));
    const next = state.x + velocity * 0.18 < state.travel / 2;
    state.v = velocity;
    state.target = next ? 0 : state.travel;
    hovered.current = false;
    changedAt.current = performance.now();
    setOpen(next);
    run();
  };
  const toggle = () => {
    if (skipClick.current) { skipClick.current = false; return; }
    prepare();
    // Hovering has just opened it, so the click that follows means "open", not "close".
    if (open && hovered.current && performance.now() - changedAt.current < SETTLE) return;
    hovered.current = false;
    changedAt.current = performance.now();
    setOpen(!open);
  };

  const choose = (next: string) => {
    setHeld(panel.current?.offsetHeight ?? 0);
    // After a message is sent, the next tab starts with an empty form instead of the thank-you note.
    if (!notes || noteSent.current) setNotes(notes + 1);
    noteSent.current = false;
    setTopic(next);
  };

  const path = box ? outline(box) : "", total = FLAP + (box?.width ?? WIDTH);
  return <div ref={root} className="feedback-widget" data-open={open || undefined}>
    <div ref={slider} className="feedback-widget-slider" style={box
      ? { top: box.top, width: total + GAP, height: box.height }
      : { top: 0, width: total + GAP, visibility: "hidden" }}>
      {box && <svg className="feedback-widget-surface" width={total} height={box.height} aria-hidden="true">
        <defs><clipPath id={`${id}-clip`}><path d={path}/></clipPath></defs>
        <path className="feedback-widget-fill" d={path}/>
        <path className="feedback-widget-rim" d={path} clipPath={`url(#${id}-clip)`}/>
      </svg>}
      <button ref={flap} type="button" className="feedback-widget-flap"
        style={box ? { top: Math.round((box.height - box.flap) / 2) } : undefined}
        aria-label={open ? t("Close feedback form", "Đóng biểu mẫu phản hồi") : t("Open feedback form", "Mở biểu mẫu phản hồi")}
        aria-expanded={open} aria-controls={`${id}-panel`}
        onPointerEnter={enter} onPointerLeave={leave} onFocus={prepare} onClick={toggle}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        <span className="feedback-widget-icons" aria-hidden="true"><MessageSquareText size={18}/><X size={18}/></span>
        <span className="feedback-widget-label">{t("Feedback", "Phản hồi")}</span>
      </button>
      {/* The select portals into this dialog; scrolling stays on the child so its popup is not clipped. */}
      <div ref={panel} id={`${id}-panel`} className="feedback-widget-panel" role="dialog" aria-labelledby={`${id}-title`}
        inert={!open} style={{ width: box?.width ?? WIDTH }}>
        <div className="feedback-widget-scroll" style={{ maxHeight: box?.limit, minHeight: held && box ? Math.min(held, box.limit) : undefined }}>
          <h2 id={`${id}-title`}>{t("Share your feedback", "Chia sẻ ý kiến của bạn")}</h2>
          <p>{t("Tell us what works and what needs fixing.", "Cho chúng tôi biết điều gì tốt và điều gì cần cải thiện.")}</p>
          <Link className="text-link" href="/feedback" onClick={() => setOpen(false)}>{t("Read customer feedback", "Xem phản hồi khách hàng")}<ArrowUpRight size={14} aria-hidden="true"/></Link>
          <RubberSegment className="feedback-widget-topics" aria-label={t("Type of feedback", "Loại phản hồi")} value={topic} onChange={choose} items={[
            { value: "review", label: t("Review", "Đánh giá"), icon: <Star size={16} aria-hidden="true"/> },
            { value: "bug", label: t("Bugs", "Báo lỗi"), icon: <Bug size={16} aria-hidden="true"/> },
            { value: "idea", label: t("Ideas", "Ý tưởng"), icon: <Lightbulb size={16} aria-hidden="true"/> },
          ]}/>
          {mounted && <div className="feedback-widget-form" hidden={topic !== "review"}><CustomerSubmissionForm kind="feedback" noAutofill/></div>}
          {notes > 0 && <div key={notes} className="feedback-widget-form" hidden={topic === "review"}>
            <CustomerSubmissionForm kind="feedback" note={topic === "idea" ? "idea" : "bug"} noAutofill onSent={() => { noteSent.current = true; }}/>
          </div>}
        </div>
      </div>
    </div>
  </div>;
}
