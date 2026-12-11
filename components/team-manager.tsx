"use client";
import { AnimatePresence } from "motion/react";
import { useCallback,useEffect,useRef,useState } from "react";
import { Check,KeyRound,LoaderCircle,RefreshCw,Trash2,UserRound } from "lucide-react";
import { SelectField } from "./select-field";
import { DeleteConfirmation } from "./delete-confirmation";
import { useSite } from "./site-context";
import { StaffAvatarImage } from "./staff-avatar-image";
import { useStudioText } from "./use-studio-text";
import { fetchWithDeadline,request } from "@/lib/requests";
import { assignableRoles,canDeleteContent,canManageRole,canManageStaff,canViewTeam,canViewRole,type StaffAccount,type StaffPhoto } from "@/lib/staff";
import { TeamInvitations, type TeamDraft } from "./team-invitations";
export { emptyTeamDraft, type TeamDraft } from "./team-invitations";

type Directory={members:StaffAccount[];next:string|null;domains:string[];directCreationEnabled:boolean};
export function TeamManager({draft,setDraft}:{draft:TeamDraft;setDraft:(draft:TeamDraft)=>void}){
 const {client,user,staffRole,sessionPhase,editorTask,notice}=useSite(),text=useStudioText();
 const [members,setMembers]=useState<StaffAccount[]>([]),[next,setNext]=useState<string|null>(null),[domains,setDomains]=useState<string[]>([]),[enabled,setEnabled]=useState(false);
 const [loading,setLoading]=useState(true),[loaded,setLoaded]=useState(false),[busy,setBusy]=useState(""),[error,setError]=useState("");
 const [loadError,setLoadError]=useState("");
 const [removing,setRemoving]=useState<StaffAccount|null>(null);
 const active=useRef(true),identity=useRef(user?.id),sequence=useRef(0),version=useRef(0);
 const roles=assignableRoles(staffRole);
 useEffect(()=>{identity.current=user?.id;},[user?.id]);
 useEffect(()=>{active.current=true;return()=>{active.current=false;};},[]);
 useEffect(()=>{const allowed=assignableRoles(staffRole);if(!allowed.includes(draft.role)&&allowed.length)setDraft({...draft,role:allowed[0]});},[staffRole,draft,setDraft]);
 const call=useCallback(async(method:string,signal:AbortSignal,input?:unknown,cursor?:string|null,endpoint?:string):Promise<unknown>=>{
  if(!client||!user)throw new Error("Sign in again before managing staff.");
  const {data,error}=await client.auth.getSession();
  if(error||data.session?.user.id!==user.id||identity.current!==user.id)throw new Error("Your account changed. Sign in again before continuing.");
  signal.throwIfAborted();
  const response=await fetchWithDeadline((endpoint??(method==="RESET"?"/api/admin/team/reset-password":"/api/admin/team"))+(cursor?"?after="+encodeURIComponent(cursor):""),{method:method==="RESET"?"POST":method,cache:"no-store",signal,headers:{Authorization:"Bearer "+data.session.access_token,...(input?{"Content-Type":"application/json"}:{})},...(input?{body:JSON.stringify(input)}:{})});
  const fallback=method==="GET"?"Couldn’t load the team. Reconnect and try again.":"Couldn’t complete the staff request.";
  const body=await response.json().catch(()=>null) as {error?:string}|null;
  if(!response.ok||!body)throw new Error(body?.error||fallback);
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
 useEffect(()=>{const refresh=()=>{if(sessionPhase==="ready")void load();};window.addEventListener("gary-staff-directory-changed",refresh);return()=>window.removeEventListener("gary-staff-directory-changed",refresh);},[load,sessionPhase]);
 const changed=()=>window.dispatchEvent(new Event("gary-team-access-changed"));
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
 const roleLabel=(role:string)=>text(role==="owner"?"Owner":role==="admin"?"Administrator":role==="manager"?"Manager":"Staff");
 return <div className="team-manager">

  {managing&&<TeamInvitations call={call} draft={draft} setDraft={setDraft} domains={domains} mailEnabled={enabled}
    roles={roles} roleLabel={roleLabel} onAssigned={()=>{version.current++;changed();void load();}}/>}
  {managing&&!loading&&!domains.length&&!loadError&&<p className="form-error" role="alert">{text("Couldn’t load staff email settings. Refresh the team directory to try again.")}</p>}
  {!managing&&<p className="form-info">{text("You can view other staff members. Team access changes require a higher role.")}</p>}
  <section id="team-directory" className="admin-panel team-directory" aria-label={text("Team directory")}><header><div><h2>{text("Your team")}</h2><p>{text("View accounts at your level or below. Manage lower-level accounts and preserve customer history.")}</p></div><div className="team-directory-tools">{loading&&<LoaderCircle className="spin" size={18}/>}<button type="button" className="button button-outline button-small" disabled={loading||!!busy} onClick={()=>window.dispatchEvent(new Event("gary-staff-directory-changed"))}><RefreshCw size={15}/>{text("Refresh")}</button></div></header>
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
