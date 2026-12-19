import { TextEncoder, TextDecoder } from 'util';
import { Headers, Request } from 'node-fetch';
import { createSemanticTransport } from '../../components/generateFunctionalDecompositionFromGitHub';
import { installAIRequestAuthShim } from '../../lib/installAIRequestAuthShim';
import { ORGANIZATION_CONTEXT_HEADER } from '../../lib/organizationPromptPolicy';
import { profileExperiment } from './profileExperiment';
const { withOrganizationPromptContext } = require('../../../server/organizationPromptContext');
jest.mock('../../components/LiteSummaryDiagramReactFlowGitHub',()=>()=>null);
jest.mock('../../components/backendConfig',()=>({
  backendURL:'', ACCOUNT_ID:'synthetic', getLocalAccessToken:()=>null,
  buildAIAuthOpts:(headers={})=>({headers:{'x-ai-provider':'claude','x-ai-model':'test-model',...headers}}),
}));
jest.mock('../code-architecture-context/claudeWorkflowDispatch',()=>({
  getClaudeWorkflowDispatcher:()=>async (details,send)=>send(),
}));

test('architecture transport preserves explicit profile overrides through automatic injection',async()=>{
  const old = window.fetch;
  const originals = {Headers:global.Headers, Request:global.Request, TextEncoder:global.TextEncoder, TextDecoder:global.TextDecoder};
  Object.assign(global,{Headers,Request,TextEncoder,TextDecoder});
  const native=jest.fn(async()=>({ok:true,json:async()=>({result:'{}'}),
    headers:new Headers({'X-AI-Provider-Used':'claude','X-AI-Model-Used':'test-model'})}));
  window.fetch=native;
  try {
    localStorage.setItem('xhandle.organizationProfile',JSON.stringify({enabled:true,markdown:'---\norganization: Example\nprofile_version: 1.0\nstatus: approved\n---\n# Engineering Rules\nLabel all measurements.\n'}));
    installAIRequestAuthShim();
    const {send}=createSemanticTransport();
    for(const mode of ['off','on','default']){
      const kind='classify';
      const meta=mode==='default'?{kind}:{kind,experimentProfileHeader:profileExperiment(mode).header(kind)};
      await send('Classify',new AbortController().signal,meta);
      const [,opts]=native.mock.calls.at(-1);
      const messages=withOrganizationPromptContext([{role:'user',content:JSON.parse(opts.body).prompt}],opts.headers.get(ORGANIZATION_CONTEXT_HEADER));
      expect(messages).toHaveLength(mode==='off'?1:2);
      if(mode!=='off')expect(messages[0].content).toContain('Label all measurements.');
    }
  } finally {
    window.fetch=old;
    delete window.__xhandleAIRequestAuthShimInstalled;
    localStorage.clear();
    Object.assign(global, originals);
  }
});
jest.mock('../../components/ArchitectureReportViewer',()=>()=>null);
