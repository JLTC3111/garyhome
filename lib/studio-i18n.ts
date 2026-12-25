import siteMessages from "@/data/site-vi.json";
import type { Language } from "./types";

// Public pages carry only the messages they can show. Studio adds its own when it loads.
const translations = new Map(Object.entries(siteMessages));
export function addTranslations(messages: Record<string, string>) {
  for (const [english, vietnamese] of Object.entries(messages)) translations.set(english, vietnamese);
}

const labels: Record<string, string> = {
  new: "New",
  contacted: "Contacted",
  scheduled: "Viewing scheduled",
  closed: "Closed",
  published: "Published",
  draft: "Draft",
  archived: "Archived",
  viewing: "Viewing request",
  general: "General enquiry",
  landlord: "Landlord enquiry",
};

export function studioText(message: string, language: Language, values: Record<string, string | number> = {}) {
  const english = Object.hasOwn(labels, message) ? labels[message] : message;
  const translated = language === "vi" ? translations.get(english) ?? english : english;
  return translated.replace(/\{(\w+)\}/g, (placeholder, key: string) => Object.hasOwn(values, key) ? String(values[key]) : placeholder);
}
