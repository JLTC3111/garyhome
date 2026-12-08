import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { supabasePlatform } from './supabase-platform.fixture.mjs';

const rpcs = {
  list_staff_accounts: ['after_email'],
  prepare_home_staff_invitation: ['target_email', 'assigned_role', 'reserve'],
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
  const people = new Map([['test-token', owner]]);
  const avatarPath = owner.id + '/' + crypto.randomUUID() + '.png';
  await db.query('insert into auth.users(id,email,email_confirmed_at)values($1,$2,now())', [owner.id, owner.email]);
  await db.query("insert into public.team_members(user_id,email,display_name,role)values($1,$2,'Project Owner','owner')", [owner.id, owner.email]);
  const state = { invitations: [], photoRequests: [] };

  async function asAuthenticated(user, sql, values) {
    return db.transaction(async tx => {
      await tx.query("select set_config('request.jwt.claims',$1,true)", [JSON.stringify({ sub: user.id, email: user.email })]);
      await tx.exec('set local role authenticated');
      return (await tx.query(sql, values)).rows;
    });
  }
  await asAuthenticated(owner, "insert into storage.objects(bucket_id,name)values('staff-avatars',$1)", [avatarPath]);
  await asAuthenticated(owner, 'insert into public.staff_profiles(user_id,avatar_path)values($1,$2)', [owner.id, avatarPath]);

  function client(token) {
    const user = people.get(token);
    function query(run) {
      const builder = { abortSignal: () => builder };
      builder.then = (resolve, reject) => run().then(data => ({ data, error: null }), error => ({ data: null, error })).then(resolve, reject);
      return builder;
    }
    return {
      auth: { getUser: async () => ({ data: { user: user ?? null }, error: null }) },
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
          const rows = await asAuthenticated(user, `select ${columns} from public.${table}${filter}`, values);
          return single ? rows[0] ?? null : rows;
        });
        builder.select = (fields = '*') => { columns = fields; return builder; };
        builder.eq = (field, value) => { filter = ` where ${field}=$1`; values = [value]; return builder; };
        builder.in = (field, ids) => { filter = ` where ${field}=any($1::uuid[])`; values = [ids]; return builder; };
        builder.single = builder.maybeSingle = () => { single = true; return builder; };
        return builder;
      },
      rpc(name, args) {
        return query(async () => {
          const parameters = rpcs[name];
          const call = `public.${name}(${parameters.map((_, index) => '$' + (index + 1)).join(',')})`;
          const values = parameters.map(key => args[key]);
          if (name === 'list_staff_accounts') return asAuthenticated(user, 'select * from ' + call, values);
          return (await asAuthenticated(user, 'select ' + call + ' as result', values))[0].result;
        });
      },
    };
  }

  const server = {
    publicSupabase: client,
    staffAdminClient: () => ({ auth: { admin: {
      async inviteUserByEmail(email, options) {
        state.invitations.push({ email, redirectTo: options.redirectTo });
        state.onInvite?.();
        await state.inviteWait;
        await db.query('insert into auth.users(id,email,invited_at)values($1,$2,now())', [invitee.id, email]);
        return { data: { user: { id: invitee.id, email } }, error: null };
      },
    } } }),
  };
  async function verifyInvite() {
    await db.query('update auth.users set email_confirmed_at=now() where id=$1', [invitee.id]);
    people.set('invitee-token', invitee);
  }
  return { db, owner, invitee, avatarPath, state, server, client, verifyInvite };
}
