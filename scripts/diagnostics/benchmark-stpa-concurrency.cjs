#!/usr/bin/env node
// Explicitly opt in. Use a dedicated new directory for each authorized trial.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {readAppSettings}=require('./hazard-quality/app-settings.cjs');
const {buildClaudeRequestPayload}=require('../../server/aiProviderPayloads');
const {installSourceRuntime}=require('./hazard-quality/source-runtime.cjs');
const root=path.resolve(__dirname,'../..');
const cases=['startup','shutdown','reconnect','low power','recovery','rapid updates','delayed acknowledgement','duplicate input','clock reset','sensor dropout','network delay','operator reset'];
const prompt=mode=>`Perform a synthetic STPA of a display controller during ${mode}. A publisher sends the latest sampled level and timestamp to a display. Receipt feedback can be stale. The operator relies on a current level to avoid overflow. Analyze the single control action Publish level. Return minified JSON only. Use exactly these guide keys NP (omission), P (unsafe provision), EARLY, LATE, ORDER, SHORT, LONG. Each must have a boolean applicable, specific rationale and findings array, empty if false and one complete finding if true. Consider duration only for sustained actions. Never invent numeric deadlines. Example structure with one guide shown, supply all seven:
{"scenario":{"title":"Level","context":"${mode}","boundary":"Publisher and display"},"losses":[{"code":"DAMAGE","description":"Equipment damage"}],"hazards":[{"number":1,"description":"Incorrect indicated level during filling","lossCodes":["DAMAGE"],"systemConstraint":"Indicate stale samples"}],"controlActions":[{"controller":"Publisher","controlledProcess":"Display","action":"Publish level","analysisLevel":"Software interface refinement","evidenceStatus":"Synthetic interaction","anchorRowIds":[2],"allowAnchorFallback":false,"noEvidenceStatus":"","boundaryReviewNote":false,"NP":{"applicable":true,"rationale":"Operator needs sample","findings":[{"context":"During filling","unsafeAction":"Level withheld","hazardNumbers":[1],"causalScenario":"Stale acknowledgement suppresses update","derivedConstraint":"Publisher shall flag missing updates.","verification":"Drop sample and observe warning","sourceRowIds":[2],"allocation":"Publisher"}]}}]}`;
async function main(){
 const [flag,out]=process.argv.slice(2);
 if(flag!=='--live-36' || !out)throw Error('Requires --live-36 and a new output directory');
 fs.mkdirSync(out,{mode:0o700});
 const {provider,model,effort,apiKey}=await readAppSettings({profile:path.join(os.homedir(),'Library/Application Support/xHandle'),
 electron:path.resolve(root,'../xhandle-desktop/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron')});
 if(provider!=='anthropic'||!apiKey||!model)throw Error('Configured Claude provider unavailable');
 const load=installSourceRuntime(root,{provider,model,effort},'http://localhost');
 const {parseScenarioRecords}=load('src/features/code-architecture-hazard-analysis/scenarioStpaRecords.js');
 const {createAdaptiveClaudeDispatcher}=load('src/features/code-architecture-context/claudeAdaptiveDispatch.js');
 let attempts=0;
 for(const limit of [4,6,8]){
   let active=0,peak=0,stop=false;
   const rows=[],dispatch=createAdaptiveClaudeDispatcher({maxConcurrency:limit,initialConcurrency:limit});
   const begin=performance.now();
   await Promise.all(cases.map((mode,index)=>dispatch({prompt:prompt(mode),maxTokens:3000},async()=>{
     if(stop || attempts>=36)throw Error('Trial stopped');
     const body=buildClaudeRequestPayload({model,body:{max_tokens:3000,effort},conversation:[{role:'user',content:prompt(mode)}]});
     const started=performance.now();
     const row={index,attempt:++attempts};
     fs.appendFileSync(path.join(out,'attempts.jsonl'),JSON.stringify({limit,...row})+'\n');
     peak=Math.max(peak,++active);
     try{
       const response=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',redirect:'error',signal:AbortSignal.timeout(180000),
        headers:{'x-api-key':apiKey,'anthropic-version':'2023-06-01','content-type':'application/json'},body:JSON.stringify(body)});
       row.status=response.status;
       if(!response.ok){stop=true;return {response};}
       const raw=await response.json();
       const text=raw.content.filter(c=>c.type==='text').map(c=>c.text).join('');
       row.characters=text.length;
       row.outputTokens=raw.usage?.output_tokens;
       row.stopReason=raw.stop_reason;
       try{
         const result=parseScenarioRecords(text,new Set([2]),6,false,false);
         row.valid=result.groups.size===1 && result.findings.every(x=>x.finding.refs.includes(2));
         row.findings=result.findings.length;
       }catch(error){row.valid=false;row.failure=error.malformedScenario ? 'malformed' : 'contract';}
       return {response,payload:{raw}};
     }catch(e){stop=true;row.error=e.cause?.code||e.name;throw e;}
     finally{active--;row.ms=Math.round(performance.now()-started);rows.push(row);}
   }).catch(()=>{stop=true;})));
   const result={limit,peak,provider,model,effort,ms:Math.round(performance.now()-begin),valid:rows.filter(x=>x.valid).length,rows};
   fs.writeFileSync(path.join(out,limit+'.json'),JSON.stringify(result,null,2));
   console.log({limit,peak,ms:result.ms,valid:result.valid,attempts,errors:rows.filter(x=>x.status!==200).map(x=>x.status||x.error)});
   if(stop)throw Error('Provider trial stopped without retry');
 }
}
main().catch(e=>{console.error(e.message.slice(0,130));process.exitCode=1;});
