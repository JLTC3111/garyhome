import { runtimeEnv } from "./runtime-env";

export type R2ListingBuckets = { draftBucket: string; deletionBucket: string };

export type R2ListingPhotoConfig =
  | { provider: "r2"; configured: false }
  | { provider: "r2"; configured: true; bucket: string; publicOrigin: string; lifecycle?: R2ListingBuckets; lifecycleConfigured?: boolean };

export type R2ListingPhotoCredentials = {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  publicOrigin: string;
  lifecycle?: R2ListingBuckets;
};

export function r2ListingPhotoSettings(): {
  config: R2ListingPhotoConfig;
  credentials: R2ListingPhotoCredentials | null;
} | null {
  const runtime = runtimeEnv as Record<string, string | undefined>;
  const read = (name: string) => runtime[name] || process.env[name] || "";
  const branch = read("BRANCH").toLowerCase();
  const bases = ["R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "R2_PUBLIC_ORIGIN"];
  const present = (name:string) => runtime[name]!==undefined||process.env[name]!==undefined;
  const staging = branch === "r2migration" || (!branch && bases.some(name=>present(`${name}_R2MIGRATION`)));
  const production = !staging && (branch === "main" || (!branch && bases.some(name=>present(`${name}_PRODUCTION`))));
  if (!staging && !production) return null;
  const suffix = staging ? "R2MIGRATION" : "PRODUCTION";
  const names = bases.map(name=>`${name}_${suffix}`);
  if (!staging && !names.some(present)) return null;

  const [accountId, accessKeyId, secretAccessKey, bucket, rawOrigin] = names.map(read);
  const origin = URL.canParse(rawOrigin) ? new URL(rawOrigin) : null;
  const stagingBackend = read("SUPABASE_URL_R2MIGRATION");
  const validBackend = staging
    ? Boolean(stagingBackend && stagingBackend !== read("SUPABASE_URL") && read("SUPABASE_PUBLISHABLE_KEY_R2MIGRATION") && read("SUPABASE_SECRET_KEY_R2MIGRATION"))
    : Boolean(!["SUPABASE_URL_R2MIGRATION","SUPABASE_PUBLISHABLE_KEY_R2MIGRATION","SUPABASE_SECRET_KEY_R2MIGRATION"].some(present) &&
        read("SUPABASE_URL") && read("SUPABASE_PUBLISHABLE_KEY") && (read("SUPABASE_SECRET_KEY")||read("SUPABASE_SERVICE_ROLE_KEY")));
  if (!validBackend || !/^[a-f0-9]{32}$/.test(accountId) || !accessKeyId || !secretAccessKey ||
    bucket !== (staging ? "garyhome-r2-staging" : "garyhome-r2-production") ||
    !origin || origin.protocol !== "https:" || origin.username || origin.password || origin.port ||
    origin.pathname !== "/" || origin.search || origin.hash || origin.hostname.endsWith(".r2.cloudflarestorage.com")) {
    return { config: { provider: "r2", configured: false }, credentials: null };
  }
  const publicOrigin = origin.origin;
  const draftBucket=read(`R2_DRAFT_BUCKET_${suffix}`),deletionBucket=read(`R2_DELETION_BUCKET_${suffix}`);
  const lifecycle=draftBucket===`${bucket}-drafts`&&deletionBucket===`${bucket}-deletion`?{draftBucket,deletionBucket}:undefined;
  return {
    config: {provider:"r2",configured:true,bucket,publicOrigin,
      ...(draftBucket||deletionBucket?{lifecycleConfigured:!!lifecycle}:{}),...(lifecycle?{lifecycle}:{})},
    credentials: {accountId,accessKeyId,secretAccessKey,bucket,publicOrigin,...(lifecycle?{lifecycle}:{})},
  };
}
