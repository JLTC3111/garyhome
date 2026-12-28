import aliases from "../data/asset-paths.json" with { type:"json" };
import { listingMediaUrl } from "./asset-origin.ts";
import type { Content, Property } from "./types";
const paths:Record<string,string>=aliases;
export function assetPath(value:string){return paths[value]||value;}
type Address=(value:string)=>string;
function listingImages(p:Property,address:Address):Property{return {...p,images:p.images.map(address),
  ...(p.image_filenames?{image_filenames:Object.fromEntries(Object.entries(p.image_filenames).map(([src,name])=>[address(src),name]))}:{}),
  ...(p.image_metadata?{image_metadata:Object.fromEntries(Object.entries(p.image_metadata).map(([src,metadata])=>[address(src),metadata]))}:{})};}
function contentImages(content:Content,address:Address):Content{return {...content,
 properties:content.properties.map(p=>listingImages(p,address)),
 neighbourhoods:content.neighbourhoods.map(n=>({...n,image:address(n.image)})),
 settings:{...content.settings,hero_image:address(content.settings.hero_image)},
 ...(content.authors?{authors:content.authors.map(a=>({...a,portrait_url:address(a.portrait_url)}))}:{}),
 ...(content.activities?{activities:content.activities.map(a=>({...a,image_url:address(a.image_url)}))}:{})};}
// Normalize stored/older CMS URLs while the reorganized assets are deployed.
export function listingAssets(p:Property):Property{return listingImages(p,assetPath);}
export function contentAssets(content:Content):Content{return contentImages(content,assetPath);}
// Page data names photos by the address visitors load, because crawlers download whatever address
// they find there. Studio saves photo addresses back to the database, so never use this for Studio.
export function publicPhotos(content:Content):Content{return contentImages(content,src=>src&&listingMediaUrl(src));}
