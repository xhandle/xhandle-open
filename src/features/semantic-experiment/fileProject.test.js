import {fileProject} from './fileProject';
import {serialize} from './catalog';
import {restoreFunctionalCsvSnapshot, buildFunctionalModelRows} from '../code-architecture-context/functionalModel';

const path=['System','Processing','Sampling'];
const csv=serialize([['e','a','b','Needs Review','review','uncertain','data','Collect','Acquire samples',
  'Send samples','Transfer','Filter','Remove noise',...path,...path,'1','t']]);
const report={
  roles:[{key:'x',name:'Collect',path,callers:[1]},{key:'y',name:'Filter',path,callers:[2,3]}],
  callers:[[1,'input/worker.cpp'],[2,'processing/worker.cpp'],[3,'processing/worker.hpp']],
  ledger:[{trace:'t',evidence:{fromFile:'input/worker.cpp',fromSymbol:'read',to:'filter'}}],
  edges:[{from:'x',to:'y',refs:[1],action:'Send samples'}],
};
test('physical endpoint identities, file groups and symbols stay separate from responsibilities',()=>{
  const {rows}=fileProject(csv,report,[{ref:1,targets:[2]}]);
  expect(rows[0]).toMatchObject({from:'read',to:'filter',fromArchitecture:{csu:'input/worker.cpp'},
    toArchitecture:{csu:'processing/worker.cpp'}});
  expect(rows[0].fromNodeId).not.toBe('a');
  const [functional]=buildFunctionalModelRows(restoreFunctionalCsvSnapshot(rows));
  expect(functional).toMatchObject({traceId:'e',from:'Collect',to:'Filter',fromNodeId:'a',toNodeId:'b',
    functionalModel:{sourceTraceIds:['t']}});
});
test('ambiguous and external endpoints do not borrow the caller file',()=>{
  expect(fileProject(csv,report).rows[0].toArchitecture.csu).toBe('Multiple candidate files');
  const external={...report,roles:[report.roles[0],{...report.roles[1],callers:[],path:['External',...path.slice(1)]}]};
  expect(fileProject(csv.replace('"System","Processing","Sampling","1"','"External","Processing","Sampling","1"'),external)
    .rows[0]).toMatchObject({toFile:'',toArchitecture:{csu:'External interface'}});
});
test('rejects mismatched ledger evidence',()=>{
  expect(()=>fileProject(csv,{...report,ledger:[{...report.ledger[0],trace:'unrelated'}]})).toThrow(/mismatch/);
});
