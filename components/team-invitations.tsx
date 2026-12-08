"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { LoaderCircle, Mail, RefreshCw, ShieldCheck } from "lucide-react";
import { DeleteConfirmation } from "./delete-confirmation";
import { SelectField } from "./select-field";
import { useSite } from "./site-context";
import { useStudioText } from "./use-studio-text";
import { request } from "@/lib/requests";
import { staffEmail, staffName, type HomeStaffInvitation, type HomeStaffRole, type InvitationResult, type InvitationStatus } from "@/lib/staff-onboarding";

export type TeamDraft = {full_name:string;email:string;role:HomeStaffRole};
export const emptyTeamDraft = ():TeamDraft=>({full_name:"",email:"",role:"editor"});
export type TeamRequest = (method:string,signal:AbortSignal,body?:unknown,cursor?:string|null,endpoint?:string)=>Promise<unknown>;

const endpoint = "/api/admin/team/invitations";
const statusLabels:Record<InvitationStatus,string> = {
  awaiting_verification:"Awaiting verification",
  sent:"Verification email sent",
  expired:"Expired",
  accepted:"Accepted",
  revoked:"Revoked",
  send_failed:"Sending failed",
  verified:"Verified · awaiting acceptance",
};
const stateMessages:Partial<Record<InvitationResult["state"],string>> = {
  member:"This account already has Home staff access. Manage it in the team directory.",
  closed:"This invitation is closed. Refresh the invitation list.",
  expired:"This invitation has expired. Renew it to continue.",
  authority_changed:"The inviter can no longer grant this role. An authorized manager can update the role or revoke the invitation.",
  identity_changed:"The account for this email changed. Revoke this invitation before starting a new one.",
  missing:"This invitation is no longer available.",
};
type Lookup = {email:string;role:HomeStaffRole;result:InvitationResult};
type InvitationPage = {invitations:HomeStaffInvitation[];next:string|null};

