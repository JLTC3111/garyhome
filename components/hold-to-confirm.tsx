"use client";

import { Trash2, type LucideIcon } from "lucide-react";
import { useCallback, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type CSSProperties, type PointerEvent, type ReactNode, type RefObject } from "react";
import { useSite } from "./site-context";

const TAP_MS = 250;
const actions = {
  publish: { duration: 1500, variant: "publish", label: ["Hold to publish", "Giữ để đăng"], confirm: ["Publish?", "Xuất bản?"] },
  archive: { duration: 1000, variant: "archive", label: ["Hold to archive", "Giữ để lưu trữ"], confirm: ["Archive?", "Lưu trữ?"] },
  withdraw: { duration: 1500, variant: "archive", label: ["Hold to withdraw", "Giữ để gỡ tin"], confirm: ["Withdraw?", "Gỡ tin?"] },
  unpublish: { duration: 1500, variant: "archive", label: ["Hold to unpublish", "Giữ để gỡ bài"], confirm: ["Unpublish?", "Gỡ xuất bản?"] },
  release: { duration: 1500, variant: "archive", label: ["Hold to release", "Giữ để bỏ giữ"], confirm: ["Release the hold?", "Bỏ giữ?"] },
  cleanup: { duration: 2000, variant: "danger", label: ["Hold to clean up", "Giữ để dọn tệp"], confirm: ["Clean up the verified files?", "Dọn tệp đã xác minh?"] },
  revoke: { duration: 2000, variant: "danger-primary", label: ["Hold to revoke", "Giữ để thu hồi"], confirm: ["Revoke access?", "Thu hồi quyền truy cập?"] },
  delete: { duration: 2000, variant: "danger", label: ["Hold to delete", "Giữ để xóa"], confirm: ["Delete?", "Xóa?"] },
} as const;

type PointerPosition = { clientX: number; clientY: number };
type HoldInput = { pointerId: number } | { key: " " | "Enter" };
type Hold = { input: HoldInput; startedAt: number; url?: string; timer: ReturnType<typeof setTimeout>; confirm: HoldToConfirmProps["onHold"] };
type ButtonProps = Pick<ComponentPropsWithoutRef<"button">, "aria-busy" | "aria-controls" | "aria-describedby" | "aria-description" | "aria-expanded" | "className" | "disabled" | "title">;
export type HoldAction = keyof typeof actions;
export type HoldToConfirmProps = ButtonProps & {
  buttonRef?: RefObject<HTMLButtonElement | null>;
  children?: ReactNode;
  icon?: LucideIcon;
  iconLabel?: string;
  iconOnly?: boolean;
  variant?: "danger" | "danger-primary" | "confirm" | "archive" | "publish" | "save" | "save-draft" | null;
  onHold: (button: HTMLButtonElement) => void | Promise<void>;
  onTap?: () => void;
  hasWarning?: boolean;
  legacyAppearance?: boolean;
};

function insideButton(button: HTMLButtonElement, { clientX, clientY }: PointerPosition) {
  const { left, right, top, bottom } = button.getBoundingClientRect();
  return clientX >= left && clientX <= right && clientY >= top && clientY <= bottom;
}

