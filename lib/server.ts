import { runtimeEnv } from "./runtime-env";
import { homeRuntimeValue as value, usesStagingBackend } from "./home-deployment";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { seed } from "./seed";
import type { Content, Property } from "./types";
import { fetchWithDeadline } from "./requests";
import { ContentReadError, LISTING_BATCH, isListingPage, pageListings, publicContentPath, readListingBatch, readListingIndex, readListingMark, readListingsById, readPublishedContent, showsListings } from "./public-content";
import { listingPageContent } from "./listing-part-files";
import { unstable_cache } from "next/cache";

function backendCredentials() {
  // Keep the URL and keys together in the selected deployment environment.
  if (usesStagingBackend()) {
    return {
      url: value("SUPABASE_URL_R2MIGRATION"),
      key: value("SUPABASE_PUBLISHABLE_KEY_R2MIGRATION"),
      secret: value("SUPABASE_SECRET_KEY_R2MIGRATION"),
    };
  }

  return {
    url: value("SUPABASE_URL"),
    key: value("SUPABASE_PUBLISHABLE_KEY"),
    secret: value("SUPABASE_SECRET_KEY") || value("SUPABASE_SERVICE_ROLE_KEY"),
  };
}

export function backendConfig() {
  const { url, key } = backendCredentials();
  return { url, key };
}

export function backendSecret() {
  return backendCredentials().secret;
}

export function mayShowSeedContent() {
  return process.env.NODE_ENV !== "production" && runtimeEnv.VERCEL_ENV !== "production";
}

// Only use this for anonymous, published reads. The backend origin scopes
// cache entries to the deployment's data source. Failed reads must throw.
export function cachedPublicRead<T>(key: string[], read: () => Promise<T>, revalidate = 60) {
  if (mayShowSeedContent()) return read();
  return unstable_cache(read, ["gary-home-public-v1", backendConfig().url, ...key], { revalidate })();
}

const LISTING_COPY_SECONDS = 24 * 60 * 60;
// Neighbourhoods, authors, settings, activities, display order and articles rarely change.
const CONTENT_SECONDS = 10 * 60;
let heldListings: { mark: string; rows: Property[] } | undefined;

function inBatches<T>(rows: T[]): T[][] {
  return Array.from({ length: Math.ceil(rows.length / LISTING_BATCH) }, (_, i) => rows.slice(i * LISTING_BATCH, (i + 1) * LISTING_BATCH));
}

// All pages share one copy of the published listings, because the complete rows are a
// large download from Supabase. Once a minute a 1 KB read shows whether any of them
// changed, and then only those rows are read again. Treat the rows as read-only.
// Do not call this inside cachedPublicRead: Next.js skips the cache for nested reads.
export async function publishedListings(db: SupabaseClient): Promise<Property[]> {
  try {
    const mark = await cachedPublicRead(["listing-mark"], () => readListingMark(db));
    if (heldListings?.mark === mark) return heldListings.rows;
    const index = await cachedPublicRead(["listing-index", mark], () => readListingIndex(db), LISTING_COPY_SECONDS);
    const copy = new Map<string, Property>();
    const add = (batches: Property[][]) => { for (const row of batches.flat()) copy.set(row.id, row); };
    add(await Promise.all(inBatches(index).map((_, batch) =>
      cachedPublicRead(["listings", String(batch)], () => readListingBatch(db, batch), LISTING_COPY_SECONDS))));
    const edited = inBatches(index.filter(row => copy.get(row.id)?.updated_at !== row.updated_at));
    add(await Promise.all(edited.map(batch => cachedPublicRead(["listing-edits", ...batch.map(row => row.id + "@" + row.updated_at)],
      () => readListingsById(db, batch.map(row => row.id)), LISTING_COPY_SECONDS))));
    heldListings = { mark, rows: index.flatMap(({ id }) => copy.get(id) ?? []) };
    return heldListings.rows;
  } catch (error) {
    // Keep the last complete copy on show. The next page tries again.
    if (!heldListings) throw error;
    console.warn("[Gary Home] Listing changes unavailable", readIssue(error));
    return heldListings.rows;
  }
}

// Log identifiers only: SDK error details can contain URLs and credentials.
function readIssue(error: unknown) {
  return error instanceof ContentReadError
    ? { resource: error.resource, status: error.status, code: error.code }
    : { type: error instanceof Error ? error.name : "UnknownError" };
}

function unavailableContent(): Content {
  return {settings:seed.settings,properties:[],neighbourhoods:[],authors:[],activities:[],editorial:[]};
}
export function publicSupabase(accessToken?: string) {
  const { url, key } = backendConfig();
  return url && key ? createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false }, global: { ...(accessToken ? { headers: { Authorization: `Bearer ${accessToken}` } } : {}), fetch: (input, init) => fetchWithDeadline(input, init, 10000) } }) : null;
}
// Service credentials stay on the server. Routes must enforce fresh staff
// permissions or validated, tightly scoped public intake rules before using
// this client. The secret is never returned by /api/config.
export function staffAdminClient() {
  const { url, secret } = backendCredentials();
  return url && secret ? createClient(url, secret, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: (input, init) => fetchWithDeadline(input, init, 10000) },
  }) : null;
}
export async function loadContent(scope?: string): Promise<{ content: Content; configured: boolean; error: boolean }> {
  const db = publicSupabase();
  const allowSeed = mayShowSeedContent();
  if (!db) return { content: allowSeed ? seed : unavailableContent(), configured: false, error: !allowSeed };
  try {
    // Only cache anonymous, published data. Throwing on a failed read keeps
    // transient backend failures and preview content out of the shared cache.
    const path = scope ? publicContentPath(scope) : undefined;
    // Every listing's own page needs the same small tables.
    const tables = path?.startsWith("/homes/") ? "/homes/listing" : path;
    const [base, listings] = await Promise.all([
      cachedPublicRead(["content-tables", tables ?? "all"], () => readPublishedContent(db, undefined, tables, { withListings: false }), CONTENT_SECONDS),
      showsListings(path) ? publishedListings(db) : null,
    ]);
    const content = listings ? { ...base, ...pageListings(path, listings) } : base;
    return { content: isListingPage(path) ? listingPageContent(content, path) : content, configured: true, error: false };
  } catch (error) {
    console.warn("[Gary Home] Public content unavailable", readIssue(error));
    return { content: allowSeed ? seed : unavailableContent(), configured: true, error: true };
  }
}
