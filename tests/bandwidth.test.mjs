import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,readdir,writeFile} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {assetSrcSet,assetUrl,listingMediaUrl,readAssetOrigin} from '../lib/asset-origin.ts';
import {BLOCKED_CRAWLER_PATTERN,isBlockedCrawler} from '../lib/crawlers.ts';
import {PUBLISHED_FEEDBACK_TAG,publicPageCache,reviewPageTags} from '../lib/page-cache.ts';
import {checkAssets,siteAssets,uploadAssets} from '../scripts/upload-site-assets.mjs';

const base='https://media.example.com';

test('only site photos move to the image domain, and r2.dev is refused',()=>{
 assert.equal(assetUrl('/images/a.jpg'),'/images/a.jpg','off by default');
 assert.equal(assetUrl('/images/a.jpg',base),base+'/images/a.jpg');
 assert.equal(assetUrl('/vinhomes_affiliation/b/c.webp',base),base+'/vinhomes_affiliation/b/c.webp');
 assert.equal(assetUrl('/images/seasonal/fern-frost-960.webp',base),base+'/images/seasonal/fern-frost-960.webp');
 for(const path of ['/images/seasonal/merry-xmas-lettering.webp','/svg/Zalo.svg','/shared/gary-apps/v1/a.js','/favicon.png','https://x.supabase.co/images/a.jpg','data:image/png;base64,AA'])assert.equal(assetUrl(path,base),path);
 assert.equal(assetSrcSet('/images/a.webp 480w, /images/b.webp 960w',base),`${base}/images/a.webp 480w, ${base}/images/b.webp 960w`);
 assert.equal(readAssetOrigin(base+'/'),base);assert.equal(readAssetOrigin(''),'');
 for(const value of ['https://pub-1.r2.dev','http://media.example.com',base+'/photos'])assert.throws(()=>readAssetOrigin(value));
});

test('listing media keeps its saved address and is shown from the custom domain',()=>{
 const saved='https://pub-75f16771a5604719bf1a6dc8a07d1f01.r2.dev/properties/listings/a/b/room.jpg';
 assert.equal(listingMediaUrl(saved),saved,'off by default');
 assert.equal(listingMediaUrl(saved,base),base+'/properties/listings/a/b/room.jpg');
 for(const other of ['/images/a.jpg','https://pub-other.r2.dev/a.jpg','https://x.supabase.co/a.jpg','https://pub-75f16771a5604719bf1a6dc8a07d1f01.r2.dev.example.com/a.jpg'])assert.equal(listingMediaUrl(other,base),other);
});

test('older photos in Supabase are shown from the copying Worker only once its address is set',()=>{
 const stored='https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/property-media/',photo='properties/listings/a-1/b-2/living-room-02.webp';
 assert.equal(listingMediaUrl(stored+photo),stored+photo,'off by default');assert.equal(listingMediaUrl(stored+photo,base),stored+photo,'the newer photos have their own setting');
 assert.equal(listingMediaUrl(stored+photo,'',base),base+'/'+photo);
 const newer='https://pub-75f16771a5604719bf1a6dc8a07d1f01.r2.dev/properties/listings/a/b/room.jpg';assert.equal(listingMediaUrl(newer,'',base),newer);
 for(const other of ['/images/a.jpg',stored+'properties/a.svg',stored+'properties/a.jpg?download=1',stored+'avatars/a.jpg',stored.replace('property-media','listing-videos')+'properties/a.jpg',stored.replace('duyiihsmaqfgwezmsnjs','other')+photo,'https://example.com/?'+stored+photo])assert.equal(listingMediaUrl(other,'',base),other);
});

test('bandwidth crawlers are blocked while search, previews and browsers are not',()=>{
 for(const agent of ['Mozilla/5.0 (compatible; Amazonbot/0.1)','Bytespider','meta-externalagent/1.1','Mozilla/5.0 (Windows NT 10.0) Chrome/159.0.0.0 Safari/537.36 (compatible; meta-webindexer/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler))','python-requests/2.32','Python-urllib/3.12']){assert.equal(isBlockedCrawler(agent),true,agent);assert.match(agent,new RegExp('^'+BLOCKED_CRAWLER_PATTERN+'$'),'its 403 is never cached');}
 for(const agent of ['Mozilla/5.0 (compatible; Googlebot/2.1)','bingbot/2.0','facebookexternalhit/1.1','Mozilla/5.0 (iPhone) Safari/604.1','curl/8',null])assert.equal(isBlockedCrawler(agent),false,String(agent));
});

