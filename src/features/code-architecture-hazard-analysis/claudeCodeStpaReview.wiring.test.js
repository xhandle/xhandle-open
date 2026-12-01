import {runCodeArchitectureHazardAnalysis} from './codeArchitectureHazardRunner';
import {runFastCodeArchitectureHazardAnalysis} from './fastHazardRunner';
import {reviewCompletedStpaRun} from './claudeCodeStpaReview';
jest.mock('./fastHazardRunner',()=>({runFastCodeArchitectureHazardAnalysis:jest.fn(async options=>options.prepareCompletedRun?options.prepareCompletedRun({id:'generated'}):{id:'generated'})}));
jest.mock('./claudeCodeStpaReview',()=>({prepareStpaCliReview:jest.fn(run=>({...run,runState:'reviewing'})),reviewCompletedStpaRun:jest.fn(async run=>({...run,runState:'complete',reviewed:true}))}));
jest.mock('./codeArchitectureHazardUtils',()=>({...jest.requireActual('./codeArchitectureHazardUtils'),isCodeArchitectureHazardAnalysisStale:()=>false}));
beforeEach(()=>{localStorage.clear();jest.clearAllMocks();
 runFastCodeArchitectureHazardAnalysis.mockImplementation(async options=>options.prepareCompletedRun?options.prepareCompletedRun({id:'generated'}):{id:'generated'});
 require('./claudeCodeStpaReview').prepareStpaCliReview.mockImplementation(run=>({...run,runState:'reviewing'}));
 reviewCompletedStpaRun.mockImplementation(async run=>({...run,runState:'complete',reviewed:true}));
});
test('disabled CLI and non-STPA methods use the unchanged API pipeline',async()=>{
 await runCodeArchitectureHazardAnalysis({method:'STPA-Textbook'});expect(reviewCompletedStpaRun).not.toHaveBeenCalled();expect(runFastCodeArchitectureHazardAnalysis.mock.calls[0][0].prepareCompletedRun).toBeUndefined();
 localStorage.setItem('xhandle.claudeCode.enabled','true');await runCodeArchitectureHazardAnalysis({method:'HARA'});expect(reviewCompletedStpaRun).not.toHaveBeenCalled();
});
test('enabled STPA generation is followed automatically by review, with no provider override',async()=>{
 localStorage.setItem('xhandle.claudeCode.enabled','true');const result=await runCodeArchitectureHazardAnalysis({method:'STPA-Textbook',projectId:'synthetic'});
 expect(result.reviewed).toBe(true);expect(runFastCodeArchitectureHazardAnalysis.mock.calls[0][0].provider).toBeUndefined();expect(reviewCompletedStpaRun.mock.calls[0][0].runState).toBe('reviewing');
});
test('pending review resumes its saved dataset without invoking API generation',async()=>{
 localStorage.setItem('xhandle.claudeCode.enabled','true');const previousRun={id:'saved',runState:'reviewing',hazardMethod:'STPA-Textbook'};await runCodeArchitectureHazardAnalysis({method:'STPA-Textbook',previousRun});expect(runFastCodeArchitectureHazardAnalysis).not.toHaveBeenCalled();expect(reviewCompletedStpaRun.mock.calls[0][0]).toBe(previousRun);
});
