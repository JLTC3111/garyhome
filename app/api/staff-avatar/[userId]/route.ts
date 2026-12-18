import { publicSupabase } from "@/lib/server";
import { request } from "@/lib/requests";
import type { StaffPhoto } from "@/lib/staff";

const missing = () => new Response(null,{status:404,headers:{"Cache-Control":"no-store"}});
export async function GET(_request:Request,{params}:{params:Promise<{userId:string}>}){
 const {userId}=await params;
 if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId))return missing();
 const db=publicSupabase();if(!db)return new Response(null,{status:503});
 try{
  // The published-portrait RLS exposes the row on both sides of the bucket rollout.
  const {data,error}=await request(signal=>db.from("staff_profiles").select().eq("user_id",userId).abortSignal(signal).maybeSingle());
  const reference:StaffPhoto|null=data;
  if(error||!reference?.avatar_path)return missing();
  const {avatar_path:path,avatar_bucket:bucket="staff-avatars"}=reference;
  if(bucket==="gary-home-profile-photos"){
   // The anonymous Storage policy permits only the currently published portrait.
   // A short-lived redirect keeps the actual image transfer on Storage.
   const {data:photo,error:signError}=await db.storage.from(bucket).createSignedUrl(path,60);
   if(signError||!photo?.signedUrl)return missing();
   return new Response(null,{status:307,headers:{Location:photo.signedUrl,"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
  }
  if(bucket&&bucket!=="staff-avatars")return missing();
  const {data:photo}=db.storage.from("staff-avatars").getPublicUrl(path);
  return new Response(null,{status:307,headers:{Location:photo.publicUrl,"Cache-Control":"no-store","Referrer-Policy":"no-referrer"}});
 }catch{return new Response(null,{status:503,headers:{"Cache-Control":"no-store"}});}
}
