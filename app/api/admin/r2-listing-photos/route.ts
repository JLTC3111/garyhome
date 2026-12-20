import { staffRequest, StaffRequestError } from "@/lib/staff-server";
import { cleanListingR2Media } from "@/lib/r2-listing-photo-cleanup";
import { staffAdminClient } from "@/lib/server";
import { r2ListingPhotoSettings } from "@/lib/r2-listing-photo-config";
import { createListingR2Storage, recoverR2ListingPhoto, R2ListingPhotoError, saveR2ListingPhoto } from "@/lib/r2-listing-photo-server";
import { StorageOperationError } from "@/supabase/functions/_shared/storage/index.mjs";
import { BodyReadError, readJsonBody, readRequestBody } from "@/lib/request-body";
import { request, RequestTimeoutError } from "@/lib/requests";
import { propertyPhoto } from "@/lib/image-optimization.mjs";

export const maxDuration = 60;
const json = (value: unknown, status = 200) => Response.json(value,{status,headers:{"Cache-Control":"no-store"}});

async function handle(req: Request, recover: boolean) {
  try {
    return await request(async deadline => {
      const signal = AbortSignal.any([deadline,req.signal]);
      const {user} = await staffRequest(req,signal,"view");
      const credentials = r2ListingPhotoSettings()?.credentials;
      const system = staffAdminClient();
      if (!credentials || !system) return json({error:"r2_not_configured"},503);
      const storage = createListingR2Storage(credentials,signal);
      if (recover) {
        const raw = await readJsonBody(req,8000);
        if (!raw || typeof raw !== "object" || Array.isArray(raw)) return json({error:"invalid_photo"},400);
        const {listingId,path} = raw as Record<string,unknown>;
        if (typeof listingId !== "string" || typeof path !== "string") return json({error:"invalid_photo"},400);
        return json({photo:await recoverR2ListingPhoto(system,storage,credentials,user.id,listingId,path,signal)});
      }
      const listingId = req.headers.get("x-gary-listing-id") ?? "";
      const path = req.headers.get("x-gary-photo-key") ?? "";
      let filename: string;
      try { filename = decodeURIComponent(req.headers.get("x-gary-photo-filename") ?? ""); }
      catch { return json({error:"invalid_photo"},400); }
      const bytes = await readRequestBody(req,propertyPhoto.maxBytes,20000);
      return json({photo:await saveR2ListingPhoto(system,storage,credentials,user.id,listingId,path,filename,req.headers.get("content-type") ?? "",bytes,signal)});
    },55000);
  } catch (error) {
    if (error instanceof R2ListingPhotoError) return json({error:error.code},error.status);
    if (error instanceof StaffRequestError) return json({error:error.status===401?"session_expired":error.status===403?"forbidden":"r2_unavailable"},error.status);
    if (error instanceof BodyReadError) return json({error:error.status===413?"invalid_photo_size":"invalid_photo"},error.status);
    if (error instanceof RequestTimeoutError) return json({error:"r2_upload_timeout"},504);
    if (error instanceof StorageOperationError) {
      if (error.code==="conflict") return json({error:"upload_conflict"},409);
      console.warn("[Gary Home R2] Storage operation failed",{code:error.code,status:error.status});
      return json({error:"r2_upload_unconfirmed",providerCode:error.code,providerStatus:error.status},503);
    }
    return json({error:"r2_upload_unconfirmed"},503);
  }
}

export const PUT = (req: Request) => handle(req,false);
export const POST = (req: Request) => handle(req,true);

// Only the committed database retirement queue can select storage keys.
export async function DELETE(req: Request) {
  try {
    return await request(async deadline=>{
      const signal=AbortSignal.any([deadline,req.signal]);
      await staffRequest(req,signal,"view");
      const system=staffAdminClient();
      if (!system) return json({error:"r2_cleanup_unavailable"},503);
      const raw=await readJsonBody(req,8000);
      if (!raw || typeof raw!=="object" || Array.isArray(raw)) return json({error:"invalid_request"},400);
      const {listingId}=raw as Record<string,unknown>;
      if (typeof listingId!=="string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(listingId))
        return json({error:"invalid_request"},400);
      const result=await cleanListingR2Media(system,listingId,signal);
      return json(result??{removed:0,pending:0});
    },35000);
  } catch (error) {
    if (error instanceof StaffRequestError) return json({error:error.status===401?"session_expired":"forbidden"},error.status);
    if (error instanceof BodyReadError) return json({error:"invalid_request"},400);
    return json({error:"r2_cleanup_unavailable"},503);
  }
}
