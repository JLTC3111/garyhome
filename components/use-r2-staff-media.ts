'use client';

import {useEffect,useState} from 'react';
import {browserBackendConfig} from '@/lib/browser-client';
import {useSite} from './site-context';

// Logical media URLs remain stable in saved drafts and checkpoints. Signed
// private object links exist only in this staff-side component state.
export function useR2StaffMediaSources(sources: readonly (string|undefined|null)[], enabled=true) {
  const {client,user,editorTask}=useSite();
  const config=browserBackendConfig(client)?.listingPhotoStorage;
  const origin=enabled&&config?.configured&&config.lifecycle?config.publicOrigin:undefined;
  const keys=JSON.stringify(origin?[...new Set(sources.filter((src):src is string=>typeof src==='string'&&src.startsWith(origin+'/properties/listings/')))].sort():[]);
  const [state,setState]=useState<{keys:string;urls:Record<string,string>;ready:boolean;actor?:string}>({keys:'[]',urls:{},ready:true});
  const actor=user?.id;
  useEffect(()=>{
    const urls=JSON.parse(keys) as string[];
    if(!actor||!urls.length)return;
    const controller=new AbortController();let timer:ReturnType<typeof setTimeout>|undefined;
    async function load(){
      try {
        const results=await editorTask(async(db,signal)=>{
          const {data}=await db.auth.getSession();
          if(!data.session?.access_token)throw new Error('session_expired');
          const result:Record<string,string>={};
          for(let offset=0;offset<urls.length;offset+=80){
            const response=await fetch('/api/admin/r2-media',{method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${data.session.access_token}`},
              signal:AbortSignal.any([signal,controller.signal]),body:JSON.stringify({action:'preview',urls:urls.slice(offset,offset+80)})});
            if(!response.ok)throw new Error('r2_preview_unavailable');
            const body=await response.json() as {urls?:Record<string,string>};
            Object.assign(result,body.urls);
          }
          return result;
        },25000);
        if(!controller.signal.aborted)setState({keys,urls:results,ready:true,actor});
      }catch{if(!controller.signal.aborted)setState({keys,urls:{},ready:true,actor});}
      finally{if(!controller.signal.aborted)timer=setTimeout(load,8*60*1000);}
    }
    void load();
    return()=>{controller.abort();clearTimeout(timer);};
  },[keys,actor,editorTask]);
  const current=state.keys===keys&&state.actor===actor;
  const pending=new Set(JSON.parse(keys) as string[]);
  return {loading:keys!=='[]'&&(!current||!state.ready),source:(src:string)=>current?state.urls[src]||src:
    pending.has(src)?'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7':src};
}
