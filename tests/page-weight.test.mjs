import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import siteMessages from '../data/site-vi.json' with {type:'json'};
import studioMessages from '../data/studio-vi.json' with {type:'json'};
import {LANDLORD_MAX_FILE,landlordFilesFit} from '../lib/landlords.ts';
import {landlordManifest} from '../lib/landlord-input.ts';
import {publicRoutes,reach,read,root} from './helpers/source-files.mjs';

// Everything a public page runs in the browser starts at a "use client" file.
const pages=[...reach(publicRoutes.filter(file=>!file.endsWith('route.ts')),false)].filter(file=>/\.tsx?$/.test(file)&&/^\s*["']use client["']/m.test(fs.readFileSync(file,'utf8')));

test('public pages do not download Studio, or tools that only some visitors need',()=>{
 const loaded=[...reach(pages,false)].map(file=>file.startsWith('package:')?file:path.relative(root,file));
 assert.ok(loaded.includes('components/site-context.tsx')&&loaded.includes('components/customer-submission-form.tsx'));
 for(const file of ['data/studio-vi.json','components/admin-page.tsx','components/assistance-calendar.tsx','lib/submission-input.ts','lib/landlord-input.ts',
  'package:zod','package:react-day-picker','package:three','package:tus-js-client'])assert.ok(!loaded.includes(file),file+' would download on public pages');
});

test('every message a public page can show has its Vietnamese text there, not only in Studio',()=>{
 const missing=new Set();
 for(const file of reach(publicRoutes,true))if(/\.tsx?$/.test(file))for(const text of read(file).text)if(Object.hasOwn(studioMessages,text))missing.add(text);
 assert.deepEqual([...missing],[],'move these from data/studio-vi.json to data/site-vi.json');
 assert.deepEqual(Object.keys(siteMessages).filter(text=>Object.hasOwn(studioMessages,text)),[],'each message has one home');
});

test('every message the enquiry form can show has its Vietnamese text',()=>{
 const source=file=>fs.readFileSync(path.join(root,file),'utf8'),account=source('components/site-context.tsx').match(/const accountTask = [\s\S]*?\n {2}\}, /)[0];
 const shown=[source('app/api/enquiries/route.ts'),source('components/enquiry-form.tsx'),account].flatMap(code=>[...code.matchAll(/(?:\berror:\s*|new Error\(|[?:] )"([A-Z][^"]+)"/g)].map(([,text])=>text));
 assert.ok(new Set(shown).size>=17&&shown.includes('Invalid request.')&&shown.includes('Reconnect before continuing.'));
 assert.deepEqual(shown.filter(text=>!Object.hasOwn(siteMessages,text)),[]);
});

test('the landlord form and the server agree about which files fit',()=>{
 const file=(type='image/jpeg',size=1000)=>({name:'Front door.jpg',type,size});
 for(const files of [[],[file()],[file('application/pdf')],[file('image/gif')],[file('')],[file('toString')],[file('image/png',0)],[file('image/png',LANDLORD_MAX_FILE)],[file('image/png',LANDLORD_MAX_FILE+1)],
  Array.from({length:6},()=>file()),Array.from({length:7},()=>file()),Array.from({length:5},()=>file('image/webp',LANDLORD_MAX_FILE)),Array.from({length:6},()=>file('image/webp',LANDLORD_MAX_FILE))])
  assert.equal(landlordFilesFit(files),landlordManifest.safeParse(files).success,JSON.stringify(files.map(({type,size})=>[type,size])));
});
