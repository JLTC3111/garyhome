"use client";

import { AnimatePresence, m, useIsPresent } from "motion/react";
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { LoaderCircle, RefreshCw, Search, ShieldCheck } from "lucide-react";
import { DeleteConfirmation } from "./delete-confirmation";
import { SelectField } from "./select-field";
import { SlideToSend } from "./slide-to-send";
import { useSite } from "./site-context";
import { useMotionPreference } from "./use-motion-preference";
import { useStudioText } from "./use-studio-text";
import { request } from "@/lib/requests";
import { staffEmail, staffName, type HomeStaffInvitation, type HomeStaffRole, type InvitationResult, type InvitationStatus } from "@/lib/staff-onboarding";

export type TeamDraft = {full_name:string;email:string;role:HomeStaffRole};
export const emptyTeamDraft = ():TeamDraft=>({full_name:"",email:"",role:"editor"});
export type TeamRequest = (method:string,signal:AbortSignal,body?:unknown,cursor?:string|null,endpoint?:string)=>Promise<unknown>;

const endpoint = "/api/admin/team/invitations";
const pageSize = 50;
const lookupPurpose = "Check whether this email needs an invitation, verification, or a staff role.";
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
const slideInstructions = {
  "Send invitation": "Slide to send invitation",
  "Resend invitation": "Slide to resend invitation",
  "Resend verification email": "Slide to resend verification",
  "Renew invitation": "Slide to renew invitation",
} as const;

async function readInvitationPages(call: TeamRequest, signal: AbortSignal) {
  const records = new Map<string, HomeStaffInvitation>();
  const cursors = new Set<string>();
  let cursor: string | null = null;
  do {
    const page = await call("GET", signal, undefined, cursor, endpoint) as InvitationPage;
    if (!Array.isArray(page?.invitations) || (page.next !== null && (typeof page.next !== "string" || cursors.has(page.next)))) {
      throw new Error("Couldn’t load staff invitations.");
    }
    for (const invitation of page.invitations) records.set(invitation.id, invitation);
    cursor = page.next;
    if (cursor !== null) cursors.add(cursor);
    signal.throwIfAborted();
  } while (cursor !== null);
  return records;
}

function refreshTeam() {
  window.dispatchEvent(new Event("gary-staff-directory-changed"));
}

function InvitationPanel({ children }: { children: ReactNode }) {
  const present = useIsPresent();
  const reduced = useMotionPreference();
  return <m.div className="team-invitations-reveal" inert={!present} aria-hidden={!present || undefined}
    initial={reduced ? false : { height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }}
    exit={{ height: 0, opacity: 0 }} transition={{ duration: reduced ? 0 : .22, ease: [.2, .72, .28, 1] }}>
    {children}
  </m.div>;
}

