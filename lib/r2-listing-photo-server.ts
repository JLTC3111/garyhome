import { createHash } from "node:crypto";
import { request as httpsRequest } from "node:https";
import { AwsClient } from "aws4fetch";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createR2Adapter } from "../supabase/functions/_shared/storage/r2.mjs";
import { createStorage, storageRef, StorageOperationError, type StorageAdapter } from "../supabase/functions/_shared/storage/index.mjs";
import type { R2ListingPhotoCredentials } from "./r2-listing-photo-config";
import type { R2PlannedListingPhoto } from "./listing-gallery-checkpoint";
import { PROPERTY_IMAGE_CACHE_SECONDS, propertyImageFormat, propertyPhotoStorageKey } from "./property-photo-files";
import { imageOriginalFilename } from "./image-filenames";
import { imageDetails, propertyPhoto } from "./image-optimization.mjs";

const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export type PhotoRecord = {
  provider: "r2"; bucket: string; object_key: string; listing_id: string; upload_owner: string;
  public_origin: string; public_url: string; original_filename: string; mime_type: string;
  bytes: number; sha256: string; state: "reserved" | "ready";
  draft_bucket?: string | null; draft_removed_at?: string | null; published_attached_at?:string|null; publish_token?:string|null;
};

export class R2ListingPhotoError extends Error {
  constructor(readonly code: string, readonly status = 503) { super(code); }
}

// The listing endpoint has a 500 KB limit. Send its signed bytes through Node
// HTTPS directly so framework fetch wrappers cannot turn them into an unknown-
// length stream or cache the HEAD/GET used for verification.
async function sendSignedListingRequest(input: RequestInfo | URL, signal: AbortSignal): Promise<Response> {
  if (!(input instanceof Request)) throw new StorageOperationError("invalid_request");
  const body = input.body ? Buffer.from(await input.arrayBuffer()) : undefined;
  signal.throwIfAborted();
  return new Promise((resolve,reject) => {
    const outgoing = httpsRequest(input.url,{
      method:input.method,headers:Object.fromEntries(input.headers),signal,
    },incoming => {
      const chunks: Buffer[] = [];
      let size = 0;
      incoming.on("data",(chunk: Buffer) => {
        size += chunk.length;
        if (size > propertyPhoto.maxBytes) {
          incoming.destroy(new Error("R2 response exceeded the listing photo limit"));
          return;
        }
        chunks.push(chunk);
      });
      incoming.once("error",reject);
      incoming.once("aborted",()=>reject(new Error("R2 response interrupted")));
      incoming.once("end",() => {
        try {
          const status = incoming.statusCode ?? 502;
          const headers = new Headers();
          for (const [name,value] of Object.entries(incoming.headers)) {
            if (Array.isArray(value)) value.forEach(item=>headers.append(name,item));
            else if (value !== undefined) headers.set(name,value);
          }
          const empty = input.method === "HEAD" || [204,205,304].includes(status);
          resolve(new Response(empty?null:new Uint8Array(Buffer.concat(chunks)),{status,headers}));
        } catch (error) { reject(error); }
      });
    });
    outgoing.once("error",reject);
    outgoing.end(body);
  });
}

export function createListingR2Storage(credentials: R2ListingPhotoCredentials, signal: AbortSignal) {
  const signer = new AwsClient({ accessKeyId: credentials.accessKeyId, secretAccessKey: credentials.secretAccessKey, service: "s3", region: "auto", retries: 0 });
  return createStorage({
    adapters: {r2:createR2Adapter({accountId:credentials.accountId,signer,
      publicOrigins:{[credentials.bucket]:credentials.publicOrigin},fetcher:input=>sendSignedListingRequest(input,signal)})},
    buckets: [{provider:"r2",bucket:credentials.bucket,publicRead:true},
      ...(credentials.lifecycle?[{provider:"r2" as const,bucket:credentials.lifecycle.draftBucket,publicRead:false},
        {provider:"r2" as const,bucket:credentials.lifecycle.deletionBucket,publicRead:false}]:[])],
  });
}

function photoIdentity(credentials: R2ListingPhotoCredentials, listingId: string, path: string) {
  const [prefix,scope,listing,revision,filename,...rest] = path.split("/");
  if (!uuid.test(listingId) || prefix !== "properties" || scope !== "listings" || listing !== listingId ||
      !uuid.test(revision ?? "") || !filename || rest.length || !/^[a-z0-9-]+\.(?:jpg|png|webp|avif)$/.test(filename)) {
    throw new R2ListingPhotoError("invalid_photo",400);
  }
  return {listingId,bucket:credentials.bucket,path,...(credentials.lifecycle?{draftBucket:credentials.lifecycle.draftBucket}:{})};
}

async function record(system: SupabaseClient, actor: string, action: "reserve" | "lookup" | "ready", payload: Record<string, unknown>, signal: AbortSignal) {
  const {data,error} = await system.rpc("home_r2_listing_photo",{p_actor:actor,p_action:action,p_payload:payload}).abortSignal(signal);
  if (error) {
    if (error.code === "42501") throw new R2ListingPhotoError("forbidden",403);
    if (error.code === "PT409" || error.code === "23505") throw new R2ListingPhotoError("reservation_conflict",409);
    if (["PGRST202","42P01","42883"].includes(error.code ?? "")) throw new R2ListingPhotoError("r2_setup_required");
    throw new R2ListingPhotoError("r2_reservation_unavailable");
  }
  return data as PhotoRecord | null;
}

