import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';

const base = path.resolve(import.meta.dirname, '..');
function runtime(platform, values = {}, nodeFallback = {}) {
  const calls = [], modules = new Map(), cache = new Map(), cacheOptions = [];
  const process = { env: platform === 'node' ? values : nodeFallback };
  function load(relative) {
    if (modules.has(relative)) return modules.get(relative).exports;
    const loadedModule = { exports: {} }; modules.set(relative, loadedModule);
    const source = ts.transpileModule(fs.readFileSync(path.join(base, relative), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;
    const dependency = id => {
      if (id === 'cloudflare:workers') return { env: values };
      if (id === './home-deployment') return load('lib/home-deployment.ts');
      if (id === './runtime-env') return load(platform === 'node' ? 'lib/runtime-env.ts' : 'lib/runtime-env.cloudflare.ts');
      if (id === '@/lib/server') return load('lib/server.ts');
      if (id === '@/lib/public-backend') return load('lib/public-backend.ts');
      if (id === '@/lib/r2-listing-photo-config') return load('lib/r2-listing-photo-config.ts');
      if (id === '@supabase/supabase-js') return { createClient(url, key, options) { const client = { url, key, options }; calls.push(client); return client; } };
      if (id === 'next/cache') return { unstable_cache(read, key, options) {
        cacheOptions.push({ key, options });
        return async () => {
          const id = JSON.stringify(key);
          if (cache.has(id)) return cache.get(id);
          const value = await read();
          cache.set(id, value);
          return value;
        };
      } };
      if (id === './seed') return { seed: {} };
      if (id === './requests') return { fetchWithDeadline() { throw new Error('No external requests in runtime configuration checks.'); } };
      if (id === './public-content') return { ContentReadError: class extends Error {} };
      if (id === './listing-part-files' || id === './content-assets' || id === './listing-store') return {};
      throw new Error('Unexpected runtime dependency: ' + id);
    };
    vm.runInNewContext('(function(exports,require,module,process){' + source + '\n})', { Response, console, URL }, { filename: relative })(loadedModule.exports, dependency, loadedModule, process);
    return loadedModule.exports;
  }
  return { server: load('lib/server.ts'), config: load('app/api/config/route.ts'), page: load('lib/public-backend.ts'), calls, cacheOptions };
}

for (const platform of ['node', 'cloudflare']) test(`${platform} runtime reads Supabase settings and exposes only public configuration`, async () => {
  const values = { SUPABASE_URL: 'https://project.example.invalid', SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test', SUPABASE_SECRET_KEY: 'sb_secret_server_test' };
  const h = runtime(platform, values, { SUPABASE_URL: 'https://wrong.example.invalid', SUPABASE_SECRET_KEY: 'wrong-server-key' });
  const response = await h.config.GET(), body = await response.json();
  assert.equal(response.headers.get('cache-control'), 'public, max-age=300, s-maxage=300');
  assert.deepEqual(body, { url: values.SUPABASE_URL, publishableKey: values.SUPABASE_PUBLISHABLE_KEY, configured: true });
  assert.deepEqual({ ...h.page.publicBackend() }, body, 'pages carry exactly what the route returns');
  assert.equal(h.calls.length, 0, 'Public configuration must not construct an admin client.');
  const customer = h.server.publicSupabase('customer-session');
  assert.equal(customer.key, values.SUPABASE_PUBLISHABLE_KEY);
  assert.equal(customer.options.global.headers.Authorization, 'Bearer customer-session');
  assert.equal(customer.options.auth.persistSession, false);
  const admin = h.server.staffAdminClient();
  assert.equal(admin.key, values.SUPABASE_SECRET_KEY); assert.equal(admin.url, values.SUPABASE_URL);
  assert.equal(admin.options.auth.persistSession, false); assert.equal(admin.options.auth.detectSessionInUrl, false);
  assert.ok(!JSON.stringify(body).includes(values.SUPABASE_SECRET_KEY));
});

test('an incomplete Node deployment stays unconfigured without constructing Supabase clients', async () => {
  const h = runtime('node', { SUPABASE_SECRET_KEY: 'server-key-with-no-project-url' });
  const response = await h.config.GET();
  assert.equal((await response.json()).configured, false);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(h.server.publicSupabase(), null); assert.equal(h.server.staffAdminClient(), null);
  assert.equal(h.calls.length, 0);
});

test('R2migration selects its suffixed URL and both keys together', async () => {
  const values = {
    SUPABASE_URL: 'https://production.example.invalid',
    SUPABASE_PUBLISHABLE_KEY: 'production-public-key',
    SUPABASE_SECRET_KEY: 'production-server-key',
    SUPABASE_URL_R2MIGRATION: 'https://staging.example.invalid',
    SUPABASE_PUBLISHABLE_KEY_R2MIGRATION: 'staging-public-key',
    SUPABASE_SECRET_KEY_R2MIGRATION: 'staging-server-key',
  };
  const h = runtime('node', values);
  const response = await h.config.GET();
  assert.deepEqual(await response.json(), { url: values.SUPABASE_URL_R2MIGRATION, publishableKey: values.SUPABASE_PUBLISHABLE_KEY_R2MIGRATION, configured: true });
  const customer = h.server.publicSupabase();
  const admin = h.server.staffAdminClient();
  assert.equal(customer.url, values.SUPABASE_URL_R2MIGRATION);
  assert.equal(customer.key, values.SUPABASE_PUBLISHABLE_KEY_R2MIGRATION);
  assert.equal(admin.url, values.SUPABASE_URL_R2MIGRATION);
  assert.equal(admin.key, values.SUPABASE_SECRET_KEY_R2MIGRATION);
  assert.equal(h.server.backendSecret(), values.SUPABASE_SECRET_KEY_R2MIGRATION);
});

test('incomplete R2migration configuration cannot inherit production credentials', async () => {
  const production = { SUPABASE_URL: 'https://production.example.invalid', SUPABASE_PUBLISHABLE_KEY: 'production-public-key', SUPABASE_SECRET_KEY: 'production-server-key' };
  const partial = runtime('node', { ...production, SUPABASE_URL_R2MIGRATION: 'https://staging.example.invalid' });
  assert.equal((await (await partial.config.GET()).json()).configured, false);
  assert.equal(partial.server.publicSupabase(), null);
  assert.equal(partial.server.staffAdminClient(), null);
  assert.equal(partial.server.backendSecret(), '');
  const missing = runtime('node', { ...production, BRANCH: 'R2migration' });
  assert.equal((await (await missing.config.GET()).json()).configured, false);
  assert.equal(missing.server.publicSupabase(), null);
  assert.equal(missing.server.staffAdminClient(), null);
  assert.equal(missing.server.backendSecret(), '');
});

test('R2 exposes only the configured environment bucket and public origin', async () => {
  const values = {BRANCH:'R2migration', SUPABASE_URL:'https://production.example.invalid',
    SUPABASE_URL_R2MIGRATION:'https://staging.example.invalid', SUPABASE_PUBLISHABLE_KEY_R2MIGRATION:'staging-public', SUPABASE_SECRET_KEY_R2MIGRATION:'staging-secret',
    R2_ACCOUNT_ID_R2MIGRATION:'a'.repeat(32), R2_ACCESS_KEY_ID_R2MIGRATION:'fixture-access-key', R2_SECRET_ACCESS_KEY_R2MIGRATION:'fixture-r2-secret',
    R2_BUCKET_R2MIGRATION:'garyhome-r2-staging', R2_PUBLIC_ORIGIN_R2MIGRATION:'https://pub-test.r2.dev'};
  const response=await runtime('node',values).config.GET();
  const body=await response.json();
  assert.deepEqual(body.listingPhotoStorage,{provider:'r2',configured:true,bucket:'garyhome-r2-staging',publicOrigin:values.R2_PUBLIC_ORIGIN_R2MIGRATION});
  assert.equal(response.headers.get('cache-control'),'no-store');
  assert.ok(!JSON.stringify(body).includes(values.R2_SECRET_ACCESS_KEY_R2MIGRATION));
  assert.ok(!JSON.stringify(body).includes(values.R2_ACCESS_KEY_ID_R2MIGRATION));
  const drafts='garyhome-r2-staging-drafts',deletion='garyhome-r2-staging-deletion';
  const partial=await (await runtime('node',{...values,R2_DRAFT_BUCKET_R2MIGRATION:drafts}).config.GET()).json();
  assert.equal(partial.listingPhotoStorage.configured,true);assert.equal(partial.listingPhotoStorage.lifecycleConfigured,false);
  const all=await (await runtime('node',{...values,R2_DRAFT_BUCKET_R2MIGRATION:drafts,R2_DELETION_BUCKET_R2MIGRATION:deletion}).config.GET()).json();
  assert.deepEqual(all.listingPhotoStorage.lifecycle,{draftBucket:drafts,deletionBucket:deletion});
  const wrongDraft=await (await runtime('node',{...values,R2_DRAFT_BUCKET_R2MIGRATION:'garyhome-r2-production-drafts',R2_DELETION_BUCKET_R2MIGRATION:deletion}).config.GET()).json();
  assert.equal(wrongDraft.listingPhotoStorage.lifecycleConfigured,false);

  const wrongBucket=await (await runtime('node',{...values,R2_BUCKET_R2MIGRATION:'garyhome-r2-production'}).config.GET()).json();
  assert.deepEqual(wrongBucket.listingPhotoStorage,{provider:'r2',configured:false});
  const wrongDatabase=await (await runtime('node',{...values,SUPABASE_URL_R2MIGRATION:values.SUPABASE_URL}).config.GET()).json();
  assert.deepEqual(wrongDatabase.listingPhotoStorage,{provider:'r2',configured:false});
  const production={BRANCH:'main',CONTEXT:'production',SUPABASE_URL:values.SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY:'production-public',SUPABASE_SECRET_KEY:'production-secret'};
  assert.equal((await (await runtime('node',production).config.GET()).json()).listingPhotoStorage,undefined);
  const productionR2={...production,R2_ACCOUNT_ID_PRODUCTION:'b'.repeat(32),R2_ACCESS_KEY_ID_PRODUCTION:'production-r2-access',R2_SECRET_ACCESS_KEY_PRODUCTION:'production-r2-secret',
    R2_BUCKET_PRODUCTION:'garyhome-r2-production',R2_PUBLIC_ORIGIN_PRODUCTION:'https://media.example.invalid'};
  const live=await (await runtime('node',productionR2).config.GET()).json();
  assert.deepEqual(live.listingPhotoStorage,{provider:'r2',configured:true,bucket:'garyhome-r2-production',publicOrigin:'https://media.example.invalid'});
  assert.ok(!JSON.stringify(live).includes(productionR2.R2_SECRET_ACCESS_KEY_PRODUCTION));
  assert.deepEqual((await (await runtime('node',{...productionR2,BRANCH:'',CONTEXT:''}).config.GET()).json()).listingPhotoStorage,live.listingPhotoStorage);
  const blankStaging=Object.fromEntries(Object.keys(values).filter(key=>key.endsWith('_R2MIGRATION')).map(key=>[key,'']));
  const merged=runtime('node',{...productionR2,...blankStaging,BRANCH:'',CONTEXT:''});
  assert.deepEqual(await (await merged.config.GET()).json(),live,'empty staging placeholders must not disable production');
  assert.equal(merged.server.staffAdminClient().key,production.SUPABASE_SECRET_KEY);
  const builtProduction=runtime('node',{...values,...productionR2,BRANCH:'',CONTEXT:'',GARY_HOME_DEPLOYMENT:'production'});
  assert.deepEqual(await (await builtProduction.config.GET()).json(),live,'compiled production selection must ignore staging variables');
  const builtStaging=runtime('node',{...values,...productionR2,BRANCH:'',CONTEXT:'',GARY_HOME_DEPLOYMENT:'staging'});
  assert.equal((await (await builtStaging.config.GET()).json()).url,values.SUPABASE_URL_R2MIGRATION);
  assert.equal((await (await builtStaging.config.GET()).json()).listingPhotoStorage.bucket,values.R2_BUCKET_R2MIGRATION);
  const brokenStage=runtime('node',{...productionR2,...blankStaging,BRANCH:'',CONTEXT:'',GARY_HOME_DEPLOYMENT:'staging'});
  assert.equal((await (await brokenStage.config.GET()).json()).configured,false);
  assert.equal(brokenStage.server.staffAdminClient(),null);
  const missingStageKeys=runtime('node',{...productionR2,...blankStaging,BRANCH:'',CONTEXT:'',R2_BUCKET_R2MIGRATION:'garyhome-r2-staging'});
  assert.equal((await (await missingStageKeys.config.GET()).json()).configured,false);
  assert.equal(missingStageKeys.server.staffAdminClient(),null);
  assert.deepEqual((await (await runtime('node',{...productionR2,R2_BUCKET_PRODUCTION:'garyhome-r2-staging'}).config.GET()).json()).listingPhotoStorage,{provider:'r2',configured:false});
});


test('anonymous production data is cached by backend and scope while failures can recover', async () => {
  const h = runtime('node', {NODE_ENV:'production', SUPABASE_URL:'https://project.example.invalid'});
  let reads = 0;
  const read = async () => ++reads;
  assert.equal(await h.server.cachedPublicRead(['content','/homes'], read), 1);
  assert.equal(await h.server.cachedPublicRead(['content','/homes'], read), 1);
  assert.equal(await h.server.cachedPublicRead(['content','/activities'], read), 2);
  assert.equal(h.cacheOptions[0].options.revalidate, 60);
  assert.equal(h.cacheOptions[0].key.join('/'), 'gary-home-public-v1/https://project.example.invalid/content//homes');
  await assert.rejects(h.server.cachedPublicRead(['feedback-ratings'], async () => { throw new Error('offline'); }), /offline/);
  assert.equal(await h.server.cachedPublicRead(['feedback-ratings'], read), 3);
  const preview = runtime('node', {NODE_ENV:'development'});
  assert.equal(await preview.server.cachedPublicRead(['content','/homes'], read), 4);
  assert.equal(await preview.server.cachedPublicRead(['content','/homes'], read), 5);
  assert.equal(preview.cacheOptions.length, 0);
});
