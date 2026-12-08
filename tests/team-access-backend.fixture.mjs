import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { supabasePlatform } from './supabase-platform.fixture.mjs';

const rpcs = {
  list_staff_accounts: ['after_email'],
  prepare_home_staff_invitation: ['target_email', 'assigned_role', 'reserve'],
  manage_home_staff_invitations: ['p_action','p_id','p_email','p_name','p_role','p_request'],
  finish_home_staff_invitation_mail: ['p_request','p_ok','p_user'],
  home_staff_invitation_for_recipient: ['p_id','p_accept'],
  find_staff_account: ['target_email', 'assigned_role'],
  assign_staff_account: ['target_email', 'full_name', 'assigned_role'],
  set_staff_access: ['target_user_id', 'assigned_role', 'enabled'],
  remove_staff_access: ['target_user_id'],
};

export async function teamAccessBackend(t) {
  const db = new PGlite();
  t.after(() => db.close());
  const root = new URL('../supabase/', import.meta.url);
  const avatarMigration = await readFile(new URL('migrations/20261126100206_gary_home_website_profile_photos.sql', root), 'utf8');
  const setup = await readFile(new URL('setup.sql', root), 'utf8');
  // Reproduce the hosted three-column schema while exercising the new invitation migration.
  await db.exec(supabasePlatform);
  await db.exec(setup.replace(avatarMigration, ''));

  const owner = { id: crypto.randomUUID(), email: 'owner@gmail.com' };
  const invitee = { id: crypto.randomUUID(), email: 'colleague@gmail.com' };
  const people = new Map([['test-token', owner],[owner.id,owner]]);
  const avatarPath = owner.id + '/' + crypto.randomUUID() + '.png';
  await db.query('insert into auth.users(id,email,email_confirmed_at)values($1,$2,now())', [owner.id, owner.email]);
  await db.query("insert into public.team_members(user_id,email,display_name,role)values($1,$2,'Project Owner','owner')", [owner.id, owner.email]);
  const state = { invitations: [], signupResends: [], photoRequests: [] };

  async function asAuthenticated(user, sql, values, role = 'authenticated') {
    return db.transaction(async tx => {
      await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user.id, email: user.email })]);
      await tx.exec('set local role '+role);
      return (await tx.query(sql, values)).rows;
    });
  }
  await asAuthenticated(owner, "insert into storage.objects(bucket_id,name)values('staff-avatars',$1)", [avatarPath]);
  await asAuthenticated(owner, 'insert into public.staff_profiles(user_id,avatar_path)values($1,$2)', [owner.id, avatarPath]);

  function client(token, role = 'authenticated') {
    const user = people.get(token) ?? (role === 'service_role' ? {id:null,email:null} : null);
    function query(run) {
      const builder = { abortSignal: () => builder };
      builder.then = (resolve, reject) => run().then(data => ({ data, error: null }), error => ({ data: null, error })).then(resolve, reject);
      return builder;
    }
    return {
      auth: {
        getUser: async () => ({ data: { user }, error: null }),
        async resend({email,type,options}) {
          state.signupResends.push({email,type,redirectTo:options.emailRedirectTo});
          if(state.mailError)return {data:{user:null},error:state.mailError};
          if(!state.neutralSignupResend)await db.query('update auth.users set confirmation_sent_at=clock_timestamp() where email=$1 and email_confirmed_at is null',[email]);
          return {data:{user:null},error:null};
        },
      },
      from(table) {
        let columns = '*', filter = '', values = [], single = false;
        const builder = query(async () => {
          if (!['team_members', 'staff_settings', 'staff_profiles'].includes(table)) throw new Error('Unexpected team table: ' + table);
          if (table === 'staff_profiles') {
            state.photoRequests.push(columns);
            state.onPhotoRead?.();
            await state.photoWait;
            if (state.photoError) throw state.photoError;
          }
          const rows = await asAuthenticated(user, `select ${columns} from public.${table}${filter}`, values,role);
          return single ? rows[0] ?? null : rows;
        });
        builder.select = (fields = '*') => { columns = fields; return builder; };
        builder.eq = (field, value) => { filter = ` where ${field}=$1`; values = [value]; return builder; };
        builder.in = (field, ids) => { filter = ` where ${field}=any($1::uuid[])`; values = [ids]; return builder; };
        builder.single = builder.maybeSingle = () => { single = true; return builder; };
        return builder;
      },
      rpc(name, args = {}) {
        return query(async () => {
          const parameters = rpcs[name];
          const call = `public.${name}(${parameters.map((_, index) => '$' + (index + 1)).join(',')})`;
          const values = parameters.map(key => args[key]??null);
          if(name==='finish_home_staff_invitation_mail'&&state.dropMailReceipt)throw new Error('Fixture lost the database receipt request');
          if (name === 'list_staff_accounts') return asAuthenticated(user, 'select * from ' + call, values,role);
          const result=(await asAuthenticated(user, 'select ' + call + ' as result', values,role))[0].result;
          if(name==='home_staff_invitation_for_recipient'&&args.p_accept&&state.loseAcceptanceResponse){
            state.loseAcceptanceResponse=false;
            throw new Error('Fixture response lost after membership was saved');
          }
          return result;
        });
      },
    };
  }

  const server = {
    publicSupabase: client,
    staffAdminClient: () => ({ rpc:client(undefined,'service_role').rpc, auth: { admin: {
      async inviteUserByEmail(email, options) {
        state.invitations.push({ email, redirectTo: options.redirectTo });
        state.onInvite?.();
        await state.inviteWait;
        if(state.mailError)return {data:{user:null},error:state.mailError};
        let account=(await db.query('select id,email,email_confirmed_at from auth.users where email=$1',[email])).rows[0];
        if(account?.email_confirmed_at)return {data:{user:null},error:{code:'email_exists',status:422}};
        if(account)await db.query('update auth.users set invited_at=clock_timestamp(),confirmation_sent_at=clock_timestamp() where id=$1',[account.id]);
        else {
          account=email===invitee.email?invitee:{id:crypto.randomUUID(),email};
          await db.query('insert into auth.users(id,email,invited_at,confirmation_sent_at)values($1,$2,clock_timestamp(),clock_timestamp())',[account.id,email]);
        }
        if(state.loseMailResponse)throw new Error('Fixture response lost after Auth accepted the email');
        return { data: { user: account }, error: null };
      },
    } } }),
  };
  async function account(email,{verified=false,role,invited=false}={}){
    const user={id:crypto.randomUUID(),email};
    await db.query('insert into auth.users(id,email,email_confirmed_at,invited_at)values($1,$2,$3,$4)',[
      user.id,email,verified?new Date():null,invited?new Date():null,
    ]);
    if(role)await db.query("insert into public.team_members(user_id,email,display_name,role)values($1,$2,'Fixture staff',$3)",[user.id,email,role]);
    people.set(user.id,user);
    return user;
  }
  async function verifyInvite(recipient=invitee) {
    await db.query('update auth.users set email_confirmed_at=clock_timestamp() where id=$1', [recipient.id]);
    people.set(recipient.id,recipient);
    if(recipient.id===invitee.id)people.set('invitee-token',invitee);
  }
  return { db, owner, invitee, avatarPath, state, server, client, account, verifyInvite };
}
