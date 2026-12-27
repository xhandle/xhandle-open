import {parser as cpp} from '@lezer/cpp';
import {parser as python} from '@lezer/python';
import {parser as javascript} from '@lezer/javascript';
import {digest} from './catalogFirst';
import {resolveMessaging} from './sourceMessaging';

import {sourceLanguage} from '../code-architecture-context/sourceLanguages';
import {isBenignPythonRecovery} from '../code-architecture-context/pythonSourceInventory';

const parsers = {
  python, cpp,
  tsx: javascript.configure({dialect:'ts jsx'}),
  typescript: javascript.configure({dialect:'ts'}),
  javascript: javascript.configure({dialect:'jsx'}),
};
const short = s => s.split('<')[0].split(/::|->|\./).pop();
const external = /^(?:create_\w+|publish|subscribe|advertise|async_send_request|sendTransform|lookupTransform|registerCallback|CreateReader|CreateWriter|Write|fetch|send|request|connect|emit|receive|dispatch)$/;
const trivial = /^(?:size|begin|end|empty|push_back|emplace_back|len|str|int|float|bool|range|move|append|log|print|reserve|resize|clear|reset)$/;

function lineLookup(text) {
  const starts=[0];
  for(let i=0;i<text.length;i++)if(text[i]==='\n')starts.push(i+1);
  return offset=>{
    let lo=0,hi=starts.length;
    while(lo+1<hi){
      const mid=(lo+hi)>>1;
      if(starts[mid]<=offset)lo=mid;
      else hi=mid;
    }
    return lo+1;
  };
}

// Keep compact source facts only. Never retain a repository of syntax trees.
export function inspectUnit(path,text,sha) {
  const language=sourceLanguage(path);
  const parser=parsers[language];
  const unit={path,sha,definitions:[],calls:[],flags:[],classes:[],params:[],errors:[],supported:!!parser};
  const line=lineLookup(text);
  if(!parser){
    if(path.endsWith('.pb.txt')){
      for(const m of text.matchAll(/^\s*(\w+)\s*:\s*"([^"]+)"/gm))
        unit.params.push([m[1],m[2],line(m.index+m[0].indexOf(m[1]))]);
      return unit;
    }
    if(language==='lexical'){
      inspectLexical(unit,text);
      return unit;
    }
    throw Error('No source parser for '+path+'. Select supported source file types.');
  }
  const tree=parser.parse(text);
  const lines=text.split(/\r?\n/);
  const read=n=>n?text.slice(n.from,n.to):'';
  const scopes=[];
  tree.iterate({
    enter(ref){
      const n=ref.node;
      if(n.type.isError && unit.errors.length<20 && (language!=='python' || !isBenignPythonRecovery(n,text))){
        unit.errors.push('Syntax recovery at line '+line(n.from));
      }
      if(n.name==='ClassSpecifier'){
        const name=read(n.getChild('TypeIdentifier'));
        const base=read(n.getChild('BaseClassClause')).match(/^:\s*public\s+(?:\w+::)*(\w+)$/)?.[1];
        const fields=n.getChild('FieldDeclarationList')?.getChildren('FieldDeclaration')||[];
        const members=fields.map(f=>[read(f),line(f.from)]).filter(([s])=>/\b(?:virtual|shared_ptr|unique_ptr)\b/.test(s));
        if(name&&n.getChild('FieldDeclarationList'))unit.classes.push({name,base,members,line:line(n.from)});
      }
      if(/^(FunctionDefinition|FunctionDeclaration|MethodDeclaration|ArrowFunction|FunctionExpression)$/.test(n.name)){
        const declarator=n.getChild('FunctionDeclarator');
        const name=read(declarator?.firstChild||n.getChild('VariableName')||n.getChild('VariableDefinition')||
          n.getChild('PropertyDefinition')||n.parent?.getChild('VariableDefinition')).replace(/\s+/g,'');
        if(name)unit.definitions.push({name,line:line(n.from)});
        scopes.push({name:name||scopes.at(-1)?.name||'<anonymous>',start:n.from});
      }
      if(n.name!=='CallExpression')return;
      const expression=read(n.firstChild).replace(/\s+/g,'').slice(0,220);
      if(!expression || /[\n;{}]/.test(expression))return;
      const start=line(n.from),end=line(n.to-1);
      const scope=scopes.at(-1);
      const call={expression,from:scope?.name||'<file scope>',lines:[start,end],
        excerpt:lines[start-1].trim().slice(0,200)};
      if(expression==='DEFINE_string'){
        const m=read(n).match(/DEFINE_string\(\s*(\w+)\s*,\s*"([^"]+)"/);
        if(m)unit.flags.push(['FLAGS_'+m[1],m[2],start]);
      }
      if(/(?:CreateReader|CreateWriter|create_publisher|create_subscription|create_client|create_service)</.test(expression)){
        const args=n.getChild('ArgumentList')||n.getChild('ArgList');
        call.arg=read(args?.firstChild?.nextSibling).trim();
        const prefix=text.slice(Math.max(scope?.start||0,n.from-12000),n.from);
        call.member=prefix.match(/\b(\w+)\s*=\s*$/)?.[1];
        call.guards=[];
        for(let p=n.parent;p;p=p.parent){
          if(p.name!=='IfStatement')continue;
          const clause=p.getChild('ConditionClause');
          const flag=read(clause).match(/^\(\s*(!?FLAGS_\w+)\s*\)$/)?.[1];
          if(!flag)continue;
          const alt=p.getChild('else');
          call.guards.push([alt&&alt.from<n.from?(flag.startsWith('!')?flag.slice(1):'!'+flag):flag,line(p.from)]);
        }
        if(/^\w+$/.test(call.arg)&&!call.arg.startsWith('FLAGS_')){
          const assignments=[...prefix.matchAll(/\b(\w+)\s*\.\s*(channel_name\s*=|set_channel_name\s*\()\s*([^;]+);/g)].filter(m=>m[1]===call.arg);
          if(assignments.length===1){
            const m=assignments[0];
            call.assignment=line(n.from-prefix.length+m.index);
            call.arg=m[2].startsWith('set_')?m[3].trim().replace(/\)$/,'').trim():m[3].trim();
          }
        }
      }
      unit.calls.push(call);
    },
    leave(n){if(/^(FunctionDefinition|FunctionDeclaration|MethodDeclaration|ArrowFunction|FunctionExpression)$/.test(n.name))scopes.pop();}
  });
  return unit;
}

