import type { ExchangeRate, PriceCurrency, Property } from "./types";
import type { ListingCreationRecords } from "./listing-provenance.ts";
import { listingCreationDay } from "./listing-provenance.ts";
import { propertyPrice } from "./property-pricing.ts";
import { normalize, propertySearchTerms } from "./property-search.ts";

export type ListingPriceSort = "" | "low" | "high";
export type ListingCreatedSort = "" | "latest" | "earliest";

type PricedListing = Pick<Property, "status" | "price" | "price_max" | "price_vnd" | "price_vnd_max" | "currency" | "price_period">;
type StudioListing = PricedListing & Pick<Property, "id" | "district_slug" | "created_at">;

export function listingPriceBound(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const amount = Number(trimmed);
  return Number.isFinite(amount) && amount >= 0 ? amount : null;
}

export const LISTING_DISTRICT_LIMIT = 5;

/** Adds or removes one neighbourhood. At the limit, another one is not added. */
export function toggleListingDistrict(districts: readonly string[], slug: string): string[] {
  if (districts.includes(slug)) return districts.filter(district => district !== slug);
  return districts.length < LISTING_DISTRICT_LIMIT ? [...districts, slug] : [...districts];
}

/** While someone types a year, the date input reports 0002 or 0202. Wait for the full year. */
export function listingDateBound(value: string): string | null {
  return value >= "2000-01-01" ? value : null;
}

function createdBetween(value: string, from: string | null, to: string | null) {
  if (from === null && to === null) return true;
  const day = listingCreationDay(value);
  return day !== null && (from === null || day >= from) && (to === null || day <= to);
}

function monthlyListing(property: PricedListing) {
  return (property.price_period ?? "month") === "month";
}

function priceRank(property: PricedListing, currency: PriceCurrency, rate?: ExchangeRate | null) {
  const quote = propertyPrice(property, currency, rate, false);
  if (!quote) return { group: 2, amount: 0 };
  return { group: monthlyListing(property) ? 0 : 1, amount: quote.min };
}

function matchesMonthlyRange(property: PricedListing, currency: PriceCurrency, rate: ExchangeRate | null | undefined, minimum: number | null, maximum: number | null) {
  if (minimum === null && maximum === null) return true;
  if (!monthlyListing(property)) return false;
  const quote = propertyPrice(property, currency, rate, false);
  if (!quote) return false;
  const low = quote.min;
  const high = quote.max ?? quote.min;
  return (minimum === null || high >= minimum) && (maximum === null || low <= maximum);
}

export function filterStudioListings<T extends StudioListing>(
  properties: readonly T[],
  options: {
    query: string;
    status: string;
    districts?: readonly string[];
    /** Part of a name, with or without Vietnamese accents. */
    poster?: string;
    createdFrom?: string;
    createdTo?: string;
    records?: ListingCreationRecords;
    createdSort?: ListingCreatedSort;
    /** With both sorts on, the created date comes before the price. */
    createdFirst?: boolean;
    priceSort: ListingPriceSort;
    priceMin?: string;
    priceMax?: string;
    currency?: PriceCurrency;
    exchangeRate?: ExchangeRate | null;
    text: (property: T) => string;
  },
): T[] {
  const query = options.query.toLowerCase();
  const currency = options.currency ?? "USD";
  const minimum = listingPriceBound(options.priceMin ?? "");
  const maximum = listingPriceBound(options.priceMax ?? "");
  const from = listingDateBound(options.createdFrom ?? "");
  const to = listingDateBound(options.createdTo ?? "");
  const names = propertySearchTerms(options.poster ?? "");
  // The same date as in the Created at column.
  const created = (property: T) => options.records?.[property.id]?.created_at || property.created_at;
  const matched = properties.filter(property =>
    (!options.status || property.status === options.status) &&
    (!options.districts?.length || options.districts.includes(property.district_slug)) &&
    names.every(name => normalize(options.records?.[property.id]?.actor_name ?? "").includes(name)) &&
    createdBetween(created(property), from, to) &&
    options.text(property).toLowerCase().includes(query) &&
    matchesMonthlyRange(property, currency, options.exchangeRate, minimum, maximum)
  );
  const { priceSort, createdSort } = options;
  if (!priceSort && !createdSort) return matched;
  const byPrice = (left: T, right: T) => {
    const a = priceRank(left, currency, options.exchangeRate);
    const b = priceRank(right, currency, options.exchangeRate);
    if (a.group !== b.group) return a.group - b.group;
    const delta = a.amount - b.amount;
    return priceSort === "low" ? delta : -delta;
  };
  const byCreated = (left: T, right: T, value: (created: string) => number) => {
    const delta = value(created(left)) - value(created(right));
    return createdSort === "earliest" ? delta : -delta;
  };
  const day = (value: string) => Date.parse(listingCreationDay(value) ?? "");
  // Two listings rarely share an exact time. With both sorts on and the date first, compare
  // days, so that price still orders the listings of one day.
  return matched.slice().sort((a, b) =>
    (priceSort && createdSort && options.createdFirst && byCreated(a, b, day)) ||
    (priceSort && byPrice(a, b)) || (createdSort && byCreated(a, b, Date.parse)) || 0);
}
