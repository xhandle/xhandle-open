import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {rawRecord,readRecordProperty,iterateRecordArray} from '../code-architecture-storage/chunkedRecord';

const special = new Set(['dockerfile','makefile','cmakelists.txt','jenkinsfile']);
export function architectureFileType(path) {
  const name = String(path || '').split('/').pop().toLowerCase();
  if (special.has(name)) return name;
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '(no extension)' : name.slice(dot);
}

export async function baselineFileTypes(scope,signal) {
  const db=await openCbaIndexedDB();
  try {
    const checkpoint=await rawRecord(db,STORE,scope+':assurance:original-source-checkpoint',{signal});
    const run=checkpoint?.run || await rawRecord(db,STORE,scope+':run',{signal});
    const selected=run && await readRecordProperty(db,STORE,run,'sourceFileTypes',{signal});
    if(Array.isArray(selected))return {types:[...new Set(selected.map(type=>String(type).toLowerCase()))].sort(),method:'baseline-selected-file-types'};
    const types=new Set();
    const selection=run && await readRecordProperty(db,STORE,run,'selectionManifest',{signal});
    if(Array.isArray(selection))for(const file of selection)if(['analyzed','skipped-limit'].includes(file.disposition))types.add(architectureFileType(file.path));
    const manifest=run && await readRecordProperty(db,STORE,run,'inputManifest',{signal});
    if(Array.isArray(manifest))for(const file of manifest)if(file.path)types.add(architectureFileType(file.path));
    if(types.size)return {types:[...types].sort(),method:'baseline-analysis-manifests'};
    // Legacy imports may lack a run manifest. Owned relationships establish
    // analyzed types; external targets do not establish baseline selection.
    const rows=checkpoint?.rows || await rawRecord(db,STORE,scope,{signal});
    for await(const batch of iterateRecordArray(db,STORE,rows,{signal}))for(const row of batch)if(row.fromFile)types.add(architectureFileType(row.fromFile));
    return {types:[...types].sort(),method:types.size?'baseline-owned-relationships':'baseline-scope-unavailable'};
  } finally {db.close();}
}