function checkedRecord(photo: PhotoRecord | null, credentials: R2ListingPhotoCredentials, actor: string, listingId: string, path: string, storage: StorageAdapter) {
  if (!photo || photo.provider !== "r2" || photo.bucket !== credentials.bucket || photo.object_key !== path ||
      photo.upload_owner !== actor || photo.listing_id !== listingId || photo.public_origin !== credentials.publicOrigin ||
      (photo.draft_bucket!=null && photo.draft_bucket!==credentials.lifecycle?.draftBucket) ||
      photo.public_url !== storage.publicUrl(storageRef("r2",credentials.bucket,path)) ||
      !Number.isSafeInteger(photo.bytes) || photo.bytes < 1 || photo.bytes > propertyPhoto.maxBytes ||
      !/^[a-f0-9]{64}$/.test(photo.sha256)) throw new R2ListingPhotoError("r2_reservation_unavailable");
  return photo;
}

function plannedPhoto(photo: PhotoRecord): R2PlannedListingPhoto {
  return {provider:"r2",bucket:photo.bucket,path:photo.object_key,url:photo.public_url,filename:photo.original_filename,bytes:photo.bytes,mime:photo.mime_type};
}

export function physicalPhotoBucket(photo: Pick<PhotoRecord,"bucket"|"draft_bucket"|"draft_removed_at">) {
  return photo.draft_bucket&&!photo.draft_removed_at?photo.draft_bucket:photo.bucket;
}

export async function verifyBytes(storage: StorageAdapter, photo: PhotoRecord, signal: AbortSignal, bucket=physicalPhotoBucket(photo)) {
  const ref = storageRef("r2",bucket,photo.object_key);
  const info = await storage.stat(ref);
  if (info.sizeBytes !== photo.bytes || info.contentType !== photo.mime_type) throw new R2ListingPhotoError("upload_conflict",409);
  const reader = (await storage.download(ref,{signal})).getReader();
  const hash = createHash("sha256");
  let size = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const {done,value} = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > photo.bytes) { await reader.cancel(); throw new R2ListingPhotoError("upload_conflict",409); }
      hash.update(value);
    }
  } finally { reader.releaseLock(); }
  if (size !== photo.bytes || hash.digest("hex") !== photo.sha256) throw new R2ListingPhotoError("upload_conflict",409);
}

async function confirmPhoto(system: SupabaseClient, storage: StorageAdapter, credentials: R2ListingPhotoCredentials, photo: PhotoRecord, signal: AbortSignal) {
  await verifyBytes(storage,photo,signal);
  if (photo.state === "ready") return plannedPhoto(photo);
  const identity = photoIdentity(credentials,photo.listing_id,photo.object_key);
  const ready = checkedRecord(await record(system,photo.upload_owner,"ready",{...identity,sha256:photo.sha256},signal),
    credentials,photo.upload_owner,photo.listing_id,photo.object_key,storage);
  if (ready.state !== "ready") throw new R2ListingPhotoError("r2_reservation_unavailable");
  return plannedPhoto(ready);
}

export async function saveR2ListingPhoto(system: SupabaseClient, storage: StorageAdapter, credentials: R2ListingPhotoCredentials,
  actor: string, listingId: string, path: string, rawFilename: string, mime: string, bytes: Uint8Array, signal: AbortSignal) {
  const identity = photoIdentity(credentials,listingId,path);
  if (!bytes.length || bytes.length > propertyPhoto.maxBytes) throw new R2ListingPhotoError("invalid_photo_size",413);
  const format = propertyImageFormat(bytes,bytes.length);
  const details = imageDetails(bytes);
  let filename: string;
  try { filename = imageOriginalFilename(rawFilename); } catch { throw new R2ListingPhotoError("invalid_photo",400); }
  if (!format || !details || details.type !== mime || format.contentType !== mime ||
      propertyPhotoStorageKey(filename,format.extension,path.split("/")[3],listingId) !== path) {
    throw new R2ListingPhotoError("invalid_photo",400);
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const photo = checkedRecord(await record(system,actor,"reserve",{...identity,publicOrigin:credentials.publicOrigin,filename,mime,bytes:bytes.length,sha256},signal),
    credentials,actor,listingId,path,storage);
  signal.throwIfAborted();
  let writeError: StorageOperationError | undefined;
  if (photo.state !== "ready") {
    try {
      await storage.upload(storageRef("r2",physicalPhotoBucket(photo),path),bytes,{contentType:mime,cacheSeconds:physicalPhotoBucket(photo)===credentials.bucket?Number(PROPERTY_IMAGE_CACHE_SECONDS):0,metadata:{original_filename:filename}});
    } catch (error) {
      signal.throwIfAborted();
      // An acknowledged response can be lost. Reconcile the exact reserved
      // object's bytes before allowing it to appear in the gallery.
      if (!(error instanceof StorageOperationError) || !["conflict","provider_error","invalid_response"].includes(error.code)) throw error;
      if (error.code !== "conflict") writeError = error;
    }
  }
  try { return await confirmPhoto(system,storage,credentials,photo,signal); }
  catch (error) {
    // Keep the PUT rejection if reconciliation cannot find/read the object.
    // A subsequent HEAD failure must not conceal the original provider status.
    if (writeError && error instanceof StorageOperationError) throw writeError;
    throw error;
  }
}

export async function recoverR2ListingPhoto(system: SupabaseClient, storage: StorageAdapter, credentials: R2ListingPhotoCredentials,
  actor: string, listingId: string, path: string, signal: AbortSignal) {
  const identity = photoIdentity(credentials,listingId,path);
  const row = await record(system,actor,"lookup",identity,signal);
  if (!row) return null;
  const photo = checkedRecord(row,credentials,actor,listingId,path,storage);
  try { return await confirmPhoto(system,storage,credentials,photo,signal); }
  catch (error) { if (error instanceof StorageOperationError && error.code === "not_found") return null; throw error; }
}
