import {buildAuthOpts} from './api/backendConfig';
export const CLAUDE_CODE_ENABLED_KEY='xhandle.claudeCode.enabled';
export const CLAUDE_CODE_CHANGED_EVENT='xhandle:claude-code-changed';
export function isClaudeCodeEnabled(){try{return localStorage.getItem(CLAUDE_CODE_ENABLED_KEY)==='true';}catch{return false;}}
export function setClaudeCodeEnabled(enabled){
 localStorage.setItem(CLAUDE_CODE_ENABLED_KEY,enabled===true?'true':'false');
 window.dispatchEvent(new CustomEvent(CLAUDE_CODE_CHANGED_EVENT,{detail:{enabled:enabled===true}}));
}
export async function checkClaudeCodeConnection({backendURL='',signal}={}){
 const base=String(backendURL).replace(/\/$/,'');
 const response=await fetch(`${base}/api/claude-code/status?refresh=1`,{...buildAuthOpts(),signal});
 const result=await response.json().catch(()=>({}));
 if(!response.ok)throw Error(response.status===403?'Claude Code requires a local xHandle backend.':'Unable to check the Claude Code connection.');
 const states=['ready','not_installed','authentication_required','incompatible','unavailable'];
 if(!states.includes(result.state)||result.ready!==(result.state==='ready'))throw Error('Invalid Claude Code connection response.');
 return {state:result.state,ready:result.ready,...(typeof result.version==='string'?{version:result.version}:{}),...(result.reason==='timeout'?{reason:'timeout'}:{})};
}
export function claudeCodeConnectionMessage(status){
 return {ready:'Claude Code is installed and signed in.',not_installed:'Install Claude Code on the computer running the xHandle backend.',authentication_required:'Run claude auth login in a terminal on the backend computer, then check again.',incompatible:'Update Claude Code on the backend computer, then check again.',unavailable:status?.reason==='timeout'?'The Claude Code connection check timed out. Try again.':'Claude Code is unavailable. Check the local installation and try again.'}[status?.state]||'Check the connection to detect your installed Claude Code CLI.';
}
