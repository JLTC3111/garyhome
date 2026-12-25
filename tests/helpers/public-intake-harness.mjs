import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as requests from '../../lib/requests.ts';

function run(file,dependency,env={}){
 const source=ts.transpileModule(fs.readFileSync(new URL('../../lib/'+file,import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
 const loaded={exports:{}};
 vm.runInThisContext('(function(exports,require,module,process){'+source+'\n})', {filename:'lib/'+file})(loaded.exports,dependency,loaded,{env});
 return loaded.exports;
}

// The header each host fills in with the visitor's address. Visitors can send the other ones themselves.
export const hostHeaders={netlify:'x-nf-client-connection-ip',vercel:'x-forwarded-for',cloudflare:'cf-connecting-ip'};
/** The headers of a request from one address that also carries a made-up address for every other host. */
export const visitorOn=(host,address,madeUp)=>Object.fromEntries(Object.entries(hostHeaders).map(([name,header])=>[header,name===host?address:madeUp]));
/** The real address helper with the real settings of one host. */
export function visitorAddressOn(host){
 const settings=run(host==='cloudflare'?'runtime-env.cloudflare.ts':'runtime-env.ts',()=>({env:{}}),{VERCEL:host==='vercel'?'1':undefined});
 return run('visitor-address.ts',()=>settings);
}

// Run the real server helper while replacing only its privileged database
// boundary. Tests can share a backend across independent simulated instances.
export function publicIntakeHarness({host='netlify',backend}={}){
 const state=backend||{calls:[],data:'90000000-0000-4000-8000-000000000001'};
 const admin={rpc(name,args){
  return {abortSignal(signal){
   if(!(signal instanceof AbortSignal))throw new Error('Missing RPC deadline');
   state.calls.push({name,args});
   if(state.throwError)return Promise.reject(state.throwError);
   return Promise.resolve(state.respond?state.respond(args):{data:state.data,error:state.error||null});
  }};
 }};
 const {savePublicIntake}=run('public-intake.ts',id=>{
  if(id==='./server')return {staffAdminClient:()=>state.unavailable?null:admin};
  if(id==='./requests')return requests;
  if(id==='./visitor-address')return visitorAddressOn(host);
  throw new Error('Unexpected public intake dependency: '+id);
 });
 return {savePublicIntake,state};
}
