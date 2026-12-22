import {parse} from '@babel/parser';

// These are review candidates, never a source of inferred architecture rows.
// Retain the enclosing named function through anonymous callbacks and JSX.
function syntaxTree(source,path){
  return parse(source,{sourceType:'unambiguous',plugins:[
    ...(/\.[cm]?tsx?$/i.test(path)?['typescript']:[]),...(/\.[cm]?ts$/i.test(path)?[]:['jsx'])
  ]});
}
const importRanges=new WeakMap();
export function citesImport(snapshot,path,line,quote){
  if(!/\.[cm]?[jt]sx?$/i.test(path))return false;
  if(!importRanges.has(snapshot)){
    const ranges=new Map();
    try{
      const lines=snapshot.after.split(/\r?\n/);
      for(const node of syntaxTree(snapshot.after,path).program.body){
        if(node.type!=='ImportDeclaration')continue;
        const {start,end}=node.loc;
        for(let n=start.line;n<=end.line;n++){
          const text=lines[n-1].slice(n===start.line?start.column:0,n===end.line?end.column:undefined);
          ranges.set(n,[...(ranges.get(n)||[]),text]);
        }
      }
    }catch{
      // Preserve normal citation checking for unsupported syntax.
    }
    importRanges.set(snapshot,ranges);
  }
  return importRanges.get(snapshot).get(line)?.some(text=>text.includes(quote.trim()))||false;
}
function interactions(source,path){
  const tree=syntaxTree(source,path);
  const local=new Set(),sites=new Map();
  const functionName=(node,parent)=>node.id?.name||
    (parent?.type==='VariableDeclarator'?parent.id.name:undefined);
  function walk(node,parent,caller,shadowed=new Set()){
    if(!node?.type)return;
    if(['FunctionDeclaration','FunctionExpression','ArrowFunctionExpression'].includes(node.type)){
      const name=functionName(node,parent);
      if(name){if(!caller)local.add(name);caller=name;}
    }
    if(node.type==='ObjectMethod'||node.type==='ClassMethod')caller=node.key?.name;
    if(node.params){
      shadowed=new Set(shadowed);
      for(const param of node.params)if(param.type==='Identifier')shadowed.add(param.name);
    }
    if(caller){
      const jsx=node.type==='JSXOpeningElement';
      const call=node.type==='CallExpression'||node.type==='OptionalCallExpression';
      const target=jsx?node.name.name:call?node.callee.name:null;
      if(target&&!shadowed.has(target)&&target!==caller&&(!jsx||/^[A-Z]/.test(target))){
        const key=JSON.stringify([caller,target]);
        const site=sites.get(key)||{caller,target,line:node.loc.start.line,inputs:new Map()};
        for(const arg of node.arguments||[]){
          if(arg.type!=='ObjectExpression')continue;
          for(const prop of arg.properties)if(prop.key?.name)site.inputs.set(prop.key.name,node.loc.start.line);
        }
        sites.set(key,site);
      }
      // A new field can change an exchange even when no new call is made.
      const member=call&&node.callee;
      if(member?.property?.name==='push'&&member.object.name&&node.arguments[0]?.type==='ObjectExpression'){
        const target=member.object.name,key=JSON.stringify([caller,target,'payload']);
        const site=sites.get(key)||{caller,target,line:node.loc.start.line,fields:new Map()};
        for(const prop of node.arguments[0].properties)if(prop.key?.name)site.fields.set(prop.key.name,node.loc.start.line);
        sites.set(key,site);
      }
    }
    for(const value of Object.values(node)){
      if(Array.isArray(value))value.forEach(child=>walk(child,node,caller,shadowed));
      else if(value?.type)walk(value,node,caller,shadowed);
    }
  }
  walk(tree,null,null);
  for(const [key,site] of sites)if(!site.fields&&!local.has(site.target))sites.delete(key);
  return sites;
}

export function coverageCandidates(path,{before,after}){
  if(!/\.[cm]?[jt]sx?$/i.test(path))return [];
  let prior,current;
  try{
    prior=interactions(before,path);
    current=interactions(after,path);
  }catch{
    // Unsupported syntax still goes through normal diff review.
    return [];
  }
  const changes=[];
  for(const [key,site] of current){
    const previous=prior.get(key);
    if(!site.fields){
      const {inputs,...call}=site;
      const added=[...inputs.keys()].filter(name=>!previous?.inputs.has(name));
      if(!previous)changes.push(call);
      else if(added.length)changes.push({...call,line:inputs.get(added[0]),addedInputs:added});
    }else if(previous){
      const added=[...site.fields.keys()].filter(name=>!previous.fields.has(name));
      if(added.length)changes.push({...site,line:site.fields.get(added[0]),fields:added});
    }
  }
  return changes;
}

export function missingCoverage(file,edits){
  const revised=new Set(edits.map(e=>e.row));
  const priorPairs=new Set(file.prior.filter(([id,,,,path])=>!revised.has(id)&&path===file.path)
    .map(([,from,,to])=>JSON.stringify([from,to])));
  return (file.coverage||[]).filter(({caller,target,fields,addedInputs})=>{
    if(!fields&&!addedInputs&&priorPairs.has(JSON.stringify([caller,target])))return false;
    return !edits.some(({next})=>{
      if(next[0]!==caller)return false;
      if(!fields&&(next[6]!==file.path||next[5]!==target))return false;
      const required=fields||addedInputs;
      if(!required)return true;
      const words=new Set((next[4]||'').match(/[\w$]+/g));
      return required.every(name=>words.has(name));
    });
  });
}

// Move evidence only when the original line and its unique destination agree.
// Leave historical citations at their original commit when ambiguous.
export function relocateEvidence(rows,comparison){
  const indexes=new Map();
  for(const row of rows){
    const evidence=row.sourceEvidence;
    if(row.lineage?.status==='historical'||!evidence?.quote||evidence.path!==row.fromFile||
      evidence.commitSha===comparison.target||evidence.citations?.length)continue;
    const snapshot=comparison.snapshots.get(row.fromFile);
    if(!snapshot?.before||!snapshot.after)continue;
    if(!indexes.has(snapshot)){
      const positions=new Map(),originalCounts=new Map();
      snapshot.after.split(/\r?\n/).forEach((line,i)=>positions.set(line,positions.has(line)?null:i+1));
      const before=snapshot.before.split(/\r?\n/);
      for(const line of before)originalCounts.set(line,(originalCounts.get(line)||0)+1);
      indexes.set(snapshot,{before,positions,originalCounts});
    }
    const {before,positions,originalCounts}=indexes.get(snapshot);
    const original=before[evidence.line-1];
    if(originalCounts.get(original)!==1||!original?.includes(evidence.quote))continue;
    const line=positions.get(original);
    if(line&&line!==evidence.line)row.sourceEvidence={...evidence,line,commitSha:comparison.target};
  }
}
