import type { SupabaseClient } from '@supabase/supabase-js';
import { r2ListingPhotoSettings } from './r2-listing-photo-config';
import { createListingR2Storage } from './r2-listing-photo-server';
import { cleanR2ListingMedia } from '../supabase/functions/_shared/storage/r2-listing-cleanup.mjs';

export async function cleanListingR2Media(system: SupabaseClient, listingId: string, signal: AbortSignal) {
  const settings=r2ListingPhotoSettings();
  if (!settings) return null;
  const credentials=settings.credentials;
  if (!credentials) throw new Error('r2_cleanup_unavailable');
  return cleanR2ListingMedia({storage:createListingR2Storage(credentials,signal),bucket:credentials.bucket,
    publicOrigin:credentials.publicOrigin,listingId,signal,rpc:async(action,args)=>{
      const {data,error}=await system.rpc(`home_r2_cleanup_${action}`,args).abortSignal(signal);
      if (error) throw new Error('r2_cleanup_unavailable');
      return data;
    }});
}
