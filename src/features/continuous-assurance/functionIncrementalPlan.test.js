import {functionIncrementalPlan} from './functionIncrementalPlan';
const path='src/example.js';
const before=['function calculate(x) { return x + 1; }','function caller(x) { return calculate(x); }','function independent(x) { return send(x); }'].join('\n');
const rows=[{fromFile:path,from:'independent',toFile:'src/transport.js',to:'send',action:'Send',grounding:{fromSymbolGrounded:true,fromSymbolLine:3}}];
const plan=(after,extra={})=>functionIncrementalPlan({path,before,after,rows,...extra});
test('scopes a changed function and its caller, retaining independent evidence',()=>{
 const result=plan(before.replace('x + 1','x + 2'));
 expect(result.mode).toBe('functions');
 expect(result.ranges.map(r=>r.name)).toEqual(['calculate','caller']);
 expect(result.rows).toEqual(rows);
 expect(result.ranges.map(r=>before.slice(r.start,r.end))).toEqual(before.split('\n').slice(0,2));
});
test('relocates retained evidence after changed function grows',()=>{
 const result=plan(before.replace('return x + 1;','\n return x + 2;\n'));
 expect(result.rows[0].grounding.fromSymbolLine).toBe(5);
});
test.each([
 before.replace('function calculate(x)','function calculate(x,y)'),
 'import x from "other";\n'+before,
 before+'\nfunction added(){}',
 before.split('\n').slice(1).join('\n'),
 before.replace('x + 1','publish(x)'),
 before.replace('return x + 1','state = x; return x'),
 before.replace('x + 1','state.value'),
])('falls back when context, declarations or effects change',after=>expect(plan(after).mode).toBe('full-file'));
test('requires verified and unambiguous ownership',()=>{
 for(const grounding of [undefined,{fromSymbolLine:3},{fromSymbolLine:2,fromSymbolGrounded:true}]){
  expect(plan(before.replace('x + 1','x + 2'),{rows:[{...rows[0],grounding}]}).mode).toBe('full-file');
 }
});
test('does not reuse evidence for undocumented unchanged calls',()=>expect(plan(before.replace('x + 1','x + 2'),{rows:[]}).mode).toBe('full-file'));
test('preserves arrow and export syntax in the module comparison',()=>{
 const before='export const compute = x => x + 1;\nexport function other() { return 0; }';
 const result=plan(before.replace('x + 1','x + 2'),{before,rows:[]});
 expect(result.mode).toBe('functions');expect(result.ranges.map(r=>r.name)).toEqual(['compute']);
});
test('nested function changes travel with their owning function',()=>{
 const before='function outer(){ function inner(){ return 1; } return inner; }\nfunction other(){return 0;}';
 expect(plan(before.replace('return 1','return 2'),{before,rows:[]}).ranges.map(r=>r.name)).toEqual(['outer']);
});
test('module aliases and initialization cannot bypass dependent caller review',()=>{
 const before='const alias = calculate;\nfunction calculate(x) { return x+1; }\nfunction consumer(x) { return alias(x); }';
 expect(plan(before.replace('x+1','x+2'),{before,rows:[]}).mode).toBe('full-file');
});
test('large files scope only the changed helper instead of all independent functions',()=>{
 const before=['function changed(x) { return x + 1; }',...Array.from({length:2500},(_,i)=>`function helper${i}(x) { return x + ${i}; }`)].join('\n');
 const after=before.replace('return x + 1;', 'return x + 9;');
 const result=plan(after,{before,rows:[]});
 expect(result.mode).toBe('functions');expect(result.retained).toHaveLength(2500);
 expect(result.ranges.reduce((total,r)=>total+r.end-r.start,0)).toBeLessThan(100);
});
test('JSX component consumers join the changed-function closure',()=>{
 const before='function Changed() { return 1; }\nfunction Consumer() { return <Changed />; }\nfunction Unrelated() { return 0; }';
 expect(plan(before.replace('return 1','return 2'),{before,rows:[]}).ranges.map(r=>r.name)).toEqual(['Changed','Consumer']);
});
test('module-level JSX consumers require full-file review',()=>{
 const before='function Changed() { return 1; }\nfunction Unrelated() { return 0; }\nconst view = <Changed />;';
 expect(plan(before.replace('return 1','return 2'),{before,rows:[]}).mode).toBe('full-file');
});
