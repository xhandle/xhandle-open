import {runCodeArchitectureHazardAnalysis} from './codeArchitectureHazardRunner';
import {runFastCodeArchitectureHazardAnalysis} from './fastHazardRunner';
jest.mock('./fastHazardRunner',()=>({runFastCodeArchitectureHazardAnalysis:jest.fn(async options=>options)}));
jest.mock('../../lib/claudeCodeConnection',()=>({isClaudeCodeEnabled:()=>false}));

beforeEach(()=>runFastCodeArchitectureHazardAnalysis.mockImplementation(async options=>options));

test('production dispatch routes large counts and evidence-heavy small scopes to bounded analysis',async()=>{
 for(const options of [
  {cbaRows:Array.from({length:600},()=>({from:'Synthetic controller'}))},
  {cbaRows:Array.from({length:600},()=>({from:'Synthetic controller'})),boundedPipeline:false},
  {cbaRows:[{codeEvidence:{files:[{filePath:'synthetic.js',content:'x'.repeat(1300000)}]}}]},
  {cbaRows:[{}],operationalContexts:[{id:'synthetic',scenario:'x'.repeat(1300000)}]},
  {cbaRows:[],previousRun:{__xhandleOrdinalHazard:{}}},
 ])expect((await runCodeArchitectureHazardAnalysis(options)).boundedPipeline).toEqual({cliReview:false});
 const small=await runCodeArchitectureHazardAnalysis({cbaRows:[{from:'Synthetic controller'}]});
 expect(small.boundedPipeline).toBeUndefined();
});
test('dispatch cancellation prevents generation',async()=>{
 runFastCodeArchitectureHazardAnalysis.mockClear();
 const controller=new AbortController();controller.abort();
 await expect(runCodeArchitectureHazardAnalysis({cbaRows:[{}],signal:controller.signal})).rejects.toHaveProperty('name','AbortError');
 expect(runFastCodeArchitectureHazardAnalysis).not.toHaveBeenCalled();
});


test('saved partial artifacts select bounded recovery even for small tables and paged discovery',async()=>{
 const partial={runState:'incomplete',validatedAssessments:3};
 for(const previousRun of [partial,{runState:'complete',pendingAttempt:partial},{...partial,__xhandlePagedHazard:{pending:false,partialMetadata:{}}},{runState:'complete',__xhandlePagedHazard:{pending:true,partialMetadata:partial}},{pendingAttempt:{__xhandleOrdinalHazard:{}}}])
  expect((await runCodeArchitectureHazardAnalysis({cbaRows:[{}],previousRun})).boundedPipeline).toEqual({cliReview:false});
 expect((await runCodeArchitectureHazardAnalysis({cbaRows:[{}],previousRun:partial,regenerate:true})).boundedPipeline).toBeUndefined();
});
