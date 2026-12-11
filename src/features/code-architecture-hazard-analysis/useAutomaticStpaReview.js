import {useEffect,useRef,useState} from 'react';
import {isClaudeCodeEnabled,CLAUDE_CODE_CHANGED_EVENT} from '../../lib/claudeCodeConnection';
// Keep stop intent separate from saved analysis data, including across app restarts.
const pausedScopes=new Set();
const pauseKey=scope=>`xhandle.hazard.automaticReviewPaused:${scope}`;
export function pauseAutomaticStpaReview(scope){
 pausedScopes.add(scope);
 try{localStorage.setItem(pauseKey(scope),'true');}catch{}
}
export function resumeAutomaticStpaReview(scope){
 pausedScopes.delete(scope);
 try{localStorage.removeItem(pauseKey(scope));}catch{}
}
function isPaused(scope){
 if(pausedScopes.has(scope))return true;
 try{return localStorage.getItem(pauseKey(scope))==='true';}catch{return false;}
}
export default function useAutomaticStpaReview({run,isRunning,onContinue,enabled=true,scope=run?.id}){
 const current=useRef(onContinue);current.current=onContinue;
 const [revision,setRevision]=useState(0);
 useEffect(()=>{const changed=()=>setRevision(n=>n+1);window.addEventListener(CLAUDE_CODE_CHANGED_EVENT,changed);window.addEventListener('online',changed);return()=>{window.removeEventListener(CLAUDE_CODE_CHANGED_EVENT,changed);window.removeEventListener('online',changed);};},[]);
 useEffect(()=>{
  if(!enabled||isRunning||run?.runState!=='reviewing'||!run?.postProcessingReview||run.postProcessingReview.status==='complete'||isPaused(scope)||!isClaudeCodeEnabled())return;
  const delay=Math.max(250,(run.reviewRetryAt||0)-Date.now());
  const timer=setTimeout(()=>{if(!isPaused(scope)&&isClaudeCodeEnabled())current.current?.();},delay);return()=>clearTimeout(timer);
 },[run?.id,run?.updatedAt,run?.runState,run?.reviewRetryAt,run?.postProcessingReview,isRunning,enabled,revision,scope]);
}
