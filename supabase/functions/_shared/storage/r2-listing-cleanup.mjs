import { StorageOperationError, storageRef } from './index.mjs';

export async function removeVerified(storage,ref) {
  const receipt=await storage.remove(ref);
  if (!receipt.acknowledged) return false;
  try {await storage.stat(ref);return false;}
  catch(error) {return error instanceof StorageOperationError&&error.code==='not_found';}
}

// Retired keys are immutable. Duplicate cleanup attempts are safe, including
// after the storage acknowledgement was lost before the database was updated.
export async function cleanR2ListingMedia({ storage, bucket, publicOrigin, listingId = null, rpc, signal }) {
  const args = {p_bucket:bucket,p_origin:publicOrigin};
  const targets = await rpc('targets',{...args,p_listing:listingId});
  if (!Array.isArray(targets?.keys) || !Number.isSafeInteger(targets.pending)) throw new Error('r2_cleanup_unavailable');
  let removed = 0;
  for (let offset=0;offset<targets.keys.length&&!signal.aborted;offset+=5) {
    const results=await Promise.all(targets.keys.slice(offset,offset+5).map(async key=>{
      if (typeof key!=='string' || !/^properties\/listings\/[0-9a-f-]{36}\/(?:[A-Za-z0-9._~-]+\/)*[A-Za-z0-9._~-]+$/.test(key) ||
          key.split('/').some(part=>part==='.'||part==='..')) return false;
      const ref=storageRef('r2',bucket,key);
      try {
        if(!await removeVerified(storage,ref))return false;
        const extras=targets.extras?.[key]??[];
        if(!Array.isArray(extras))return false;
        for(const extra of extras){
          signal.throwIfAborted();
          if(!extra||!await removeVerified(storage,storageRef('r2',extra.bucket,extra.key)))return false;
        }
        if(extras.length&&await rpc('extras_confirm',{...args,p_key:key,p_extras:extras})!==true)return false;
        return await rpc('confirm',{...args,p_key:key})===true;
      } catch {return false;}
    }));
    removed+=results.filter(Boolean).length;
  }
  return {removed,pending:Math.max(0,targets.pending-removed)};
}
