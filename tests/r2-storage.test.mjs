import assert from 'node:assert/strict';
import {createHash, createHmac} from 'node:crypto';
import test from 'node:test';
import {AwsClient} from 'aws4fetch';
import {createClient} from '@supabase/supabase-js';
import {createStorage, createSupabaseAdapter, legacySupabaseRef, storageRef, StorageOperationError} from '../supabase/functions/_shared/storage/index.mjs';
import {createR2Adapter} from '../supabase/functions/_shared/storage/r2.mjs';

const accountId = '0123456789abcdef0123456789abcdef';
const apiOrigin = `https://${accountId}.r2.cloudflarestorage.com`;
const privateBucket = 'jobs-vacancy-images';
const publicBucket = 'property-media';
const fixtureAccess = 'fixture-access';
const fixtureSecret = 'fixture-secret';
const options = {contentType: 'image/webp', cacheSeconds: 0};
const bytes = new Uint8Array([1, 2, 3]);
const photo = storageRef('r2', privateBucket, "gallery/Ảnh nhà + (1).webp");
const failsWith = code => error => error instanceof StorageOperationError && error.code === code;

const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const sha = value => createHash('sha256').update(value).digest('hex');
const hmac = (key, value) => createHmac('sha256', key).update(value).digest();

// Independent SigV4 check for the synthetic endpoint. It verifies the actual
// requests produced by aws4fetch, including binding of conditional PUT headers.
function signatureValid(request) {
  const url = new URL(request.url);
  const query = url.searchParams;
  const presigned = query.has('X-Amz-Signature');
  const authorization = /^AWS4-HMAC-SHA256 Credential=([^,]+), SignedHeaders=([^,]+), Signature=([a-f0-9]+)$/.exec(request.headers.get('authorization') ?? '');
  const credential = presigned ? query.get('X-Amz-Credential') : authorization?.[1];
  const date = presigned ? query.get('X-Amz-Date') : request.headers.get('x-amz-date');
  const headerList = presigned ? query.get('X-Amz-SignedHeaders') : authorization?.[2];
  const signature = presigned ? query.get('X-Amz-Signature') : authorization?.[3];
  if (!date || !headerList || credential !== `${fixtureAccess}/${date.slice(0, 8)}/auto/s3/aws4_request`) return false;
  const fields = headerList.split(';');
  if (fields.some(name => name !== 'host' && !request.headers.has(name))) return false;
  const canonicalHeaders = fields.map(name => `${name}:${name === 'host' ? url.host : request.headers.get(name).trim().replace(/\s+/g, ' ')}\n`).join('');
  const canonicalPath = url.pathname.split('/').map(segment => encode(decodeURIComponent(segment))).join('/');
  const canonicalQuery = [...query].filter(([key]) => key !== 'X-Amz-Signature')
    .map(([key, value]) => [encode(key), encode(value)])
    .sort(([a, x], [b, y]) => a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0)
    .map(pair => pair.join('=')).join('&');
  const payloadHash = presigned ? 'UNSIGNED-PAYLOAD' : request.headers.get('x-amz-content-sha256');
  const canonical = [request.method, canonicalPath, canonicalQuery, canonicalHeaders, headerList, payloadHash].join('\n');
  const scope = `${date.slice(0, 8)}/auto/s3/aws4_request`;
  const keyDate = hmac(`AWS4${fixtureSecret}`, date.slice(0, 8));
  const signingKey = hmac(hmac(hmac(keyDate, 'auto'), 's3'), 'aws4_request');
  return hmac(signingKey, ['AWS4-HMAC-SHA256', date, scope, sha(canonical)].join('\n')).toString('hex') === signature;
}

const s3Error = (code, status) => new Response(`<Error><Code>${code}</Code><Message>private fixture details</Message></Error>`, {status});

