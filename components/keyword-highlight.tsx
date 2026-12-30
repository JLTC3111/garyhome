import type { ReactNode } from "react";
import { keywordPattern } from "@/lib/property-search";

export function KeywordHighlight({ text, terms }: { text: string; terms: string[] }) {
  if (!terms.length) return text;
  const source = text.normalize("NFD"), parts: ReactNode[] = [];
  let end = 0;
  for (const match of source.matchAll(keywordPattern(terms, "gu"))) {
    const start = match.index + match[1].length;
    parts.push(source.slice(end, start).normalize("NFC"));
    end = match.index + match[0].length;
    parts.push(<mark className="rental-keyword-match" key={start}>{source.slice(start, end).normalize("NFC")}</mark>);
  }
  return [...parts, source.slice(end).normalize("NFC")];
}
