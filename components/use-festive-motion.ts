"use client";

import { useSyncExternalStore } from "react";

const storageKey = "gary-home-festive-motion";
const changeEvent = "gary-home:festive-motion";
export const FESTIVE_PREPAINT = `try{if(localStorage.getItem("${storageKey}")==="off")document.documentElement.setAttribute("data-home-xmas-off","")}catch{}`;
type MotionPreference = "off" | "on";
let storageFallback: MotionPreference | undefined;

function read(): MotionPreference {
  if (storageFallback !== undefined) return storageFallback;
  try {
    if (localStorage.getItem(storageKey) === "off") return "off";
  } catch { /* Fall back to the default for this document. */ }
  return "on";
}

function subscribe(notify: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key !== storageKey && event.key !== null) return;
    storageFallback = undefined;
    notify();
  }
  window.addEventListener(changeEvent, notify);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(changeEvent, notify);
    window.removeEventListener("storage", onStorage);
  };
}

const serverPreference = (): MotionPreference => "on";

export function useFestiveMotion() {
  const preference = useSyncExternalStore(subscribe, read, serverPreference);

  function setEnabled(enabled: boolean) {
    try {
      localStorage.setItem(storageKey, enabled ? "on" : "off");
      storageFallback = undefined;
    } catch {
      storageFallback = enabled ? "on" : "off";
    }
    window.dispatchEvent(new Event(changeEvent));
  }

  return { enabled: preference === "on", setEnabled };
}
