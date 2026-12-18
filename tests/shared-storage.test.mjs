import assert from 'node:assert/strict';
import test from 'node:test';
import {createClient} from '@supabase/supabase-js';
import {
  createStorage, createSupabaseAdapter, legacySupabaseRef, storageRef, StorageOperationError,
} from '../supabase/functions/_shared/storage/index.mjs';

const publicBucket = 'property-media';
const privateBucket = 'jobs-vacancy-images';
const key = 'folder/example.webp';
const legacy = legacySupabaseRef(publicBucket, key);
const future = storageRef('r2', publicBucket, key);

const failsWith = code => error => error instanceof StorageOperationError && error.code === code;

test('references retain exact provider, bucket and raw key and reject ambiguous paths', () => {
  const existing = legacySupabaseRef(publicBucket, 'gallery/Ảnh nhà.webp');
  assert.deepEqual(existing, {provider: 'supabase', bucket: publicBucket, key: 'gallery/Ảnh nhà.webp'});
  assert(Object.isFrozen(existing));
  for (const invalid of ['', '/file', 'folder//file', 'folder/../file', 'folder/./file', 'file/', ' file',
    'folder\\file', 'file%2Fhidden', 'file#fragment', 'file?query', 'file\n', 'bad\ud800', 'x'.repeat(1025)]) {
    assert.throws(() => legacySupabaseRef(publicBucket, invalid), failsWith('invalid_reference'));
  }
  assert.throws(() => storageRef('unknown', publicBucket, key), failsWith('invalid_reference'));
  assert.throws(() => storageRef('supabase', '../other', key), failsWith('invalid_reference'));
});

test('mixed-provider routing uses exactly the recorded locator and never falls back', async () => {
  const calls = [];
  const adapter = provider => ({
    async upload(ref, body, options) { calls.push([provider, 'upload', ref, body, options]); return {ref}; },
    async stat(ref) { calls.push([provider, 'stat', ref]); return {ref, sizeBytes: 12}; },
    publicUrl(ref) { calls.push([provider, 'publicUrl', ref]); return `https://${provider}.example/${ref.key}`; },
    async remove(ref) { calls.push([provider, 'remove', ref]); throw new StorageOperationError('provider_error'); },
  });
  const storage = createStorage({
    adapters: {supabase: adapter('supabase'), r2: adapter('r2')},
    buckets: [legacy, future].map(({provider, bucket}) => ({provider, bucket, publicRead: true})),
  });
  assert.equal((await storage.stat(legacy)).ref.provider, 'supabase');
  assert.equal((await storage.stat(future)).ref.provider, 'r2');
  const body = new Uint8Array([1]);
  const options = {contentType: 'image/webp'};
  assert.deepEqual(await storage.upload(future, body, options), {ref: future});
  assert.equal(storage.publicUrl(future), 'https://r2.example/folder/example.webp');
  await assert.rejects(() => storage.remove(future), failsWith('provider_error'));
  assert.deepEqual(calls, [
    ['supabase', 'stat', legacy], ['r2', 'stat', future], ['r2', 'upload', future, body, options],
    ['r2', 'publicUrl', future], ['r2', 'remove', future],
  ]);
});

test('application bucket scope and private visibility are checked before dispatch', () => {
  const ref = legacySupabaseRef(privateBucket, key);
  let calls = 0;
  const storage = createStorage({
    adapters: {supabase: {publicUrl() { calls++; }}},
    buckets: [
      {provider: 'supabase', bucket: privateBucket, publicRead: false},
      {provider: 'r2', bucket: publicBucket, publicRead: true},
    ],
  });
  assert.throws(() => storage.publicUrl(ref), failsWith('forbidden'));
  assert.throws(() => storage.publicUrl(legacy), failsWith('forbidden'));
  assert.throws(() => storage.stat(future), failsWith('provider_unavailable'));
  assert.throws(() => storage.stat(ref), failsWith('unsupported_operation'));
  assert.throws(() => storage.stat({bucket: privateBucket, key}), failsWith('invalid_reference'));
  assert.throws(() => storage.copy(ref, future), failsWith('invalid_request'));
  assert.throws(() => storage.copy(ref, ref), failsWith('invalid_request'));
  assert.throws(() => storage.signDownload(ref, {expiresInSeconds: 0}), failsWith('invalid_request'));
  assert.throws(() => storage.signDownload(ref, {expiresInSeconds: 60, downloadName: '../file'}), failsWith('invalid_request'));
  assert.throws(() => storage.signUpload(ref, {contentType: 'image/webp\nother'}), failsWith('invalid_request'));
  assert.throws(() => storage.upload(ref, new Blob(['test'], {type: 'text/plain'}), {contentType: 'image/webp'}), failsWith('invalid_request'));
  assert.equal(calls, 0);
  const policy = {provider: 'supabase', bucket: privateBucket, publicRead: true};
  assert.throws(() => createStorage({adapters: {}, buckets: [policy, policy]}), failsWith('invalid_configuration'));
});

const fixtureOrigin = 'https://storage-fixture.invalid';
const prefix = '/storage/v1/object';
const ref = legacySupabaseRef(privateBucket, key);
const objectPath = `${privateBucket}/${key}`;

