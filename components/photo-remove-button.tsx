"use client";

import { useId, useLayoutEffect, useRef, useState } from "react";
import { HoldToDeleteButton } from "./hold-to-delete-button";
import { useSite } from "./site-context";
import { useStudioText } from "./use-studio-text";

export function PhotoRemoveButton({ number, label, disabled, hintId, onRemove }: {
  number?: number; label?: string; disabled: boolean; hintId: string; onRemove: (restoreFocus: boolean) => void;
}) {
  const { t } = useSite();
  const text = useStudioText();
  const [confirming, setConfirming] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const confirmButton = useRef<HTMLButtonElement>(null);
  const confirmationId = useId();

  useLayoutEffect(() => {
    if (confirming) confirmButton.current?.focus();
  }, [confirming]);

  function confirmRemoval() {
    const target = button.current;
    if (!target || target.disabled || target.closest("[inert]")) return;
    const focused = target.ownerDocument.activeElement;
    setConfirming(false);
    onRemove(focused === target || !!confirmation.current?.contains(focused));
  }

  function closeConfirmation() {
    setConfirming(false);
    button.current?.focus({ preventScroll: true });
  }

  return <>
    <HoldToDeleteButton buttonRef={button} className="editor-photo-remove" disabled={disabled} aria-describedby={hintId}
      iconLabel={label??text("Remove photo {number}", { number:number??0 })} aria-expanded={confirming} aria-controls={confirming ? confirmationId : undefined}
      title={t("Hold for 2 seconds to remove", "Nhấn giữ 2 giây để gỡ ảnh")}
      onHold={confirmRemoval} onTap={() => setConfirming(true)}/>
    {confirming && <div ref={confirmation} id={confirmationId} className="editor-photo-remove-confirmation"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setConfirming(false); }}
      onKeyDown={event => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        closeConfirmation();
      }}>
      <button ref={confirmButton} type="button" className="text-link text-danger" onClick={confirmRemoval}
        aria-label={label??t(`Confirm removal of photo ${number}`, `Xác nhận gỡ ảnh ${number}`)}>{t("Confirm removal", "Xác nhận gỡ ảnh")}</button>
      <button type="button" className="text-link" onClick={closeConfirmation}>{text("Cancel")}</button>
    </div>}
  </>;
}
