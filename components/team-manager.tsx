"use client";
import { AnimatePresence } from "motion/react";
import { useCallback,useEffect,useRef,useState,type FormEvent } from "react";
import { Check,KeyRound,LoaderCircle,RefreshCw,ShieldCheck,Trash2,UserPlus,UserRound } from "lucide-react";
import { SelectField } from "./select-field";
import { DeleteConfirmation } from "./delete-confirmation";
import { useSite } from "./site-context";
import { StaffAvatarImage } from "./staff-avatar-image";
import { useStudioText } from "./use-studio-text";
import { fetchWithDeadline,request } from "@/lib/requests";
import { assignableRoles,canDeleteContent,canManageRole,canManageStaff,canViewTeam,canViewRole,type StaffAccount,type StaffPhoto } from "@/lib/staff";
import { staffEmail,staffName } from "@/lib/staff-onboarding";

export type TeamDraft={full_name:string;email:string;role:"admin"|"manager"|"editor";mode?:"create"|"assign"};
export const emptyTeamDraft=():TeamDraft=>({full_name:"",email:"",role:"editor",mode:"create"});
class TeamActionError extends Error{constructor(message:string,readonly code=""){super(message);}}
type Directory={members:StaffAccount[];next:string|null;domains:string[];directCreationEnabled:boolean};
export function TeamManager({draft,setDraft}:{draft:TeamDraft;setDraft:(draft:TeamDraft)=>void}){
 const {client,user,staffRole,sessionPhase,editorTask,notice}=useSite(),text=useStudioText();
 const [members,setMembers]=useState<StaffAccount[]>([]),[next,setNext]=useState<string|null>(null),[domains,setDomains]=useState<string[]>([]),[enabled,setEnabled]=useState(false);
 const [loading,setLoading]=useState(true),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(""),[error,setError]=useState("");
 const [loadError,setLoadError]=useState(""),[formError,setFormError]=useState<TeamActionError|null>(null);
 const [removing,setRemoving]=useState<StaffAccount|null>(null);
 const active=useRef(true),identity=useRef(user?.id),sequence=useRef(0),version=useRef(0);
 const roles=assignableRoles(staffRole),mode=draft.mode||"create";
 useEffect(()=>{identity.current=user?.id;},[user?.id]);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 useEffect(()=>{const allowed=assignableRoles(staffRole);if(!allowed.includes(draft.role)&&allowed.length)setDraft({...draft,role:allowed[0]});},[staffRole,draft,setDraft]);
 const call=useCallback(async(method:string,signal:AbortSignal,input?:unknown,cursor?:string|null):Promise<unknown>=>{
  if(!client||!user)throw new Error("Sign in again before managing staff.");
  const {data,error}=await client.auth.getSession();
  if(error||data.session?.user.id!==user.id||identity.current!==user.id)throw new Error("Your account changed. Sign in again before continuing.");
  signal.throwIfAborted();
  const response=await fetchWithDeadline((method==="RESET"?"/api/admin/team/reset-password":"/api/admin/team")+(cursor?"?after="+encodeURIComponent(cursor):""),{method:method==="RESET"?"POST":method,cache:"no-store",signal,headers:{Authorization:"Bearer "+data.session.access_token,...(input?{"Content-Type":"application/json"}:{})},...(input?{body:JSON.stringify(input)}:{})});
  const fallback=method==="GET"?"Couldn’t load the team. Reconnect and try again.":"Couldn’t complete the staff request.";
  const body=await response.json().catch(()=>null) as {error?:string;code?:string}|null;
  if(!response.ok||!body)throw new TeamActionError(body?.error||fallback,body?.code);
  return body;
 },[client,user]);
 const load=useCallback(async(cursor?:string|null)=>{
  const read=++sequence.current,started=version.current,actor=user?.id;setLoading(true);setLoadError("");
  const isCurrent=()=>active.current&&identity.current===actor&&read===sequence.current&&started===version.current;
  try{const data=await request(signal=>call("GET",signal,undefined,cursor)) as Directory;
   if(!isCurrent())return;
   setMembers(previous=>cursor?[...new Map([...previous,...data.members].map(m=>[m.user_id,m])).values()]:data.members);setNext(data.next);setDomains(data.domains);setEnabled(data.directCreationEnabled);setLoaded(true);
   if(client&&data.members.length){
    // Read compatible rows after the directory is available. Legacy rows have no bucket column.
    void request(signal=>client.from("staff_profiles").select().in("user_id",data.members.map(member=>member.user_id)).abortSignal(signal),5000).then(({data:photos,error})=>{
     if(!isCurrent()||error||!photos?.length)return;
     const byUser=new Map<string,StaffPhoto>(photos.map(photo=>[photo.user_id,photo]));
     setMembers(previous=>previous.map(member=>{
      const photo=byUser.get(member.user_id);
      return photo?{...member,avatar_path:photo.avatar_path,avatar_bucket:photo.avatar_bucket}:member;
     }));
    }).catch(()=>{});
   }
  }catch(error){if(isCurrent())setLoadError(error instanceof Error?error.message:"Couldn’t load the team. Reconnect and try again.");}
  finally{if(active.current&&read===sequence.current)setLoading(false);}
 },[call,client,user?.id]);
 useEffect(()=>{let cancelled=false;if(sessionPhase==="ready")queueMicrotask(()=>{if(!cancelled)void load();});return()=>{cancelled=true;};},[sessionPhase,load]);
 useEffect(()=>{const refresh=()=>{if(sessionPhase==="ready"&&!busy)void load();};window.addEventListener("gary-staff-directory-changed",refresh);return()=>window.removeEventListener("gary-staff-directory-changed",refresh);},[load,sessionPhase,busy]);
 const changed=()=>window.dispatchEvent(new Event("gary-team-access-changed"));
 function selectMode(value: "create"|"assign"){setDraft({...draft,mode:value});setFormError(null);}
 async function create(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(busy||!domains.length||(mode==="create"&&!enabled)||sessionPhase!=="ready")return;
  const email=staffEmail.safeParse(draft.email),name=staffName.safeParse(draft.full_name);
  if(!email.success){setFormError(new TeamActionError("Enter a valid staff email address.","invalid_email"));return;}
  if(!domains.includes(email.data.split("@")[1])){setFormError(new TeamActionError("Use an allowed company or Gmail address.","invalid_email_domain"));return;}
  if(!name.success){setFormError(new TeamActionError("Enter a staff name between 2 and 120 characters.","invalid_name"));return;}
  const actor=user?.id;
  setBusy("create");setFormError(null);
  try{
   const result=await editorTask((_db,signal)=>call("POST",signal,{...draft,full_name:name.data,email:email.data,mode})) as {invited?:boolean;confirmed?:boolean};
   if(!active.current||identity.current!==actor)return;
   if(mode==="create"){
    if(result.invited!==true)throw new TeamActionError("Couldn’t confirm the invitation. Try again to check the account before sending.");
    setDraft({...draft,full_name:name.data,email:email.data,mode:"assign"});
    notice(text("Invitation sent. Assign Home access after the staff member verifies their email."));
    return;
   }
   if(result.confirmed!==true)throw new TeamActionError("Staff access was not confirmed. Refresh the team before trying again.");
   version.current++;
   setDraft(emptyTeamDraft());notice(text("Home staff access assigned."));changed();await load();
  }catch(error){
   if(active.current&&identity.current===actor)setFormError(error instanceof TeamActionError?error:new TeamActionError(error instanceof Error?error.message:"Couldn’t complete the staff request."));
  }finally{if(active.current&&identity.current===actor)setBusy("");}
 }
 async function update(member:StaffAccount,role:"admin"|"manager"|"editor",activeValue:boolean){
  if(busy)return;setBusy(member.user_id);setError("");version.current++;
  try{await editorTask((_db,signal)=>call("PATCH",signal,{user_id:member.user_id,role,active:activeValue}));if(!active.current)return;notice(text(activeValue?"Staff access updated.":"Staff access disabled. Customer information has been preserved."));changed();await load();}
  catch(error){if(active.current)setError(error instanceof Error?error.message:"Couldn’t update staff access. Refresh before trying again.");}finally{if(active.current)setBusy("");}
 }
 async function remove(){
  if(!removing||busy)return;const target=removing,actor=user?.id;setBusy("delete:"+target.user_id);setError("");version.current++;
  try{await editorTask((_db,signal)=>call("DELETE",signal,{user_id:target.user_id}));if(!active.current||identity.current!==actor)return;setMembers(rows=>rows.filter(m=>m.user_id!==target.user_id));setRemoving(null);notice(text("Staff access deleted. The customer account and history are preserved."));changed();await load();}
  catch(error){if(active.current&&identity.current===actor)setError(error instanceof Error?error.message:"Couldn’t confirm deletion. Refresh before trying again.");}finally{if(active.current&&identity.current===actor)setBusy("");}
 }
 async function resetPassword(member:StaffAccount){
  if(busy)return;const actor=user?.id;setBusy("reset:"+member.user_id);setError("");
  try{await editorTask((_db,signal)=>call("RESET",signal,{user_id:member.user_id}));if(active.current&&identity.current===actor)notice(text("Password link requested. Ask the team member to check the newest email and spam folder."));}
  catch(error){if(active.current&&identity.current===actor)setError(error instanceof Error?error.message:"Couldn’t confirm the reset request. Refresh before trying again.");}finally{if(active.current&&identity.current===actor)setBusy("");}
 }
 if(!canViewTeam(staffRole))return null;
 const managing=canManageStaff(staffRole);
 const emailError=formError?.code==="invalid_email"||formError?.code==="invalid_email_domain";
 const nameError=formError?.code==="invalid_name";
 const formInfo=formError?.code==="existing_login"||formError?.code==="invitation_pending"||formError?.code==="home_access_active"||formError?.code==="home_access_disabled"||formError?.code==="invitation_in_progress";
 const roleLabel=(role:string)=>text(role==="owner"?"Owner":role==="admin"?"Administrator":role==="manager"?"Manager":"Staff");
 return <div className="team-manager">

  {managing&&<div className="team-creation-grid"><form className="admin-panel enquiry-form team-invite-form" onSubmit={create} noValidate>
   <div className="eyebrow">{text("HOME TEAM ACCESS")}</div><h2>{text("Add a team member")}</h2>
   <div className="team-account-modes" role="group" aria-label={text("Account setup mode")}><button type="button" aria-pressed={mode==="create"} disabled={!!busy} onClick={()=>selectMode("create")}>{text("Invite by email")}</button><button type="button" aria-pressed={mode==="assign"} disabled={!!busy} onClick={()=>selectMode("assign")}>{text("Assign existing login")}</button></div>
   <label>{text("Full name")}<input name="full_name" value={draft.full_name} onChange={event=>{setDraft({...draft,full_name:event.target.value});if(nameError)setFormError(null);}} aria-invalid={nameError||undefined} aria-describedby={nameError?"team-invite-feedback":undefined} autoComplete="off" required minLength={2} maxLength={120} disabled={!!busy}/></label>
   <label>{text("Staff email")}<input name="email" type="email" value={draft.email} onChange={event=>{setDraft({...draft,email:event.target.value});setFormError(null);}} aria-invalid={emailError||undefined} aria-describedby={emailError?"team-invite-feedback":undefined} autoComplete="off" required maxLength={254} disabled={!!busy}/></label>
   <label>{text("Assigned role")}<SelectField value={roles.includes(draft.role)?draft.role:roles[0]} disabled={!!busy} onValueChange={role=>setDraft({...draft,role:role as TeamDraft["role"]})}>{roles.map(role=><option key={role} value={role}>{roleLabel(role)}</option>)}</SelectField></label>
   <p className="form-info">{text(mode==="create"?"The staff member verifies their email and chooses their password. Assign their Home role afterward.":"A verified login is required before you can assign Home access.")}</p>
   {!loading&&!domains.length&&<p className="form-error" role="alert">{text("Couldn’t load staff email settings. Refresh the team directory to try again.")}</p>}
   {mode==="create"&&!enabled&&domains.length>0&&<p className="form-error">{text("Staff invitations require the server-only Supabase key.")}</p>}
   {formError&&<p id="team-invite-feedback" className={formInfo?"form-info":"form-error"} role={formInfo?"status":"alert"}>{text(formError.message)}</p>}
   {formError?.code==="existing_login"&&<button type="button" className="button button-small" disabled={!!busy} onClick={()=>selectMode("assign")}>{text("Assign existing login")}</button>}
   <button data-button-variant="confirm" className="button" aria-busy={busy==="create"||undefined} disabled={!!busy||(mode==="create"&&!enabled)||!domains.length||sessionPhase!=="ready"}>{busy==="create"?<LoaderCircle className="spin" size={17}/>:<UserPlus size={17}/>} {text(mode==="create"?(busy==="create"?"Sending invitation…":"Send staff invitation"):(busy==="create"?"Assigning access…":"Assign staff access"))}</button>
  </form><aside className="admin-panel team-permissions-guide"><ShieldCheck size={25}/><h2>{text("Which roles can you assign?")}</h2><p>{text("Peer and higher roles are protected.")}</p><table><thead><tr><th>{text("Signed-in role")}</th><th>{text("Assigned role")}</th></tr></thead><tbody><tr><th>{text("Owner")}</th><td>{text("Administrator, Manager, Staff")}</td></tr><tr><th>{text("Administrator")}</th><td>{text("Manager, Staff")}</td></tr><tr><th>{text("Manager")}</th><td>{text("Staff")}</td></tr><tr><th>{text("Staff")}</th><td>{text("No team access management")}</td></tr></tbody></table><h3>{text("Protected access")}</h3><p>{text("You cannot edit your own role or a peer or higher role. Only owners and administrators can delete lower-level staff access.")}</p><h3>{text("Who can you see?")}</h3><p>{text("Your directory includes accounts at your own role level and below. Higher roles are hidden. Peer accounts are view-only.")}</p></aside></div>}
  {!managing&&<p className="form-info">{text("You can view other staff members. Team access changes require a higher role.")}</p>}
  <section className="admin-panel team-directory" aria-label={text("Team directory")}><header><div><h2>{text("Your team")}</h2><p>{text("View accounts at your level or below. Manage lower-level accounts and preserve customer history.")}</p></div><div className="team-directory-tools">{loading&&<LoaderCircle className="spin" size={18}/>}<button type="button" className="button button-outline button-small" disabled={loading||!!busy} onClick={()=>void load()}><RefreshCw size={15}/>{text("Refresh")}</button></div></header>
   {loading&&<p role="status">{text(loaded?"Refreshing team directory…":"Loading team directory…")}</p>}
   {loadError&&<p className="form-error" role="alert">{text(loadError)}</p>}
   {error&&!removing&&<p className="form-error" role="alert">{text(error)}</p>}
   {members.filter(member=>canViewRole(staffRole,member.role)).map(member=>{const manageable=member.user_id!==user?.id&&canManageRole(staffRole,member.role);
    return <article className="team-member" key={member.user_id}><span className="team-avatar"><StaffAvatarImage path={member.avatar_path} bucket={member.avatar_bucket} fallback={<UserRound size={21}/>}/></span><div className="team-member-details"><strong>{member.display_name||member.email}</strong><span>{member.email}</span><div><span className={member.active?"team-state active":"team-state"}>{text(!member.active?"Access disabled":member.confirmed?"Active":"Email confirmation pending")}</span><small>{roleLabel(member.role)}</small></div>{managing&&(manageable||member.user_id===user?.id)&&<button className="text-link team-reset-action" type="button" disabled={!!busy||!member.active} onClick={()=>void resetPassword(member)}><KeyRound size={13}/>{text(busy==="reset:"+member.user_id?"Requesting reset…":"Send password link")}</button>}</div>
    {!manageable?<span className="team-protected"><Check size={13}/>{text(member.user_id===user?.id?"Your account":"View only")}</span>:<div className="team-member-actions"><SelectField aria-label={text("Assigned role")+" · "+member.email} value={member.role} disabled={!!busy} onValueChange={role=>void update(member,role as TeamDraft["role"],member.active)}>{roles.map(role=><option key={role} value={role}>{roleLabel(role)}</option>)}</SelectField><button data-button-variant={member.active?undefined:"restore"} type="button" className="text-link" disabled={!!busy} onClick={()=>void update(member,member.role as TeamDraft["role"],!member.active)}>{text(member.active?"Disable access":"Restore access")}</button>{canDeleteContent(staffRole)&&<button data-button-variant="danger" type="button" className="text-link text-danger" disabled={!!busy} onClick={()=>{setError("");setRemoving(member);}}><Trash2 size={14}/>{text("Delete access")}</button>}</div>}</article>;
   })}
   {loaded&&!members.length&&!loading&&!loadError&&<p>{text("No team members found.")}</p>}{next&&<button type="button" className="button button-outline" disabled={loading||!!busy} onClick={()=>void load(next)}>{text("Load more")}</button>}
  </section>
  <AnimatePresence initial={false}>{removing&&<DeleteConfirmation title={text("Delete staff access?")} target={removing.display_name+" · "+removing.email} description={text("This removes the staff assignment. The person’s customer account and customer history are preserved.")} busy={!!busy} error={error?text(error):""} onCancel={()=>{setRemoving(null);setError("");}} holdAction="revoke" onConfirm={remove}/>}</AnimatePresence>
 </div>;
}
