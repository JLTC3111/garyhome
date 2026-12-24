export type TextPart = string | { text: string; href: string };

const URL_PART = String.raw`(?:https?:\/\/|www\.)[^\s<>"]+`;
const EMAIL_PART = String.raw`[\w.+-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+`;
// International numbers, or Vietnamese ones starting with 0. Dates such as 03-05-2026 are not phone numbers.
const PHONE_PART = String.raw`(?<![\w.+-])(?!\d{1,2}[-./ ]\d{1,2}[-./ ]\d{4})(?:\+[1-9](?:[ .-]?\d){8,13}|0[2-9](?:[ .-]?\d){8,9})(?!\d)`;
const LINKS = new RegExp(`(${URL_PART})|(${EMAIL_PART})|(${PHONE_PART})`, "gi");

function webAddress(text: string) {
  try {
    const url = new URL(/^www\./i.test(text) ? "https://" + text : text);
    return ["http:", "https:"].includes(url.protocol) && url.hostname.includes(".") ? url.href : null;
  } catch { return null; }
}

/** Splits a message into plain text and web, email or phone links. The visible text is never changed. */
export function linkParts(message: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of message.matchAll(LINKS)) {
    let text = match[0], href: string | null;
    if (match[1]) {
      // Punctuation that ends the sentence is not part of the address.
      text = text.replace(/[.,!?;:'"…]+$/, "");
      if (text.endsWith(")") && !text.includes("(")) text = text.slice(0, -1);
      href = webAddress(text);
    } else href = match[2] ? "mailto:" + text : "tel:" + text.replace(/[^+\d]/g, "");
    if (!href) continue;
    if (match.index > end) parts.push(message.slice(end, match.index));
    parts.push({ text, href });
    end = match.index + text.length;
  }
  if (end < message.length) parts.push(message.slice(end));
  return parts;
}

const EMOJI = String.raw`(?:\p{RI}\p{RI}|\p{Extended_Pictographic}(?:\p{EMod}|\uFE0F)?(?:\u200D\p{Extended_Pictographic}(?:\p{EMod}|\uFE0F)?)*)`;
const ONLY_EMOJI = new RegExp(`^(?:${EMOJI}\\s*){1,3}$`, "u");
/** One to three emojis and nothing else, which are shown large and without a bubble. */
export function isEmojiMessage(message: string) {
  return ONLY_EMOJI.test(message.trim());
}
