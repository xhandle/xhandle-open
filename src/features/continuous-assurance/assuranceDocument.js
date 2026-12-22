import {openHazardSchema} from '../code-architecture-hazard-analysis/hazardSchema';
import {iterateHazardSummary} from '../workspace-graph/workspaceSourcePages';

// Only join stable trace IDs, never a file name, symbol or row position.
export async function safetyEvidence(reviews,projectId,repoId,signal){
  const links=new Map(),ids=new Map();
  for(const review of reviews)for(const item of review.examples||[]){
    if(item.traceId)ids.set(String(item.traceId),JSON.stringify([repoId,String(item.traceId)]));
  }
  if(!projectId||!repoId||!ids.size)return {links,available:false};
  let db,available=false,incomplete=false;
  try{
    db=await openHazardSchema({signal});
    const runs=await db.getAllFromIndex('runMetadata','projectId',String(projectId));
    for(const meta of runs){
      if(signal?.aborted)throw signal.reason;
      const direct=meta.repoId===repoId;
      if(!direct&&!meta.analysisScope?.sources?.some(s=>(s.id||s)===repoId))continue;
      const lookup=new Map();
      for(const [id,qualified] of ids){
        if(direct)lookup.set(id,id);
        lookup.set(qualified,id);
      }
      try{
        const run=await db.get('hazardAnalysisRuns',meta.id);
        if(!run){incomplete=true;continue;}
        let columns;
        for await(const {headers,row} of iterateHazardSummary(run,signal)){
          columns??=new Map(headers.map((name,i)=>[String(name).trim().toLowerCase(),i]));
          const indexes=columns;
          const cell=name=>String(row[indexes.get(name)]??'').trim();
          if(!columns.has('safety significant')||(!columns.has('trace id')&&!columns.has('source trace ids'))){
            incomplete=true;break;
          }
          available=true;
          if(!/^yes$/i.test(cell('safety significant')))continue;
          const finding=cell('hazard')||cell('hazards')||cell('safety significance rationale')||cell('raw analysis row id');
          for(const trace of [cell('trace id'),...cell('source trace ids').split(/;\s*/)]){
            const id=lookup.get(trace);
            if(id&&!links.has(id))links.set(id,finding);
          }
        }
      }catch(error){if(signal?.aborted)throw error;incomplete=true;}
    }
  }catch(error){if(signal?.aborted)throw error;incomplete=true;}
  finally{db?.close();}
  return {links,available,incomplete};
}

const count=(n,word)=>n+' '+word+(n===1?'':'s');
function label(path){
  const words=path.split('/').pop().replace(/\.[^.]+$/,'').replace(/([a-z0-9])([A-Z])/g,'$1 $2').replace(/[_-]+/g,' ');
  return words.charAt(0).toUpperCase()+words.slice(1);
}
const sentence=value=>value.replace(/\s+/g,' ').trim().replace(/([^.!?])$/,'$1.');
const list=values=>new Intl.ListFormat('en',{type:'conjunction'}).format(values);
const kinds={added:'New',modified:'Modified',impacted:'Impacted',retired:'Deleted'};
const verbs={added:'introduced',modified:'changed',impacted:'affected',retired:'retired'};
const sectionFor={added:'New',modified:'Modified',renamed:'Modified',dependency:'Impacted',deleted:'Deleted'};
const plural={New:'new relationships',Modified:'relationship revisions',Impacted:'dependency impacts',Deleted:'retired relationships'};

// Saved action descriptions may be commands or sentence fragments.
function describeAction(detail,kind){
  const text=detail.replace(/\s+/g,' ').trim();
  if(kind==='retired')return 'The retired relationship described the behavior “'+text+'”.';
  const verbs=/^(add|analyze|apply|build|call|check|clear|collect|compare|create|delete|dispatch|emit|filter|forward|get|keep|load|merge|open|perform|preserve|process|publish|read|record|remove|request|resolve|return|review|run|save|schedule|send|set|skip|stage|start|stop|store|stream|update|use|validate|verify|write)(s|es)?\b/i;
  const match=text.match(verbs);
  if(match){
    const base=match[1].toLowerCase();
    const third=({apply:'applies',dispatch:'dispatches',process:'processes',verify:'verifies'})[base]||base+'s';
    return sentence('It '+third+text.slice(match[0].length));
  }
  return sentence(text.charAt(0).toUpperCase()+text.slice(1));
}