test('only localized public pages on the public host are shared, per currency and search',()=>{
 assert.deepEqual(publicPageCache.map(rule=>rule.source),['/:locale(en|vi)','/:locale(en|vi)/:path*']);
 for(const rule of publicPageCache){
  assert.equal(rule.missing[0].value,BLOCKED_CRAWLER_PATTERN);
  assert.deepEqual(rule.has,[{type:'host',value:'www.garyhome.vn'}]);
  assert.equal(rule.headers.find(item=>item.key==='Netlify-Vary').value,'query,cookie=gary-currency');
 }
});

test('every page that shows reviews can be cleared as soon as one is published',async()=>{
 const app=new URL('../app/',import.meta.url),pages=[];
 for(const file of (await readdir(app,{recursive:true})).filter(name=>name.endsWith('page.tsx')))if((await readFile(new URL(file,app),'utf8')).includes('loadPublicFeedback'))pages.push(('/'+file).replace(/\/page\.tsx$/,''));
 assert.deepEqual(reviewPageTags.map(rule=>rule.source.replace('/:locale(en|vi)','')).sort(),pages.sort());
 for(const rule of reviewPageTags)assert.deepEqual([rule.has,rule.headers],[[{type:'host',value:'www.garyhome.vn'}],[{key:'Netlify-Cache-Tag',value:PUBLISHED_FEEDBACK_TAG}]]);
 assert.match(await readFile(new URL('../next.config.ts',import.meta.url),'utf8'),/return \[\.\.\.publicPageCache, \.\.\.reviewPageTags,/);
});

test('the uploader verifies each file, skips matches and never deletes',async()=>{
 const root=await mkdtemp(path.join(os.tmpdir(),'gary-assets-')),{createHash}=await import('node:crypto');
 await mkdir(path.join(root,'images/optimized'),{recursive:true});await mkdir(path.join(root,'vinhomes_affiliation'));
 await writeFile(path.join(root,'images/optimized/a b.webp'),'one');await writeFile(path.join(root,'vinhomes_affiliation/c.jpg'),'two');await writeFile(path.join(root,'images/.DS_Store'),'x');
 const assets=await siteAssets(root),store=new Map(),methods=[];let corrupt=false;
 assert.deepEqual(assets.map(item=>item.key),['images/optimized/a b.webp','vinhomes_affiliation/c.jpg']);
 const send=async(url,{method,body,headers})=>{
  methods.push(method);
  if(method==='PUT'){store.set(url,{body:corrupt?Buffer.from('bad'):Buffer.from(body),headers});return new Response(null);}
  const item=store.get(url);if(!item)return new Response(null,{status:404});
  return new Response(null,{headers:{etag:`"${createHash('md5').update(item.body).digest('hex')}"`,...item.headers}});
 };
 const target={endpoint:'https://r2.test/bucket',send};
 corrupt=true;await assert.rejects(uploadAssets(assets.slice(0,1),target),/Could not verify/);corrupt=false;store.clear();
 assert.deepEqual(await uploadAssets(assets,target),{sent:2,same:0});
 assert.deepEqual(await uploadAssets(assets,target),{sent:0,same:2});
 assert.ok(store.has('https://r2.test/bucket/images/optimized/a%20b.webp'));assert.ok(!methods.includes('DELETE'));
 const get=async url=>{const item=store.get(url.replace(base,'https://r2.test/bucket'));return item?new Response(item.body):new Response(null,{status:404});};
 assert.deepEqual(await checkAssets(assets,base,get),[]);
 store.delete('https://r2.test/bucket/vinhomes_affiliation/c.jpg');assert.deepEqual(await checkAssets(assets,base,get),['vinhomes_affiliation/c.jpg']);
});
