import {openDB} from 'idb';

// Keep only interrupted work. Each write clones one part, never the full report.
export async function openScenarioResume(scope) {
  const db=await openDB('xhandle-scenario-resume',1,{
    upgrade(database) { database.createObjectStore('parts').createIndex('expires','expires'); },
  });
  const store='parts';
  const expired=await db.getAllKeysFromIndex(store,'expires',IDBKeyRange.upperBound(Date.now()));
  await Promise.all(expired.map(key=>db.delete(store,key)));
  const range=IDBKeyRange.bound([scope,-1],[scope,Number.MAX_SAFE_INTEGER]);
  return {
    read:async index=>(await db.get(store,[scope,index]))?.value,
    write:(index,value)=>db.put(store,{value,expires:Date.now()+86400000},[scope,index]),
    clear:()=>db.delete(store,range),
    close:()=>db.close(),
  };
}
