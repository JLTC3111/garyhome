import type { ExchangeRate, Language, Neighbourhood, PriceCurrency, Property } from "./types";
import { convertBudget, currencyValue } from "./currency.ts";
import { propertyPrice } from "./property-pricing.ts";
import { newestFirst } from "./property-order.ts";
import { amenityLabel, canonicalAmenity, isPublicRental, listingCode } from "./rentals.ts";
import { normalizeListingId } from "./listing-id.ts";
export type Filters = { q?: string; district?: string; type?: string; min?: string; max?: string; currency?: string; beds?: string; baths?: string; amenity?: string; listing?: string; id?: string; sort?: string };
export type SearchBudget = { currency: PriceCurrency; min: string; max: string };

export function budgetForCurrency(filters: Pick<Filters, "min" | "max" | "currency">, currency: PriceCurrency, rate?: ExchangeRate | null): SearchBudget {
  const budget = { currency: currencyValue(filters.currency), min: filters.min || "", max: filters.max || "" };
  const min = convertBudget(budget.min, budget.currency, currency, rate, "min");
  const max = convertBudget(budget.max, budget.currency, currency, rate, "max");
  return min === null || max === null ? budget : { currency, min, max };
}
export function normalize(value: string) { return value.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/g,"d"); }
/** Words without accents, for the names in the staff Listings table. */
export function propertySearchTerms(query: string) {
  return normalize(query).trim().split(/\s+/).filter(Boolean);
}

type Places = { properties: readonly Pick<Property, "address">[]; neighbourhoods: readonly Pick<Neighbourhood, "name">[] };
// The kind of place is not part of its name: "phố Vũ Miên", "Vu Mien Street".
const placeKinds = ["khu đô thị", "chung cư", "căn hộ", "tòa nhà", "phố", "đường", "ngõ", "ngách", "phường", "quận", "street", "road", "ward", "district"];
const placeKind = new RegExp(`(^|[\\s,])(?:${placeKinds.join("|")})(?=[\\s,.]|$)`, "giu");

/** Street and area names found in the addresses, such as " vu mien" and " tay ho". */
function placeNames({ properties, neighbourhoods }: Places) {
  const places = new Set([...properties.map(property => property.address), ...neighbourhoods.map(area => area.name)]);
  return [...places].flatMap(place =>
    place.normalize("NFC").replace(placeKind, "$1,").match(/\p{Lu}[\p{L}\p{N}]*(?:\s+\p{Lu}[\p{L}\p{N}]*)+/gu) ?? [],
  ).map(name => " " + normalize(name).replace(/\s+/g, " "));
}

/**
 * The terms of a keyword search. A street or area name stays one term with a space in it,
 * because its words mean something else alone: "vu" is also in "dịch vụ", "mien" in "miễn phí".
 */
export function readKeywords(query: string, places: Places): string[] {
  const words = query.normalize("NFC").toLowerCase().split(/[^\p{L}\p{M}\p{N}-]+/u).filter(word => /[\p{L}\p{N}]/u.test(word));
  const names = words.length > 1 ? placeNames(places) : [];
  const isName = (from: number, to: number) => {
    const typed = " " + normalize(words.slice(from, to).join(" "));
    // Only the last word may still be half typed.
    return names.some(name => to === words.length ? name.includes(typed) : name.endsWith(typed));
  };
  const terms: string[] = [];
  for (let start = 0, end = 0; start < words.length; start = end) {
    end = start + 1;
    // Take the longest name from here. An address without commas, "Vu Mien Tay Ho", still holds two.
    for (let next = end + 1; next <= words.length; next++) {
      const second = end > start + 1 && next > end + 1 && isName(end, next);
      if (!second && isName(start, next)) end = next;
    }
    terms.push(words.slice(start, end).join(" "));
  }
  if (!terms.some(term => term.includes(" "))) return terms;
  return terms.filter(term => !placeKinds.some(kind => term === kind || term === normalize(kind)));
}