function fixture() {
  const items = new Map();
  const requests = [];
  const availableBuckets = new Set([privateBucket, publicBucket]);

  async function fetcher(request) {
    const url = new URL(request.url);
    assert.equal(url.origin, apiOrigin, 'fixture intercepts every request at the expected synthetic account');
    requests.push({method: request.method, path: url.pathname, headers: request.headers, query: url.searchParams});
    if (!signatureValid(request)) return s3Error('SignatureDoesNotMatch', 403);
    const [bucket, ...segments] = url.pathname.slice(1).split('/').map(decodeURIComponent);
    const path = `${bucket}/${segments.join('/')}`;
    if (!availableBuckets.has(bucket)) return request.method === 'HEAD' ? new Response(null, {status:404}) : s3Error('NoSuchBucket', 404);
    if (request.method === 'HEAD' && !segments.length) return new Response(null, {status: 200});
    const current = items.get(path);
    if (request.method === 'PUT') {
      const source = request.headers.get('x-amz-copy-source');
      const condition = request.headers.get(source ? 'cf-copy-destination-if-none-match' : 'if-none-match');
      if (condition !== '*') return s3Error('AccessDenied', 403);
      if (current) return s3Error('PreconditionFailed', 412);
      if (source) {
        const copied = items.get(source.slice(1).split('/').map(decodeURIComponent).join('/'));
        if (!copied) return s3Error('NoSuchKey', 404);
        items.set(path, copied);
        return new Response(`<CopyObjectResult><ETag>${copied.etag}</ETag></CopyObjectResult>`);
      }
      const body = new Uint8Array(await request.arrayBuffer());
      const etag = `"${createHash('md5').update(body).digest('hex')}"`;
      items.set(path, {body, etag, contentType: request.headers.get('content-type')});
      return new Response(null, {headers: {etag}});
    }
    if (request.method === 'DELETE') {
      items.delete(path);
      return new Response(null, {status: 204});
    }
    if (!current) return request.method === 'HEAD' ? new Response(null, {status: 404}) : s3Error('NoSuchKey', 404);
    const headers = {'content-length': String(current.body.length), 'content-type': current.contentType, etag: current.etag};
    if (queryDownloadName(url)) headers['content-disposition'] = queryDownloadName(url);
    if (request.method === 'HEAD') return new Response(null, {headers});
    if (request.method === 'GET') return new Response(current.body, {headers});
    return s3Error('MethodNotAllowed', 405);
  }

  const signer = new AwsClient({accessKeyId: fixtureAccess, secretAccessKey: fixtureSecret, service: 's3', region: 'auto', retries: 0});
  const adapter = createR2Adapter({accountId, signer, fetcher, publicOrigins: {[publicBucket]: 'https://media.example.test'}});
  const buckets = [
    {provider: 'r2', bucket: privateBucket, publicRead: false},
    {provider: 'r2', bucket: publicBucket, publicRead: true},
  ];
  const storage = createStorage({adapters: {r2: adapter}, buckets});
  return {storage, adapter, fetcher, requests, items, buckets, signer};
}

function queryDownloadName(url) {
  return url.searchParams.get('response-content-disposition');
}

