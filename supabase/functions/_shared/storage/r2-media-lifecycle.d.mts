import type { StorageAdapter,StorageRef,ObjectInfo,UploadOptions } from './index.mjs';
export interface R2LifecycleContext {
  storage:StorageAdapter; bucket:string; publicOrigin:string; lifecycle:{draftBucket:string;deletionBucket:string};
  rpc:(action:string,args:Record<string,unknown>)=>Promise<any>; signal:AbortSignal;
}
export function verifiedR2Copy(storage:StorageAdapter,source:StorageRef,destination:StorageRef,expected:{bytes?:number;mime?:string;sha256?:string;etag?:string},signal:AbortSignal,options?:{publish?:UploadOptions}):Promise<ObjectInfo>;
export function runR2Recovery(context:R2LifecycleContext,id?:string|null):Promise<{id:string;state:string}[]>;
export function runR2Lifecycle(context:R2LifecycleContext):Promise<unknown>;

export function scanR2Inventory(context:R2LifecycleContext):Promise<{observed:number;failures:{bucket:string;reason:string}[]}>;
