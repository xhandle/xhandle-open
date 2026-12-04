import React,{useEffect,useRef,useState} from 'react';
import {openDB} from 'idb';
import {digestText} from '../code-architecture-context/codeSourceAcquisition';

const openFolders=()=>openDB('xhandle-assurance-report-folders',1,{upgrade(db){db.createObjectStore('folders');}});
async function folderRecord(key,update){
  const db=await openFolders();
  try{
    if(update===undefined)return await db.get('folders',key);
    if(update===null)await db.delete('folders',key);else await db.put('folders',update,key);
  }finally{db.close();}
}
export default function RunnerReportFolder({job,receive}){
  const [folder,setFolder]=useState(null),[status,setStatus]=useState('');
  const latest=useRef(receive);
  latest.current=receive;
  const identity=JSON.stringify([job.source,job.generation,job.baselineSha,job.owner,job.repo,job.branch,job.frequency]);
  useEffect(()=>{
    let active=true;
    setFolder(null);setStatus('');
    folderRecord(job.source).then(record=>{if(active&&record)setFolder(record);}).catch(e=>active&&setStatus(e.message));
    return ()=>{active=false;};
  },[job.source]);
  useEffect(()=>{
    if(!folder)return;
    let active=true,running=false;
    async function poll(){
      if(!active||running)return;
      running=true;
      try{
        if(await folder.queryPermission({mode:'read'})!=='granted'){
          if(active)setStatus('Reconnect the report folder to grant read access.');
          return;
        }
        const prefix=(await digestText(identity)).slice(0,16)+'-';
        const markerKey='xhandle:assurance:folder-cursor:'+identity;
        const marker=localStorage.getItem(markerKey)||'';
        const files=[];
        for await(const [name,entry] of folder.entries()){
          if(!active)return;
          if(entry.kind==='file'&&name.startsWith(prefix)&&name.endsWith('.json')&&name>marker)files.push(name);
        }
        for(const name of files.sort()){
          if(!active)return;
          const handle=await folder.getFileHandle(name);
          const report=JSON.parse(await (await handle.getFile()).text());
          if(!active)return;
          await latest.current(report);
          if(!active)return;
          localStorage.setItem(markerKey,name);
        }
        if(active)setStatus('Connected to '+folder.name+'. Reports refresh while Overview is open.');
      }catch(e){if(active)setStatus(e.message);}finally{running=false;}
    }
    poll();const timer=setInterval(poll,30000);
    return ()=>{active=false;clearInterval(timer);};
  },[folder,identity]);
  async function connect(){
    try{
      const handle=await window.showDirectoryPicker({mode:'read'});
      await folderRecord(job.source,handle);setFolder(handle);
    }catch(e){if(e.name!=='AbortError')setStatus(e.message);}
  }
  async function disconnect(){
    try{await folderRecord(job.source,null);setFolder(null);setStatus('Report folder disconnected.');}
    catch(e){setStatus(e.message);}
  }
  if(!window.showDirectoryPicker)return null;
  return <div className="mt-2"><button onClick={connect}>{folder?'Reconnect report folder':'Connect report folder'}</button>
    {folder&&<button className="ml-3" onClick={disconnect}>Disconnect</button>}
    {status&&<p role="status">{status}</p>}</div>;
}
