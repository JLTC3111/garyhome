import type { SupabaseClient } from "@supabase/supabase-js";
import type { R2PlannedListingPhoto } from "./listing-gallery-checkpoint";
import type { ListingUploadProgress } from "./listing-file-upload";
import { fetchWithDeadline, RequestTimeoutError } from "./requests";

class R2ListingUploadError extends Error {
  constructor(readonly code: string, readonly status?: number, readonly providerStatus?: number, readonly providerCode?: string) { super(code); this.name = "R2ListingUploadError"; }
}

async function sessionHeaders(client: SupabaseClient, expectedUserId: string | undefined, signal: AbortSignal) {
  signal.throwIfAborted();
  const {data,error} = await client.auth.getSession();
  signal.throwIfAborted();
  if (error || !data.session?.access_token || expectedUserId && data.session.user.id !== expectedUserId) {
    throw new R2ListingUploadError("session_expired",401);
  }
  return {Authorization:`Bearer ${data.session.access_token}`};
}

function samePhoto(value: unknown, expected: R2PlannedListingPhoto) {
  const photo = value as R2PlannedListingPhoto | null;
  return !!photo && photo.provider === "r2" && photo.bucket === expected.bucket && photo.path === expected.path &&
    photo.url === expected.url && photo.bytes === expected.bytes && photo.mime === expected.mime && photo.filename === expected.filename;
}

async function readResponse(response: Response) {
  const data = await response.json().catch(()=>null) as {error?: unknown; photo?: unknown; providerStatus?: unknown; providerCode?: unknown} | null;
  if (!response.ok) throw new R2ListingUploadError(typeof data?.error === "string" ? data.error : "r2_upload_unconfirmed",response.status,
    typeof data?.providerStatus === "number" ? data.providerStatus : undefined,
    typeof data?.providerCode === "string" && /^[a-z_]+$/.test(data.providerCode) ? data.providerCode : undefined);
  return data?.photo;
}

export async function uploadR2ListingPhoto(client: SupabaseClient, body: Blob, listingId: string, plan: R2PlannedListingPhoto,
  expectedUserId: string | undefined, signal: AbortSignal, onProgress?: (progress: ListingUploadProgress) => void) {
  const startedAt = Date.now();
  const send = async (retrying: boolean) => {
    const auth = await sessionHeaders(client,expectedUserId,signal);
    onProgress?.({phase:"uploading",bytes:0,total:body.size,percent:0,startedAt,lastActivityAt:Date.now(),retrying});
    const response = await fetchWithDeadline("/api/admin/r2-listing-photos",{
      method:"PUT",signal,credentials:"omit",body,headers:{...auth,"Content-Type":plan.mime,
        "X-Gary-Listing-Id":listingId,"X-Gary-Photo-Key":plan.path,"X-Gary-Photo-Filename":encodeURIComponent(plan.filename)},
    },60000);
    const photo = await readResponse(response);
    if (!samePhoto(photo,plan)) throw new R2ListingUploadError("r2_upload_unconfirmed");
  };
  try { await send(false); }
  catch (error) {
    signal.throwIfAborted();
    const providerRejected = error instanceof R2ListingUploadError && !!error.providerStatus &&
      error.providerStatus < 500 && ![404,408,429].includes(error.providerStatus);
    const transient = !providerRejected && (error instanceof RequestTimeoutError || error instanceof TypeError ||
      error instanceof R2ListingUploadError && (!error.status || error.status>=500) && ["r2_upload_unconfirmed","r2_upload_timeout","r2_unavailable","r2_reservation_unavailable"].includes(error.code));
    if (!transient) throw error;
    // The server reserves and verifies the exact object key and bytes. A
    // single bounded retry can reconcile a write whose response was lost.
    await send(true);
  }
  onProgress?.({phase:"uploading",bytes:body.size,total:body.size,percent:100,startedAt,lastActivityAt:Date.now(),retrying:false});
  return plan.url;
}

export async function recoverR2ListingPhoto(client: SupabaseClient, listingId: string, plan: R2PlannedListingPhoto, signal: AbortSignal) {
  const auth = await sessionHeaders(client,undefined,signal);
  const response = await fetchWithDeadline("/api/admin/r2-listing-photos",{
    method:"POST",signal,credentials:"omit",headers:{...auth,"Content-Type":"application/json"},
    body:JSON.stringify({listingId,path:plan.path}),
  },60000);
  const photo = await readResponse(response);
  return samePhoto(photo,plan);
}