test('R2 direct operations sign real S3 requests, preserve keys, and protect existing objects', async () => {
  const {storage, requests, items} = fixture();
  const originalFilename = ` ${'Ảnh nhà '.repeat(12)}.webp`;
  const uploaded = await storage.upload(photo, bytes, {...options, metadata: {source: 'fixture', original_filename: originalFilename}});
  assert.equal(uploaded.ref.key, photo.key);
  assert.match(uploaded.etag, /^"[a-f0-9]{32}"$/);
  assert.equal(requests[0].headers.get('x-amz-meta-source'), 'fixture');
  assert.equal(requests[0].headers.get('content-length'),String(bytes.length));
  const encodedWords = requests[0].headers.get('x-amz-meta-original_filename').split(' ');
  assert(encodedWords.every(word => word.length <= 75 && /^=\?UTF-8\?B\?.+\?=$/.test(word)));
  assert.equal(encodedWords.map(word => Buffer.from(word.slice(10, -2), 'base64').toString('utf8')).join(''), originalFilename);
  assert.equal(requests[0].path, `/${privateBucket}/${photo.key.split('/').map(encode).join('/')}`);
  await assert.rejects(() => storage.upload(photo, new Uint8Array([4]), options), failsWith('conflict'));
  assert.deepEqual(await storage.stat(photo), {ref: photo, sizeBytes: 3, contentType: 'image/webp', id: null, version: null, etag: uploaded.etag});
  assert.deepEqual(new Uint8Array(await new Response(await storage.download(photo)).arrayBuffer()), bytes);

  const destination = storageRef('r2', privateBucket, 'gallery/copied.webp');
  assert.deepEqual(await storage.copy(photo, destination), {ref: destination});
  assert.equal((await storage.stat(destination)).etag, uploaded.etag);
  await assert.rejects(() => storage.copy(photo, destination), failsWith('conflict'));
  assert.equal(items.size, 2);
  assert.deepEqual(await storage.remove(destination), {ref: destination, acknowledged: true});
  await assert.rejects(() => storage.stat(destination), failsWith('not_found'));
  assert.equal(items.size, 1);
  assert.equal(requests.at(-1).path, `/${privateBucket}`);
  assert.equal((await storage.stat(photo)).etag, uploaded.etag);
});

test('R2 signed PUTs bind MIME, cache and create-only condition, and signed GETs bind the download name', async () => {
  const {storage, fetcher, requests} = fixture();
  const grant = await storage.signUpload(photo, options);
  assert.equal(requests.length, 0, 'presigning is local');
  const url = new URL(grant.url);
  assert.equal(url.origin, apiOrigin);
  assert.equal(url.searchParams.get('X-Amz-Expires'), '300');
  assert.equal(grant.expiresInSeconds, 300);
  assert.deepEqual(url.searchParams.get('X-Amz-SignedHeaders').split(';'), ['cache-control', 'content-type', 'host', 'if-none-match']);
  const useGrant = headers => fetcher(new Request(grant.url, {method: grant.method, headers, body: bytes}));
  const tampered = {...grant.headers};
  delete tampered['if-none-match'];
  assert.equal((await useGrant(tampered)).status, 403);
  assert.equal((await useGrant({...grant.headers, 'content-type': 'text/plain'})).status, 403);
  assert.equal((await useGrant(grant.headers)).status, 200);
  assert.equal((await useGrant(grant.headers)).status, 412);

  const downloadName = 'Ảnh nhà.webp';
  const download = new URL(await storage.signDownload(photo, {expiresInSeconds: 120, downloadName}));
  assert.equal(download.searchParams.get('X-Amz-Expires'), '120');
  assert.equal(queryDownloadName(download), `attachment; filename*=UTF-8''${encode(downloadName)}`);
  const delivered = await fetcher(new Request(download));
  assert.equal(delivered.status, 200);
  assert.equal(delivered.headers.get('content-disposition'), queryDownloadName(download));
  assert.deepEqual(new Uint8Array(await delivered.arrayBuffer()), bytes);
  download.searchParams.set('response-content-disposition', 'attachment; filename=changed.webp');
  assert.equal((await fetcher(new Request(download))).status, 403);
});

