import { z } from "zod";
import { manageHomeStaffInvitation } from "@/lib/home-staff-invitation-server";
import { readJsonBody, BodyReadError } from "@/lib/request-body";
import { request as boundedRequest } from "@/lib/requests";
import { homeStaffRole, staffEmail, staffName, type HomeStaffInvitation } from "@/lib/staff-onboarding";
import { StaffRequestError, staffDataError, staffRequest } from "@/lib/staff-server";

const headers = {"Cache-Control":"private, no-store"};
const id = z.string().uuid();
const input = z.union([
  z.object({action:z.literal("inspect"),email:staffEmail,role:homeStaffRole}).strict(),
  z.object({action:z.literal("send"),email:staffEmail,full_name:staffName,role:homeStaffRole,request_id:id}).strict(),
  z.object({action:z.enum(["send","renew"]),id,request_id:id}).strict(),
  z.object({action:z.literal("change_role"),id,role:homeStaffRole}).strict(),
  z.object({action:z.literal("revoke"),id}).strict(),
]);

function failure(error:unknown) {
  return Response.json({error:error instanceof StaffRequestError?error.message:"Couldn’t complete the staff invitation request."},
    {status:error instanceof StaffRequestError?error.status:503,headers});
}

export async function GET(request:Request) {
  try {
    const result = await boundedRequest(async signal => {
      const {db} = await staffRequest(request,signal);
      const after = new URL(request.url).searchParams.get("after");
      if (after!==null&&!id.safeParse(after).success) throw new StaffRequestError("Invalid page.");
      const {data,error} = await db.rpc("manage_home_staff_invitations",{p_action:"list",p_id:after}).abortSignal(signal);
      staffDataError(error);
      const rows = (data??[]) as HomeStaffInvitation[];
      return {invitations:rows.slice(0,50),next:rows.length>50?rows[49].id:null};
    });
    return Response.json(result,{headers});
  } catch (error) { return failure(error); }
}

export async function POST(request:Request) {
  try {
    const result = await boundedRequest(async signal => {
      const {db} = await staffRequest(request,signal);
      const parsed = input.safeParse(await readJsonBody(request,4096));
      if (!parsed.success) throw new StaffRequestError("Check the staff invitation details.");
      const value = parsed.data;
      const {state,invitation,retry_at,last_sent_at,error}=await manageHomeStaffInvitation(db,{
        p_action:value.action,
        ...("id" in value?{p_id:value.id}:{}),
        ...("email" in value?{p_email:value.email}:{}),
        ...("full_name" in value?{p_name:value.full_name}:{}),
        ...("role" in value?{p_role:value.role}:{}),
        ...("request_id" in value?{p_request:value.request_id}:{}),
      },signal);
      return {state,invitation,retry_at,last_sent_at,error};
    });
    return Response.json(result,{headers});
  } catch (error) {
    return failure(error instanceof BodyReadError?new StaffRequestError("Check the staff invitation details.",error.status):error);
  }
}
