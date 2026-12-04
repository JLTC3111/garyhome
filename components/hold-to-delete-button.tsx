"use client";

import { HoldToDelete, type HoldToConfirmProps } from "./hold-to-confirm";

export function HoldToDeleteButton({ children, ...props }: HoldToConfirmProps) {
  return <HoldToDelete {...props} legacyAppearance iconOnly={!children}>{children}</HoldToDelete>;
}
