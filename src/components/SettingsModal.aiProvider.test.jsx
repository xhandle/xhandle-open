import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import SettingsModal from './SettingsModal';
import {saveUserAIProviderSettings,getStoredActiveAIProvider,getStoredAIProviderApiKey} from '../lib/aiProviderConfig';
jest.mock('./generateFunctionalDecompositionFromGitHub',()=>({FileTypeSelectorModal:()=>null,GITHUB_ANALYSIS_CONTEXT_FILES_KEY:'synthetic.context.files',GITHUB_ANALYSIS_CONTEXT_TEXT_KEY:'synthetic.context.text',loadGitHubAnalysisContextFromStorage:()=>({text:'',files:[]})}));
jest.mock('../lib/localBackupService',()=>({getLocalBackupState:()=>({}),initializeLocalBackupRuntime:async()=>{},subscribeToLocalBackup:()=>()=>{}}));
jest.mock('../features/workspace-graph',()=>({listProjects:async()=>[]}));
const key='sk-ant-synthetic-provider-key-1234567890';let root,host,previousFetch,previousConfirm;
beforeEach(async()=>{global.IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();await saveUserAIProviderSettings('anthropic',key,{selectedModel:'claude-sonnet-5',selectedEffort:'high'});host=document.createElement('div');root=createRoot(host);previousFetch=global.fetch;previousConfirm=window.confirm;window.confirm=()=>true;global.fetch=jest.fn(async url=>({ok:true,json:async()=>String(url).includes('/api/claude-code/')?{state:'ready',ready:true,version:'2.1.326'}:{models:[]}}));});
afterEach(()=>{act(()=>root.unmount());global.fetch=previousFetch;window.confirm=previousConfirm;delete global.IS_REACT_ACT_ENVIRONMENT;});
const render=()=>act(async()=>root.render(<SettingsModal/>));
const click=text=>act(async()=>{const button=[...host.querySelectorAll('button')].find(b=>b.textContent===text);if(!button)throw Error('Missing '+text);button.click();});
const select=(id,value)=>act(async()=>{const e=host.querySelector('#'+id);e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));});
const input=(id,value)=>act(async()=>{const e=host.querySelector('#'+id);Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,value);e.dispatchEvent(new Event('input',{bubbles:true}));});
test('main view has one model selector and save action, with details and key editing collapsed',async()=>{
 await render();expect(host.querySelector('#ai-provider').value).toBe('anthropic');expect(host.querySelector('#ai-provider-model').value).toBe('claude-sonnet-5');expect(host.querySelector('#ai-provider-key')).toBeNull();expect(host.querySelector('#ai-custom-model')).toBeNull();
 expect([...host.querySelectorAll('details')].every(d=>!d.open)).toBe(true);expect(host.textContent).not.toContain('Saved providers');expect(host.textContent).not.toContain('encrypted to your user profile');expect([...host.querySelectorAll('button')].filter(b=>b.textContent==='Save settings')).toHaveLength(1);
});
test('model and reasoning edits are applied together by Save settings',async()=>{
 await render();await select('ai-provider-model','claude-opus-5');await select('ai-provider-effort','low');expect(localStorage.getItem('xhandle.aiProviderModel.anthropic')).toBe('claude-sonnet-5');expect(localStorage.getItem('xhandle.aiProviderEffort.anthropic')).toBe('high');
 await click('Save settings');expect(localStorage.getItem('xhandle.aiProviderModel.anthropic')).toBe('claude-opus-5');expect(localStorage.getItem('xhandle.aiProviderEffort.anthropic')).toBe('low');expect(getStoredAIProviderApiKey('anthropic')).toBe(key);
});
test('saved providers switch through the provider selector and reuse their keys',async()=>{
 await saveUserAIProviderSettings('openai','sk-synthetic-openai-key-1234567890',{selectedModel:'gpt-5.4'});await saveUserAIProviderSettings('anthropic','',{activateOnly:true,selectedModel:'claude-sonnet-5'});
 await render();await select('ai-provider','openai');expect(getStoredActiveAIProvider()).toBe('anthropic');expect(host.querySelector('#ai-provider-model').value).toBe('gpt-5.4');await click('Save settings');expect(getStoredActiveAIProvider()).toBe('openai');
});
test('custom IDs remain available on demand, and unsupported effort is automatic',async()=>{
 await render();await select('ai-provider-model','__custom__');await click('Save settings');expect(host.textContent).toContain('Enter a custom model ID.');expect(localStorage.getItem('xhandle.aiProviderModel.anthropic')).toBe('claude-sonnet-5');
 await input('ai-custom-model','claude-custom-synthetic');expect(host.querySelector('#ai-provider-effort').disabled).toBe(true);await click('Save settings');expect(localStorage.getItem('xhandle.aiProviderModel.anthropic')).toBe('claude-custom-synthetic');
});
test('invalid credentials cannot activate another provider or change its model preferences',async()=>{
 await render();await select('ai-provider','gemini');await input('ai-provider-key','invalid');await click('Save settings');expect(getStoredActiveAIProvider()).toBe('anthropic');expect(localStorage.getItem('xhandle.aiProviderModel.gemini')).toBeNull();
});
test('key replacement, cancellation and clearing remain accessible through Manage key',async()=>{
 await render();await click('Manage key');await input('ai-provider-key','sk-ant-synthetic-replacement-key-1234567890');await click('Cancel key change');await click('Save settings');expect(getStoredAIProviderApiKey('anthropic')).toBe(key);
 await click('Manage key');await input('ai-provider-key','sk-ant-synthetic-replacement-key-1234567890');await click('Save settings');expect(getStoredAIProviderApiKey('anthropic')).toContain('replacement');
 localStorage.setItem('xhandle.aiProvider.keys',JSON.stringify({claude:{apiKey:key}}));await click('Manage key');await click('Clear saved key');expect(getStoredAIProviderApiKey('anthropic')).toBe('');expect(host.querySelector('#ai-provider-key')).toBeTruthy();
});
test('refreshing the model catalog remains available inside model options',async()=>{
 await render();const before=global.fetch.mock.calls.length;await click('Refresh models');expect(global.fetch.mock.calls.length).toBeGreaterThan(before);expect(global.fetch.mock.calls.at(-1)[0]).toContain('refresh=true');
});

