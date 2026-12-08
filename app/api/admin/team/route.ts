import { z } from "zod";
import { readJsonBody, BodyReadError } from "@/lib/request-body";
import { staffAdminClient } from "@/lib/server";
import { request as boundedRequest } from "@/lib/requests";
import { StaffRequestError, staffDataError, staffRequest } from "@/lib/staff-server";
import { canManageRole,canManageStaff,canViewRole,type StaffAccount } from "@/lib/staff";
import { staffEmail, staffName } from "@/lib/staff-onboarding";
import { manageHomeStaffInvitation } from "@/lib/home-staff-invitation-server";

const headers = { "Cache-Control": "private, no-store" };
const onboardAccount = z.object({
  email:staffEmail,
  full_name:staffName,
  role:z.enum(["admin","manager","editor"]),
  mode:z.enum(["create","assign"]).default("create")
}).strict();
const editAccount = z.object({ user_id: z.string().uuid(), role: z.enum(["admin", "manager", "editor"]), active: z.boolean() });
const removeAccount = z.object({ user_id:z.string().uuid() });
async function body(request: Request) {
  try { return await readJsonBody(request, 4096); }
  catch (error) { if (error instanceof BodyReadError) throw new StaffRequestError(error.status === 413 ? "Request too large." : "Invalid staff details.", error.status); throw error; }
}
function failure(error: unknown) {
  return Response.json({ error: error instanceof StaffRequestError ? error.message : "The request could not be completed. Refresh the team before trying again.",...(error instanceof StaffRequestError&&error.code?{code:error.code}:{}) }, { status: error instanceof StaffRequestError ? error.status : 503, headers });
}

function emailLookupError(error: {code?:string}|null) {
  if (!error) return;
  if (error.code === "23514") throw new StaffRequestError("Use an allowed company or Gmail address.",400,"invalid_email_domain");
  if (["PGRST202","42P01","42883","42501"].includes(error.code||"")) staffDataError(error);
  throw new StaffRequestError("Couldn’t check the staff account. Reconnect and try again.",503);
}

export async function GET(request: Request) {
  try {
    const result = await boundedRequest(async signal => {
      const { db, role } = await staffRequest(request, signal,"view");
      const managing=canManageStaff(role);
      const after = new URL(request.url).searchParams.get("after");
      if (after && after.length > 254) throw new StaffRequestError("Invalid page.");
      const [members, settings] = await Promise.all([
        db.rpc("list_staff_accounts", { after_email: after }).abortSignal(signal),
        managing?boundedRequest(settingsSignal=>db.from("staff_settings").select("email_domains").eq("id", "main").abortSignal(AbortSignal.any([signal,settingsSignal])).single(),5000).catch(()=>null):null,
      ]);
      if (members.error?.code === "42501") throw new StaffRequestError("Active staff access required.",403);
      if (members.error) throw new StaffRequestError("Couldn’t load the team. Reconnect and try again.",503);
      const rows = ((members.data ?? []) as StaffAccount[]).filter(member=>canViewRole(role,member.role));
      const domains = !settings?.error ? settings?.data?.email_domains ?? [] : [];
      return { members:rows.slice(0,50),next:rows.length>50?rows[49].email:null,domains,role,directCreationEnabled:managing&&!!domains.length&&!!staffAdminClient() };
    });
    return Response.json(result, { headers });
  } catch (error) { return failure(error); }
}
export async function POST(request: Request) {
  try {
    const result = await boundedRequest(async signal => {
      const { db, role } = await staffRequest(request, signal);
      const parsed = onboardAccount.safeParse(await body(request));
      if (!parsed.success) {
        if (parsed.error.issues.some(issue=>issue.path[0]==="email")) throw new StaffRequestError("Enter a valid staff email address.",400,"invalid_email");
        throw new StaffRequestError("Check the staff details. Staff choose their own passwords.",400,"invalid_onboarding");
      }
      const input = parsed.data;
      if(!canManageRole(role,input.role))throw new StaffRequestError("You can assign roles below your own level only.",403);
      const target = {target_email:input.email,assigned_role:input.role};
      if(input.mode==="create"){
        const result=await manageHomeStaffInvitation(db,{
          p_action:"send",p_email:input.email,p_name:input.full_name,p_role:input.role,p_request:crypto.randomUUID(),
        },signal);
        if(result.state==="sent")return {invited:true};
        if(result.state==="verified")throw new StaffRequestError("A login already exists for this email. Assign the verified login.",409,"existing_login");
        if(result.state==="cooldown")throw new StaffRequestError("An invitation request is still being checked. Wait a minute before trying again.",429);
        if(result.state==="send_failed")throw new StaffRequestError(result.error||"Couldn’t complete the staff invitation request.",result.email_status??503,result.email_code);
        throw new StaffRequestError("Refresh Team Access to view the current invitation or manage this account.",409);
      }
      const found = await db.rpc("find_staff_account",target).abortSignal(signal);
      emailLookupError(found.error);
      if(!found.data)throw new StaffRequestError("No account exists for this email. Send a staff invitation first.",404,"login_missing");
      const assigned = await db.rpc("assign_staff_account", {...target,full_name:input.full_name}).abortSignal(signal);
      if(assigned.error?.code==="23514"&&/must confirm its email/.test(assigned.error.message)){
        throw new StaffRequestError("Ask the staff member to verify their email before assigning Home access.",409,"unverified_login");
      }
      staffDataError(assigned.error);
      if(typeof assigned.data!=="string"||!assigned.data)throw new StaffRequestError("Staff access was not confirmed. Refresh the team before trying again.",409);
      return {user_id:assigned.data,confirmed:true};
    });
    return Response.json(result, { status:result.invited?202:200,headers });
  } catch (error) { return failure(error); }
}
export async function PATCH(request: Request) {
  try {
    const result = await boundedRequest(async signal => {
      const { db, role } = await staffRequest(request, signal);
      const parsed = editAccount.safeParse(await body(request));
      if (!parsed.success) throw new StaffRequestError("Check the assigned role and account.");
      const input = parsed.data;
      if(!canManageRole(role,input.role))throw new StaffRequestError("You can assign roles below your own level only.",403);
      const changed = await db.rpc("set_staff_access", { target_user_id: input.user_id, assigned_role: input.role, enabled: input.active }).abortSignal(signal);
      staffDataError(changed.error);
      return { user_id: changed.data };
    });
    return Response.json(result, { headers });
  } catch (error) { return failure(error); }
}
export async function DELETE(request:Request){
  try{
    const result=await boundedRequest(async signal=>{
      const {db}=await staffRequest(request,signal);
      const parsed=removeAccount.safeParse(await body(request));
      if(!parsed.success)throw new StaffRequestError("Check the staff account.");
      const removed=await db.rpc("remove_staff_access",{target_user_id:parsed.data.user_id}).abortSignal(signal);
      staffDataError(removed.error);if(removed.data!==true)throw new StaffRequestError("Couldn’t confirm deletion. Refresh before trying again.",409);return {ok:true};
    });
    return Response.json(result,{headers});
  }catch(error){return failure(error);}
}
