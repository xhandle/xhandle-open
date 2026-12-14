import {parse} from '@babel/parser';

const omit=new Set(['start','end','loc','extra','comments','leadingComments','trailingComments','innerComments','tokens']);
const syntax=value=>JSON.stringify(value,(key,item)=>omit.has(key)?undefined:item);
function walk(node,visit){
 if(!node || typeof node!=='object')return;
 if(Array.isArray(node)){node.forEach(child=>walk(child,visit));return;}
 visit(node);
 for(const [key,value] of Object.entries(node))if(!omit.has(key))walk(value,visit);
}
function inventory(path,source){
 const ast=parse(source,{sourceType:'unambiguous',plugins:[...(/\.[cm]?tsx?$/i.test(path)?['typescript']:[]),...(/\.[jt]sx?$/i.test(path)?['jsx']:[])]});
 // Tool annotations and decorators can change generated behavior outside a body.
 const annotations=(ast.comments || []).filter(c=>/@|#__|webpack|vite|eslint|sourceMappingURL|ts-ignore|ts-check/i.test(c.value)).map(c=>c.value);
 const functions=new Map(),shell=[],moduleReferences=new Set();
 for(const statement of ast.program.body){
  const node=statement.type==='ExportNamedDeclaration'||statement.type==='ExportDefaultDeclaration'?statement.declaration:statement;
  let fn,name;
  if(node?.type==='FunctionDeclaration'){fn=node;name=node.id?.name;}
  if(node?.type==='VariableDeclaration' && node.declarations.length===1){
   const declaration=node.declarations[0];
   if(declaration.id.type==='Identifier' && ['ArrowFunctionExpression','FunctionExpression'].includes(declaration.init?.type)){fn=declaration.init;name=declaration.id.name;}
  }
  if(!fn || !name){shell.push(statement);walk(statement,n=>{if(n.type==='Identifier'||n.type==='JSXIdentifier')moduleReferences.add(n.name);});continue;}
  if(functions.has(name))throw Error('Ambiguous function identity.');
  const references=new Set();let calls=false,unsafe=false;
  walk(fn,n=>{if(n.type==='Identifier'||n.type==='JSXIdentifier')references.add(n.name);if(n.type==='CallExpression'||n.type==='OptionalCallExpression')calls=true;if(['WithStatement','ImportExpression'].includes(n.type)||(n.type==='CallExpression' && ['eval','Function'].includes(n.callee?.name)))unsafe=true;});
  if(unsafe)throw Error('Dynamic execution requires full-file analysis.');
  functions.set(name,{name,node:fn,start:statement.start,end:statement.end,startLine:fn.loc.start.line,endLine:fn.loc.end.line,references,calls,syntax:syntax(fn)});
  // Preserve imports, exports, declaration order, signatures and all module state.
  shell.push({...statement,...(statement===node ? (fn===node?{body:null}:{declarations:[{...node.declarations[0],init:{...fn,body:null}}]}) : {declaration:fn===node?{...node,body:null}:{...node,declarations:[{...node.declarations[0],init:{...fn,body:null}}]}})});
 }
 return {functions,shell:syntax({statements:shell,annotations}),moduleReferences};
}

// A first conservative tier: top-level function bodies only. Nested closures
// travel with their owning function; changing module state or signatures falls
// back rather than guessing which captured values or consumers are affected.
export function functionIncrementalPlan({path,before,after,rows}){
 const fallback=reason=>({mode:'full-file',reason});
 if(!/\.[cm]?[jt]sx?$/i.test(path))return fallback('File type does not support function scoping.');
 try{
  const old=inventory(path,before),next=inventory(path,after);
  if(!old.functions.size || old.shell!==next.shell)return fallback('Module context, declarations, or signatures changed.');
  const affected=new Set([...next.functions].filter(([name,fn])=>fn.syntax!==old.functions.get(name)?.syntax).map(([name])=>name));
  // Unknown side effects can affect consumers that never call the changed function.
  // Until we have a binding-aware effect graph, keep those changes on the full path.
  for(const name of affected){
   let effects=false;
   for(const fn of [old.functions.get(name),next.functions.get(name)])walk(fn.node.body,n=>{
    if(['CallExpression','OptionalCallExpression','NewExpression','AssignmentExpression','UpdateExpression','AwaitExpression','YieldExpression','ThrowStatement','TaggedTemplateExpression','MemberExpression','OptionalMemberExpression'].includes(n.type))effects=true;
   });
   if(effects)return fallback('Changed function effects require full-file analysis.');
  }
  // Referencing an affected function includes passing it as a callback, not just calls.
  let changed=true;while(changed){changed=false;for(const [name,fn] of next.functions)if(!affected.has(name)&&[...affected].some(dep=>fn.references.has(dep))){affected.add(name);changed=true;}}
  if([...affected].some(name=>old.moduleReferences.has(name)||next.moduleReferences.has(name)))return fallback('Module-level consumers require full-file analysis.');
  if(affected.size===next.functions.size)return fallback('Changes affect every top-level function.');
  const kept=[],covered=new Set();
  for(const row of rows || []){
   if(row.fromFile!==path || row.lineage?.status==='historical')continue;
   const line=row.grounding?.fromSymbolLine;
   const owners=[...old.functions.values()].filter(fn=>Number.isInteger(line)&&line>=fn.startLine&&line<=fn.endLine);
   if(owners.length!==1 || row.from!==owners[0].name || line!==owners[0].startLine || row.grounding?.fromSymbolGrounded!==true)return fallback('Saved relationship ownership is not verified.');
   const owner=owners[0];covered.add(owner.name);
   if(affected.has(owner.name))continue;
   if(row.toFile===path && affected.has(row.to)){affected.add(owner.name);return fallback('Saved dependencies require broader review.');}
   kept.push({...row,grounding:{...row.grounding,fromSymbolLine:next.functions.get(owner.name).startLine}});
  }
  for(const [name,fn] of old.functions)if(!affected.has(name)&&fn.calls&&!covered.has(name))return fallback('Unchanged function lacks saved relationship evidence.');
  const ranges=[...affected].map(name=>({name,start:next.functions.get(name).start,end:next.functions.get(name).end}));
  const retained=[...next.functions.keys()].filter(name=>!affected.has(name));
  return {mode:'functions',version:1,path,ranges,retained,rows:kept,reason:`Reviewing ${ranges.length} changed or dependent functions; retaining ${retained.length} unchanged functions.`};
 }catch{return fallback('Syntax or ownership could not be compared safely.');}
}
