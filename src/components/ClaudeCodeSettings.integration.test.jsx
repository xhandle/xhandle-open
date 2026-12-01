import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import SettingsModal from './SettingsModal';
import {saveUserAIProviderSettings,getStoredActiveAIProvider} from '../lib/aiProviderConfig';
jest.mock('./generateFunctionalDecompositionFromGitHub',()=>({FileTypeSelectorModal:()=>null,GITHUB_ANALYSIS_CONTEXT_FILES_KEY:'synthetic.context.files',GITHUB_ANALYSIS_CONTEXT_TEXT_KEY:'synthetic.context.text',loadGitHubAnalysisContextFromStorage:()=>({text:'',files:[]})}));
jest.mock('../lib/localBackupService',()=>({getLocalBackupState:()=>({}),initializeLocalBackupRuntime:async()=>{},subscribeToLocalBackup:()=>()=>{}}));
jest.mock('../features/workspace-graph',()=>({listProjects:async()=>[]}));
test('AI Provider settings exposes a separate CLI toggle and retains the selected API model',async()=>{
 global.IS_REACT_ACT_ENVIRONMENT=true;localStorage.clear();await saveUserAIProviderSettings('anthropic','sk-ant-synthetic-key-1234567890',{selectedModel:'claude-sonnet-5',selectedEffort:'high'});
 const prior=global.fetch;global.fetch=jest.fn(async url=>({ok:true,json:async()=>String(url).includes('/api/claude-code/')?{state:'ready',ready:true,version:'2.1.326'}:{models:[]}}));
 const host=document.createElement('div'),root=createRoot(host);
 try{await act(async()=>root.render(<SettingsModal/>));expect(host.textContent).toContain('Enable Claude Code CLI');const checkbox=[...host.querySelectorAll('input')].find(e=>e.type==='checkbox'&&e.parentElement.textContent.includes('Enable Claude Code CLI'));expect(checkbox).toBeTruthy();
 const before={provider:getStoredActiveAIProvider(),model:localStorage.getItem('xhandle.aiProviderModel.anthropic'),effort:localStorage.getItem('xhandle.aiProviderEffort.anthropic')};await act(async()=>checkbox.click());expect(localStorage.getItem('xhandle.claudeCode.enabled')).toBe('true');expect(getStoredActiveAIProvider()).toBe(before.provider);expect(localStorage.getItem('xhandle.aiProviderModel.anthropic')).toBe(before.model);expect(localStorage.getItem('xhandle.aiProviderEffort.anthropic')).toBe(before.effort);
 }finally{act(()=>root.unmount());global.fetch=prior;delete global.IS_REACT_ACT_ENVIRONMENT;}
});