test('R2 bucket visibility, public custom domain, invalid inputs and missing provider buckets fail safely', async () => {
  const {storage, adapter, requests, signer} = fixture();
  assert.throws(() => storage.publicUrl(photo), failsWith('forbidden'));
  assert.equal(storage.publicUrl(storageRef('r2', publicBucket, photo.key)), `https://media.example.test/${photo.key.split('/').map(encode).join('/')}`);
  assert.throws(() => adapter.publicUrl(photo), failsWith('forbidden'));
  assert.throws(() => createR2Adapter({accountId: 'incorrect', signer}), failsWith('invalid_configuration'));
  assert.throws(() => createR2Adapter({accountId, signer, publicOrigins: {[publicBucket]: apiOrigin}}), failsWith('invalid_configuration'));
  assert.throws(() => storage.stat(storageRef('r2', 'other-bucket', photo.key)), failsWith('forbidden'));
  await assert.rejects(() => storage.upload(photo, bytes, {...options, metadata: {source: 'bad\nvalue'}}), failsWith('invalid_request'));
  await assert.rejects(() => storage.upload(photo, new ReadableStream(), options), failsWith('unsupported_operation'));
  assert.equal(requests.length, 0);
  await assert.rejects(() => adapter.stat(storageRef('r2', 'missing-bucket', photo.key)), failsWith('provider_error'));
  assert.deepEqual(requests.map(request => request.method), ['HEAD', 'HEAD']);
});

test('R2 errors, embedded copy failures and uncertain network results do not acknowledge success', async () => {
  const {signer} = fixture();
  const destination = storageRef('r2', privateBucket, 'gallery/copy.webp');
  let calls = 0;
  let respond = () => s3Error('AccessDenied', 403);
  const storage = createStorage({
    buckets: [{provider: 'r2', bucket: privateBucket, publicRead: false}],
    adapters: {r2: createR2Adapter({accountId, signer, fetcher: async request => {
      calls++;
      return respond(request);
    }})},
  });
  await assert.rejects(() => storage.stat(photo), error => failsWith('forbidden')(error) && !error.message.includes('private fixture'));
  respond = () => new Response('<Error><Code>PreconditionFailed</Code></Error>');
  await assert.rejects(() => storage.copy(photo, destination), failsWith('conflict'));
  respond = () => new Response('<unexpected/>');
  await assert.rejects(() => storage.copy(photo, destination), failsWith('invalid_response'));
  respond = () => new Response(null, {headers: {'content-type': 'image/webp', etag: 'opaque'}});
  await assert.rejects(() => storage.stat(photo), failsWith('invalid_response'));
  respond = () => { throw new Error('private fixture network failure'); };
  const before = calls;
  await assert.rejects(() => storage.upload(photo, bytes, options), error => failsWith('provider_error')(error) && !error.message.includes('private fixture'));
  assert.equal(calls, before + 1, 'an uncertain PUT is never retried by the transport');
  const abort = new AbortController();
  abort.abort();
  respond = request => { assert(request.signal.aborted); throw new DOMException('cancelled', 'AbortError'); };
  await assert.rejects(() => storage.download(photo, {signal: abort.signal}), failsWith('cancelled'));
});

test('real Supabase SDK and R2 signer concurrently resolve the same bucket and key to different objects', async () => {
  const r2 = fixture();
  const old = legacySupabaseRef(privateBucket, photo.key);
  const legacyBytes = new Uint8Array([7, 8]);
  let legacyReads = 0;
  const client = createClient('https://supabase-fixture.invalid', 'fixture-key', {
    auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false},
    global: {fetch: async (input, init) => {
      const request = new Request(input, init);
      assert.equal(new URL(request.url).origin, 'https://supabase-fixture.invalid');
      assert.equal(request.method, 'GET');
      legacyReads++;
      return new Response(legacyBytes);
    }},
  });
  const storage = createStorage({
    adapters: {supabase: createSupabaseAdapter(client), r2: r2.adapter},
    buckets: [...r2.buckets, {provider: 'supabase', bucket: privateBucket, publicRead: false}],
  });
  await storage.upload(photo, bytes, options);
  assert.deepEqual(new Uint8Array(await new Response(await storage.download(old)).arrayBuffer()), legacyBytes);
  assert.deepEqual(new Uint8Array(await new Response(await storage.download(photo)).arrayBuffer()), bytes);
  await storage.remove(photo);
  await assert.rejects(() => storage.stat(photo), failsWith('not_found'));
  assert.deepEqual(new Uint8Array(await new Response(await storage.download(old)).arrayBuffer()), legacyBytes);
  assert.equal(legacyReads, 2);
});
