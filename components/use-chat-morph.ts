import { useLayoutEffect, useRef, type RefObject } from "react";

// Fast at the start both ways, so the window answers the press at once.
const EASE = "cubic-bezier(.22,1,.36,1)", OPENING = 380, CLOSING = 280;
// The clip reaches past the panel so its shadow is not cut off.
const SHADOW = 40;
const OPENED: Keyframe = { clipPath: `inset(${-SHADOW}px ${-SHADOW}px ${-SHADOW}px ${-SHADOW}px round ${SHADOW + 16}px)`, transform: "translate(0px,0px)", opacity: 1 };

/** The panel shape that lies over the button: a button-sized piece of its bottom edge, moved down onto it. */
function buttonShape(panel: DOMRect, button: DOMRect): Keyframe {
  const width = Math.min(button.width, panel.width), height = Math.min(button.height, panel.height);
  const left = Math.min(Math.max(0, button.left - panel.left), panel.width - width);
  return {
    clipPath: `inset(${panel.height - height}px ${panel.width - left - width}px 0px ${left}px round ${height / 2}px)`,
    transform: `translate(${button.left - panel.left - left}px,${button.bottom - panel.bottom}px)`,
    opacity: 0,
  };
}

/**
 * Grows the panel out of its button and shrinks it back. The panel stays mounted, so drafts and unread
 * counts survive; it is inert as soon as it closes and only stays painted until the animation ends.
 */
export function useChatMorph(panel: RefObject<HTMLElement | null>, open: boolean, button: () => HTMLElement | null) {
  const running = useRef<Animation | null>(null), wasOpen = useRef(open);
  useLayoutEffect(() => {
    const element = panel.current;
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (!element?.animate) return;
    // Pressed again halfway: go on from the shape it has now.
    let start: Keyframe | null = null;
    if (running.current) {
      const { clipPath, transform, opacity } = window.getComputedStyle(element);
      start = { clipPath, transform, opacity };
      running.current.cancel();
      running.current = null;
    }
    const from = button()?.getBoundingClientRect();
    if (!from?.width || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { element.style.removeProperty("display"); return; }
    element.style.setProperty("display", "grid");
    const folded = buttonShape(element.getBoundingClientRect(), from), end = open ? OPENED : folded;
    const animation = element.animate(start ? [start, end] : [open ? folded : OPENED, { opacity: 1, offset: open ? .45 : .55 }, end], { duration: open ? OPENING : CLOSING, easing: EASE });
    running.current = animation;
    animation.onfinish = () => { running.current = null; element.style.removeProperty("display"); };
  }, [open, panel, button]);
  useLayoutEffect(() => () => { running.current?.cancel(); running.current = null; }, []);
}
