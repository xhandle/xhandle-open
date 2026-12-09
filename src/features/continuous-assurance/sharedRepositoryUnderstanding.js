import {openCbaIndexedDB,XHANDLE_IDB_CBA_STORE as STORE} from '../code-architecture-assurance/codeArchitectureStorage';
import {rawRecord,putRawRecord} from '../code-architecture-storage/chunkedRecord';
import {digestText} from '../code-architecture-context/codeSourceAcquisition';

// Share only repository-wide understanding. File boundary evidence stays in each
// extraction prompt and must never become the cached repository-wide context.
export async function sharedRepositoryUnderstanding({scope,snapshot,repoContext,userContext,settings,signal,derive}) {
  const input=JSON.stringify([1,snapshot,repoContext,userContext,settings]);
  const key=scope+':assurance:repository-understanding:'+await digestText(input);
  const db=await openCbaIndexedDB();
  try {
    const saved=await rawRecord(db,STORE,key,{signal});
    if(saved?.input===input && typeof saved.text==='string' && saved.text.trim())return saved.text;
    const text=await derive();
    if(signal?.aborted)throw new DOMException('Analysis cancelled.','AbortError');
    if(typeof text==='string' && text.trim())await putRawRecord(db,STORE,key,{input,text});
    return text;
  }finally{db.close();}
}
