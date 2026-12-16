// Adapted from React Bits Rubber Segment. See THIRD_PARTY_NOTICES.md.
'use client';

import React, { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { animate, m, useMotionValue, useTransform, type MotionValue } from 'motion/react';
import { useMotionPreference } from '../use-motion-preference';

export type RubberSegmentSize = 'sm' | 'md' | 'lg';
export type RubberSegmentItem = string | { value: string; label: ReactNode; icon?: ReactNode; lang?: string };

export interface RubberSegmentProps {
  items: RubberSegmentItem[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string, index: number) => void;
  trackColor?: string;
  thumbColor?: string;
  textColor?: string;
  activeTextColor?: string;
  size?: RubberSegmentSize;
  radius?: number;
  inset?: number;
  equalSlots?: boolean;
  stretch?: number;
  squash?: number;
  speed?: number;
  glide?: number;
  draggable?: boolean;
  disabled?: boolean;
  className?: string;
  'aria-label'?: string;
}

type Slot = { l: number; r: number };
type Sample = [number, number];
type Drag = {
  id: number;
  x0: number;
  onThumb: boolean;
  live: boolean;
  offset: number;
  w: number;
  hist: Sample[];
};

const ACCELERATE: [number, number, number, number] = [0.42, 0, 0.76, 0.66];
const SPRING_UI = { type: 'spring' as const, bounce: 0 };
const SPRING_MOMENTUM = { type: 'spring' as const, bounce: 0.14 };
const SPRING_RELAX = { type: 'spring' as const, duration: 0.09, bounce: 0 };
const HANDOFF = 0.15;
const FLICK = 110;
const MAX_VELOCITY = 2000;
const DEADZONE = 4;
const SLOP = 10;
const RUBBER = 0.55;
const SIZES: Record<RubberSegmentSize, { height: number; font: number; pad: number; min: number }> = {
  sm: { height: 28, font: 12, pad: 10, min: 36 },
  md: { height: 36, font: 13, pad: 14, min: 44 },
  lg: { height: 44, font: 14, pad: 18, min: 48 }
};

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const rubber = (over: number, dim: number) => (over * dim * RUBBER) / (dim + RUBBER * Math.abs(over));
const project = (v: number, glide: number) => {
  const d = 1 - 0.1 * Math.pow(0.05, glide / 100);
  return ((v / 1000) * d) / (1 - d);
};
const velocityOf = (hist: Sample[], now: number) => {
  const recent = hist.filter(([t]) => now - t <= 100);
  if (recent.length < 2) return 0;
  const [t0, x0] = recent[0];
  const [t1, x1] = recent[recent.length - 1];
  return t1 - t0 >= 8 ? ((x1 - x0) / (t1 - t0)) * 1000 : 0;
};
const nearestSlot = (slots: Slot[], x: number) => {
  let best = 0;
  for (let i = 1; i < slots.length; i++) {
    if (Math.abs((slots[i].l + slots[i].r) / 2 - x) < Math.abs((slots[best].l + slots[best].r) / 2 - x)) best = i;
  }
  return best;
};

const RubberSegment: React.FC<RubberSegmentProps> = ({
  items,
  value,
  defaultValue,
  onChange,
  trackColor = 'var(--segment-track, #eeece5)',
  thumbColor = 'var(--segment-thumb, #ffffff)',
  textColor = 'var(--segment-text, #68786f)',
  activeTextColor = 'var(--segment-active-text, #254538)',
  size = 'md',
  radius = 14,
  inset = 4,
  equalSlots = true,
  stretch = 100,
  squash = 3,
  speed = 1,
  glide = 75,
  draggable = true,
  disabled = false,
  className = '',
  'aria-label': ariaLabel = 'Segmented control'
}) => {
  const list: Exclude<RubberSegmentItem, string>[] = items.map(item => (typeof item === 'string' ? { value: item, label: item } : item));
  const [inner, setInner] = useState<string | undefined>(defaultValue ?? list[0]?.value);
  const current = value !== undefined ? value : inner;
  const index = Math.max(
    0,
    list.findIndex(item => item.value === current)
  );
  const reduce = useMotionPreference();
  const [ready, setReady] = useState(false);

  const trackRef = useRef<HTMLDivElement>(null);
  const itemRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const slots = useRef<Slot[]>([]);
  const box = useRef<DOMRect | null>(null);
  const committed = useRef(index);
  const handoff = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const drag = useRef<Drag | null>(null);
  const gen = useRef(0);
  const suppressClick = useRef(false);

  const edgeL = useMotionValue(0);
  const edgeR = useMotionValue(0);
  const innerW = useMotionValue(0);
  const thumbRadius = Math.max(0, radius - inset);
  // Keep both spring edges, but paint only the capsule between them. Labels
  // and icons live on the stationary buttons, including during a drag.
  const slotWidth = useMotionValue(0);
  const thumbWidth = useTransform(() => Math.max(0, edgeR.get() - edgeL.get()));
  const scaleY = useTransform(() => {
    const rest = slotWidth.get();
    return !rest ? 1 : clamp(1 - (thumbWidth.get() / rest - 1) * 0.42, 0.85, 1.035);
  });
  const markTravel = (direction: number) => {
    const track = trackRef.current;
    if (!track) return;
    if (!direction) delete track.dataset.glass;
    else track.dataset.glass = direction > 0 ? 'right' : 'left';
  };

  const t = (seconds: number) => seconds / Math.max(0.1, speed);

  const jumpTo = (i: number) => {
    const s = slots.current[i];
    if (!s) return;
    clearTimeout(handoff.current);
    gen.current += 1;
    markTravel(0);
    slotWidth.set(s.r - s.l);
    edgeL.jump(s.l);
    edgeR.jump(s.r);
  };

  const measure = () => {
    const track = trackRef.current;
    if (!track) return;
    const rect = track.getBoundingClientRect();
    box.current = rect;
    slots.current = list.map((_, i) => {
      const el = itemRefs.current[i];
      if (!el) return { l: 0, r: 0 };
      const r = el.getBoundingClientRect();
      return { l: r.left - rect.left - inset, r: r.right - rect.left - inset };
    });
    innerW.set(rect.width - inset * 2);
    jumpTo(committed.current);
  };

  const listKey = list.map(item => item.value).join('|');
  useLayoutEffect(() => {
    if (!trackRef.current) return;
    let active = true;
    const sync = () => { if (active) measure(); };
    measure();
    // Geometry becomes available after hydration; the selected button is the SSR fallback.
    setReady(true);
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(sync) : null;
    observer?.observe(trackRef.current);
    window.addEventListener('resize', sync);
    if (typeof document !== 'undefined' && document.fonts) void document.fonts.ready.then(sync);
    return () => { active = false; observer?.disconnect(); window.removeEventListener('resize', sync); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey, size, inset, equalSlots]);

  useLayoutEffect(() => {
    if (!drag.current && committed.current !== index) {
      committed.current = index;
      jumpTo(index);
    }
  });

  useLayoutEffect(() => {
    if (!reduce && !disabled) return;
    drag.current = null;
    if (trackRef.current) delete trackRef.current.dataset.held;
    jumpTo(committed.current);
    // Cancel pending handoffs and springs immediately when the preference changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reduce, disabled]);

  useEffect(
    () => () => {
      clearTimeout(handoff.current);
      gen.current += 1;
      drag.current = null;
      edgeL.stop();
      edgeR.stop();
    },
    [edgeL, edgeR]
  );

  const commit = (i: number) => {
    if (disabled || !list[i]) return;
    committed.current = i;
    if (i === index) return;
    if (value === undefined) setInner(list[i].value);
    onChange?.(list[i].value, i);
  };

  const land = (to: number, v: number | null, flick: boolean, fromDrag = false) => {
    const b = slots.current[to];
    if (!b) return;
    const g = ++gen.current;
    if (edgeL.get() === b.l && edgeR.get() === b.r) return jumpTo(to);
    const dir = Math.sign(b.l + b.r - edgeL.get() - edgeR.get()) || 1;
    markTravel(dir);
    const [lead, leadTo, trail, trailTo] = dir >= 0 ? [edgeR, b.r, edgeL, b.l] : [edgeL, b.l, edgeR, b.r];
    const velocityFor = (mv: MotionValue<number>) =>
      clamp(v === null ? mv.getVelocity() : v, -MAX_VELOCITY, MAX_VELOCITY);
    const duration = t(fromDrag ? 0.30 : 0.18);
    const compression = Math.min(Math.max(0, squash), (b.r - b.l) * 0.05);
    animate(lead, leadTo, {
      ...(flick ? SPRING_MOMENTUM : SPRING_UI), duration, velocity: velocityFor(lead)
    });
    animate(trail, trailTo + dir * compression, {
      ...SPRING_UI, duration, velocity: velocityFor(trail)
    }).then(() => {
      if (gen.current !== g) return;
      markTravel(0);
      animate(trail, trailTo, { ...SPRING_RELAX, duration: t(SPRING_RELAX.duration) });
    });
  };

  // One stop stretches by 20%, two stops by 35%. Limit the displacement
  // around the midpoint so even a reversal stays inside the track.
  const expansion = (distance: number, w: number) => {
    const stops = distance / w;
    return (0.2 * Math.min(1, stops) + 0.15 * clamp(stops - 1, 0, 1)) * clamp(stretch / 100, 0, 1);
  };

  const travel = (to: number) => {
    const b = slots.current[to];
    if (!b) return;
    const w = b.r - b.l;
    const center = (edgeL.get() + edgeR.get()) / 2;
    const distance = (b.l + b.r) / 2 - center;
    if (reduce || w <= 0 || Math.abs(distance) < 1) return jumpTo(to);
    clearTimeout(handoff.current);
    gen.current += 1;
    slotWidth.set(w);
    markTravel(distance);
    const span = Math.min(innerW.get(), w * (1 + expansion(Math.abs(distance), w)));
    const start = clamp(center + distance / 2 - span / 2, 0, innerW.get() - span);
    const tween = { duration: t(HANDOFF), ease: ACCELERATE };
    animate(edgeL, start, tween);
    animate(edgeR, start + span, tween);
    handoff.current = setTimeout(() => land(to, null, false), t(HANDOFF) * 1000);
  };

  const select = (to: number) => {
    if (disabled || to === committed.current) return;
    commit(to);
    travel(to);
  };

  const localX = (e: { clientX: number }) => e.clientX - (box.current ? box.current.left : 0) - inset;

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (disabled || drag.current || e.button !== 0) return;
    suppressClick.current = false;
    box.current = trackRef.current?.getBoundingClientRect() ?? null;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch { /* Pointer capture is optional on older browsers. */ }
    const x = localX(e);
    const onThumb = draggable && x >= edgeL.get() && x <= edgeR.get();
    drag.current = { id: e.pointerId, x0: x, onThumb, live: false, offset: 0, w: 0, hist: [[e.timeStamp, x]] };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id || !d.onThumb) return;
    const x = localX(e);
    d.hist.push([e.timeStamp, x]);
    if (d.hist.length > 8) d.hist.shift();
    if (!d.live) {
      if (Math.abs(x - d.x0) < DEADZONE) return;
      clearTimeout(handoff.current);
      gen.current += 1;
      edgeL.stop();
      edgeR.stop();
      d.live = true;
      d.w = slotWidth.get();
      d.offset = x - (edgeL.get() + edgeR.get() - d.w) / 2;
      if (trackRef.current) trackRef.current.dataset.held = '';
    }
    if (!reduce && d.w > 0) markTravel(x - d.hist[d.hist.length - 2][1] || x - d.x0);
    const width = innerW.get();
    const l = x - d.offset;
    const maxL = width - d.w;
    if (reduce) {
      const c = clamp(l, 0, maxL);
      edgeL.set(c);
      edgeR.set(c + d.w);
    } else if (l < 0) {
      edgeL.set(0);
      edgeR.set(d.w - rubber(-l, d.w));
    } else if (l > maxL) {
      edgeR.set(width);
      edgeL.set(maxL + rubber(l - maxL, d.w));
    } else {
      const extra = d.w > 0 ? Math.min(l, maxL - l, d.w * expansion(Math.abs(x - d.x0), d.w) / 2) : 0;
      edgeL.set(l - extra);
      edgeR.set(l + d.w + extra);
    }
  };

  const release = () => {
    drag.current = null;
    if (trackRef.current) delete trackRef.current.dataset.held;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    release();
    const x = localX(e);
    if (!d.live) {
      suppressClick.current = Math.abs(x - d.x0) > SLOP;
      return;
    }
    // A drag already commits here. Ignore its subsequent browser click so it
    // cannot select the original button again. Keyboard/assistive clicks still work.
    suppressClick.current = true;
    const v = velocityOf(d.hist, e.timeStamp);
    const flick = Math.abs(v) > FLICK;
    let to = nearestSlot(slots.current, (edgeL.get() + edgeR.get()) / 2 + project(v, glide));
    if (flick && to === committed.current) to = clamp(to + Math.sign(v), 0, list.length - 1);
    commit(to);
    if (reduce) jumpTo(to);
    else land(to, v, flick, true);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    release();
    if (!d.live) return;
    if (reduce) jumpTo(committed.current);
    else land(committed.current, null, false, true);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    const last = list.length - 1;
    let next: number | null = null;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = Math.min(last, index + 1);
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = Math.max(0, index - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = last;
    if (next === null) return;
    e.preventDefault();
    if (next === index) return;
    select(next);
    itemRefs.current[next]?.focus();
  };

  const preset = SIZES[size] || SIZES.md;

  return (
    <div
      ref={trackRef}
      role="radiogroup"
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      data-equal={equalSlots ? '' : undefined}
      data-draggable={draggable && !disabled ? '' : undefined}
      data-ready={ready}
      data-reduced-motion={reduce}
      className={`rubber-segment${className ? ` ${className}` : ''}`}
      style={
        {
          '--rs-track': trackColor,
          '--rs-thumb': thumbColor,
          '--rs-ink': textColor,
          '--rs-ink-active': activeTextColor,
          '--rs-radius': `${radius}px`,
          '--rs-inset': `${inset}px`,
          '--rs-thumb-radius': `${thumbRadius}px`,
          '--rs-h': `var(--segment-height, ${preset.height}px)`,
          '--rs-font': `var(--segment-font, ${preset.font}px)`,
          '--rs-pad': `var(--segment-padding, ${preset.pad}px)`,
          '--rs-min': `var(--segment-min, ${preset.min}px)`
        } as CSSProperties
      }
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handlePointerCancel}
    >
      {list.map((item, i) => (
        <button
          key={item.value}
          ref={el => {
            itemRefs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={i === index}
          lang={item.lang}
          tabIndex={i === index ? 0 : -1}
          disabled={disabled}
          className="rubber-segment__item"
          onPointerDown={handlePointerDown}
          onClick={event => {
            const pointer = (event?.detail ?? 0) > 0;
            const ignored = pointer && suppressClick.current;
            suppressClick.current = false;
            if (!ignored) select(i);
          }}
          onKeyDown={handleKeyDown}
        >
          {item.icon}
          {item.label}
        </button>
      ))}
      <m.div className="rubber-segment__thumb" aria-hidden="true" style={{ x: edgeL, width: thumbWidth, scaleY }}/>
    </div>
  );
};

export default RubberSegment;

