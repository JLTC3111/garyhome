import test from 'node:test';import assert from 'node:assert/strict';
import {ReplyDrafts,durationLabel,enquiryFields,enquiryFieldsDiffer,enquiryWait,inboxRows,mergeEnquiryDraft,startingQueue} from '../lib/staff-inbox.ts';
import {loadStudioEnquiries} from '../lib/customer-data.ts';

const now=Date.parse('2026-12-24T10:00:00Z'),ago=minutes=>new Date(now-minutes*60000).toISOString();
const row=(id,more={})=>({id,name:'Guest '+id,email:'',phone:'',message:'Hello',kind:'general',status:'contacted',created_at:ago(6000),read_at:ago(1),notes:'',live_chat:true,last_sender:'team',waiting_since:null,...more});

test('waiting time escalates sooner for live chat and stops once answered or closed',()=>{
 const level=(minutes,more)=>enquiryWait(row('a',{last_sender:'guest',waiting_since:ago(minutes),...more}),now)?.level;
 assert.deepEqual([level(4),level(5),level(15)],['ok','slow','late']);
 assert.deepEqual([level(60,{live_chat:false}),level(300,{live_chat:false}),level(1500,{live_chat:false})],['ok','slow','late']);
 assert.equal(enquiryWait(row('a'),now),null);
 // Without the migration a brand new enquiry still counts from its creation.
 assert.equal(enquiryWait(row('a',{status:'new',last_sender:undefined,waiting_since:undefined,created_at:ago(7)}),now).minutes,7);
 assert.equal(enquiryWait(row('a',{status:'new',last_sender:undefined,cancelled_at:ago(1)}),now),null);
 assert.equal(durationLabel(90,'vi'),'1 giờ');assert.equal(durationLabel(1500,'en'),'1 day');
});
test('the list puts the latest activity first, filters, keeps the open row and searches without accents',()=>{
 const rows=[row('old',{created_at:ago(10)}),row('new',{last_message_at:ago(1),read_at:null,name:'Nguyễn Đức',last_message:'Pets allowed?'}),row('mine',{assigned_to:'me',last_message_at:ago(5)}),row('done',{status:'closed',last_message_at:ago(3)})];
 const ids=options=>inboxRows(rows,{filter:'all',query:'',userId:'me',now,...options}).map(r=>r.id);
 assert.deepEqual(ids(),['new','done','mine','old']);
 assert.deepEqual([ids({filter:'unread'}),ids({filter:'mine'}),ids({filter:'closed'})],[['new'],['mine'],['done']]);
 assert.deepEqual(ids({filter:'unread',keep:'mine'}),['new','mine']);
 assert.deepEqual([ids({query:'nguyen duc'}),ids({query:'PETS'}),ids({query:'nobody'})],[['new'],['new'],[]]);
});
test('live chats and enquiries are separate queues with their own order',()=>{
 const rows=[row('answered',{last_message_at:ago(1)}),row('short',{waiting_since:ago(2),last_message_at:ago(2)}),row('long',{waiting_since:ago(20),last_message_at:ago(3)}),
  row('brand-new',{status:'new',last_sender:undefined,created_at:ago(9)}),
  row('general',{live_chat:false,last_message_at:ago(1)}),row('landlord',{live_chat:false,kind:'landlord'}),row('view-old',{live_chat:false,kind:'viewing',created_at:ago(50)}),row('view-new',{live_chat:undefined,kind:'viewing',created_at:ago(40)})];
 const ids=options=>inboxRows(rows,{filter:'all',query:'',now,...options}).map(r=>r.id);
 assert.deepEqual(ids({queue:'chat'}),['long','brand-new','short','answered']);
 assert.deepEqual(ids({queue:'enquiry'}),['view-new','view-old','landlord','general']);
 assert.deepEqual(ids({queue:'chat',filter:'unread',keep:'general'}),[]);
});
test('the inbox opens on the queue that needs attention',()=>{
 const chat=row('c'),enquiry=row('e',{live_chat:false});
 assert.equal(startingQueue([],now),'chat');assert.equal(startingQueue([enquiry],now),'enquiry');assert.equal(startingQueue([chat,enquiry],now),'chat');
 assert.equal(startingQueue([chat,{...enquiry,read_at:null}],now),'enquiry');
 assert.equal(startingQueue([{...chat,waiting_since:ago(1)},{...enquiry,read_at:null}],now),'chat');
});
test('server changes update untouched fields and never overwrite an edit',()=>{
 const saved=row('a',{status:'new',notes:''}),source=enquiryFields(saved),draft={...saved,notes:'Call at six'};
 const merged=mergeEnquiryDraft(draft,source,{...saved,status:'contacted',notes:'A colleague wrote this'});
 assert.equal(merged.status,'contacted');assert.equal(merged.notes,'Call at six');
 assert.equal(enquiryFieldsDiffer({...source,appointment_at:undefined},{...source,appointment_at:null}),false);
});
test('unsent replies stay with their conversation and a retry reuses its ID',()=>{
 const drafts=new ReplyDrafts();drafts.write('a','Hello');drafts.write('b','Other');
 const first=drafts.attempt('a','Hello');assert.equal(drafts.attempt('a','Hello'),first);assert.notEqual(drafts.attempt('a','Hello!'),first);
 drafts.sent('a');assert.equal(drafts.text('a'),'');assert.equal(drafts.text('b'),'Other');
});
test('Studio still loads before the inbox migration, asking for the new columns only once',async()=>{
 const asked=[];
 const db={from:()=>{let fields;const q={select:value=>{fields=value;asked.push(value);return q;},order:()=>q,range:()=>q,abortSignal:async()=>fields.includes('waiting_since')?{data:null,error:{code:'42703'}}:{data:[{id:'a',enquiry_notes:{notes:'Kept',read_at:null}}],count:1,error:null}};return q;}};
 for(let i=0;i<2;i++){const [loaded]=await loadStudioEnquiries(db,new AbortController().signal);assert.equal(loaded.notes,'Kept');assert.equal(loaded.assigned_name,undefined);}
 assert.equal(asked.filter(fields=>fields.includes('waiting_since')).length,1);
});
