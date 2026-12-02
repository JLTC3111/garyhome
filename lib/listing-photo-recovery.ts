import { imageFilenameKey, pruneImageFilenames } from "./image-filenames.ts";
import { pruneImageMetadata, type PhotoMetadata } from "./image-metadata.ts";
import type { ListingGallery } from "./listing-gallery-checkpoint";

type PhotoPlacement = {
  src:string; position:number; previous:string|null; next:string|null; occurrences:number;
  filename?:string; metadata?:PhotoMetadata;
};
export type WorkingPhotoRemoval = PhotoPlacement & { id:string };
export type SavedPhotoRemoval = { id:string; src:string; filename:string|null; gallery_position:number; removed_at:string; expires_at:string };
export type SavedPhotoRestoration = {
  gallery:ListingGallery & { source_url:string|null }; added:string[]; restored:string[]; updated_at:string;
};

export function isWorkingPhotoRemoval(value:unknown):value is WorkingPhotoRemoval {
  if(!value||typeof value!=="object")return false;
  const row=value as WorkingPhotoRemoval;
  return typeof row.id==="string"&&typeof row.src==="string"&&Number.isSafeInteger(row.position)&&row.position>=0&&row.position<40&&
    Number.isSafeInteger(row.occurrences)&&row.occurrences>0&&row.occurrences<=40&&
    [row.previous,row.next].every(anchor=>anchor===null||typeof anchor==="string")&&
    (row.filename===undefined||typeof row.filename==="string")&&
    (row.metadata===undefined||row.metadata!==null&&typeof row.metadata==="object"&&!Array.isArray(row.metadata));
}

function placement(gallery:ListingGallery,position:number):PhotoPlacement {
  const src=gallery.images[position],key=imageFilenameKey(src);
  return {src,position,previous:gallery.images[position-1]??null,next:gallery.images[position+1]??null,
    occurrences:gallery.images.filter(url=>url===src).length,filename:gallery.image_filenames?.[key],metadata:gallery.image_metadata?.[key]};
}

export function removeWorkingPhotos(gallery:ListingGallery,indices:number[]) {
  const positions=new Set(indices.filter(index=>Number.isInteger(index)&&index>=0&&index<gallery.images.length));
  const removed=gallery.images.flatMap((_,index)=>positions.has(index)?[{id:crypto.randomUUID(),...placement(gallery,index)}]:[]);
  const images=gallery.images.filter((_,index)=>!positions.has(index));
  return {removed,gallery:{images,image_filenames:pruneImageFilenames(images,gallery.image_filenames),
    image_metadata:pruneImageMetadata(images,gallery.image_metadata)}};
}

export function restoreWorkingPhotos<T extends ListingGallery>(gallery:T,photos:PhotoPlacement[]):T|null {
  const images=[...gallery.images],image_filenames={...gallery.image_filenames},image_metadata={...gallery.image_metadata};
  for(const photo of photos){
    if(images.filter(src=>src===photo.src).length>=photo.occurrences)continue;
    if(images.length>=40)return null;
    const next=photo.next===null?-1:images.indexOf(photo.next),previous=photo.previous===null?-1:images.lastIndexOf(photo.previous);
    const index=next>=0?next:previous>=0?previous+1:Math.min(photo.position,images.length);
    images.splice(index,0,photo.src);
    const key=imageFilenameKey(photo.src);
    if(photo.filename!==undefined&&!Object.hasOwn(image_filenames,key))Object.defineProperty(image_filenames,key,{value:photo.filename,enumerable:true});
    if(photo.metadata!==undefined&&!Object.hasOwn(image_metadata,key))Object.defineProperty(image_metadata,key,{value:photo.metadata,enumerable:true});
  }
  return {...gallery,images,image_filenames,image_metadata};
}

export function mergeSavedPhotoRestoration<T extends ListingGallery>(gallery:T,result:SavedPhotoRestoration):T|null {
  const added=new Set(result.added);
  return restoreWorkingPhotos(gallery,result.gallery.images.flatMap((src,index)=>added.has(src)?[placement(result.gallery,index)]:[]));
}