export function sourceIndex(units,signal){
  const files=units.map(({path,sha})=>({path,sha}));
  const ledger=[],sites=[],callers=[],definitions=[],probeContext={},targets=new Map(),packages=Object.create(null);
  const active=units.filter(u=>u.calls.length||u.definitions.length||u.classes.length);
  const ids=new Map();
  for(const u of active){
    const id=ids.size+1;
    ids.set(u.path,id);
    packages[u.path]=u.path.split('/').slice(0,-1).join('/')||'.';
    for(const {name} of u.definitions){
      const key=short(name);
      if(!targets.has(key))targets.set(key,new Set());
      targets.get(key).add(id);
    }
  }
  // Bound hierarchy requests for repositories with deep source trees.
  if(new Set(Object.values(packages)).size>120){
    for(const path of ids.keys())packages[path]=packages[path].split('/').slice(0,2).join('/');
  }
  const small=active.length<=50;
  for(const u of active){
    signal?.throwIfAborted();
    const {path,sha}=u,id=ids.get(path),names=u.definitions.map(d=>d.name).join(', ');
    const symbol=path.split('/').pop()+' / '+(names||'file scope').slice(0,275);
    definitions.push({path,symbol,kind:'unit',line:1,excerpt:names.slice(275,415)||packages[path]});
    const seen=new Map(),selected=new Set();
    for(const [occurrence,call] of u.calls.entries()){
      const {expression,from,lines,excerpt}=call,key=short(expression);
      const ref=ledger.length+1;
      const evidence={fromFile:path,fromSymbol:from,from,to:expression,lines,kind:external.test(key)?'interface':'call',occurrence};
      const trace='source-'+digest([path,sha,lines,occurrence,from,expression]);
      const record={ref,trace,evidence,disposition:'unselected'};
      ledger.push(record);
      const matches=targets.get(key);
      const candidates=matches && matches.size<=5?[...matches].filter(x=>x!==id):[];
      if(!external.test(key)&&((!candidates.length&&(!small||trivial.test(key)))||
        (!small&&(key.length<4||trivial.test(key)||/^(std|boost|Eigen)::/.test(expression))))){
        record.disposition='outside candidate filter';
        continue;
      }
      const identity=small?from+'\n'+expression:expression;
      if(seen.has(identity)&&!external.test(key)){
        record.representative=seen.get(identity);
        record.disposition='repeated expression in unit';
        continue;
      }
      seen.set(identity,ref);
      selected.add(expression);
      sites.push({ref,caller:id,symbol,expression,excerpt,context:excerpt,hint:from.slice(0,80),targets:candidates,resolution:'unverified'});
      probeContext[ref]={context:excerpt};
    }
    callers.push([id,path,symbol,[...selected].slice(0,35)]);
  }
  const interfaces=resolveMessaging(units,ids,ledger,packages);
  if(!callers.length||(!sites.length&&!interfaces.contracts.length&&!interfaces.ports.length))
    throw Error('No analyzable interactions in the selected files. Existing results are preserved.');
  return {indexed:true,fresh:true,files,callers,ledger,sites,definitions,bindings:[],probeContext,interfaces};
}

// Languages without a syntax grammar contribute candidates only. These hints
// cannot establish a binding, a typed channel or a virtual dispatch contract.
function inspectLexical(unit,text){
  const shell=/\.(sh|zsh|bash)$/i.test(unit.path);
  const hashComments=shell||/\.(rb|php)$/i.test(unit.path);
  const masked=text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g,
    value=>value.replace(/[^\n]/g,' '));
  let from='<file scope>';
  for(const [i,line] of masked.split(/\r?\n/).entries()){
    const code=hashComments?line.split('#')[0]:line;
    const declaration=code.match(/\b(?:fn|fun|func|function|def)\s+(?:\([^)]*\)\s*)?(\w+)/)||
      code.match(/^\s*(?:(?:public|static|private|protected|final|abstract)\s+)*[\w<>[\]]+\s+(\w+)\s*\([^)]*\)\s*\{/);
    if(declaration){
      from=declaration[1];
      unit.definitions.push({name:from,line:i+1});
    }
    const pattern=shell?/^\s*([\w./-]+)(?=\s|$)/g:/\b([\w.]+(?:(?:->|::)\w+)*)\s*\(/g;
    for(const m of code.matchAll(pattern)){
      if(m[1]===declaration?.[1]||/^(?:if|for|while|switch|catch|return|then|do|done|fi|echo|case|in)$/.test(m[1]))continue;
      unit.calls.push({from,expression:m[1],lines:[i+1,i+1],excerpt:code.trim().slice(0,200)});
    }
  }
}
