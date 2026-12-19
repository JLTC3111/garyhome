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

export type R2ListingPhotoProgress = ListingUploadProgress | {phase:"verifying";retrying:boolean};

function putWithUploadProgress(body: Blob, headers: Record<string,string>, signal: AbortSignal,
  onBytes: (loaded: number) => void, onSent: () => void): Promise<Response> {
  signal.throwIfAborted();
  return new Promise((resolve,reject)=>{
    const xhr = new XMLHttpRequest();
    const abort = () => xhr.abort();
    const cleanup = () => signal.removeEventListener("abort",abort);
    const fail = (error: unknown) => {cleanup();reject(error);};
    xhr.upload.onprogress=event=>onBytes(Math.min(body.size,event.loaded));
    xhr.upload.onload=onSent;
    xhr.open("PUT","/api/admin/r2-listing-photos");
    xhr.timeout=60000;
    for (const [name,value] of Object.entries(headers)) xhr.setRequestHeader(name,value);
    xhr.onload=()=>{
      cleanup();
      if (!xhr.status) {reject(new TypeError("R2 upload connection failed"));return;}
      resolve(new Response([204,205,304].includes(xhr.status)?null:xhr.responseText,{status:xhr.status}));
    };
    xhr.onerror=()=>fail(new TypeError("R2 upload connection failed"));
    xhr.ontimeout=()=>fail(new RequestTimeoutError());
    xhr.onabort=()=>fail(signal.reason??new DOMException("Upload cancelled","AbortError"));
    signal.addEventListener("abort",abort,{once:true});
    if (signal.aborted) {fail(signal.reason);return;}
    try {xhr.send(body);}catch(error){fail(error);}
  });
}

export async function uploadR2ListingPhoto(client: SupabaseClient, body: Blob, listingId: string, plan: R2PlannedListingPhoto,
  expectedUserId: string | undefined, signal: AbortSignal, onProgress?: (progress: R2ListingPhotoProgress) => void) {
  const startedAt = Date.now();
  const send = async (retrying: boolean) => {
    const auth = await sessionHeaders(client,expectedUserId,signal);
    const reportBytes = (bytes: number) => onProgress?.({phase:"uploading",bytes,total:body.size,
      percent:Math.min(100,Math.round(bytes/body.size*100)),startedAt,lastActivityAt:Date.now(),retrying});
    reportBytes(0);
    const headers = {...auth,"Content-Type":plan.mime,"X-Gary-Listing-Id":listingId,
      "X-Gary-Photo-Key":plan.path,"X-Gary-Photo-Filename":encodeURIComponent(plan.filename)};
    const response = onProgress && typeof XMLHttpRequest !== "undefined"
      ? await putWithUploadProgress(body,headers,signal,reportBytes,()=>onProgress({phase:"verifying",retrying}))
      : await fetchWithDeadline("/api/admin/r2-listing-photos",{method:"PUT",signal,credentials:"omit",body,headers},60000);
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
