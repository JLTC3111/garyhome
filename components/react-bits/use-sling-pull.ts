"use client";

// Pull and release adapted from React Bits Sling Button. See THIRD_PARTY_NOTICES.md.
import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

// The button sits in the corner of a scrolling window, so a pull stays inside its padding.
const REACH = 48, LIMIT = 22, ARMED = 14, TAP = 10;
/** How far the button follows a pointer that has moved `distance`: less and less, like stretched rubber. */
export const slingPull = (distance: number) => Math.min(LIMIT, distance * REACH * .55 / (REACH + .55 * distance));

type Grip = { id: number; x: number; y: number; pulled: boolean; armed: boolean };

/** Pull the send button back and let go to send. A tap, a click and the keyboard work as before. */
export function useSlingPull(enabled: boolean) {
  const grip = useRef<Grip | null>(null), skipClick = useRef(false), button = useRef<HTMLButtonElement | null>(null);

  function rest() {
    const element = button.current;
    grip.current = null;
    if (!element) return;
    element.style.translate = "";
    element.style.removeProperty("--sling-turn");
    element.parentElement?.removeAttribute("data-sling");
  }
  useEffect(() => { if (!enabled) rest(); }, [enabled]);

  function down(event: PointerEvent<HTMLButtonElement>) {
    skipClick.current = false;
    // On a Mac, Ctrl-click opens a menu and the release never arrives.
    if (!enabled || !event.isPrimary || event.button !== 0 || event.ctrlKey || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    button.current = event.currentTarget;
    grip.current = { id: event.pointerId, x: event.clientX, y: event.clientY, pulled: false, armed: false };
    event.currentTarget.setPointerCapture(event.pointerId);
  }
  function move(event: PointerEvent<HTMLButtonElement>) {
    const held = grip.current, element = event.currentTarget;
    if (!held || held.id !== event.pointerId) return;
    // The browser took the pointer, or the chat closed during the pull.
    if (!event.buttons || element.closest("[inert]")) { rest(); return; }
    const x = event.clientX - held.x, y = event.clientY - held.y, distance = Math.hypot(x, y);
    // A finger always slips a little during a tap.
    if (!held.pulled && distance < TAP) return;
    held.pulled = true;
    const pull = slingPull(distance), scale = distance ? pull / distance : 0;
    held.armed = pull >= ARMED;
    element.style.translate = `${(x * scale).toFixed(1)}px ${(y * scale).toFixed(1)}px`;
    // The arrow points where the message will fly: away from the pull. Past half a turn, the other way round is shorter.
    const turn = Math.round(Math.atan2(-y, -x) * 180 / Math.PI + 90);
    element.style.setProperty("--sling-turn", `${turn > 180 ? turn - 360 : turn}deg`);
    element.parentElement?.setAttribute("data-sling", held.armed ? "armed" : "held");
  }
  function up(event: PointerEvent<HTMLButtonElement>) {
    const held = grip.current;
    if (!held || held.id !== event.pointerId) return;
    const element = event.currentTarget;
    rest();
    if (!held.pulled) return;
    // The browser adds its own click after a pull; only a full pull may send, and only once.
    if (held.armed && !element.closest("[inert]")) element.click();
    skipClick.current = true;
  }
  /** True for the browser's click at the end of a pull, which must not send. */
  function swallow(event?: MouseEvent<HTMLButtonElement>) {
    if (!skipClick.current || !event?.detail) return false;
    skipClick.current = false;
    event.preventDefault();
    return true;
  }
  return { swallow, handlers: enabled ? { onPointerDown: down, onPointerMove: move, onPointerUp: up, onPointerCancel: rest, onLostPointerCapture: rest } : {} };
}
