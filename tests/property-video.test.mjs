import test from 'node:test';
import assert from 'node:assert/strict';
import {propertyVideoUrlError} from '../lib/property-video.ts';
const uid='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',url=`https://duyiihsmaqfgwezmsnjs.supabase.co/storage/v1/object/public/listing-videos/${uid}/${uid}/${uid}.mp4`;
test('a listing keeps a video already stored for it, and no other video address is accepted',()=>{
 for(const value of [null,undefined,'',url])assert.equal(propertyVideoUrlError(value),null);
 for(const value of [[url,url],'https://example.com/tour.mp4',url+'?download=true',url+'#video',url.replace('https:','http:'),url.replace('.mp4','.webm'),url.replace('duyiihsmaqfgwezmsnjs.supabase.co','user:pass@duyiihsmaqfgwezmsnjs.supabase.co'),url.replace('duyiihsmaqfgwezmsnjs.supabase.co','attacker.example.com')])assert.ok(propertyVideoUrlError(value));
});