export function HoldToConfirm({ action, buttonRef, children, disabled, icon: Icon, iconLabel, iconOnly, variant = actions[action].variant,
  onHold, onTap, hasWarning, legacyAppearance, "aria-busy": busy, "aria-description": description, ...props }: HoldToConfirmProps & { action: HoldAction }) {
  const { t, notice } = useSite();
  const { duration, label, confirm } = actions[action];
  const instruction = onTap
    ? t("Hold Space or Enter, or press briefly for confirmation.", "Giữ phím Cách hoặc Enter, hoặc nhấn nhanh để mở xác nhận.")
    : t("Hold Space or Enter, or press Shift+Enter to confirm without holding.", "Giữ phím Cách hoặc Enter, hoặc nhấn Shift+Enter để xác nhận mà không cần giữ.");
  const [holding, setHolding] = useState(false);
  const [processing, setProcessing] = useState(false);
  const pending = useRef(false);
  const mounted = useRef(false);
  const localButton = useRef<HTMLButtonElement>(null);
  const button = buttonRef ?? localButton;
  const hold = useRef<Hold | null>(null);
  const pointerPosition = useRef<PointerPosition>({ clientX: 0, clientY: 0 });
  const ignorePointerClick = useRef(false);
  const unavailable = disabled || busy === true || busy === "true";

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

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; clearHold(); };
  }, [clearHold]);
  useLayoutEffect(() => { cancelHold(); }, [action, cancelHold]);
  useLayoutEffect(() => { if (unavailable) cancelHold(); }, [unavailable, cancelHold]);

  useLayoutEffect(() => {
    if (!holding) return;
    const document = button.current?.ownerDocument;
    const view = document?.defaultView;
    if (!view || !document) return;
    const onVisibilityChange = () => { if (document.hidden) cancelHold(); };
    view.addEventListener("blur", cancelHold);
    view.addEventListener("scroll", cancelHold, true);
    view.addEventListener("pagehide", cancelHold);
    view.addEventListener("popstate", cancelHold);
    view.addEventListener("hashchange", cancelHold);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      view.removeEventListener("blur", cancelHold);
      view.removeEventListener("scroll", cancelHold, true);
      view.removeEventListener("pagehide", cancelHold);
      view.removeEventListener("popstate", cancelHold);
      view.removeEventListener("hashchange", cancelHold);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [button, cancelHold, holding]);

  function eligible(target: HTMLButtonElement | null): target is HTMLButtonElement {
    return !!target && target.isConnected !== false && !target.disabled && target.getClientRects?.().length !== 0 &&
      !target.closest("[inert], [hidden], dialog:not([open])") &&
      !target.ownerDocument.hidden && !unavailable && !pending.current;
  }

  async function submit(target: HTMLButtonElement, confirmAction = onHold) {
    if (!eligible(target)) return;
    pending.current = true;
    setProcessing(true);
    try { await confirmAction(target); }
    catch {
      if (mounted.current) notice(t("The action failed. Try again.", "Thao tác thất bại. Vui lòng thử lại."), "error");
    } finally {
      pending.current = false;
      if (mounted.current) setProcessing(false);
    }
  }

  function confirmWithoutHold(target: HTMLButtonElement) {
    if (!eligible(target) || hold.current) return;
    if (onTap) { onTap(); return; }
    if (hasWarning || target.ownerDocument.defaultView?.confirm(t(confirm[0], confirm[1]))) void submit(target);
  }

  function beginHold(input: HoldInput) {
    const target = button.current;
    if (!eligible(target) || hold.current) return false;
    const current: Hold = { input, startedAt: performance.now(), url: target.ownerDocument.defaultView?.location?.href, confirm: onHold,
      timer: setTimeout(complete, duration) };
    hold.current = current;
    setHolding(true);
    function complete() {
      if (hold.current !== current) return;
      const remaining = duration - (performance.now() - current.startedAt);
      if (remaining > 0) {
        current.timer = setTimeout(complete, Math.ceil(remaining));
        return;
      }
      const target = button.current;
      cancelHold();
      if (!eligible(target) || target.ownerDocument.defaultView?.location?.href !== current.url) return;
      if ("pointerId" in input && !insideButton(target, pointerPosition.current)) return;
      void submit(target, current.confirm);
    }
    return true;
  }

  function endPointer(event: PointerEvent<HTMLButtonElement>, canTap = false) {
    const current = hold.current;
    if (!current || !("pointerId" in current.input) || current.input.pointerId !== event.pointerId) return;
    ignorePointerClick.current = !canTap || performance.now() - current.startedAt >= TAP_MS;
    cancelHold();
  }

  const icon = Icon && <Icon size={iconOnly ? 16 : 17} aria-hidden="true"/>;
  const content = iconOnly ? icon : <span className="hold-confirm-content">{icon}{children ?? t(label[0], label[1])}</span>;
  return <button {...props} ref={button} type="button" disabled={disabled} aria-label={iconLabel}
    aria-busy={processing || busy || undefined} aria-description={[description, instruction].filter(Boolean).join(" ")}
    aria-keyshortcuts="Shift+Enter" data-button-variant={variant ?? undefined} data-button-size={iconOnly ? "icon" : undefined}
    data-hold-to-confirm={action} data-hold-to-delete={legacyAppearance ? "" : undefined}
    data-holding={(holding && !unavailable) || undefined} data-hold-pending={processing || undefined}
    style={{ "--hold-confirm-duration": `${duration}ms` } as CSSProperties}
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
    onClick={event => {
      event.preventDefault();
      event.stopPropagation();
      if (onTap && eligible(event.currentTarget) && !hold.current && (event.detail === 0 || !ignorePointerClick.current)) onTap();
      else if (event.detail === 0 && event.nativeEvent.isTrusted) confirmWithoutHold(event.currentTarget);
    }}
    onKeyDown={event => {
      if (event.key === "Escape" && hold.current) {
        event.preventDefault();
        event.stopPropagation();
        cancelHold();
      }
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      if (event.key === "Enter" && event.shiftKey) {
        if (!event.repeat) confirmWithoutHold(event.currentTarget);
        return;
      }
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
    <span className="hold-confirm-fill" aria-hidden="true">{content}</span>
    <span className="hold-confirm-crest" aria-hidden="true">{content}</span>
  </button>;
}

export function HoldToPublish(props: HoldToConfirmProps) { return <HoldToConfirm action="publish" {...props}/>; }
export function HoldToArchive(props: HoldToConfirmProps) { return <HoldToConfirm action="archive" {...props}/>; }
export function HoldToWithdraw(props: HoldToConfirmProps) { return <HoldToConfirm action="withdraw" {...props}/>; }
export function HoldToUnpublish(props: HoldToConfirmProps) { return <HoldToConfirm action="unpublish" {...props}/>; }
export function HoldToRelease(props: HoldToConfirmProps) { return <HoldToConfirm action="release" {...props}/>; }
export function HoldToCleanup(props: HoldToConfirmProps) { return <HoldToConfirm action="cleanup" icon={Trash2} {...props}/>; }
export function HoldToRevoke(props: HoldToConfirmProps) { return <HoldToConfirm action="revoke" {...props}/>; }
export function HoldToDelete(props: HoldToConfirmProps) { return <HoldToConfirm action="delete" icon={Trash2} {...props}/>; }

export function publicationHold(previous: string | undefined, next: string) {
  if (previous === next) return null;
  if (next === "published") return HoldToPublish;
  if (next === "archived") return HoldToArchive;
  return previous === "published" ? HoldToUnpublish : null;
}