export function TeamInvitations({call,draft,setDraft,domains,mailEnabled,roles,roleLabel,onAssigned}:{
  call:TeamRequest;draft:TeamDraft;setDraft:(value:TeamDraft)=>void;domains:string[];mailEnabled:boolean;
  roles:HomeStaffRole[];roleLabel:(role:string)=>string;onAssigned:()=>void;
}) {
  const {editorTask,notice,sessionPhase,language}=useSite(),text=useStudioText();
  const [lookup,setLookup]=useState<Lookup|null>(null);
  const [checking,setChecking]=useState(false),[formError,setFormError]=useState("");
  const [rows,setRows]=useState<HomeStaffInvitation[]>([]),[next,setNext]=useState<string|null>(null);
  const [loading,setLoading]=useState(false),[listError,setListError]=useState("");
  const [busy,setBusy]=useState(""),[rowError,setRowError]=useState<{id:string;message:string}|null>(null);
  const [revoking,setRevoking]=useState<HomeStaffInvitation|null>(null);
  const [now,setNow]=useState(()=>Date.now()),[formRetryAt,setFormRetryAt]=useState<string|null>(null);
  const sendIds=useRef(new Map<string,string>()),listSequence=useRef(0),lookupSequence=useRef(0),mutationInFlight=useRef(false);
  const updatesDuringList=useRef(new Map<string,HomeStaffInvitation>());
  const alive=useRef(true);
  const parsedEmail=staffEmail.safeParse(draft.email);
  const email=parsedEmail.success?parsedEmail.data:"";
  const allowedEmail=!!email&&domains.includes(email.split("@")[1]);
  const account=lookup?.email===email&&lookup.role===draft.role?lookup.result:null;
  const pending=account?.invitation;
  const formCooldown=Math.max(secondsRemaining(formRetryAt,now),secondsRemaining(pending?.retry_at,now));
  const tickAt=formCooldown||rows.some(row=>secondsRemaining(row.retry_at,now)>0)?now+1000:Math.min(
    ...rows.filter(row=>row.status!=="accepted"&&row.status!=="revoked").map(row=>Date.parse(row.expires_at)).filter(expiry=>expiry>now)
  );

  useEffect(()=>{alive.current=true;return()=>{alive.current=false;};},[]);
  useEffect(()=>{
    if(!Number.isFinite(tickAt))return;
    const timer=window.setTimeout(()=>setNow(Date.now()),Math.min(2_147_483_647,Math.max(1,tickAt-Date.now())));
    return()=>window.clearTimeout(timer);
  },[tickAt]);

  const reload=useCallback(async(cursor?:string|null)=>{
    const read=++listSequence.current;
    updatesDuringList.current.clear();
    setLoading(true);setListError("");
    try {
      const data=await request(signal=>call("GET",signal,undefined,cursor,endpoint)) as InvitationPage;
      if(!alive.current||read!==listSequence.current)return;
      const updates=[...updatesDuringList.current.values()];
      setRows(current=>{
        const page=cursor?[...current,...data.invitations]:data.invitations;
        const reconciled=new Map(page.map(row=>[row.id,row]));
        for(const invitation of updates)reconciled.set(invitation.id,invitation);
        return [...reconciled.values()].sort((first,second)=>Date.parse(second.created_at)-Date.parse(first.created_at));
      });
      setNext(data.next);setNow(Date.now());
    } catch(error) {
      if(alive.current&&read===listSequence.current)setListError(error instanceof Error?error.message:"Couldn’t load staff invitations.");
    } finally {
      if(alive.current&&read===listSequence.current)setLoading(false);
    }
  },[call]);

  useEffect(()=>{
    if(sessionPhase!=="ready")return;
    let active=true;
    queueMicrotask(()=>{if(active)void reload();});
    return()=>{active=false;};
  },[reload,sessionPhase]);

  const inspect=useCallback(async(email:string,role:HomeStaffRole,signal:AbortSignal)=>{
    return await call("POST",signal,{action:"inspect",email,role},undefined,endpoint) as InvitationResult;
  },[call]);
  useEffect(()=>{
    if(!allowedEmail||sessionPhase!=="ready")return;
    const controller=new AbortController();
    const timer=window.setTimeout(()=>{
      const read=++lookupSequence.current;
      setChecking(true);
      void request(signal=>inspect(email,draft.role,AbortSignal.any([controller.signal,signal]))).then(result=>{
        if(!controller.signal.aborted&&read===lookupSequence.current&&!mutationInFlight.current){setLookup({email,role:draft.role,result});setNow(Date.now());}
      }).catch(error=>{
        if(!controller.signal.aborted&&read===lookupSequence.current&&!mutationInFlight.current)setFormError(error instanceof Error?error.message:"Couldn’t check the staff account. Reconnect and try again.");
      }).finally(()=>{if(!controller.signal.aborted&&read===lookupSequence.current)setChecking(false);});
    },300);
    return()=>{window.clearTimeout(timer);controller.abort();};
  },[allowedEmail,draft.role,email,inspect,sessionPhase]);

  function merge(record:HomeStaffInvitation) {
    updatesDuringList.current.set(record.id,record);
    setRows(current=>current.some(row=>row.id===record.id)
      ?current.map(row=>row.id===record.id?record:row):[record,...current]);
    setLookup(current=>current?.email===record.email
      ?record.status==="revoked"?null:{...current,result:{state:"record",invitation:record}}
      :current);
    setNow(Date.now());
  }

  async function mutate(action:"send"|"renew"|"revoke"|"change_role",record?:HomeStaffInvitation,role?:HomeStaffRole) {
    if(mutationInFlight.current)return;
    const mail=action==="send"||action==="renew";
    const originalEmail=record?.email??email;
    if(mail&&(record||account?.state==="unverified")&&!window.confirm(text(
      action==="renew"?"Renew this invitation for {email}?":"Resend the verification email to {email}?",{email:originalEmail}
    )))return;
    const key=action+":"+(record?.id??originalEmail);
    const requestId=mail?(sendIds.current.get(key)??crypto.randomUUID()):undefined;
    if(requestId)sendIds.current.set(key,requestId);
    mutationInFlight.current=true;lookupSequence.current++;setChecking(false);
    setBusy(record?.id??"form");setFormError("");setRowError(null);
    function report(message:string) {
      if(record)setRowError({id:record.id,message});
      else setFormError(message);
    }
    try {
      const input=record?{action,id:record.id,...(role?{role}:{}),...(requestId?{request_id:requestId}:{})}
        :{action,email:originalEmail,full_name:draft.full_name.trim(),role:draft.role,request_id:requestId};
      const result=await editorTask((_db,signal)=>call("POST",signal,input,undefined,endpoint)) as InvitationResult;
      if(!alive.current)return;
      sendIds.current.delete(key);
      if(result.invitation)merge(result.invitation);
      if(!record)setLookup({email:originalEmail,role:draft.role,result:result.invitation&&result.state!=="member"?{state:"record",invitation:result.invitation}:result});
      if(result.state==="cooldown"&&result.retry_at){
        if(record)merge({...((result.invitation)??record),retry_at:result.retry_at});
        else setFormRetryAt(result.retry_at);
        setNow(Date.now());
        report("Wait for the email cooldown before trying again.");
      } else if(result.state==="sent")notice(text("Verification email request accepted."));
      else if(result.state==="renewed")notice(text("Invitation renewed. The recipient can sign in to accept it."));
      else if(result.state==="send_failed")report(result.error??"Couldn’t complete the staff invitation request.");
      else if(stateMessages[result.state])report(stateMessages[result.state]!);
      else if(action==="revoke"&&result.invitation?.status==="revoked"){setRevoking(null);notice(text("Invitation revoked."));}
      else if(action==="change_role"&&result.state==="record")notice(text("Intended role updated."));
    } catch(error) {
      if(alive.current)report(error instanceof Error?error.message:"Couldn’t complete the staff invitation request.");
    } finally {
      mutationInFlight.current=false;
      if(alive.current)setBusy("");
    }
  }

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(mutationInFlight.current||sessionPhase!=="ready")return;
    setFormError("");
    if(!email){setFormError("Enter a valid staff email address.");return;}
    if(!allowedEmail){setFormError("Use an allowed company or Gmail address.");return;}
    if(account?.state==="member"||pending?.verified&&statusAt(pending,now)!=="expired")return;
    if(!account){
      const read=++lookupSequence.current;
      setChecking(true);
      try {
        const result=await request(signal=>inspect(email,draft.role,signal));
        if(alive.current&&read===lookupSequence.current){setLookup({email,role:draft.role,result});setNow(Date.now());}
      } catch(error) { if(alive.current&&read===lookupSequence.current)setFormError(error instanceof Error?error.message:"Couldn’t check the staff account. Reconnect and try again."); }
      finally { if(alive.current&&read===lookupSequence.current)setChecking(false); }
      return;
    }
    if(!pending&&!staffName.safeParse(draft.full_name).success){
      setFormError("Enter a staff name between 2 and 120 characters.");return;
    }
    if(account.state!=="verified"){
      if(mailEnabled&&!formCooldown)await mutate(pending&&statusAt(pending,now)==="expired"?"renew":"send",pending??undefined);
      return;
    }
    mutationInFlight.current=true;lookupSequence.current++;setChecking(false);setBusy("form");
    try {
      const result=await editorTask((_db,signal)=>call("POST",signal,{
        full_name:draft.full_name.trim(),email,role:draft.role,mode:"assign",
      })) as {confirmed?:boolean};
      if(!alive.current)return;
      if(result.confirmed!==true)throw new Error("Staff access was not confirmed. Refresh the team before trying again.");
      setLookup(current=>current?{...current,result:{state:"member"}}:null);
      notice(text("Home staff access assigned."));onAssigned();
    } catch(error) {
      if(alive.current)setFormError(error instanceof Error?error.message:"Couldn’t complete the staff request.");
    } finally {mutationInFlight.current=false;if(alive.current)setBusy("");}
  }

  function edit(value:TeamDraft) {
    if(value.email!==draft.email||value.role!==draft.role){lookupSequence.current++;setLookup(null);setChecking(false);setFormRetryAt(null);}
    setDraft(value);setFormError("");
  }
  const swapping=!!busy||sessionPhase!=="ready";
  const primaryLabel=pending&&statusAt(pending,now)==="expired"?"Renew invitation":pending||account?.state==="unverified"?"Resend verification email"
    :account?.state==="verified"?"Assign role":account?.state==="new"?"Send invitation":"Check account";
  const redirectToMember=account?.state==="member";
  const verifiedPending=!!pending?.verified&&statusAt(pending,now)!=="expired";
  const emailError=formError==="Enter a valid staff email address."||formError==="Use an allowed company or Gmail address.";
  const nameError=formError==="Enter a staff name between 2 and 120 characters.";
  const verificationTime=(value:string)=>new Date(value).toLocaleString(language==="vi"?"vi-VN":"en-GB",{timeZone:"Asia/Ho_Chi_Minh",dateStyle:"medium",timeStyle:"short"});

  return <>
    <div className="team-creation-grid">
      <form className="admin-panel enquiry-form team-invite-form" onSubmit={submit} noValidate>
        <h2>{text("Add a team member")}</h2>
        <label>{text("Staff email")}<input type="email" name="email" autoComplete="off" required maxLength={254} value={draft.email}
          aria-invalid={emailError||undefined} aria-describedby={emailError?"team-onboarding-error":undefined}
          onChange={event=>edit({...draft,email:event.target.value})} disabled={swapping}/></label>
        <label>{text("Full name")}<input name="full_name" autoComplete="off" required minLength={2} maxLength={120} value={draft.full_name}
          aria-invalid={nameError||undefined} aria-describedby={nameError?"team-onboarding-error":undefined}
          onChange={event=>edit({...draft,full_name:event.target.value})} disabled={swapping}/></label>
        <label>{text("Assigned role")}<SelectField value={roles.includes(draft.role)?draft.role:roles[0]} disabled={swapping}
          onValueChange={role=>edit({...draft,role:role as HomeStaffRole})}>
          {roles.map(role=><option key={role} value={role}>{roleLabel(role)}</option>)}
        </SelectField></label>
        {checking&&<p role="status">{text("Checking staff account…")}</p>}
        {account?.state==="unverified"&&<p className="form-info" role="status">{text("This login is awaiting email verification.")}</p>}
        {account?.state==="unverified"&&account.last_sent_at&&<small>{text("Last sent")} <time dateTime={account.last_sent_at}>{verificationTime(account.last_sent_at)}</time></small>}
        {account&&stateMessages[account.state]&&!redirectToMember&&<p className="form-error" role="alert">{text(stateMessages[account.state]!)}</p>}
        {pending&&<p className="form-info" role="status">{text(statusLabels[statusAt(pending,now)])} · {roleLabel(pending.role)}</p>}
        {formCooldown>0&&<p>{text("Resend available in {seconds}s.",{seconds:formCooldown})}</p>}
        {account&&account.state!=="verified"&&!mailEnabled&&!redirectToMember&&<p className="form-error">{text("Staff invitations require the server-only Supabase key.")}</p>}
        {formError&&<p id="team-onboarding-error" className="form-error" role="alert">{text(formError)}</p>}
        {redirectToMember?<a className="button button-outline" href="#team-directory">{text("Manage access")}</a>
          :!verifiedPending&&account?.state!=="identity_changed"&&<button className="button" data-button-variant="confirm" aria-busy={busy==="form"||undefined}
            disabled={swapping||checking||!domains.length||!!account&&account.state!=="verified"&&(!mailEnabled||formCooldown>0)}>
            {busy==="form"?<LoaderCircle className="spin" size={17}/>:<Mail size={17}/>} {text(busy==="form"?(account?.state==="verified"?"Assigning access…":"Sending invitation…"):primaryLabel)}
          </button>}
      </form>
      <aside className="admin-panel team-permissions-guide">
        <ShieldCheck size={25}/><h2>{text("Which roles can you assign?")}</h2>
        <p>{text("Peer and higher roles are protected.")}</p>
        <table><thead><tr><th>{text("Signed-in role")}</th><th>{text("Assigned role")}</th></tr></thead>
        <tbody><tr><th>{text("Owner")}</th><td>{text("Administrator, Manager, Staff")}</td></tr>
        <tr><th>{text("Administrator")}</th><td>{text("Manager, Staff")}</td></tr>
        <tr><th>{text("Manager")}</th><td>{text("Staff")}</td></tr>
        <tr><th>{text("Staff")}</th><td>{text("No team access management")}</td></tr></tbody></table>
        <h3>{text("Protected access")}</h3><p>{text("You cannot edit your own role or a peer or higher role. Only owners and administrators can delete lower-level staff access.")}</p>
        <h3>{text("Who can you see?")}</h3><p>{text("Your directory includes accounts at your own role level and below. Higher roles are hidden. Peer accounts are view-only.")}</p>
      </aside>
    </div>
    <section className="admin-panel team-directory team-invitations" aria-label={text("Pending invitations")}>
      <header><div><h2>{text("Pending invitations")}</h2><p>{text("Invitees receive Home access after verification and acceptance.")}</p></div>
        <button className="button button-outline button-small" type="button" disabled={loading||swapping} onClick={()=>void reload()}>
          <RefreshCw size={15}/>{text("Refresh")}
        </button>
      </header>
      {loading&&<p role="status">{text("Loading invitations…")}</p>}
      {listError&&<p className="form-error" role="alert">{text(listError)}</p>}
      {!loading&&!listError&&!rows.length&&<p>{text("No invitations yet.")}</p>}
      {rows.map(row=>{
        const status=statusAt(row,now),closed=status==="accepted"||status==="revoked",expired=status==="expired";
        const cooldown=secondsRemaining(row.retry_at,now);
        return <article className="team-invitation" key={row.id}>
          <div className="team-member-details">
            <strong>{row.full_name}</strong><span>{row.email}</span>
            <div><span className={"team-state"+(status==="sent"||status==="accepted"?" active":"")}>{text(statusLabels[status])}</span><small>{roleLabel(row.role)}</small></div>
            {row.last_sent_at&&<small>{text("Last sent")} <time dateTime={row.last_sent_at}>{verificationTime(row.last_sent_at)}</time></small>}
            {!closed&&cooldown>0&&<small>{text("Resend available in {seconds}s.",{seconds:cooldown})}</small>}
            {rowError?.id===row.id&&revoking?.id!==row.id&&<p className="form-error" role="alert">{text(rowError.message)}</p>}
          </div>
          {!closed&&<div className="team-member-actions">
            {!expired&&<SelectField aria-label={text("Intended role")+" · "+row.email} value={row.role} disabled={swapping}
              onValueChange={role=>void mutate("change_role",row,role as HomeStaffRole)}>
              {roles.map(role=><option key={role} value={role}>{roleLabel(role)}</option>)}
            </SelectField>}
            {(expired||!row.verified)&&<button className="button button-outline button-small" type="button" disabled={swapping||!mailEnabled||cooldown>0}
              onClick={()=>void mutate(expired?"renew":"send",row)}>{text(expired?"Renew invitation":"Resend verification email")}</button>}
            <button className="text-link text-danger" type="button" disabled={swapping} onClick={()=>{setRowError(null);setRevoking(row);}}>{text("Revoke invitation")}</button>
          </div>}
        </article>;
      })}
      {next&&<button type="button" className="button button-outline" disabled={loading||swapping} onClick={()=>void reload(next)}>{text("Load more")}</button>}
    </section>
    {revoking&&<DeleteConfirmation title={text("Revoke invitation?")} target={revoking.full_name+" · "+revoking.email}
      description={text("This prevents the recipient from claiming Home access through this invitation.")}
      busy={busy===revoking.id} error={rowError?.id===revoking.id?text(rowError.message):""}
      holdAction="revoke" onCancel={()=>setRevoking(null)} onConfirm={()=>mutate("revoke",revoking)}/>}
  </>;
}

function secondsRemaining(until:string|null|undefined,now:number) {
  return until?Math.max(0,Math.ceil((Date.parse(until)-now)/1000)):0;
}
function statusAt(row:HomeStaffInvitation,now:number):InvitationStatus {
  return row.status!=="accepted"&&row.status!=="revoked"&&Date.parse(row.expires_at)<=now?"expired":row.status;
}
