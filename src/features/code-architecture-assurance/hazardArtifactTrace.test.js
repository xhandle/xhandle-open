import {resolveHazardArtifactTrace} from './hazardArtifactTrace';
import {getCodeArchitectureHazardRunById} from '../code-architecture-hazard-analysis/codeArchitectureHazardStore';
import requestHazardRows from '../code-architecture-hazard-analysis/requestHazardRows';
jest.mock('../code-architecture-hazard-analysis/codeArchitectureHazardStore',()=>({getCodeArchitectureHazardRunById:jest.fn()}));
jest.mock('../code-architecture-hazard-analysis/requestHazardRows',()=>jest.fn());
const current={id:'new-run',projectId:'synthetic-project'},prior={id:'saved-source',projectId:'synthetic-project'};
beforeEach(()=>{jest.clearAllMocks();getCodeArchitectureHazardRunById.mockResolvedValue(prior);requestHazardRows.mockResolvedValue({rows:[['synthetic assessment']]});});
test('requirement trace opens its saved source run, not an ordinal in a replacement run',async()=>{
 expect(await resolveHazardArtifactTrace({value:'HZ-000257',row:{hazardAnalysisRunId:prior.id},current,projectId:current.projectId})).toEqual({run:prior,ordinal:256});
 expect(getCodeArchitectureHazardRunById).toHaveBeenCalledWith(prior.id,{paged:true});expect(requestHazardRows).toHaveBeenCalledWith(prior,{offset:256,limit:1,raw:true,signal:undefined});
});
test('missing or foreign source links never navigate the active replacement',async()=>{
 getCodeArchitectureHazardRunById.mockResolvedValue({...prior,projectId:'different-synthetic-project'});
 await expect(resolveHazardArtifactTrace({value:'HZ-1',row:{hazardAnalysisRunId:prior.id},current,projectId:current.projectId})).rejects.toThrow('active project');expect(requestHazardRows).not.toHaveBeenCalled();
 getCodeArchitectureHazardRunById.mockResolvedValue(prior);requestHazardRows.mockResolvedValue({rows:[]});await expect(resolveHazardArtifactTrace({value:'HZ-1',row:{hazardAnalysisRunId:prior.id},current,projectId:current.projectId})).rejects.toThrow('missing');
});
