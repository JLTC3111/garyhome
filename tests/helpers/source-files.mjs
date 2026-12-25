import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

export const root=path.resolve(import.meta.dirname,'../..');
const files=new Map();
/** What a source file imports at once, what it imports later, the text it contains, and the elements it draws. An element knows the one around it, and a component with children knows its file. */
export function read(file){
 if(files.has(file))return files.get(file);
 const found={now:[],later:[],text:new Set(),elements:[]};files.set(file,found);
 if(!/\.(tsx?|mjs|js)$/.test(file))return found;
 const resolve=id=>{
  if(!id.startsWith('.')&&!id.startsWith('@/'))return 'package:'+id;
  const base=id.startsWith('@/')?path.join(root,id.slice(2)):path.resolve(path.dirname(file),id);
  return [base,base+'.ts',base+'.tsx',base+'.mjs',base+'/index.ts'].find(name=>fs.existsSync(name)&&fs.statSync(name).isFile());
 };
 const origin=new Map();
 const visit=(node,up)=>{
  if((ts.isImportDeclaration(node)||ts.isExportDeclaration(node))&&node.moduleSpecifier){
   const clause=node.importClause,names=clause?.namedBindings&&ts.isNamedImports(clause.namedBindings)?clause.namedBindings.elements:[],from=resolve(node.moduleSpecifier.text);
   if(!node.isTypeOnly&&!clause?.isTypeOnly&&!(names.length&&!clause.name&&names.every(name=>name.isTypeOnly)))found.now.push(from);
   for(const name of [clause?.name,...names.map(name=>name.name)])if(name)origin.set(name.text,from);
   return;
  }
  // An address built while the page runs names a file on the web, not one of these.
  if(ts.isCallExpression(node)&&node.expression.kind===ts.SyntaxKind.ImportKeyword&&ts.isStringLiteralLike(node.arguments[0]))found.later.push(resolve(node.arguments[0].text));
  if(ts.isStringLiteralLike(node))found.text.add(node.text);
  const add=(tag,parts,from)=>{found.elements.push({tag,classes:classesIn(parts),up,from});return found.elements.at(-1);};
  if(ts.isJsxElement(node)||ts.isJsxSelfClosingElement(node)){
   const {tagName,attributes}=node.openingElement??node,name=tagName.getText();
   const tag=DRAWN_AS[name]??(/^[a-z]/.test(name)?name:origin.get(name)==='package:lucide-react'?'svg':null);
   up=add(tag,attributes.properties.filter(part=>ts.isJsxAttribute(part)&&/class(?:name)?$/i.test(part.name.getText())),!tag&&ts.isJsxElement(node)?origin.get(name)??file:undefined);
  }
  // Class names kept in a variable, or given to an element that a script builds.
  if(ts.isVariableDeclaration(node)&&node.name.getText()==='className'&&node.initializer)add(null,[node.initializer]);
  if(ts.isBinaryExpression(node)&&ts.isPropertyAccessExpression(node.left)&&node.left.name.text==='className')add(null,[node.right]);
  ts.forEachChild(node,child=>visit(child,up));
 };
 visit(ts.createSourceFile(file,fs.readFileSync(file,'utf8'),ts.ScriptTarget.Latest,true,file.endsWith('x')?ts.ScriptKind.TSX:ts.ScriptKind.TS));
 return found;
}
/** The tags these components draw. Other components have none here. */
const DRAWN_AS={Link:'a',ContentImage:'img'};
/** Every class these parts of the source may give an element. */
function classesIn(parts){
 const classes=new Set();
 const visit=part=>{
  if(ts.isStringLiteralLike(part)||ts.isTemplateHead(part)||ts.isTemplateMiddleOrTemplateTail(part))for(const word of part.text.split(/\s+/))if(word)classes.add(word);
  ts.forEachChild(part,visit);
 };
 parts.forEach(visit);
 return classes;
}
/** Every file the given ones load, with or without the ones they load later. Files in `skip` are not followed. */
export function reach(entries,later,skip=[]){
 const seen=new Set(skip),queue=[...entries];
 while(queue.length){
  const file=queue.pop();
  if(!file||seen.has(file))continue;
  seen.add(file);
  if(!file.startsWith('package:'))queue.push(...read(file).now,...(later?read(file).later:[]));
 }
 for(const file of skip)seen.delete(file);
 return seen;
}
/** Files that Next.js opens for the public site. */
export const publicRoutes=fs.globSync('app/**/{page,layout,loading,error,not-found,route}.{ts,tsx}',{cwd:root}).filter(file=>!/^app\/(api\/)?admin\//.test(file)).map(file=>path.join(root,file));
