import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { teamAccessBackend } from './team-access-backend.fixture.mjs';

const base = path.resolve(import.meta.dirname, '..');
const require = createRequire(import.meta.url);
const canonical = 'https://staff.garyhome.vn/auth/invite';
const subroute = '/api/admin/team/invitations';

function routes(server) {
  const modules = new Map();
  function load(file) {
    if(file.endsWith('/lib/server.ts'))return server;
    if(modules.has(file))return modules.get(file).exports;
    const module = {exports:{}};
    modules.set(file,module);
    const code = ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
    const dependency = id => {
      if(!id.startsWith('.')&&!id.startsWith('@/'))return require(id);
      const target = id.startsWith('@/')?path.join(base,id.slice(2)):path.resolve(path.dirname(file),id);
      return load(target.endsWith('.ts')?target:target+'.ts');
    };
    vm.runInThisContext('(function(exports,require,module){'+code+'\n})',{filename:file})(module.exports,dependency,module);
    return module.exports;
  }
  return async function call(value,{token='test-token',endpoint=subroute,origin}={}){
    const method=value?'POST':'GET';
    const request=new Request('http://localhost:3000'+endpoint,{method,headers:{
      Authorization:token?'Bearer '+token:'','Content-Type':'application/json',...(origin?{Origin:origin}:{}),
    },...(value?{body:JSON.stringify(value)}:{})});
    const response=await load(path.join(base,'app',endpoint,'route.ts'))[method](request);
    return {status:response.status,data:await response.json()};
  };
}

