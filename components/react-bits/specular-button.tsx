"use client";

// Adapted from React Bits Specular Button. See THIRD_PARTY_NOTICES.md.
import type { ButtonHTMLAttributes, PointerEvent } from "react";

type SpecularButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  autoAnimate?: boolean;
};

function steerLight(event: PointerEvent<HTMLButtonElement>) {
  const button = event.currentTarget;
  if (button.disabled || event.pointerType === "touch") return;
  const rect = button.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const x = (event.clientX - rect.left) / rect.width - 0.5;
  const y = (event.clientY - rect.top) / rect.height - 0.5;
  const angle = Math.atan2(x, -y) * 180 / Math.PI;
  button.style.setProperty("--specular-pointer-angle", `${angle}deg`);
  button.dataset.specularPointer = "true";
}

export function SpecularButton({ autoAnimate = false, className = "", type = "button", onPointerMove, onPointerLeave, onPointerCancel, ...props }: SpecularButtonProps) {
  return (
    <button
      {...props}
      type={type}
      className={`button specular-button ${className}`.trim()}
      data-auto-animate={autoAnimate}
      onPointerMove={event => {
        steerLight(event);
        onPointerMove?.(event);
      }}
      onPointerLeave={event => {
        delete event.currentTarget.dataset.specularPointer;
        onPointerLeave?.(event);
      }}
      onPointerCancel={event => {
        delete event.currentTarget.dataset.specularPointer;
        onPointerCancel?.(event);
      }}
    />
  );
}
