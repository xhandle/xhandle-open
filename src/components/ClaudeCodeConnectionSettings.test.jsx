import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import ClaudeCodeConnectionSettings from './ClaudeCodeConnectionSettings';
import {isClaudeCodeEnabled,CLAUDE_CODE_ENABLED_KEY} from '../lib/claudeCodeConnection';
import {buildAIAuthOpts} from '../lib/api/backendConfig';
import {saveUserAIProviderSettings} from '../lib/aiProviderConfig';
let host,root,originalFetch;
beforeEach(async()=>{global.IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();await saveUserAIProviderSettings('anthropic','sk-ant-synthetic-key-1234567890',{selectedModel:'claude-sonnet-5',selectedEffort:'high'});host=document.createElement('div');root=createRoot(host);originalFetch=global.fetch;global.fetch=jest.fn(async()=>({ok:true,json:async()=>({state:'ready',ready:true,version:'2.1.326'})}));});
afterEach(()=>{act(()=>root.unmount());global.fetch=originalFetch;delete global.IS_REACT_ACT_ENVIRONMENT;});
const render=()=>act(async()=>root.render(<ClaudeCodeConnectionSettings backendURL="http://localhost:5001"/>));
const toggle=()=>act(async()=>host.querySelector('input').click());
test('disabled CLI is opt-in; enabling and disabling preserve API provider, credentials, model and effort',async()=>{
 const before=buildAIAuthOpts().headers;await render();expect(global.fetch).not.toHaveBeenCalled();expect(isClaudeCodeEnabled()).toBe(false);
 await toggle();expect(isClaudeCodeEnabled()).toBe(true);expect(host.textContent).toContain('installed and signed in');expect(buildAIAuthOpts().headers).toEqual(before);
 const options=global.fetch.mock.calls[0][1];expect(options.headers['x-ai-api-key']).toBeUndefined();expect(options.headers['x-ai-provider']).toBeUndefined();
 await toggle();expect(isClaudeCodeEnabled()).toBe(false);expect(global.fetch).toHaveBeenCalledTimes(1);expect(buildAIAuthOpts().headers).toEqual(before);
});
test('enabled preference survives remount and connection checks do not switch the active API',async()=>{
 localStorage.setItem(CLAUDE_CODE_ENABLED_KEY,'true');await render();expect(host.querySelector('input').checked).toBe(true);expect(global.fetch).toHaveBeenCalledTimes(1);expect(localStorage.getItem('xhandle.aiProvider.active')).toBe('anthropic');
});
test('missing authentication does not enable the CLI or alter API settings',async()=>{
 const before=buildAIAuthOpts().headers;global.fetch.mockResolvedValue({ok:true,json:async()=>({state:'authentication_required',ready:false})});await render();await toggle();expect(isClaudeCodeEnabled()).toBe(false);expect(host.textContent).toContain('claude auth login');expect(buildAIAuthOpts().headers).toEqual(before);
});
test('disabling while a check is pending prevents the late response from enabling it again',async()=>{
 let complete;global.fetch.mockImplementation(()=>new Promise(resolve=>{complete=resolve;}));await render();act(()=>host.querySelector('input').click());expect(host.querySelector('input').checked).toBe(true);await toggle();await act(async()=>complete({ok:true,json:async()=>({state:'ready',ready:true})}));expect(isClaudeCodeEnabled()).toBe(false);expect(host.querySelector('input').checked).toBe(false);
});
