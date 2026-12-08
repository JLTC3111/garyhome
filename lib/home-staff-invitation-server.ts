import type { SupabaseClient } from "@supabase/supabase-js";
import { publicSupabase, staffAdminClient } from "./server";
import { STAFF_PORTAL_ORIGIN } from "./site-origin";
import { staffEmailError } from "./staff-email";
import { StaffRequestError, staffDataError } from "./staff-server";
import type { HomeStaffInvitation, HomeStaffRole, InvitationResult } from "./staff-onboarding";

type InvitationParameters = {
  p_action: "inspect" | "send" | "renew" | "change_role" | "revoke";
  p_id?: string;
  p_email?: string;
  p_name?: string;
  p_role?: HomeStaffRole;
  p_request?: string;
};
type PreparedMail = {state:"prepared";method:"invite"|"signup";invitation:HomeStaffInvitation};
type ManagedInvitation = InvitationResult & {email_status?:number;email_code?:string};

export async function manageHomeStaffInvitation(db: SupabaseClient, input: InvitationParameters, signal: AbortSignal): Promise<ManagedInvitation> {
  const sendsMail = input.p_action === "send" || input.p_action === "renew";
  const admin = sendsMail ? staffAdminClient() : null;
  if (sendsMail && !admin) throw new StaffRequestError("Staff invitations require the server-only Supabase key.",503);

  const {data,error} = await db.rpc("manage_home_staff_invitations",input).abortSignal(signal);
  if(error?.code==="23514")throw new StaffRequestError("Use an allowed company or Gmail address.",400,"invalid_email_domain");
  staffDataError(error);
  const result = data as InvitationResult | PreparedMail;
  if (!result) throw new StaffRequestError("Couldn’t check the invitation status. Try again to check the account before sending.",503);
  if (result.state !== "prepared") return result;
  if (!admin || !input.p_request) throw new StaffRequestError("Couldn’t confirm the invitation. Try again to check the account before sending.",503);
  signal.throwIfAborted();

  const {email,full_name} = result.invitation;
  const redirectTo = new URL("/auth/invite",STAFF_PORTAL_ORIGIN).href;
  const auth = result.method === "signup" ? publicSupabase() : null;
  const delivery = result.method === "invite"
    ? await admin.auth.admin.inviteUserByEmail(email,{data:{full_name},redirectTo}).catch(()=>null)
    : await auth?.auth.resend({type:"signup",email,options:{emailRedirectTo:redirectTo}}).catch(()=>null);
  const sentUserId = delivery?.data?.user?.id;
  const finished = await admin.rpc("finish_home_staff_invitation_mail",{
    p_request:input.p_request,p_ok:!!delivery&&!delivery.error,p_user:sentUserId??null,
  }).abortSignal(signal);
  if (finished.error || !finished.data?.invitation) throw new StaffRequestError("Couldn’t confirm the invitation. Try again to check the account before sending.",503);
  if (finished.data.sent) return {state:"sent",invitation:finished.data.invitation};
  const issue=delivery?.error?.code==="email_address_invalid"
    ?new StaffRequestError("Enter a valid staff email address.",400,"invalid_email")
    :delivery?.error?staffEmailError(delivery.error):new StaffRequestError("Couldn’t confirm the invitation. Try again to check the account before sending.",503);
  return {state:"send_failed",invitation:finished.data.invitation,error:issue.message,email_status:issue.status,email_code:issue.code};
}
