import { pageMetadata } from "@/lib/seo";
import { AdminPage } from "@/components/admin-page";
export async function generateMetadata(){return pageMetadata("/admin",true);}
export default async function Page({searchParams}:{searchParams:Promise<{preview?:string|string[]}>}){
 const {preview}=await searchParams;
 return <AdminPage previewId={typeof preview==="string"?preview:undefined}/>;
}
