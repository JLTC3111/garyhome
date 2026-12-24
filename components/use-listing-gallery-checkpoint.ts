import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { getGalleryCheckpoints, isGalleryCheckpoint, listingGallery, pendingListingPhotos, removeGalleryCheckpoint, sameJson, storeGalleryCheckpoint,
  type GalleryCheckpoint, type ListingGallery, type PlannedListingPhoto } from "@/lib/listing-gallery-checkpoint";
import type { Property } from "@/lib/types";
import type { WorkingPhotoRemoval } from "@/lib/listing-photo-recovery";
import type { useSite } from "./site-context";

type EditTask = ReturnType<typeof useSite>["editorTask"];
type Edit = { actor: string; initial: ListingGallery; base: Property; checkpoint: GalleryCheckpoint; stored: boolean };
type Checkpoints = { actor?: string; entries: GalleryCheckpoint[] };
const nextRevision = (checkpoint: GalleryCheckpoint) => Math.max(Date.now(), checkpoint.savedAt + 1);

export function useListingGalleryCheckpoint(actor: string | undefined, property: Property | null, editorTask: EditTask) {
  const active = useRef<Edit | null>(null);
  const remote = useRef<Checkpoints>({entries: []});
  const requests = useRef(new Map<string, Promise<boolean>>());
  const actorRef = useRef(actor);
  const scheduled = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [saved, setSaved] = useState<Checkpoints>({entries: []});
  const [localIssue, setLocalIssue] = useState(false);
  const [syncIssue, setSyncIssue] = useState(false);
  const [removed,setRemoved]=useState<WorkingPhotoRemoval[]>([]);

  function localEntries(account: string) {
    try { return getGalleryCheckpoints(window.localStorage, account); }
    catch { setLocalIssue(true); return []; }
  }

  function refresh(account: string) {
    if (actorRef.current !== account) return;
    const entries=new Map((remote.current.actor===account?remote.current.entries:[]).map(value=>[value.key,value]));
    for (const value of localEntries(account)) {
      if ((entries.get(value.key)?.savedAt??-1)<value.savedAt) entries.set(value.key,value);
    }
    setSaved({actor:account,entries:[...entries.values()].sort((a,b)=>b.savedAt-a.savedAt)});
  }

  function request(account: string, checkpoint?: GalleryCheckpoint, discard = false) {
    return editorTask(async (db, signal) => {
      const {data,error}=await db.rpc("home_media_gallery_checkpoints",{
        p_actor: account,p_checkpoint: checkpoint??null,p_discard: discard,
      }).abortSignal(signal);
      if(error?.code==="PGRST202"||error?.code==="42883")return "legacy";
      if(error)throw error;
      return data;
    });
  }

  function sync(account: string, checkpoint: GalleryCheckpoint, discard = false) {
    const key=account+":"+checkpoint.key;
    const previous=requests.current.get(key)??Promise.resolve(true);
    const operation=previous.then(async ()=>{
      if(actorRef.current!==account)return false;
      try {
        const result=await request(account,checkpoint,discard);
        if(actorRef.current!==account)return false;
        if(result==="newer"){setSyncIssue(true);return false;}
        if(result==="saved"||result==="discarded"){
          const entries=(remote.current.actor===account?remote.current.entries:[]).filter(value=>value.key!==checkpoint.key);
          if(result==="saved")entries.push(checkpoint);
          remote.current={actor:account,entries};
        }
        if(result==="discarded"||discard&&result==="legacy"){
          try {
            const current=localEntries(account).find(value=>value.key===checkpoint.key);
            if(current&&current.savedAt<=checkpoint.savedAt)removeGalleryCheckpoint(window.localStorage,account,checkpoint.key);
          } catch { setLocalIssue(true); }
        }
        refresh(account);
        setSyncIssue(false);
        return result==="saved"||discard&&result==="discarded"||result==="legacy"&&
          (discard||localEntries(account).some(value=>value.key===checkpoint.key&&value.savedAt>=checkpoint.savedAt));
      } catch {
        if(actorRef.current===account)setSyncIssue(true);
        return false;
      }
    });
    requests.current.set(key,operation);
    void operation.then(()=>{if(requests.current.get(key)===operation)requests.current.delete(key);});
    return operation;
  }

  useLayoutEffect(() => {
    actorRef.current=actor;
    setLocalIssue(false);setSyncIssue(false);
    if(actor)refresh(actor);
    const onStorage = (event: StorageEvent) => { if(actor&&event.key?.startsWith(`gary-home:gallery:${actor}:`))refresh(actor); };
    window.addEventListener("storage",onStorage);
    return ()=>{
      actorRef.current=undefined;
      active.current=null;
      remote.current={entries:[]};
      requests.current.clear();
      clearTimeout(scheduled.current);
      window.removeEventListener("storage",onStorage);
    };
    // Local changes are also read synchronously as checkpoints are written.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actor]);

  useEffect(()=>{
    if(!actor)return;
    let current=true;
    async function hydrate(account: string){
      const before=remote.current;
      try {
        const data=await request(account);
        if(!current||actorRef.current!==account||remote.current!==before||data==="legacy")return;
        if(!Array.isArray(data))throw new Error("Couldn’t load recoverable media.");
        const entries=data.filter(isGalleryCheckpoint);
        const byKey=new Map(entries.map(checkpoint=>[checkpoint.key,checkpoint]));
        remote.current={actor:account,entries};
        setSyncIssue(false);
        refresh(account);
        for(const checkpoint of localEntries(account)){
          if((byKey.get(checkpoint.key)?.savedAt??-1)<checkpoint.savedAt&&!requests.current.has(account+":"+checkpoint.key))
            void sync(account,checkpoint);
        }
      } catch {
        if(current&&actorRef.current===account)setSyncIssue(true);
      }
    }
    const online=()=>void hydrate(actor);
    online();
    window.addEventListener("online",online);
    return ()=>{current=false;window.removeEventListener("online",online);};
    // The editor task is scoped to the active account and aborts on session change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  },[actor,editorTask]);

  function persist(entry: Edit, defer = false) {
    if(actorRef.current!==entry.actor)return Promise.resolve(false);
    clearTimeout(scheduled.current);
    if(entry.checkpoint.pending.length||entry.checkpoint.removed?.length||!sameJson(entry.checkpoint.gallery,entry.initial)||
      entry.checkpoint.draft&&!sameJson(entry.checkpoint.draft,entry.base)){
      try {
        storeGalleryCheckpoint(window.localStorage,entry.actor,entry.checkpoint);
        setLocalIssue(false);
      } catch { setLocalIssue(true); }
      entry.stored=true;
      refresh(entry.actor);
      if(defer){
        const checkpoint=entry.checkpoint;
        scheduled.current=setTimeout(()=>void sync(entry.actor,checkpoint),650);
        return Promise.resolve(true);
      }
      return sync(entry.actor,entry.checkpoint);
    }
    if(!entry.stored)return Promise.resolve(true);
    const discarded=entry.checkpoint;
    entry.checkpoint={...discarded,key:crypto.randomUUID()};
    entry.stored=false;
    return sync(entry.actor,discarded,true);
  }

  function begin(current: Property, isNew: boolean, recovered?: GalleryCheckpoint) {
    setRemoved(recovered?.removed??[]);
    if (!actor) return;
    const initial = listingGallery(current);
    const gallery = recovered ? listingGallery({...initial,...recovered.gallery}) : initial;
    const draft = recovered ? {...(recovered.draft??current),...gallery} : current;
    const checkpoint = {key:crypto.randomUUID(), listingId:current.id, baseVersion:isNew?null:current.updated_at,baseGallery:initial,
      gallery,draft,pending:recovered?.pending??[],removed:recovered?.removed,
      title:draft.title_en||draft.title_vi, savedAt:Date.now()};
    const entry = {actor,initial,base:current,checkpoint,stored:false};
    active.current=entry;
    if (recovered) {
      // Keep the original recovery copy until the replacement has been recorded.
      void persist(entry).then(confirmed=>{if(confirmed)void sync(actor,recovered,true);});
    }
  }

  useLayoutEffect(() => {
    const entry=active.current;
    if (!property || !entry || entry.actor!==actor || entry.checkpoint.listingId!==property.id) return;
    const gallery=listingGallery(property), pending=pendingListingPhotos(entry.checkpoint,gallery);
    if (sameJson(gallery,entry.checkpoint.gallery)&&pending.length===entry.checkpoint.pending.length&&sameJson(removed,entry.checkpoint.removed??[])&&
      sameJson(property,entry.checkpoint.draft??entry.base)) return;
    const mediaChanged=!sameJson(gallery,entry.checkpoint.gallery)||pending.length!==entry.checkpoint.pending.length||
      !sameJson(removed,entry.checkpoint.removed??[]);
    entry.checkpoint={...entry.checkpoint,gallery,draft:property,pending,removed,title:property.title_en||property.title_vi,savedAt:nextRevision(entry.checkpoint)};
    void persist(entry,!mediaChanged);
    // Preserve the media values before the next interaction with the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [actor,property,removed]);

  return {
    entries:saved.actor===actor?saved.entries:[], unavailable:localIssue||syncIssue, begin,removed,setRemoved,
    discard(checkpoint: GalleryCheckpoint) {
      if (actor) return sync(actor,checkpoint,true);
    },
    async plan(listingId: string, photo: PlannedListingPhoto) {
      const entry=active.current;
      if (!entry||entry.actor!==actor||entry.checkpoint.listingId!==listingId) return;
      if(!entry.checkpoint.pending.some(item=>item.path===photo.path))
        entry.checkpoint={...entry.checkpoint,pending:[...entry.checkpoint.pending,photo],savedAt:nextRevision(entry.checkpoint)};
      if(!await persist(entry))throw Object.assign(new Error("Couldn’t protect this upload for recovery."),{name:"ListingRecoveryError"});
    },
    async reloadRecovery() {
      if(!actor)return;
      try {
        const entries=await request(actor);
        if(actorRef.current!==actor||!Array.isArray(entries))return;
        remote.current={actor,entries:entries.filter(isGalleryCheckpoint)};
        refresh(actor);
      }catch {if(actorRef.current===actor)setSyncIssue(true);}
    },
    async flushRemovals(current: Property) {
      const entry=active.current;
      if (!entry||entry.actor!==actor||entry.checkpoint.listingId!==current.id) return false;
      entry.checkpoint={...entry.checkpoint,gallery:listingGallery(current),draft:current,removed,
        savedAt:nextRevision(entry.checkpoint)};
      return persist(entry);
    },
    hasPending(current: Property) {
      const entry=active.current;
      return !!entry&&entry.actor===actor&&entry.checkpoint.listingId===current.id&&pendingListingPhotos(entry.checkpoint,listingGallery(current)).length>0;
    },
    hasChanges(current: Property) {
      const entry=active.current;
      return !!entry&&entry.actor===actor&&entry.checkpoint.listingId===current.id&&
        (entry.checkpoint.pending.length>0||!!entry.checkpoint.removed?.length||!sameJson(current,entry.base));
    },
    confirm(current: Property, confirmed: Property, keepRemovals=false) {
      if(!keepRemovals)setRemoved([]);
      const entry=active.current;
      if (!entry||entry.actor!==actor||entry.checkpoint.listingId!==current.id) return;
      entry.initial=listingGallery(confirmed);
      entry.base=keepRemovals?{...entry.base,...entry.initial,source_url:confirmed.source_url,updated_at:confirmed.updated_at}:confirmed;
      entry.checkpoint={...entry.checkpoint,baseVersion:confirmed.updated_at,baseGallery:entry.initial,gallery:entry.initial,draft:undefined,removed:keepRemovals?entry.checkpoint.removed:undefined,
        pending:pendingListingPhotos(entry.checkpoint,entry.initial),savedAt:nextRevision(entry.checkpoint)};
      void persist(entry);
    },
  };
}
