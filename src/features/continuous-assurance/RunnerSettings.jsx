import RunnerReportFolder from './RunnerReportFolder';
import React,{useRef,useState} from 'react';

export function validateRunnerReport(report,job){
  if (report?.format!=='xhandle-assurance-check-v1' ||
    ['source','generation','owner','repo','branch','baselineSha'].some(field=>job[field]!==report[field]) ||
    !/^[a-f0-9]{40}$/.test(report.targetSha) || !Number.isSafeInteger(report.at) || report.at<0 || report.at>Date.now()+300000 ||
    !Array.isArray(report.changes)) throw Error('Report does not match this source, baseline, and generation.');
  const paths=new Set();
  for(const row of report.changes){
    if(!row || !['modified','deleted','added','renamed'].includes(row.kind) || typeof row.path!=='string' || !row.path ||
      paths.has(row.path) || (row.kind==='renamed' && typeof row.previousPath!=='string'))throw Error('Invalid file change in runner report.');
    paths.add(row.path);
  }
  return report;
}
export default function RunnerSettings({job,receive}){
  const input=useRef(null),dialog=useRef(null);
  const [message,setMessage]=useState('');
  const valid=/^[a-f0-9]{40}$/.test(job.baselineSha);
  function download(){
    const url=URL.createObjectURL(new Blob([JSON.stringify(job,null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='assurance-job.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  async function importFile(event){
    const file=event.target.files?.[0];event.target.value='';if(!file)return;
    try{await receive(validateRunnerReport(JSON.parse(await file.text()),job));setMessage('Runner observation imported.');}
    catch(e){setMessage(e.message);}
  }
  return <div className="as-runner-launch"><button type="button" onClick={()=>dialog.current?.showModal()}>Unattended monitoring</button>
    <dialog ref={dialog} className="as-runner-dialog"><header><h3>Unattended monitoring</h3><button type="button" aria-label="Close unattended monitoring" onClick={()=>dialog.current?.close()}>Close</button></header>
    <p className="my-2">Download the job and run it on a machine with xHandle, Git, and an authenticated clone. The runner writes reports while the app is closed.</p>
    <code className="block break-all">node scripts/assurance/monitor.cjs assurance-job.json /path/to/clone /path/to/reports</code>
    <p>Schedule: {job.frequency==='nightly'?'Local midnight':job.frequency+' hours'} · {job.timeZone}</p>
    <div className="flex gap-3"><button disabled={!valid} onClick={download}>Download runner job</button>
    <button disabled={!valid} onClick={()=>input.current?.click()}>Import runner report</button></div>
    <input hidden ref={input} type="file" accept=".json" onChange={importFile}/>
    {valid&&<RunnerReportFolder job={job} receive={report=>receive(validateRunnerReport(report,job))}/>}
    {message&&<p role="status">{message}</p>}
  </dialog></div>;
}
