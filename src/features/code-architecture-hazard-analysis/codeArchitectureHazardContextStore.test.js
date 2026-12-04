const {
  clearCodeArchitectureHazardContexts,
  loadCodeArchitectureHazardContexts,
  saveCodeArchitectureHazardContexts,
} = require("./codeArchitectureHazardContextStore");

describe("code architecture hazard context store", () => {
  beforeEach(() => localStorage.clear());

  it("persists normalized contexts in a shared project catalog", () => {
    const contexts = [
      { id: "normal", scenario: " Nominal route ", mode: " Automatic ", conditions: "Dry", assumptions: "Healthy" },
      { id: "invalid", scenario: "Missing mode", mode: "" },
    ];

    const saved = saveCodeArchitectureHazardContexts({ projectId: "project-a", repoId: "repo-a", contexts });

    expect(saved).toEqual([{
      id: "normal",
      scenario: "Nominal route",
      mode: "Automatic",
      conditions: "Dry",
      assumptions: "Healthy",
    }]);
    expect(loadCodeArchitectureHazardContexts({ projectId: "project-a", repoId: "repo-a" })).toEqual(saved);
    expect(loadCodeArchitectureHazardContexts({ projectId: "project-a", repoId: "repo-b" })).toEqual(saved);
    expect(loadCodeArchitectureHazardContexts({projectId:"project-b"})).toEqual([]);
  });

  it("clears only the requested project catalog", () => {
    const contexts = [{ id: "normal", scenario: "Nominal route", mode: "Automatic" }];
    saveCodeArchitectureHazardContexts({ projectId: "project-a", repoId: "repo-a", contexts });
    saveCodeArchitectureHazardContexts({ projectId: "project-b", repoId: "repo-b", contexts });

    clearCodeArchitectureHazardContexts({ projectId: "project-a", repoId: "repo-a" });

    expect(loadCodeArchitectureHazardContexts({ projectId: "project-a", repoId: "repo-a" })).toEqual([]);
    expect(loadCodeArchitectureHazardContexts({ projectId: "project-b", repoId: "repo-b" })).toHaveLength(1);
  });
});

it('merges legacy catalogs without losing conflicting scenarios and keeps an explicit empty catalog authoritative',()=>{
 localStorage.clear();
 const key=repo=>`xhandle:code-architecture-hazard-contexts:v1:project:${repo}`;
 const first={id:'normal',scenario:'Normal operation',mode:'Automatic'};
 localStorage.setItem(key('one'),JSON.stringify([first]));
 localStorage.setItem(key('two'),JSON.stringify([{...first,scenario:'Degraded operation'}]));
 const contexts=loadCodeArchitectureHazardContexts({projectId:'project'});
 expect(contexts).toHaveLength(2);expect(new Set(contexts.map(item=>item.id)).size).toBe(2);
 expect(loadCodeArchitectureHazardContexts({projectId:'project'})).toEqual(contexts);
 saveCodeArchitectureHazardContexts({projectId:'project',contexts});
 clearCodeArchitectureHazardContexts({projectId:'project'});
 expect(loadCodeArchitectureHazardContexts({projectId:'project'})).toEqual([]);
 expect(localStorage.getItem(key('one'))).not.toBeNull();
});
it('surfaces a corrupt legacy catalog rather than silently overwriting it',()=>{
 localStorage.clear();localStorage.setItem('xhandle:code-architecture-hazard-contexts:v1:project:one','{');
 expect(()=>loadCodeArchitectureHazardContexts({projectId:'project'})).toThrow('could not be read');
});
it('recovers cleared scenarios without replacing later project edits',()=>{
 const {mergeRecoveredProjectScenarios}=require('./codeArchitectureHazardContextStore');
 const current=[{id:'scenario',scenario:'Updated operation',mode:'Automatic'}];
 const recovered=[{id:'scenario',scenario:'Original operation',mode:'Automatic'}];
 const merged=mergeRecoveredProjectScenarios(current,recovered);
 expect(merged).toHaveLength(2);expect(merged[0]).toMatchObject(current[0]);
 expect(merged[1].id).not.toBe(current[0].id);
 expect(mergeRecoveredProjectScenarios(merged,recovered)).toEqual(merged);
});
