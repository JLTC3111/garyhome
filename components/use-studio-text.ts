"use client";

import studioMessages from "@/data/studio-vi.json";
import { addTranslations, studioText } from "@/lib/studio-i18n";
import { useSite } from "./site-context";

// Studio only. A component that public pages also load calls studioText itself, so that
// visitors do not download these messages.
addTranslations(studioMessages);

export function useStudioText() {
  const { language } = useSite();
  return (message: string, values?: Record<string, string | number>) => studioText(message, language, values);
}
