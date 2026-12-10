"use client";

import { useSyncExternalStore } from "react";
import { useMotionPreference } from "./use-motion-preference";

const storageKey = "gary-home-festive-motion";
const changeEvent = "gary-home:festive-motion";
type MotionPreference = "off" | "on" | "explicit";
let storageFallback: MotionPreference | undefined;
let explicitMotion = false;

function read(): MotionPreference {
  if (storageFallback !== undefined) return storageFallback;
  try {
    if (localStorage.getItem(storageKey) === "off") return "off";
  } catch { /* Fall back to the default for this document. */ }
  return explicitMotion ? "explicit" : "on";
}

function subscribe(notify: () => void) {
  function onStorage(event: StorageEvent) {
    if (event.key !== storageKey && event.key !== null) return;
    storageFallback = undefined;
    explicitMotion = false;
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
  const reduced = useMotionPreference();
  const preference = useSyncExternalStore(subscribe, read, serverPreference);

  function setEnabled(enabled: boolean) {
    explicitMotion = enabled && reduced;
    try {
      localStorage.setItem(storageKey, enabled ? "on" : "off");
      storageFallback = undefined;
    } catch {
      storageFallback = enabled ? (explicitMotion ? "explicit" : "on") : "off";
    }
    window.dispatchEvent(new Event(changeEvent));
  }

  return { enabled: preference !== "off" && (!reduced || preference === "explicit"), reduced, setEnabled };
}