// Accents, and the characters of a word, in NFD text. Classes such as \p{L} would make each
// pattern slow to build, and one search builds many.
const ACCENTS = "\\u0300-\\u036f", WORD = `0-9A-Za-z²\\u00c0-\\u024f${ACCENTS}`, LETTER = `[${WORD}]`, GAP = `[^${WORD}]`;
// NFD keeps đ as one letter, and people type m2 for m².
const spellings: Record<string, string> = { d: "dđ", 2: "2²" };
function letter(char: string, capital = false) {
  const small = spellings[char] ?? char;
  return `[${capital ? "" : small}${small.toUpperCase()}][${ACCENTS}]*`;
}

function wordPattern(word: string, unfinished: boolean) {
  const typed = word.normalize("NFKD");
  // Accents count once they are typed, so "chợ" does not find "cho thuê".
  const accents = (typed.match(/[\p{M}đ]/gu) ?? []).map(accent => `(?=${LETTER}*[${accent}${accent.toUpperCase()}])`).join("");
  // "wifi" also finds "Wi-Fi".
  const letters = [...typed.replace(/\p{M}/gu, "")].map(char => char === "-" ? `${GAP}*` : `${letter(char)}-?`).join("");
  if (unfinished) return `${accents}${letters}${LETTER}*`;
  // A Vietnamese word is one syllable, so "vu" is not part of "khu vực".
  const whole = `${accents}${letters}(?!${LETTER})`;
  // English words go on: "bed" finds "bedroom". Numbers do not: "2" is not part of "20".
  return accents ? whole : `(?:${whole}|(?!${LETTER}*[${ACCENTS}đĐ])${letters}${/\d$/.test(typed) ? "(?!\\d)" : ""}${LETTER}*)`;
}

// Names have capitals, which tells "Vũ Miên" from "dịch vụ miễn phí". "Hanoi" is also Hà Nội.
function namePattern(name: string) {
  return normalize(name).split(" ").map(([first, ...rest], index) =>
    (index ? `(?:[^\\S\\n]+${letter(first, true)}|${letter(first)})` : letter(first, true)) + rest.map(char => letter(char)).join(""),
  ).join("") + `${LETTER}*`;
}

/** Finds any of the terms in NFD text. The first group is the character before the match. */
export function keywordPattern(terms: string[], flags = "u", unfinished = false) {
  return new RegExp(`(^|${GAP})(?:${terms.map(term => term.includes(" ") ? namePattern(term) : wordPattern(term, unfinished)).join("|")})`, flags);
}

function searchableFields(p: Property, area?: string, language: Language = "en") {
  const bilingual = (en?: string, vi?: string) => language === "vi" ? [vi, en] : [en, vi];
  return [
    ...bilingual(p.title_en, p.title_vi), p.address, area,
    ...bilingual(p.location_en, p.location_vi), ...bilingual(p.overview_en, p.overview_vi),
    ...bilingual(p.description_en, p.description_vi),
    ...p.amenities.flatMap(value => [...bilingual(amenityLabel(value,"en"), amenityLabel(value,"vi")), value]),
    p.property_type, listingCode(p), p.district_slug,
  ].filter((value): value is string => typeof value === "string" && !!value.trim());
}

export function propertyMatchExcerpt(p: Property, terms: string[], title: string, area: string, language: Language) {
  const visible = [title, p.address, area].join("\n").normalize("NFD");
  const remaining = terms.filter(term => !keywordPattern([term]).test(visible));
  if (!remaining.length) return "";
  const keyword = keywordPattern(remaining);
  for (const field of searchableFields(p, area, language)) {
    const text = field.trim().normalize("NFD"), match = keyword.exec(text);
    if (!match) continue;
    const words = field.trim().split(/\s+/);
    const index = text.slice(0, match.index + match[1].length).split(/\s+/).length - 1;
    const start = Math.max(0, index - 4), end = Math.min(words.length, start + 16);
    return `${start ? "… " : ""}${words.slice(start,end).join(" ")}${end < words.length ? " …" : ""}`;
  }
  return "";
}

