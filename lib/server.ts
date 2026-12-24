import { runtimeEnv } from "./runtime-env";
import { homeRuntimeValue as value, usesStagingBackend } from "./home-deployment";
import { createClient } from "@supabase/supabase-js";
import { seed } from "./seed";
import type { Content } from "./types";
import { fetchWithDeadline } from "./requests";
import { ContentReadError, isListingPage, readPublishedContent } from "./public-content";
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
    const content = isListingPage(scope)
      ? await cachedPublicRead(["listing-page", scope], async () => listingPageContent(await readPublishedContent(db, undefined, scope), scope))
      : await cachedPublicRead(["content", scope ?? "all"], () => readPublishedContent(db, undefined, scope));
    return { content, configured: true, error: false };
  } catch (error) {
    // Log identifiers only: SDK error details can contain URLs and credentials.
    console.warn("[Gary Home] Public content unavailable", error instanceof ContentReadError
      ? { resource: error.resource, status: error.status, code: error.code }
      : { type: error instanceof Error ? error.name : "UnknownError" });
    return { content: allowSeed ? seed : unavailableContent(), configured: true, error: true };
  }
}
