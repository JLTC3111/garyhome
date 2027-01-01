import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import postcss from 'postcss';
import {publicRoutes,reach,read,root} from './helpers/source-files.mjs';

// Reads every stylesheet and the markup it styles, so new pages are checked without being listed here.
// When a test below fails, use a theme token such as var(--home-surface), or add the class to the dark rules
// in app/public-theme.css (site) or app/studio-theme.css (Studio). For the light theme, use var(--muted), var(--olive) or
// var(--orange-text) for small text, and var(--home-input-border) for the edge of a field.

/** Rules that are right as they are, with the reason. */
const INTENDED={
 '.mini-sticker-peel':'a paper label with its own cream backing, the same at night',
 '.portal-access-card':'Studio uses only the switcher from this file',
 '.help-owner-note':'staff only, so never on the account page',
 '.gary-apps-directory':'on the Services page, never in Studio',
 '.live-dot':'a small light, bright on purpose',
 '.hero-string-lights':'the string of lights over the homepage photo',
 '.hero-neon-toggle':'the switch for those lights, glowing while they are on',
 '.pulse-heart__particle':'sparks',
 '.chat-avatar':'the light disc behind the logo',
 '.slide-to-send__handle':'a knob with a highlight on it',
 'data-squish-switch':'its labels take their colours from the --switch tokens',
 '.assistance-date-trigger':'on a form that is dark in both themes',
 '.top-strip-actions>.top-strip-phone':'the phone number has moved to the header band',
 '.admin-sidebar > nav button':'the menu there now has its own colours, under .branched-menu',
};

/** These colour an icon, which needs 3:1. */
const ICONS=['.save-button.is-saved','.feedback-rating label'];

const at=file=>path.join(root,file),SITE='--home-background --home-surface --home-elevated'.split(' ');
// Studio shows its listing preview in the public palette, and takes only the logo from the site shell. Customers never open the guide editor.
const preview=at('components/staff-listing-preview.tsx');
const areas={site:reach([...publicRoutes,preview],true,[at('components/portal-guide-editor.tsx')]),Studio:reach([at('app/admin/page.tsx')],true,[preview,at('components/site-shell.tsx')])};
const classesOf=elements=>new Set(elements.flatMap(element=>[...element.classes])),classesIn=new Map();
/** Every class a component's file can put around its children. */
function wrapping(file){
 if(!classesIn.has(file))classesIn.set(file,classesOf(file.startsWith('package:')?[]:read(file).elements));
 return classesIn.get(file);
}
/** Every element a part of the site draws. `around` holds the classes that may surround it: those in its file, in the files that load it, and in the components they wrap it in. */
const drawn=Object.fromEntries(Object.entries(areas).map(([area,all])=>{
 const files=[...all].filter(file=>/\.tsx?$/.test(file)),around=new Map(files.map(file=>[file,new Set()]));
 for(const file of files){
  const classes=new Set([file,...read(file).elements.flatMap(element=>element.from??[])].flatMap(used=>[...wrapping(used)]));
  for(const loaded of reach([file],true))for(const name of around.has(loaded)?classes:[])around.get(loaded).add(name);
 }
 return [area,files.flatMap(file=>read(file).elements.map(element=>({...element,around:around.get(file)})))];
}));
const names=Object.fromEntries(Object.entries(drawn).map(([area,elements])=>[area,classesOf(elements)]));

/** Split at a separator that is not inside brackets or quotes. `keep` leaves it at the start of the next part. */
function split(text,separator,keep=false){
 const parts=[''];let depth=0,quote='';
 for(const character of text){
  const cut=!depth&&!quote&&separator.test(character);
  if(quote){if(character===quote)quote='';}
  else if(character==='"'||character==="'")quote=character;
  else if('(['.includes(character))depth++;
  else if(')]'.includes(character))depth--;
  if(cut)parts.push(keep?character:'');else parts[parts.length-1]+=character;
 }
 return parts.map(part=>part.trim()).filter(Boolean);
}
/** The steps of a selector, each with the sign in front of it. */
function steps(selector){
 const found=[];let sign=' ';
 for(const part of split(selector,/[\s>+~]/,true)){
  const [,next,text]=/^([>+~]?)\s*(.*)$/s.exec(part);
  if(next)sign=next;
  if(text){found.push({sign,text});sign=' ';}
 }
 return found;
}

