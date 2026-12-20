import { createMediaCleanup } from "./worker.mjs";
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { createR2Adapter } from "../_shared/storage/r2.mjs";
import { createStorage } from "../_shared/storage/index.mjs";

// Each project is configured with exactly one bucket. Legacy Supabase cleanup
// is available even when R2 has not been enabled for that project.
function r2CleanupSettings() {
  const staging=Deno.env.get("R2_BUCKET_R2MIGRATION");
  const production=Deno.env.get("R2_BUCKET_PRODUCTION");
  if (Boolean(staging)===Boolean(production)) return undefined;
  const suffix=staging?"R2MIGRATION":"PRODUCTION";
  const accountId=Deno.env.get(`R2_ACCOUNT_ID_${suffix}`);
  const accessKeyId=Deno.env.get(`R2_ACCESS_KEY_ID_${suffix}`);
  const secretAccessKey=Deno.env.get(`R2_SECRET_ACCESS_KEY_${suffix}`);
  const bucket=staging||production;
  const origin=Deno.env.get(`R2_PUBLIC_ORIGIN_${suffix}`);
  if (!accountId||!accessKeyId||!secretAccessKey||!bucket||bucket!==(staging?"garyhome-r2-staging":"garyhome-r2-production")||!origin) return undefined;
  try {
    const publicOrigin=new URL(origin).origin;
    const draftBucket=Deno.env.get(`R2_DRAFT_BUCKET_${suffix}`),deletionBucket=Deno.env.get(`R2_DELETION_BUCKET_${suffix}`);
    const lifecycle=draftBucket===`${bucket}-drafts`&&deletionBucket===`${bucket}-deletion`?{draftBucket,deletionBucket}:undefined;
    const signer=new AwsClient({accessKeyId,secretAccessKey,service:"s3",region:"auto",retries:0});
    const storage=createStorage({adapters:{r2:createR2Adapter({accountId,signer,publicOrigins:{[bucket]:origin},
      fetcher:input=>fetch(input,{signal:AbortSignal.timeout(8000)})})},buckets:[{provider:"r2",bucket,publicRead:true},
        ...(lifecycle?[{provider:"r2" as const,bucket:lifecycle.draftBucket,publicRead:false},{provider:"r2" as const,bucket:lifecycle.deletionBucket,publicRead:false}]:[])]});
    return {storage,bucket,publicOrigin,...(lifecycle?{lifecycle}:{})};
  } catch {
    console.warn("Home R2 cleanup configuration is invalid");
    return undefined;
  }
}


Deno.serve(createMediaCleanup({
  url: Deno.env.get("SUPABASE_URL"),
  publishable: Deno.env.get("SUPABASE_PUBLISHABLE_KEY") || Deno.env.get("SUPABASE_ANON_KEY"),
  service: Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),
  cronSecret: Deno.env.get("HOME_MEDIA_CRON_SECRET"),
  r2: r2CleanupSettings(),
}));
