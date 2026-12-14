import {matchingScopeHazards,savedHazardCsciKeys,savedHazardMethod,savedHazardStatus} from './savedScopeHazards';
const groups=[{key:'a',sourceId:'source-a'},{key:'b',sourceId:'source-b'}];
const run={id:'run-a',analysisScope:{mode:'selected',csciKeys:['a']},hazardMethod:'STPA-Textbook',runState:'incomplete'};
test('selected combinations discover prior single-CSCI runs without matching unrelated CSCIs',()=>{
 expect(matchingScopeHazards([run],{id:'new-scope',mode:'selected',selected:['a','b'],groups})).toEqual([run]);
 expect(matchingScopeHazards([run],{id:'other-scope',mode:'single',selected:['b'],groups})).toEqual([]);
 expect(savedHazardMethod(run)).toBe('STPA');expect(savedHazardStatus(run)).toBe('Partial');
});
test('entire-project coverage is restricted to saved sources, legacy unknown coverage is not invented',()=>{
 expect(savedHazardCsciKeys({analysisScope:{mode:'entire',sources:[{id:'source-a'}]}},groups)).toEqual(['a']);
 expect(savedHazardCsciKeys({repoId:'source-a'},groups)).toEqual([]);
 expect(savedHazardCsciKeys({repoId:'project-hazard:["a"]'},groups)).toEqual(['a']);
 expect(savedHazardCsciKeys({repoId:'project-hazard:[broken'},groups)).toEqual([]);
 expect(savedHazardStatus({})).toBe('Saved run');
});
