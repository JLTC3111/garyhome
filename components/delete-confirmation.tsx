"use client";
import { useOverlayExit } from "./motion-primitives/overlay-exit";
import { useEffect, useId, useRef } from "react";
import { Trash2 } from "lucide-react";
import { HoldToDeleteButton } from "./hold-to-delete-button";
import { useSite } from "./site-context";

export function DeleteConfirmation({title,description,target,busy,error,onCancel,onConfirm,confirmLabel,busyLabel,holdToConfirm}:{title:string;description:string;target:string;busy:boolean;error?:string;onCancel:()=>void;onConfirm:()=>void;confirmLabel?:string;busyLabel?:string;holdToConfirm?:boolean}){
 const {t}=useSite(),id=useId(),dialog=useRef<HTMLDialogElement>(null);
 const exiting = useOverlayExit(dialog);
 const deletingLabel=busyLabel??t("Deleting…","Đang xóa…");
 useEffect(()=>{const node=dialog.current,opener=document.activeElement instanceof HTMLElement?document.activeElement:null;node?.showModal();return()=>{node?.close();if(opener?.isConnected)opener.focus({preventScroll:true});};},[]);
 return <dialog ref={dialog} data-ui-exiting={exiting || undefined} inert={exiting} className="delete-dialog" role="alertdialog" aria-modal="true" aria-labelledby={`${id}-title`} aria-describedby={`${id}-description`} onCancel={event=>{event.preventDefault();if(!busy)onCancel();}} onKeyDown={event=>{if(event.key==="Escape")event.stopPropagation();}}>
  <h2 id={`${id}-title`}>{title}</h2><strong className="delete-target">{target}</strong><p id={`${id}-description`}>{description}</p>
  {error&&<p className="form-error" role="alert">{error}</p>}
  {holdToConfirm&&<p id={`${id}-hold`}>{t("Hold the button for 2 seconds. With a keyboard, hold Space or Enter.","Nhấn giữ nút trong 2 giây. Nếu dùng bàn phím, giữ phím Cách hoặc Enter.")}</p>}
  <div className="delete-dialog-actions">
   <button data-button-variant="cancel" autoFocus type="button" className="button button-outline" disabled={busy} onClick={onCancel}>{t("Cancel","Hủy")}</button>
   {holdToConfirm?<HoldToDeleteButton className="button button-danger-outline" disabled={busy||exiting} aria-busy={busy||undefined} aria-describedby={`${id}-hold`} onHold={onConfirm}>
    {busy?deletingLabel:confirmLabel||t("Hold to delete","Nhấn giữ để xóa")}
   </HoldToDeleteButton>:<button data-button-variant="danger-primary" type="button" className="button button-danger" disabled={busy} onClick={onConfirm}>
    <Trash2 size={17} aria-hidden="true"/>{busy?deletingLabel:confirmLabel||t("Delete","Xóa")}
   </button>}
  </div>
 </dialog>;
}