test('local Home invitation routes and real SQL authorize onboarding, resends and acceptance',{timeout:15000},async t=>{
  const platform=await teamAccessBackend(t);
  const {db,state,owner,invitee}=platform;
  const call=routes(platform.server);
  const details=(email,role='editor')=>({email,full_name:'Fixture teammate',role});
  const send=(email,role)=>({action:'send',...details(email,role),request_id:crypto.randomUUID()});
  const repeat=(invitation,action='send')=>({action,id:invitation.id,request_id:crypto.randomUUID()});
  const action=(email,role='editor')=>call({action:'inspect',email,role});
  const newRecord=async(email,options={})=>{
    const result=await call(send(email),options);
    assert.equal(result.status,200,JSON.stringify(result.data));
    assert.equal(result.data.state,'sent',JSON.stringify(result.data));
    return result.data.invitation;
  };
  const expireCooldown=async email=>db.query("update private.home_staff_invitation_attempts set expires_at=clock_timestamp()-interval '1 second' where email=$1",[email]);
  const expireInvitation=async id=>db.query("update private.home_staff_invitations set expires_at=clock_timestamp()-interval '1 second' where id=$1",[id]);
  const accept=(user,id)=>platform.client(user.id).rpc('home_staff_invitation_for_recipient',{p_id:id,p_accept:true});
  const offer=user=>platform.client(user.id).rpc('home_staff_invitation_for_recipient');
  const membership=async user=>(await db.query('select role,active,assigned_by,password_change_reminder from public.team_members where user_id=$1',[user.id])).rows;
  const signup=await platform.account('signup@gmail.com');
  const verified=await platform.account('verified@gmail.com',{verified:true});
  const editor=await platform.account('editor@gmail.com',{verified:true,role:'editor'});
  const manager=await platform.account('manager@gmail.com',{verified:true,role:'manager'});
  let invitation;

  await t.test('the form lookup distinguishes account and membership state under staff authorization',async()=>{
    for(const [email,expected] of [[invitee.email,'new'],[signup.email,'unverified'],[verified.email,'verified'],[editor.email,'member']]){
      assert.equal((await action(email)).data.state,expected);
    }
    const calls=state.invitations.length+state.signupResends.length;
    assert.equal((await call(send(verified.email))).data.state,'verified');
    assert.equal((await call(send(editor.email))).data.state,'member');
    assert.equal((await call(send(invitee.email),{token:''})).status,401);
    assert.equal((await call(send(invitee.email),{token:verified.id})).status,403);
    assert.equal((await call(send(invitee.email),{token:editor.id})).status,403);
    assert.equal((await call(send(invitee.email,'manager'),{token:manager.id})).status,403);
    assert.equal((await call(send(invitee.email),{origin:'https://other.invalid'})).status,403);
    assert.equal((await call(send('no@outside.invalid'))).status,400);
    assert.equal(state.invitations.length+state.signupResends.length,calls);
    const direct=await platform.client(editor.id).rpc('manage_home_staff_invitations',{p_action:'list'});
    assert.equal(direct.error.code,'42501');
    const forgedReceipt=await platform.client(owner.id).rpc('finish_home_staff_invitation_mail',{p_request:crypto.randomUUID(),p_ok:true});
    assert.equal(forgedReceipt.error.code,'42501');
    const assignment=await call({mode:'assign',...details(verified.email,'manager')},{endpoint:'/api/admin/team'});
    assert.equal(assignment.status,200);
    assert.equal((await membership(verified))[0].role,'manager');
  });

  await t.test('a new invite sends once and role changes carry through verified acceptance',async()=>{
    const payload=send(invitee.email);
    const start=await call(payload);
    invitation=start.data.invitation;
    assert.equal(start.data.state,'sent',JSON.stringify(start.data));
    assert.ok(invitation.last_sent_at);
    assert.deepEqual(state.invitations,[{email:invitee.email,redirectTo:canonical}]);
    assert.equal((await call(payload)).data.state,'record');
    assert.equal((await call(send(invitee.email))).data.state,'record');
    assert.equal((await call(repeat(invitation))).data.state,'cooldown');
    assert.equal(state.invitations.length,1);
    assert.deepEqual(await membership(invitee),[]);
    assert.equal((await accept(verified,invitation.id)).error.code,'42501');
    const changed=await call({action:'change_role',id:invitation.id,role:'manager'});
    assert.equal(changed.data.invitation.role,'manager');
    assert.equal((await call({action:'change_role',id:invitation.id,role:'admin'},{token:manager.id})).status,403);
    await platform.verifyInvite();
    const candidate=await offer(invitee);
    assert.deepEqual(candidate.data,{state:'ready',id:invitation.id,role:'manager',needs_password:true});
    const completed=await accept(invitee,invitation.id);
    assert.deepEqual(completed.data,{state:'accepted',role:'manager'});
    assert.deepEqual((await accept(invitee,invitation.id)).data,completed.data);
    assert.deepEqual(await membership(invitee),[{role:'manager',active:true,assigned_by:owner.id,password_change_reminder:false}]);
    const page=await call();
    assert.equal(page.data.invitations.find(row=>row.id===invitation.id).status,'accepted');
    assert.deepEqual(Object.keys(page.data.invitations[0]).sort(),[
      'created_at','email','expires_at','full_name','id','last_sent_at','retry_at','role','status','verified',
    ]);
    assert.equal((await call({action:'revoke',id:invitation.id})).data.state,'closed');
  });

  await t.test('a signup gets a new verification email, can renew after expiry, and keeps the same identity',async()=>{
    const row=await newRecord(signup.email);
    assert.deepEqual(state.signupResends,[{email:signup.email,type:'signup',redirectTo:canonical}]);
    assert.equal((await accept(signup,row.id)).error.code,'42501');
    await expireCooldown(signup.email);
    await expireInvitation(row.id);
    const expired=await call(repeat(row));
    assert.equal(expired.data.state,'expired');assert.equal(expired.data.invitation.status,'expired');
    const renewal=await call(repeat(row,'renew'));
    assert.equal(renewal.data.state,'sent');
    assert.equal(renewal.data.invitation.id,row.id);
    assert.equal(state.signupResends.length,2);
    await platform.verifyInvite(signup);
    assert.deepEqual((await accept(signup,row.id)).data,{state:'accepted',role:'editor'});
    assert.equal((await db.query('select count(*)::int as accounts from auth.users where email=$1',[signup.email])).rows[0].accounts,1);
  });

  await t.test('an older Auth invite resends by its original method and a revoked invite cannot grant access',async()=>{
    const legacy=await platform.account('legacy-invite@gmail.com',{invited:true});
    const row=await newRecord(legacy.email);
    assert.deepEqual(state.invitations.at(-1),{email:legacy.email,redirectTo:canonical});
    const revoked=await call({action:'revoke',id:row.id});
    assert.equal(revoked.data.invitation.status,'revoked');
    await platform.verifyInvite(legacy);
    assert.deepEqual((await accept(legacy,row.id)).data,{state:'revoked'});
    assert.deepEqual(await membership(legacy),[]);
  });

  await t.test('expiry and lost authority are checked again on acceptance',async()=>{
    const expiredAccount=await platform.account('expired@gmail.com');
    const expired=await newRecord(expiredAccount.email);
    await expireInvitation(expired.id);
    await platform.verifyInvite(expiredAccount);
    assert.deepEqual((await accept(expiredAccount,expired.id)).data,{state:'expired'});
    assert.deepEqual(await membership(expiredAccount),[]);

    const blockedAccount=await platform.account('blocked@gmail.com');
    const blocked=await newRecord(blockedAccount.email,{token:manager.id});
    await platform.verifyInvite(blockedAccount);
    await db.query("update public.team_members set role='editor' where user_id=$1",[manager.id]);
    assert.deepEqual((await accept(blockedAccount,blocked.id)).data,{state:'authority_changed'});
    assert.deepEqual(await membership(blockedAccount),[]);
    const change=await call({action:'change_role',id:blocked.id,role:'manager'});
    assert.equal(change.data.invitation.role,'manager');
    assert.deepEqual((await accept(blockedAccount,blocked.id)).data,{state:'accepted',role:'manager'});
  });

  await t.test('concurrent acceptance and revocation yield only one terminal outcome',async()=>{
    const recipient=await platform.account('race@gmail.com');
    const row=await newRecord(recipient.email);
    await platform.verifyInvite(recipient);
    const [accepted,revoked]=await Promise.all([accept(recipient,row.id),call({action:'revoke',id:row.id})]);
    const won=accepted.data.state==='accepted';
    assert.equal(revoked.data.invitation.status,won?'accepted':'revoked');
    assert.equal((await membership(recipient)).length,won?1:0);
    assert.equal((await db.query('select accepted_at is not null and revoked_at is not null as conflict from private.home_staff_invitations where id=$1',[row.id])).rows[0].conflict,false);
  });

  await t.test('a lost Auth response never reports mail sent, and retries reconcile without replay',async()=>{
    const email='timeout@gmail.com',payload=send(email);
    state.loseMailResponse=true;
    const attempted=await call(payload);
    state.loseMailResponse=false;
    const row=attempted.data.invitation;
    assert.equal(attempted.data.state,'send_failed');
    assert.equal(row.last_sent_at,null);
    assert.equal((await call(payload)).data.state,'record');
    assert.equal((await call(repeat(row))).data.state,'cooldown');
    assert.equal(state.invitations.filter(item=>item.email===email).length,1);
    const [recipient]=(await db.query('select id,email from auth.users where email=$1',[email])).rows;
    await platform.verifyInvite(recipient);
    assert.deepEqual((await accept(recipient,row.id)).data,{state:'accepted',role:'editor'});
    assert.equal((await membership(recipient)).length,1);
  });

  await t.test('a neutral Auth resend response does not label the email as sent',async()=>{
    const account=await platform.account('neutral@gmail.com');
    state.neutralSignupResend=true;
    const response=await call(send(account.email));
    state.neutralSignupResend=false;
    assert.equal(response.data.state,'send_failed');
    assert.equal(response.data.invitation.status,'send_failed');
    assert.equal(response.data.invitation.last_sent_at,null);
    assert.deepEqual(await membership(account),[]);
  });

  await t.test('verification can recover a new identity after the server loses the mail receipt',async()=>{
    const email='receipt@gmail.com',payload=send(email);
    state.dropMailReceipt=true;
    const failed=await call(payload);
    state.dropMailReceipt=false;
    assert.equal(failed.status,503);
    const retry=await call(payload);
    assert.equal(retry.data.state,'record');
    assert.equal(retry.data.invitation.last_sent_at,null);
    assert.equal(state.invitations.filter(item=>item.email===email).length,1);
    const [recipient]=(await db.query('select id,email from auth.users where email=$1',[email])).rows;
    await platform.verifyInvite(recipient);
    assert.deepEqual((await accept(recipient,retry.data.invitation.id)).data,{state:'accepted',role:'editor'});
  });

  await t.test('per-sender rate limits persist despite target changes',async()=>{
    await db.query("insert into private.home_staff_invitation_mail(id,invitation_id,requested_by,requested_at,method) select gen_random_uuid(),$1,$2,now()-interval '5 minutes','invite' from generate_series(1,15)",[invitation.id,owner.id]);
    const before=state.invitations.length;
    const limited=await call(send('newtarget@gmail.com'));
    assert.equal(limited.data.state,'cooldown');
    assert.ok(limited.data.retry_at);
    assert.equal(state.invitations.length,before);
  });
});
