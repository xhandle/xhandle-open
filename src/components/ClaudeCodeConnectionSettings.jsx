import React,{useCallback,useEffect,useRef,useState} from 'react';
import {isClaudeCodeEnabled,setClaudeCodeEnabled,checkClaudeCodeConnection,claudeCodeConnectionMessage,CLAUDE_CODE_CHANGED_EVENT,CLAUDE_CODE_ENABLED_KEY} from '../lib/claudeCodeConnection';
export default function ClaudeCodeConnectionSettings({backendURL}){
 const [enabled,setEnabled]=useState(isClaudeCodeEnabled),[status,setStatus]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const request=useRef(null);
 const check=useCallback(async(enable=false)=>{
  request.current?.abort();const controller=new AbortController();request.current=controller;setBusy(true);setError('');
  try{const next=await checkClaudeCodeConnection({backendURL,signal:controller.signal});
   if(controller.signal.aborted)return;setStatus(next);
   if(enable){setClaudeCodeEnabled(next.ready);setEnabled(next.ready);}
  }catch(e){if(!controller.signal.aborted){setError(e.message);if(enable){setClaudeCodeEnabled(false);setEnabled(false);}}}
  finally{if(!controller.signal.aborted)setBusy(false);}
 },[backendURL]);
 useEffect(()=>{if(isClaudeCodeEnabled())check();return()=>request.current?.abort();},[check]);
 useEffect(()=>{const update=()=>{const next=isClaudeCodeEnabled();if(!next){request.current?.abort();setBusy(false);}setEnabled(next);},storage=e=>{if(e.key===CLAUDE_CODE_ENABLED_KEY)update();};window.addEventListener(CLAUDE_CODE_CHANGED_EVENT,update);window.addEventListener('storage',storage);return()=>{window.removeEventListener(CLAUDE_CODE_CHANGED_EVENT,update);window.removeEventListener('storage',storage);};},[]);
 const needsSetup = status && !status.ready;
 return <fieldset className="space-y-2 rounded-xl border border-gray-200 p-4">
 <div className="flex flex-wrap items-center justify-between gap-3">
   <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={enabled} onChange={e=>{const next=e.target.checked;setEnabled(next);if(next)check(true);else{request.current?.abort();setBusy(false);setClaudeCodeEnabled(false);}}}/>Enable Claude Code CLI</label>
   <button type="button" aria-label="Check CLI connection" disabled={busy} onClick={()=>check()} className="rounded border px-3 py-1 text-xs disabled:opacity-50">Check connection</button>
 </div>
 <p role="status" className="text-xs text-gray-500">{busy?'Checking Claude Code…':error|| (status ? claudeCodeConnectionMessage(status) : 'Optional connection. Your API model stays active.')}{!busy&&status?.version?` Version ${status.version}.`:''}</p>
 <p className="text-xs text-gray-500">When enabled, completed Code-Based Architecture STPA analyses are reviewed and corrected automatically before final results appear. Your selected API model generates the analysis.</p>
 <details className="text-xs text-gray-500" open={needsSetup || undefined}>
   <summary className="cursor-pointer">Setup & sign-in</summary>
   <p className="mt-2">On the computer running xHandle, <a href="https://code.claude.com/docs/en/setup" target="_blank" rel="noreferrer" className="underline">install Claude Code</a> and run <code>claude auth login</code>. The toggle saves automatically and keeps your API settings active.</p>
 </details>
 </fieldset>;
}
