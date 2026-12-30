import type { Property,PropertyOrders } from "./types";
export function newestFirst(a:Property,b:Property){
 const posted=(p:Property)=>Date.parse(p.published_at||p.created_at)||0;
 return posted(b)-posted(a)||a.id.localeCompare(b.id);
}
export function applyPropertyOrder(properties:Property[],ids:readonly string[]=[]){
 if(!ids.length)return [...properties].sort(newestFirst);
 const position=new Map(ids.map((id,i)=>[id,i]));
 return [...properties].sort((a,b)=>(position.get(a.id)??Infinity)-(position.get(b.id)??Infinity)||newestFirst(a,b));
}
/** Every home once: the arranged ones, then the rest, newest first. An arranged home this page does not know yet keeps its place. */
export function fullOrder(properties:Property[],ids:readonly string[]){
 const arranged=new Set(ids);
 return [...ids,...properties.filter(p=>!arranged.has(p.id)).sort(newestFirst).map(p=>p.id)];
}
export function propertyOrders(rows:{scope:string;property_ids:string[]}[]|null):PropertyOrders{
 return Object.fromEntries((rows||[]).filter(row=>row.scope==="home"||row.scope==="listings").map(row=>[row.scope,row.property_ids]));
}
