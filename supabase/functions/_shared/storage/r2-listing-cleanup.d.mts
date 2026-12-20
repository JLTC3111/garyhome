import type { StorageAdapter, StorageRef } from './index.mjs';
export function cleanR2ListingMedia(options: {
  storage: StorageAdapter; bucket: string; publicOrigin: string; listingId?: string | null;
  rpc: (action: 'targets' | 'confirm' | 'extras_confirm', args: Record<string, unknown>) => Promise<unknown>; signal: AbortSignal;
}): Promise<{removed:number;pending:number}>;

export function removeVerified(storage:StorageAdapter,ref:StorageRef):Promise<boolean>;
