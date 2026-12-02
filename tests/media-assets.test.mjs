import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {assetPath,contentAssets} from '../lib/content-assets.ts';
import sharp from 'sharp';
import nextImage from 'next/image.js';
import {activityPhoto} from '../lib/activity-photos.ts';
import {channelUrl} from '../lib/rentals.ts';
const root=path.resolve(import.meta.dirname,'..');
const read=name=>JSON.parse(fs.readFileSync(path.join(root,'data',name+'.json'),'utf8'));
test('every referenced local media asset and moved destination exists',()=>{
 const files=new Set();function collect(value){if(typeof value==='string'&&/^\/(images|svg)\//.test(value))files.add(value);else if(Array.isArray(value))value.forEach(collect);else if(value&&typeof value==='object')Object.values(value).forEach(collect);}
 for(const name of ['properties','site-content','activities','authors','neighbourhood-photos'])collect(read(name));Object.values(read('asset-paths')).forEach(collect);
 for(const file of ['/svg/WhatsApp.svg','/svg/Zalo.svg','/svg/contact-widget-03-compact.svg','/svg/contact-widget-03-transparent.svg','/svg/contact-widget-04-chat-with-us.svg','/svg/contact-widget-04-chat-with-us-vi.svg'])files.add(file);assert.ok(files.size>65);
 for(const file of files)assert.ok(fs.existsSync(path.join(root,'public',file)),file);
 assert.equal(assetPath('/images/hero.jpg'),'/images/apartments/hero.jpg');assert.equal(assetPath('/images/activities/feedback-1.jpg'),'/images/activities/activity-1.jpg');
 assert.equal(assetPath('https://media.example/photo.jpg'),'https://media.example/photo.jpg');
});
test('legacy CMS paths normalize without changing content identity or external uploads',()=>{
 const content={properties:[{id:'unchanged',images:['/images/hero.jpg','https://media.example/p.jpg']}],neighbourhoods:[{slug:'tay-ho',image:'/images/area-tay-ho.jpg'}],settings:{hero_image:'/images/hero.jpg'},activities:[{id:'photo',image_url:'/images/activities/feedback-2.jpg'}]};
 const next=contentAssets(content);assert.equal(next.properties[0].id,'unchanged');assert.deepEqual(next.properties[0].images,['/images/apartments/hero.jpg','https://media.example/p.jpg']);assert.equal(content.properties[0].images[0],'/images/hero.jpg');assert.equal(next.activities[0].image_url,'/images/activities/activity-2.jpg');
});
test('legacy image aliases keep original filename metadata attached after normalization',()=>{
 const external='https://media.example/p.jpg',inline='inline:'+'a'.repeat(32);
 const content={properties:[{id:'unchanged',images:['/images/hero.jpg',external],image_filenames:{'/images/hero.jpg':'Original hero.JPEG',[external]:'Căn hộ - photo.jpg',[inline]:'Preview photo.png'}}],neighbourhoods:[],settings:{hero_image:'/images/hero.jpg'}};
 const next=contentAssets(content),names=next.properties[0].image_filenames;
 assert.equal(names['/images/apartments/hero.jpg'],'Original hero.JPEG');assert.equal(names[external],'Căn hộ - photo.jpg');assert.equal(names[inline],'Preview photo.png');
 assert.equal(content.properties[0].image_filenames['/images/hero.jpg'],'Original hero.JPEG');assert.equal(names['/images/hero.jpg'],undefined);
});
test('provided photos and review screenshots remain in separate activity categories',()=>{
 const rows=read('activities');assert.equal(rows.filter(a=>a.category==='customers'&&a.media_kind==='photo').length,16);assert.equal(rows.filter(a=>a.category==='feedback'&&a.media_kind==='screenshot').length,1);assert.ok(rows.find(a=>a.image_url==='/images/feedback/1-960w.webp'));
 const team=rows.filter(a=>a.category==='team');assert.equal(team.length,1);assert.equal(team[0].image_url,'/images/ourteam/gary-home-team.png');assert.equal(team[0].published,true);
});
test('Vietnamese local and international numbers open the same messaging contact',()=>{
 for(const number of ['0363327342','+84 363 327 342']){assert.equal(channelUrl('whatsapp',number),'https://wa.me/84363327342');assert.equal(channelUrl('zalo',number),'https://zalo.me/0363327342');}
 assert.match(channelUrl('whatsapp','0363327342','GH-000001 & viewing'),/text=GH-000001%20%26%20viewing/);assert.equal(channelUrl('whatsapp','not a phone'),'');
 const settings=read('site-content').settings,author=read('authors').find(a=>a.slug==='gary-home-team');assert.equal(settings.whatsapp_phone,'+84363327342');assert.equal(settings.zalo_phone,'0363327342');assert.equal(author.whatsapp_phone,settings.whatsapp_phone);assert.equal(author.zalo_phone,settings.zalo_phone);
});


test('mobile and browser PNG icons have the declared dimensions and PNG signatures',()=>{
 for(const [name,size] of [['favicon.png',32],['favicon-192.png',192],['apple-touch-icon.png',180]]){
  const data=fs.readFileSync(path.join(root,'public',name));assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
  assert.equal(data.readUInt32BE(16),size);assert.equal(data.readUInt32BE(20),size);
 }
});

test('root ICO compatibility icon preserves the existing branded PNG exactly',()=>{
 const ico=fs.readFileSync(path.join(root,'public','favicon.ico'));
 assert.equal(ico.readUInt16LE(0),0);assert.equal(ico.readUInt16LE(2),1);assert.equal(ico.readUInt16LE(4),1);
 assert.equal(ico[6],32);assert.equal(ico[7],32);assert.equal(ico.readUInt16LE(10),1);assert.equal(ico.readUInt16LE(12),32);
 const length=ico.readUInt32LE(14),offset=ico.readUInt32LE(18);
 assert.ok(offset>=22);assert.equal(offset+length,ico.length);
 assert.deepEqual(ico.subarray(offset,offset+length),fs.readFileSync(path.join(root,'public','favicon.png')));
});


test('bundled activity WebPs preserve metadata and bypass the Next optimizer at each size',async()=>{
 const variants=read('activity-photo-variants'),seeds=read('activities');
 assert.equal(Object.keys(variants).length,17);
 let replacements=0;
 for(const [original,photo] of Object.entries(variants)){
  assert.deepEqual(activityPhoto(original),photo);
  assert.deepEqual(activityPhoto(photo.display.src),photo);
  assert.ok(seeds.some(row=>row.image_url===photo.display.src));
  const source=path.join(root,'public',original);
  const input=await sharp(source).metadata();
  const limits={thumbnail:384,display:960,original:1920};
  for(const [context,candidate] of Object.entries(photo)){
   const file=path.join(root,'public',candidate.src);
   const output=await sharp(file).metadata();
   assert.equal(output.format,'webp');
   assert.equal(output.width,Math.min(limits[context],input.width));
   assert.equal(output.height,Math.round(input.height*output.width/input.width));
   if(input.icc)assert.deepEqual(output.icc,input.icc);
   assert.ok(fs.statSync(file).size<fs.statSync(source).size);
   const {props}=nextImage.getImageProps({...candidate,alt:''});
   assert.equal(props.src,candidate.src);
   assert.equal(props.srcSet,undefined);
   replacements++;
  }
 }
 assert.equal(replacements,35);
 assert.equal(activityPhoto('/images/feeback/1.jpg').original.width,1206);
 assert.equal(activityPhoto('https://example.invalid/customer.jpg'),undefined);
});
