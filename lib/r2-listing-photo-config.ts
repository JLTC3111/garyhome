import { runtimeEnv } from "./runtime-env";

export type R2ListingPhotoConfig =
  | { provider: "r2"; configured: false }
  | { provider: "r2"; configured: true; bucket: string; publicOrigin: string };

export type R2ListingPhotoCredentials = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicOrigin: string;
};

export function r2ListingPhotoSettings(): {
  config: R2ListingPhotoConfig;
  credentials: R2ListingPhotoCredentials | null;
} | null {
  const runtime = runtimeEnv as Record<string, string | undefined>;
  const read = (name: string) => runtime[name] || process.env[name] || "";
  const branch = read("BRANCH").toLowerCase();
  const names = ["R2_ACCOUNT_ID_R2MIGRATION", "R2_ACCESS_KEY_ID_R2MIGRATION", "R2_SECRET_ACCESS_KEY_R2MIGRATION",
    "R2_BUCKET_R2MIGRATION", "R2_PUBLIC_ORIGIN_R2MIGRATION"];
  if (branch && branch !== "r2migration") return null;
  if (branch !== "r2migration" && !names.some(name => runtime[name] !== undefined || process.env[name] !== undefined)) return null;

  const [accountId, accessKeyId, secretAccessKey, bucket, rawOrigin] = names.map(read);
  const origin = URL.canParse(rawOrigin) ? new URL(rawOrigin) : null;
  // This first pilot is scoped to the dedicated test bucket. The production
  // application continues to use its existing storage configuration.
  const stagingBackend = read("SUPABASE_URL_R2MIGRATION");
  if (!stagingBackend || stagingBackend === read("SUPABASE_URL") || !read("SUPABASE_PUBLISHABLE_KEY_R2MIGRATION") || !read("SUPABASE_SECRET_KEY_R2MIGRATION") ||
    !/^[a-f0-9]{32}$/.test(accountId) || !accessKeyId || !secretAccessKey || bucket !== "garyhome-r2-staging" ||
    !origin || origin.protocol !== "https:" || origin.username || origin.password || origin.port ||
    origin.pathname !== "/" || origin.search || origin.hash || origin.hostname.endsWith(".r2.cloudflarestorage.com")) {
    return { config: { provider: "r2", configured: false }, credentials: null };
  }
  const publicOrigin = origin.origin;
  return {
    config: { provider: "r2", configured: true, bucket, publicOrigin },
    credentials: { accountId, accessKeyId, secretAccessKey, bucket, publicOrigin },
  };
}