/** What a selector asks of the element it ends in: a tag, classes, attributes and states, and chains of parents, closest first. `:is()` and `:where()` give one answer per choice. */
function subjects(selector){
 const path=steps(selector),last=path.pop(),chain=[];
 let sign=last.sign;
 // A neighbour is not a parent, but it has the same parents.
 for(const step of path.toReversed()){if(!'+~'.includes(sign))chain.push({direct:sign==='>',choices:subjects(step.text)});sign=step.sign;}
 let found=[{tag:null,classes:[],conditions:[],chains:[chain]}];
 for(const part of split(last.text.replaceAll('::',':'),/[.#:[]/,true)){
  const [name]=part.split('('),choices=part.slice(name.length+1,-1);
  if(name===':is'||name===':where')found=split(choices,/,/).flatMap(subjects).flatMap(choice=>found.map(subject=>({tag:choice.tag??subject.tag,classes:[...subject.classes,...choice.classes],conditions:[...subject.conditions,...choice.conditions],chains:[...subject.chains,...choice.chains]})));
  else for(const subject of found){
   if(part.startsWith('.'))subject.classes.push(part.slice(1));
   else if(/^[a-z]/i.test(part))subject.tag=part.toLowerCase();
   else if(name!==':not'&&name!==':has'&&part!=='*')subject.conditions.push(part.replace(/["']/g,''));
  }
 }
 return found;
}

const BORDER=/^border(?:-(?:top|right|bottom|left|block|inline)(?:-start|-end)?)?(?:-color)?$/,rules=[];
function collect(container,file,parent){
 for(const node of container.nodes??[]){
  if(node.type!=='rule'&&(node.type!=='atrule'||!['media','supports','layer','container'].includes(node.name)||/print|forced-colors|prefers-contrast/.test(node.params)))continue;
  const selector=node.type==='atrule'?parent:!parent?node.selector:split(node.selector,/,/).map(part=>part.includes('&')?part.replaceAll('&',`:is(${parent})`):`:is(${parent}) ${part}`).join(',');
  const values={};
  for(const child of node.nodes??[])if(child.type==='decl')values[child.prop==='background-color'?'background':BORDER.test(child.prop)?'border':child.prop]=child.value;
  if(selector&&Object.keys(values).length)for(const part of split(selector,/,/))rules.push({at:`${path.relative(root,file)}:${node.source.start.line}`,selector:part,subjects:subjects(part),values,order:rules.length,
   dark:/(?<!:not\()\[data-home-theme="?dark"?\]/.test(part),area:/:not\(\[data-home-public="?true"?\]\)/.test(part)||part.includes('.admin-shell')?'Studio':/\[data-home-public="?true"?\]/.test(part)?'site':null});
  collect(node,file,selector);
 }
}
// The layout lists them in the order that decides which rule wins.
const stylesheets=new Set([...read(at('app/layout.tsx')).now,...areas.site,...areas.Studio].filter(file=>file.endsWith('.css')));
for(const file of stylesheets)collect(postcss.parse(fs.readFileSync(file,'utf8')),file);

const NAMED={white:'ffffff',black:'000000'};
/** The fixed colours in a value, as [red, green, blue, opacity]. Theme tokens do not count. */
function fixed(value=''){
 while(/var\([^()]*\)/.test(value))value=value.replace(/var\([^()]*\)/g,'');
 return [...value.matchAll(/#([0-9a-f]{3,8})\b|rgba?\(([^)]+)\)|\b(white|black)\b/gi)].map(([,hex,parts,name])=>{
  if(parts){const [r,g,b,a='1']=parts.split(/[\s,/]+/).filter(Boolean);return [+r,+g,+b,a.endsWith('%')?parseFloat(a)/100:+a];}
  hex??=NAMED[name.toLowerCase()];
  if(hex.length<5)hex=[...hex].map(digit=>digit+digit).join('');
  const [r,g,b,a=255]=hex.match(/../g).map(pair=>parseInt(pair,16));return [r,g,b,a/255];
 });
}
const light=channel=>(channel/=255)<=.04045?channel/12.92:((channel+.055)/1.055)**2.4;
const luminance=([r,g,b])=>.2126*light(r)+.7152*light(g)+.0722*light(b);
function contrast(a,b){const [high,low]=[luminance(a),luminance(b)].sort((x,y)=>y-x);return (high+.05)/(low+.05);}
const over=(front,back)=>[0,1,2].map(i=>front[i]*front[3]+back[i]*(1-front[3])).concat(1);

const fits=(subject,element)=>(!subject.tag||subject.tag===element.tag)&&subject.classes.every(name=>element.classes.has(name));
/** Whether an element sits inside a chain of parents. Above the top of its file, any class that may surround it counts, unless the closest parent with a class has to be `shown`. */
function inside(element,[parent,...outer],around,shown){
 if(!parent)return true;
 for(let up=element.up;up;up=up.up){
  if(parent.choices.some(choice=>fits(up.tag?choice:{...choice,tag:null},up)&&choice.chains.every(chain=>inside(up,chain,around))||up.from&&choice.classes.every(name=>wrapping(up.from).has(name)))&&inside(up,outer,around,shown&&!parent.choices.some(choice=>choice.classes.length)))return true;
  if(up.tag&&parent.direct)return false;
 }
 return [parent,...outer].every(({choices})=>choices.some(choice=>choice.classes.every(name=>!shown&&around.has(name))));
}
/** Whether a selector reaches an element. For a plain tag, the markup has to show the closest parent, unless told otherwise. */
const matches=(subject,element,shown=!subject.classes.length)=>fits(subject,element)&&subject.chains.every(chain=>inside(element,chain,element.around,shown));
/** Whether a part of the site has every class this selector needs. */
const known=(subject,area)=>subject.classes.every(name=>names[area].has(name))&&subject.chains.flat().every(({choices})=>choices.some(choice=>known(choice,area)));
/** The elements a selector ends in, or what it describes when the markup shows none, such as text from the database. */
function styled(subject,area){
 const found=drawn[area].filter(element=>matches(subject,element));
 return found.length?found:[{tag:subject.tag,classes:new Set(subject.classes),around:names[area]}];
}
/** The rules that set a property, filed under a class or tag that an element must have. */
const filed=Object.fromEntries(['background','border','color'].map(property=>[property,Map.groupBy(rules.filter(rule=>rule.values[property]!==undefined).flatMap(rule=>[...new Set(rule.subjects.map(subject=>subject.classes.length?'.'+subject.classes[0]:subject.tag))].map(key=>({key,rule}))),entry=>entry.key)]));
/** Whether a later rule, or at night a dark one, sets this property for the element instead. */
const replaced=(rule,property,element,conditions,area,suits,night=true)=>[...[...element.classes].map(name=>'.'+name),element.tag].some(key=>filed[property].get(key)?.some(({rule:other})=>(!other.area||other.area===area)&&(other.dark?night:other.order>rule.order&&suits(other.values[property]))
 &&other.subjects.some(subject=>subject.conditions.every(condition=>conditions.includes(condition))&&matches(subject,element,other.dark?false:undefined))));
/** Whether two selectors ask for the same element, in the same state. */
const same=(subject,target)=>subject.classes.length>0&&fits(subject,{tag:target.tag,classes:new Set(target.classes)})&&subject.conditions.every(condition=>target.conditions.includes(condition));

const tokensOf=list=>Object.assign({},...list.map(rule=>Object.fromEntries(Object.entries(rule.values).filter(([name])=>name.startsWith('--')))));
/** What the theme tokens mean in the dark or the light theme, for each part of the site. */
const tokensOn=night=>Object.fromEntries(Object.keys(areas).map(area=>{
 const page=rules.filter(rule=>(night||!rule.dark)&&(!rule.area||rule.area===area)&&steps(rule.selector).length===1&&/^(?:html|:root)/.test(rule.selector)),rank=rule=>rule.dark?2:rule.area?1:0;
 return [area,tokensOf(page.toSorted((a,b)=>rank(a)-rank(b)||a.order-b.order))];
}));
const tokens=tokensOn(true),daylight=tokensOn(false);
/** Put the theme's colours in place of its tokens, and work out mixed colours. */
function resolve(value='',area,own={},theme=tokens){
 for(let turn=0;turn<20&&value.includes('var(');turn++)value=value.replace(/var\((--[\w-]+)(?:,\s*((?:[^()]|\([^()]*\))*))?\)/,(text,name,fallback)=>own[name]??theme[area][name]??fallback??'unknown');
 for(const mix=/color-mix\(in srgb,((?:[^()]|\([^()]*\))*)\)/;mix.test(value);)value=value.replace(mix,(text,parts)=>{
  const [[a,share],[b,rest]]=split(parts,/,/).map(part=>[fixed(part)[0]??[0,0,0,0],/\s([\d.]+)%$/.exec(part)?.[1]/100]),part=share||(rest?1-rest:.5),alpha=a[3]*part+b[3]*(1-part);
  return `rgba(${[0,1,2].map(i=>alpha?(a[i]*a[3]*part+b[i]*b[3]*(1-part))/alpha:0)},${alpha})`;
 });
 return value;
}
const report=(problems,advice)=>assert.deepEqual([...problems],[],advice);
const intended=rule=>Object.keys(INTENDED).some(name=>rule.selector.includes(name));

test('every fixed light colour or dark text has a dark version',()=>{
 const card=fixed(tokens.site['--home-surface'])[0],problems=new Set();
 const bright=value=>fixed(value).some(colour=>colour[3]>=.5&&luminance(colour)>.4),faint=value=>fixed(value).some(colour=>colour[3]>=.5&&contrast(colour,card)<4.5);
 for(const rule of rules)if(!rule.dark&&!intended(rule))for(const [property,unsuitable] of [['background',bright],['border',bright],['color',faint]]){
  if(!unsuitable(rule.values[property]))continue;
  for(const area of Object.keys(areas))for(const subject of rule.subjects)
   if((!rule.area||rule.area===area)&&/\./.test(rule.selector)&&known(subject,area)&&!styled(subject,area).every(element=>replaced(rule,property,element,subject.conditions,area,value=>!unsuitable(value))))
    problems.add(`${area}, ${rule.at}: ${rule.selector} { ${property}: ${rule.values[property]} }`);
 }
 report(problems,'These stay light, or dark on dark, in the dark theme');
});

for(const night of [true,false])test(`${night?'dark':'light'} theme text stands out from what is behind it`,()=>{
 const theme=night?tokens:daylight,problems=new Set(),setsToken=rules.filter(rule=>(night||!rule.dark)&&Object.keys(rule.values).some(name=>name.startsWith('--'))),setsBackground=rules.filter(rule=>rule.dark===night&&rule.values.background);
 for(const rule of rules)if(night||!rule.dark)for(const area of Object.keys(areas)){
  const {color,background,'--action-fill':fill,'--action-hover':hover}=rule.values,here=other=>!other.area||other.area===area,used=rule.subjects.filter(subject=>known(subject,area));
  if(!color&&!fill&&!hover||intended(rule)||!here(rule)||!used.length)continue;
  // Tokens may be set on the element itself, by this rule or another one.
  const setting=setsToken.filter(other=>other===rule||here(other)&&other.subjects.some(subject=>used.some(target=>same(subject,target)))),own=tokensOf([...setting.filter(other=>!other.dark),...setting.filter(other=>other.dark)]);
  // Buttons keep their colours in tokens: one pair at rest, and one when pointed at.
  const pairs=[[color,background],[fill&&(own['--action-ink']??'var(--action-on-fill)'),fill],[hover&&(own['--action-hover-ink']??'var(--action-on-fill)'),hover]];
  if(!rule.dark&&used.every(subject=>styled(subject,area).every(element=>['color','background'].some(property=>replaced(rule,property,element,subject.conditions,area,()=>true,night)))))pairs.shift();
  for(const [ink,paint] of pairs){
   const [text]=fixed(resolve(ink,area,own,theme));
   if(!text||text[3]<.5)continue;
   // The nearest background: its own, else the closest parent in the selector that has one, else any panel.
   const parents=used.flatMap(subject=>subject.chains.flat()).map(({choices})=>setsBackground.findLast(other=>here(other)&&other.subjects.some(subject=>choices.some(choice=>same(subject,choice))))?.values.background);
   const grounds=[paint,...parents].map(value=>resolve(value,area,own,theme)),behind=grounds.flatMap(value=>fixed(value).slice(0,1)).find(colour=>night||colour[3]>=.5),panels=night?SITE.map(name=>fixed(theme[area][name])[0]):[[255,255,255,1],fixed(theme[area]['--paper'])[0]];
   // By day, pale text stands on a dark panel, which its own rule may not name.
   if(grounds[0].includes('unknown')||!night&&!behind&&luminance(text)>.4)continue;
   const least=Math.min(...(behind?panels.map(panel=>over(behind,panel)):panels).map(ground=>contrast(over(text,ground),ground)));
   const needed=ICONS.some(name=>rule.selector.includes(name))?3:4.5;
   if(least<needed)problems.add(`${area}, ${rule.at}: ${rule.selector} { ${ink} on ${paint??'a panel'} } is ${least.toFixed(1)}:1, and needs ${needed}:1`);
  }
 }
 report(problems,`This text is too faint in the ${night?'dark':'light'} theme`);
});

test('the edge of a form field stands out in the light theme',()=>{
 const problems=new Set(),field=({tag,classes})=>/^(?:input|textarea|select)$/.test(tag??'')||classes.includes('site-select-trigger');
 for(const rule of rules)if(!rule.dark&&rule.values.border&&!intended(rule))for(const area of Object.keys(areas)){
  // Only fields that the markup shows, and that no later rule gives another edge.
  const shown=rule.subjects.filter(subject=>field(subject)&&known(subject,area)).flatMap(subject=>drawn[area].filter(element=>matches(subject,element)).map(element=>({subject,element})));
  if(rule.area&&rule.area!==area||!shown.length||shown.every(({subject,element})=>replaced(rule,'border',element,subject.conditions,area,()=>true,false)))continue;
  const [edge]=fixed(resolve(rule.values.border,area,{},daylight)),paper=fixed(daylight[area]['--paper'])[0];
  // A see-through pale edge belongs to the form on a dark panel.
  if(!edge||edge[3]===0||edge[3]<1&&luminance(edge)>.4)continue;
  const least=contrast(over(edge,paper),paper);
  if(least<3)problems.add(`${area}, ${rule.at}: ${rule.selector} { border: ${rule.values.border} } is ${least.toFixed(1)}:1, and needs 3:1`);
 }
 report(problems,'These fields are hard to find in the light theme');
});

test('no text is smaller than 11px, apart from the second line of the logo',()=>{
 const sizes=rule=>[...`${rule.values['font-size']??''} ${rule.values.font??''}`.matchAll(/(?<![\w.-])(\d*\.?\d+)(px|rem)\b/g)].map(([,size,unit])=>size*(unit==='rem'?16:1));
 const small=rules.filter(rule=>sizes(rule).some(size=>size<11)&&!/brand/.test(rule.selector)
  &&!rules.some(other=>other.order>rule.order&&other.values['font-size']&&Math.min(...sizes(other))>=11&&rule.subjects.every(target=>other.subjects.some(subject=>same(subject,target)))));
 report(small.map(rule=>`${rule.at}: ${rule.selector} { ${rule.values['font-size']??rule.values.font} }`),'This text is too small to read comfortably');
});
