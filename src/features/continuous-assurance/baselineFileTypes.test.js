import 'fake-indexeddb/auto';
import {baselineFileTypes,architectureFileType} from './baselineFileTypes';
import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {putRawRecord} from '../code-architecture-storage/chunkedRecord';
global.structuredClone=value=>require('v8').deserialize(require('v8').serialize(value));
test('file types follow baseline selection, including extensionless and special files',()=>{
  expect(['a.JSX','src/Dockerfile','src/CMakeLists.txt','script'].map(architectureFileType)).toEqual(['.jsx','dockerfile','cmakelists.txt','(no extension)']);
});
test.each([
  [{sourceFileTypes:['.js','.tsx']},['.js','.tsx'],'baseline-selected-file-types'],
  [{selectionManifest:[{path:'selected.py',disposition:'analyzed'},{path:'bounded.cpp',disposition:'skipped-limit'},{path:'other.js',disposition:'not-selected'}]},['.cpp','.py'],'baseline-analysis-manifests'],
  [{inputManifest:[{path:'selected.jsx'}]},['.jsx'],'baseline-analysis-manifests'],
  [null,['.py'],'baseline-owned-relationships'],
])('recovers original baseline types without adopting outside references',async(run,types,method)=>{
  const db=await openCbaIndexedDB(),scope='cba:synthetic:types-'+method+types.join('');
  try{
    await putRawRecord(db,STORE,scope+':assurance:original-source-checkpoint',{run,rows:[{fromFile:'owned.py',toFile:'external.rb'}]});
    await putRawRecord(db,STORE,scope,[{fromFile:'later.js'}]);
    expect(await baselineFileTypes(scope)).toEqual({types,method});
  }finally{db.close();}
});