// Exercise the installed Supabase SDK with an injected, entirely local fetch.
// No network requests, account credentials or live objects are involved.
function sdkFixture(respond) {
  const requests = [];
  const client = createClient(fixtureOrigin, 'fixture-key', {
    auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
    global: {fetch: async (input, init) => {
      const request = new Request(input, init);
      const entry = {method: request.method, url: new URL(request.url), headers: request.headers,
        body: request.body ? await request.text() : null};
      requests.push(entry);
      return respond(entry);
    }},
  });
  const storage = createStorage({
    adapters: {supabase: createSupabaseAdapter(client)},
    buckets: [
      {provider: 'supabase', bucket: privateBucket, publicRead: false},
      {provider: 'supabase', bucket: publicBucket, publicRead: true},
    ],
  });
  return {storage, requests};
}

test('Supabase adapter implements create-only upload, streaming, stat, signed URLs, copy and removal receipts', async () => {
  const destination = legacySupabaseRef(privateBucket, 'folder/copy.webp');
  const {storage, requests} = sdkFixture(({method, url}) => {
    const path = url.pathname;
    if (method === 'POST' && path === `${prefix}/${objectPath}`) return Response.json({Id: 'object-1', Key: objectPath});
    if (path === `${prefix}/info/${objectPath}`) return Response.json({id: 'object-1', size: 3, content_type: 'image/webp', version: 'version-1', etag: 'opaque-etag'});
    if (method === 'GET' && path === `${prefix}/${objectPath}`) return new Response('abc');
    if (path === `${prefix}/upload/sign/${objectPath}`) return Response.json({url: `/object/upload/sign/${objectPath}?token=fixture`});
    if (path === `${prefix}/sign/${objectPath}`) return Response.json({signedURL: `/object/sign/${objectPath}?token=fixture`});
    if (path === `${prefix}/copy`) return Response.json({Key: `${privateBucket}/${destination.key}`});
    if (method === 'DELETE' && path === `${prefix}/${privateBucket}`) return Response.json([{name: key}]);
    throw new Error(`Unexpected mock request: ${method} ${path}`);
  });

  assert.deepEqual(await storage.upload(ref, new Uint8Array([97, 98, 99]), {contentType: 'image/webp', cacheSeconds: 300, metadata: {source: 'fixture'}}), {ref, id: 'object-1'});
  assert.deepEqual(await storage.stat(ref), {ref, id: 'object-1', sizeBytes: 3, contentType: 'image/webp', version: 'version-1', etag: 'opaque-etag'});
  const stream = await storage.download(ref);
  assert.equal(await new Response(stream).text(), 'abc');
  assert.equal(storage.publicUrl(legacySupabaseRef(publicBucket, 'Ảnh nhà.webp')), `${fixtureOrigin}${prefix}/public/${publicBucket}/${encodeURIComponent('Ảnh nhà.webp')}`);
  const grant = await storage.signUpload(ref, {contentType: 'image/webp', cacheSeconds: 300});
  assert.deepEqual(grant, {url: `${fixtureOrigin}${prefix}/upload/sign/${objectPath}?token=fixture`, method: 'PUT', expiresInSeconds: 7200,
    headers: {'content-type': 'image/webp', 'cache-control': 'max-age=300', 'x-upsert': 'false'}});
  const download = new URL(await storage.signDownload(ref, {expiresInSeconds: 120, downloadName: 'example.webp'}));
  assert.equal(download.searchParams.get('download'), 'example.webp');
  assert.deepEqual(await storage.copy(ref, destination), {ref: destination});
  assert.deepEqual(await storage.remove(ref), {ref, acknowledged: true});

  assert.equal(requests.length, 7);
  assert.equal(requests[0].headers.get('x-upsert'), 'false');
  assert.equal(requests[0].headers.get('content-type'), 'image/webp');
  assert.equal(requests[0].headers.get('cache-control'), 'max-age=300');
  assert.equal(requests[0].body, 'abc');
  assert.notEqual(requests[3].headers.get('x-upsert'), 'true');
  assert.equal(JSON.parse(requests[4].body).expiresIn, 120);
  assert.deepEqual(JSON.parse(requests[5].body), {bucketId: privateBucket, sourceKey: key, destinationKey: destination.key});
  assert.deepEqual(JSON.parse(requests[6].body), {prefixes: [key]});
});

test('Supabase adapter maps errors without leaking provider messages and requires exact removal acknowledgement', async () => {
  let response = () => Response.json({statusCode: '404', error: 'not_found', message: 'sensitive fixture'}, {status: 400});
  const {storage} = sdkFixture(() => response());
  await assert.rejects(() => storage.stat(ref), error => failsWith('not_found')(error) && !error.message.includes('sensitive fixture'));
  response = () => Response.json({code: 'AccessDenied', message: 'sensitive fixture'}, {status: 403});
  await assert.rejects(() => storage.stat(ref), failsWith('forbidden'));
  response = () => Response.json({message: 'sensitive fixture'}, {status: 500});
  await assert.rejects(() => storage.stat(ref), failsWith('provider_error'));
  response = () => Response.json({id: 'object-1', content_type: 'image/webp'});
  await assert.rejects(() => storage.stat(ref), failsWith('invalid_response'));
  response = () => Response.json([{name: 'another-file.webp'}]);
  assert.deepEqual(await storage.remove(ref), {ref, acknowledged: false});
  response = () => Response.json({code: 'ResourceAlreadyExists'}, {status: 409});
  await assert.rejects(() => storage.upload(ref, new Uint8Array([1]), {contentType: 'image/webp'}), failsWith('conflict'));
});
