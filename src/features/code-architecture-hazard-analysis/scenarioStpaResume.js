import {openDB} from 'idb';

// Keep only interrupted work. Each write clones one part, never the full report.
export async function openScenarioResume(identity) {
  const db=await openDB('xhandle-scenario-resume',1,{
    upgrade(database) { database.createObjectStore('parts').createIndex('expires','expires'); },
  });
  const store='parts';
  const expired=await db.getAllKeysFromIndex(store,'expires',IDBKeyRange.upperBound(Date.now()));
  await Promise.all(expired.map(key=>db.delete(store,key)));
  // The final key field is the original request count. Look up the plan
  // before partitioning so pre-limit checkpoints retain their exact layout.
  const prefix=JSON.stringify(identity).slice(0,-1)+',';
  let scope;
  const bind=count=>{scope=JSON.stringify([...identity,count]);};
  return {
    bind,
    async previousPlan() {
      const key=await db.getKey(store,IDBKeyRange.bound([prefix],[prefix+'\uffff']));
      if (!key || key[1]!==-1) return;
      const count=JSON.parse(key[0]).at(-1);
      if (!Number.isSafeInteger(count) || count<1) return;
      return {count,plan:(await db.get(store,key))?.value};
    },
    readSection:async (index,key)=>(await db.get(store,[scope,index,key]))?.value,
    writeSection:(index,key,value)=>db.put(store,{value,expires:Date.now()+86400000},[scope,index,key]),
    clearSections:index=>db.delete(store,IDBKeyRange.bound([scope,index,''],[scope,index,'\uffff'])),
    read:async index=>(await db.get(store,[scope,index]))?.value,
    write:(index,value)=>db.put(store,{value,expires:Date.now()+86400000},[scope,index]),
    clear:()=>db.delete(store,IDBKeyRange.bound([scope,-1],[scope,Number.MAX_SAFE_INTEGER])),
    close:()=>db.close(),
  };
}
