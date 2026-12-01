import {useEffect,useRef,useState} from 'react';
import {isClaudeCodeEnabled,CLAUDE_CODE_CHANGED_EVENT} from '../../lib/claudeCodeConnection';
export default function useAutomaticStpaReview({run,isRunning,onContinue,enabled=true}){
 const current=useRef(onContinue);current.current=onContinue;
 const [revision,setRevision]=useState(0);
 useEffect(()=>{const changed=()=>setRevision(n=>n+1);window.addEventListener(CLAUDE_CODE_CHANGED_EVENT,changed);window.addEventListener('online',changed);return()=>{window.removeEventListener(CLAUDE_CODE_CHANGED_EVENT,changed);window.removeEventListener('online',changed);};},[]);
 useEffect(()=>{
  if(!enabled||isRunning||run?.runState!=='reviewing'||!isClaudeCodeEnabled())return;
  const delay=Math.max(250,(run.reviewRetryAt||0)-Date.now());
  const timer=setTimeout(()=>current.current?.(),delay);return()=>clearTimeout(timer);
 },[run?.id,run?.updatedAt,run?.runState,run?.reviewRetryAt,isRunning,enabled,revision]);
}