test('a new provider key and its model save through the single primary action',async()=>{
 await render();await select('ai-provider','gemini');await input('ai-provider-key','AIzaSyntheticProviderKey1234567890');await click('Save settings');
 expect(getStoredActiveAIProvider()).toBe('gemini');expect(getStoredAIProviderApiKey('gemini')).toBe('AIzaSyntheticProviderKey1234567890');expect(getStoredAIProviderApiKey('anthropic')).toBe(key);expect(host.querySelector('#ai-provider-key')).toBeNull();
});
test('saved custom models reopen in the on-demand custom field',async()=>{
 await saveUserAIProviderSettings('anthropic','',{activateOnly:true,selectedModel:'claude-synthetic-custom'});await render();expect(host.querySelector('#ai-provider-model').value).toBe('__custom__');expect(host.querySelector('#ai-custom-model').value).toBe('claude-synthetic-custom');
 await select('ai-provider-model','claude-sonnet-5');expect(host.querySelector('#ai-custom-model')).toBeNull();expect(localStorage.getItem('xhandle.aiProviderModel.anthropic')).toBe('claude-synthetic-custom');
});

test('the active provider can save model preferences when its credentials are managed by the backend',async()=>{
 localStorage.clear();localStorage.setItem('xhandle.aiProvider.active','anthropic');await render();await select('ai-provider-model','claude-opus-5');await select('ai-provider-effort','low');await click('Save settings');
 expect(getStoredActiveAIProvider()).toBe('anthropic');expect(localStorage.getItem('xhandle.aiProviderModel.anthropic')).toBe('claude-opus-5');expect(localStorage.getItem('xhandle.aiProviderEffort.anthropic')).toBe('low');expect(getStoredAIProviderApiKey('anthropic')).toBe('');expect(host.textContent).toContain('Model preferences saved.');
});
