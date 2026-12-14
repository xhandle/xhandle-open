import { randomUUID } from 'crypto';
import { filterCsciRows, requireCsciSelections, csciSoftwareArtifacts } from './codeCsciSources';
import { planEngineeringProject, systemRequirementDerivation } from './engineeringProjectModel';
const key = (parent,name) => JSON.stringify([parent,name]);
const a = key('Subsystem A','Shared'), b = key('Subsystem B','Shared');
const source = {projectId:'p',repoId:'r',workspaceType:'code-architecture',abstraction:'csci',csciKeys:[a,b]};
const rows = [a,b].map((scope,i) => ({traceId:`trace-${i}`,from:'Producer',to:'Consumer',architecture:{subsystem:JSON.parse(scope)[0],csci:JSON.parse(scope)[1]}}));
beforeEach(() => {
 Object.defineProperty(window,'crypto',{configurable:true,value:{randomUUID}});
 localStorage.clear();
 localStorage.setItem('xhandle.codeArchitectureProjects',JSON.stringify([{id:'p',name:'Synthetic project',repos:[{id:'r'}]}]));
 localStorage.setItem('xhandle:req-projects',JSON.stringify([{id:'f',name:'Synthetic folder',modules:[]}]));
});
test('requires explicit nonempty valid CSCI selections and rejects unavailable scopes',()=>{
 expect(()=>requireCsciSelections([{...source,csciKeys:undefined}])).toThrow(/Select at least/);
 expect(()=>requireCsciSelections([{...source,csciKeys:[]}])).toThrow(/Select at least/);
 expect(()=>requireCsciSelections([{...source,csciKeys:['bad']}])).toThrow(/Invalid/);
 expect(()=>filterCsciRows(rows,{...source,csciKeys:[key('missing','missing')]})).toThrow(/no longer/);
 expect(filterCsciRows(rows,{...source,csciKeys:[b]})).toEqual([rows[1]]);
});
test('creates one named specification per selected category and preserves scopes on fresh generation',()=>{
 const program=planEngineeringProject({name:'Synthetic engineering',system:'Synthetic system',folderId:'f',owners:[{id:'p',workspaceType:'code-architecture'}],sources:[],architectureSources:[source],artifacts:[{templateId:'system-spec'}]});
 const software=program.members.filter(member=>member.config.templateId==='software-spec');
 expect(software).toHaveLength(2);
 expect(software.map(member=>member.config.title)).toEqual(['Shared — Software Requirements','Shared — Software Requirements']);
 expect(software.map(member=>member.config.architectureSources[0].csciKeys)).toEqual([[a],[b]]);
 expect(software.every(member=>member.dependsOn.length===0)).toBe(true);
 const next=systemRequirementDerivation(program);
 expect(next.members.filter(member=>member.config.templateId==='software-spec').map(member=>member.config.architectureSources[0].csciKeys)).toEqual([[a],[b]]);
 expect(next.members.find(member=>member.config.templateId==='system-spec').dependsOn).toEqual(software.map(member=>member.id));
});
test('enumerates selected categories from a 640-category source without name-based merging',()=>{
 const csciKeys=Array.from({length:640},(_,i)=>key('Subsystem '+i,'Shared'));
 expect(csciSoftwareArtifacts([{...source,csciKeys}])).toHaveLength(640);
});

test('scoped software retains ConOps context without importing other CSCI specifications',()=>{
 const program=planEngineeringProject({name:'Synthetic engineering',system:'Synthetic',folderId:'f',owners:[{id:'p',workspaceType:'code-architecture'}],sources:[],architectureSources:[{...source,csciKeys:[a]}],artifacts:[{templateId:'conops'}]});
 const software=program.members.find(member=>member.config.templateId==='software-spec');
 software.dependsOn=[program.members.find(member=>member.config.templateId==='conops').id];
 const next=systemRequirementDerivation(program);
 expect(next.members.find(member=>member.id===software.id).dependsOn).toEqual([program.members.find(member=>member.config.templateId==='conops').id]);
 expect(next.config.csciScope).toBeUndefined();
});

test('selected CSCIs alone create their required software artifacts when optional types are cleared',()=>{
 const program=planEngineeringProject({name:'Synthetic engineering',system:'Synthetic',folderId:'f',owners:[{id:'p',workspaceType:'code-architecture'}],sources:[],architectureSources:[source],artifacts:[]});
 expect(program.members.map(member=>member.config.templateId)).toEqual(['software-spec','software-spec']);
});

test('legacy incoming interfaces retain resolved endpoint allocations after CSCI selection', () => {
 const allocationA = {subsystem:'Subsystem A', csci:'Shared'};
 const allocationB = {subsystem:'Subsystem B', csci:'Shared'};
 const incoming = {traceId:'incoming', fromFunction:'send', fromFile:'a.js', toFunction:'receive', toFile:'b.js', architecture:allocationA};
 const owner = {traceId:'owner', fromFunction:'receive', fromFile:'b.js', toFunction:'store', toFile:'b.js', architecture:allocationB};
 const selected = filterCsciRows([incoming, owner], {...source, csciKeys:[b]});
 expect(selected.map(row => row.traceId)).toEqual(['incoming','owner']);
 expect(selected[0].toArchitecture).toEqual(allocationB);
 expect(incoming.toArchitecture).toBeUndefined();
 // Re-filtering a saved projection must preserve its established allocation.
 expect(filterCsciRows(selected, {...source,csciKeys:[b]})).toEqual(selected);
});
