"use client";

import { Trash2, type LucideIcon } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from "react";

const HOLD_MS = 2000;
const TAP_MS = 250;

type PointerPosition = { clientX: number; clientY: number };
type HoldInput = { pointerId: number } | { key: " " | "Enter" };
type Hold = { input: HoldInput; startedAt: number; timer: ReturnType<typeof setTimeout> };
type ButtonProps = Pick<ComponentPropsWithoutRef<"button">, "aria-busy" | "aria-controls" | "aria-describedby" | "aria-description" | "aria-expanded" | "className" | "disabled" | "title">;

function insideButton(button: HTMLButtonElement, { clientX, clientY }: PointerPosition) {
  const { left, right, top, bottom } = button.getBoundingClientRect();
  return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
}

export function HoldToDeleteButton({ buttonRef, children, disabled, icon:Icon=Trash2, iconLabel, variant="danger", onHold, onTap, ...props }: ButtonProps & {
  buttonRef?: RefObject<HTMLButtonElement | null>;
  children?: ReactNode;
  icon?: LucideIcon;
  iconLabel?: string;
  variant?: "danger" | "danger-primary" | "confirm" | "archive" | null;
  onHold: () => void;
  onTap?: () => void;
}) {
  const [holding, setHolding] = useState(false);
  const localButton = useRef<HTMLButtonElement>(null);
  const button = buttonRef ?? localButton;
  const hold = useRef<Hold | null>(null);
  const pointerPosition = useRef<PointerPosition>({ clientX: 0, clientY: 0 });
  const ignorePointerClick = useRef(false);
  const completeHold = useRef(onHold);

  const clearHold = useCallback(() => {
    const current = hold.current;
    if (!current) return;
    hold.current = null;
    clearTimeout(current.timer);
    if ("pointerId" in current.input && button.current?.hasPointerCapture(current.input.pointerId)) {
      button.current.releasePointerCapture(current.input.pointerId);
    }
    return current;
  }, [button]);
  const cancelHold = useCallback(() => {
    if (clearHold()) setHolding(false);
  }, [clearHold]);

  useLayoutEffect(() => { completeHold.current = onHold; }, [onHold]);
  useLayoutEffect(() => () => { clearHold(); }, [clearHold]);
  useLayoutEffect(() => { if (disabled) cancelHold(); }, [disabled, cancelHold]);

  useEffect(() => {
    if (!holding) return;
    const document = button.current?.ownerDocument;
    const view = document?.defaultView;
    if (!view || !document) return;
    const onVisibilityChange = () => { if (document.hidden) cancelHold(); };
    view.addEventListener("blur", cancelHold);
    view.addEventListener("scroll", cancelHold, true);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      view.removeEventListener("blur", cancelHold);
      view.removeEventListener("scroll", cancelHold, true);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [button, cancelHold, holding]);

  function beginHold(input: HoldInput) {
    if (disabled || hold.current) return false;
    const current: Hold = { input, startedAt: performance.now(), timer: setTimeout(complete, HOLD_MS) };
    hold.current = current;
    setHolding(true);
    function complete() {
      if (hold.current !== current) return;
      const remaining = HOLD_MS - (performance.now() - current.startedAt);
      if (remaining > 0) {
        current.timer = setTimeout(complete, Math.ceil(remaining));
        return;
      }
      const target = button.current;
      cancelHold();
      if (!target || target.disabled || target.closest("[inert]") || target.ownerDocument.hidden) return;
      if ("pointerId" in input && !insideButton(target, pointerPosition.current)) return;
      completeHold.current();
    }
    return true;
  }

  function endPointer(event: PointerEvent<HTMLButtonElement>, canTap = false) {
    const current = hold.current;
    if (!current || !("pointerId" in current.input) || current.input.pointerId !== event.pointerId) return;
    ignorePointerClick.current = !canTap || performance.now() - current.startedAt >= TAP_MS;
    cancelHold();
  }

  const icon = <Icon size={children ? 17 : 16} aria-hidden="true"/>;
  const content = children ? <span className="hold-to-delete-content">{icon}{children}</span> : icon;
  return <button {...props} ref={button} type="button" disabled={disabled} aria-label={iconLabel} data-button-variant={variant??undefined}
    data-button-size={children ? undefined : "icon"} data-hold-to-delete="" data-holding={(holding && !disabled) || undefined}
    style={{ "--hold-delete-duration": `${HOLD_MS}ms` } as CSSProperties}
    onPointerDown={event => {
      if (event.button !== 0 || !event.isPrimary || !beginHold({ pointerId: event.pointerId })) return;
      pointerPosition.current = { clientX: event.clientX, clientY: event.clientY };
      ignorePointerClick.current = true;
      try { event.currentTarget.setPointerCapture(event.pointerId); }
      catch { cancelHold(); }
    }}
    onPointerMove={event => {
      const input = hold.current?.input;
      if (!input || !("pointerId" in input) || input.pointerId !== event.pointerId) return;
      if (!(event.buttons & 1) || !insideButton(event.currentTarget, event)) endPointer(event);
      else pointerPosition.current = { clientX: event.clientX, clientY: event.clientY };
    }}
    onPointerUp={event => endPointer(event, insideButton(event.currentTarget, event))}
    onPointerLeave={event => endPointer(event)}
    onPointerCancel={event => endPointer(event)}
    onLostPointerCapture={event => endPointer(event)}
    onBlur={cancelHold}
    onContextMenu={event => event.preventDefault()}
    onClick={onTap && (event => {
      if (!disabled && !hold.current && (event.detail === 0 || !ignorePointerClick.current)) onTap();
    })}
    onKeyDown={event => {
      if (event.key === "Escape" && hold.current) {
        event.preventDefault();
        event.stopPropagation();
        cancelHold();
      }
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (!event.repeat) beginHold({ key: event.key });
    }}
    onKeyUp={event => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      const current = hold.current;
      if (!current || !("key" in current.input) || current.input.key !== event.key) return;
      cancelHold();
      if (performance.now() - current.startedAt < TAP_MS) onTap?.();
    }}>
    {content}
    <span className="hold-to-delete-fill" aria-hidden="true">{content}</span>
    <span className="hold-to-delete-crest" aria-hidden="true">{content}</span>
  </button>;
}
