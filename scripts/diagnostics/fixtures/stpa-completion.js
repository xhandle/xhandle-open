import {openBoundedHazardStore} from '../../../src/features/code-architecture-hazard-analysis/boundedHazardStore';
import {testOrdinalStorageFaults} from './stpa-storage-faults';
window.testOrdinalStorageFaults=testOrdinalStorageFaults;
import {ensureCodeArchitectureTraceIds} from '../../../src/features/code-architecture-hazard-analysis/codeArchitectureHazardUtils';
import {restoreFunctionalCsvSnapshot,functionalModelIsReady} from '../../../src/features/code-architecture-context/functionalModel';
import {writeCbaRowsToIndexedDB} from '../../../src/features/code-architecture-assurance/codeArchitectureStorage';
const contents=Array.from({length:4},(_,file)=>Array.from({length:10},(_,part)=>Array.from({length:20},(_,line)=>line===0?`function command_${file}_${part}(enabled, pressure, deadline, now) {`:line===1?'  if (!enabled || now > deadline) return 0;':line===18?`  return Math.min(pressure, ${100+file*10+part});`:line===19?'}':`  // Complete synthetic evidence ${file}:${part*20+line+1}`).join('\n')).join('\n'));
const largeContents=Array.from({length:4},(_,file)=>Array.from({length:2000},(_,line)=>line===0?`function emergency_command_${file}(command, now) {`:line===1?'  if (!command || now > command.deadline) return 0;':line===1998?'  return command.pressure;':line===1999?'}':`  // Complete extended synthetic evidence ${file}:${line+1}`).join('\n'));
window.verifyOrdinalEvidence=async({runId,relationships})=>{
 const store=await openBoundedHazardStore();let verified=0,extended=0,expectedSource=0;
 try{const run=await store.manifest(runId);if(run.sourceCount!==relationships)throw Error('Source count mismatch');
 for(let offset=0;offset<relationships;offset+=64){const sources=await store.readSources(runId,offset,Math.min(64,relationships-offset));
 for(const source of sources){const ordinal=Number(source.traceId.replace('synthetic-trace-',''));if(ordinal!==expectedSource)throw Error('Unexpected source trace');if(expectedSource===0)expectedSource=1;else if(expectedSource*10<relationships)expectedSource*=10;else{while(expectedSource%10===9 || expectedSource+1>=relationships)expectedSource=Math.floor(expectedSource/10);expectedSource++;}const file=source.codeEvidence?.files?.find(file=>file.filePath===`synthetic-${ordinal%4}.js`);if(file?.content!==contents[ordinal%4])throw Error('Complete source evidence was changed or truncated');if(!source.traceability?.sourceLineRanges?.includes(`synthetic-${ordinal%4}.js:${1+(ordinal%7)*20}-${20+(ordinal%7)*20}`))throw Error('Source function range was lost');if(ordinal%1024===0){const large=source.codeEvidence.files.find(file=>file.filePath===`synthetic-large-${ordinal%4}.js`);if(large?.content!==largeContents[ordinal%4])throw Error('Extended source evidence was changed or truncated');extended++;}verified++;}
 await new Promise(resolve=>setTimeout(resolve,0));
 }
 return {verifiedSources:verified,evidenceLinesPerFile:200,completeFiles:4,functionRanges:7,extendedEvidenceSources:extended,extendedFileLines:2000};
 }finally{store.close();}
};
window.seedOrdinalUI=async({relationships=80,scenarios=8}={})=>{
 localStorage.clear();localStorage.setItem('aiProvider','OpenAI');localStorage.setItem('openaiModel','gpt-4.1');
 const projectId='ordinal-project',repoId='synthetic-brakes';
 const contexts=Array.from({length:scenarios},(_,i)=>({id:`scenario-${i}`,scenario:`Occupied crossing ${i}`,mode:'Automatic driving',conditions:'Wet pavement, frequent crossings; no human driver.',assumptions:'Synthetic timing analysis establishes 100 ms before crossing entry.'}));
 localStorage.setItem('xhandle:code-architecture-hazard-contexts:v2:'+projectId,JSON.stringify(contexts));
 localStorage.setItem('xhandle.codeArchitectureProjects',JSON.stringify([{id:projectId,name:'Synthetic bounded STPA',activeRepoId:repoId,repos:[{id:repoId,repoId,repoName:repoId}]}]));
 localStorage.setItem('xhandle.projectData',JSON.stringify({[projectId]:{}}));

 const rows=restoreFunctionalCsvSnapshot(ensureCodeArchitectureTraceIds(Array.from({length:relationships},(_,i)=>({id:`synthetic-${i}`,traceId:`synthetic-trace-${i}`,edgeId:`synthetic-edge-${i}`,fromNodeId:`controller-${i}`,toNodeId:`actuator-${i}`,from:`Controller ${i}`,action:'Brake command',to:`Brake actuator ${i}`,rowRef:i+1,
  fromDetails:'Automatic braking at occupied crossings; no human driver. Independent stop maintains standstill.',controlDetails:'Maintained braking command has ordered enable prerequisites and a validity interval.',toDetails:'Actuator applies commanded braking.',
  fromArchitecture:{subsystem:'Vehicle',csci:'Braking',csc:'Control'},toArchitecture:{subsystem:'Vehicle',csci:'Braking',csc:'Actuation'},hazardAnalysisEligibility:'Include',hazardAnalysisEligibilitySource:'manual',
  fromFile:`synthetic-${i%4}.js`,sourceLineRanges:[{filePath:`synthetic-${i%4}.js`,startLine:1,endLine:200}],codeEvidence:{sourceFunctions:[{functionName:`command_${i%4}_${i%7}`,filePath:`synthetic-${i%4}.js`,startLine:1+(i%7)*20,endLine:20+(i%7)*20}],files:[{filePath:`synthetic-${i%4}.js`,content:contents[i%4]},...(i%1024===0?[{filePath:`synthetic-large-${i%4}.js`,content:largeContents[i%4]}]:[])]},
  functionalCsvSnapshot:{version:1,kind:'interaction',sourceTraceIds:[`synthetic-raw-${i}`]}}))));
 if(!functionalModelIsReady(ensureCodeArchitectureTraceIds(rows)))throw Error('Synthetic Functional snapshot is stale after normalization.');
 if(!await writeCbaRowsToIndexedDB(`cba:${projectId}:${repoId}`,rows))throw Error('Synthetic source storage failed.');
 return {relationships,scenarios,expected:relationships*7*scenarios};
};