function withKeywords(properties: Property[], terms: string[], areas: Map<string, string>) {
  if (!terms.length) return properties;
  const texts = properties.map(p => searchableFields(p, areas.get(p.district_slug)).join("\n").normalize("NFD"));
  const having = (unfinished: boolean) => {
    const keywords = terms.map((term, index) => keywordPattern([term], "u", unfinished && index === terms.length - 1));
    return properties.filter((_, index) => keywords.every(keyword => keyword.test(texts[index])));
  };
  const found = having(false);
  // No home has these words, so the last one may be half typed, such as "trươ" for "trường".
  return found.length ? found : having(true);
}
export function normalizePropertyId(value: string) {
  const id = value.trim().toUpperCase().replace(/[\u2010-\u2015\u2212]/g, "-");
  return normalizeListingId(id) ?? id;
}
export const searchFilters = ["q", "district", "type", "beds", "baths", "id", "min", "max", "amenity"] as const;
const filterKeys = new Set<string>([...searchFilters, "currency", "listing", "sort"]);
export function readFilters(params:Pick<URLSearchParams,"entries"|"getAll">):Filters {
  const result = Object.fromEntries([...params.entries()].filter(([key]) => filterKeys.has(key)));
  const amenities = params.getAll("amenity");
  if (amenities.length) result.amenity = amenities.join(",");
  return result;
}
export function filterProperties(properties: Property[], filters: Filters, options: {
  currency?: PriceCurrency; exchangeRate?: ExchangeRate | null;
  neighbourhoods?: readonly Pick<Neighbourhood,"slug"|"name">[];
} = {}): Property[] {
  const terms=readKeywords(filters.q||"",{properties,neighbourhoods:options.neighbourhoods??[]});
  const areas=new Map(options.neighbourhoods?.map(area=>[area.slug,area.name]));
  const requested=(filters.amenity||"").split(",").filter(Boolean).map(canonicalAmenity);
  const found=withKeywords(properties.filter(isPublicRental),terms,areas).filter(p=>{
    const type=filters.type;
    const matchesType=!type || (type==="Apartment" ? ["Apartment","Studio"].includes(p.property_type) : type==="Villa/Duplex" ? ["Villa/Duplex","House & Villa"].includes(p.property_type) : type==="Vinhomes" ? p.property_type==="Vinhomes" || /vinhomes/i.test(p.title_en+" "+p.title_vi+" "+p.address) : p.property_type===type);
    const id=normalizePropertyId(filters.id||"");const code=normalizePropertyId(listingCode(p));
    const budget=propertyPrice(p,currencyValue(filters.currency),options.exchangeRate,false);
    return matchesType &&
      (!filters.district||p.district_slug===filters.district) &&
      (!(filters.min||filters.max)||(p.price_period||"month")==="month") &&
      (!filters.min||(budget!==null&&(budget.max??budget.min)>=Number(filters.min))) &&
      (!filters.max||(budget!==null&&budget.min<=Number(filters.max))) &&
      (!filters.beds||(filters.beds==="0"?p.bedrooms===0:p.bedrooms>=Number(filters.beds))) &&
      (!filters.baths||(p.bathrooms!==null&&p.bathrooms>=Number(filters.baths))) &&
      requested.every(a=>p.amenities.some(value=>canonicalAmenity(value)===a)) &&
      (!id||code===id||p.id.toUpperCase()===id) &&
      (!filters.listing||filters.listing==="rent");
  });
  const price=(p:Property)=>propertyPrice(p,options.currency??currencyValue(filters.currency),options.exchangeRate,false)?.min;
  return found.sort((a,b)=>filters.sort==="price-low"?(price(a)??Infinity)-(price(b)??Infinity):filters.sort==="price-high"?(price(b)??-Infinity)-(price(a)??-Infinity):newestFirst(a,b));
}