export function TeamInvitations({call,draft,setDraft,domains,mailEnabled,roles,roleLabel,onAssigned}:{
  call:TeamRequest;draft:TeamDraft;setDraft:(value:TeamDraft)=>void;domains:string[];mailEnabled:boolean;
  roles:HomeStaffRole[];roleLabel:(role:string)=>string;onAssigned:()=>void;
}) {
  const {editorTask,notice,sessionPhase,language}=useSite(),text=useStudioText();
  const [lookup,setLookup]=useState<Lookup|null>(null);
  const [lookupError,setLookupError]=useState("");
  const [checking,setChecking]=useState(false),[formError,setFormError]=useState("");
  const [rows,setRows]=useState<HomeStaffInvitation[]>([]),[visibleCount,setVisibleCount]=useState(pageSize);
  const [loading,setLoading]=useState(false),[loaded,setLoaded]=useState(false),[listError,setListError]=useState("");
  const [busy,setBusy]=useState(""),[rowError,setRowError]=useState<{id:string;message:string}|null>(null);
  const [revoking,setRevoking]=useState<HomeStaffInvitation|null>(null);
  const [now,setNow]=useState(()=>Date.now()),[retryByEmail,setRetryByEmail]=useState(()=>new Map<string,string>());
  const sendIds=useRef(new Map<string,string>()),mutationInFlight=useRef(false);
  const listRequest=useRef<AbortController|null>(null),refreshQueued=useRef(false);
  const lookupRequest=useRef<AbortController|null>(null);
  const lookupDelay=useRef<number|undefined>(undefined);
  const updatesDuringList=useRef(new Map<string,HomeStaffInvitation>());
  const alive=useRef(true);
  const actionSlot=useRef<HTMLDivElement>(null),restoreActionFocus=useRef(false);
  const contextId=useId();
  const parsedEmail=staffEmail.safeParse(draft.email);
  const email=parsedEmail.success?parsedEmail.data:"";
  const allowedEmail=!!email&&domains.includes(email.split("@")[1]);
  const formValid=allowedEmail&&staffName.safeParse(draft.full_name).success&&roles.includes(draft.role);
  const account=lookup?.email===email&&lookup.role===draft.role?lookup.result:null;
  const pending=account?.invitation&&isOutstanding(account.invitation)?account.invitation:undefined;
  const pendingStatus=pending&&statusAt(pending,now);
  const canRenew=(account?.state==="record"||account?.state==="expired")&&pendingStatus==="expired";
  const renewWithoutMail=canRenew&&pending?.verified;
  const formMailLabel=account?.state==="new"?"Send invitation":account?.state==="unverified"?"Resend verification email":
    canRenew&&!renewWithoutMail?"Renew invitation":account?.state==="record"&&pending&&!pending.verified&&!canRenew?"Resend invitation":null;
  const formCooldown=cooldownAt(pending??rows.find(row=>row.email===email),retryByEmail.get(email),now);
  const tickAt=formCooldown||rows.some(row=>cooldownAt(row,retryByEmail.get(row.email),now)>0)?now+1000:Math.min(
    ...[...rows,...(pending?[pending]:[])].map(row=>Date.parse(row.expires_at)).filter(expiry=>expiry>now)
  );

  useEffect(()=>{alive.current=true;return()=>{alive.current=false;lookupRequest.current?.abort();lookupRequest.current=null;};},[]);

  useLayoutEffect(()=>{
    if(!restoreActionFocus.current)return;
    restoreActionFocus.current=false;
    const target=actionSlot.current?.querySelector<HTMLElement>("button:not(:disabled),a[href],[tabindex='-1']");
    target?.focus({preventScroll:true});
  },[account]);
  useEffect(()=>{
    if(!Number.isFinite(tickAt))return;
    const timer=window.setTimeout(()=>setNow(Date.now()),Math.min(2_147_483_647,Math.max(1,tickAt-Date.now())));
    return()=>window.clearTimeout(timer);
  },[tickAt]);

  const reload=useCallback(async function read(){
    if(listRequest.current||mutationInFlight.current){refreshQueued.current=true;return;}
    refreshQueued.current=false;
    const controller=new AbortController();
    listRequest.current=controller;
    updatesDuringList.current.clear();
    setLoading(true);setListError("");
    const isCurrent=()=>alive.current&&listRequest.current===controller&&!controller.signal.aborted;
    try {
      const records=await request(signal=>readInvitationPages(call,AbortSignal.any([controller.signal,signal])));
      if(!isCurrent())return;
      if(mutationInFlight.current){refreshQueued.current=true;return;}
      for(const invitation of updatesDuringList.current.values()){
        const serverRecord=records.get(invitation.id);
        if(!serverRecord||isOutstanding(serverRecord))records.set(invitation.id,invitation);
      }
      setRows([...records.values()].filter(isOutstanding).sort((first,second)=>Date.parse(second.created_at)-Date.parse(first.created_at)));
      setLookup(current=>{
        const id=current?.result.invitation?.id;
        if(!current||!id)return current;
        const invitation=records.get(id);
        return invitation&&isOutstanding(invitation)?{...current,result:{...current.result,invitation}}:null;
      });
      setRevoking(current=>current&&isOutstanding(records.get(current.id))?current:null);
      setLoaded(true);setNow(Date.now());
    } catch(error) {
      if(isCurrent())setListError(error instanceof Error?error.message:"Couldn’t load staff invitations.");
    } finally {
      if(listRequest.current===controller){
        const current=isCurrent();
        listRequest.current=null;
        if(current){
          setLoading(false);
          if(refreshQueued.current&&!mutationInFlight.current)void read();
        }
      }
    }
  },[call]);

  useEffect(()=>{
    if(sessionPhase!=="ready")return;
    let active=true;
    const refresh=()=>void reload();
    window.addEventListener("gary-staff-directory-changed",refresh);
    queueMicrotask(()=>{if(active)refresh();});
    return()=>{
      active=false;
      listRequest.current?.abort();listRequest.current=null;refreshQueued.current=false;
      window.removeEventListener("gary-staff-directory-changed",refresh);
    };
  },[reload,sessionPhase]);

  const inspect=useCallback(async(email:string,role:HomeStaffRole,signal:AbortSignal)=>{
    return await call("POST",signal,{action:"inspect",email,role},undefined,endpoint) as InvitationResult;
  },[call]);
  const checkAccount=useCallback(async(address:string,role:HomeStaffRole)=>{
    if(lookupRequest.current||mutationInFlight.current)return;
    const controller=new AbortController();
    lookupRequest.current=controller;
    setChecking(true);setLookupError("");
    const current=()=>alive.current&&lookupRequest.current===controller&&!controller.signal.aborted;
    try {
      const result=await request(signal=>inspect(address,role,AbortSignal.any([controller.signal,signal])));
      if(!current())return;
      restoreActionFocus.current=!!actionSlot.current?.contains(document.activeElement);
      setLookup({email:address,role,result});setNow(Date.now());
    } catch(error) {
      if(current())setLookupError(error instanceof Error?error.message:"Couldn’t check the staff account. Reconnect and try again.");
    } finally {
      if(current()){lookupRequest.current=null;setChecking(false);}
    }
  },[inspect]);
  useEffect(()=>{
    if(!formValid||account||lookupError||sessionPhase!=="ready"||busy)return;
    const timer=window.setTimeout(()=>void checkAccount(email,draft.role),300);
    lookupDelay.current=timer;
    return()=>window.clearTimeout(timer);
  },[account,busy,checkAccount,draft.email,draft.role,email,formValid,lookupError,sessionPhase]);

  function merge(record:HomeStaffInvitation) {
    updatesDuringList.current.set(record.id,record);
    setRows(current=>!isOutstanding(record)?current.filter(row=>row.id!==record.id):current.some(row=>row.id===record.id)
      ?current.map(row=>row.id===record.id?record:row):[record,...current]);
    setLookup(current=>current?.result.invitation?.id===record.id
      ?isOutstanding(record)?{...current,result:{...current.result,invitation:record}}:null:current);
    setNow(Date.now());
  }

  async function mutate(action:"send"|"renew"|"revoke"|"change_role",record?:HomeStaffInvitation,role?:HomeStaffRole,fromForm=false) {
    if(mutationInFlight.current||sessionPhase!=="ready")return false;
    const mail=action==="send"||action==="renew";
    const originalEmail=record?.email??email;
    if(mail&&(!mailEnabled||cooldownAt(record,retryByEmail.get(originalEmail),Date.now())>0))return false;
    if(mail&&(record||account?.state==="unverified")&&!window.confirm(text(
      action==="renew"?"Renew this invitation for {email}?":record?"Resend the invitation email to {email}?":"Resend the verification email to {email}?",{email:originalEmail}
    )))return false;
    const key=action+":"+(record?.id??originalEmail);
    const requestId=mail?(sendIds.current.get(key)??crypto.randomUUID()):undefined;
    if(requestId)sendIds.current.set(key,requestId);
    mutationInFlight.current=true;
    lookupRequest.current?.abort();lookupRequest.current=null;setChecking(false);
    setBusy(fromForm?"form":record?.id??"form");setFormError("");setRowError(null);
    function report(message:string) {
      if(record&&!fromForm)setRowError({id:record.id,message});
      else setFormError(message);
    }
    try {
      const input=record?{action,id:record.id,...(role?{role}:{}),...(requestId?{request_id:requestId}:{})}
        :{action,email:originalEmail,full_name:draft.full_name.trim(),role:draft.role,request_id:requestId};
      const result=await editorTask((_db,signal)=>call("POST",signal,input,undefined,endpoint)) as InvitationResult;
      if(!alive.current)return false;
      sendIds.current.delete(key);
      const invitation=result.invitation;
      if(invitation)merge(invitation);
      if(fromForm&&(result.state!=="cooldown"||invitation)){
        const openResult:InvitationResult=invitation&&["sent","renewed","send_failed","cooldown"].includes(result.state)
          ?{state:"record",invitation}:result;
        setLookup(invitation&&!isOutstanding(invitation)&&result.state!=="member"?null:{email:originalEmail,role:draft.role,result:openResult});
      }
      if(result.state==="member"||invitation?.status==="accepted")refreshTeam();
      if(result.state==="cooldown"&&result.retry_at){
        const retryAt=result.retry_at;
        setRetryByEmail(current=>new Map(current).set(originalEmail,retryAt));
        setNow(Date.now());
        report("Wait for the email cooldown before trying again.");
      } else if(result.state==="sent")notice(text("Email dispatch confirmed."));
      else if(result.state==="renewed")notice(text("Invitation renewed. The recipient can sign in to accept it."));
      else if(result.state==="send_failed")report(result.error??"Couldn’t complete the staff invitation request.");
      else if(stateMessages[result.state])report(stateMessages[result.state]!);
      else if(action==="revoke"&&result.invitation?.status==="revoked"){setRevoking(null);notice(text("Invitation revoked."));}
      else if(action==="change_role"&&result.state==="record")notice(text("Intended role updated."));
      return result.state==="sent";
    } catch(error) {
      if(alive.current){
        report(error instanceof Error?error.message:"Couldn’t complete the staff invitation request.");
        if(mail)refreshQueued.current=true;
      }
      return false;
    } finally {
      mutationInFlight.current=false;
      if(alive.current){setBusy("");if(refreshQueued.current)void reload();}
    }
  }

  function validateEmail() {
    if(!email){setFormError("Enter a valid staff email address.");return false;}
    if(!allowedEmail){setFormError("Use an allowed company or Gmail address.");return false;}
    return true;
  }

  function validateName() {
    if(staffName.safeParse(draft.full_name).success)return true;
    setFormError("Enter a staff name between 2 and 120 characters.");
    return false;
  }

  async function sendFromForm() {
    if(!formMailLabel||checking||swapping||formCooldown||!formValid)return false;
    return mutate(canRenew?"renew":"send",pending,undefined,true);
  }

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(mutationInFlight.current||lookupRequest.current||sessionPhase!=="ready"||checking||!roles.includes(draft.role))return;
    setFormError("");
    if(!validateEmail()||!validateName())return;
    if(!account){
      window.clearTimeout(lookupDelay.current);
      await checkAccount(email,draft.role);
      return;
    }
    if(renewWithoutMail){
      await mutate("renew",pending,undefined,true);
      return;
    }
    if(account.state!=="verified")return;
    mutationInFlight.current=true;setBusy("form");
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
    } finally {mutationInFlight.current=false;if(alive.current){setBusy("");if(refreshQueued.current)void reload();}}
  }

  function edit(value:TeamDraft) {
    if(value.email!==draft.email||value.role!==draft.role){
      lookupRequest.current?.abort();lookupRequest.current=null;
      setLookup(null);setLookupError("");setChecking(false);
    }
    setDraft(value);setFormError("");
  }
  const swapping=!!busy||sessionPhase!=="ready";
  const refreshing=loading&&sessionPhase==="ready";
  const primaryLabel=!account?(checking?"Checking account…":lookupError?"Retry account check":"Check account"):
    account.state==="verified"?"Assign staff role":renewWithoutMail?"Renew invitation":null;
  const redirectToMember=account?.state==="member";
  const inviteSent=pendingStatus==="sent"&&formCooldown>0;
  const reviewNeeded=account?.state!=="record"||!pending?.verified;
  const context=checking?"Checking staff account…":lookupError?"Account lookup failed. Your form details are preserved.":
    account&&stateMessages[account.state]?stateMessages[account.state]:
    canRenew?"This invitation has expired. Renew it to continue.":
    pending?.verified?"Email verified. The invitee still needs to accept the invitation.":
    pendingStatus==="send_failed"?"Email dispatch failed. Retry when sending is available.":
    pendingStatus==="sent"||pendingStatus==="awaiting_verification"?"The invitee needs to verify their email and accept the invitation.":
    account?.state==="unverified"?"This login is awaiting email verification.":
    account?.state==="verified"?"This verified account is eligible for the selected staff role.":
    account?.state==="new"?"No existing account found. The invitee must verify their email and accept the invitation.":
    lookupPurpose;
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
        <div className="invitation-action-area">
          <div className="invitation-action-slot" ref={actionSlot}>
            {redirectToMember?<a className="button button-outline invitation-action" href="#team-directory" aria-describedby={contextId}>
              <span className="invitation-action-label">{text("Manage access")}</span>
            </a>:primaryLabel?<button className="button invitation-action" type="submit" data-button-variant="confirm" aria-describedby={contextId}
              aria-busy={checking||busy==="form"||undefined} aria-disabled={checking||undefined}
              disabled={!formValid||swapping||(renewWithoutMail&&(!mailEnabled||formCooldown>0))}>
              {checking||busy==="form"?<LoaderCircle className="spin" size={17} aria-hidden="true"/>
                :!account?<Search size={17} aria-hidden="true"/>
                :renewWithoutMail?<RefreshCw size={17} aria-hidden="true"/>:<ShieldCheck size={17} aria-hidden="true"/>}
              <span className="invitation-action-label" key={primaryLabel}>{text(busy==="form"?(renewWithoutMail?"Renewing invitation…":"Assigning access…"):primaryLabel)}</span>
            </button>:formMailLabel?<SlideToSend key={`${email}:${draft.role}`} className="invitation-action" contextId={contextId}
              label={text(inviteSent?"Invitation sent":formMailLabel)} sentLabel={text("Invitation sent")}
              instruction={text(inviteSent?"Invitation sent":slideInstructions[formMailLabel])}
              disabled={!formValid||swapping||checking||!mailEnabled||formCooldown>0} onSend={sendFromForm}/>
              :<span className="invitation-action invitation-action-status" aria-describedby={contextId} tabIndex={-1}>
                {text(reviewNeeded?"Invitation needs review":pending?.last_sent_at?"Invitation sent":"Awaiting acceptance")}
              </span>}
          </div>
          <div className="invitation-action-context">
            <div id={contextId} role="status"><p className="invitation-action-label" key={context}>{text(context??lookupPurpose)}</p></div>
            {pending&&pendingStatus&&<small>{text(statusLabels[pendingStatus])} · {roleLabel(pending.role)}</small>}
            {account?.state==="unverified"&&account.last_sent_at&&<small>{text("Last sent")} <time dateTime={account.last_sent_at}>{verificationTime(account.last_sent_at)}</time></small>}
            {formCooldown>0&&<small>{text("Resend available in {seconds}s.",{seconds:formCooldown})}</small>}
            {(formMailLabel||renewWithoutMail)&&!mailEnabled&&<p className="form-error">{text("Staff invitations require the server-only Supabase key.")}</p>}
            {lookupError&&<p className="form-error" role="alert">{text(lookupError)}</p>}
            {formError&&<p id="team-onboarding-error" className="form-error" role="alert">{text(formError)}</p>}
          </div>
        </div>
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
    {refreshing&&!loaded&&!rows.length&&<p className="team-invitations-status" role="status">{text("Loading invitations…")}</p>}
    {listError&&!rows.length&&<div className="team-invitations-status">
      <p className="form-error" role="alert">{text(listError)}</p>
      <button type="button" className="text-link" disabled={refreshing||swapping} onClick={refreshTeam}>{text("Try again")}</button>
    </div>}
    <AnimatePresence initial={false}>
      {rows.length>0&&<InvitationPanel key="pending-invitations">
        <section className="admin-panel team-invitations" aria-label={text("Pending invitations")}>
          <header>
            <div>
              <h2>{text("Pending invitations")} <span className="team-invitation-count" aria-live="polite">{rows.length}</span></h2>
              <p>{text("Invitees receive Home access after verification and acceptance.")}</p>
            </div>
            <button className="button button-outline button-small" type="button" disabled={refreshing||swapping} onClick={refreshTeam}>
              {refreshing?<LoaderCircle className="spin" size={15} aria-hidden="true"/>:<RefreshCw size={15} aria-hidden="true"/>}
              {text("Refresh")}
            </button>
          </header>
          {refreshing&&<p className="team-invitations-status" role="status">{text("Refreshing invitations…")}</p>}
          {listError&&<p className="form-error" role="alert">{text(listError)}</p>}
          <div className="team-invitation-list" aria-busy={refreshing||undefined}>
            {rows.slice(0,visibleCount).map(row=>{
              const status=statusAt(row,now),expired=status==="expired";
              const cooldown=cooldownAt(row,retryByEmail.get(row.email),now);
              const mailLabel=!row.verified?(expired?"Renew invitation":"Resend invitation"):null;
              const mailUnavailable=swapping||!mailEnabled||cooldown>0;
              return <article className="team-invitation" key={row.id}>
                <div className="team-member-details">
                  <strong>{row.full_name}</strong><span>{row.email}</span>
                  <div><span className={"team-state"+(status==="sent"||status==="verified"?" active":"")}>{text(statusLabels[status])}</span><small>{roleLabel(row.role)}</small></div>
                  {row.last_sent_at&&<small>{text("Last sent")} <time dateTime={row.last_sent_at}>{verificationTime(row.last_sent_at)}</time></small>}
                  <small>{text(expired?"Expired":"Expires")} <time dateTime={row.expires_at}>{verificationTime(row.expires_at)}</time></small>
                  {cooldown>0&&<small>{text("Resend available in {seconds}s.",{seconds:cooldown})}</small>}
                  {rowError?.id===row.id&&revoking?.id!==row.id&&<p className="form-error" role="alert">{text(rowError.message)}</p>}
                </div>
                <div className="team-member-actions">
                  {mailLabel&&<SlideToSend label={text(mailLabel)+" · "+row.email} instruction={text(slideInstructions[mailLabel])}
                    disabled={mailUnavailable} onSend={()=>mutate(expired?"renew":"send",row)}/>}
                  {expired&&row.verified&&<button className="button button-outline button-small" type="button" disabled={mailUnavailable}
                    aria-busy={busy===row.id||undefined} onClick={()=>void mutate("renew",row)}>{text(busy===row.id?"Renewing invitation…":"Renew invitation")}</button>}
                  {!expired&&<SelectField aria-label={text("Intended role")+" · "+row.email} value={row.role} disabled={swapping}
                    onValueChange={role=>void mutate("change_role",row,role as HomeStaffRole)}>
                    {roles.map(role=><option key={role} value={role}>{roleLabel(role)}</option>)}
                  </SelectField>}
                  <button className="text-link text-danger" type="button" disabled={swapping} onClick={()=>{setRowError(null);setRevoking(row);}}>{text("Revoke invitation")}</button>
                </div>
              </article>;
            })}
          </div>
          {rows.length>visibleCount&&<button type="button" className="button button-outline" onClick={()=>setVisibleCount(count=>count+pageSize)}>{text("Load more")}</button>}
        </section>
      </InvitationPanel>}
    </AnimatePresence>
    {revoking&&<DeleteConfirmation title={text("Revoke invitation?")} target={revoking.full_name+" · "+revoking.email}
      description={text("This prevents the recipient from claiming Home access through this invitation.")}
      busy={busy===revoking.id} error={rowError?.id===revoking.id?text(rowError.message):""}
      holdAction="revoke" onCancel={()=>setRevoking(null)} onConfirm={async()=>{await mutate("revoke",revoking);}}/>}
  </>;
}

function secondsRemaining(until:string|null|undefined,now:number) {
  return until?Math.max(0,Math.ceil((Date.parse(until)-now)/1000)):0;
}
function cooldownAt(record:HomeStaffInvitation|undefined,retryAt:string|undefined,now:number) {
  return Math.max(secondsRemaining(retryAt,now),secondsRemaining(record?.retry_at,now));
}
function statusAt(row:HomeStaffInvitation,now:number):InvitationStatus {
  return isOutstanding(row)&&Date.parse(row.expires_at)<=now?"expired":row.status;
}
function isOutstanding(row:HomeStaffInvitation|null|undefined) {
  return !!row&&row.status!=="accepted"&&row.status!=="revoked";
}