export function buildAssuranceDocument(report,safety={}){
  const {totals,counts,entries,complete,observationAvailable}=report;
  const byTitle=new Map(['Change Overview','New','Modified','Impacted','Deleted'].map(title=>[title,[]]));
  const overview=byTitle.get('Change Overview');
  const changes=entries.filter(f=>!f.excluded);
  const pending=changes.filter(f=>!f.review||f.pendingDependency);
  const excluded=entries.length-changes.length;
  const status=complete?'The architecture baseline advanced to '+report.targetSha.slice(0,12)+'.':
    'This is a partial report. The target baseline has not been confirmed.';
  const fileCounts=Object.entries({added:'new',modified:'modified',deleted:'deleted',renamed:'renamed'})
    .filter(([key])=>counts[key]>0).map(([key,name])=>count(counts[key],name+' file'));
  overview.push({text:status+' '+(observationAvailable?
    (fileCounts.length?'The repository comparison found '+list(fileCounts)+'.':'The repository comparison found no file changes.'):
    'The original repository comparison is unavailable, so file counts cannot be verified.')});
  overview.push({text:'Across the saved reviews, xHandle added '+count(totals.added,'relationship')+', modified '+totals.modified+' and retired '+totals.retired+'.'+
    (excluded?' The review excluded '+count(excluded,'file')+' from architectural analysis.':'')+
    (pending.length?' Review is still pending for '+count(pending.length,'file')+'.':'')});
  const affected=changes.filter(file=>file.history.length);
  if(affected.length){
    const areas=affected.slice().sort((a,b)=>b.history.length-a.history.length).slice(0,3).map(file=>label(file.path));
    overview.push({text:'The largest changes by relationship count were in '+list(areas)+'.'});
  }
  const highlighted=new Set(),unassessed=new Set();
  for(const file of changes){
    const groups=new Map();
    for(const item of file.history||[]){
      if(!Object.hasOwn(kinds,item.kind))continue;
      if(!groups.has(item.kind))groups.set(item.kind,[]);
      groups.get(item.kind).push(item);
    }
    const title=sectionFor[file.kind];
    const home=byTitle.get(title)||overview;
    if(file.kind==='renamed')home.push({path:file.path,text:'The file moved from '+(file.previousPath||'its previous location')+' to '+file.path+'.'});
    if(!file.review||file.pendingDependency){
      home.push({path:file.path,text:label(file.path)+' still needs '+(file.pendingDependency?'a dependency review.':'review before its architectural effects can be confirmed.')});
    }
    if(file.review&&!file.pendingDependency&&!groups.size&&file.kind!=='dependency'){
      home.push({path:file.path,text:label(file.path)+' — '+sentence(file.review.diffAssessment?.reason||file.review.reviewReason||'The review recorded no relationship changes')});
    }
    for(const [kind,items] of groups){
      const section=byTitle.get(kinds[kind]);
      const significant=[],ordinary=[];
      for(const item of items){
        const id=String(item.traceId||'');
        if(safety.links?.has(id)||item.safetySignificant===true||item.safetySignificant==='Yes'){
          highlighted.add(file.path);
          significant.push(item);
        }else{
          if(item.hazardAnalysisEligibility==='Needs Review'||item.hazardAnalysisEligibility==='Include')unassessed.add(file.path);
          ordinary.push(item);
        }
      }
      for(const item of significant){
        const finding=safety.links?.get(String(item.traceId));
        section.push({path:file.path,safety:true,text:sentence('The update '+verbs[kind]+' the relationship from '+item.from+' to '+item.to)+
          (item.controlActionDetails?' '+sentence(item.controlActionDetails):'')+
          (finding?' The linked hazard analysis records “'+finding+'”.':' A saved assessment marks this relationship as safety significant.')+
          ' Recheck the associated safety controls and verification evidence.'});
      }
      if(!ordinary.length)continue;
      const examples=[...new Set(ordinary.map(item=>item.from+' and '+item.to))].slice(0,2);
      const details=[...new Set(ordinary.map(item=>item.controlActionDetails).filter(value=>typeof value==='string'&&value.trim()))].slice(0,2);
      const description=details.length?details.map(detail=>describeAction(detail,kind)).join(' ').replace(/^It /,()=>label(file.path)+' '):
        'The update '+verbs[kind]+' '+count(ordinary.length,'relationship')+', including the connection between '+examples[0]+'.';
      section.push({path:file.path,subject:label(file.path),count:ordinary.length,text:description});
    }
  }
  const connected=changes.filter(f=>f.kind==='dependency'&&f.review&&!f.pendingDependency);
  if(connected.length){
    const unchanged=connected.filter(f=>!f.history?.length);
    const examples=unchanged.slice(0,3).map(f=>label(f.path));
    byTitle.get('Impacted').unshift({text:'The update checked '+count(connected.length,'connected file')+' because '+(connected.length===1?'its dependencies changed.':'their dependencies changed.')+
      (unchanged.length?' The architecture stayed the same for '+count(unchanged.length,'file')+', including '+list(examples)+'.':'')});
  }
  if(highlighted.size)overview.splice(1,0,{safety:true,text:'Changes in '+count(highlighted.size,'file')+' affect relationships marked safety significant. Review the highlighted entries below.'});
  if(unassessed.size)overview.push({attention:true,text:'Changes in '+count(unassessed.size,'file')+' are eligible for hazard analysis or await assessment. Their safety significance is unconfirmed.',paths:[...unassessed]});
  if(safety.incomplete||(!safety.available&&!unassessed.size))overview.push({attention:true,text:'Linked safety assessments were '+(safety.incomplete?'only partially available':'unavailable')+'. Review the changed relationships for safety significance before relying on this summary.'});
  else if(safety.available&&!highlighted.size)overview.push({text:'No changed trace matched a saved finding marked safety significant. Unlinked changes may still require assessment.'});
  const descriptions={New:'new relationships',Modified:'revised relationships',Deleted:'retired relationships',Impacted:'relationships affected by other changes'};
  for(const [kind,n] of Object.entries(totals)){
    if(n>0)byTitle.get(kinds[kind]).unshift({text:'The update includes '+n+' '+(n===1?descriptions[kinds[kind]].replace('relationships','relationship'):descriptions[kinds[kind]])+'.'});
  }
  return [...byTitle].map(([title,paragraphs])=>({title,paragraphs:paragraphs.length?paragraphs:[{text:'The saved reviews record no '+plural[title]+'.'}]}));
}
